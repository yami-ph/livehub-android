// Expo config plugin: pull request and branch builds install next to the real app instead of over it.
//
// With MAGLEV_APP_VARIANT=pr at prebuild time, the application id becomes com.livehub.android.pr and the launcher shows
// "LiveHub PR". Without it (local builds, F-Droid, releases) nothing changes.
//
// Only the application id changes, through applicationIdSuffix. The Kotlin namespace stays com.maglev, so class names
// keep working as written: .MainActivity, the launcher icon aliases (com.maglev.MaglevIcon_*), the share card
// (com.maglev.engine.share.QuickShareActivity). Everything that names the package at run time reads
// context.packageName or the ${applicationId} manifest placeholder (the FileProvider authority), so it follows the
// suffix. Two apps with different ids keep separate data, settings, notification channels and background work.
//
// The PR build also gets its own default incoming port (PR_LISTEN_PORT, through `extra.defaultListenPort`, which the settings
// store reads at start). Both apps on one phone listening on 6881 made the second one show "Port 6881 is used by another
// app". Only the default changes: a port typed in Settings stays.
//
// Pull request builds also get debugging hooks, written into the manifest here and nowhere else, so the released app has
// none of them: a marker (com.maglev.engine.PR_DEBUG_HOOKS) that turns on WebView inspection at startup, and two receivers
// only the shell can call (android.permission.DUMP): one writes the app's state to a file, the other does an action (add a
// link, press Undo) and writes its answer to a file.
//
// How many hooks a pull request build carries is its debug level, MAGLEV_DEBUG_LEVEL at prebuild (CI sets it from the
// pull request's labels): 0 none, 1 the marker and receiver (the default), 2 also the screen and open sheets in the
// dump (com.maglev.engine.PR_DEBUG_LEVEL). Names work too: off, on, trace. Only a pull request build reads it; any other
// build has level 0 whatever the variable says.
// Docs: https://developer.android.com/build/configure-app-module#change_the_application_id_for_testing
//       https://developer.android.com/build/build-variants#change-app-id
const MARKER = 'maglev-pr-build';
const SUFFIX = '.pr';
const NAME_SUFFIX = ' PR';
/** The PR build's default incoming port; com.maglev keeps 6881. */
const PR_LISTEN_PORT = 6882;

const GRADLE_BLOCK = `
// ${MARKER}
android {
    defaultConfig {
        applicationIdSuffix "${SUFFIX}"
    }
}
`;

const HOOKS_META = 'com.maglev.engine.PR_DEBUG_HOOKS';
const LEVEL_META = 'com.maglev.engine.PR_DEBUG_LEVEL';
const DUMP_RECEIVER = 'com.maglev.engine.debug.DebugDumpReceiver';
const DUMP_ACTION = 'com.livehub.android.pr.DEBUG_DUMP';
const ACTION_RECEIVER = 'com.maglev.engine.debug.DebugActionReceiver';
const DEBUG_ACTION = 'com.livehub.android.pr.DEBUG_ACTION';
/** Every debug receiver: [class, broadcast action]. They share one gate, so they are added and removed together. */
const DEBUG_RECEIVERS = [
  [DUMP_RECEIVER, DUMP_ACTION],
  [ACTION_RECEIVER, DEBUG_ACTION],
];

/** True when this prebuild is a pull request or branch build. */
function isPrBuild(env = process.env) {
  return String(env.MAGLEV_APP_VARIANT || '').trim().toLowerCase() === 'pr';
}

/**
 * The debug level this prebuild bakes in: 0 for anything that is not a pull request build (so a release build never has
 * hooks), else MAGLEV_DEBUG_LEVEL (0/off, 1/on, 2/trace; empty or unknown means 1, today's hooks).
 */
function debugLevel(env = process.env) {
  if (!isPrBuild(env)) return 0;
  const v = String(env.MAGLEV_DEBUG_LEVEL || '').trim().toLowerCase();
  if (v === '0' || v === 'off') return 0;
  if (v === '2' || v === 'trace') return 2;
  return 1;
}

/** Pure transform: append the applicationIdSuffix block to app/build.gradle text. Idempotent. */
function applyPrSuffix(src) {
  if (src.includes(MARKER)) return src;
  if (!/^android\s*\{/m.test(src)) throw new Error('withPrBuild: could not find `android {` block in app/build.gradle');
  return (src.endsWith('\n') ? src : src + '\n') + GRADLE_BLOCK;
}

/**
 * Pure transform: add the debug marker and the shell-only dump and action receivers to a parsed AndroidManifest. Idempotent.
 * Exported with android:permission=DUMP, which apps cannot hold but the shell does, so only adb can send the broadcast.
 * Level 0 adds nothing (and removes what an earlier run added); level 1 is the marker and the receiver; level 2 adds the
 * level meta-data on top.
 */
function applyPrDebugHooks(manifest, level = 1) {
  const app = manifest.manifest && manifest.manifest.application && manifest.manifest.application[0];
  if (!app) throw new Error('withPrBuild: no <application> in AndroidManifest.xml');
  app['meta-data'] = (app['meta-data'] || []).filter((m) => m.$['android:name'] !== HOOKS_META && m.$['android:name'] !== LEVEL_META);
  app.receiver = (app.receiver || []).filter((r) => !DEBUG_RECEIVERS.some(([name]) => name === r.$['android:name']));
  if (level < 1) return manifest;
  app['meta-data'].push({ $: { 'android:name': HOOKS_META, 'android:value': 'true' } });
  if (level >= 2) app['meta-data'].push({ $: { 'android:name': LEVEL_META, 'android:value': '2' } });
  for (const [name, action] of DEBUG_RECEIVERS) {
    app.receiver.push({
      $: {
        'android:name': name,
        'android:exported': 'true',
        'android:permission': 'android.permission.DUMP',
      },
      'intent-filter': [{ action: [{ $: { 'android:name': action } }] }],
    });
  }
  return manifest;
}

function withPrBuild(config) {
  if (!isPrBuild()) return config;
  const { withAppBuildGradle, withAndroidManifest } = require('expo/config-plugins');
  // Expo writes app_name (the launcher label, also used by the icon aliases) from config.name.
  if (!String(config.name || '').endsWith(NAME_SUFFIX)) config.name = `${config.name || 'Maglev'}${NAME_SUFFIX}`;
  config.extra = { ...(config.extra || {}), defaultListenPort: PR_LISTEN_PORT };
  config = withAppBuildGradle(config, (c) => {
    c.modResults.contents = applyPrSuffix(c.modResults.contents);
    return c;
  });
  const level = debugLevel();
  return withAndroidManifest(config, (c) => {
    c.modResults = applyPrDebugHooks(c.modResults, level);
    return c;
  });
}

module.exports = withPrBuild;
module.exports.applyPrSuffix = applyPrSuffix;
module.exports.applyPrDebugHooks = applyPrDebugHooks;
module.exports.isPrBuild = isPrBuild;
module.exports.debugLevel = debugLevel;
module.exports.MARKER = MARKER;
module.exports.SUFFIX = SUFFIX;
module.exports.PR_LISTEN_PORT = PR_LISTEN_PORT;
