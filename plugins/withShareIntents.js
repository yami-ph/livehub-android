// Expo config plugin: accept Android share (ACTION_SEND / ACTION_SEND_MULTIPLE) of magnet text and .torrent files.
// Expo only forwards `intent.data` to JS, and a share carries its payload in extras. So MainActivity rewrites a share
// intent into a VIEW intent in place (before React reads it); app/+native-intent.tsx then handles it like any other
// VIEW. The share, magnet and .torrent intent filters are declared in app.json for MainActivity, then moved to the
// quick share card by applyQuickShareManifest below. Several sources are packed as maglev://share?u=...&u=...
// Android docs: https://developer.android.com/training/sharing/receive
const PACKAGE = 'com.livehub.android';
const MARKER = 'MaglevShareIntent.rewrite';

const KOTLIN = `package ${PACKAGE}

import android.content.Intent
import android.net.Uri
import android.os.Build

/** Rewrites ACTION_SEND / ACTION_SEND_MULTIPLE into ACTION_VIEW so expo-router sees the payload as intent data. */
object MaglevShareIntent {
    private val MAGNET = Regex("magnet:\\\\?[^\\\\s\\"'<>]+", RegexOption.IGNORE_CASE)
    private val TORRENT_URL = Regex("https?://[^\\\\s\\"'<>]+\\\\.torrent(?:\\\\?[^\\\\s\\"'<>]*)?", RegexOption.IGNORE_CASE)
    /** Any other web link in shared text starts a download from a link. Magnets and .torrent links win. */
    private val WEB_URL = Regex("https?://[^\\\\s\\"'<>]+", RegexOption.IGNORE_CASE)

    @JvmStatic
    fun rewrite(intent: Intent?) {
        if (intent == null) return
        val sources: List<String> = when (intent.action) {
            Intent.ACTION_SEND -> listOfNotNull(streamUri(intent)?.toString() ?: textSource(intent))
            Intent.ACTION_SEND_MULTIPLE -> streamUris(intent).map { it.toString() }
            else -> return
        }
        if (sources.isEmpty()) return
        intent.action = Intent.ACTION_VIEW
        intent.data = if (sources.size == 1) {
            Uri.parse(sources[0])
        } else {
            Uri.parse("maglev://share?" + sources.joinToString("&") { "u=" + Uri.encode(it) })
        }
    }

    private fun textSource(intent: Intent): String? {
        val text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString() ?: return null
        return MAGNET.find(text)?.value
            ?: TORRENT_URL.find(text)?.value
            ?: WEB_URL.find(text)?.value?.trimEnd('.', ',', ';', ':', '!', '?', ')', ']', '}')
    }

    @Suppress("DEPRECATION")
    private fun streamUri(intent: Intent): Uri? =
        if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
        else intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)

    @Suppress("DEPRECATION")
    private fun streamUris(intent: Intent): List<Uri> {
        val list: List<Uri>? =
            if (Build.VERSION.SDK_INT >= 33) intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java)
            else intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)
        return list ?: emptyList()
    }
}
`;

/** Pure transform for MainActivity.kt. Idempotent. Throws when the template shape is not recognised. */
function applyMainActivity(src) {
  if (src.includes(MARKER)) return src;
  const onCreate = /(override fun onCreate\(savedInstanceState: Bundle\?\)\s*\{\n)/;
  if (!onCreate.test(src)) throw new Error('withShareIntents: MainActivity.onCreate not found');
  let out = src.replace(
    onCreate,
    `override fun onNewIntent(intent: Intent) {\n    ${MARKER}(intent)\n    super.onNewIntent(intent)\n  }\n\n  $1    ${MARKER}(intent)\n`,
  );
  if (!/^import android\.content\.Intent$/m.test(out)) {
    out = out.replace(/^(package .*\n)/m, '$1\nimport android.content.Intent\n');
  }
  return out;
}

// --- Quick share ---
const QUICK_ACTIVITY = 'com.maglev.engine.share.QuickShareActivity';
/** Fully qualified, like the app icon aliases, so the PR and beta builds (another applicationId) resolve the same class. */
const OPEN_WEB_LINK = 'com.maglev.OpenWebLink';
const A = 'android.intent.action.';
const C = 'android.intent.category.';
/** Shown in the text-selection menu (per-filter label: https://developer.android.com/guide/topics/manifest/intent-filter-element#label). */
const PROCESS_TEXT_LABEL = 'Download with Maglev';
const TORRENT_TYPES = ['application/x-bittorrent', 'application/x-torrent'];
/**
 * Types a browser can attach to an http(s) VIEW when it hands a download to another app. A filter with a mime type
 * matches only an intent that carries a matching data type; a plain link tap has none, so ordinary browsing never
 * reaches Maglev. https://developer.android.com/guide/components/intents-filters#DataTest
 * Whole families, not a list of file types: Firefox and its forks send the server's Content-Type as is, and a server
 * can send any type for a file (an APK, a disk image, a photo, a Word file). A short list left Maglev out of their
 * download prompt for every type it missed, while other download managers that declare every type showed up. No text/*
 * on purpose: an app that opens a page with type text/html must never offer Maglev, and a link typed text/plain
 * reads as a page to the card.
 */
const WEB_MIME_TYPES = ['application/*', 'binary/octet-stream', 'video/*', 'audio/*', 'image/*', 'font/*'];

/**
 * Download manager pickers (issue #89). Kiwi and its forks fill "External download
 * manager" with the apps that answer VIEW http://test.com/file.rar with NO type, then send each download to the chosen
 * activity by name. A typed filter never matches that probe, so this one matches by path instead: any host, a path
 * that ends in a file extension. A page link (/news/article) still matches nothing. Same list as ShareClassify.kt
 * FILE_EXTENSIONS, minus apk, plus torrent. scripts/test-quick-share.js keeps the two lists equal.
 */
const PICKER_EXTENSIONS = [
  'zip', '7z', 'rar', 'tar', 'gz', 'tgz', 'xz', 'bz2', 'iso', 'img', 'dmg', 'exe', 'msi', 'deb',
  'mp4', 'mkv', 'webm', 'avi', 'mov', 'm4v', 'mp3', 'flac', 'wav', 'ogg', 'opus', 'm4a', 'aac',
  'pdf', 'epub', 'cbz', 'cbr', 'torrent',
];
/**
 * PatternMatcher's ".*" stops at the first later match of the next character, so ".*\\.rar" fails on "/v1.2/a.rar".
 * Repeating the pattern with one and two extra dots covers real paths; pathSuffix (API 31+) is exact.
 * https://developer.android.com/guide/topics/manifest/data-element#path
 */
function pickerData() {
  const data = [{ scheme: 'http' }, { scheme: 'https' }, { host: '*' }];
  for (const e of PICKER_EXTENSIONS) {
    data.push({ pathSuffix: `.${e}` });
    for (const pre of ['.*', '.*\\..*', '.*\\..*\\..*']) data.push({ pathPattern: `${pre}\\.${e}` });
  }
  return data;
}

const filter = (actions, categories, data, label) => ({
  ...(label ? { $: { 'android:label': label } } : {}),
  action: actions.map((a) => ({ $: { 'android:name': A + a } })),
  category: categories.map((c) => ({ $: { 'android:name': C + c } })),
  data: data.map((d) => ({ $: Object.fromEntries(Object.entries(d).map(([k, v]) => [`android:${k}`, v])) })),
});

/** The filters the card answers. The first four are the ones MainActivity used to hold (app.json). */
function quickShareFilters() {
  return [
    filter(['VIEW'], ['BROWSABLE', 'DEFAULT'], [{ scheme: 'magnet' }]),
    filter(['VIEW'], ['BROWSABLE', 'DEFAULT'], [
      ...TORRENT_TYPES.map((mimeType) => ({ mimeType })),
      { scheme: 'file', pathPattern: '.*\\.torrent' },
      { scheme: 'content', pathPattern: '.*\\.torrent' },
    ]),
    filter(['SEND'], ['DEFAULT'], [{ mimeType: 'text/plain' }, ...TORRENT_TYPES.map((mimeType) => ({ mimeType }))]),
    filter(['SEND_MULTIPLE'], ['DEFAULT'], TORRENT_TYPES.map((mimeType) => ({ mimeType }))),
    // Text-selection menu in other apps. The card only reads the selection and never returns replacement text.
    // https://developer.android.com/reference/android/content/Intent#ACTION_PROCESS_TEXT
    filter(['PROCESS_TEXT'], ['DEFAULT'], [{ mimeType: 'text/plain' }], PROCESS_TEXT_LABEL),
    // Other browsers, typed downloads. BROWSABLE + DEFAULT because Firefox and android-components browsers list external
    // download managers with VIEW + the download URL + its Content-Type + CATEGORY_BROWSABLE (Browsers.findResolvers),
    // and Android only matches filters that declare every category the intent carries. They then drop every app that
    // also answers an untyped VIEW of a sample page, so Maglev must never answer one. A page can start a BROWSABLE VIEW,
    // so QuickShareActivity always shows the card for it.
    // https://github.com/mozilla-firefox/firefox/blob/main/mobile/android/android-components/components/support/utils/src/main/java/mozilla/components/support/utils/Browsers.kt
    // https://github.com/mozilla-firefox/firefox/blob/main/mobile/android/android-components/components/feature/downloads/src/main/java/mozilla/components/feature/downloads/DownloadsFeature.kt
    filter(['VIEW'], ['BROWSABLE', 'DEFAULT'], [
      { scheme: 'http' }, { scheme: 'https' },
      ...WEB_MIME_TYPES.map((mimeType) => ({ mimeType })),
    ]),
    // Download manager pickers (Kiwi, issue #89): no type, file paths only. DEFAULT only, never BROWSABLE: before
    // Android 12 a BROWSABLE one would offer "Open in Maglev" on every .zip or .mp4 link a page opens, and Chrome would
    // count Maglev as the app for those links. From Android 12 on a link tap or an "Open with" list for a web link only
    // reaches browsers and apps verified for that site, so BROWSABLE would not add Maglev there either.
    // https://developer.android.com/about/versions/12/behavior-changes-all#web-intent-resolution
    filter(['VIEW'], ['DEFAULT'], pickerData()),
  ];
}

/**
 * Makes Maglev a browser in Android's eyes, so "Open with" lists it for a plain web link. Android counts a filter as a
 * browser's when it is VIEW + BROWSABLE with http or https and no host; the default browser role also needs DEFAULT and
 * a filter with no mime type. So this filter must never get a host, a path or a type, or Maglev stops counting.
 * It is an alias, not a second filter on the card: an alias can be switched off on its own (Settings › Browser), and it
 * has its own component name, which Firefox and its forks key on when they drop apps that answer a plain page from
 * their download prompt. The alias gets dropped there; the card, which answers the typed download, stays listed.
 * Enabled in the manifest so it is on for new installs and updates before the app is ever opened.
 * https://android.googlesource.com/platform/frameworks/base/+/refs/heads/main/core/java/android/content/IntentFilter.java
 */
function openWebLinkAlias() {
  return {
    $: {
      'android:name': OPEN_WEB_LINK,
      'android:targetActivity': QUICK_ACTIVITY,
      'android:exported': 'true',
      'android:enabled': 'true',
    },
    'intent-filter': [filter(['VIEW'], ['DEFAULT', 'BROWSABLE'], [{ scheme: 'http' }, { scheme: 'https' }])],
  };
}

/** True for a MainActivity filter the card now owns: any SEND, a magnet, or a .torrent type or path. */
function isShareFilter(f) {
  const actions = (f.action || []).map((a) => a.$['android:name']);
  if (actions.some((a) => a === A + 'SEND' || a === A + 'SEND_MULTIPLE')) return true;
  return (f.data || []).some((d) => {
    const x = d.$ || {};
    return x['android:scheme'] === 'magnet' || /torrent/.test(x['android:mimeType'] || '') || /torrent/.test(x['android:pathPattern'] || '');
  });
}

/** Pure transform for AndroidManifest.xml (the parsed object). Idempotent. Throws when MainActivity is missing. */
function applyQuickShareManifest(manifest) {
  const app = manifest.manifest.application && manifest.manifest.application[0];
  const activities = (app && app.activity) || [];
  const main = activities.find((a) => /(^|\.)MainActivity$/.test(a.$['android:name']));
  if (!main) throw new Error('withShareIntents: MainActivity not found in the manifest');
  main['intent-filter'] = (main['intent-filter'] || []).filter((f) => !isShareFilter(f));
  const quick = {
    $: {
      'android:name': QUICK_ACTIVITY,
      'android:exported': 'true',
      'android:theme': '@style/MaglevQuickShare',
      'android:excludeFromRecents': 'true',
      'android:autoRemoveFromRecents': 'true',
      'android:taskAffinity': '',
      // A second share replaces the card in place (onNewIntent), and a font, language or display size change doesn't
      // rebuild it, so neither starts a second read of the same link.
      'android:launchMode': 'singleTop',
      'android:configChanges': 'orientation|screenSize|keyboardHidden|uiMode|fontScale|locale|density|smallestScreenSize|screenLayout',
    },
    'intent-filter': quickShareFilters(),
  };
  const at = activities.findIndex((a) => a.$['android:name'] === QUICK_ACTIVITY);
  if (at >= 0) activities[at] = quick;
  else activities.push(quick);
  app.activity = activities;
  // Keep the app icon aliases (withAppIcons) and replace only this one.
  app['activity-alias'] = [...(app['activity-alias'] || []).filter((a) => !(a.$ && a.$['android:name'] === OPEN_WEB_LINK)), openWebLinkAlias()];
  return manifest;
}

function withShareIntents(config) {
  const { withMainActivity, withDangerousMod, withAndroidManifest } = require('expo/config-plugins');
  const fs = require('fs');
  const path = require('path');
  config = withMainActivity(config, (c) => {
    if (c.modResults.language !== 'kt') throw new Error('withShareIntents: expected a Kotlin MainActivity');
    c.modResults.contents = applyMainActivity(c.modResults.contents);
    return c;
  });
  config = withAndroidManifest(config, (c) => {
    c.modResults = applyQuickShareManifest(c.modResults);
    return c;
  });
  config = withDangerousMod(config, [
    'android',
    (c) => {
      const dir = path.join(c.modRequest.platformProjectRoot, 'app', 'src', 'main', 'java', ...PACKAGE.split('.'));
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'MaglevShareIntent.kt'), KOTLIN);
      // The video sites and their page paths: one file for TypeScript and Kotlin (videosites/VideoHosts.kt reads the
      // asset), so the share card and the app always agree on what a video link is.
      const assets = path.join(c.modRequest.platformProjectRoot, 'app', 'src', 'main', 'assets');
      fs.mkdirSync(assets, { recursive: true });
      fs.copyFileSync(path.join(c.modRequest.projectRoot, 'constants', 'videoHosts.json'), path.join(assets, 'videoHosts.json'));
      return c;
    },
  ]);
  return config;
}

module.exports = withShareIntents;
module.exports.applyMainActivity = applyMainActivity;
module.exports.KOTLIN = KOTLIN;
module.exports.applyQuickShareManifest = applyQuickShareManifest;
module.exports.OPEN_WEB_LINK = OPEN_WEB_LINK;
module.exports.PROCESS_TEXT_LABEL = PROCESS_TEXT_LABEL;
