package com.maglev.engine.share

import android.content.Context
import com.maglev.engine.debrid.DebridService

/**
 * Settings the quick share card reads in its own activity, with no JS running.
 * JS pushes them inside the `setGovernance` payload (`quickAdd`, `appearanceMode`); the module saves them here.
 */
object QuickSharePrefs {
    const val PREFS = "maglev_quickshare"
    const val KEY_ADD_WITHOUT_ASKING = "add_without_asking"
    const val KEY_DEBRID_DEFAULT = "debrid_default"
    const val KEY_APPEARANCE_MODE = "appearance_mode"
    const val KEY_VIDEO_QUALITY = "video_quality"
    const val KEY_VIDEO_TYPE = "video_type"
    const val KEY_SOUND_LANGUAGE = "sound_language"
    const val KEY_AUDIO_QUALITY = "audio_quality"
    const val KEY_AUDIO_FORMAT = "audio_format"
    const val KEY_MP3_BITRATE = "mp3_bitrate"
    const val KEY_DOWNLOAD_PARTS = "download_parts"
    const val KEY_STREAM_CHUNKS = "stream_chunks"
    const val KEY_SHARE_ACTION = "share_action"
    const val KEY_LYRICS = "lyrics"
    const val KEY_EMBED_IN_VIDEO = "embed_in_video"

    /** The Parts setting before the app ever pushed one. */
    const val DEFAULT_DOWNLOAD_PARTS = 8
    val DOWNLOAD_PARTS_RANGE = 1..32

    /** The Video stream chunks setting before the app ever pushed one. */
    const val DEFAULT_STREAM_CHUNKS = 6
    val STREAM_CHUNKS_RANGE = 1..12

    /** What the Audio settings say: the format to save, the sound quality to take, and the MP3 bitrate. */
    data class AudioPrefs(val format: String, val quality: String, val mp3: String)

    val AUDIO_FORMATS = setOf("best", "original", "opus", "m4a", "mp3")
    val AUDIO_QUALITIES = setOf("best", "160", "128", "96", "64", "smallest")
    val MP3_BITRATES = setOf("variable", "320", "256", "192", "128", "96")
    const val DEFAULT_AUDIO_FORMAT = "best"
    const val DEFAULT_AUDIO_QUALITY = "best"
    const val DEFAULT_MP3_BITRATE = "variable"

    /** Called from the module's setGovernance. Keys that are missing leave the saved value alone. */
    fun save(c: Context, rules: Map<String, Any?>) {
        val e = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
        if (rules.containsKey("quickAdd")) e.putBoolean(KEY_ADD_WITHOUT_ASKING, rules["quickAdd"] == true)
        (rules["debridDefault"] as? String)?.let { if (it in DEBRID_DEFAULTS) e.putString(KEY_DEBRID_DEFAULT, it) }
        (rules["appearanceMode"] as? String)?.let { if (it in MODES) e.putString(KEY_APPEARANCE_MODE, it) }
        (rules["videoQuality"] as? String)?.let { if (it in VIDEO_QUALITIES) e.putString(KEY_VIDEO_QUALITY, it) }
        (rules["videoType"] as? String)?.let { if (it in VIDEO_TYPES) e.putString(KEY_VIDEO_TYPE, it) }
        (rules["soundLanguage"] as? String)?.let { if (it in SOUND_LANGUAGES) e.putString(KEY_SOUND_LANGUAGE, it) }
        (rules["audioQuality"] as? String)?.let { if (it in AUDIO_QUALITIES) e.putString(KEY_AUDIO_QUALITY, it) }
        (rules["audioFormat"] as? String)?.let { if (it in AUDIO_FORMATS) e.putString(KEY_AUDIO_FORMAT, it) }
        (rules["mp3Bitrate"] as? String)?.let { if (it in MP3_BITRATES) e.putString(KEY_MP3_BITRATE, it) }
        (rules["downloadParts"] as? Number)?.toInt()?.let { if (it in DOWNLOAD_PARTS_RANGE) e.putInt(KEY_DOWNLOAD_PARTS, it) }
        (rules["shareAction"] as? String)?.let { if (it in SHARE_ACTIONS) e.putString(KEY_SHARE_ACTION, it) }
        (rules["streamChunks"] as? Number)?.toInt()?.let { if (it in STREAM_CHUNKS_RANGE) e.putInt(KEY_STREAM_CHUNKS, it) }
        (rules["lyrics"] as? Boolean)?.let { e.putBoolean(KEY_LYRICS, it) }
        (rules["embedInVideo"] as? Boolean)?.let { e.putBoolean(KEY_EMBED_IN_VIDEO, it) }
        e.apply()
    }

    /**
     * The Parts setting: connections for a download added with no count of its own. Before the app ever pushed one, or
     * for a saved value outside 1 to 32: 8.
     */
    fun downloadParts(c: Context): Int {
        val v = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getInt(KEY_DOWNLOAD_PARTS, DEFAULT_DOWNLOAD_PARTS)
        return if (v in DOWNLOAD_PARTS_RANGE) v else DEFAULT_DOWNLOAD_PARTS
    }

    /**
     * The Video stream chunks setting: how many chunks of a stream (or of a joined pair) are fetched at once. Before the
     * app ever pushed one, or for a saved value outside 1 to 12: 6.
     */
    fun streamChunks(c: Context): Int {
        val v = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getInt(KEY_STREAM_CHUNKS, DEFAULT_STREAM_CHUNKS)
        return if (v in STREAM_CHUNKS_RANGE) v else DEFAULT_STREAM_CHUNKS
    }

    /** The Lyrics setting: find a song's words for an MP3, Opus or M4A save. Before the app ever pushed one: on. */
    fun lyrics(c: Context): Boolean =
        c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY_LYRICS, true)
    /**
     * "Put subtitles, cover and chapters in the video": a saved video carries its title, channel, date, description,
     * cover, chapters and chosen subtitles inside the file. Before the app ever pushed one: on.
     */
    fun embedInVideo(c: Context): Boolean =
        c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY_EMBED_IN_VIDEO, true)

    fun addWithoutAsking(c: Context): Boolean =
        c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY_ADD_WITHOUT_ASKING, false)

    /** "Download torrents with": "maglev" or a service's wire name. Before the app ever pushed one: "maglev". */
    fun debridDefault(c: Context): String =
        c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_DEBRID_DEFAULT, "maglev") ?: "maglev"

    /** "oled", "dim", "light" or "system". Before the app ever pushed one: "oled" (the app default). */
    fun appearanceMode(c: Context): String =
        c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_APPEARANCE_MODE, "oled") ?: "oled"

    /**
     * The Video quality setting: "best", "2160p", "1440p", "1080p", "720p", "480p", "360p" or "ask".
     * Best selects the highest available format; fixed resolutions cap it.
     */
    fun videoQuality(c: Context): String {
        val v = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_VIDEO_QUALITY, DEFAULT_QUALITY)
        return v ?: DEFAULT_QUALITY
    }

    /**
     * True when "When you share a link" is Download right away: one shared video starts at once with the defaults
     * here, with no card. Before the app ever pushed one, or for any other value: the card.
     */
    fun shareDownloads(c: Context): Boolean =
        c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_SHARE_ACTION, "card") == "download"

    /** "video" or "audio": what the Quick card starts on. Before the app ever pushed one: "video". */
    fun videoType(c: Context): String =
        c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_VIDEO_TYPE, "video") ?: "video"

    /**
     * The phone's language code ("en") when the Sound language setting is "Phone's language", else null (the
     * original sound). The video's own track list decides whether the phone's language exists; the original is the
     * fallback.
     */
    fun soundLanguage(c: Context): String? {
        val v = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_SOUND_LANGUAGE, "original")
        return if (v == "phone") java.util.Locale.getDefault().language.takeIf { it.isNotEmpty() } else null
    }

    /**
     * The Audio settings: format, sound quality and MP3 bitrate. Before the app ever pushed them, or when a saved value
     * isn't one of the known ones, each reads as its default (Best quality, Best, Variable).
     */
    fun audio(c: Context): AudioPrefs {
        val p = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        fun pick(key: String, allowed: Set<String>, default: String): String = p.getString(key, default)?.takeIf { it in allowed } ?: default
        return AudioPrefs(
            pick(KEY_AUDIO_FORMAT, AUDIO_FORMATS, DEFAULT_AUDIO_FORMAT),
            pick(KEY_AUDIO_QUALITY, AUDIO_QUALITIES, DEFAULT_AUDIO_QUALITY),
            pick(KEY_MP3_BITRATE, MP3_BITRATES, DEFAULT_MP3_BITRATE),
        )
    }

    private const val DEFAULT_QUALITY = "best"

    private val DEBRID_DEFAULTS = setOf("maglev") + DebridService.values().map { it.wire }
    private val MODES = setOf("oled", "dim", "light", "system")
    private val VIDEO_QUALITIES = setOf("best", "2160p", "1440p", "1080p", "720p", "480p", "360p", "ask")
    private val VIDEO_TYPES = setOf("video", "audio")
    private val SHARE_ACTIONS = setOf("card", "download")
    private val SOUND_LANGUAGES = setOf("original", "phone")
}
