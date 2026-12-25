package com.maglev.engine

import java.nio.ByteBuffer

/**
 * JNI holder. Symbols resolve to `Java_com_maglev_engine_NativeCore_<name>`.
 * Every call takes and returns UTF-8 JSON, except the bitfield buffer.
 * Call these only from a background dispatcher, never from the JS or main thread.
 */
object NativeCore {
    @JvmField
    val loaded: Boolean

    @JvmField
    val loadError: String?

    init {
        var ok = false
        var err: String? = null
        try {
            System.loadLibrary("maglev_core")
            // A stale .so with old symbols loads fine but throws here. That must read as unavailable.
            nativeVersion()
            ok = true
        } catch (e: LinkageError) {
            err = e.message ?: "maglev_core could not be loaded"
        } catch (e: SecurityException) {
            err = e.message ?: "maglev_core load denied"
        }
        loaded = ok
        loadError = err
    }

    @JvmStatic external fun nativeInit(configJson: String, sessionDir: String, defaultDownloadDir: String): String
    @JvmStatic external fun nativeShutdown(): String
    /** Gives Rust a debrid key (empty string forgets it). Process-wide; works before nativeInit. */
    @JvmStatic external fun nativeSetDebridToken(service: String, token: String): String
    // Debrid jobs and sign-in. `nativeDebridSignInPoll` is the only answer that holds a key; Kotlin saves it and never forwards it.
    @JvmStatic external fun nativeAddDebridTorrent(source: String, optionsJson: String): String
    @JvmStatic external fun nativeDebridJobAction(id: String, action: String): String
    @JvmStatic external fun nativeDebridChooseFiles(id: String, filesJson: String): String
    @JvmStatic external fun nativeDebridToTorrent(id: String): String
    @JvmStatic external fun nativeDebridRefreshLink(id: String): String
    @JvmStatic external fun nativeDebridCheck(service: String, source: String): String
    @JvmStatic external fun nativeDebridSignInStart(service: String): String
    @JvmStatic external fun nativeDebridSignInPoll(service: String): String
    @JvmStatic external fun nativeDebridSignInCancel(service: String): String
    @JvmStatic external fun nativeDebridCheckKey(service: String, key: String): String
    @JvmStatic external fun nativeDebridAccount(service: String): String
    @JvmStatic external fun nativeResolveMetadata(source: String, timeoutMs: Long): String
    @JvmStatic external fun nativeResolveActivity(infoHash: String): String
    @JvmStatic external fun nativeCancelResolve(infoHash: String): String
    @JvmStatic external fun nativeAddTorrent(source: String, optionsJson: String): String
    /** Continue for a torrent held for another app's files. Blocks for the whole copy. [io] is a [com.maglev.engine.storage.Takeover.Io]. */
    @JvmStatic external fun nativeTakeOver(id: String, io: Any): String
    @JvmStatic external fun nativeCancelTakeOver(id: String): String
    /** Continue for another app's shorter file under a download's name. Blocks for the copy. */
    @JvmStatic external fun nativeTakeOverDownload(id: String, io: Any): String
    /** Ids whose take-over Android cut short: `{value: [id]}`. */
    @JvmStatic external fun nativeTakeOversWaiting(): String
    @JvmStatic external fun nativeListTorrents(): String
    @JvmStatic external fun nativeGetDetail(id: String): String
    @JvmStatic external fun nativePause(id: String): String
    @JvmStatic external fun nativeResume(id: String): String
    @JvmStatic external fun nativeResumeAnyway(id: String): String
    /** Free bytes of the SAF target in staging mode, or -1 when not staging; the resume admission reads it. */
    @JvmStatic external fun nativeSetTargetFree(bytes: Long): String
    /** JSON array of the link download ids with an automatic retry scheduled; the resume admission counts only those errors. */
    @JvmStatic external fun nativeSetRetrying(idsJson: String): String
    /** [user]: the Recheck the user tapped (it answers missing files); false for Maglev's own check. */
    @JvmStatic external fun nativeRecheck(id: String, user: Boolean): String
    @JvmStatic external fun nativeDelete(id: String, deleteFiles: Boolean): String
    @JvmStatic external fun nativeSetIncludedFiles(id: String, indicesJson: String): String
    @JvmStatic external fun nativeSetFilePriorities(id: String, json: String): String
    @JvmStatic external fun nativeRemoveFiles(id: String, indicesJson: String): String
    @JvmStatic external fun nativeReannounce(id: String): String
    @JvmStatic external fun nativeAddTrackers(id: String, urlsJson: String): String
    @JvmStatic external fun nativeRemoveTracker(id: String, url: String): String
    @JvmStatic external fun nativeExportTorrent(id: String, destPath: String): String
    @JvmStatic external fun nativeSetGlobalLimits(downBps: Long, upBps: Long): String
    @JvmStatic external fun nativeApplyConfig(configJson: String): String
    @JvmStatic external fun nativeGetEffectiveConfig(): String
    @JvmStatic external fun nativeSetTransfersAllowed(allowed: Boolean, reason: String): String
    @JvmStatic external fun nativeSetNetworkMetered(metered: Boolean): String
    @JvmStatic external fun nativeSetNetworkOff(off: Boolean): String
    @JvmStatic external fun nativeNetworkChanged(): String
    // Boost (Wi-Fi and mobile data together). All process-wide and safe before nativeInit. A handle of 0 turns it off and
    // cancels every mobile connection before the call returns.
    @JvmStatic external fun nativeSetBoostNetwork(handle: Long): String
    @JvmStatic external fun nativeSetBoostLimit(json: String): String
    @JvmStatic external fun nativeResetBoostCount(): String
    @JvmStatic external fun nativeBoostStatus(): String
    @JvmStatic external fun nativeGetPieceBitfield(id: String, out: ByteBuffer): Int
    @JvmStatic external fun nativeSetTorrentLimits(id: String, json: String): String
    @JvmStatic external fun nativeSetTorrentStopWhenDone(id: String, json: String): String
    @JvmStatic external fun nativeMoveStorage(id: String, destDir: String): String
    @JvmStatic external fun nativeSetHealth(id: String, tag: String): String
    @JvmStatic external fun nativeReleaseToHealth(id: String): String
    @JvmStatic external fun nativeScanFileHealth(): String
    @JvmStatic external fun nativeFileHealth(id: String): String
    @JvmStatic external fun nativeResolveFiles(id: String, action: String, indicesJson: String, dir: String): String
    @JvmStatic external fun nativeStreamUrl(id: String, fileIndex: Int): String
    // URL downloads
    @JvmStatic external fun nativeProbeUrl(url: String, optionsJson: String, timeoutMs: Long): String
    @JvmStatic external fun nativeAddDownload(url: String, optionsJson: String): String
    @JvmStatic external fun nativePauseDownload(id: String): String
    /** Gracefully ends an active live recording and finalizes its saved segments. */
    @JvmStatic external fun nativeStopLiveRecording(id: String): String
    @JvmStatic external fun nativeResumeDownload(id: String): String
    @JvmStatic external fun nativeResumeDownloadAnyway(id: String): String
    @JvmStatic external fun nativeResolveExistingDownload(id: String, action: String): String
    @JvmStatic external fun nativeRetryDownload(id: String): String
    @JvmStatic external fun nativeRemoveDownload(id: String, deleteFiles: Boolean): String
    /** Removes an unfinished download with its partial file; refuses one that has finished. */
    @JvmStatic external fun nativeCancelDownload(id: String): String
    @JvmStatic external fun nativeRefreshDownloadUrl(id: String, url: String, optionsJson: String): String
    @JvmStatic external fun nativeSetDownloadLimits(id: String, json: String): String
    @JvmStatic external fun nativeAllowLanHost(id: String): String
    // Stream downloads, HLS and DASH. `errorMessage` is "" when there is none.
    @JvmStatic external fun nativeProbeStream(url: String, optionsJson: String, timeoutMs: Long): String
    @JvmStatic external fun nativeFinishMux(id: String, ok: Boolean, errorMessage: String): String
    /** Kotlin's progress of a sound conversion in thousandths, -1 unknown. The reply is ignored. */
    @JvmStatic external fun nativeMuxProgress(id: String, permille: Int): String
    // MP3 encoder (not JSON). Open returns a handle, 0 on failure and -1 when the storage is full. Encode and Finish return
    // 0 when done, 1 when the storage is full and 2 for any other failure. `title`, `artist`, `album` and `cover` may be
    // empty; `track` (the song's place on its album or in its playlist) and `trackTotal` are 0 when unknown.
    @JvmStatic external fun nativeMp3Open(path: String, sampleRate: Int, channels: Int, kbps: Int, title: String, artist: String, album: String, track: Int, trackTotal: Int, lyrics: String, cover: ByteArray): Long
    @JvmStatic external fun nativeMp3Encode(handle: Long, pcm: ShortArray, count: Int): Int
    @JvmStatic external fun nativeMp3Finish(handle: Long): Int
    @JvmStatic external fun nativeMp3Abort(handle: Long)
    // Ogg Opus writer (not JSON). Open takes the OpusHead packet and writes the header pages; it returns a handle, 0 on
    // failure and -1 when the storage is full. Write and Finish return 0 when done, 1 when the storage is full and 2 for
    // any other failure. `title`, `artist`, `album` and `cover` may be empty; `track` and `trackTotal` are 0 when unknown.
    @JvmStatic external fun nativeOpusOpen(path: String, head: ByteArray, title: String, artist: String, album: String, track: Int, trackTotal: Int, lyrics: String, cover: ByteArray, coverMime: String): Long
    @JvmStatic external fun nativeOpusWrite(handle: Long, packet: ByteArray): Int
    @JvmStatic external fun nativeOpusFinish(handle: Long): Int
    @JvmStatic external fun nativeOpusAbort(handle: Long)
    // MP4 and M4A tags (not JSON). Writes a copy of `src` at `dst` (which must not exist) with the title, artist, album,
    // track number (0: none), the album's or playlist's size (`trackTotal`, 0: unknown), lyrics (may be empty) and cover (JPEG
    // or PNG, may be empty). Returns 0 done, 1 the storage is full, 2 any other failure, 3 not a plain MP4 it can tag (rewrite
    // it with the muxer first). `audioOnly` refuses a picture track.
    @JvmStatic external fun nativeMp4Tag(src: String, dst: String, title: String, artist: String, album: String, track: Int, trackTotal: Int, lyrics: String, cover: ByteArray, audioOnly: Boolean): Int
    // Lyrics found after a song was saved (not JSON). Writes a copy of the MP3, Opus or M4A at `src` to `dst` (which must
    // not exist) with `lyrics` (plain text) as its lyrics tag, everything else kept. Returns 0 done, 1 the storage is full,
    // 2 any other failure, 3 not a file it can add lyrics to. Not synced.
    @JvmStatic external fun nativeAddLyrics(src: String, dst: String, lyrics: String): Int
    // A saved video's tags, chapters and subtitle tracks (not JSON back). Writes a copy of `src` at `dst` (which must not
    // exist) with what `specJson` names ({title, artist, date, description, chapters: [{start_ms, title}], subtitles:
    // [{path, language, name}]}) and `cover` (JPEG or PNG, may be empty). Same replies as nativeMp4Tag.
    @JvmStatic external fun nativeMp4Embed(src: String, dst: String, specJson: String, cover: ByteArray): Int
    @JvmStatic external fun nativeSortPreview(requestJson: String): String
    @JvmStatic external fun nativeVersion(): String
    // The browser's filter engine (native/maglev-core/src/filters). Blocking calls, never on the main thread;
    // nativeFiltersCheck is the only one request threads call, and it answers an Int (1 block, 0 allow,
    // 2 a block an exception overrides, -1 no engine, -2 an address the engine can't read).
    @JvmStatic external fun nativeFiltersCompile(epoch: Long, listsJson: String, outPath: String): String
    @JvmStatic external fun nativeFiltersLoad(path: String, epoch: Long): String
    @JvmStatic external fun nativeFiltersCheck(url: String, sourceUrl: String, type: String, method: String): Int
    @JvmStatic external fun nativeFiltersInspect(path: String, format: String, oldPath: String): String
    @JvmStatic external fun nativeFiltersDrop(epoch: Long): String
    // Element hiding (phase 2). Pure reads of the engine in use, safe on any thread.
    @JvmStatic external fun nativeFiltersCosmetic(url: String): String
    @JvmStatic external fun nativeFiltersHiddenIds(classesJson: String, idsJson: String, exceptionsJson: String): String
    // Scriptlets and redirects (phase 3).
    @JvmStatic external fun nativeFiltersResources(path: String): String
    @JvmStatic external fun nativeFiltersRedirect(url: String, sourceUrl: String, type: String, method: String): String
    @JvmStatic external fun nativeFiltersRewrite(url: String, sourceUrl: String): String
}
