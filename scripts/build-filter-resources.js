/**
 * Builds the resources the filter engine needs for `$redirect` rules and scriptlets, so they ship in the APK and never
 * come from a list host.
 *
 *   node scripts/build-filter-resources.js                write modules/maglev-engine/android/src/main/assets/filter-resources.json
 *   node scripts/build-filter-resources.js <file>         write to <file> instead
 *   node scripts/build-filter-resources.js --update-lock  after moving a pin: print every changed file and its new SHA-256
 *                                                         for review, and record them (refused when CI is set)
 *
 * The output is adblock-rust's own `[Resource]` JSON (`name`, `aliases`, `kind`, base64 `content`, `dependencies`,
 * `permission`), read by `nativeFiltersResources`. Sources, all pinned in scripts/filter-resources.lock.json:
 *
 *  - uBlock Origin's redirect resources: the files in src/web_accessible_resources, named and aliased by
 *    src/js/redirect-resources.js (the `noop.js`, `1x1.gif`, `google-analytics_ga.js` a `$redirect=` rule names).
 *    That file is read as text and never run. Entries that need a template (`params`) or carry `requiresTrust` are left
 *    out: a redirect can't be privileged. The index and every file carry a SHA-256 in the lock, and the set of names
 *    must match it: only a 404 lets a file be missing, and then the lock must not name it either.
 *  - uBlock Origin's scriptlets (`set-constant`, `abort-on-property-read`, `json-prune`, ...): an ES module graph rooted
 *    at src/js/resources/scriptlets.js, where each scriptlet is a plain function registered with its name, aliases,
 *    helper functions and `requiresTrust`. The files are fetched at the pinned commit and each is checked against its
 *    SHA-256 in the lock before anything imports it: that check, failing closed, is what keeps unreviewed code from
 *    running here. The child Node that imports them runs with `--permission`, which only narrows the file system (read
 *    that folder, no writes), child processes, workers and native addons. Node's permission model does not cover the
 *    network, so it is no network sandbox. It gets an empty environment and a time limit.
 *    Each scriptlet becomes a resource holding the function's source. adblock-rust sees a resource that starts with
 *    `function name(` and injects it as `name("arg1", "arg2")` with every argument JSON-quoted, after the helpers it
 *    names in `dependencies`, each call in its own try/catch. That is the way Brave turns the same files into resources.
 *  - brave/adblock-resources `dist/resources.json`: Brave's own scriptlets, already in this shape, with a SHA-256 in the
 *    lock too.
 *
 * Privileged scriptlets: the uBO lists that may call them are fetched by the app at run time from uBO's own hosts over
 * HTTPS, not pinned. So the build keeps only the privileged scriptlets on TRUSTED_ALLOWED below, each read and judged
 * unable to inject markup or script or to rewrite responses; the rest are not converted at all. That limits what a
 * compromised list could do with the trusted bit.
 *
 * Licences: uBlock Origin is GPL-3.0 (Maglev's licence); brave/adblock-resources is MPL-2.0, which MPL-2.0 section 3.3
 * allows inside a GPL-3.0 work. Both are named in About (scripts/gen-licenses.js).
 */
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const url = require('url');

const LOCK_PATH = path.join(__dirname, 'filter-resources.lock.json');
const LOCK = JSON.parse(fs.readFileSync(LOCK_PATH, 'utf8'));
const UPDATE_LOCK = process.argv.includes('--update-lock');
/** The lock as this run finds the sources; written only by --update-lock. */
const FOUND = { scriptlets: {}, redirectIndex: null, redirects: {}, brave: null };
const OUT = process.argv.slice(2).find((a) => !a.startsWith('--')) || path.join(__dirname, '..', 'modules/maglev-engine/android/src/main/assets/filter-resources.json');

const UBO_RAW = `https://raw.githubusercontent.com/gorhill/uBlock/${LOCK.ubo.commit}/src`;
const BRAVE_RAW = `https://raw.githubusercontent.com/brave/adblock-resources/${LOCK.brave.commit}`;
const MAX_FILE = 1024 * 1024;

const MIME = {
  js: 'application/javascript',
  gif: 'image/gif',
  png: 'image/png',
  css: 'text/css',
  html: 'text/html',
  json: 'application/json',
  txt: 'text/plain',
  xml: 'text/xml',
  mp3: 'audio/mp3',
  mp4: 'video/mp4',
};

/**
 * Fetches `url`, five tries with backoff for transient upstream errors. A 404 at a pinned commit won't change on a retry, so it is thrown at once with
 * `notFound` set; every other failure is thrown after the last try.
 */
async function get(url, binary) {
  let last;
  for (let i = 0; i < 5; i++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'Maglev build' }, redirect: 'follow', signal: AbortSignal.timeout(60000) });
      if (res.status === 404) throw Object.assign(new Error(`${url}: HTTP 404`), { notFound: true });
      if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > MAX_FILE * 4) throw new Error('too large');
      return binary ? buf : buf.toString('utf8');
    } catch (e) {
      if (e.notFound) throw e;
      last = e;
      await new Promise((r) => setTimeout(r, 2000 * (i + 1)));
    }
  }
  throw new Error(`${url}: ${last && last.message}`);
}

/**
 * Entries of uBO's redirect-resources.js, read as text: `[ 'name', { alias: 'a' | [ 'a', 'b' ], data: 'text', ... } ],`.
 * Returns `[{name, aliases, trusted, template}]`.
 */
function parseRedirectIndex(text) {
  const out = [];
  const start = text.indexOf('export default new Map([');
  if (start < 0) throw new Error('redirect-resources.js has a shape this script does not know');
  const re = /\[\s*'([^']+)'\s*,\s*\{([\s\S]*?)\}\s*\]/g;
  re.lastIndex = start;
  let m;
  while ((m = re.exec(text))) {
    const body = m[2].replace(/\/\/[^\n]*/g, '');
    const aliases = [];
    const one = /alias:\s*'([^']+)'/.exec(body);
    const many = /alias:\s*\[([\s\S]*?)\]/.exec(body);
    if (many) for (const a of many[1].matchAll(/'([^']+)'/g)) aliases.push(a[1]);
    else if (one) aliases.push(one[1]);
    out.push({ name: m[1], aliases, trusted: /requiresTrust:\s*true/.test(body), template: /params:/.test(body) });
  }
  if (out.length < 20) throw new Error(`only ${out.length} redirect entries found: the file's shape changed`);
  return out;
}

const extOf = (name) => (name.includes('.') ? name.split('.').pop().toLowerCase() : 'txt');

/** The permission bit a privileged scriptlet needs. Must equal `TRUSTED` in native/maglev-core/src/filters/mod.rs. */
const TRUSTED_BIT = 1;
const SCRIPTLET_ROOT = 'js/resources/scriptlets.js';
const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');

/** The relative modules a file imports: `import './x.js';` and `import { a } from '../y.js';` (one line or several). */
function importsOf(text) {
  const out = [];
  const re = /^\s*(?:import\s+['"](\.[^'"]+)['"]|(?:import|export)\b[^;]*?\bfrom\s+['"](\.[^'"]+)['"])/gm;
  for (const m of text.matchAll(re)) out.push(m[1] || m[2]);
  return out;
}

/**
 * Fetches uBO's scriptlet module graph at the pinned commit into `dir`, following imports from scriptlets.js. Every file
 * must carry the SHA-256 the lock has for it, and the lock must name exactly the files the graph has: a file that
 * changed or appeared under the same commit is refused before anything imports it. Returns `{path: sha256}`.
 */
async function fetchScriptletSources(dir) {
  const pinned = LOCK.ubo.scriptlets || {};
  const hashes = {};
  const want = [SCRIPTLET_ROOT];
  while (want.length) {
    const rel = want.shift();
    if (hashes[rel]) continue;
    if (!/^js\/[\w./-]+\.js$/.test(rel) || rel.split('/').includes('..')) throw new Error(`uBO scriptlets import ${rel}, outside src/js`);
    const text = await get(`${UBO_RAW}/${rel}`);
    hashes[rel] = sha256(text);
    // Checked here, before the file is written where the child can import it.
    if (!UPDATE_LOCK && pinned[rel] !== hashes[rel]) {
      throw new Error(`${rel} does not match its SHA-256 in filter-resources.lock.json (after moving the uBO pin on purpose, run with --update-lock)`);
    }
    fs.mkdirSync(path.join(dir, path.dirname(rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
    for (const imp of importsOf(text)) want.push(path.posix.normalize(path.posix.join(path.posix.dirname(rel), imp)));
  }
  const extra = Object.keys(pinned).filter((k) => !hashes[k]);
  if (!UPDATE_LOCK && extra.length) throw new Error(`the lock names files the scriptlet graph no longer imports: ${extra.join(', ')}`);
  return hashes;
}

/**
 * Runs in a child Node that may read only the fetched folder: it imports uBO's module graph and prints each registered
 * scriptlet's details with its function's source.
 */
const EXTRACT = `
const { builtinScriptlets } = await import(process.argv[1]);
process.stdout.write(JSON.stringify(builtinScriptlets.map((s) => ({
  name: s.name,
  aliases: Array.isArray(s.aliases) ? s.aliases : [],
  dependencies: Array.isArray(s.dependencies) ? s.dependencies : [],
  world: s.world || 'MAIN',
  requiresTrust: s.requiresTrust === true,
  code: typeof s.fn === 'function' ? s.fn.toString() : '',
}))));
`;

function readScriptlets(dir) {
  const root = url.pathToFileURL(path.join(dir, SCRIPTLET_ROOT)).href;
  const out = execFileSync(
    process.execPath,
    ['--permission', `--allow-fs-read=${dir}${path.sep}*`, '--input-type=module', '-e', EXTRACT, root],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, cwd: dir, env: {}, stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000 },
  );
  const list = JSON.parse(out);
  if (!Array.isArray(list) || list.length < 50) throw new Error(`only ${Array.isArray(list) ? list.length : 0} uBO scriptlets found: the module graph changed shape`);
  return list;
}

/** adblock-rust calls a resource as a function only when its text starts like this (its own pattern). */
const functionName = (code) => (/^function\s+([^(){}\s]+)\s*\(/.exec(code) || [])[1] || null;

/**
 * A scriptlet that talks to the extension itself (its messaging, tabs or storage) has nothing to talk to in a WebView.
 * The optional `self.chrome?.dom` lookup one helper makes is not that: it falls back to `shadowRoot`.
 */
const EXTENSION_ONLY = /\bvAPI\b|\b(?:chrome|browser)\.(?:runtime|scripting|tabs|storage|webRequest|declarativeNetRequest)\b/;

/**
 * The privileged (`requiresTrust`) scriptlets the build converts. Each was read at the pinned commit: they set cookies
 * or storage items, set a property to a JSON value (no function source), click elements the page already has, or stop
 * an iframe's window from handing the page clean copies of patched methods. None of them can add markup or script to
 * the page, rewrite a response or request body, or turn a string into code. Every other privileged scriptlet is left
 * out, whatever its name: `trusted-create-html`, `trusted-replace-*`, the `*-edit-*` and `trusted-prune-*` families,
 * `trusted-set-attr` (an attribute such as `srcdoc` or a `javascript:` `href` is script),
 * `prevent-clipboard-write` (its `domAlert` option parses rule text as HTML) and the rest. A new privileged scriptlet
 * after a pin move is left out until someone reads it and adds it here.
 */
const TRUSTED_ALLOWED = [
  'trusted-set-cookie.js',
  'trusted-set-cookie-reload.js',
  'trusted-set-local-storage-item.js',
  'trusted-set-session-storage-item.js',
  'trusted-click-element.js',
  'trusted-set-constant.js',
  'trusted-prevent-dom-bypass.js',
];

/**
 * Turns the scriptlets uBO registers into adblock-rust resources.
 *
 *  - `name.js` (what a `+js(name, ...)` rule calls, `.js` optional in the rule) becomes a `template` resource holding the
 *    function's source. A template can't answer a `$redirect`, so `$redirect=set-constant.js` never serves code.
 *  - `name.fn` (a helper another scriptlet lists in `dependencies`) becomes `fn/javascript`: added once before the
 *    calls, never callable from a rule.
 *  - `requiresTrust` sets the trusted bit, so only a list parsed with it can inject the scriptlet. The set comes from
 *    uBO's source, not from the `trusted-` prefix (`prevent-clipboard-write` has no prefix and needs it). Of those, only
 *    the ones on `allowed` are converted; the others are `dropped` and never reach the APK.
 *  - A helper no kept scriptlet needs, directly or through another helper, is left out too.
 *  - uBO runs the ones marked `world: 'ISOLATED'` in its extension's own world. None of them touches an extension API
 *    (they work on the DOM, cookies and storage, which both worlds share), so they run in the page's world, as in
 *    Brave. Only a scriptlet that needs the extension's APIs, or a helper that is missing or skipped, is left out.
 *
 * Returns `{ resources, skipped: [{name, why}], dropped: [name], refused: [name or alias], trusted: [name],
 * isolated: [name], unused: [name] }`.
 */
function scriptletResources(entries, allowed = TRUSTED_ALLOWED) {
  const names = new Set(entries.map((e) => e.name));
  const skipped = new Map();
  const dropped = new Set();
  for (const e of entries) {
    if (e.requiresTrust && !allowed.includes(e.name)) {
      dropped.add(e.name);
      skipped.set(e.name, 'privileged and not on the reviewed allowlist');
    } else if (!/\.(js|fn)$/.test(e.name)) skipped.set(e.name, 'not a .js or .fn name');
    else if (!e.code) skipped.set(e.name, 'no function');
    else if (EXTENSION_ONLY.test(e.code)) skipped.set(e.name, "needs the extension's own APIs");
    else if (e.name.endsWith('.js') && !functionName(e.code)) skipped.set(e.name, 'not a plain named function');
    else {
      const missing = e.dependencies.find((d) => !names.has(d));
      if (missing) skipped.set(e.name, `needs ${missing}, which uBO doesn't register`);
    }
  }
  // A scriptlet whose helper is left out can't run either.
  for (let changed = true; changed; ) {
    changed = false;
    for (const e of entries) {
      const dep = !skipped.has(e.name) && e.dependencies.find((d) => skipped.has(d));
      if (dep) {
        skipped.set(e.name, `needs ${dep}, which is skipped`);
        changed = true;
      }
    }
  }
  // Only what a kept scriptlet reaches through `dependencies` is written.
  const byName = new Map(entries.map((e) => [e.name, e]));
  const needed = new Set();
  const visit = (n) => {
    if (needed.has(n) || skipped.has(n)) return;
    needed.add(n);
    for (const d of byName.get(n).dependencies) visit(d);
  };
  for (const e of entries) if (e.name.endsWith('.js')) visit(e.name);
  const unused = entries.filter((e) => !skipped.has(e.name) && !needed.has(e.name)).map((e) => e.name);
  const kept = entries.filter((e) => needed.has(e.name));
  const resources = kept.map((e) => {
    const r = {
      name: e.name,
      aliases: e.aliases,
      kind: e.name.endsWith('.fn') ? { mime: 'fn/javascript' } : 'template',
      content: Buffer.from(e.code, 'utf8').toString('base64'),
    };
    if (e.dependencies.length) r.dependencies = e.dependencies;
    if (e.requiresTrust) r.permission = TRUSTED_BIT;
    return r;
  });
  return {
    resources,
    skipped: [...skipped].filter(([name]) => !dropped.has(name)).map(([name, why]) => ({ name, why })),
    dropped: [...dropped].sort(),
    // Every name and alias a dropped scriptlet answers to.
    refused: entries.filter((e) => dropped.has(e.name)).flatMap((e) => [e.name, ...e.aliases]),
    unused,
    trusted: kept.filter((e) => e.requiresTrust).map((e) => e.name),
    isolated: kept.filter((e) => e.world === 'ISOLATED').map((e) => e.name),
  };
}

async function uboScriptlets() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maglev-ubo-')));
  try {
    FOUND.scriptlets = await fetchScriptletSources(dir);
    const entries = readScriptlets(dir);
    // An allowlisted name that is gone, or no longer privileged, means uBO changed it: read it again before keeping it.
    for (const n of TRUSTED_ALLOWED) {
      const e = entries.find((x) => x.name === n);
      if (!e || !e.requiresTrust) throw new Error(`${n} is on TRUSTED_ALLOWED but uBO ${e ? 'no longer marks it requiresTrust' : 'no longer has it'}: review it`);
    }
    return scriptletResources(entries);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * The kind uBO's `.js` redirect files get. adblock-rust injects an `application/javascript` resource for a `+js(...)`
 * rule as well as serving it for `$redirect`, so `+js(noop.js)` would run a redirect file as a scriptlet, which uBO
 * never does. A mime type adblock-rust doesn't know can only be a redirect body; it hands it back as
 * `application/octet-stream`, and Rust's `redirect_with` serves it as `application/javascript` again.
 */
const REDIRECT_JS_MIME = 'application/x-maglev-redirect-javascript';

/** `+ name sha`, `- name sha` and `~ name old -> new` lines for one part of the lock. */
function lockChanges(section, before, after) {
  const out = [];
  for (const k of [...new Set([...Object.keys(before || {}), ...Object.keys(after || {})])].sort()) {
    const a = (before || {})[k];
    const b = (after || {})[k];
    if (a === b) continue;
    if (a === undefined) out.push(`+ ${section} ${k} ${b}`);
    else if (b === undefined) out.push(`- ${section} ${k} ${a}`);
    else out.push(`~ ${section} ${k} ${a} -> ${b}`);
  }
  return out;
}

/** Fails unless `found` is exactly the set and hashes the lock pins for `section`. */
function checkLocked(section, pinned, found) {
  if (UPDATE_LOCK) return;
  const diff = lockChanges(section, pinned, found);
  if (diff.length) throw new Error(`${section} differ from filter-resources.lock.json:\n  ${diff.join('\n  ')}\n(after moving a pin on purpose, run with --update-lock and review the list)`);
}

const sorted = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));

/** --update-lock: print every change for review, then write the lock. */
function writeLock() {
  const next = JSON.parse(JSON.stringify(LOCK));
  next.ubo.scriptlets = sorted(FOUND.scriptlets);
  next.ubo.redirectIndex = FOUND.redirectIndex;
  next.ubo.redirects = sorted(FOUND.redirects);
  next.brave.sha256 = FOUND.brave;
  const changes = [
    ...lockChanges('scriptlet', LOCK.ubo.scriptlets, next.ubo.scriptlets),
    ...lockChanges('redirect-index', { 'js/redirect-resources.js': LOCK.ubo.redirectIndex }, { 'js/redirect-resources.js': next.ubo.redirectIndex }),
    ...lockChanges('redirect', LOCK.ubo.redirects, next.ubo.redirects),
    ...lockChanges('brave', { 'dist/resources.json': LOCK.brave.sha256 }, { 'dist/resources.json': next.brave.sha256 }),
  ];
  console.log(changes.length ? `lock changes to review (${changes.length}):\n${changes.join('\n')}` : 'lock: nothing changed');
  fs.writeFileSync(LOCK_PATH, `${JSON.stringify(next, null, 2)}\n`);
}

async function main() {
  if (UPDATE_LOCK && process.env.CI && process.env.CI !== 'false') {
    throw new Error('--update-lock is for a person moving a pin on purpose, never for CI');
  }
  const indexText = await get(`${UBO_RAW}/js/redirect-resources.js`);
  FOUND.redirectIndex = sha256(indexText);
  if (!UPDATE_LOCK && FOUND.redirectIndex !== LOCK.ubo.redirectIndex) {
    throw new Error('js/redirect-resources.js does not match its SHA-256 in filter-resources.lock.json (after moving the uBO pin on purpose, run with --update-lock)');
  }
  const index = parseRedirectIndex(indexText);
  const resources = [];
  const missing = [];
  for (const e of index) {
    if (e.trusted || e.template) continue;
    const ext = extOf(e.name);
    const mime = MIME[ext];
    if (!mime) continue;
    let bytes;
    try {
      bytes = await get(`${UBO_RAW}/web_accessible_resources/${e.name}`, true);
    } catch (err) {
      // Only a file the pinned commit doesn't have may be missing, and the lock check below holds it to that.
      if (!err.notFound) throw err;
      missing.push(e.name);
      continue;
    }
    if (bytes.length > MAX_FILE) throw new Error(`redirect file ${e.name} is ${bytes.length} bytes, over the ${MAX_FILE} cap`);
    FOUND.redirects[e.name] = sha256(bytes);
    resources.push({ name: e.name, aliases: e.aliases, kind: { mime: ext === 'js' ? REDIRECT_JS_MIME : mime }, content: bytes.toString('base64') });
  }
  if (missing.length) console.log(`  redirect files the pinned commit doesn't have (404): ${missing.join(', ')}`);
  checkLocked('redirect files', LOCK.ubo.redirects, FOUND.redirects);
  const have = new Set(resources.flatMap((r) => [r.name, ...r.aliases]));
  const ubo = await uboScriptlets();
  const clashes = [];
  for (const r of ubo.resources) {
    // adblock-rust keeps one resource per name. A redirect file already holds it: keep the file, as Brave does.
    if ([r.name, ...r.aliases].some((n) => have.has(n))) {
      clashes.push(r.name);
      continue;
    }
    resources.push(r);
    for (const n of [r.name, ...r.aliases]) have.add(n);
  }
  const calls = ubo.resources.filter((r) => r.kind === 'template' && !clashes.includes(r.name)).length;
  console.log(`uBO scriptlets: ${calls} callable, ${ubo.resources.length - calls - clashes.length} helpers, ${ubo.trusted.length} need the trusted permission`);
  console.log(`  privileged, kept (reviewed allowlist): ${ubo.trusted.join(', ') || 'none'}`);
  console.log(`  privileged, dropped (not converted): ${ubo.dropped.join(', ') || 'none'}`);
  console.log(`  helpers no kept scriptlet needs, left out: ${ubo.unused.join(', ') || 'none'}`);
  console.log(`  run in the page's world though uBO uses its isolated world: ${ubo.isolated.join(', ') || 'none'}`);
  console.log(`  skipped: ${ubo.skipped.map((s) => `${s.name} (${s.why})`).join(', ') || 'none'}`);
  if (clashes.length) console.log(`  name already taken by a redirect file, file kept: ${clashes.join(', ')}`);
  for (const needed of ['set-constant.js', 'abort-on-property-read.js', 'json-prune.js', 'safe-self.fn']) {
    if (!resources.some((r) => r.name === needed)) throw new Error(`scriptlet ${needed} is missing from the build`);
  }
  // A dropped scriptlet's names must not come back through Brave's file, where nothing marks them privileged.
  const refused = new Set(ubo.refused);
  const braveText = await get(`${BRAVE_RAW}/dist/resources.json`);
  FOUND.brave = sha256(braveText);
  if (!UPDATE_LOCK && FOUND.brave !== LOCK.brave.sha256) {
    throw new Error('brave dist/resources.json does not match its SHA-256 in filter-resources.lock.json (after moving the Brave pin on purpose, run with --update-lock)');
  }
  const brave = JSON.parse(braveText);
  if (!Array.isArray(brave) || brave.length < 10) throw new Error('brave/adblock-resources dist/resources.json has an unexpected shape');
  for (const r of brave) {
    if (!r || typeof r.name !== 'string' || typeof r.content !== 'string') throw new Error('a Brave resource has an unexpected shape');
    const names = [r.name, ...(r.aliases || [])];
    if (names.some((n) => refused.has(n))) continue;
    // A name uBO already has stays uBO's: its lists are the ones that name it.
    if (!names.some((n) => have.has(n))) resources.push({ name: r.name, aliases: r.aliases || [], kind: r.kind, content: r.content });
  }
  for (const needed of ['noop.js', '1x1.gif', 'noop.txt']) {
    if (!resources.some((r) => r.name === needed)) throw new Error(`resource ${needed} is missing from the build`);
  }
  if (UPDATE_LOCK) writeLock();
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(resources));
  console.log(`filter resources: ${resources.length} -> ${OUT} (${(fs.statSync(OUT).size / 1024).toFixed(0)} KB)`);
}

module.exports = { parseRedirectIndex, scriptletResources, importsOf, functionName, lockChanges, TRUSTED_ALLOWED, REDIRECT_JS_MIME };

if (require.main === module) {
  main().catch((e) => {
    console.error(`build-filter-resources: ${e.message}`);
    process.exit(1);
  });
}
