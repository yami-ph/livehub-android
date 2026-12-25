/**
 * Static checks for saving HLS and DASH streams. Rust and Kotlin are never
 * compiled locally (CI is the compiler), so this reads the sources: the JNI names agree on all three sides, the error
 * codes and messages agree with the contract, the TS types are there, and the join runs before the copy into the
 * user's folder.
 *
 *   node scripts/test-stream-contract.js
 */
const assert = require('assert');
const fs = require('fs');
const { readRustModule } = require('./lib/rust-module');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const stripKotlinComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

let failed = 0;
function check(name, fn) {
  try {
    fn();
    console.log(`ok   ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name}\n     ${e.message}`);
  }
}

const KT = 'modules/maglev-engine/android/src/main/java/com/maglev/engine';
const jni = read('native/maglev-core/src/jni.rs');
const errorRs = read('native/maglev-core/src/error.rs');
const machine = read('native/maglev-core/src/http_dl/machine.rs');
const nativeCore = stripKotlinComments(read(`${KT}/NativeCore.kt`));
const mod = stripKotlinComments(read(`${KT}/MaglevEngineModule.kt`));
const host = stripKotlinComments(read(`${KT}/EngineHost.kt`));
const muxJobs = stripKotlinComments(read(`${KT}/MuxJobs.kt`));
const muxer = stripKotlinComments(read(`${KT}/storage/StreamMuxer.kt`));
const types = read('modules/maglev-engine/src/MaglevEngine.types.ts');
const bridge = read('modules/maglev-engine/src/MaglevNativeBridge.ts');
const mock = read('modules/maglev-engine/src/MaglevMockEngine.ts');
const streamlinkLive = read(`${KT}/videosites/StreamlinkLiveTest.kt`);
const hlsParser = read('native/maglev-core/src/http_dl/stream/hls.rs');
const streamRun = read('native/maglev-core/src/http_dl/driver/stream_run.rs');
const ctx = read('context/EngineContext.tsx');
const pkg = JSON.parse(read('package.json'));

const CALLS = [
  { jni: 'nativeProbeStream', kotlin: /external fun nativeProbeStream\(url: String, optionsJson: String, timeoutMs: Long\): String/ },
  { jni: 'nativeFinishMux', kotlin: /external fun nativeFinishMux\(id: String, ok: Boolean, errorMessage: String\): String/ },
  { jni: 'nativeMuxProgress', kotlin: /external fun nativeMuxProgress\(id: String, permille: Int\): String/ },
  { jni: 'nativeMp3Open', kotlin: /external fun nativeMp3Open\(path: String, sampleRate: Int, channels: Int, kbps: Int, title: String, artist: String, album: String, track: Int, trackTotal: Int, lyrics: String, cover: ByteArray\): Long/ },
  { jni: 'nativeOpusOpen', kotlin: /external fun nativeOpusOpen\(path: String, head: ByteArray, title: String, artist: String, album: String, track: Int, trackTotal: Int, lyrics: String, cover: ByteArray, coverMime: String\): Long/ },
  { jni: 'nativeMp4Tag', kotlin: /external fun nativeMp4Tag\(src: String, dst: String, title: String, artist: String, album: String, track: Int, trackTotal: Int, lyrics: String, cover: ByteArray, audioOnly: Boolean\): Int/ },
  { jni: 'nativeMp3Encode', kotlin: /external fun nativeMp3Encode\(handle: Long, pcm: ShortArray, count: Int\): Int/ },
  { jni: 'nativeMp3Finish', kotlin: /external fun nativeMp3Finish\(handle: Long\): Int/ },
  { jni: 'nativeMp3Abort', kotlin: /external fun nativeMp3Abort\(handle: Long\)/ },
];

check('JNI names match between jni.rs, NativeCore.kt and the module', () => {
  for (const c of CALLS) {
    assert(new RegExp(`Java_com_maglev_engine_NativeCore_${c.jni}\\b`).test(jni), `${c.jni} missing in jni.rs`);
    assert(c.kotlin.test(nativeCore), `${c.jni} missing or changed in NativeCore.kt`);
  }
  assert(/NativeCore\.nativeProbeStream\(/.test(host), 'EngineHost must call nativeProbeStream');
  assert(/NativeCore\.nativeFinishMux\(/.test(host), 'EngineHost must call nativeFinishMux');
  assert(/AsyncFunction\("probeStream"\)/.test(mod), 'module must expose probeStream');
  assert(/EngineHost\.probeStream\(/.test(mod), 'probeStream must go to EngineHost');
});

const CODES = [
  ['STREAM_PROTECTED', 'STREAM_PROTECTED_MSG', "This stream is protected. Maglev can't save it."],
  ['STREAM_LIVE', 'STREAM_LIVE_MSG', 'This is a live stream. Maglev can only save videos that have an end.'],
  ['STREAM_UNSUPPORTED', 'STREAM_UNSUPPORTED_MSG', "Maglev can't save this kind of stream yet."],
  ['MUX_FAILED', 'MUX_FAILED_MSG', "Couldn't join the video and audio. Try again."],
];

check('error codes and messages in error.rs are the expected ones', () => {
  for (const [code, constName, message] of CODES) {
    assert(errorRs.includes(`"${code}"`), `${code} missing in error.rs as_str`);
    const m = errorRs.match(new RegExp(`pub const ${constName}: &str = "((?:[^"\\\\]|\\\\.)*)";`));
    assert(m, `${constName} missing in error.rs`);
    assert.strictEqual(m[1].replace(/\\"/g, '"'), message, `${constName} text differs from the expected text`);
    assert(machine.includes(`"${code}"`), `${code} missing in machine.rs (DlError::as_str)`);
  }
});

check('TS types and calls are present', () => {
  for (const code of CODES.map((c) => c[0])) assert(types.includes(`'${code}'`), `${code} missing in EngineErrorCode`);
  for (const t of ['StreamProbe', 'StreamVariant', 'StreamAudioTrack', 'StreamSelection', 'DownloadStream']) {
    assert(new RegExp(`export (interface|type) ${t}\\b`).test(types), `${t} missing`);
  }
  assert(/stream\?: StreamSelection;/.test(types), 'DownloadOptions.stream missing');
  assert(/stream\?: DownloadStream \| null;/.test(types), 'DownloadSnapshot.stream missing');
  assert(/probeStream\(url: string, options: DownloadOptions, timeoutMs: number\): Promise<EngineResult<StreamProbe>>/.test(types), 'engine interface probeStream missing');
  assert(/route\('probeStream'/.test(bridge), 'bridge probeStream must route to the module');
  assert(/probeStream\(/.test(mock), 'mock probeStream missing');
  assert(/probeStream: \(url: string, options\?: DownloadOptions\) => Promise<EngineResult<StreamProbe>>/.test(ctx), 'EngineContext must expose probeStream');
  for (const f of ['estBytes', 'durationSec', 'audioTracks', 'variantId', 'segmentsDone', 'segmentsTotal']) {
    assert(types.includes(f), `${f} missing in the TS types`);
  }
});

check('BIGO HLS plugin streams adapt to the existing recorder HLS contract', () => {
  assert(/is_bigo_hls = any\(cls\.__name__ == "BigoHLSStream" for cls in type\(selected\).__mro__\)/.test(streamlinkLive), 'BigoHLSStream protocol metadata must be retained without changing Streamlink');
  assert(/is_hls = isinstance\(selected, HLSStream\)/.test(streamlinkLive), 'HLS subclasses such as BigoHLSStream must use the HLS path');
  assert(/streamProtocol.*bigo-hls/.test(streamlinkLive) && /"streamProtocol" to json\.optString/.test(streamlinkLive), 'BIGO HLS protocol metadata must reach the caller');
  assert(/strip_prefix\("#EXT-X-BIGO-WEB-PROTECTION:"\)/.test(hlsParser) && /bigo_seed = attr\(&parse_attrs\(rest\), "SEED"\)/.test(hlsParser), 'native HLS parsing must read BIGO segment seeds');
  assert(/if let Some\(seed\) = bigo_seed/.test(streamRun) && /decrypt_bigo_packets\(&mut bytes, seed\)/.test(streamRun), 'native HLS fetching must decrypt BIGO TS packets');
  assert(/result\["streamUrl"\] = selected\.url/.test(streamlinkLive) && /result\["headers"\] = dict\(prepared\.headers\)/.test(streamlinkLive), 'the resolved playlist URL and prepared request headers must be preserved');
});

check('the mock engine never invents streams (AGENTS 4.1)', () => {
  const m = mock.slice(mock.indexOf('public probeStream'));
  const body = m.slice(0, m.indexOf('\n  }\n'));
  assert(/STREAM_UNSUPPORTED/.test(body), 'mock probeStream must refuse');
  assert(!/variants/.test(body), 'mock probeStream must not return variants');
});

check('the join runs before the copy into the user folder', () => {
  const poll = host.slice(host.indexOf('private fun pollLocked'));
  const mux = poll.indexOf('runPendingMuxes(downloads)');
  const copy = poll.indexOf('copyStagedDownloads(downloads)');
  assert(mux > 0 && copy > 0, 'both calls must be in pollLocked');
  assert(mux < copy, 'runPendingMuxes must come before copyStagedDownloads');
  const copyFn = host.slice(host.indexOf('private fun copyStagedDownloads'));
  assert(/if \(d\["state"\] != "finished"\) continue/.test(copyFn.slice(0, 600)), 'the copy must only look at finished downloads');
});

check('the join waits in verifying, once per wait, on an IO thread, then tells Rust', () => {
  const fn = host.slice(host.indexOf('private fun runPendingMuxes'));
  const body = fn.slice(0, fn.indexOf('\n    }\n\n') + 8);
  const jobs = stripKotlinComments(read(`${KT}/MuxJobs.kt`));
  assert(/"verifying"/.test(jobs) && /mux_needed/.test(jobs), 'must wait for verifying with mux_needed');
  assert(/started\.add\(id\)/.test(jobs), 'must start each wait once');
  assert(/muxTracker\.claim\(downloads\)/.test(body), 'must ask the tracker which waits are new');
  assert(/ioScope\.launch/.test(body), 'must run on the IO scope');
  assert(/StreamMuxer\.mux\(/.test(body) && /nativeFinishMux\(id, ok,/.test(body), 'must mux then call nativeFinishMux');
});

check('the muxer remuxes without re-encoding and writes through a temp file', () => {
  assert(/MediaExtractorCompat/.test(muxer) && /Mp4Muxer/.test(muxer), 'Media3 extractor and Mp4Muxer');
  assert(!/android\.media\.MediaMuxer/.test(muxer), 'the platform MediaMuxer is not used');
  assert(!/MediaCodec\.(createEncoderByType|createDecoderByType|createByCodecName)/.test(muxer), 'no encoder or decoder');
  assert(/\.mux\.tmp/.test(muxer) && /renameTo\(output\)/.test(muxer), 'temp file then rename');
  assert(/tmp\.delete\(\)/.test(muxer), 'temp file removed on failure');
  const hint = muxer.indexOf('Mp4OrientationData(rotation)');
  assert(hint > 0 && /containsKey\("rotation-degrees"\)/.test(muxer), 'orientation only when the format has one');
  assert(hint < muxer.indexOf('muxer.addTrack(vFormat)'), 'orientation must be added before the first track');
});

check('the part and temp names agree between Rust and Kotlin', () => {
  const rs = read('native/maglev-core/src/http_dl/stream/plan.rs');
  const driver = readRustModule('native/maglev-core/src/http_dl/driver.rs');
  assert(/\{name\}\.video\.part/.test(rs) && /\{name\}\.audio\.part/.test(rs), 'Rust part names');
  assert(/"\$name\.video\.part"/.test(muxJobs) && /"\$name\.audio\.part"/.test(muxJobs), 'Kotlin part names');
  assert(driver.includes('".mux.tmp"') && /\.mux\.tmp/.test(muxer), 'temp name on both sides');
});

check('Rust refuses what the contract refuses and never fetches a key by itself', () => {
  const hls = read('native/maglev-core/src/http_dl/stream/hls.rs');
  const dash = read('native/maglev-core/src/http_dl/stream/dash.rs');
  assert(/Some\("NONE"\)/.test(hls) && /Some\("AES-128"\)/.test(hls), 'NONE and AES-128 handled');
  assert(/Some\(_\) => Err\(StreamError::Protected\)/.test(hls), 'every other METHOD is protected');
  assert(/KEYFORMAT/.test(hls) && /identity/.test(hls), 'KEYFORMAT must be identity');
  assert(/is_http\(&abs\)/.test(hls), 'non-http(s) key links are protected');
  assert(/ContentProtection/.test(dash) && /StreamError::Protected/.test(dash), 'ContentProtection is protected');
  assert(/"dynamic"/.test(dash) && /StreamError::Live/.test(dash), 'dynamic is live');
  assert(/StreamError::Live/.test(hls), 'no ENDLIST is live');
  assert(/MAX_PLAYLIST_BYTES: u64 = 2 \* 1024 \* 1024/.test(read('native/maglev-core/src/http_dl/stream/mod.rs')), 'playlist limit 2 MB');
  assert(/MAX_SEGMENTS: usize = 20_000/.test(read('native/maglev-core/src/http_dl/stream/mod.rs')), '20,000 segments');
  const streamMod = read('native/maglev-core/src/http_dl/stream/mod.rs');
  assert(/DEFAULT_IN_FLIGHT: usize = 6/.test(streamMod), '6 in flight by default');
  assert(/MAX_IN_FLIGHT_BYTES: u64 = 192 \* 1024 \* 1024/.test(streamMod), 'in-flight bytes hard-capped at 192 MiB');
});

check('AES-128: pinned crates, keys in memory only, 16 byte keys, PKCS#7 CBC', () => {
  const cargo = read('native/maglev-core/Cargo.toml');
  assert(/^aes = "=\d+\.\d+\.\d+"/m.test(cargo) && /^cbc = \{ version = "=\d+\.\d+\.\d+"/m.test(cargo), 'aes and cbc pinned exactly');
  assert(/^roxmltree = "=\d+\.\d+\.\d+"/m.test(cargo), 'roxmltree pinned exactly');
  const run = read('native/maglev-core/src/http_dl/driver/stream_run.rs');
  assert(/v\.len\(\) == 16/.test(run), 'keys must be exactly 16 bytes');
  assert(/HashMap<String, \[u8; 16\]>/.test(run), 'key cache is an in-memory map');
  assert(!/(info|warn|debug|error)!\([^)]*(k\.uri|key)/.test(run), 'keys and key links are never logged');
  const fetch = read('native/maglev-core/src/http_dl/stream/fetch.rs');
  assert(/Pkcs7/.test(fetch) && /Aes128CbcDec/.test(fetch), 'PKCS#7 CBC decryption');
  const sidecar = read('native/maglev-core/src/http_dl/sidecar.rs');
  assert(!/key|iv\b/i.test(sidecar.slice(sidecar.indexOf('pub struct TrackSide'), sidecar.indexOf('pub struct Sidecar'))), 'no key material in the sidecar');
});

check('segments go through the shared download rules', () => {
  const run = read('native/maglev-core/src/http_dl/driver/stream_run.rs');
  for (const needle of ['stall_step', 'stall_retry', 'after_break', 'transient(', 'pacer.reserve', 'prepare_for_download', 'estimate_volume_total', 'client_for_id', 'pin_lan_host']) {
    assert(run.includes(needle), `${needle} must be used by the stream transfer`);
  }
  assert(/404 \| 410 =>/.test(run) && /Event::Auth/.test(run), '404/410 on a segment asks for a new link');
});

check('direct HTTP live recordings share the native live lifecycle', () => {
  const driver = readRustModule('native/maglev-core/src/http_dl/driver.rs');
  const actions = read('native/maglev-core/src/http_dl/driver/actions.rs');
  const transfer = read('native/maglev-core/src/http_dl/driver/transfer.rs');
  assert(/pub live_recording: bool/.test(read('native/maglev-core/src/http_dl/driver/options.rs')), 'native add option');
  assert(/#\[serde\(default\)\]\s*pub live_recording: bool/.test(driver), 'persisted record marker');
  assert(/"live_recording": r\.live_recording/.test(actions), 'snapshot marker');
  assert(/rec\.live_recording \|\| rec\.stream/.test(actions), 'native Stop accepts both transports');
  assert(/if !rec\.live_recording \{/.test(transfer) && /Reply::Body \{ offset: held, total: None \}/.test(transfer), 'direct HTTP reconnect appends at the held offset');
  assert(/self\.stream_body_with_base\(&id, resp, &file, offset, None/.test(transfer), 'live HTTP body uses append offset');
});

check('the snapshot carries stream and the mux layout', () => {
  const driver = readRustModule('native/maglev-core/src/http_dl/driver.rs');
  assert(/"stream": r\.stream/.test(driver) && /"segments_done"/.test(driver) && /"segments_total"/.test(driver), 'stream object');
  assert(/"mux_needed":/.test(driver), 'mux_needed');
  assert(/"remux_to_mp4": r\.remux_to_mp4/.test(driver) && /d\["remux_to_mp4"\]/.test(muxJobs), 'the mux job learns a stream waits to be rewrapped into MP4');
  assert(/"extract_audio": r\.extract_audio/.test(driver), 'extract_audio');
  assert(/E::Verifying|S::Verifying, E::MuxFailed/.test(machine) || /\(S::Verifying, E::MuxFailed\)/.test(machine), 'MuxFailed row');
});

check('a single MPEG-TS stream is rewrapped into MP4 and kept as .ts when that fails', () => {
  const driver = readRustModule('native/maglev-core/src/http_dl/driver.rs');
  const run = read('native/maglev-core/src/http_dl/driver/stream_run.rs');
  // Saved with the download; records from before the field load as false and keep their .ts name.
  assert(/#\[serde\(default\)\]\s*pub remux_to_mp4: bool/.test(driver), 'DlRecord.remux_to_mp4 with a serde default');
  // Set once, from the plan, never for an audio save.
  assert(/let rewrap = !extract && resolved\.remuxable_ts\(st\.kind\)/.test(run), 'the flag follows the plan, not a switch');
  assert(/rec\.remux_to_mp4 = rewrap/.test(run), 'the flag is set when the name is picked');
  // The rewrap waits like a join, and a failed one finishes as .ts instead of MUX_FAILED.
  assert(/resolved\.mux_needed\(\) \|\| extract \|\| rewrap/.test(run), 'a rewrap waits in verifying');
  assert(/fn keep_as_ts/.test(run) && /if self\.keep_as_ts\(id, message\)/.test(run), 'finish_mux keeps the .ts on a failed rewrap');
  assert(/rec\.ts_fallback\.clone\(\)\.unwrap_or_else\(\|\| ts_name\(&old\)\)/.test(driver), 'the kept stream is renamed to .ts');
  // The .ts name is saved before the rename, so a restart between the two finds the renamed file.
  assert(/pub ts_fallback: Option<String>/.test(driver) && /self\.save\(\);\s*self\.dispatch_if/.test(run), 'the .ts name is saved before the rename');
  // Kotlin rewraps through the existing join with the one file as both inputs; no platform muxer, no ADTS unpacker.
  assert(/writeJoin\(source, source, dest, durable, rewrap = true\)/.test(muxer), 'StreamMuxer.remux reuses writeJoin');
  assert(/fun canRewrap\(/.test(muxer) && /timeJumps\(/.test(muxer), 'codec and timestamp checks before and during the rewrap');
  assert(!/android\.media\.MediaMuxer/.test(muxer) && !fs.existsSync(path.join(ROOT, `${KT}/storage/AdtsAac.kt`)), 'no platform muxer path');
  assert(/StreamMuxer\.remux\(/.test(host), 'EngineHost hands the rewrap to StreamMuxer.remux');
});

check('audio extraction wires extract_audio from TS -> Rust -> Kotlin without re-encoding', () => {
  const driver = readRustModule('native/maglev-core/src/http_dl/driver.rs');
  assert(/pub extract_audio: bool/.test(driver), 'Rust DownloadOptions/DlRecord extract_audio');
  assert(/remove_file\(part_path\(&folder, &rec\.name\)\)/.test(driver), 'Rust finish_files cleans extracted .part');
  assert(/"extract_audio"/.test(muxJobs) && /\$name\.part/.test(muxJobs), 'MuxJobs reads extract_audio and .part');
  assert(/StreamMuxer\.extractAudio\(/.test(host), 'EngineHost calls StreamMuxer.extractAudio');
  assert(/fun extractAudio\(/.test(muxer) && /firstTrack\(ex, "audio\/"\)/.test(muxer), 'StreamMuxer extracts audio track cleanly');
  assert(types.includes('extractAudio?: boolean'), 'TS types expose extractAudio');
});

check('the contract test runs with npm test', () => {
  assert(pkg.scripts.test.includes('node scripts/test-stream-contract.js'), 'package.json test must run this file');
});

if (failed) {
  console.log(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log('\nall stream contract checks passed');
