const assert = require('assert');
const { applyAbiSplits, applyArchitectures } = require('../plugins/withAbiSplits');

const sample = `apply plugin: "com.android.application"

android {
    compileSdk rootProject.ext.compileSdkVersion
    defaultConfig {
        versionCode 1
    }
}
`;
const once = applyAbiSplits(sample);
assert(/splits\s*\{\s*abi\s*\{/.test(once), 'splits block missing');
assert(once.includes('universalApk true'), 'universalApk missing');
// One ABI (com.livehub.android.pr builds): no universal APK, which would only repeat the arm64 APK under digit 0.
const arm64Only = applyAbiSplits(sample, ['arm64-v8a']);
assert(arm64Only.includes('universalApk false'), 'a one-ABI build must not make a universal APK');
assert(arm64Only.includes('include "arm64-v8a"'), 'a one-ABI build includes its ABI');
assert(/enable !gradle\.startParameter\.taskNames\.any \{ it\.toLowerCase\(\)\.contains\("bundle"\) \}/.test(once), 'splits must be off for bundle tasks');
for (const abi of ['arm64-v8a', 'armeabi-v7a', 'x86_64']) assert(once.includes(`"${abi}"`), abi);
assert(!/"x86"/.test(once), 'x86 must not be present');
assert(once.indexOf('splits {') < once.indexOf('defaultConfig'), 'splits inside android block');
assert(once.includes('androidComponents'), 'versionCode block missing');
assert.strictEqual(applyAbiSplits(once), once, 'not idempotent');
assert.throws(() => applyAbiSplits('plugins {}'), /android \{/);

const props = applyArchitectures([
  { type: 'property', key: 'reactNativeArchitectures', value: 'armeabi-v7a,arm64-v8a,x86,x86_64' },
  { type: 'property', key: 'newArchEnabled', value: 'true' },
]);
assert.strictEqual(props.filter((p) => p.key === 'reactNativeArchitectures').length, 1);
assert.strictEqual(props.find((p) => p.key === 'reactNativeArchitectures').value, 'armeabi-v7a,arm64-v8a,x86_64');
assert(props.some((p) => p.key === 'newArchEnabled'));
// MAGLEV_ABIS narrows the build (CI uses arm64 only on everyday pushes; releases build all).
const { resolveAbis } = require('../plugins/withAbiSplits');
assert.deepStrictEqual(resolveAbis(undefined), ['armeabi-v7a', 'arm64-v8a', 'x86_64']);
assert.deepStrictEqual(resolveAbis(''), ['armeabi-v7a', 'arm64-v8a', 'x86_64']);
assert.deepStrictEqual(resolveAbis(' arm64-v8a '), ['arm64-v8a']);
assert.deepStrictEqual(resolveAbis('x86_64,arm64-v8a'), ['x86_64', 'arm64-v8a']);
assert.throws(() => resolveAbis('x86'), /unknown ABI/);
const narrow = applyAbiSplits(sample, ['arm64-v8a']);
assert(narrow.includes('include "arm64-v8a"\n'), 'narrow include');
assert(!narrow.includes('"armeabi-v7a", '), 'narrow must not list other ABIs');
assert.strictEqual(
  applyArchitectures([], ['arm64-v8a']).find((p) => p.key === 'reactNativeArchitectures').value,
  'arm64-v8a',
);

// One versionCode scheme for every output: base*10 + ABI digit (universal APK and the AAB behind the
// bundletool APK set use digit 0). Never lower than a shipped code: 0.17 shipped 17 (universal, APK set)
// and 171/173/174 (split APKs), and base*10 for the next release is always above all of those.
const { versionCodeFor, ABI_DIGITS } = require('../plugins/withAbiSplits');
assert.deepStrictEqual(ABI_DIGITS, { 'armeabi-v7a': 1, x86_64: 3, 'arm64-v8a': 4 });
assert.strictEqual(versionCodeFor(18, 'arm64-v8a'), 184);
assert.strictEqual(versionCodeFor(18, 'armeabi-v7a'), 181);
assert.strictEqual(versionCodeFor(18, 'x86_64'), 183);
assert.strictEqual(versionCodeFor(18, null), 180, 'universal APK and AAB use digit 0');
assert.strictEqual(versionCodeFor(18, undefined), 180);
const shipped017 = [17, 171, 173, 174];
for (const code of [null, 'arm64-v8a', 'armeabi-v7a', 'x86_64'].map((a) => versionCodeFor(18, a))) {
  assert(code > Math.max(...shipped017), `${code} must beat every shipped 0.17 code`);
}
assert(versionCodeFor(19, null) > versionCodeFor(18, 'arm64-v8a'), 'next release beats every ABI of the previous one');
// The Gradle block must apply the scheme to ALL outputs (no ABI-only guard), or the AAB keeps the plain base.
assert(!/abiFilter\s*!=\s*null/.test(once), 'versionCode must not be limited to ABI-filtered outputs');
assert(/base \* 10 \+ abiCodes\.get\(abiFilter\?\.identifier, 0\)/.test(once), 'versionCode must be base*10 + digit (0 without an ABI)');

// Dev and pull request builds (MAGLEV_BUILD_LABEL) sit one base below the release and carry a versionName suffix, so the
// updater always sees the real release as newer. A release build (no label) is unchanged.
const { resolveBuildLabel, baseCodeFor } = require('../plugins/withAbiSplits');
assert.strictEqual(resolveBuildLabel(undefined), '');
assert.strictEqual(resolveBuildLabel(''), '');
assert.strictEqual(resolveBuildLabel(' dev.123 '), 'dev.123');
assert.strictEqual(resolveBuildLabel('pr.45'), 'pr.45');
for (const bad of ['dev', 'dev.', 'nightly.3', 'dev.1.2', 'dev.x', '1.4-dev.3']) assert.throws(() => resolveBuildLabel(bad), /MAGLEV_BUILD_LABEL/, bad);
assert.strictEqual(baseCodeFor(10400), 10400);
assert.strictEqual(baseCodeFor(10400, 'dev.9'), 10399);
for (const abi of [null, 'arm64-v8a', 'armeabi-v7a', 'x86_64']) {
  assert(versionCodeFor(10400, abi, 'dev.9') < versionCodeFor(10400, abi), 'the release beats a dev build of its version');
  assert(versionCodeFor(10400, abi, 'pr.9') > versionCodeFor(10304, 'arm64-v8a'), 'a 1.4 dev build still beats every 1.3 release, so it installs over one');
}
const labelled = applyAbiSplits(sample, ['arm64-v8a'], 'dev.123');
assert(labelled.includes('def base = output.versionCode.getOrElse(1) - 1'), 'a labelled build is one base below');
assert(labelled.includes('versionNameSuffix "-dev.123"'), 'a labelled build gets the versionName suffix');
assert(!once.includes('versionNameSuffix') && !/getOrElse\(1\) - 1/.test(once), 'a release build has neither');
assert.strictEqual(applyAbiSplits(labelled, ['arm64-v8a'], 'dev.123'), labelled, 'labelled output is idempotent');

// Debug levels of a pull request build (plugins/withPrBuild.js): label -> MAGLEV_DEBUG_LEVEL -> manifest.
const withPrBuild = require('../plugins/withPrBuild');
const { debugLevel, applyPrDebugHooks } = withPrBuild;
const manifestOf = () => ({ manifest: { application: [{ 'meta-data': [{ $: { 'android:name': 'other', 'android:value': 'x' } }] }] } });
const names = (m, k) => (m.manifest.application[0][k] || []).map((e) => e.$['android:name']);
// Level 1 (the default) is what #600 shipped: the marker and the receiver, and nothing else.
for (const v of [undefined, '', '1', 'on', 'junk']) assert.strictEqual(debugLevel({ MAGLEV_APP_VARIANT: 'pr', MAGLEV_DEBUG_LEVEL: v }), 1, 'default level for ' + v);
const l1 = applyPrDebugHooks(manifestOf());
assert.deepStrictEqual(names(l1, 'meta-data'), ['other', 'com.maglev.engine.PR_DEBUG_HOOKS']);
assert.deepStrictEqual(names(l1, 'receiver'), ['com.maglev.engine.debug.DebugDumpReceiver', 'com.maglev.engine.debug.DebugActionReceiver']);
// Both receivers are shell-only (DUMP) and carry their own broadcast action; the action receiver never lacks the lock.
for (const [cls, act] of [['DebugDumpReceiver', 'com.livehub.android.pr.DEBUG_DUMP'], ['DebugActionReceiver', 'com.livehub.android.pr.DEBUG_ACTION']]) {
  const r = l1.manifest.application[0].receiver.find((x) => x.$['android:name'].endsWith(cls));
  assert.strictEqual(r.$['android:permission'], 'android.permission.DUMP', cls + ' needs the DUMP permission');
  assert.strictEqual(r['intent-filter'][0].action[0].$['android:name'], act);
}
assert.deepStrictEqual(applyPrDebugHooks(applyPrDebugHooks(manifestOf(), 1), 1), l1, 'level 1 is idempotent');
// Level 0: no receiver, no marker.
for (const v of ['0', 'off']) assert.strictEqual(debugLevel({ MAGLEV_APP_VARIANT: 'pr', MAGLEV_DEBUG_LEVEL: v }), 0);
const l0 = applyPrDebugHooks(manifestOf(), 0);
assert.deepStrictEqual(names(l0, 'meta-data'), ['other']);
assert.deepStrictEqual(names(l0, 'receiver'), [], 'level 0 has no receivers');
assert.deepStrictEqual(names(applyPrDebugHooks(applyPrDebugHooks(manifestOf(), 2), 0), 'receiver'), [], 'level 0 removes what a level 2 run added');
// Level 2: level 1 plus the level marker the app reads.
for (const v of ['2', 'trace', ' Trace ']) assert.strictEqual(debugLevel({ MAGLEV_APP_VARIANT: 'pr', MAGLEV_DEBUG_LEVEL: v }), 2);
const l2 = applyPrDebugHooks(manifestOf(), 2);
assert.deepStrictEqual(names(l2, 'meta-data'), ['other', 'com.maglev.engine.PR_DEBUG_HOOKS', 'com.maglev.engine.PR_DEBUG_LEVEL']);
assert.deepStrictEqual(names(l2, 'receiver'), names(l1, 'receiver'));
// A build that is not a pull request build (main, releases, local) has level 0 whatever the variable says, and the
// plugin leaves its config alone: no suffix, no manifest changes.
for (const variant of [undefined, '', 'release']) {
  for (const lv of ['trace', '2', 'on', undefined]) {
    assert.strictEqual(debugLevel({ MAGLEV_APP_VARIANT: variant, MAGLEV_DEBUG_LEVEL: lv }), 0, 'no hooks for variant ' + variant);
  }
}
const saved = { v: process.env.MAGLEV_APP_VARIANT, l: process.env.MAGLEV_DEBUG_LEVEL };
process.env.MAGLEV_APP_VARIANT = 'release';
process.env.MAGLEV_DEBUG_LEVEL = 'trace';
const releaseConfig = { name: 'Maglev' };
assert.strictEqual(withPrBuild(releaseConfig), releaseConfig, 'a release build is not touched');
assert(!releaseConfig.mods && releaseConfig.name === 'Maglev');
process.env.MAGLEV_APP_VARIANT = 'pr';
assert(withPrBuild({ name: 'Maglev' }).name === 'Maglev PR', 'a pull request build is renamed');
assert.strictEqual(withPrBuild({ name: 'Maglev', extra: { homepage: 'h' } }).extra.defaultListenPort, withPrBuild.PR_LISTEN_PORT, 'a pull request build gets its own default port');
assert.notStrictEqual(withPrBuild.PR_LISTEN_PORT, 6881, 'and it is not the real app\'s 6881');
for (const [k, v] of [['MAGLEV_APP_VARIANT', saved.v], ['MAGLEV_DEBUG_LEVEL', saved.l]]) {
  if (v === undefined) delete process.env[k];
  else process.env[k] = v;
}
// CI: the labels reach the plugin, a label change starts a run, and the finished manifest is checked.
const ci = require('fs').readFileSync(require('path').join(__dirname, '..', '.github/workflows/ci.yml'), 'utf8');
assert(/types: \[opened, synchronize, reopened, labeled, unlabeled\]/.test(ci), 'a label change must start a run');
const levelLine = ci.split('\n').find((l) => l.includes('MAGLEV_DEBUG_LEVEL: ${{'));
assert(levelLine, 'CI must set MAGLEV_DEBUG_LEVEL');
assert(levelLine.indexOf("'apk-debug-trace'") < levelLine.indexOf("'apk-debug-off'"), 'both labels: trace wins');
assert(levelLine.indexOf("base_ref == 'main'") < levelLine.indexOf("'apk-debug-trace'"), 'a pull request into main is off before any label is read');
assert(/WANT_RECEIVER/.test(ci) && /DebugDumpReceiver/.test(ci) && /PR_DEBUG_LEVEL/.test(ci), 'CI must check the built manifest');

// Level 2's screen and sheet registry (utils/debug/uiTrace.ts): redaction, sheet stack, and nothing sent below level 2.
{
  const fs = require('fs');
  const path = require('path');
  const vm = require('vm');
  const ts = require('typescript');
  const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
  const src = read('utils/debug/uiTrace.ts');
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const mod = { exports: {} };
  const stubs = { 'react-native': { Keyboard: { addListener() {} }, Platform: { OS: 'ios' } }, 'expo-modules-core': { requireOptionalNativeModule: () => null } };
  vm.runInNewContext(js, { module: mod, exports: mod.exports, require: (n) => stubs[n], setTimeout }, { filename: 'uiTrace.ts' });
  const { createUiTrace, redactParams, safeLabel, sheetName, uiTraceOn } = mod.exports;
  const make = (level) => {
    const sent = [];
    let t = 1000;
    return { sent, trace: createUiTrace({ level, send: (j) => sent.push(JSON.parse(j)), now: () => ++t, defer: (f) => f() }) };
  };
  // Below level 2 nothing is kept or sent, and the app (no native module here) reports tracing off.
  for (const level of [0, 1]) {
    const { sent, trace } = make(level);
    trace.setRoute('/settings', { tab: 'a' });
    trace.openSheet('sheet')();
    trace.setKeyboard(true);
    trace.setFocus('Search');
    trace.setTitle('Settings', '/settings');
    assert.strictEqual(sent.length, 0, 'level ' + level + ' sends nothing');
  }
  assert.strictEqual(uiTraceOn(), false, 'no native module means no tracing');
  // Level 2: the ui section.
  const { sent, trace } = make(2);
  trace.setRoute('/torrent/[id]', { id: 'abcdef0123456789abcdef0123456789abcdef01', tab: 'files', q: 'secret search', range: 'https://x.test/a?b=1' });
  let s = sent[sent.length - 1];
  assert.strictEqual(s.route, '/torrent/[id]');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(s.params)), { id: '[redacted]', tab: 'files', q: '[redacted]', range: '[redacted]' }, 'only short choices under tab, section, range survive');
  trace.setTitle('My Movie 2024.mkv', '/torrent/[id]');
  assert.strictEqual(sent[sent.length - 1].screenTitle, null, 'a dynamic screen never reports its title');
  trace.setRoute('/settings', {});
  trace.setTitle('Settings', '/settings');
  assert.strictEqual(sent[sent.length - 1].screenTitle, 'Settings');
  trace.setRoute('/stats', {});
  assert.strictEqual(sent[sent.length - 1].screenTitle, null, 'a title left over from another route is not shown');
  const closeA = trace.openSheet('sheet');
  const closeB = trace.openSheet('add-link-sheet');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(sent[sent.length - 1].sheets)), ['sheet', 'add-link-sheet'], 'top sheet is last');
  closeA();
  assert.deepStrictEqual(JSON.parse(JSON.stringify(sent[sent.length - 1].sheets)), ['add-link-sheet']);
  closeB();
  closeB();
  assert.deepStrictEqual(JSON.parse(JSON.stringify(sent[sent.length - 1].sheets)), []);
  trace.setKeyboard(true);
  trace.setFocus('Search');
  s = sent[sent.length - 1];
  assert(s.keyboard === 'open' && s.focused === 'Search' && typeof s.at === 'number' && s.at > 1000);
  trace.setFocus('https://example.com/file.mkv');
  assert.strictEqual(sent[sent.length - 1].focused, '[hidden]', 'an address-like label is hidden');
  assert.strictEqual(safeLabel('a'.repeat(41)), '[hidden]');
  assert.strictEqual(safeLabel('  '), null);
  assert.strictEqual(sheetName('sheet'), 'sheet');
  assert.strictEqual(sheetName('sheet', 'file-sheet-0123456789abcdef'), 'file-sheet-#');
  assert.strictEqual(sheetName('dialog', 'has space/and slash'), 'dialog');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(redactParams({ section: ['a'], tab: 'x y' }))), { section: 'a', tab: '[redacted]' });

  // Source contracts: the shared overlay components report once, the host is mounted, and the bridge is gated.
  for (const f of ['components/ui/Sheet.tsx', 'components/ui/Dialog.tsx', 'components/browser/FloatingSheet.tsx']) {
    assert(/useOverlayTracking\(visible, '(sheet|dialog|card)', testID\)/.test(read(f)), f + ' must report its overlay to the trace');
  }
  assert(/<UiTraceHost \/>/.test(read('app/_layout.tsx')), 'the root layout mounts the trace host');
  assert(/uiTraceOn\(\) \? <RouteTrace \/> : null/.test(read('components/debug/UiTraceHost.tsx')), 'the route trace is off below level 2');
  assert(/uiTraceOn\(\) \? uiTrace\(\)\.openSheet/.test(read('utils/overlayTracker.ts')), 'the sheet stack is touched only at level 2');
  assert(/native\?\.setUiTrace\?\.\(json\)/.test(src) && (src.match(/\.setUiTrace\?\.\(/g) || []).length === 1, 'one bridge call, in one place');
  const kt = read('modules/maglev-engine/android/src/main/java/com/maglev/engine/debug/PrDebugHooks.kt');
  assert(/fun setUi\(c: Context, json: String\) \{\s*if \(level\(c\) < 1/.test(kt), 'setUi does nothing when hooks are off');
  assert(/if \(level\(c\) >= 1\) out\.put\("ui"/.test(kt), 'the dump carries ui in builds with hooks (a dump asks the app for it at level 1)');
  assert(/fun setAppSettings\(c: Context, json: String\) \{\s*if \(level\(c\) >= 1/.test(kt), 'app settings are kept only in builds with hooks');
  assert(/fun enabled\(c: Context\): Boolean = level\(c\) >= 1/.test(kt), 'hooks stay on at level 1 and 2');
}

console.log('test-abi-splits: all assertions passed');
