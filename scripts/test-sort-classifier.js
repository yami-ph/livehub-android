#!/usr/bin/env node
// File-type classifier & sortPreview contract and vector check (#225 Step 1).
// Needs Node 22.18+ (runs TypeScript sources directly via type stripping).
process.removeAllListeners('warning');

const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

let passed = 0;
let failed = 0;
function check(name, cond, extra) {
  if (cond) {
    passed++;
    console.log(`  ok   ${name}`);
  } else {
    failed++;
    console.error(`  FAIL ${name}${extra ? ` (${extra})` : ''}`);
  }
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function main() {
  console.log('boundary and layer wiring');
  const boundary = read('handbook/engine-boundary.md');
  const libRs = read('native/maglev-core/src/lib.rs');
  const sortRs = read('native/maglev-core/src/sort.rs');
  const jniRs = read('native/maglev-core/src/jni.rs');
  const nativeCore = read('modules/maglev-engine/android/src/main/java/com/maglev/engine/NativeCore.kt');
  const modKt = read('modules/maglev-engine/android/src/main/java/com/maglev/engine/MaglevEngineModule.kt');
  const typesTs = read('modules/maglev-engine/src/MaglevEngine.types.ts');
  const bridgeTs = read('modules/maglev-engine/src/MaglevNativeBridge.ts');
  const engineHost = read('modules/maglev-engine/android/src/main/java/com/maglev/engine/EngineHost.kt');
  const addDownload = read('app/add-download.tsx');

  check('engine-boundary documents sortPreview and nativeSortPreview', boundary.includes('`sortPreview(') && boundary.includes('`nativeSortPreview`'));
  check('lib.rs registers pure sort module', /\bpub mod sort;/.test(libRs));
  check('sort.rs exports category, torrent_category, and sort_preview_json', sortRs.includes('pub fn category(') && sortRs.includes('pub fn torrent_category(') && sortRs.includes('pub fn sort_preview_json('));
  check('jni.rs exports Java_com_maglev_engine_NativeCore_nativeSortPreview inside guarded', /Java_com_maglev_engine_NativeCore_nativeSortPreview[\s\S]*guarded\(/.test(jniRs));
  check('NativeCore.kt declares external nativeSortPreview', /@JvmStatic external fun nativeSortPreview\(requestJson: String\): String/.test(nativeCore));
  check('MaglevEngineModule.kt exposes AsyncFunction("sortPreview") off JS thread via native()', /AsyncFunction\("sortPreview"\)[\s\S]*?native\(promise\)\s*\{\s*NativeCore\.nativeSortPreview\(/.test(modKt));
  check('MaglevEngine.types.ts defines SortPreviewRequest, SortPreviewResult and sortPreview()', typesTs.includes('interface SortPreviewRequest') && typesTs.includes('interface SortPreviewResult') && typesTs.includes('sortPreview(request: SortPreviewRequest): Promise<SortPreviewResult>;'));
  check('MaglevNativeBridge.ts registers sortPreview in READ_METHODS and routes it', /export const READ_METHODS[^;]*'sortPreview'/s.test(bridgeTs) && /public async sortPreview\(request: SortPreviewRequest\)/.test(bridgeTs));

  // Verify every documented extension in sort.rs is matched cleanly in both Rust and mock.
  const { mockEngine } = await import('../modules/maglev-engine/src/MaglevMockEngine.ts');

  console.log('\nextensions -> folders');
  const extTable = {
    Videos: 'mp4 mkv avi mov webm m4v wmv flv ts m2ts mts mpg mpeg 3gp ogv vob divx srt ass ssa vtt sub idx sup'.split(' '),
    Music: 'mp3 flac ogg oga opus wav m4a aac wma alac aiff ape mka'.split(' '),
    Images: 'jpg jpeg png gif webp bmp heic heif avif svg tif tiff'.split(' '),
    Documents: 'pdf txt md rtf doc docx odt xls xlsx ods csv ppt pptx odp epub mobi azw3 djvu cbz cbr nfo html htm'.split(' '),
    Archives: 'zip rar 7z tar gz bz2 xz zst tgz iso img dmg'.split(' '),
    Apps: 'apk xapk apks apkm aab'.split(' '),
    Other: ['bin', 'cue', 'xyz'],
  };

  for (const [folder, exts] of Object.entries(extTable)) {
    for (const ext of exts) {
      const r = await mockEngine.sortPreview({ name: `sample.${ext.toUpperCase()}` });
      check(`.${ext} -> ${folder}`, eq(r, { folder, known: true }), JSON.stringify(r));
      if (folder !== 'Other') {
        check(`sort.rs lists "${ext}"`, sortRs.includes(`"${ext}"`));
      }
    }
  }

  console.log('\npriority, Content-Type, paths, torrents, unknown');
  check('extension without leading/trailing dot -> Other', eq(await mockEngine.sortPreview({ name: '.nomedia' }), { folder: 'Other', known: true }) && eq(await mockEngine.sortPreview({ name: 'README' }), { folder: 'Other', known: true }));
  check('nested path uses basename extension', eq(await mockEngine.sortPreview({ name: 'Show.S01/Ep01.mkv' }), { folder: 'Videos', known: true }) && eq(await mockEngine.sortPreview({ name: 'dir.mp4/README' }), { folder: 'Other', known: true }));
  check('extension wins over conflicting Content-Type', eq(await mockEngine.sortPreview({ name: 'song.mp3', contentType: 'video/mp4' }), { folder: 'Music', known: true }));
  check('Content-Type fallback strips params', eq(await mockEngine.sortPreview({ name: 'download', contentType: 'video/mp4; codecs="avc1"' }), { folder: 'Videos', known: true }));
  check('Content-Type only (no name yet)', eq(await mockEngine.sortPreview({ contentType: 'application/pdf' }), { folder: 'Documents', known: true }));
  check('application/octet-stream without name -> unknown', eq(await mockEngine.sortPreview({ contentType: 'application/octet-stream' }), { folder: null, known: false }));
  check('binary/* without name -> unknown', eq(await mockEngine.sortPreview({ contentType: 'binary/octet-stream' }), { folder: null, known: false }));
  check('application/octet-stream with name -> Other', eq(await mockEngine.sortPreview({ name: 'blob.bin', contentType: 'application/octet-stream' }), { folder: 'Other', known: true }));
  check('empty request -> unknown', eq(await mockEngine.sortPreview({}), { folder: null, known: false }));

  check('torrent follows largest chosen file (name/size)', eq(await mockEngine.sortPreview({
    files: [
      { name: 'Show/eng.srt', size: 50_000 },
      { name: 'Show/album.flac', size: 40_000_000 },
      { name: 'Show/Episode.mkv', size: 1_200_000_000 },
    ],
  }), { folder: 'Videos', known: true }));

  check('torrent follows largest chosen file (path/length)', eq(await mockEngine.sortPreview({
    files: [
      { path: 'Pack/readme.txt', length: 100 },
      { path: 'Pack/installer.apk', length: 5_000_000 },
    ],
  }), { folder: 'Apps', known: true }));

  check('torrent tie breaks in favour of first listed file', eq(await mockEngine.sortPreview({
    files: [
      { name: 'song.mp3', size: 1000 },
      { name: 'movie.mp4', size: 1000 },
    ],
  }), { folder: 'Music', known: true }));

  check('torrent with no chosen files -> unknown', eq(await mockEngine.sortPreview({ files: [] }), { folder: null, known: false }));

  console.log('folder names are cut between grapheme clusters');
  const { cleanSortFolderName } = await import('../modules/maglev-engine/src/sortFolders.ts');
  const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}';
  check('family emoji is never cut', cleanSortFolderName(family.repeat(12)) === family.repeat(8));
  const flag = '\u{1F1EE}\u{1F1F3}';
  check('flags are kept whole', cleanSortFolderName(flag.repeat(40)) === flag.repeat(25));
  check('half a flag at the limit is dropped', cleanSortFolderName('a'.repeat(63) + flag) === 'a'.repeat(63));
  check('decomposed accent is kept or dropped as one', cleanSortFolderName('a'.repeat(63) + 'e\u0301') === 'a'.repeat(63) && cleanSortFolderName('a'.repeat(62) + 'e\u0301') === 'a'.repeat(62) + 'e\u0301');
  check('variation selector stays with its base', cleanSortFolderName('a'.repeat(63) + '\u2764\uFE0F') === 'a'.repeat(63));
  check('plain emoji still stop at 200 bytes', Array.from(cleanSortFolderName('\u{1F3AC}'.repeat(70))).length === 50);

  // Sort by type is on for a new install only: saved settings from before it existed (an update, an old backup) keep it off.
  const { migrateSettings } = await import('../modules/maglev-engine/src/MaglevSettingsStore.ts');
  const { DEFAULT_SETTINGS } = await import('../modules/maglev-engine/src/MaglevSettings.types.ts');
  check('a new install starts with Sort by type on', DEFAULT_SETTINGS.storage.sortByType.enabled === true);
  check('settings saved by 1.2 load it off', migrateSettings({ version: 1, settings: { storage: {} } }).storage.sortByType.enabled === false);
  check('a saved choice of on stays on', migrateSettings({ settings: { storage: { sortByType: { enabled: true } } } }).storage.sortByType.enabled === true);
  const { SORT_CATEGORY_IDS } = await import('../modules/maglev-engine/src/sortFolders.ts');
  check('Livestream is a configurable eighth category', DEFAULT_SETTINGS.storage.sortByType.folders.livestream === 'Livestream' && SORT_CATEGORY_IDS.includes('livestream'));
  check('native category is explicit, not inferred from extensions', sortRs.includes('Livestream') && sortRs.includes('"livestream"'));
  check('Android storage labels and health probes include Livestream', (engineHost.match(/"livestream" to "Livestream"/g) || []).length === 2);
  check('Streamlink Add preview shows Livestream, not the .ts Videos guess', addDownload.includes('previewFolder: streamlinkLive ? sortFolders.livestream : previewFolder') && addDownload.includes('streamlinkLive ? sortFolders.livestream : previewFolder'));
  check('Streamlink recordings use timestamped MP4 filenames', addDownload.includes('streamlinkRecordingFileName') && addDownload.includes('${timestamp}_${safeStem}.mp4') && addDownload.includes('name: streamlinkRecordingFileName('));
  check('direct HTTP Streamlink recordings request native MP4 remux', addDownload.includes('remuxLiveToMp4: resolved.streamKind !== \'hls\'') && typesTs.includes('remuxLiveToMp4?: boolean'));


  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main();
