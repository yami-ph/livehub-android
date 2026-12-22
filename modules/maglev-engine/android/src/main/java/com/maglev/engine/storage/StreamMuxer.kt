package com.maglev.engine.storage

import android.content.Context
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.os.StatFs
import android.os.SystemClock
import android.util.Log
import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.util.MediaFormatUtil
import androidx.media3.container.Mp4OrientationData
import androidx.media3.datasource.FileDataSource
import androidx.media3.extractor.DefaultExtractorsFactory
import androidx.media3.extractor.ExtractorsFactory
import androidx.media3.extractor.ts.DefaultTsPayloadReaderFactory
import androidx.media3.inspector.MediaExtractorCompat
import androidx.media3.muxer.BufferInfo
import androidx.media3.muxer.Mp4Muxer
import androidx.media3.muxer.SeekableMuxerOutput
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.nio.ByteBuffer

/**
 * Joins the video part and the audio part of a saved HLS or DASH stream into one mp4, without re-encoding. The parts
 * are MPEG-TS, MP4 or WebM files that Rust wrote by concatenating segments or downloaded whole; Media3's extractors read
 * both and Media3's `Mp4Muxer` writes the result. The platform muxer wrote only H.264 and HEVC (AV1 from Android 14) into
 * an mp4 and refused VP9 and Opus outright; see [canJoin] for what is accepted now. Blocking: call it on an IO thread.
 *
 * The file under the real name only ever appears whole: the muxer writes to `<output>.mux.tmp` next to it, and a
 * rename in the same folder puts it in place once it is complete. Temp files are deleted on any failure. Nothing
 * here logs a path or a link.
 *
 * Why there are two routes: the muxer seeks back to patch headers and, even batched, writes in many pieces. In a shared folder
 * such as Download/Maglev every one of those writes goes through Android's shared-storage layer, which made a 35 MB
 * join take over a minute. So when the save folder is shared storage and there is room, the join is written in the
 * app's own storage first and then copied over in large sequential writes, which that layer handles quickly.
 */
object StreamMuxer {
    /** A failure with a message that is safe to hand to Rust (no paths, no links). */
    class MuxException(message: String) : Exception(message)

    /**
     * A last step on a finished join before it takes the real name: writes [to] from the join [from], whole and synced to
     * disk, and returns true; or returns false and leaves no [to], and the join is kept as it is. Must never throw.
     * VideoEmbed's step puts a video's tags, chapters and subtitles in.
     */
    fun interface Finisher {
        fun write(from: File, to: File): Boolean
    }

    /** How one join went, for the timing log. Sizes and times only. */
    data class JoinReport(val route: String, val reason: String, val muxMs: Long, val copyMs: Long, val bytes: Long)

    private const val TAG = "StreamMuxer"
    private const val MIN_SAMPLE_BUFFER = 4 * 1024 * 1024
    private const val COPY_BUFFER = 1024 * 1024
    private const val WORK_DIR = "join"

    /** Room kept free on top of the joined file: the mp4 index and anything else writing at the same time. */
    internal const val SPACE_MARGIN = 32L * 1024 * 1024

    /** Media3's muxer reserves 20% more than the data written so far while it works, so the file peaks above its final size. */
    private const val MUX_SLACK_DIVISOR = 5L

    /** A part may end this much short of the length its own header declares before the join counts it as cut off. */
    private const val TRUNCATION_SLACK_US = 2_000_000L

    private const val MIME_H264 = "video/avc"
    private const val MIME_H265 = "video/hevc"
    private const val MIME_VP9 = "video/x-vnd.on2.vp9"
    private const val MIME_AV1 = "video/av01"
    private const val MIME_AAC = "audio/mp4a-latm"
    private const val MIME_OPUS = "audio/opus"

    /** Shown when the parts are fine but this pair of formats can't go into one mp4. Plain words, no codec names. */
    const val CANT_JOIN = "This video and sound can't be joined into one file."
    private const val JOIN_FAILED = "Couldn't join the video and audio. Try again."
    private const val EXTRACT_FAILED = "Couldn't take the sound from this video. Try again."
    private const val STORAGE_FULL = "Not enough space. Free up some storage, then try again."
    private const val NO_SOUND = "This video has no sound track"
    private const val AUDIO_UNSUPPORTED = "This video's sound format isn't supported for audio only"

    /**
     * Opus inside an mp4 is off. Media3 1.11 writes the Opus setup box (`dOps`) with the wrong byte order, so the file
     * would not play; the fix is in 1.12. Flip this when the dependency moves to a 1.12 release. Opus in an mp4 also
     * plays only from Android 10, so a picker should still prefer AAC whenever a site offers it.
     */
    internal const val OPUS_IN_MP4 = false

    private val JOINABLE_VIDEO = setOf(MIME_H264, MIME_H265, MIME_VP9, MIME_AV1)

    private fun joinableAudio(): Set<String> = if (OPUS_IN_MP4) setOf(MIME_AAC, MIME_OPUS) else setOf(MIME_AAC)

    /**
     * Whether Maglev can put a video track and an audio track, given as Android MIME types, into one mp4. This is
     * what `Mp4Muxer` accepts (H.264, H.265, VP9 and AV1 video; AAC audio), narrowed to what Maglev ships: no
     * Dolby Vision, no VP8/H.263/MPEG-4 video and no Vorbis/AMR audio, which no site offers and nobody tested. A
     * pair this refuses fails fast with [CANT_JOIN], so a picker should not offer it.
     */
    fun canJoin(videoMime: String?, audioMime: String?): Boolean =
        videoMime?.lowercase() in JOINABLE_VIDEO && audioMime?.lowercase() in joinableAudio()

    /**
     * Whether a single MPEG-TS stream can be rewrapped into an mp4: H.264 or H.265 picture, and AAC sound or none. That
     * is what every gallery, chat app and TV plays from an mp4. Anything else keeps the `.ts` it downloaded as, which
     * the players that can decode it already open.
     */
    fun canRewrap(videoMime: String?, audioMime: String?): Boolean =
        videoMime?.lowercase() in REWRAP_VIDEO && (audioMime == null || audioMime.lowercase() == MIME_AAC)

    private val REWRAP_VIDEO = setOf(MIME_H264, MIME_H265)

    /** A frame reordered for decoding steps back by a fraction of a second; a clock restart at an ad break does more. */
    private const val MAX_STEP_BACK_US = 1_000_000L

    /** No stream has this long a gap between two frames of one track; an ad break cut out of the stream can. */
    private const val MAX_STEP_AHEAD_US = 10_000_000L

    /**
     * True when a track's next sample time [t] breaks from the latest time seen so far, [maxUs] (`Long.MIN_VALUE`
     * before the first sample): the clock went backwards or leapt ahead, as at an `#EXT-X-DISCONTINUITY` where an ad
     * is spliced in. An mp4 track has one clock, so such a stream would play out of order or freeze; it stays a `.ts`.
     */
    internal fun timeJumps(maxUs: Long, t: Long): Boolean =
        maxUs != Long.MIN_VALUE && (t < maxUs - MAX_STEP_BACK_US || t > maxUs + MAX_STEP_AHEAD_US)

    /** Whether a track's sound can be copied out into an `.m4a`. */
    fun canExtractAudio(audioMime: String?): Boolean = audioMime?.lowercase() in joinableAudio()

    /**
     * The Android MIME type for a codec name as yt-dlp reports it (`vcodec` / `acodec`: `avc1.640028`, `vp09.00.40.08`,
     * `av01.0.08M.08`, `hvc1.1.6.L93`, `mp4a.40.2`, `opus`), or null when it isn't one Maglev knows. Lets a picker ask
     * [canJoinCodecs] without knowing MIME types.
     */
    fun mimeForCodec(codec: String?): String? {
        val c = codec?.trim()?.lowercase() ?: return null
        return when {
            c.startsWith("avc1") || c.startsWith("avc3") || c == "h264" -> MIME_H264
            c.startsWith("hvc1") || c.startsWith("hev1") || c == "h265" || c == "hevc" -> MIME_H265
            c.startsWith("vp09") || c == "vp9" -> MIME_VP9
            c.startsWith("av01") || c == "av1" -> MIME_AV1
            c.startsWith("mp4a.40.") || c == "mp4a" || c == "aac" -> MIME_AAC
            c == "opus" -> MIME_OPUS
            else -> null
        }
    }

    /** [canJoin] for yt-dlp codec names. */
    fun canJoinCodecs(vcodec: String?, acodec: String?): Boolean =
        canJoin(mimeForCodec(vcodec), mimeForCodec(acodec)) && vp9ProfileIsPlain(vcodec)

    /**
     * False for a VP9 codec name whose profile isn't 0 (`vp09.01` 4:4:4, `vp09.02` 10-bit HDR, `vp09.03`). This is the
     * rule for the SDR list the Quick card uses; the Download options screen lists HDR VP9 (profile 2) as its own
     * rows and the join takes it ([vp9Joinable]), so a wrong box can't slip in for any other profile.
     */
    internal fun vp9ProfileIsPlain(codec: String?): Boolean {
        val c = codec?.trim()?.lowercase() ?: return true
        if (!c.startsWith("vp09.")) return true
        val profile = c.removePrefix("vp09.").substringBefore('.').toIntOrNull() ?: return false
        return profile == 0
    }

    /** The message for a join or an extraction that failed on something the platform reported. */
    internal fun failedMessage(extractAudio: Boolean): String = if (extractAudio) EXTRACT_FAILED else JOIN_FAILED

    /** The platform's own words and class name stay in the log: they can carry a path and mean nothing to a person. */
    private fun logFailure(t: Throwable, message: String) {
        Log.w(TAG, "$message (${t.javaClass.simpleName}: ${t.message?.take(200)})")
    }

    /**
     * The VP9 setup data (WebM `CodecPrivate` form: id, length 1, value, for profile, level, bit depth and chroma) for
     * a file that has none. Profile 0 is 8 bit and profile 2 is 10 bit, both 4:2:0. The level is the smallest VP9 level
     * whose picture size and sample rate hold the video, so 4K at 60 frames a second gets 5.1, not 5.0. Players take it
     * as a hint, but it should still be true. An unknown frame rate counts as 30.
     */
    internal fun vp9Setup(width: Int, height: Int, frameRate: Float = 0f, bitDepth: Int = 8): ByteArray {
        val area = width.toLong() * height.toLong()
        val fps = if (frameRate > 0f) frameRate.toDouble() else 30.0
        val rate = area * fps
        val level = VP9_LEVELS.firstOrNull { area <= it.maxArea && rate <= it.maxRate }?.level ?: 62
        val profile = if (bitDepth > 8) 2 else 0
        return byteArrayOf(1, 1, profile.toByte(), 2, 1, level.toByte(), 3, 1, bitDepth.toByte(), 4, 1, 1)
    }

    private class Vp9Level(val level: Int, val maxArea: Long, val maxRate: Long)

    /** VP9 levels in order, with the largest picture and the highest luma sample rate each allows. */
    private val VP9_LEVELS = listOf(
        Vp9Level(10, 36_864L, 829_440L),
        Vp9Level(11, 73_728L, 2_764_800L),
        Vp9Level(20, 122_880L, 4_608_000L),
        Vp9Level(21, 245_760L, 9_216_000L),
        Vp9Level(30, 552_960L, 20_736_000L),
        Vp9Level(31, 983_040L, 36_864_000L),
        Vp9Level(40, 2_228_224L, 83_558_400L),
        Vp9Level(41, 2_228_224L, 160_432_128L),
        Vp9Level(50, 8_912_896L, 311_951_360L),
        Vp9Level(51, 8_912_896L, 588_251_136L),
        Vp9Level(52, 8_912_896L, 1_176_502_272L),
        Vp9Level(60, 35_651_584L, 1_176_502_272L),
        Vp9Level(61, 35_651_584L, 2_353_004_544L),
        Vp9Level(62, 35_651_584L, 4_706_009_088L),
    )

    /**
     * Which extractor feeds the muxer next: the one whose next sample is earlier. A null time means that extractor has
     * ended. The end is the extractor having no sample at all, never a negative time: a sample before the start of the
     * edit list (AAC priming, B-frame offsets) legitimately has a time below zero.
     */
    internal fun nextSource(videoTimeUs: Long?, audioTimeUs: Long?): Source = when {
        videoTimeUs == null && audioTimeUs == null -> Source.NONE
        audioTimeUs == null -> Source.VIDEO
        videoTimeUs == null -> Source.AUDIO
        videoTimeUs <= audioTimeUs -> Source.VIDEO
        else -> Source.AUDIO
    }

    internal enum class Source { VIDEO, AUDIO, NONE }

    /** Both tracks start at the same instant in the output: the earlier first sample (negative or not) becomes time zero. */
    internal fun timeBase(firstVideoUs: Long?, firstAudioUs: Long?): Long =
        listOfNotNull(firstVideoUs, firstAudioUs).minOrNull() ?: 0L

    /** The time of the sample an extractor is on, or null when it has none left. */
    private fun nextTime(ex: MediaExtractorCompat): Long? = if (ex.sampleTrackIndex < 0) null else ex.sampleTime

    /**
     * True when a track stopped well before the length its own header declares. Media3 treats a read error as the end
     * of the file, so a part cut off by a dropped download would otherwise join into a short video and count as done.
     * [durationUs] is null when the header doesn't say, which can't be checked.
     */
    internal fun endsTooEarly(lastSampleUs: Long, durationUs: Long?): Boolean {
        if (durationUs == null || durationUs <= 0) return false
        val allowed = maxOf(TRUNCATION_SLACK_US, durationUs / 20)
        return durationUs - lastSampleUs > allowed
    }

    private fun durationOf(media: MediaFormat): Long? =
        if (media.containsKey(MediaFormat.KEY_DURATION)) media.getLong(MediaFormat.KEY_DURATION) else null

    /** True when [t] or anything it was caused by says the disk is full. */
    internal fun isOutOfSpace(t: Throwable): Boolean {
        var c: Throwable? = t
        var depth = 0
        while (c != null && depth++ < 8) {
            if (c is IOException) {
                val m = c.message ?: ""
                if (m.contains("ENOSPC") || m.contains("No space left", ignoreCase = true)) return true
            }
            c = c.cause
        }
        return false
    }

    /** Rotation in degrees if the format has a valid one (0, 90, 180, 270), else null. */
    internal fun validRotation(degrees: Int?): Int? = degrees?.takeIf { it == 0 || it == 90 || it == 180 || it == 270 }

    /**
     * True when a join through app storage fits. The parts stay until the joined file is in place, so the join needs
     * one file of [need] bytes in app storage and one more in the save folder. When both are the same volume (the
     * usual case for internal storage, which reports the same total size through either path) both come out of
     * the same free space.
     */
    internal fun roomForWork(need: Long, workFree: Long, workTotal: Long, destFree: Long, destTotal: Long): Boolean {
        val sameVolume = workTotal == destTotal
        val peak = need + need / MUX_SLACK_DIVISOR
        val margin = SPACE_MARGIN + need / MUX_SLACK_DIVISOR
        return if (sameVolume) workFree >= peak + need + margin
        else workFree >= peak + margin && destFree >= need + SPACE_MARGIN
    }

    /** A file name that is safe whatever the download id holds. */
    internal fun workName(id: String): String = id.replace(Regex("[^A-Za-z0-9_-]"), "_").take(80) + ".mp4"

    private fun workDir(context: Context): File = File(context.noBackupFilesDir, WORK_DIR)

    /**
     * Deletes every leftover join file in app storage. A join that was cut short (Android closed Maglev, the phone
     * restarted) leaves one behind, and nothing else would ever remove it. Call once per process, before any join
     * starts, so it can never delete a file a running join is writing.
     */
    fun sweepWork(context: Context): Int {
        val files = workDir(context).listFiles() ?: return 0
        var n = 0
        for (f in files) if (f.delete()) n++
        return n
    }

    /**
     * Deletes `*.mux.tmp` files in [folders]. A join written straight into the save folder that was cut short leaves
     * a half-finished file there, which plays but is never the result. Call once per process before any join starts,
     * so it can't delete one that is being written.
     */
    fun sweepTemp(folders: Collection<File>): Int {
        var n = 0
        for (folder in folders.toSet()) {
            val files = try { folder.listFiles() } catch (_: Throwable) { null } ?: continue
            for (f in files) if (f.isFile && f.name.endsWith(".mux.tmp") && f.delete()) n++
        }
        return n
    }

    /** True when [folder] is inside storage only this app can see, where writes are already fast. */
    private fun isAppStorage(context: Context, folder: File): Boolean {
        val roots = ArrayList<File>()
        context.filesDir.parentFile?.let { roots.add(it) }
        for (d in context.getExternalFilesDirs(null)) d?.parentFile?.let { roots.add(it) }
        val path = try { folder.canonicalPath } catch (_: Throwable) { folder.absolutePath }
        return roots.any { root ->
            val r = try { root.canonicalPath } catch (_: Throwable) { root.absolutePath }
            path == r || path.startsWith(r + File.separator)
        }
    }

    /**
     * Joins [video] and [audio] into [output] by the fastest safe route, and says which one it took. The work file
     * for download [id] lives in app storage and is gone when this returns, whatever happened.
     */
    fun mux(context: Context, id: String, video: File, audio: File, output: File, finish: Finisher? = null): JoinReport =
        runWithRoute(context, id, video.length() + audio.length(), output, finish = finish) { dest, durable ->
            writeJoin(video, audio, dest, durable)
        }

    /**
     * Rewraps a downloaded single MPEG-TS stream [source] into the mp4 [output] by the fastest safe route, without
     * re-encoding: the join above with the one file as both inputs, its picture from one read and its sound from the
     * other. Throws [MuxException] when it can't be done ([canRewrap], [timeJumps], the muxer refusing); the caller
     * then keeps the `.ts`.
     */
    fun remux(context: Context, id: String, source: File, output: File, finish: Finisher? = null): JoinReport =
        runWithRoute(context, id, source.length(), output, finish = finish) { dest, durable ->
            writeJoin(source, source, dest, durable, rewrap = true)
        }

    /** [remux] straight into the save folder, through `<output>.mux.tmp`. */
    fun remux(source: File, output: File) = writeDirect(output) { dest, durable ->
        writeJoin(source, source, dest, durable, rewrap = true)
    }

    /**
     * Copies the audio track of [source] into [output] (`.m4a`, no re-encoding) by the fastest safe route.
     */
    fun extractAudio(context: Context, id: String, source: File, output: File): JoinReport =
        runWithRoute(context, id, source.length(), output, extractAudio = true) { dest, durable ->
            writeExtractAudio(source, dest, durable)
        }

    private fun runWithRoute(
        context: Context,
        id: String,
        bytes: Long,
        output: File,
        extractAudio: Boolean = false,
        finish: Finisher? = null,
        write: (dest: File, durable: Boolean) -> Unit,
    ): JoinReport {
        val folder = output.parentFile ?: return direct(output, "no folder", bytes, extractAudio, finish, write)
        if (isAppStorage(context, folder)) return direct(output, "parts in app storage", bytes, extractAudio, finish, write)
        val dir = workDir(context)
        dir.mkdirs()
        val fits = try {
            val w = StatFs(dir.path)
            val d = StatFs(folder.path)
            roomForWork(bytes, w.availableBytes, w.totalBytes, d.availableBytes, d.totalBytes)
        } catch (_: IllegalArgumentException) {
            false
        }
        if (!fits) return direct(output, "not enough free space for a copy", bytes, extractAudio, finish, write)
        return viaWork(output, File(dir, workName(id)), bytes, extractAudio, finish, write)
    }

    private fun direct(
        output: File,
        reason: String,
        bytes: Long,
        extractAudio: Boolean = false,
        finish: Finisher? = null,
        write: (dest: File, durable: Boolean) -> Unit,
    ): JoinReport {
        val t0 = SystemClock.elapsedRealtime()
        writeDirect(output, extractAudio, finish, write)
        return JoinReport("save folder", reason, SystemClock.elapsedRealtime() - t0, 0L, bytes)
    }

    internal fun viaWork(
        output: File,
        work: File,
        bytes: Long,
        extractAudio: Boolean = false,
        finish: Finisher? = null,
        write: (dest: File, durable: Boolean) -> Unit,
    ): JoinReport {
        if (output.exists()) throw MuxException("The output file already exists")
        val tmp = File(output.parentFile, output.name + ".mux.tmp")
        work.delete()
        tmp.delete()
        val runMsg = failedMessage(extractAudio)
        val copyMsg = if (extractAudio) "Couldn't copy the audio file into the save folder. Try again." else "Couldn't copy the joined file into the save folder. Try again."
        val moveMsg = if (extractAudio) "Couldn't move the audio file into place. Try again." else "Couldn't move the joined file into place. Try again."
        var stage = runMsg
        try {
            val t0 = SystemClock.elapsedRealtime()
            // No sync here: the work file is thrown away after the copy, and a cut-short join starts over.
            write(work, false)
            val t1 = SystemClock.elapsedRealtime()
            stage = copyMsg
            // The last step writes the save folder's copy itself, in the same large writes; without it, a plain copy.
            if (finish == null || !finishSafely(finish, work, tmp)) copyDurably(work, tmp)
            work.delete()
            if (!tmp.renameTo(output)) throw MuxException(moveMsg)
            return JoinReport("app storage", "save folder is shared storage", t1 - t0, SystemClock.elapsedRealtime() - t1, bytes)
        } catch (e: MuxException) {
            work.delete()
            tmp.delete()
            throw e
        } catch (t: Throwable) {
            work.delete()
            tmp.delete()
            throw MuxException(if (isOutOfSpace(t)) STORAGE_FULL else stage).also { logFailure(t, stage) }
        }
    }

    /** Copies [from] to [to] in large writes and syncs it, so a rename after this never shows an empty file. */
    private fun copyDurably(from: File, to: File) {
        FileInputStream(from).use { input ->
            FileOutputStream(to).use { out ->
                input.copyTo(out, COPY_BUFFER)
                out.flush()
                out.fd.sync()
            }
        }
    }

    /**
     * Remuxes [video] and [audio] into [output] through `<output>.mux.tmp` in the same folder. Throws [MuxException]
     * when the parts can't be read or written. [output] must not exist.
     */
    fun mux(video: File, audio: File, output: File) = writeDirect(output) { dest, durable ->
        writeJoin(video, audio, dest, durable)
    }

    /**
     * Copies the audio track of [source] into [output] through `<output>.mux.tmp` in the same folder without
     * re-encoding. Throws [MuxException] when [source] has no audio track or can't be read/written.
     */
    fun extractAudio(source: File, output: File) = writeDirect(output, extractAudio = true) { dest, durable ->
        writeExtractAudio(source, dest, durable)
    }

    internal fun writeDirect(
        output: File,
        extractAudio: Boolean = false,
        finish: Finisher? = null,
        write: (dest: File, durable: Boolean) -> Unit,
    ) {
        if (output.exists()) throw MuxException("The output file already exists")
        val tmp = File(output.parentFile, output.name + ".mux.tmp")
        // The last step's copy, next to the join; also swept as a `.mux.tmp` when a join is cut short.
        val finished = File(output.parentFile, output.name + ".tag.mux.tmp")
        tmp.delete()
        finished.delete()
        val runMsg = failedMessage(extractAudio)
        val moveMsg = if (extractAudio) "Couldn't move the audio file into place. Try again." else "Couldn't move the joined file into place. Try again."
        try {
            write(tmp, true)
            // The finished copy takes the name only once it is whole; the plain join is kept until then, and is the
            // result whenever the step gives up.
            if (finish != null && finishSafely(finish, tmp, finished)) {
                if (finished.renameTo(output)) {
                    tmp.delete()
                    return
                }
                finished.delete()
            }
            if (!tmp.renameTo(output)) throw MuxException(moveMsg)
        } catch (e: MuxException) {
            tmp.delete()
            finished.delete()
            throw e
        } catch (t: Throwable) {
            tmp.delete()
            finished.delete()
            logFailure(t, runMsg)
            throw MuxException(if (isOutOfSpace(t)) STORAGE_FULL else runMsg)
        }
    }

    /** Runs [finish]; anything it throws counts as giving up, and a half-written [to] is removed. */
    private fun finishSafely(finish: Finisher, from: File, to: File): Boolean {
        val ok = try {
            finish.write(from, to)
        } catch (t: Throwable) {
            Log.w(TAG, "last step skipped (${t.javaClass.simpleName})")
            false
        }
        if (!ok) to.delete()
        return ok
    }

    private fun firstTrack(ex: MediaExtractorCompat, prefix: String): Int {
        for (i in 0 until ex.trackCount) {
            val mime = ex.getTrackFormat(i).getString(MediaFormat.KEY_MIME) ?: continue
            if (mime.startsWith(prefix)) return i
        }
        return -1
    }

    private fun mimeOf(ex: MediaExtractorCompat, track: Int): String? =
        ex.getTrackFormat(track).getString(MediaFormat.KEY_MIME)?.lowercase()

    /**
     * MPEG-TS parts: count a key frame that isn't an IDR picture (a stream that opens on a recovery point), or Media3's
     * muxer drops the video until a flagged key frame and a stream that never has one loses all of it.
     */
    private fun extractors(): ExtractorsFactory {
        val defaults = DefaultExtractorsFactory().setTsExtractorFlags(
            DefaultTsPayloadReaderFactory.FLAG_ALLOW_NON_IDR_KEYFRAMES or DefaultTsPayloadReaderFactory.FLAG_DETECT_ACCESS_UNITS,
        )
        // Prefer the compatibility reader only when it sniffs legacy FLV/HEVC (codec ID 12).
        // Every other input continues through Media3's normal extractor list.
        return ExtractorsFactory { arrayOf(FlvHevcExtractor(), *defaults.createExtractors()) }
    }

    /** One downloaded part, open for reading. The descriptor must outlive the extractor, which reads through it. */
    private class Part(file: File) : AutoCloseable {
        private val input = FileInputStream(file)
        val ex = MediaExtractorCompat(extractors(), FileDataSource.Factory())

        init {
            try {
                ex.setDataSource(input.fd)
            } catch (t: Throwable) {
                close()
                throw t
            }
        }

        override fun close() {
            try { ex.release() } catch (_: Throwable) {}
            try { input.close() } catch (_: Throwable) {}
        }
    }

    /** The extractor's track format as the muxer wants it, with the VP9 setup data the muxer insists on filled in. */
    private fun toFormat(media: MediaFormat): Format {
        val f = MediaFormatUtil.createFormatFromMediaFormat(media)
        if (f.sampleMimeType == MIME_VP9 && (f.initializationData.isEmpty() || f.initializationData[0].size <= 3)) {
            // YouTube's WebM files carry no VP9 setup data; the mp4 box needs profile, level, bit depth and chroma.
            val depth = vp9BitDepth(f.colorInfo?.lumaBitdepth, f.colorInfo?.colorTransfer)
            return f.buildUpon().setInitializationData(listOf(vp9Setup(f.width, f.height, f.frameRate, depth))).build()
        }
        return f
    }

    /**
     * True for a VP9 track the setup data can't describe correctly: anything but plain 8-bit (profile 0) or 10-bit
     * (profile 2, the kind HDR10 and HLG video uses), both 4:2:0. A wrong box makes players pick the wrong decoder.
     */
    private fun isUnsupportedVp9(f: Format): Boolean {
        if (f.sampleMimeType != MIME_VP9) return false
        val stated = vp9ProfileAndDepth(f.initializationData.firstOrNull())
        val (profile, depth) = stated ?: (0 to vp9BitDepth(f.colorInfo?.lumaBitdepth, f.colorInfo?.colorTransfer))
        return !vp9Joinable(profile, depth)
    }

    /** The VP9 profile and bit depth the joiner writes into an mp4: 8-bit profile 0, or 10-bit profile 2 (HDR). */
    internal fun vp9Joinable(profile: Int, bitDepth: Int): Boolean =
        (profile == 0 && bitDepth == 8) || (profile == 2 && bitDepth == 10)

    /**
     * The bit depth of a VP9 picture: what the container or the stream states, else 10 when the picture is HDR (PQ or
     * HLG transfer, which no 8-bit VP9 uses), else 8. The extractor defaults an unstated depth to 8, so the transfer
     * is the second witness for a WebM that says nothing.
     */
    internal fun vp9BitDepth(stated: Int?, colorTransfer: Int?): Int = when {
        stated != null && stated > 8 -> stated
        colorTransfer == C.COLOR_TRANSFER_ST2084 || colorTransfer == C.COLOR_TRANSFER_HLG -> 10
        else -> 8
    }

    /**
     * The profile and bit depth stated by VP9 setup data, in either form: the WebM `CodecPrivate` one ([vp9Setup]:
     * id, length 1, value; id 1 profile, id 3 bit depth) or the mp4 `vpcC` one (version 1, three flag bytes, profile,
     * level, then bit depth in the top four bits of the next byte). Null when it is neither, or states no depth.
     */
    internal fun vp9ProfileAndDepth(csd: ByteArray?): Pair<Int, Int>? {
        if (csd == null || csd.size < 4) return null
        if (csd[0] == 1.toByte() && csd[1] == 0.toByte() && csd[2] == 0.toByte() && csd[3] == 0.toByte()) {
            if (csd.size < 7) return null
            return csd[4].toInt() to ((csd[6].toInt() and 0xFF) shr 4)
        }
        var profile: Int? = null
        var depth: Int? = null
        var i = 0
        while (i + 2 < csd.size) {
            val id = csd[i].toInt()
            val len = csd[i + 1].toInt()
            if (len < 1 || i + 2 + len > csd.size) break
            val value = csd[i + 2].toInt() and 0xFF
            if (id == 1) profile = value
            if (id == 3) depth = value
            i += 2 + len
        }
        return if (profile != null && depth != null) profile to depth else null
    }

    /** Reads the sample the extractor is on into [buf], growing the buffer when the sample is larger than it. */
    private fun readSample(ex: MediaExtractorCompat, buf: ByteBuffer): Pair<ByteBuffer, Int> {
        buf.clear()
        return try {
            buf to ex.readSampleData(buf, 0)
        } catch (_: RuntimeException) {
            val need = ex.sampleSize
            if (need <= buf.capacity() || need > Int.MAX_VALUE) throw MuxException(JOIN_FAILED)
            val bigger = ByteBuffer.allocate(need.toInt())
            bigger to ex.readSampleData(bigger, 0)
        }
    }

    private fun syncFile(dest: File) {
        FileOutputStream(dest, true).use { it.fd.sync() }
    }

    /** Closes the muxer, which also closes the file. After a failure the half file is the caller's to delete. */
    private fun closeQuietly(muxer: Mp4Muxer?, out: FileOutputStream) {
        try { if (muxer != null) muxer.close() else out.close() } catch (_: Throwable) { try { out.close() } catch (_: Throwable) {} }
    }

    /**
     * Media3's extractors hand out H.264 and H.265 with start codes (Annex B), whatever the container, because that is
     * what a decoder wants. The muxer's default converter turns them into the length-prefixed form an mp4 holds, and
     * leaves every other codec alone, so it must always stay on.
     */
    internal fun newMuxer(out: FileOutputStream): Mp4Muxer =
        Mp4Muxer.Builder(SeekableMuxerOutput.of(out))
            // Samples are written in batches: a few large writes, not one tiny write per frame.
            .setSampleBatchingEnabled(true)
            .setSampleCopyingEnabled(true)
            // The default reserves about 380 KB of `free` space at the front for metadata, so a small join came out far
            // larger than the sum of its parts. Off, the file is the parts plus well under 1%, and the size shown is true.
            .setAttemptStreamableOutputEnabled(false)
            .build()

    /**
     * Writes the joined mp4 to [dest], which the caller deletes on failure. With [durable] the file is synced to
     * disk once at the end, so the rename that follows never exposes an empty file after a power cut.
     *
     * Media3's extractors read both parts and its `Mp4Muxer` writes them, so VP9, AV1 and H.265 pictures go into an mp4
     * on every Android version, which the platform muxer can't do. The file is opened as a plain descriptor, not a
     * path, so the platform doesn't sync it on every write.
     */
    private fun writeJoin(video: File, audio: File, dest: File, durable: Boolean, rewrap: Boolean = false) {
        Part(video).use { vp ->
            Part(audio).use { ap ->
                val vx = vp.ex
                val ax = ap.ex
                val vIdx = firstTrack(vx, "video/")
                val aIdx = firstTrack(ax, "audio/")
                if (vIdx < 0) throw MuxException("The video part has no video track")
                // A rewrapped stream with no sound track becomes a picture-only mp4.
                if (aIdx < 0 && !rewrap) throw MuxException("The audio part has no audio track")
                val aMime = if (aIdx >= 0) mimeOf(ax, aIdx) else null
                val vMime = mimeOf(vx, vIdx)
                val fits = if (rewrap) canRewrap(vMime, aMime) else canJoin(vMime, aMime)
                if (rewrap && !fits) Log.w(TAG, "rewrap rejected: video=$vMime audio=$aMime")
                if (!fits) throw MuxException(CANT_JOIN)
                vx.selectTrack(vIdx)
                if (aIdx >= 0) ax.selectTrack(aIdx)
                val vMedia = vx.getTrackFormat(vIdx)
                val aMedia = if (aIdx >= 0) ax.getTrackFormat(aIdx) else null
                val vFormat = toFormat(vMedia)
                val aFormat = aMedia?.let { toFormat(it) }
                if (isUnsupportedVp9(vFormat)) throw MuxException(CANT_JOIN)

                val out = FileOutputStream(dest)
                var muxer: Mp4Muxer? = null
                try {
                    muxer = newMuxer(out)
                    // Only when the stream says so ("rotation-degrees" is MediaFormat.KEY_ROTATION, API 23).
                    val rotation = validRotation(if (vMedia.containsKey("rotation-degrees")) vMedia.getInteger("rotation-degrees") else null)
                    if (rotation != null && rotation != 0) muxer.addMetadataEntry(Mp4OrientationData(rotation))
                    val vTrack = muxer.addTrack(vFormat)
                    // Without a sound track the audio side never feeds the muxer (see audioTime), so its track id is
                    // never used; the video one only stands in to keep the type.
                    val aTrack = if (aFormat != null) muxer.addTrack(aFormat) else vTrack
                    val audioTime = { if (aFormat != null) nextTime(ax) else null }

                    val base = timeBase(nextTime(vx), audioTime())
                    var buf = ByteBuffer.allocate(sampleBufferSize(*listOfNotNull(vMedia, aMedia).toTypedArray()))
                    var videoSamples = 0L
                    var audioSamples = 0L
                    var lastVideoUs = Long.MIN_VALUE
                    var lastAudioUs = Long.MIN_VALUE
                    var maxVideoUs = Long.MIN_VALUE
                    var maxAudioUs = Long.MIN_VALUE
                    while (true) {
                        val source = nextSource(nextTime(vx), audioTime())
                        if (source == Source.NONE) break
                        val ex = if (source == Source.VIDEO) vx else ax
                        val track = if (source == Source.VIDEO) vTrack else aTrack
                        val (b, size) = readSample(ex, buf)
                        buf = b
                        if (size < 0) {
                            // This extractor has nothing more; the loop moves on to the other one.
                            ex.unselectTrack(if (source == Source.VIDEO) vIdx else aIdx)
                            continue
                        }
                        val flags = if (ex.sampleFlags and MediaExtractor.SAMPLE_FLAG_SYNC != 0) MediaCodec.BUFFER_FLAG_KEY_FRAME else 0
                        val t = ex.sampleTime
                        if (rewrap) {
                            val previousMax = if (source == Source.VIDEO) maxVideoUs else maxAudioUs
                            if (timeJumps(previousMax, t)) {
                                Log.w(TAG, "rewrap rejected: timestamp discontinuity track=$source previous=$previousMax next=$t")
                                throw MuxException(CANT_JOIN)
                            }
                        }
                        muxer.writeSampleData(track, buf, BufferInfo(maxOf(0L, t - base), size, flags))
                        if (source == Source.VIDEO) {
                            videoSamples++
                            lastVideoUs = t
                            maxVideoUs = maxOf(maxVideoUs, t)
                        } else {
                            audioSamples++
                            lastAudioUs = t
                            maxAudioUs = maxOf(maxAudioUs, t)
                        }
                        ex.advance()
                    }
                    // A track with no samples would still be written as an empty track and counted as a success.
                    if (videoSamples == 0L || (aFormat != null && audioSamples == 0L)) throw MuxException(JOIN_FAILED)
                    val audioShort = aMedia != null && endsTooEarly(lastAudioUs, durationOf(aMedia))
                    if (endsTooEarly(lastVideoUs, durationOf(vMedia)) || audioShort) {
                        throw MuxException(JOIN_FAILED)
                    }
                    val done = muxer
                    muxer = null
                    done.close()
                } catch (t: Throwable) {
                    closeQuietly(muxer, out)
                    throw t
                }
                if (durable) syncFile(dest)
            }
        }
    }

    /** Copies only the audio track from a combined video file into [dest] (an mp4 container, no re-encoding). */
    private fun writeExtractAudio(source: File, dest: File, durable: Boolean) {
        Part(source).use { part ->
            val ex = part.ex
            val aIdx = firstTrack(ex, "audio/")
            if (aIdx < 0) throw MuxException(NO_SOUND)
            ex.selectTrack(aIdx)
            if (ex.sampleTrackIndex < 0) throw MuxException(NO_SOUND)
            val aMedia = ex.getTrackFormat(aIdx)
            if (!canExtractAudio(mimeOf(ex, aIdx))) throw MuxException(AUDIO_UNSUPPORTED)
            val aFormat = toFormat(aMedia)

            val out = FileOutputStream(dest)
            var muxer: Mp4Muxer? = null
            var wroteSample = false
            try {
                muxer = newMuxer(out)
                val aTrack = muxer.addTrack(aFormat)
                val base = timeBase(null, nextTime(ex))
                var buf = ByteBuffer.allocate(sampleBufferSize(aMedia))
                var lastUs = Long.MIN_VALUE
                while (ex.sampleTrackIndex >= 0) {
                    val (b, size) = readSample(ex, buf)
                    buf = b
                    if (size < 0) break
                    val flags = if (ex.sampleFlags and MediaExtractor.SAMPLE_FLAG_SYNC != 0) MediaCodec.BUFFER_FLAG_KEY_FRAME else 0
                    val t = ex.sampleTime
                    muxer.writeSampleData(aTrack, buf, BufferInfo(maxOf(0L, t - base), size, flags))
                    wroteSample = true
                    lastUs = t
                    ex.advance()
                }
                if (!wroteSample) throw MuxException(NO_SOUND)
                if (endsTooEarly(lastUs, durationOf(aMedia))) throw MuxException(EXTRACT_FAILED)
                val done = muxer
                muxer = null
                done.close()
            } catch (t: Throwable) {
                closeQuietly(muxer, out)
                throw t
            }
            if (durable) syncFile(dest)
        }
    }

    private fun sampleBufferSize(vararg formats: MediaFormat): Int {
        var capacity = MIN_SAMPLE_BUFFER
        for (f in formats) {
            if (f.containsKey(MediaFormat.KEY_MAX_INPUT_SIZE)) capacity = maxOf(capacity, f.getInteger(MediaFormat.KEY_MAX_INPUT_SIZE))
        }
        return capacity
    }
}
