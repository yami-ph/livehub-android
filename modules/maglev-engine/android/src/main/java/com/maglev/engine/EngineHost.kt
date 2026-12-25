package com.maglev.engine

import android.app.ActivityManager
import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.media.MediaScannerConnection
import android.content.Intent
import android.os.StatFs
import android.net.Uri
import android.os.SystemClock
import android.service.quicksettings.TileService
import android.util.Log
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import com.maglev.engine.service.TileModel
import com.maglev.engine.debrid.DebridAccounts
import com.maglev.engine.debrid.DebridAlerts
import com.maglev.engine.debrid.DebridWait
import com.maglev.engine.network.BoostController
import com.maglev.engine.network.BoostPrefs
import com.maglev.engine.network.NetworkGovernanceManager
import com.maglev.engine.storage.Admission
import com.maglev.engine.storage.DownloadFileCheck
import com.maglev.engine.feeds.FeedScheduler
import com.maglev.engine.feeds.FeedStore
import com.maglev.engine.power.PowerGovernanceManager
import com.maglev.engine.schedule.ScheduleEvaluator
import com.maglev.engine.schedule.ScheduleManager
import com.maglev.engine.schedule.ScheduleState
import com.maglev.engine.service.CompletionPolicy
import com.maglev.engine.service.DownloadBatch
import com.maglev.engine.service.DownloadNoticeModel
import com.maglev.engine.service.NoticeFollow
import com.maglev.engine.service.NoticeGate
import com.maglev.engine.service.NoticeIds
import com.maglev.engine.service.NoticePoster
import com.maglev.engine.service.NoticePrefs
import com.maglev.engine.service.StorageHealthDriver
import com.maglev.engine.service.MaglevTileService
import com.maglev.engine.service.MaglevTorrentService
import com.maglev.engine.service.Notifications
import com.maglev.engine.service.TransferSummary
import com.maglev.engine.storage.FileActions
import com.maglev.engine.storage.GalleryHide
import com.maglev.engine.storage.SafStorageManager
import com.maglev.engine.storage.MediaScanPaths
import com.maglev.engine.storage.StorageManager
import com.maglev.engine.storage.Mp3Converter
import com.maglev.engine.storage.Mp3Route
import com.maglev.engine.storage.OpusRoute
import com.maglev.engine.storage.M4aRoute
import com.maglev.engine.storage.StreamMuxer
import com.maglev.engine.util.Json
import com.maglev.engine.util.OwnNetwork
import com.maglev.engine.util.TorrentFetcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ExecutorCoroutineDispatcher
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.Dispatchers
import java.io.File
import java.nio.ByteBuffer
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong

/** User-visible governance rules. */
data class Governance(
    val wifiOnly: Boolean = false,
    val ssidWhitelist: List<String> = emptyList(),
    val chargingOnly: Boolean = false,
    val batteryCutoffPct: Int = 0,
    val autoExitOnComplete: Boolean = false,
    /** Pause while the active network is not a VPN. */
    val vpnOnly: Boolean = false,
    /** Seeding torrents keep going on mobile data. Off by default. */
    val seedOnMobileData: Boolean = false,
    /** Wi-Fi and mobile data together. Saved here so a headless restart knows it. */
    val boost: BoostPrefs = BoostPrefs(),
)

/**
 * Process-wide owner of the engine. The Expo module and the foreground service both talk to this object,
 * so downloads keep running when the JS context is gone.
 */
object EngineHost {
    private const val TAG = "MaglevEngine"
    const val PREFS = "maglev_engine"
    private const val KEY_FGS_TIMEOUT = "fgs_timeout"
    private const val KEY_WANTED = "service_wanted"
    private const val KEY_ALIVE_AT = "last_alive_at"
    private const val KEY_USER_SHUTDOWN = "user_shutdown"
    private const val KEY_USER_PAUSED_ALL = "user_paused_all"
    /** Keys (`t:<id>`, `d:<id>`) of what Pause all stopped: the only ones the notification's Resume all starts. */
    private const val KEY_PAUSED_BY_ALL = "paused_by_all"
    private const val KEY_LIMIT_DOWN = "limitDownBps"
    private const val KEY_LIMIT_UP = "limitUpBps"
    private const val SCHEDULE_STOP_DELAY_MS = 10_000L
    private const val SCHEDULE_TICK_MS = 60_000L
    private const val NO_SPACE_MARGIN = 200L * 1024 * 1024
    const val KEY_KILLS = "background_kills"
    const val GOV_PREFS = "maglev_governance"
    /** Governance tag for "no validated network". Rust applies it to link downloads, not to torrents. */
    const val TAG_OFFLINE = "offline"
    const val ENGINE_PREFS = PREFS
    private const val REASON_FGS_TIMEOUT = "fgs_timeout"
    /** Rust holds every transfer with this reason from `nativeInit` until the first governance pass. */
    private const val REASON_STARTUP = "startup"
    /** The VPN rule must hold this long before the session is rebuilt network-off (or back), so a flapping link does not cycle it. */
    private const val NETWORK_OFF_DEBOUNCE_MS = 3_000L
    /** Waits between attempts to bring the session back after a failed cycle; the last value repeats while the service lives. */
    private val ENGINE_RETRY_BACKOFF_MS = longArrayOf(2_000L, 5_000L, 15_000L, 30_000L, 60_000L)
    private const val SERVICE_RETRY_MS = 10_000L
    private const val TILE_REFRESH_MS = 2_000L
    private const val COPY_RETRY_MS = 60_000L
    /** How long a finished staged download may wait for its copy to start before the row says the copy failed. */
    private const val COPY_START_GRACE_MS = 45_000L
    /** Prefix of link-download ids in the copy markers and sets, so they never collide with torrent ids. */
    private const val DL_PREFIX = "dl:"
    /**
     * Every this many polls Kotlin looks at the files of finished link downloads, as Rust's tick does for torrents
     * every 30 passes. A file deleted outside Maglev is noticed within this many polls even with the app open (it
     * runs only while the app is on screen; coming to the front checks at once).
     */
    private const val DOWNLOAD_CHECK_POLLS = 30
    private const val FEED_RESOLVE_MS = 20_000L
    /** How long a wait round lets Rust's poller ask the service before the result is read. A call may take up to 30 s. */
    private const val DEBRID_ROUND_MS = 35_000L
    /** A job still mid-step after this long is left for the next round. */
    private const val DEBRID_ROUND_MAX_MS = 120_000L
    private const val DEBRID_ROUND_STEP_MS = 5_000L
    private const val INIT_GIVE_UP_MS = 10 * 60_000L
    /** Poll period while something is busy, and the floor for any poll. */
    private const val BUSY_POLL_MS = 1000L
    /**
     * Poll period while nothing downloads, resolves, checks, streams or seeds, and in the background while only idle
     * seeding or a waiting queue is left (see pollFast). pollNow() wakes the loop at once.
     */
    private const val IDLE_POLL_MS = 5000L
    /** With the app out of sight, telemetry goes to JS at most this often. Coming back emits at once. */
    private const val BACKGROUND_EMIT_MS = 5000L
    /**
     * While Maglev is on screen its torrents' files are scanned this often, so a file deleted in split screen or while
     * Maglev stays open shows up within a minute, alongside the pass Rust runs every 30 ticks.
     */
    private const val FOREGROUND_SCAN_MS = 45_000L

    @Volatile private var ctx: Context? = null

    /** Set by the Expo module while JS is alive. Delivers events to JS. */
    @Volatile var emitter: ((String, Map<String, Any?>) -> Unit)? = null

    /** Serializes JNI calls issued on behalf of JS. */
    private val controlExecutor = Executors.newSingleThreadExecutor { Thread(it, "maglev-control") }
    private val control: ExecutorCoroutineDispatcher = controlExecutor.asCoroutineDispatcher()
    private val pollExecutor = Executors.newSingleThreadExecutor { Thread(it, "maglev-poll") }
    private val pollDispatcher: ExecutorCoroutineDispatcher = pollExecutor.asCoroutineDispatcher()

    val scope = CoroutineScope(SupervisorJob() + control)
    private val pollScope = CoroutineScope(SupervisorJob() + pollDispatcher)
    val ioScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    @Volatile private var initialized = false
    /**
     * Rust's `config_warning` from the call that started this session. The service often starts the engine
     * before JS does (headless start at launch), so JS's own init lands on the already-running path and has to
     * get the warning from here (issue #76: busy port note).
     */
    @Volatile private var startWarning: String? = null
    private var pollJob: Job? = null
    /** Wakes the poll loop out of its idle sleep so it re-reads the summary (something was added or resumed). */
    private val pollWake = Channel<Unit>(Channel.CONFLATED)
    /**
     * False until an Activity comes to the front ([onForeground]). A process started with no screen (the service after a
     * kill, a worker, the alarm) never sees one, and must count as "in the background" so alerts are posted.
     */
    @Volatile private var appInForeground = false
    /** Set when the app comes to the front: the next poll emits telemetry whatever the background throttle says. */
    @Volatile private var forceEmit = false
    @Volatile private var lastEmitAt = 0L
    @Volatile private var lastPollAt = 0L
    /** When upload last ran fast (elapsedRealtime), 0 before that; picks the poll period like the service's locks. */
    @Volatile private var lastFastUpAt = 0L
    private val prevFinished = HashMap<String, Boolean>()
    /** Rows that last poll had failed writing to the folder; see [noteFolderErrors]. Touched only under the poll lock. */
    private val folderErrorIds = HashSet<String>()
    private val prevState = HashMap<String, String?>()
    /** Info-hashes already handed to the media scanner for their current completion. */
    private val mediaScanned = ConcurrentHashMap.newKeySet<String>()
    private val pollLock = Any()
    /** The repeating on-screen file scan ([startForegroundScans]); null while the app is in the background. */
    private var foregroundScanJob: Job? = null
    private val foregroundScanLock = Any()
    /** File scans and Needs your choice answers running now; the repeating scan skips a pass while either runs. */
    private val scansInFlight = AtomicInteger(0)
    private val resolvesInFlight = AtomicInteger(0)

    /**
     * Serializes init, ensureStarted, headlessStart and shutdownEngine. Without it an init that runs while a shutdown is in flight
     * starts a fresh Rust engine that the shutdown then takes, leaving `initialized == true` and no engine.
     * Order: lifecycleLock, then pollLock. Nothing holding pollLock may call these four. It is a JVM monitor, so it is reentrant on one thread.
     */
    private val lifecycleLock = Any()
    /** Raised by every shutdown. A headless start queued before a shutdown must not bring the engine back. */
    private val shutdownEpoch = AtomicLong(0)
    private var initOnlySince = 0L
    private val cancelledCopies = ConcurrentHashMap.newKeySet<String>()
    /** Copy keys whose removal asked for Delete file: their target in the chosen folder goes even when complete. */
    private val deleteCopyTargets = ConcurrentHashMap.newKeySet<String>()
    /** Torrents whose staged copy was freed at the seed limit in this process. */
    private val seedLimitFreed = ConcurrentHashMap.newKeySet<String>()
    // Torrents whose staged copy is being freed right now (see freeStagedAtSeedLimit): Resume answers them as freed.
    private val freeingAtStop = ConcurrentHashMap.newKeySet<String>()
    private var sawDownloading = false
    /** Per torrent: seen DOWNLOADING since it was last unfinished. Guarded by [prevFinished]. */
    private val sawDownloadingById = HashMap<String, Boolean>()
    /** Per torrent: when the user removed files from it while it was finished (elapsedRealtime). Guarded by [prevFinished]. */
    private val quietCompletion = HashMap<String, Long>()
    private const val QUIET_COMPLETION_MS = 30_000L
    /** Latest summary for the Quick Settings tile. Null until the first poll after init. */
    @Volatile private var lastSummary: TransferSummary? = null
    /** What the summary notification says now: the foreground start builds from it. Null until the first poll after init. */
    @Volatile private var lastNotice: DownloadNoticeModel.Notice? = null
    /** Counts the finishes of the open batch; the one sound is made when it ends. */
    private val noticeBatch = DownloadBatch()
    /** The items the last poll saw, so a shutdown can say who was paused. */
    @Volatile private var lastNoticeItems: List<DownloadNoticeModel.Item> = emptyList()
    /** Keys whose own notification replaces the summary's count: the followed items that really have one right now. */
    @Volatile private var noticeFollowed: Set<String> = emptySet()
    /** Per finished item: its "Open" action, built when it finished, taken when the batch's one notice names it. */
    private val finishOpen = ConcurrentHashMap<String, PendingIntent>()
    /** Keys the batch-done notice showing now names, so removing or deleting the last of them takes the notice away. */
    private val batchDoneKeys = ConcurrentHashMap.newKeySet<String>()
    /** The batch-done notice showing now and its Open action, so a removed item can be taken out of its counts. */
    private var batchDoneShown: Pair<DownloadBatch.Done, PendingIntent?>? = null
    /** Guards [batchDoneShown], [batchDoneKeys] and [finishOpen] handoff: the poll thread posts a new notice while a removal or SAF copy updates it. */
    private val batchDoneLock = Any()
    /** Memory copy of [KEY_PAUSED_BY_ALL]; null until first read. */
    @Volatile private var pausedByAllKeys: Set<String>? = null
    @Volatile private var cachedTypeFolders: List<Map<String, Any?>> = emptyList()
    @Volatile private var typeFoldersProbed = false
    private var lastTileModel: TileModel? = null
    private var lastTileAt = 0L
    private var autoExitFired = false

    @Volatile private var governance = Governance()
    private val lastAllowed = HashMap<String, Boolean>()
    /** Last metered flag pushed to the engine; null forces the next push. */
    private var lastMetered: Boolean? = null
    private var net: NetworkGovernanceManager? = null
    /** True while a [restartEngine] runs. A second call fails with INVALID_STATE. */
    private val restarting = AtomicBoolean(false)
    /** Whether the running session was built network-off (no DHT, no listener) because the VPN rule blocked at the time. */
    @Volatile private var networkOffApplied = false
    private var networkOffJob: Job? = null
    /** Re-tries a session start that failed after a cycle. Touched only under [lifecycleLock] (and cancelled by shutdown). */
    private var engineRetryJob: Job? = null
    private var power: PowerGovernanceManager? = null
    private var boost: BoostController? = null

    @Volatile private var holdForPaused = false

    // Scheduler. Global limits are the user's values, never the schedule-adjusted ones.
    @Volatile private var globalDown = 0L
    @Volatile private var globalUp = 0L
    private var scheduleLimitApplied = false
    private var lastPushedLimits: Pair<Long, Long>? = null
    private var scheduleIdleSince = 0L
    private var lastScheduleTick = 0L
    @Volatile private var serviceBlocked = false
    private var lastServiceAttempt = 0L
    /** Link downloads waiting for a new link, as last announced. Resets with the process, so a restore posts again. */
    @Volatile private var needsLinkShown = 0
    private var lastHeartbeat = 0L

    private val copying = ConcurrentHashMap.newKeySet<String>()
    private val copyFailedAt = ConcurrentHashMap<String, Long>()
    /** When a finished staged download was first seen waiting for a copy that has not started. */
    private val copyPendingSince = ConcurrentHashMap<String, Long>()
    private val safSweepStarted = AtomicBoolean(false)

    /**
     * Finished link downloads whose file the latest check found absent (deleted or moved outside Maglev). Memory only:
     * the first check after a restart finds them again. Rows in it carry `file_missing` (see [withFileMissing]).
     */
    private val missingDownloads = ConcurrentHashMap.newKeySet<String>()
    private val checkingDownloads = AtomicBoolean(false)
    /** Starts at the threshold so the first poll after start runs a check. */
    @Volatile private var pollsSinceDownloadCheck = DOWNLOAD_CHECK_POLLS
    @Volatile private var lastCopyError: String? = null

    private val bitfieldBuffer: ByteBuffer by lazy { ByteBuffer.allocateDirect(256) }

    fun attach(context: Context) {
        NoticePoster.attach(context.applicationContext)
        if (ctx == null) {
            ctx = context.applicationContext
            governance = loadGovernance(context.applicationContext)
            val gp = context.applicationContext.getSharedPreferences(GOV_PREFS, Context.MODE_PRIVATE)
            globalDown = gp.getLong(KEY_LIMIT_DOWN, 0L)
            globalUp = gp.getLong(KEY_LIMIT_UP, 0L)
        }
    }

    private fun loadGovernance(c: Context): Governance {
        val p = c.getSharedPreferences(GOV_PREFS, Context.MODE_PRIVATE)
        return Governance(
            wifiOnly = p.getBoolean("wifiOnly", false),
            ssidWhitelist = (p.getString("ssids", "") ?: "").split('\n').filter { it.isNotBlank() },
            chargingOnly = p.getBoolean("chargingOnly", false),
            batteryCutoffPct = p.getInt("batteryCutoffPct", 0),
            autoExitOnComplete = p.getBoolean("autoExitOnComplete", false),
            vpnOnly = p.getBoolean("vpnOnly", false),
            seedOnMobileData = p.getBoolean("seedOnMobileData", false),
            boost = BoostPrefs(
                enabled = p.getBoolean("boostEnabled", false),
                limitMb = p.getInt("boostLimitMb", 1000),
                period = if (p.getString("boostPeriod", "day") == "month") "month" else "day",
                monthStartDay = p.getInt("boostMonthStartDay", 1),
                chargingOnly = p.getBoolean("boostChargingOnly", false),
                proxySet = p.getBoolean("boostProxySet", false),
            ),
        )
    }

    private fun saveGovernance(c: Context, g: Governance) {
        c.getSharedPreferences(GOV_PREFS, Context.MODE_PRIVATE).edit()
            .putBoolean("wifiOnly", g.wifiOnly)
            .putString("ssids", g.ssidWhitelist.joinToString("\n"))
            .putBoolean("chargingOnly", g.chargingOnly)
            .putInt("batteryCutoffPct", g.batteryCutoffPct)
            .putBoolean("autoExitOnComplete", g.autoExitOnComplete)
            .putBoolean("vpnOnly", g.vpnOnly)
            .putBoolean("seedOnMobileData", g.seedOnMobileData)
            .putBoolean("boostEnabled", g.boost.enabled)
            .putInt("boostLimitMb", g.boost.limitMb)
            .putString("boostPeriod", g.boost.period)
            .putInt("boostMonthStartDay", g.boost.monthStartDay)
            .putBoolean("boostChargingOnly", g.boost.chargingOnly)
            .putBoolean("boostProxySet", g.boost.proxySet)
            .apply()
    }

    private fun requireCtx(): Context? = ctx

    // region raw native calls

    /** Runs a native call and decodes the envelope. Never throws. */
    fun call(block: () -> String): Map<String, Any?> {
        if (!NativeCore.loaded) {
            return Json.failure("ENGINE_UNAVAILABLE", NativeCore.loadError ?: "Engine library is not loaded")
        }
        return try {
            Json.parseObject(block())
        } catch (t: Throwable) {
            Log.w(TAG, "native call failed", t)
            Json.failure("INTERNAL", t.message ?: "Engine call failed")
        }
    }

    private fun isOk(m: Map<String, Any?>) = m["ok"] == true

    // endregion

    // region lifecycle

    /**
     * JS entry point. Idempotent: if the engine was already started headlessly after a process restart,
     * the JS config is applied to the running engine instead of starting a second one.
     */
    fun init(config: Map<String, Any?>): Map<String, Any?> = synchronized(lifecycleLock) { initLocked(config) }

    private fun initLocked(config: Map<String, Any?>): Map<String, Any?> {
        val snake = Json.snakeify(config) as Map<*, *>
        val configJson = Json.toJson(snake)
        captureGlobalLimits(snake)
        // JS opened the app: a schedule hold from an earlier pause no longer applies once the schedule allows transfers.
        ctx?.let { if (!ScheduleManager.state(it).paused) ScheduleManager.setHeld(it, false) }
        if (initialized) {
            val applied = call { NativeCore.nativeApplyConfig(configJson) }
            lastPushedLimits = null
            evaluateGovernance(force = false)
            startPolling()
            emit("onStorageStatus", storageStatus(probeTypes = true))
            val out = LinkedHashMap<String, Any?>(applied)
            out["ok"] = true
            out["alreadyRunning"] = true
            startWarning?.let { out["config_warning"] = it }
            out["storage"] = storageStatus(probeTypes = false)
            return out
        }
        return startEngine(configJson)
    }

    /** Starts the native session. [configJson] of "" makes Rust load its last persisted config. */
    private fun startEngine(configJson: String): Map<String, Any?> {
        val c = requireCtx() ?: return Json.failure("ENGINE_UNAVAILABLE", "Module is not attached")
        if (!NativeCore.loaded) {
            return Json.failure("ENGINE_UNAVAILABLE", NativeCore.loadError ?: "Engine library is not loaded")
        }
        // Sign-in housekeeping first: before any bridge call or queue can use the account files, and before any WebView exists.
        signInStart(c)
        val target = StorageManager.activeTarget(c)
        val session = StorageManager.sessionDir(c).absolutePath
        // The network watcher runs before the session exists, so the VPN rule is judged on a real
        // reading. An unknown network blocks it. Blocked at start means the session is built network-off.
        startGovernanceWatchers(c)
        val networkOff = vpnBlockedNow()
        call { NativeCore.nativeSetNetworkOff(networkOff) }
        val res = call { NativeCore.nativeInit(configJson, session, target.path) }
        if (!isOk(res)) return res
        networkOffApplied = networkOff
        // Rust holds debrid keys in memory only: hand over the saved ones at every start, app or headless.
        DebridAccounts.handTokensToEngine(c)

        startWarning = (res["config_warning"] as? String)?.takeIf { it.isNotEmpty() }
        initialized = true
        // The resume admission reads the SAF target's free space; the new session has none until this. Read here, before
        // the governance pass below and before a headless auto-retry's call: without it they would find Storage full.
        com.maglev.engine.service.StorageHealthDriver.pushTargetFree()
        // The resume admission counts an errored download only while a retry is scheduled; the new session knows none.
        ioScope.launch { AutoRetry.pushRetrying(force = true) }
        // Boost pushes its limit and handle again: the session is new.
        boost?.engineStarted()
        // "Hide from gallery": make sure the .nomedia in the active folder matches the setting.
        ioScope.launch { GalleryHide.apply(c) }
        liftFgsTimeoutBlock(c)
        synchronized(prevFinished) { prevFinished.clear(); sawDownloadingById.clear() }
        lastSummary = null
        lastNotice = null
        NoticePoster.onEngineStarted()
        initOnlySince = 0L
        sawDownloading = false
        autoExitFired = false
        lastAllowed.clear()
        lastPushedLimits = null
        scheduleLimitApplied = false
        scheduleIdleSince = 0L
        // Rust holds every restored transfer ("startup") until this pass has judged the rules; only then do they run.
        evaluateGovernance(force = true)
        call { NativeCore.nativeSetTransfersAllowed(true, REASON_STARTUP) }
        startPolling()
        pollNow()
        val st = storageStatus(probeTypes = true)
        emit("onStorageStatus", st)
        // A playlist queue or a background video job left on disk carries on now that the engine runs.
        com.maglev.engine.videosites.VideoWork.resume(c)
        resumeTakeOvers(c)
        return LinkedHashMap(res).apply { put("storage", st) }
    }

    /**
     * What sign-in for video sites needs at every start (specs/video-sites-cookies):
     * - `SignInFiles.sweep` deletes every cookies file of an earlier run and every file in `run/` no live record owns;
     * - `SignInGrants.sweep` drops the grants of queues that aren't running (nothing else drops one a start owes);
     * - once the main thread is idle (`WebViewSupport.warmWhenIdle`): `CookieManager` is created once, so a headless read on
     *   a worker thread rarely needs the main thread to start WebView (`WebViewSupport.probe`, which also records whether this
     *   phone has a working WebView at all); only when that worked are the private profiles of earlier sessions deleted;
     * - on a phone without profiles, a marker left set by a private session that never cleaned up runs the full cookie cleanup now.
     * Each step is its own try: one failing never keeps the engine from starting.
     */
    private fun signInStart(c: Context) {
        try {
            com.maglev.engine.videosites.signin.SignInFiles.sweep(c)
            com.maglev.engine.videosites.signin.SignInGrants.sweep(c)
            com.maglev.engine.videosites.signin.SignInStore.sweepTmp(c)
            com.maglev.engine.videosites.VideoWork.sweepTmp(c)
        } catch (t: Throwable) {
            Log.w(TAG, "sign-in sweep skipped: ${t.javaClass.simpleName}")
        }
        // On its own: a shared list of links holds what someone pasted, so an earlier sweep failing must not keep it.
        try {
            com.maglev.engine.share.LinkShare.sweep(c)
        } catch (t: Throwable) {
            Log.w(TAG, "link share sweep skipped: ${t.javaClass.simpleName}")
        }
        // Not on the startup path: the probe and the profile sweep run once when the main thread is idle.
        com.maglev.engine.browser.WebViewSupport.warmWhenIdle()
        try {
            com.maglev.engine.videosites.signin.PrivateMarker.runCleanup(c) { done ->
                com.maglev.engine.browser.BrowserData.clear(c, null, true, false) { done() }
            }
        } catch (t: Throwable) {
            Log.w(TAG, "private cleanup skipped: ${t.javaClass.simpleName}")
        }
    }

    /**
     * The "fgs_timeout" governance block persists inside Rust. Lift it whenever the app has not timed out
     * (flag false). The flag itself is cleared by [onForeground] only after the unblock call succeeded.
     */
    private fun liftFgsTimeoutBlock(c: Context) {
        if (!prefs(c).getBoolean(KEY_FGS_TIMEOUT, false)) {
            call { NativeCore.nativeSetTransfersAllowed(true, REASON_FGS_TIMEOUT) }
        }
    }

    /**
     * Sequence for a sticky restart with a null intent and no JS: the service has already called startForeground.
     * 1. Count a background kill if the previous run never stopped cleanly.
     * 2. If the user stopped transfers ("service wanted" is false), stop the service.
     * 3. Start the engine from Rust's persisted config, with governance rules restored from SharedPreferences.
     * 4. Poll once. If nothing is active or rule-paused, stop the service. Otherwise the poller keeps running.
     */
    fun headlessStart(countKill: Boolean = true) {
        // Taken at call time: a shutdown that lands before this coroutine gets the lock makes the epoch differ.
        val epochAtCall = shutdownEpoch.get()
        scope.launch {
            synchronized(lifecycleLock) { headlessStartLocked(countKill, epochAtCall) }
        }
    }

    /** Body of [headlessStart]. Runs under [lifecycleLock]; it calls [startEngine], never init or ensureStarted. */
    private fun headlessStartLocked(countKill: Boolean, epochAtCall: Long) {
        val c = ctx ?: return
        val p = prefs(c)
        if (shutdownEpoch.get() != epochAtCall) {
            // Shut down was requested after this start was queued. Only an explicit user action restarts now.
            // If one already did (the app opened after the shutdown), the engine is running and the service stays.
            if (!initialized) stopService()
            return
        }
        if (countKill && p.getLong(KEY_ALIVE_AT, 0L) > 0L) {
            p.edit().putInt(KEY_KILLS, p.getInt(KEY_KILLS, 0) + 1).apply()
        }
        // "Not wanted" used to stop the restart outright. It still does: a count of 0 vetoes the restart.
        // Video work on disk (a playlist queue, a Quick card's Download) is work too, or it would wait for the next app open.
        val videoWork = com.maglev.engine.videosites.VideoWork.busy(c)
        val wanted = p.getBoolean(KEY_WANTED, false) || videoWork
        val intent = RestartInput(
            userShutdown = p.getBoolean(KEY_USER_SHUTDOWN, false),
            userPausedAll = p.getBoolean(KEY_USER_PAUSED_ALL, false),
            scheduleHeld = ScheduleManager.isHeld(c),
            activeTorrents = if (wanted) RestartPolicy.UNKNOWN_COUNT else 0,
        )
        if (RestartPolicy.decide(intent) == RestartDecision.StayStopped) {
            stopService()
            // Followed notices of an earlier process aren't the service's and won't go with it.
            NoticePoster.cancelBand()
            return
        }
        if (!initialized) {
            val res = startEngine("")
            if (!isOk(res)) {
                Log.w(TAG, "headless init failed: ${res["code"]}")
                stopService()
                return
            }
        } else {
            evaluateGovernance(force = false)
        }
        val list = call { NativeCore.nativeListTorrents() }
        val torrents = Json.list(list["torrents"])
        val downloads = Json.list(list["downloads"])
        // Link downloads count like torrents, or a restart with only a download running stops the service.
        val summary = summarize(allTransfers(torrents, downloads), list["streaming"] == true)
        notifyNeedsLink(downloads)
        // A file a page built is held for its download; the copy goes once that download is finished or removed.
        com.maglev.engine.browser.HandOver.reportDownloads(downloads)
        val counted = summary.busy + summary.pausedByRules + summary.pausedBySchedule + (if (videoWork) 1 else 0)
        if (RestartPolicy.decide(intent.copy(activeTorrents = counted)) == RestartDecision.StayStopped) {
            setWanted(c, false)
            stopService()
        } else {
            pollNow()
        }
    }

    /**
     * Quick share: starts the engine from Rust's saved config when no
     * JS and no service did. Blocking, so call it off the main thread. Safe when already running (returns ok), because
     * `nativeInit` is idempotent.
     */
    fun ensureStarted(): Map<String, Any?> = synchronized(lifecycleLock) {
        if (initialized) mapOf("ok" to true) else startEngine("")
    }

    private fun prefs(c: Context) = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    private fun setWanted(c: Context, wanted: Boolean) {
        val p = prefs(c)
        if (p.getBoolean(KEY_WANTED, false) != wanted) p.edit().putBoolean(KEY_WANTED, wanted).apply()
        // Real work exists again, so an earlier user stop no longer applies.
        if (wanted && (p.getBoolean(KEY_USER_SHUTDOWN, false) || p.getBoolean(KEY_USER_PAUSED_ALL, false))) {
            p.edit().putBoolean(KEY_USER_SHUTDOWN, false).putBoolean(KEY_USER_PAUSED_ALL, false).apply()
        }
    }

    /** Called by the service when it is destroyed normally. A missing heartbeat on restart means the process was killed. */
    fun markCleanStop() {
        ctx?.let { prefs(it).edit().putLong(KEY_ALIVE_AT, 0L).apply() }
    }

    private fun heartbeat(c: Context) {
        val now = System.currentTimeMillis()
        if (now - lastHeartbeat >= 30_000L) {
            lastHeartbeat = now
            prefs(c).edit().putLong(KEY_ALIVE_AT, now).apply()
        }
    }

    /**
     * Applies the restart-required settings now. Stops the Rust session the way a shutdown does (Rust
     * saves resume data and checkpoints link downloads), then starts it again from the saved config. Transfers come
     * back as they were: Rust's meta keeps who is paused by the user, so a paused download stays paused. The service,
     * the governance watchers and the notification stay up. Fails with INVALID_STATE while another restart runs.
     */
    fun restartEngine(): Map<String, Any?> {
        if (!restarting.compareAndSet(false, true)) {
            return Json.failure("INVALID_STATE", "The downloader is already restarting")
        }
        try {
            return synchronized(lifecycleLock) { cycleSessionLocked() }
        } finally {
            restarting.set(false)
        }
    }

    /** Body of [restartEngine], and the network-off cycle. Runs under [lifecycleLock]. */
    private fun cycleSessionLocked(): Map<String, Any?> {
        if (!initialized) {
            // Nothing running (an earlier restart failed, or the engine was never up): start from the saved config.
            return startEngine("")
        }
        pollJob?.cancel()
        pollJob = null
        networkOffJob?.cancel()
        networkOffJob = null
        initialized = false
        // Taking the poll lock waits for an in-flight poll. Later polls see initialized == false and return.
        val stopped = synchronized(pollLock) { call { NativeCore.nativeShutdown() } }
        if (!isOk(stopped)) Log.w(TAG, "restart: shutdown reported ${stopped["code"]}")
        // "" makes Rust load the config it saved with the last applyConfig.
        val res = startEngine("")
        if (isOk(res)) {
            forceEmit = true
            pollNow()
        } else {
            // initialized is false now, so governance and the network-off check return early until a session
            // exists. Without a retry the foreground service would stay up with no engine. The failure itself
            // reaches JS the usual way: a restart returns it, and JS's own init gets it from startEngine.
            Log.w(TAG, "cycle: session did not restart (${res["code"]}); retrying with back-off")
            scheduleEngineRetryLocked()
        }
        return res
    }

    /** Runs under [lifecycleLock]. One retry loop at a time; it ends on success, on a shutdown, or when someone else started the engine. */
    private fun scheduleEngineRetryLocked() {
        if (engineRetryJob?.isActive == true) return
        val epoch = shutdownEpoch.get()
        engineRetryJob = scope.launch {
            var attempt = 0
            while (isActive) {
                delay(ENGINE_RETRY_BACKOFF_MS[minOf(attempt, ENGINE_RETRY_BACKOFF_MS.size - 1)])
                attempt++
                val done = synchronized(lifecycleLock) {
                    when {
                        initialized || shutdownEpoch.get() != epoch -> true
                        else -> {
                            val r = startEngine("")
                            if (isOk(r)) {
                                forceEmit = true
                                pollNow()
                                true
                            } else {
                                Log.w(TAG, "engine retry $attempt failed: ${r["code"]}")
                                false
                            }
                        }
                    }
                }
                if (done) break
            }
        }
    }

    /**
     * The VPN rule blocks unless the default network is known to be a VPN. No reading yet, no
     * callback and no network at all count as blocked. Without "Only download over a VPN" it never blocks.
     */
    private fun vpnBlockedNow(): Boolean {
        if (!governance.vpnOnly) return false
        val n = net
        return !(n != null && n.monitoring && n.connected && n.vpn)
    }

    /**
     * Whether the session should run network-off. Differs from [vpnBlockedNow] in one case: a network that is known
     * to be absent. With no network nothing can leak, so a Wi-Fi handoff (a brief no-network gap) must not rebuild
     * the session twice; the current state stays. Unknown (no reading yet) still counts as blocked.
     */
    private fun networkOffWanted(): Boolean {
        if (!governance.vpnOnly) return false
        val n = net
        if (n == null || !n.monitoring) return true
        if (!n.connected) return networkOffApplied
        return !n.vpn
    }

    /**
     * librqbit cannot stop DHT or the listening socket on a live session. So while the VPN rule blocks, the session is
     * rebuilt without them (network-off), and rebuilt again when the rule allows. [want] is [networkOffWanted].
     *
     * Known gap: when the VPN drops onto a bare network, DHT and the listening socket stay up for
     * [NETWORK_OFF_DEBOUNCE_MS] plus the rebuild time. There is no cheap native call to close them on a live session
     * (librqbit has none), and the debounce avoids rebuilding on every VPN flap. Transfers themselves pause at once
     * through the `vpn_required` block, which does not wait for the debounce.
     */
    private fun reconcileNetworkOff(want: Boolean) {
        if (want == networkOffApplied) {
            networkOffJob?.cancel()
            networkOffJob = null
            return
        }
        if (networkOffJob?.isActive == true) return
        networkOffJob = scope.launch {
            delay(NETWORK_OFF_DEBOUNCE_MS)
            // The rule may have changed back during the wait; then there is nothing to do.
            if (networkOffWanted() == networkOffApplied) return@launch
            synchronized(lifecycleLock) {
                if (initialized && networkOffWanted() != networkOffApplied) {
                    val res = cycleSessionLocked()
                    if (!isOk(res)) Log.w(TAG, "network-off cycle failed: ${res["code"]}")
                }
            }
        }
    }

    /** Stops the engine, the poller, the governance watchers and the service. */
    fun shutdownEngine(): Map<String, Any?> = synchronized(lifecycleLock) { shutdownEngineLocked() }

    private fun shutdownEngineLocked(): Map<String, Any?> {
        shutdownEpoch.incrementAndGet()
        initialized = false
        clearBlocks()
        startWarning = null
        pollJob?.cancel()
        pollJob = null
        networkOffJob?.cancel()
        networkOffJob = null
        engineRetryJob?.cancel()
        engineRetryJob = null
        // Mobile data goes back before the engine stops.
        boost?.shutdown(); boost = null
        net?.stop(); net = null
        power?.stop(); power = null
        holdForPaused = false
        // Taking the poll lock waits for an in-flight poll. Later polls see initialized == false and return.
        val res = synchronized(pollLock) { call { NativeCore.nativeShutdown() } }
        // What is saved so far is told once, whatever is still on the way. Only now: a poll already running when shutdown
        // began may still have recorded a finish, and no later poll runs to end that batch.
        noticeBatch.flush(lastNoticeItems)?.let { deliverBatchDone(it) }
        stopService()
        ctx?.let {
            // After the batch's post above, on the same thread, so the one sound is not lost to the cancels.
            NoticePoster.cancel(Notifications.ID_ONGOING)
            NoticePoster.cancelBand()
            setWanted(it, false) // last, once the poller is quiet
            prefs(it).edit().putBoolean(KEY_USER_SHUTDOWN, true).apply()
        }
        return res
    }

    /** Shutdown requested from the notification or by auto-exit: stop everything, tell JS, close the app task. */
    private fun shutdownAndExit(userStop: Boolean = false) {
        scope.launch {
            val c = ctx
            if (userStop) {
                com.maglev.engine.debug.PrDebugHooks.stopLog(c, "stop: pausing every download so they stay stopped on reopen")
                // Rust resumes what was running when the engine starts again, so the stop has to leave them paused.
                if (initialized) pauseAll()
                c?.let { AutoRetry.cancelAll(it) }
            }
            shutdownEngine()
            com.maglev.engine.debug.PrDebugHooks.stopLog(c, "stop: engine shut down, finishing app tasks")
            emit("onNotificationAction", mapOf("action" to "shutdown"))
            finishAppTasks()
        }
    }

    private fun finishAppTasks() {
        val c = ctx ?: return
        try {
            val am = c.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
            am.appTasks.forEach { it.finishAndRemoveTask() }
        } catch (e: Exception) {
            Log.w(TAG, "could not finish app tasks: ${e.message}")
        }
    }

    /** The activity left the screen: telemetry to JS slows to [BACKGROUND_EMIT_MS]. The service and governance are unaffected. */
    fun onBackground() {
        appInForeground = false
        stopForegroundScans()
    }

    fun onForeground() {
        appInForeground = true
        forceEmit = true
        // Cleared first: the poll is queued on another thread and must not see the hold from before the app opened.
        holdForPaused = false
        if (initialized) pollNow()
        val c = ctx ?: return
        // Opening Maglev starts the closed-app debrid checks again after they gave up on a job that made no progress.
        DebridWait.onAppOpened(c)
        onForegroundHealth()
        startForegroundScans()
        val p = prefs(c)
        if (p.getBoolean(KEY_FGS_TIMEOUT, false)) {
            scope.launch {
                if (!initialized) {
                    // startEngine lifts the block when the flag is clear.
                    p.edit().putBoolean(KEY_FGS_TIMEOUT, false).apply()
                } else if (isOk(call { NativeCore.nativeSetTransfersAllowed(true, REASON_FGS_TIMEOUT) })) {
                    p.edit().putBoolean(KEY_FGS_TIMEOUT, false).apply()
                }
                pollNow()
            }
        }
        if (initialized) {
            ioScope.launch { checkSafPermission()?.let { emitStorageStatus(probeTypes = true) } }
        }
    }

    // endregion

    // region polling

    private fun hasObserver() = emitter != null || MaglevTorrentService.instance != null

    private fun startPolling() {
        if (pollJob?.isActive == true) return
        pollJob = pollScope.launch {
            while (isActive && initialized) {
                val started = SystemClock.elapsedRealtime()
                // A wake-up right after pollNow() finds a fresh poll and only re-times the sleep.
                if (hasObserver() && started - lastPollAt >= BUSY_POLL_MS - 100) {
                    try {
                        pollOnce()
                    } catch (t: Throwable) {
                        Log.w(TAG, "poll failed", t)
                    }
                }
                scheduleTick()
                val period = if (pollFast(lastSummary)) BUSY_POLL_MS else IDLE_POLL_MS
                val wait = (period - (SystemClock.elapsedRealtime() - started)).coerceAtLeast(100)
                withTimeoutOrNull(wait) { pollWake.receive() }
            }
        }
    }

    /**
     * The 1 s poll is for moving bytes and for a screen showing them. In the background, idle seeding (or a queue that
     * only waits) reads every 5 s, by the same test that lets the service's locks go: each poll asks Rust for every row
     * as JSON, and a torrent seeding at 0 B/s overnight would otherwise do that every second. pollNow() still wakes the
     * loop at once on an add or a resume.
     */
    private fun pollFast(s: TransferSummary?): Boolean {
        if (s == null || s.busy == 0) return false
        if (appInForeground) return true
        return MaglevTorrentService.wantsLocks(s, lastFastUpAt, SystemClock.elapsedRealtime())
    }

    /** Re-evaluates the schedule once a minute while the engine runs, because alarms can be late. */
    private fun scheduleTick() {
        val now = SystemClock.elapsedRealtime()
        if (now - lastScheduleTick < SCHEDULE_TICK_MS) return
        lastScheduleTick = now
        val c = ctx ?: return
        if (!ScheduleManager.config(c).enabled) return
        ScheduleManager.rearm(c)
        scope.launch { evaluateGovernance(false) }
    }

    /** Polls immediately, used after state-changing calls so the service and locks react fast. */
    fun pollNow() {
        if (!initialized) return
        pollScope.launch {
            try {
                pollOnce()
            } catch (t: Throwable) {
                Log.w(TAG, "poll failed", t)
            }
            // The loop may be in a 5 s idle sleep. Adds and resumes land here, so it drops back to 1 s at once.
            pollWake.trySend(Unit)
        }
    }

    private fun pollOnce() {
        synchronized(pollLock) { pollLocked() }
    }

    private fun pollLocked() {
        if (!initialized) return
        val res = call { NativeCore.nativeListTorrents() }
        if (!isOk(res)) {
            if (res["code"] == "NOT_INITIALIZED") initialized = false
            return
        }
        lastPollAt = SystemClock.elapsedRealtime()
        NoticePoster.onGoodPoll()
        ctx?.let { heartbeat(it) }
        boost?.poll()
        ctx?.let { DebridAccounts.syncBadMarks(it, res) }
        val torrents = Json.list(res["torrents"])
        val downloads = Json.list(res["downloads"])
        detectCompletions(torrents)
        detectDownloadCompletions(downloads)
        // URL downloads count as transfers: they keep the service up and show in the notification.
        val transfers = allTransfers(torrents, downloads)
        notifyNeedsLink(downloads)
        // A file a page built is held for its download: the copy goes once that download is finished or removed. Every
        // good poll reports, or copies offered while the app runs would wait for their timeouts and fill the allowance.
        // Nothing to do (and no work) when no copy is held.
        com.maglev.engine.browser.HandOver.reportDownloads(downloads)
        ctx?.let { AutoRetry.onDownloads(it, downloads) }
        // An answer without the key (an engine that failed part-way) says nothing about the jobs: it must not cancel the
        // wait work or clear alerts already told.
        if (res.containsKey("debrid_jobs")) {
            val debridJobs = Json.list(res["debrid_jobs"])
            val serviceHolds = MaglevTorrentService.instance?.isForeground == true
            ctx?.let { DebridWait.sync(it, DebridWait.state(debridJobs, downloads, serviceHolds), appInForeground) }
            notifyDebridStops(debridJobs)
        }
        val items = DownloadNoticeModel.items(torrents, downloads, ctx?.let { com.maglev.engine.videosites.VideoWork.readingJobs(it) } ?: emptyList())
        val summary = summarize(transfers, res["streaming"] == true)
            .copy(pausedByAll = DownloadNoticeModel.pausedByAllCount(items, pausedByAll()))
        lastSummary = summary
        if (summary.upBps > MaglevTorrentService.UPLOAD_LOCK_BPS) lastFastUpAt = SystemClock.elapsedRealtime()
        refreshTile(summary)
        val nowMs = SystemClock.elapsedRealtime()
        if (emitter != null && (appInForeground || forceEmit || nowMs - lastEmitAt >= BACKGROUND_EMIT_MS)) {
            forceEmit = false
            lastEmitAt = nowMs
            @Suppress("UNCHECKED_CAST")
            val body = LinkedHashMap(Json.camelize(withFileMissing(res)) as Map<String, Any?>)
            body["serviceBlocked"] = serviceBlocked
            emit("onTelemetry", body)
        }
        lastNoticeItems = items
        // Pruning and picking only here, after a good list call, so a half-started engine can't wipe the user's follows.
        // What the summary leaves out of its count is exactly what gets its own notice (swiped away or over the limit
        // counts in the summary again).
        val moving = torrents.filter { it["state"] == "MOVING" }.mapNotNull { (it["id"] as? String)?.let(DownloadNoticeModel::keyOfTorrent) }.toSet()
        val followPicked = ctx?.let { NoticeFollow.onPoll(it, items, moving, summary.initializing == 0) } ?: emptyList()
        // One per download replaces the follows with the first five in the rows' order; the follows stay stored.
        val each = ctx?.let { NoticePrefs.eachDownload(it) } == true
        val followShown = if (each) NoticeFollow.eachNow(items, summary.initializing == 0) else followPicked
        noticeFollowed = followShown.map { it.key }.toSet()
        val grouped = each && followShown.isNotEmpty() && MaglevTorrentService.instance?.isForeground == true
        val notice = DownloadNoticeModel.build(items, noticeFollowed, summary, noticeBatch.savedSnapshot()).copy(grouped = grouped)
        lastNotice = notice
        // Before the service decision: the poll that ends the last batch is often the one that stops the service.
        noticeBatch.observe(items, summary.initializing == 0, SystemClock.elapsedRealtime())?.let { deliverBatchDone(it) }
        // One per download follows everything for as long as the service runs, so no download there holds it by being followed.
        val explicitFollowed = if (each) emptySet() else NoticeFollow.explicitFollowed()
        driveService(summary, notice, followShown, explicitFollowed)
        postFollowed(followShown, grouped)
        healthTick(torrents, summary)
        copyStagedTorrents(torrents)
        // Joining video and audio parts comes first: the copy into the user's folder only sees `finished`.
        runPendingMuxes(downloads)
        copyStagedDownloads(downloads)
        noteFolderErrors(downloads, torrents)
        placeVideoSubtitles(downloads, restoring = summary.initializing > 0)
        // An answer without the key, or an empty list (the engine may answer before its saved downloads are loaded), says
        // nothing about where songs are: the sweep waits for a list with downloads in it.
        if (!lyricsTempSwept && res.containsKey("downloads") && downloads.isNotEmpty()) ctx?.let { c -> sweepLyricsTemp(c, downloads) }
        ctx?.let { c -> com.maglev.engine.videosites.LyricsStaging.place(c, downloads) { StorageManager.copiedUri(c, DL_PREFIX + it) } }
        freeStagedAtSeedLimit(torrents)
        checkAutoExit(transfers)
        // Only while the app is on screen: nobody reads the rows in the background, and coming to the front checks.
        if (appInForeground && ++pollsSinceDownloadCheck >= DOWNLOAD_CHECK_POLLS) {
            pollsSinceDownloadCheck = 0
            checkDownloadFiles(downloads)
        }
    }

    /**
     * A download that fails while writing straight into the folder (the folder was deleted or replaced mid-download)
     * never reaches the copy step, which is what usually re-reads the folder and tells the screens. Re-reading it when
     * such an error first shows up keeps an open Storage screen's "Folder access lost" banner true.
     */
    private fun noteFolderErrors(downloads: List<Map<String, Any?>>, torrents: List<Map<String, Any?>>) {
        val now = HashSet<String>()
        for (row in downloads + torrents) {
            val code = (row["error"] as? Map<*, *>)?.get("code") as? String ?: continue
            if (code == "PERMISSION" || code == "STORAGE_UNAVAILABLE") (row["id"] as? String)?.let { now.add(it) }
        }
        val fresh = now.any { it !in folderErrorIds }
        folderErrorIds.clear()
        folderErrorIds.addAll(now)
        if (fresh) ioScope.launch { emitStorageStatus() }
    }

    /** `listTorrents` for JS: the native list with `file_missing` on the rows Kotlin found without their file. */
    fun listTorrents(): Map<String, Any?> = withFileMissing(call { NativeCore.nativeListTorrents() })

    /** True when the copy of [key] is not running and cannot begin (no name) or has not begun within [COPY_START_GRACE_MS]. */
    private fun copyCannotStart(key: String, name: String?): Boolean {
        if (name.isNullOrBlank()) return true
        if (copying.contains(key)) {
            copyPendingSince.remove(key)
            return false
        }
        val since = copyPendingSince.getOrPut(key) { SystemClock.elapsedRealtime() }
        return SystemClock.elapsedRealtime() - since > COPY_START_GRACE_MS
    }

    /** [res] with `file_missing: true` on finished downloads in [missingDownloads], plus SAF sort fallbacks. */
    private fun withFileMissing(res: Map<String, Any?>): Map<String, Any?> {
        val c = ctx
        val hasFb = c != null && StorageManager.hasAnySortFallback(c)
        // A custom folder in staging mode: a finished download is not in the person's folder until its copy lands.
        val stagingTree = c?.let { StorageManager.customUri(it) }
        // No custom folder means nothing waits for a copy, so a leftover grace timer must not carry over to a later folder.
        if (stagingTree == null) copyPendingSince.clear()
        if (missingDownloads.isEmpty() && !hasFb && copyFailedAt.isEmpty() && stagingTree == null) return res
        val out = LinkedHashMap(res)
        if (res["downloads"] != null) {
            out["downloads"] = Json.list(res["downloads"]).map { d ->
                val id = d["id"] as? String
                val missing = d["state"] == "finished" && id != null && missingDownloads.contains(id)
                val fallback = hasFb && id != null && c != null && StorageManager.hasSortFallback(c, DL_PREFIX + id)
                // The file finished but the move into the chosen folder failed; it waits in app storage for a retry.
                val failedBefore = d["state"] == "finished" && id != null && copyFailedAt.containsKey(DL_PREFIX + id)
                // Finished in app storage, the move into the folder not done yet. Without this the row reads Done for the
                // seconds the copy takes, and then flips to "Couldn't save" when the copy fails.
                val awaitingCopy = !failedBefore && d["state"] == "finished" && id != null && c != null && stagingTree != null &&
                    (d["folder"] as? String)?.let { StorageManager.isStagingPath(c, it) && !StorageManager.isCopied(c, DL_PREFIX + id, it, stagingTree) } == true
                // A copy that never starts (no name to copy, or no attempt within the grace time) would read "Finishing"
                // for ever, so it shows the copy-failed state and its recovery instead.
                val stuck = awaitingCopy && copyCannotStart(DL_PREFIX + id!!, d["name"] as? String)
                if (!awaitingCopy && id != null) copyPendingSince.remove(DL_PREFIX + id)
                val copyFailed = failedBefore || stuck
                val copyPending = awaitingCopy && !stuck
                if (missing || fallback || copyFailed || copyPending) {
                    LinkedHashMap(d).also {
                        if (missing) it["file_missing"] = true
                        if (fallback) it["sort_fallback"] = true
                        if (copyFailed) it["copy_failed"] = true
                        if (copyPending) it["copy_pending"] = true
                    }
                } else {
                    d
                }
            }
        }
        if ((hasFb || copyFailedAt.isNotEmpty()) && c != null && res["torrents"] != null) {
            out["torrents"] = Json.list(res["torrents"]).map { t ->
                val id = t["id"] as? String
                val fb = hasFb && id != null && StorageManager.hasSortFallback(c, id)
                val copyFailed = id != null && copyFailedAt.containsKey(id)
                if (fb || copyFailed) {
                    LinkedHashMap(t).also {
                        if (fb) it["sort_fallback"] = true
                        if (copyFailed) it["copy_failed"] = true
                    }
                } else {
                    t
                }
            }
        }
        return out
    }

    /**
     * Looks at the file of every finished link download, off the poll thread (a copy in a custom folder needs a
     * content query). Absent puts the row in [missingDownloads], present takes it out, and "can't look" changes
     * nothing. Checks never overlap; a check asked for while one runs is skipped, the next one catches up.
     */
    private fun checkDownloadFiles(downloads: List<Map<String, Any?>>) {
        val c = ctx ?: return
        if (!checkingDownloads.compareAndSet(false, true)) return
        ioScope.launch {
            try {
                var changed = false
                val finished = HashSet<String>()
                for (d in downloads) {
                    if (d["state"] != "finished") continue
                    val id = d["id"] as? String ?: continue
                    finished.add(id)
                    when (lookAtDownload(c, id, d)) {
                        DownloadFileCheck.Seen.PRESENT -> if (missingDownloads.remove(id)) changed = true
                        DownloadFileCheck.Seen.ABSENT -> if (missingDownloads.add(id)) {
                            changed = true
                            // Its file is gone: a "Saved" notice whose Open points at it must not stay.
                            dropFinishedNotice(DownloadNoticeModel.keyOfDownload(id), id)
                        }
                        DownloadFileCheck.Seen.UNKNOWN -> {}
                    }
                }
                // A row that left the list or is downloading again has nothing to mark.
                if (missingDownloads.retainAll(finished)) changed = true
                if (changed) {
                    forceEmit = true
                    pollNow()
                }
            } catch (t: Throwable) {
                Log.w(TAG, "download file check failed", t)
            } finally {
                checkingDownloads.set(false)
            }
        }
    }

    private fun lookAtDownload(c: Context, id: String, d: Map<String, Any?>): DownloadFileCheck.Seen {
        val folder = d["folder"] as? String ?: return DownloadFileCheck.Seen.UNKNOWN
        val name = d["name"] as? String ?: return DownloadFileCheck.Seen.UNKNOWN
        return DownloadFileCheck.look(c, folder, name, StorageManager.copiedUri(c, DL_PREFIX + id))
    }

    private fun isFinished(t: Map<String, Any?>): Boolean {
        (t["finished"] as? Boolean)?.let { return it }
        val total = Json.long(t["total_bytes"])
        return total > 0 && Json.long(t["progress_bytes"]) >= total
    }

    private fun summarize(torrents: List<Map<String, Any?>>, streaming: Boolean = false): TransferSummary {
        var dl = 0; var seed = 0; var queued = 0; var paused = 0; var byRules = 0
        var checking = 0; var init = 0; var bySchedule = 0
        var done = 0L; var total = 0L; var down = 0L; var up = 0L
        var dlDone = 0L; var dlTotal = 0L
        var seedId: String? = null
        var wifiPaused = false; var batteryPaused = false; var chargingPaused = false
        var unvalidatedPaused = false; var vpnPaused = false; var seedMeteredPaused = false
        // Storage-paused torrents keep the service alive so the free-space poll and media receiver keep running.
        var spacePaused = false; var volumePaused = false
        var primary: Map<String, Any?>? = null
        var latest: Map<String, Any?>? = null
        for (t in torrents) {
            if (latest == null || Json.long(t["added_at"]) > Json.long(latest["added_at"])) latest = t
            when (t["state"]) {
                "DOWNLOADING" -> {
                    dl++; done += Json.long(t["progress_bytes"]); total += Json.long(t["total_bytes"])
                    dlDone += Json.long(t["progress_bytes"]); dlTotal += Json.long(t["total_bytes"])
                    val p = primary
                    // Highest down_bps wins. Ties go to the most recently added torrent.
                    if (p == null || Json.long(t["down_bps"]) > Json.long(p["down_bps"]) ||
                        (Json.long(t["down_bps"]) == Json.long(p["down_bps"]) &&
                            Json.long(t["added_at"]) > Json.long(p["added_at"]))
                    ) primary = t
                }
                "SEEDING" -> { seed++; seedId = t["id"] as? String }
                "QUEUED" -> { queued++; done += Json.long(t["progress_bytes"]); total += Json.long(t["total_bytes"]) }
                "CHECKING" -> { checking++; done += Json.long(t["progress_bytes"]); total += Json.long(t["total_bytes"]) }
                "INITIALIZING" -> init++
                // Every file skipped: nothing is wanted, so it is neither "paused" work nor a reason to keep the service up.
                "PAUSED" -> if (t["all_skipped"] == true) Unit else when (t["paused_by"]) {
                    null, "user" -> paused++
                    "wifi_only" -> { byRules++; wifiPaused = true }
                    "battery" -> { byRules++; batteryPaused = true }
                    "charging_only" -> { byRules++; chargingPaused = true }
                    // Seeding waits for Wi-Fi.
                    "seed_metered" -> { byRules++; seedMeteredPaused = true }
                    "network_unvalidated" -> { byRules++; unvalidatedPaused = true }
                    // Link downloads paused for a network blip (TAG_OFFLINE) stay wanted, so the service survives it.
                    TAG_OFFLINE -> { byRules++; unvalidatedPaused = true }
                    "vpn_required" -> { byRules++; vpnPaused = true }
                    // The start-up hold lasts until the first governance pass; it still counts as a rule pause.
                    REASON_STARTUP -> byRules++
                    "storage_full" -> { byRules++; spacePaused = true }
                    "storage_unavailable" -> { byRules++; volumePaused = true }
                    "schedule" -> bySchedule++
                }
            }
            down += Json.long(t["down_bps"])
            up += Json.long(t["up_bps"])
        }
        // A torrent stuck in INITIALIZING (no metadata, no peers) must not hold the service forever.
        val initOnly = init > 0 && dl + seed + queued + checking == 0
        val now = SystemClock.elapsedRealtime()
        if (initOnly) {
            if (initOnlySince == 0L) initOnlySince = now
        } else {
            initOnlySince = 0L
        }
        val effectiveInit = if (initOnly && now - initOnlySince > INIT_GIVE_UP_MS) 0 else init
        val pct = if (dl + queued + checking > 0 && total > 0) ((done * 100) / total).toInt().coerceIn(0, 100) else -1
        val dlPct = if (dl > 0 && dlTotal > 0) ((dlDone * 100) / dlTotal).toInt().coerceIn(0, 100) else -1
        val shown = primary ?: latest
        val singleId = when {
            dl == 1 -> primary?.get("id") as? String
            dl == 0 && seed == 1 -> seedId
            else -> null
        }
        val reason = when {
            // Wi-Fi-held torrents with no network at all read "Waiting for internet": that is the true wait.
            wifiPaused -> if (wifiOnlyOffline(governance, net)) "network_unvalidated" else "wifi_only"
            unvalidatedPaused -> "network_unvalidated"
            vpnPaused -> "vpn_required"
            batteryPaused -> "battery"
            chargingPaused -> "charging_only"
            seedMeteredPaused -> "seed_metered"
            spacePaused -> "storage_full"
            volumePaused -> "storage_unavailable"
            else -> null
        }
        return TransferSummary(
            dl, seed, queued, paused, pct, down, up, byRules, checking, effectiveInit,
            primaryName = shown?.get("name") as? String,
            primaryEtaSecs = if (primary != null) (primary["eta_secs"] as? Number)?.toLong() ?: -1L else -1L,
            downloadingPct = dlPct,
            singleTorrentId = singleId,
            ruleReason = reason,
            pausedBySchedule = bySchedule,
            scheduleResumeAt = if (bySchedule > 0) ctx?.let { ScheduleManager.nextBoundaryLabel(it) } else null,
            streaming = streaming,
            boostText = boost?.notice(),
            boostStoppable = boost?.stoppable() == true,
        )
    }

    /** Fires onTorrentCompleted and the notification on the `finished` false to true edge. */
    private fun detectCompletions(torrents: List<Map<String, Any?>>) {
        val c = ctx
        synchronized(prevFinished) {
            for (t in torrents) {
                val id = t["id"] as? String ?: continue
                val finished = isFinished(t)
                val prev = prevFinished[id]
                val state = t["state"] as? String
                val prevSt = prevState[id]
                if (state == "DOWNLOADING") {
                    sawDownloading = true
                    sawDownloadingById[id] = true
                }
                // The user removed files from a finished torrent. Either it stays finished (the mark is dropped
                // after a short while) or it un-finishes and finishes again, which is not a new download.
                // Every file removed: nothing is left to finish again, so the mark must not silence a later real download.
                if (t["all_skipped"] == true) quietCompletion.remove(id)
                val quietSince = quietCompletion[id]
                if (quietSince != null && prev == true && finished &&
                    SystemClock.elapsedRealtime() - quietSince > QUIET_COMPLETION_MS
                ) quietCompletion.remove(id)
                if (prev == false && finished) {
                    val name = t["name"] as? String ?: id
                    emit("onTorrentCompleted", mapOf("id" to id, "name" to name))
                    val quiet = quietCompletion.remove(id) != null
                    if (c != null && CompletionPolicy.shouldNotify(prev, finished, sawDownloadingById[id] == true, quiet)) {
                        val size = Json.long(t["progress_bytes"]).takeIf { it > 0 } ?: Json.long(t["total_bytes"])
                        // Counted here, on the poll thread, so the batch can't end before it knows about this finish.
                        noticeBatch.recordSaved(DownloadNoticeModel.keyOfTorrent(id), name, size, DownloadNoticeModel.Kind.TORRENT, SystemClock.elapsedRealtime())
                        announceCompletion(c, id, name)
                    }
                    scanMedia(id, force = false)
                }
                // A move changed the files' location: scan the new paths even if this completion was scanned before.
                if (prevSt == "MOVING" && state != "MOVING" && t["error"] == null && finished) {
                    scanMedia(id, force = true)
                }
                // CHECKING and MOVING can flip `finished` briefly. Only a real un-finish starts a new completion.
                if (!finished && state != "CHECKING" && state != "MOVING") mediaScanned.remove(id)
                // A finished torrent starts over: the next notification needs a fresh DOWNLOADING.
                if (finished) sawDownloadingById.remove(id)
                prevFinished[id] = finished
                prevState[id] = state
            }
            val alive = torrents.mapNotNull { it["id"] as? String }.toSet()
            prevFinished.keys.retainAll(alive)
            prevState.keys.retainAll(alive)
            sawDownloadingById.keys.retainAll(alive)
            quietCompletion.keys.retainAll(alive)
            mediaScanned.retainAll(alive)
        }
    }

    /**
     * Builds the Open action of a finished torrent for the batch's one notice. Reads the detail for the size of the
     * included files and, with exactly one included file, a content URI. Runs on IO. The batch can't end until it is
     * done, whatever happens, so the pending count drops in a `finally`.
     */
    private fun announceCompletion(c: Context, id: String, name: String) {
        val key = DownloadNoticeModel.keyOfTorrent(id)
        noticeBatch.expectOpen()
        ioScope.launch {
            var size = 0L
            var open: PendingIntent? = null
            try {
                val d = call { NativeCore.nativeGetDetail(id) }
                if (isOk(d)) {
                    val files = Json.list(d["files"]).filter { it["included"] != false }
                    size = files.sumOf { Json.long(it["length"]) }
                    @Suppress("UNCHECKED_CAST")
                    val snap = d["snapshot"] as? Map<String, Any?>
                    val folder = snap?.get("output_folder") as? String
                    val sortedInto = snap?.get("sorted_into") as? String
                    val rel = files.singleOrNull()?.get("path") as? String
                    if (folder != null && rel != null) {
                        val uri = viewUri(c, folder, rel, id, sortedInto)
                        if (uri != null) open = Notifications.openFileAction(c, id, uri, SafStorageManager.intentMimeFor(rel))
                    }
                }
            } catch (t: Throwable) {
                Log.w(TAG, "completion detail failed", t)
            } finally {
                // Removed while its action was being built: nothing may name it any more.
                if (noticeBatch.hasSaved(key)) open?.let { finishOpen[key] = it }
                noticeBatch.refineSize(key, size)
                noticeBatch.settleOpen()
                // The batch may be over now: don't wait for the idle poll to say so.
                pollNow()
            }
        }
    }

    /** Returns candidate relative SAF paths (sorted prefix first, then bare [rel]). */
    private fun safRelCandidates(c: Context, key: String, rel: String, sortedInto: String? = null): List<String> {
        // A link download's copy is known by its URI. A lookup by name could land on a file of the user's with that name.
        if (StorageManager.copiedUri(c, key) != null) return emptyList()
        // Where the copy actually saved this file, which may be `Movie (1).mkv`. Nothing else is Maglev's.
        StorageManager.copiedFiles(c, key)?.let { return listOfNotNull(it[rel]) }
        val prefix = StorageManager.copiedPrefix(c, key)?.takeIf { it.isNotEmpty() }
            ?: sortedInto?.takeIf { it.isNotBlank() && !StorageManager.hasSortFallback(c, key) }
        return if (prefix != null && !rel.startsWith("$prefix/")) listOf("$prefix/$rel", rel) else listOf(rel)
    }

    /** Same resolution as FileActions.open: FileProvider for a POSIX path, else the SAF tree. */
    private fun viewUri(c: Context, folder: String, rel: String, key: String? = null, sortedInto: String? = null): Uri? {
        val f = File(folder, rel)
        if (f.exists()) {
            // A path no provider root covers falls through to the folder lookup below instead of giving up.
            try {
                return FileProvider.getUriForFile(c, FileActions.authority(c), f)
            } catch (_: IllegalArgumentException) {
            }
        }
        // A copy is looked up in the folder it was saved in, which may not be the folder picked now.
        val tree = (if (key != null) StorageManager.copiedFilesTree(c, key) else null) ?: StorageManager.customUri(c) ?: return null
        val parsed = Uri.parse(tree)
        val candidates = if (key != null) safRelCandidates(c, key, rel, sortedInto) else listOf(rel)
        for (cand in candidates) {
            SafStorageManager.findInTree(c, parsed, cand)?.uri?.let { return it }
        }
        return null
    }

    /**
     * True when something runs that a process restart would cut off: a transfer, a download waiting on a rule (Wi-Fi
     * only, say) or a video job. A download the user paused, and the service kept up for its notification, is not work.
     */
    fun hasRealWork(c: Context): Boolean {
        val s = if (initialized) lastSummary else null
        return (s != null && (s.busy > 0 || s.pausedByRules > 0)) || com.maglev.engine.videosites.VideoWork.busy(c)
    }

    /** Summary for the Quick Settings tile, or null when the engine is not running. */
    fun tileSummary(): TransferSummary? = if (initialized) lastSummary else null

    /** Asks the system to rebind the tile when its content changed, at most every 2 s. */
    private fun refreshTile(s: TransferSummary) {
        val c = ctx ?: return
        val model = TileModel.from(s)
        if (model == lastTileModel) return
        val now = SystemClock.elapsedRealtime()
        if (now - lastTileAt < TILE_REFRESH_MS) return
        lastTileModel = model
        lastTileAt = now
        try {
            // Needs ACTIVE_TILE meta-data; a no-op when the tile is not added. May throw on API 33+ for a bad request.
            TileService.requestListeningState(c, ComponentName(c, MaglevTileService::class.java))
        } catch (e: Exception) {
            Log.w(TAG, "tile refresh failed: ${e.message}")
        }
    }

    /**
     * Makes finished files visible to Photos and music apps. Public shared storage only.
     * At most once per completion unless [force] (after a move). Runs on IO because it reads the detail.
     */
    private fun scanMedia(id: String, force: Boolean) {
        val c = ctx ?: return
        if (!mediaScanned.add(id) && !force) return
        ioScope.launch {
            try {
                val d = call { NativeCore.nativeGetDetail(id) }
                if (!isOk(d)) return@launch
                @Suppress("UNCHECKED_CAST")
                val folder = (d["snapshot"] as? Map<String, Any?>)?.get("output_folder") as? String ?: return@launch
                val rels = Json.list(d["files"]).filter { it["included"] != false }.mapNotNull { it["path"] as? String }
                scanPaths(c, folder, rels)
            } catch (t: Throwable) {
                Log.w(TAG, "media scan failed", t)
            }
        }
    }

    /** Filters to public storage and asks the system scanner. API 1+, see MediaScannerConnection.scanFile. */
    private fun scanPaths(c: Context, baseDir: String, rels: List<String>) {
        if (GalleryHide.hidden(c)) return // "Hide from gallery": a .nomedia sits in the folder, so nothing is scanned
        val privateRoots = listOfNotNull(
            StorageManager.stagingDir(c).path,
            c.getExternalFilesDir(null)?.path,
            c.filesDir.path,
            c.cacheDir.path,
        )
        val paths = MediaScanPaths.select(
            baseDir, rels, android.os.Environment.getExternalStorageDirectory().path, privateRoots,
        )
        if (paths.isEmpty()) return
        MediaScannerConnection.scanFile(c, paths.toTypedArray(), null, null)
    }

    // endregion

    // region service

    private fun driveService(
        s: TransferSummary,
        notice: DownloadNoticeModel.Notice,
        followShown: List<DownloadNoticeModel.Item>,
        explicitFollowed: Set<String>,
    ) {
        val c = ctx ?: return
        if (!initialized) return
        val timedOut = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY_FGS_TIMEOUT, false)
        if (s.active == 0 && s.pausedByUser == 0) holdForPaused = false
        val svc = MaglevTorrentService.instance
        val realWork = s.busy > 0 || s.pausedByRules > 0 || com.maglev.engine.videosites.VideoWork.busy(c)
        // A download the user chose to follow and then paused keeps the service up as long as it stays followed: its notice,
        // and so its Resume button, exists only while the service runs, and opening the app must not take it away. One
        // that only shows because of the big-download rule or One per download is not held: after opening the app, user
        // pauses alone let the service stop.
        // A schedule pause also reads as PAUSED, but it must let the service stop after its grace period.
        val holdingPaused = (holdForPaused && s.pausedByUser > 0) ||
            followShown.any { it.key in explicitFollowed && it.phase == DownloadNoticeModel.Phase.PAUSED && it.pausedBy != "schedule" }
        val others = realWork || holdingPaused
        // Schedule pause: keep the service ~10 s, then stop it and persist scheduleHeld.
        var scheduleGrace = false
        if (!others && s.pausedBySchedule > 0) {
            val now = SystemClock.elapsedRealtime()
            if (scheduleIdleSince == 0L) scheduleIdleSince = now
            if (now - scheduleIdleSince >= SCHEDULE_STOP_DELAY_MS) {
                if (ScheduleManager.state(c).paused) ScheduleManager.setHeld(c, true)
            } else {
                scheduleGrace = true
            }
        } else {
            scheduleIdleSince = 0L
            if (s.busy > 0 && svc != null) ScheduleManager.setHeld(c, false)
        }
        // Wanted = real work exists. A rules- or schedule-paused torrent counts: it must resume by itself later.
        // Holding the notification for a user "Pause all" is not real work and must not clear user_paused_all.
        if (initialized) setWanted(c, realWork || s.pausedBySchedule > 0)
        val shouldRun = !timedOut && (others || scheduleGrace)
        if (shouldRun) {
            if (svc != null) {
                svc.onSummary(s, notice)
            } else if (initialized) {
                ensureServiceStarted(c)
            }
        } else if (svc != null && svc.isForeground) {
            stopService()
        }
    }

    /**
     * Hands the followed downloads' notices to the poster and drops every other one in the band. They are posted only
     * while the service runs: they aren't the service's, so one posted with no service would have nothing to remove it.
     */
    private fun postFollowed(shown: List<DownloadNoticeModel.Item>, grouped: Boolean) {
        if (ctx == null) return
        val up = MaglevTorrentService.instance?.isForeground == true
        val wanted = if (up) shown else emptyList()
        NoticeIds.retain(wanted.map { it.key }.toSet())
        val ids = HashSet<Int>()
        for (i in wanted) {
            val id = NoticeIds.idFor(i.key)
            ids.add(id)
            val child = DownloadNoticeModel.childOf(i)
            NoticePoster.postChild(id, child.contentKey, grouped) { Notifications.followed(it, child, grouped) }
        }
        NoticePoster.retainChildren(ids)
    }

    /** The menu's switch: turns a download's own notice on or off, and redraws at once. */
    fun setFollowed(key: String, on: Boolean) {
        val c = ctx ?: return
        NoticeFollow.set(c, key, on, System.currentTimeMillis())
        pollNow()
    }

    /** Every unfinished download that is followed, the big-download rule included. Empty before the first poll. */
    fun followedKeys(): List<String> {
        val c = ctx ?: return emptyList()
        return NoticeFollow.effectiveNow(c, lastNoticeItems).toList()
    }

    /**
     * Pause, Resume or Cancel from a followed download's notification. Started before the engine is up (a tap after
     * Android closed Maglev), it starts the engine first, like Pause all. Cancel removes a link download with its
     * unfinished file, which is only ever Maglev's, and a torrent with its files kept: it may have been added onto
     * files already on the phone, and one tap in the shade must never delete those.
     */
    fun noticeAction(verb: String, key: String) {
        val id = DownloadNoticeModel.idOf(key) ?: return
        val torrent = key.startsWith("t:")
        scope.launch {
            if (!engineReadyForAction("notice_$verb")) return@launch
            // Read the list now: after Android closed Maglev the engine has only just started and no poll has filled it,
            // and an empty list would drop the tap.
            pollOnce()
            // The notice can outlive the download by up to a poll. One that finished meanwhile now holds the user's saved
            // file, so a late tap must not remove it (Cancel deletes the unfinished file of a link download).
            if (lastNoticeItems.none { it.key == key && !it.errored && it.phase != DownloadNoticeModel.Phase.SEEDING }) {
                pollNow()
                return@launch
            }
            when (verb) {
                "pause" -> {
                    // The service must stay up to show "Paused" with Resume, as it does after Pause all. Under the poll's
                    // lock: a poll that still has the list from before the pause would clear the hold again.
                    synchronized(pollLock) {
                        holdForPaused = true
                        if (torrent) call { NativeCore.nativePause(id) } else call { NativeCore.nativePauseDownload(id) }
                    }
                }
                // A resume by hand: the download is no longer Pause all's for the summary's Resume all to start.
                "resume" -> if (torrent) resumeTorrent(id) else resumeDownload(id)
                "cancel" -> if (torrent) deleteTorrent(id, false) else removeDownload(id, true, onlyUnfinished = true)
            }
            pollNow()
        }
    }

    /** The summary for a foreground start: the last one the poll made, else the plain "Maglev" one. */
    fun foregroundNotice(): DownloadNoticeModel.Notice =
        lastNotice ?: DownloadNoticeModel.build(emptyList(), emptySet(), TransferSummary(), emptyList())

    /** Hands a finished batch to the poster, with the file's Open action when exactly one file was saved. */
    private fun deliverBatchDone(done: DownloadBatch.Done) {
        // While Transfers is on screen its rows turn Done in front of the person: "N saved" would say it twice. A batch
        // that also stopped or paused something is still posted, since those counts are news the rows don't sum up.
        if (done.stopped == 0 && done.paused == 0 && ctx?.let { NoticeGate.screenShows(it) } == true) {
            synchronized(batchDoneLock) { done.saved.forEach { finishOpen.remove(it.key) } }
            return
        }
        // One lock for read, update and post, so a late correction of the old notice or a SAF Open refresh can't race with this newer one.
        synchronized(batchDoneLock) {
            val open = if (done.saved.size == 1) finishOpen[done.saved[0].key] else null
            // The new notice replaces the old one in place, so only its own items can take it away.
            batchDoneKeys.clear()
            batchDoneKeys.addAll(done.saved.map { it.key })
            batchDoneShown = done to open
            NoticePoster.postBatchDone(done, open)
            done.saved.forEach { finishOpen.remove(it.key) }
        }
    }

    /**
     * The item behind [key] was removed or its file deleted. The batch-done notice goes when it named only this item,
     * or when every item it named is gone: its Open would point at a file that isn't there. The quiet note about the
     * item's subtitles goes too. A notice that still names other saved files stays, with the removed item taken out of
     * its saved, stopped and paused counts.
     */
    private fun dropFinishedNotice(key: String, id: String) {
        // Out of the open batch too, so the batch's end doesn't announce it later.
        noticeBatch.forget(key)
        finishOpen.remove(key)
        synchronized(batchDoneLock) {
            val shown = batchDoneShown
            if (shown != null && shown.first.names(key)) {
                // A removed item must leave the notice's counts at once: "1 paused" for something that is gone is wrong.
                val next = shown.first.without(key)
                batchDoneKeys.remove(key)
                if (next.saved.isEmpty()) {
                    batchDoneShown = null
                    batchDoneKeys.clear()
                    NoticePoster.cancel(Notifications.ID_BATCH_DONE)
                } else if (!NoticePoster.isShowing(Notifications.ID_BATCH_DONE)) {
                    // The user swiped or tapped the notice away; a correction would bring back what they dismissed.
                    batchDoneShown = null
                    batchDoneKeys.clear()
                } else {
                    batchDoneShown = next to shown.second
                    NoticePoster.postBatchDone(next, shown.second, quiet = true)
                }
            }
        }
        ctx?.let {
            Notifications.cancel(it, Notifications.noteId(id))
            Notifications.cancel(it, Notifications.copyFailedId(id))
        }
    }

    private fun ensureServiceStarted(c: Context) {
        val now = SystemClock.elapsedRealtime()
        if (now - lastServiceAttempt < SERVICE_RETRY_MS) return
        lastServiceAttempt = now
        try {
            ContextCompat.startForegroundService(
                c, Intent(c, MaglevTorrentService::class.java).setAction(MaglevTorrentService.ACTION_START),
            )
            serviceBlocked = false
        } catch (e: Exception) {
            // ForegroundServiceStartNotAllowedException on API 31+ when the app is in the background.
            onServiceStartBlocked(e.message ?: e.javaClass.simpleName)
        }
    }

    fun onServiceStartBlocked(reason: String) {
        Log.w(TAG, "foreground service could not start: $reason")
        serviceBlocked = true
    }

    fun stopService() {
        val c = ctx ?: return
        com.maglev.engine.debug.PrDebugHooks.stopLog(c, "stopService: service up=${MaglevTorrentService.instance != null}")
        try {
            c.stopService(Intent(c, MaglevTorrentService::class.java))
        } catch (e: Exception) {
            Log.w(TAG, "stopService failed: ${e.message}")
        }
        // Also from inside: removes the notification and ends the service even if the platform call was lost to a start in flight.
        MaglevTorrentService.instance?.stopNow()
    }

    /** Called from the service on the Android 15 dataSync timeout. */
    fun onFgsTimeout() {
        val c = ctx ?: return
        c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(KEY_FGS_TIMEOUT, true).apply()
        scope.launch { call { NativeCore.nativeSetTransfersAllowed(false, REASON_FGS_TIMEOUT) } }
    }

    /**
     * Pause all / Resume all can be tapped from a notification or the tile after Android killed the process, before
     * anything restarted the engine. Start it first, as scheduleResume does, so the tap isn't silently lost.
     */
    private fun engineReadyForAction(action: String): Boolean {
        if (initialized) return true
        val res = ensureStarted()
        if (!isOk(res)) Log.w(TAG, "$action: engine could not start: ${res["code"]}")
        return isOk(res)
    }

    fun pauseAllFromNotification() {
        scope.launch {
            if (!engineReadyForAction("pause_all")) return@launch
            pauseAll()
            holdForPaused = true
            emit("onNotificationAction", mapOf("action" to "pause_all"))
            pollNow()
        }
    }

    fun resumeAllFromNotification() {
        scope.launch {
            if (!engineReadyForAction("resume_all")) return@launch
            // Only what Pause all stopped: a download you paused by hand stays paused.
            resumeAll(onlyPausedByAll = true)
            holdForPaused = false
            emit("onNotificationAction", mapOf("action" to "resume_all"))
            pollNow()
        }
    }

    fun shutdownFromNotification() = shutdownAndExit(userStop = true)

    /** True while the engine session runs. The service's watchdog uses it to tell a started service with nothing to do. */
    fun isRunning(): Boolean = initialized

    // endregion

    // region bulk actions

    fun pauseAll(): Map<String, Any?> {
        ctx?.let {
            setWanted(it, false)
            prefs(it).edit().putBoolean(KEY_USER_PAUSED_ALL, true).apply()
        }
        val list = call { NativeCore.nativeListTorrents() }
        if (!isOk(list)) return list
        var n = 0
        // What this tap stops, so Resume all can start exactly that. Something you had paused by hand is left out.
        val stopped = HashSet<String>()
        for (t in Json.list(list["torrents"])) {
            if ((t["state"] as? String) in setOf("DOWNLOADING", "SEEDING", "QUEUED", "INITIALIZING") || heldByRule(t) || parkedSeed(t)) {
                val id = t["id"] as? String ?: continue
                if (isOk(call { NativeCore.nativePause(id) })) {
                    n++
                    stopped.add(DownloadNoticeModel.keyOfTorrent(id))
                }
            }
        }
        for (d in Json.list(list["downloads"])) {
            val st = d["state"] as? String
            // A download that governance paused (Wi-Fi, battery, offline, ...) is held too, so it can't restart by itself.
            val heldByRule = st == "paused" && d["paused_by"] != null && d["paused_by"] != "user"
            if (st in setOf("downloading", "queued", "resolving") || heldByRule) {
                val id = d["id"] as? String ?: continue
                if (isOk(call { NativeCore.nativePauseDownload(id) })) {
                    n++
                    stopped.add(DownloadNoticeModel.keyOfDownload(id))
                }
            }
        }
        // A second Pause all adds to the first: both sets wait for the same Resume all.
        if (stopped.isNotEmpty()) savePausedByAll(pausedByAll() + stopped)
        pollNow()
        return linkedMapOf("ok" to true, "count" to n)
    }

    /** The keys Pause all stopped and nothing has started since. */
    private fun pausedByAll(): Set<String> {
        pausedByAllKeys?.let { return it }
        val read = ctx?.let { prefs(it).getStringSet(KEY_PAUSED_BY_ALL, null)?.toSet() } ?: emptySet()
        pausedByAllKeys = read
        return read
    }

    @Synchronized
    private fun savePausedByAll(keys: Set<String>) {
        pausedByAllKeys = keys
        ctx?.let { prefs(it).edit().putStringSet(KEY_PAUSED_BY_ALL, HashSet(keys)).apply() }
    }

    /**
     * [key] was started by hand or removed: it is no longer Pause all's to start. Without this, a download you resumed
     * and then paused again by hand would be started by the next Resume all.
     */
    fun forgetPausedByAll(key: String) {
        val held = pausedByAll()
        if (key in held) savePausedByAll(held - key)
    }

    /**
     * A torrent paused by a rule or the schedule (Wi-Fi only, battery, metered seeding, ...). Rust resumes it by
     * itself once the rule clears, so Pause all marks it paused by the user: nothing restarts until Resume all, and
     * the poll stops counting it as work that keeps the service wanted (which would clear user_paused_all).
     * A seed limit and the health tags that wait for the user (changed, missing or foreign files, no peers) never resume by
     * themselves, so they keep their tag. Health tags show up in `paused_by` under their own name, so the
     * `health` field is what tells them apart from a rule.
     */
    private fun heldByRule(t: Map<String, Any?>): Boolean {
        if (t["state"] != "PAUSED") return false
        val by = t["paused_by"] as? String ?: return false
        return by != "user" && by != "seed_limit" &&
            (t["health"] as? String) !in setOf("files_changed", "files_missing", "files_foreign", "files_mismatch", "no_peers")
    }

    /**
     * A finished torrent parked without a seed slot (COMPLETED, no tag). Pausing the seeders frees their slots, and
     * the planner would start this one in their place, so Pause all marks it paused by the user too. A seed-limit
     * stop is also COMPLETED, but it carries its tag and keeps it, so Resume all does not seed past the limit.
     */
    private fun parkedSeed(t: Map<String, Any?>): Boolean = t["state"] == "COMPLETED" && t["paused_by"] == null

    /**
     * Resumes user-paused torrents, including the rule-paused ones Pause all took over. A rule that still blocks
     * pauses them again on Rust's next tick. Torrents paused by a rule since stay paused until their gate opens,
     * and so do torrents held by a file health tag.
     */
    fun resumeAll(onlyPausedByAll: Boolean = false): Map<String, Any?> {
        val list = call { NativeCore.nativeListTorrents() }
        if (!isOk(list)) return list
        var n = 0
        var heldForRoom = 0
        var heldForOthers = 0 // held only for the transfers already writing
        val torrentRows = Json.list(list["torrents"])
        val downloadRows = Json.list(list["downloads"])
        // From the notification or the tile, only what Pause all stopped starts. When none of that is still paused (the
        // tile's Resume after pauses by hand only), the tap means everything you paused, as it always did.
        val held = pausedByAll()
        val pausedByYou = torrentRows.filter { it["state"] == "PAUSED" && (it["paused_by"] == null || it["paused_by"] == "user") }
            .mapNotNull { (it["id"] as? String)?.let(DownloadNoticeModel::keyOfTorrent) } +
            downloadRows.filter { it["state"] == "paused" && (it["paused_by"] == null || it["paused_by"] == "user") }
                .mapNotNull { (it["id"] as? String)?.let(DownloadNoticeModel::keyOfDownload) }
        val only = if (onlyPausedByAll && pausedByYou.any { it in held }) held else null
        for (t in torrentRows) {
            val by = t["paused_by"]
            // A torrent held by a file health tag needs Recheck, not Resume: skip it.
            val health = t["health"]
            val heldByFiles = health == "files_changed" || health == "files_missing" || health == "files_foreign" || health == "files_mismatch"
            val tid = t["id"] as? String
            if (only != null && (tid == null || DownloadNoticeModel.keyOfTorrent(tid) !in only)) continue
            if (t["state"] == "PAUSED" && (by == null || by == "user") && !heldByFiles) {
                val id = t["id"] as? String ?: continue
                val folder = t["output_folder"] as? String
                val storageBack = when (health) {
                    // The card may have come back while no receiver listened: clear the tag, then resume.
                    "storage_unavailable" -> folder != null && StorageHealthDriver.folderMounted(folder) &&
                        isOk(call { NativeCore.nativeSetHealth(id, "") })
                    // Resume checks the room itself and holds the torrent as Storage full without it; asking first keeps
                    // that hold on the tag, so it still starts by itself once the space is back.
                    "storage_full" -> StorageHealthDriver.hasRoomFor(
                        folder, Json.long(t["included_bytes"]), Json.long(t["progress_bytes"]),
                    )
                    else -> true
                }
                if (!storageBack) {
                    // Resume refuses while the SD card is gone and takes a full disk as freed. Hand the torrent
                    // back to its storage tag instead, so it starts by itself when the card or the space is back.
                    call { NativeCore.nativeReleaseToHealth(id) }
                } else {
                    val res = call { NativeCore.nativeResume(id) }
                    if (isOk(res)) { if (res["held"] != true) n++ else { heldForRoom++; if (res["for_others"] == true) heldForOthers++ } }
                }
            }
        }
        for (d in downloadRows) {
            if (d["state"] == "paused" && (d["paused_by"] == null || d["paused_by"] == "user")) {
                val id = d["id"] as? String ?: continue
                if (only != null && DownloadNoticeModel.keyOfDownload(id) !in only) continue
                val res = call { NativeCore.nativeResumeDownload(id) }
                if (isOk(res)) { if (res["held"] != true) n++ else { heldForRoom++; if (res["for_others"] == true) heldForOthers++ } }
            }
        }
        // Pause all's set is used up either way: what it stopped has started, or was handed back to its rule.
        savePausedByAll(emptySet())
        pollNow()
        return linkedMapOf("ok" to true, "count" to n, "held" to heldForRoom, "held_for_others" to heldForOthers)
    }

    /** Turns an https .torrent URL into a local file path. Returns (source, failure). */
    /**
     * The core reads a .torrent only from an absolute path. A `file://` address (the picker's cached copy, or a file
     * another app opened in Maglev) becomes its path, a `content://` one is copied into the cache, and an http or https
     * one is downloaded. Anything else goes to the core as it is.
     */
    private fun localizeSource(source: String): Pair<String, Map<String, Any?>?> {
        val c = ctx ?: return source to null
        if (isLocalUri(source)) {
            val path = com.maglev.engine.share.QuickShareAdd.localize(c, source)
            if (path != null) return path to null
            // A file that cannot be opened at all (the sender's grant ended, or the path is not Maglev's to read) is told
            // apart from one that opened but is not a torrent, so the screen can ask for the file again instead of Retry.
            return if (com.maglev.engine.share.QuickShareAdd.canOpen(c, source)) source to Json.failure("INVALID_SOURCE", "could not read the local .torrent")
            else source to Json.failure("FILE_UNREADABLE", "could not open the local .torrent")
        }
        if (!TorrentFetcher.isWeb(source)) return source to null
        // The core sends its own traffic through the user's proxy; this copy has to as well, or the link's server sees the phone.
        val config = savedConfig() ?: return source to Json.failure("NETWORK", "The proxy settings could not be read.")
        val (socks, badProxy) = TorrentFetcher.socksFrom(config["proxy_url"] as? String)
        if (badProxy != null) return source to badProxy
        val (path, failure) = TorrentFetcher.fetch(c, source, socks)
        return if (path != null) path to null else source to failure
    }

    /** The settings the core runs with, or null when they cannot be read: a fetch then stops rather than risk going out past a proxy. */
    private fun savedConfig(): Map<String, Any?>? {
        if (!NativeCore.loaded) return null
        val eff = call { NativeCore.nativeGetEffectiveConfig() }
        return if (isOk(eff) && eff.containsKey("sort_by_type")) eff else null
    }

    private fun isLocalUri(source: String): Boolean =
        source.startsWith("file://", ignoreCase = true) || source.startsWith("content://", ignoreCase = true)

    /** Only a copy Maglev made (downloaded or read from a content address) is removed: a `file://` path is the user's file. */
    fun isTempCopy(source: String): Boolean =
        TorrentFetcher.isWeb(source) || source.startsWith("content://", ignoreCase = true)

    /**
     * A .torrent link (http, https, content:// or file://) is read once into a local path that can then be read for its hash
     * and added, so both see the same bytes. The caller deletes the path only when isTempCopy(source). A magnet comes back as it is.
     */
    fun fetchTorrentOnce(source: String): Pair<String, Map<String, Any?>?> = localizeSource(source)

    fun resolveMetadata(source: String, timeoutMs: Long): Map<String, Any?> {
        val (src, failure) = localizeSource(source)
        if (failure != null) return failure
        val res = call { NativeCore.nativeResolveMetadata(src, timeoutMs) }
        if (src != source && isTempCopy(source)) File(src).delete()
        return res
    }

    /** Polled by the Add screen while a magnet resolves. Does not wait for the resolve. */
    fun resolveActivity(infoHash: String): Map<String, Any?> = call { NativeCore.nativeResolveActivity(infoHash) }

    fun cancelResolve(infoHash: String): Map<String, Any?> = call { NativeCore.nativeCancelResolve(infoHash) }

    /**
     * The folder name a file of type [id] ("music", "documents"...) is sorted into under the root, or null when Sort by
     * type is off or the core isn't loaded. The share card shows it so "Saves to" names where the file really lands.
     */
    fun typeFolderName(id: String): String? {
        if (!NativeCore.loaded) return null
        val sort = call { NativeCore.nativeGetEffectiveConfig() }["sort_by_type"] as? Map<*, *> ?: return null
        if (sort["enabled"] != true) return null
        val defaults = mapOf("videos" to "Videos", "music" to "Music", "documents" to "Documents", "archives" to "Archives", "apps" to "Apps", "images" to "Images", "other" to "Other", "livestream" to "Livestream")
        val fallback = defaults[id] ?: return null
        return ((sort["folders"] as? Map<*, *>)?.get(id) as? String)?.trim()?.takeIf { it.isNotEmpty() } ?: fallback
    }

    private fun currentSortEnabled(): Boolean {
        if (!NativeCore.loaded) return false
        val eff = call { NativeCore.nativeGetEffectiveConfig() }
        return (eff["sort_by_type"] as? Map<*, *>)?.get("enabled") == true
    }

    fun addTorrent(source: String, options: Map<String, Any?>): Map<String, Any?> {
        val c = requireCtx()
        val (src, failure) = localizeSource(source)
        if (failure != null) return failure
        val opts = LinkedHashMap(Json.snakeify(options) as Map<String, Any?>)
        val explicitFolder = (opts["output_folder"] as? String)?.trim()?.isNotEmpty() == true
        if (!explicitFolder && c != null) {
            opts["output_folder"] = StorageManager.activeTarget(c).path
        }
        if (!opts.containsKey("sort")) {
            opts["sort"] = if (explicitFolder) false else currentSortEnabled()
        }
        // A folder in staging mode: the tree's files are read into staging before the torrent starts, so the same
        // check that continues Maglev's own files runs on them. It is added held for that, and started after.
        // librqbit would otherwise make every missing staging file empty during the add, and the read never writes
        // over a file that is there, so each of the user's files would download again.
        val tree = if (!explicitFolder && c != null) StorageManager.activeTarget(c).takeIf { it.mode == "staging" }?.treeUri else null
        val userPaused = opts["paused"] == true
        if (tree != null) {
            opts["paused"] = true
            opts["keep_missing_files"] = true
        }
        val res = call { NativeCore.nativeAddTorrent(src, Json.toJson(opts)) }
        val newId = res["id"] as? String
        if (tree != null && c != null && isOk(res) && newId != null && res["needs_choice"] == null) {
            ioScope.launch { readTreeFilesIn(c, newId, android.net.Uri.parse(tree), userPaused) }
        }
        pollNow()
        return res
    }

    /**
     * Reads the files of [id] that already sit in the user's folder into staging, rechecks, then lets the torrent start
     * (unless [userPaused]). Nothing in the folder is changed. A failure anywhere only means the torrent downloads
     * those files again, so it always ends with the torrent started.
     */
    private fun readTreeFilesIn(c: Context, id: String, tree: android.net.Uri, userPaused: Boolean) {
        try {
            val detail = call { NativeCore.nativeGetDetail(id) }
            val snap = detail["snapshot"] as? Map<*, *>
            val folder = snap?.get("output_folder") as? String
            val sortedInto = (snap?.get("sorted_into") as? String)?.takeIf { it.isNotBlank() }
            var read = 0
            if (isOk(detail) && folder != null && StorageManager.isStagingPath(c, folder)) {
                for (f in Json.list(detail["files"])) {
                    val rel = f["path"] as? String ?: continue
                    if (f["included"] == false) continue
                    val treeRel = if (sortedInto != null) "$sortedInto/$rel" else rel
                    if (SafStorageManager.readIntoStaging(c, tree, treeRel, File(folder, rel), Json.long(f["length"]))) read++
                }
            }
            // Maglev's own check, not the user's: it must not let a torrent held for missing files go.
            if (read > 0) call { NativeCore.nativeRecheck(id, false) }
        } catch (t: Throwable) {
            Log.w(TAG, "could not read the folder's files into staging", t)
        } finally {
            if (!userPaused) call { NativeCore.nativeResume(id) }
            pollNow()
        }
    }

    fun deleteTorrent(id: String, deleteFiles: Boolean): Map<String, Any?> {
        ctx?.let { StorageManager.clearFreedAtStop(it, id) }
        // Keeping the files of a staged torrent means the copy in the user's folder is the
        // one that stays, so the staged copy goes. The paths must be read before the torrent is gone.
        val staged = if (!deleteFiles) stagedFilesOf(id) else null
        // Delete with files removes the copies Maglev recorded in the user's folder, and nothing else there.
        // They are removed from the folder the record names, while access to it is still held; with no known folder nothing is.
        val copies = if (deleteFiles) ctx?.let { StorageManager.copiesToDelete(it, id) } else null
        val res = call { NativeCore.nativeDelete(id, deleteFiles) }
        if (isOk(res)) {
            val c = ctx
            if (copies != null && c != null) {
                val (tree, rels) = copies
                ioScope.launch {
                    for (rel in rels) {
                        try { SafStorageManager.deleteFromTree(c, tree, rel) } catch (t: Throwable) { Log.w(TAG, "could not delete the copy", t) }
                    }
                }
            }
            if (staged != null) freeStagedAsync(id, staged.first, staged.second)
            ctx?.let { StorageManager.clearCopied(it, id) }
            if (copying.contains(id)) cancelledCopies.add(id)
            copyFailedAt.remove(id)
            forgetPausedByAll(DownloadNoticeModel.keyOfTorrent(id))
            dropFinishedNotice(DownloadNoticeModel.keyOfTorrent(id), id)
        }
        pollNow()
        return res
    }

    /** (outputFolder, relPaths) when [id] writes into the staging folder and a custom folder is set, else null. */
    private fun stagedFilesOf(id: String): Pair<String, List<String>>? {
        val c = ctx ?: return null
        if (StorageManager.customUri(c) == null) return null
        val detail = call { NativeCore.nativeGetDetail(id) }
        if (!isOk(detail)) return null
        val folder = (detail["snapshot"] as? Map<*, *>)?.get("output_folder") as? String ?: return null
        if (!StorageManager.isStagingPath(c, folder)) return null
        val rels = Json.list(detail["files"]).mapNotNull { it["path"] as? String }
        return if (rels.isEmpty()) null else folder to rels
    }

    /** Frees the staged files whose copy in the user's folder matches by size. Runs off the control thread. */
    private fun freeStagedAsync(id: String, folder: String, rels: List<String>) {
        val c = ctx ?: return
        ioScope.launch {
            try {
                val freed = StorageManager.freeStagedFiles(c, folder, rels, id)
                if (freed > 0) Log.i(TAG, "freed $freed bytes of staged files")
            } catch (t: Throwable) {
                Log.w(TAG, "could not free staged files", t)
            }
        }
    }

    /** Staged torrents that hit their seed limit have their staged copy freed once. */
    private fun freeStagedAtSeedLimit(torrents: List<Map<String, Any?>>) {
        val c = ctx ?: return
        val treeStr = StorageManager.customUri(c) ?: return
        for (t in torrents) {
            if (t["paused_by"] != "seed_limit") continue
            // A seed-limit stop with a file ticked since is about to download again: its staged files are still needed.
            if (t["state"] != "COMPLETED") continue
            val id = t["id"] as? String ?: continue
            val folder = t["output_folder"] as? String ?: continue
            if (!StorageManager.isStagingPath(c, folder) || !StorageManager.isCopied(c, id, folder, treeStr)) continue
            if (!seedLimitFreed.add(id)) continue
            // Marked before the free starts, so a Resume tapped while files are being deleted is already answered;
            // taken back when nothing was freed.
            freeingAtStop.add(id)
            StorageManager.markFreedAtStop(c, id)
            ioScope.launch {
                var freed = 0L
                try {
                    val detail = call { NativeCore.nativeGetDetail(id) }
                    if (!isOk(detail)) { seedLimitFreed.remove(id); return@launch }
                    val rels = Json.list(detail["files"]).mapNotNull { it["path"] as? String }
                    freed = StorageManager.freeStagedFiles(c, folder, rels, id)
                } catch (e: Throwable) {
                    Log.w(TAG, "could not free staged files at the seed limit", e)
                } finally {
                    if (freed <= 0L) StorageManager.clearFreedAtStop(c, id)
                    freeingAtStop.remove(id)
                }
            }
        }
    }

    fun pieceBitfield(id: String): List<Int> {
        if (!NativeCore.loaded) return emptyList()
        return try {
            val buf = bitfieldBuffer
            buf.clear()
            val n = NativeCore.nativeGetPieceBitfield(id, buf)
            (0 until n.coerceIn(0, 256)).map { buf.get(it).toInt() and 0xFF }
        } catch (t: Throwable) {
            emptyList()
        }
    }

    // endregion

    // region file priorities and removing files

    /** [priorities] is a list of {index, priority}. Rust validates indices and the empty include set. */
    fun setFilePriorities(id: String, priorities: List<Map<String, Any?>>): Map<String, Any?> {
        val json = Json.toJson(priorities.map { linkedMapOf("index" to it["index"], "priority" to it["priority"]) })
        val res = call { NativeCore.nativeSetFilePriorities(id, json) }
        pollNow()
        return res
    }

    /**
     * Removes the data of the files at [indices]. Rust stops downloading them, deletes
     * them from the output folder and drops the have bits. The result carries `freed_bytes` (`freedBytes` in JS).
     * For a staging torrent that was already copied into the user's SAF folder, the copy is deleted here,
     * through the same layer that wrote it.
     */
    fun removeFiles(id: String, indices: List<Int>): Map<String, Any?> {
        // Resolve the paths first; the detail still lists skipped files afterwards, but this keeps the order obvious.
        val located = call { NativeCore.nativeGetDetail(id) }
        val snap = located["snapshot"] as? Map<*, *>
        val folder = snap?.get("output_folder") as? String
        val sortedInto = snap?.get("sorted_into") as? String
        val rels = if (isOk(located)) {
            Json.list(located["files"])
                .filter { f -> indices.contains((f["index"] as? Number)?.toInt()) }
                .mapNotNull { it["path"] as? String }
        } else emptyList()
        // Their files are gone: a "Saved" notice for this torrent must not keep an Open that points at them.
        dropFinishedNotice(DownloadNoticeModel.keyOfTorrent(id), id)
        // A finished torrent that downloads boundary pieces again after this is not completing a new download.
        synchronized(prevFinished) {
            if (prevFinished[id] == true) quietCompletion[id] = SystemClock.elapsedRealtime()
        }
        val res = call { NativeCore.nativeRemoveFiles(id, Json.toJson(indices)) }
        if (!isOk(res)) synchronized(prevFinished) { quietCompletion.remove(id) }
        val c = ctx
        if (isOk(res) && c != null && folder != null && StorageManager.isStagingPath(c, folder)) {
            val treeStr = StorageManager.customUri(c)
            if (treeStr != null) {
                val tree = android.net.Uri.parse(treeStr)
                // Only a record of this folder counts (an empty one when it is for another folder).
                val recorded = StorageManager.copiedFilesIn(c, id, treeStr)
                // Never copied into this folder: nothing of Maglev's is in it, and a file there with the same name is the user's.
                val copied = recorded != null || StorageManager.wasCopiedIn(c, id, treeStr)
                for (rel in if (copied) rels else emptyList()) {
                    val candidates = if (recorded != null) listOfNotNull(recorded[rel]) else safRelCandidates(c, id, rel, sortedInto)
                    val target = candidates.firstOrNull { SafStorageManager.findInTree(c, tree, it) != null }
                        ?: if (recorded != null) continue else rel
                    if (!SafStorageManager.deleteFromTree(c, tree, target)) {
                        Log.w(TAG, "could not delete the copy of $target from the chosen folder")
                        lastCopyError = "Couldn't delete a file from your chosen folder"
                    }
                }
                emitStorageStatus()
            }
        }
        pollNow()
        return res
    }

    /** The result carries `retry_after_secs` (camelized to retryAfterSecs by the module) when rate limited. */
    fun reannounce(id: String): Map<String, Any?> = call { NativeCore.nativeReannounce(id) }

    /**
     * Free space of the directory Rust writes into (default, direct SAF path or staging).
     * In staging mode, `targetFreeBytes` is the SAF target volume when the tree resolves to a readable path, else null.
     */
    fun freeSpace(): Map<String, Any?> {
        val c = requireCtx() ?: return Json.failure("ENGINE_UNAVAILABLE", "Module is not attached")
        val t = StorageManager.activeTarget(c)
        val own = statOf(File(t.path)) ?: return Json.failure("INTERNAL", "Could not read free space")
        val m = linkedMapOf<String, Any?>(
            "ok" to true,
            "path" to t.path,
            "freeBytes" to own.first,
            "totalBytes" to own.second,
            "mode" to t.mode,
        )
        if (t.mode == "staging") {
            m["treeUri"] = t.treeUri
            val tree = t.treeUri?.let { SafStorageManager.treeToPosixPath(android.net.Uri.parse(it)) }
            m["targetFreeBytes"] = tree?.let { statOf(File(it))?.first }
        }
        return m
    }

    /** (available, total) bytes for the nearest existing directory at or above [dir], or null. */
    private fun statOf(dir: File): Pair<Long, Long>? {
        var d: File? = dir
        while (d != null && !d.exists()) d = d.parentFile
        if (d == null) return null
        return try {
            val st = StatFs(d.absolutePath)
            st.availableBytes to st.totalBytes
        } catch (e: Exception) {
            Log.w(TAG, "StatFs failed for ${d.path}: ${e.message}")
            null
        }
    }

    // endregion

    // region governance

    /** Low-storage reserve (play-and-storage 2): pauses or resumes unfinished transfers with `paused_by: storage_full`. */
    fun setStorageReserveBlocked(blocked: Boolean) {
        storageReserveBlocked = blocked
        if (!initialized) return
        send("storage_full", !blocked, false)
        if (setBlock("storage_full", blocked, null)) emitBlocks()
    }

    /** Tells the engine the SAF target's free bytes (-1 when not staging, -2 when unknown; a failed read sends nothing). Does nothing before the engine is up. */
    fun setTargetFree(bytes: Long) {
        if (!initialized) return
        call { NativeCore.nativeSetTargetFree(bytes) }
    }

    /**
     * Tells the engine which link downloads have an automatic retry scheduled ([AutoRetry]), replacing the last list.
     * False when the engine isn't up, so the caller sends it again later.
     */
    fun setRetrying(ids: Collection<String>): Boolean {
        if (!initialized) return false
        return isOk(call { NativeCore.nativeSetRetrying(org.json.JSONArray(ids).toString()) })
    }

    /** Kept so an engine restart or a forced governance pass sends the current state again. */
    @Volatile private var storageReserveBlocked = false

    fun setGovernance(g: Governance): Map<String, Any?> {
        governance = g
        val c = ctx
        if (c != null) {
            saveGovernance(c, g)
            boost?.setPrefs(g.boost)
            FeedScheduler.apply(c) // the Wi-Fi-only setting changes the work constraint
        }
        if (initialized && c != null) startGovernanceWatchers(c)
        evaluateGovernance(force = false)
        val enforceable = g.ssidWhitelist.isEmpty() || net?.currentSsid() != null
        return linkedMapOf("ok" to true, "ssidEnforceable" to enforceable)
    }

    /**
     * A validated network was gained, so peers and trackers are asked again. Rust refuses a
     * torrent that announced less than 60 s ago and one that is not running, so errors are ignored.
     */
    private fun reannounceLiveTorrents() {
        if (!initialized) return
        val list = call { NativeCore.nativeListTorrents() }
        if (!isOk(list)) return
        for (t in Json.list(list["torrents"])) {
            val state = t["state"] as? String
            if (state != "DOWNLOADING" && state != "SEEDING") continue
            val id = t["id"] as? String ?: continue
            call { NativeCore.nativeReannounce(id) }
        }
    }

    /** What the Boost setting shows and does: see [BoostController.status]. */
    fun boostStatus(): Map<String, Any?> {
        val b = boost
        if (b != null) return b.status()
        val p = governance.boost
        return linkedMapOf(
            "state" to if (p.enabled) "idle" else "off",
            "downloading" to false,
            "mobileBps" to 0.0,
            "usedBytes" to 0.0,
            "limitBytes" to p.limitBytes.toDouble(),
            "period" to p.period,
            "mobileConnections" to 0.0,
        )
    }

    /** Stop boost, from the notification or the app. */
    fun boostStop(): Map<String, Any?> {
        val b = boost ?: return Json.failure("ENGINE_UNAVAILABLE", "Boost is not running")
        b.stop()
        pollNow()
        return linkedMapOf("ok" to true)
    }

    fun resetBoostCount(): Map<String, Any?> {
        val b = boost ?: return Json.failure("ENGINE_UNAVAILABLE", "Boost is not running")
        return b.resetCount()
    }

    private fun startGovernanceWatchers(c: Context) {
        if (net == null) {
            net = NetworkGovernanceManager(
                c,
                onChanged = { scope.launch { evaluateGovernance(false) } },
                onGained = { scope.launch { reannounceLiveTorrents() } },
                onSwitched = { scope.launch { call { NativeCore.nativeNetworkChanged() } } },
            ).also { it.start() }
        }
        if (power == null) power = PowerGovernanceManager(c) { scope.launch { evaluateGovernance(false) } }.also { it.start() }
        if (boost == null) boost = BoostController(c, governance.boost) { pollNow() }.also { it.start() }
    }

    /** Set while Wi-Fi only blocks, so the pass that clears it can wake the batches that waited. */
    private var wifiWasBlocked = false

    /**
     * "metered" or "ssid" while Wi-Fi only blocks transfers on this network, else null. Unknown links never block, and
     * neither does no network at all: that is "offline", and saying "Waiting for Wi-Fi" for it would be wrong.
     */
    private fun wifiBlockCause(g: Governance, n: NetworkGovernanceManager?): String? {
        if (!g.wifiOnly || n == null || !n.monitoring || !n.connected) return null
        if (!n.unmeteredLink) return "metered"
        if (g.ssidWhitelist.isNotEmpty()) {
            val ssid = n.currentSsid()
            // Unreadable SSID means the whitelist cannot be enforced. Do not block.
            if (ssid != null && g.ssidWhitelist.none { it.trim() == ssid }) return "ssid"
        }
        return null
    }

    /** Wi-Fi only is on and there is no network at all. The transfer rules call that "offline", but a batch of links waits then too. */
    private fun wifiOnlyOffline(g: Governance, n: NetworkGovernanceManager?): Boolean =
        g.wifiOnly && n != null && n.monitoring && !n.connected

    /**
     * True while a batch of links must not use data: Wi-Fi only is on and this network is not allowed (the test the transfer
     * rules use), or there is no network. A batch hits the network itself, so it waits for both, unlike a transfer.
     */
    fun wifiOnlyBlocked(): Boolean = wifiBlockCause(governance, net) != null || wifiOnlyOffline(governance, net)

    @Synchronized
    private fun evaluateGovernance(force: Boolean) {
        if (!initialized) return
        val g = governance
        val n = net
        val p = power
        // Boost reads the same inputs as the rules below, so every change reaches it in the same pass.
        boost?.setInputs(
            wifiOrEthernet = n != null && n.monitoring && n.connected && n.wifiOrEthernet,
            vpn = n != null && n.connected && n.vpn,
            charging = p?.charging ?: true,
            wifiOnly = g.wifiOnly,
            vpnOnly = g.vpnOnly,
        )

        // Why wifi_only is on. "metered" is mobile data, "ssid" is a Wi-Fi not in the list.
        val wifiCause = wifiBlockCause(g, n)
        val wifiBlocked = wifiCause != null
        // A batch of links waiting for Wi-Fi carries on when it is back. Off this thread: the queue takes its own lock.
        if (wifiBlocked || wifiOnlyOffline(g, n)) {
            wifiWasBlocked = true
        } else if (wifiWasBlocked) {
            wifiWasBlocked = false
            ctx?.let { app -> ioScope.launch { com.maglev.engine.videosites.PlaylistQueue.networkBack(app) } }
        }
        // Only judged while the callback is registered and a network exists: no network at
        // all is "offline", which these rules do not turn into a pause.
        val linkKnown = n != null && n.monitoring && n.connected
        // A sign-in page, not merely an unvalidated network.
        val unvalidatedBlocked = linkKnown && n?.captivePortal == true
        // Unlike the rules above, an unknown network counts as blocked for the VPN rule.
        val vpnBlocked = vpnBlockedNow()
        val charging = p?.charging ?: true
        val level = p?.levelPct ?: 100
        val batteryBlocked = g.batteryCutoffPct > 0 && !charging && level < g.batteryCutoffPct
        val chargingBlocked = g.chargingOnly && !charging

        // Same link check as Wi-Fi only (`unmeteredLink`); only judged while the link is known.
        val seedMeteredBlocked = !g.seedOnMobileData && n != null && n.monitoring && n.connected && !n.unmeteredLink
        send("seed_metered", !seedMeteredBlocked, force)
        // The engine only splits bytes by network with this; it never pauses anything.
        // Unknown (no callback, no network) counts as unmetered.
        val metered = n != null && n.monitoring && n.connected && !n.unmeteredLink
        if (force || lastMetered != metered) {
            lastMetered = metered
            call { NativeCore.nativeSetNetworkMetered(metered) }
        }
        if (force || storageReserveBlocked) send("storage_full", !storageReserveBlocked, force)
        // The engine hold stays closed while offline (fail-closed: Rust drops offline for torrents, so opening it would let
        // Wi-Fi-held torrents run on mobile data the moment a link returns). Only the shown block list says "offline".
        send("wifi_only", !(wifiBlocked || wifiOnlyOffline(g, n)), force)
        send("battery", !batteryBlocked, force)
        send("charging_only", !chargingBlocked, force)
        send("network_unvalidated", !unvalidatedBlocked, force)
        send("vpn_required", !vpnBlocked, force)
        reconcileNetworkOff(networkOffWanted())
        // Link downloads only: no network, or none Android validated, means "offline".
        // Unknown (callback not registered) is never offline. onChanged re-runs this on every network change.
        val offline = n != null && n.monitoring && (!n.connected || !n.validated)
        send(TAG_OFFLINE, !offline, force)

        // The blocks that are ON, with detail. Compared by value; emitted only on a change.
        var blocksChanged = false
        blocksChanged = setBlock("storage_full", storageReserveBlocked, null) or blocksChanged
        blocksChanged = setBlock("offline", offline, null) or blocksChanged
        blocksChanged = setBlock("network_unvalidated", unvalidatedBlocked, null) or blocksChanged
        blocksChanged = setBlock("vpn_required", vpnBlocked, null) or blocksChanged
        blocksChanged = setBlock("wifi_only", wifiBlocked, mapOf("cause" to wifiCause)) or blocksChanged
        blocksChanged = setBlock("charging_only", chargingBlocked, null) or blocksChanged
        blocksChanged = setBlock(
            "battery", batteryBlocked,
            mapOf("thresholdPct" to g.batteryCutoffPct.toDouble(), "levelPct" to level.toDouble()),
        ) or blocksChanged
        blocksChanged = setBlock("seed_metered", seedMeteredBlocked, null) or blocksChanged

        val c = ctx
        if (c == null) {
            if (blocksChanged) emitBlocks()
            return
        }
        val st = ScheduleManager.state(c)
        val held = ScheduleManager.isHeld(c)
        // Schedule allows transfers again but the service is down: start it. The service clears the hold.
        if (held && !st.paused) ScheduleManager.requestResumeIfAllowed(c)
        send("schedule", !st.paused && !held, force)
        // The next boundary is when the current pause rule ends. Unknown (null) when only the hold is left.
        val resumesAt = if (st.paused) ScheduleManager.nextBoundaryEpoch(c) else null
        blocksChanged = setBlock("schedule", st.paused || held, mapOf("resumesAtMs" to resumesAt?.toDouble())) or blocksChanged
        if (blocksChanged) emitBlocks()
        applyLimits(st, force)
    }

    /** Fixed order, so the list never reshuffles when a block turns off and on. */
    private val blockOrder = listOf(
        "storage_full", "offline", "network_unvalidated", "vpn_required", "wifi_only",
        "charging_only", "battery", "schedule", "seed_metered",
    )
    private val activeBlocks = HashMap<String, Map<String, Any?>>()
    private val blocksLock = Any()

    /**
     * Turns [tag] on or off with [detail]. Returns true when the set or a detail field changed. A battery
     * `levelPct` change counts too, so the banner never shows a stale percentage; the battery level changes rarely.
     */
    private fun setBlock(tag: String, on: Boolean, detail: Map<String, Any?>?): Boolean = synchronized(blocksLock) {
        val old = activeBlocks[tag]
        if (!on) return@synchronized activeBlocks.remove(tag) != null
        val fields = LinkedHashMap<String, Any?>()
        fields["tag"] = tag
        detail?.forEach { (k, v) -> if (v != null) fields[k] = v }
        if (tag == "schedule") fields["resumesAtMs"] = detail?.get("resumesAtMs")
        fields["sinceMs"] = old?.get("sinceMs") ?: System.currentTimeMillis().toDouble()
        activeBlocks[tag] = fields
        if (old == null) return@synchronized true
        val keys = old.keys + fields.keys
        keys.any { old[it] != fields[it] }
    }

    /** Current blocks, in [blockOrder]. Each map is a copy, safe to hand to JS. */
    fun activeBlocksList(): List<Map<String, Any?>> = synchronized(blocksLock) {
        if (!initialized) return@synchronized emptyList()
        blockOrder.mapNotNull { activeBlocks[it]?.let { m -> LinkedHashMap(m) } }
    }

    private fun emitBlocks() {
        emit("onBlocksChanged", mapOf("blocks" to activeBlocksList()))
    }

    private fun clearBlocks() {
        val had = synchronized(blocksLock) { val h = activeBlocks.isNotEmpty(); activeBlocks.clear(); h }
        if (had) emit("onBlocksChanged", mapOf("blocks" to emptyList<Map<String, Any?>>()))
    }

    private fun pushLimits(down: Long, up: Long) {
        val pair = down to up
        if (lastPushedLimits == pair) return
        lastPushedLimits = pair
        call { NativeCore.nativeSetGlobalLimits(down, up) }
    }

    /**
     * Effective limit = min(global, schedule) per direction, 0 = none. Rust keeps its own persisted global limits
     * until a schedule limit has been applied in this process, so a headless restart never resets them.
     */
    private fun applyLimits(st: ScheduleState, force: Boolean) {
        val active = st.downBps != null || st.upBps != null
        if (active) {
            scheduleLimitApplied = true
            if (force) lastPushedLimits = null
            pushLimits(
                ScheduleEvaluator.effectiveLimit(globalDown, st.downBps),
                ScheduleEvaluator.effectiveLimit(globalUp, st.upBps),
            )
        } else if (scheduleLimitApplied) {
            scheduleLimitApplied = false
            pushLimits(globalDown, globalUp)
        }
    }

    private fun captureGlobalLimits(snakeConfig: Map<*, *>) {
        val d = (snakeConfig["download_limit_bps"] as? Number)?.toLong()
        val u = (snakeConfig["upload_limit_bps"] as? Number)?.toLong()
        if (d != null || u != null) storeGlobalLimits(d ?: globalDown, u ?: globalUp)
    }

    private fun storeGlobalLimits(down: Long, up: Long) {
        globalDown = down.coerceAtLeast(0L)
        globalUp = up.coerceAtLeast(0L)
        ctx?.getSharedPreferences(GOV_PREFS, Context.MODE_PRIVATE)?.edit()
            ?.putLong(KEY_LIMIT_DOWN, globalDown)?.putLong(KEY_LIMIT_UP, globalUp)?.apply()
    }

    /** JS setGlobalLimits: remember the user's values and apply min(global, schedule). */
    fun setGlobalLimits(down: Long, up: Long): Map<String, Any?> {
        storeGlobalLimits(down, up)
        val c = ctx
        val st = if (c != null) ScheduleManager.state(c) else null
        val d = ScheduleEvaluator.effectiveLimit(globalDown, st?.downBps)
        val u = ScheduleEvaluator.effectiveLimit(globalUp, st?.upBps)
        scheduleLimitApplied = st != null && (st.downBps != null || st.upBps != null)
        lastPushedLimits = d to u
        return call { NativeCore.nativeSetGlobalLimits(d, u) }
    }

    // region per-torrent limits, moving storage and streaming

    /** JS setTorrentLimits. Values below 0 are treated as 0 (no limit). Rust clamps above u32::MAX. */
    fun setTorrentLimits(id: String, limits: Map<String, Any?>): Map<String, Any?> {
        val down = ((limits["downBps"] as? Number)?.toLong() ?: 0L).coerceAtLeast(0L)
        val up = ((limits["upBps"] as? Number)?.toLong() ?: 0L).coerceAtLeast(0L)
        val res = call { NativeCore.nativeSetTorrentLimits(id, Json.toJson(linkedMapOf("down_bps" to down, "up_bps" to up))) }
        pollNow()
        return res
    }

    /** JS setTorrentStopWhenDone. Null follows the setting; Rust saves the choice with the torrent. */
    fun setTorrentStopWhenDone(id: String, value: Boolean?): Map<String, Any?> {
        val json = when (value) {
            null -> "null"
            true -> "true"
            false -> "false"
        }
        val res = call { NativeCore.nativeSetTorrentStopWhenDone(id, json) }
        pollNow()
        return res
    }

    private const val TREE_STAGING_ONLY =
        "Maglev can't keep active torrents in this folder. Pick a folder inside Download, or use the default."

    /**
     * Resolves [target] (`{kind:"default"}` or `{kind:"tree", uri}`) to a directory Maglev can write directly,
     * checks free space for a cross-volume move, then asks Rust to move. Never changes the default download folder.
     */
    fun moveStorage(id: String, target: Map<String, Any?>): Map<String, Any?> {
        val c = requireCtx() ?: return Json.failure("ENGINE_UNAVAILABLE", "Module is not attached")
        val dest: String = when (target["kind"]) {
            "default" -> StorageManager.resolveDefaultDownloadDir(c).first.absolutePath
            "tree" -> {
                val raw = target["uri"] as? String ?: return Json.failure("UNSUPPORTED", "Pick a folder to move to.")
                val uri = android.net.Uri.parse(raw)
                // Keeps access to the folder across restarts. Does not touch the stored default folder.
                SafStorageManager.takePersistablePermission(c, uri)
                val path = SafStorageManager.treeToPosixPath(uri)
                if (path == null || !StorageManager.probeWritable(File(path))) {
                    return Json.failure("UNSUPPORTED", TREE_STAGING_ONLY)
                }
                path
            }
            else -> return Json.failure("UNSUPPORTED", "Pick a folder to move to.")
        }
        val detail = call { NativeCore.nativeGetDetail(id) }
        if (!isOk(detail)) return detail
        @Suppress("UNCHECKED_CAST")
        val snap = detail["snapshot"] as? Map<String, Any?>
        val source = snap?.get("output_folder") as? String
        if (source != null && crossVolume(source, dest)) {
            val needed = Json.long(snap?.get("progress_bytes")) + NO_SPACE_MARGIN
            val free = statOf(File(dest))?.first
            if (free != null && free < needed) {
                return Json.failure("DISK_FULL", "Not enough free space in that folder to move this torrent.")
            }
        }
        val res = call { NativeCore.nativeMoveStorage(id, dest) }
        pollNow()
        return res
    }

    /** Different st_dev means a copy instead of a rename. Unknown counts as cross-volume, which is the safe side. */
    private fun crossVolume(a: String, b: String): Boolean = try {
        fun existing(p: String): File {
            var f: File? = File(p)
            while (f != null && !f.exists()) f = f.parentFile
            return f ?: File("/")
        }
        android.system.Os.stat(existing(a).absolutePath).st_dev != android.system.Os.stat(existing(b).absolutePath).st_dev
    } catch (e: Exception) {
        true
    }

    /** "Play with" chooser for a stream URL. */
    fun openStream(url: String, mime: String, title: String): Map<String, Any?> {
        val c = requireCtx() ?: return Json.failure("ENGINE_UNAVAILABLE", "Module is not attached")
        val view = Intent(Intent.ACTION_VIEW).setDataAndType(android.net.Uri.parse(url), mime)
            .putExtra(Intent.EXTRA_TITLE, title)
        val noPlayer = Json.failure("UNSUPPORTED", "No video player found. Install VLC or another player.")
        return try {
            // Needs the <queries> entry in the module manifest to see other apps on API 30+.
            if (c.packageManager.queryIntentActivities(view, 0).isEmpty()) return noPlayer
            c.startActivity(Intent.createChooser(view, "Play with").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            linkedMapOf("ok" to true)
        } catch (e: android.content.ActivityNotFoundException) {
            noPlayer
        } catch (e: Exception) {
            Json.failure("INTERNAL", e.message ?: "Could not open the player")
        }
    }

    // region trackers and .torrent export

    /** [urls] are announce URLs, one per entry. Rust validates them all and changes nothing unless every one is valid. */
    fun addTrackers(id: String, urls: List<String>): Map<String, Any?> =
        call { NativeCore.nativeAddTrackers(id, Json.toJson(urls)) }

    fun removeTracker(id: String, url: String): Map<String, Any?> =
        call { NativeCore.nativeRemoveTracker(id, url) }

    private val fileNameJunk = Regex("[\\\\/:*?\"<>|\\p{Cntrl}]")

    /** A file name for a torrent: no path characters, at most 120 characters, always ending in `.torrent`. */
    private fun torrentFileName(name: String): String {
        val cleaned = name.replace(fileNameJunk, "_").trim().trim('.').take(120).trim()
        return (if (cleaned.isEmpty()) "torrent" else cleaned) + ".torrent"
    }

    /** `Download/Maglev` instead of `/storage/emulated/0/Download/Maglev`. */
    private fun friendlyFolder(path: String): String = path.removePrefix("/storage/emulated/0/")

    /**
     * JS exportTorrent: writes `<name>.torrent` to the download folder (`Download/Maglev` by default, a direct
     * custom folder, or the SAF folder) and returns `{path, name, folder, bytes}`. `path` is a real file that exists
     * and can be shared; `folder` is the place to tell the user about. Overwrites an earlier export of the same name.
     * In SAF staging mode Rust writes into an app folder first, and the file is then copied into the tree.
     */
    fun exportTorrent(id: String): Map<String, Any?> {
        val c = requireCtx() ?: return Json.failure("ENGINE_UNAVAILABLE", "Module is not attached")
        val detail = call { NativeCore.nativeGetDetail(id) }
        if (!isOk(detail)) return detail
        @Suppress("UNCHECKED_CAST")
        val name = (detail["snapshot"] as? Map<String, Any?>)?.get("name") as? String ?: ""
        val fileName = torrentFileName(name)
        val target = StorageManager.activeTarget(c)
        val tree = if (target.mode == "staging") target.treeUri else null
        val dir = if (tree != null) {
            File(c.getExternalFilesDir(android.os.Environment.DIRECTORY_DOWNLOADS) ?: c.filesDir, "Exports")
                .also { it.mkdirs() }
        } else {
            File(target.path)
        }
        val dest = File(dir, fileName)
        val res = call { NativeCore.nativeExportTorrent(id, dest.absolutePath) }
        if (!isOk(res)) return res
        val folder: String
        if (tree != null) {
            val uri = Uri.parse(tree)
            startSafTempSweep(c)
            // replace = true: an old export of the same size is rewritten, right before the new one is renamed in.
            val err = SafStorageManager.copyFileIntoTree(c, uri, fileName, dest, replace = true)
            if (err != null) {
                Log.w(TAG, "export copy into the chosen folder failed: $err")
                return if (err == SafStorageManager.FOLDER_GONE) {
                    Json.failure("PERMISSION", "Maglev can't write to your download folder. Pick the folder again in Settings.")
                } else {
                    Json.failure("COPY_FAILED", err)
                }
            }
            folder = StorageManager.customName(c) ?: "your download folder"
        } else {
            folder = friendlyFolder(dir.absolutePath)
            try {
                if (!GalleryHide.hidden(c)) {
                    MediaScannerConnection.scanFile(c, arrayOf(dest.absolutePath), arrayOf("application/x-bittorrent"), null)
                }
            } catch (e: Exception) {
                Log.w(TAG, "media scan skipped: ${e.message}")
            }
        }
        return linkedMapOf(
            "ok" to true,
            "path" to dest.absolutePath,
            "name" to fileName,
            "folder" to folder,
            "bytes" to Json.long(res["bytes"]),
        )
    }

    /** JS shareExportedTorrent: the share sheet for a file [exportTorrent] returned. */
    fun shareExportedTorrent(path: String): Map<String, Any?> {
        val c = requireCtx() ?: return Json.failure("ENGINE_UNAVAILABLE", "Module is not attached")
        val file = File(path)
        if (!path.endsWith(".torrent", ignoreCase = true) || !file.isFile) {
            return Json.failure("NOT_FOUND", "The saved file isn't there any more. Save it again.")
        }
        val err = FileActions.shareLocalFile(c, file, "application/x-bittorrent")
        return if (err == null) linkedMapOf("ok" to true) else Json.failure("UNSUPPORTED", err)
    }

    /** JS exportDebugLog: the text file lives in cache/debug and is shared by [shareDebugLog]. */
    fun exportDebugLog(): Map<String, Any?> {
        val c = requireCtx() ?: return Json.failure("ENGINE_UNAVAILABLE", "Module is not attached")
        return try {
            // The engine may not be up; the file is still useful without the settings part.
            val cfg = try { NativeCore.nativeGetEffectiveConfig() } catch (_: Throwable) { "" }
            DebugLog.export(c, cfg)
        } catch (e: Exception) {
            Log.w(TAG, "debug log failed: ${e.javaClass.simpleName}")
            Json.failure("INTERNAL", "Couldn't make the debug log.")
        }
    }

    /** JS shareDebugLog: only a uri from [exportDebugLog] (our FileProvider, cache/debug) is accepted. */
    fun shareDebugLog(uri: String): Map<String, Any?> {
        val c = requireCtx() ?: return Json.failure("ENGINE_UNAVAILABLE", "Module is not attached")
        val parsed = Uri.parse(uri)
        val ours = parsed.scheme == "content" && parsed.authority == FileActions.authority(c) &&
            parsed.pathSegments.firstOrNull() == "debug_log"
        if (!ours) return Json.failure("NOT_FOUND", "The saved file isn't there any more.")
        val err = FileActions.shareUri(c, parsed, "maglev-log.txt")
        return if (err == null) linkedMapOf("ok" to true) else Json.failure("UNSUPPORTED", err)
    }

    // endregion

    // region Health

    /** [tag] is `files_missing`, `files_changed`, `storage_full`, `storage_unavailable`, `no_peers`, or "" to clear it. */
    fun setHealth(id: String, tag: String): Map<String, Any?> {
        val res = call { NativeCore.nativeSetHealth(id, tag) }
        pollNow()
        return res
    }

    /** One scan of every torrent's files now. The result carries `changed`, the number of torrents whose tag changed. */
    fun scanFileHealth(): Map<String, Any?> {
        scansInFlight.incrementAndGet()
        try {
            val res = call { NativeCore.nativeScanFileHealth() }
            // The same check points look at the files of finished link downloads (Kotlin, see checkDownloadFiles).
            val list = call { NativeCore.nativeListTorrents() }
            if (isOk(list)) checkDownloadFiles(Json.list(list["downloads"]))
            pollNow()
            return res
        } finally {
            scansInFlight.decrementAndGet()
        }
    }

    /** `{files: [{index, state: "ok"|"missing"|"changed"}]}` for the included files. */
    fun fileHealth(id: String): Map<String, Any?> = call { NativeCore.nativeFileHealth(id) }

    /**
     * Continue for a torrent held for another app's files. Needs a folder Maglev may read and write that holds the
     * torrent's folder: [treeUri] when the picker just gave one, or one allowed before. Without one the answer is
     * `needsFolder` with `pickAt`, where the picker should open; a picked folder that doesn't hold the torrent's
     * folder is the same answer with `wrongFolder`. The copy then runs in the background; the torrent's card
     * and page show it as a check, with Cancel.
     */
    fun takeOverFiles(id: String, treeUri: String?): Map<String, Any?> {
        val c = ctx ?: return Json.failure("NOT_READY", "Maglev isn't ready yet.")
        val detail = call { NativeCore.nativeGetDetail(id) }
        val folder = (detail["snapshot"] as? Map<*, *>)?.get("output_folder") as? String
            ?: return Json.failure("NOT_FOUND", "This torrent is gone.")
        val picked = treeUri?.let { android.net.Uri.parse(it) }
        val tree = when {
            picked != null && com.maglev.engine.storage.Takeover.covers(picked, folder) -> picked
            else -> com.maglev.engine.storage.Takeover.grantFor(c, folder)
        }
        if (tree == null) {
            return linkedMapOf(
                "ok" to true,
                "needsFolder" to true,
                // A picked folder that doesn't hold the torrent's folder: the screen says which one to pick.
                "wrongFolder" to (picked != null),
                "folder" to folder,
                "pickAt" to com.maglev.engine.storage.Takeover.pickAt(java.io.File(StorageManager.activeTarget(c).path), folder),
            )
        }
        startTakeOver(c, id, tree)
        return mapOf("ok" to true, "needsFolder" to false)
    }

    private fun startTakeOver(c: Context, id: String, tree: android.net.Uri?) {
        ioScope.launch {
            call { NativeCore.nativeTakeOver(id, com.maglev.engine.storage.Takeover.Io(c, tree)) }
            pollNow()
        }
        pollNow()
    }

    /**
     * Continue for another app's shorter file under a download's name ([folder] is the download's folder). Same folder
     * rule as [takeOverFiles]; the copy is one file, so it runs here and the answer says how it went.
     */
    fun takeOverDownload(id: String, folder: String, treeUri: String?): Map<String, Any?> {
        val c = ctx ?: return Json.failure("NOT_READY", "Maglev isn't ready yet.")
        val picked = treeUri?.let { android.net.Uri.parse(it) }
        val tree = when {
            picked != null && com.maglev.engine.storage.Takeover.covers(picked, folder) -> picked
            else -> com.maglev.engine.storage.Takeover.grantFor(c, folder)
        } ?: return linkedMapOf(
            "ok" to true,
            "needsFolder" to true,
            "wrongFolder" to (picked != null),
            "folder" to folder,
            "pickAt" to com.maglev.engine.storage.Takeover.pickAt(java.io.File(StorageManager.activeTarget(c).path), folder),
        )
        val res = call { NativeCore.nativeTakeOverDownload(id, com.maglev.engine.storage.Takeover.Io(c, tree)) }
        pollNow()
        return if (res["ok"] == true) mapOf("ok" to true, "needsFolder" to false) else res
    }

    /** Cancel on the checking card or page: the copy in flight is dropped and the torrent waits again. */
    fun cancelTakeOver(id: String) = call { NativeCore.nativeCancelTakeOver(id) }.also { pollNow() }

    /** A take-over Android cut short carries on once the engine runs, through the folder allowed for it. */
    private fun resumeTakeOvers(c: Context) {
        val waiting = (call { NativeCore.nativeTakeOversWaiting() }["value"] as? List<*>)?.filterIsInstance<String>() ?: return
        for (id in waiting) {
            val folder = (call { NativeCore.nativeGetDetail(id) }["snapshot"] as? Map<*, *>)?.get("output_folder") as? String
            // No folder grant any more: the run stops at once with "No access", and the copies are dropped.
            startTakeOver(c, id, folder?.let { com.maglev.engine.storage.Takeover.grantFor(c, it) })
        }
    }

    /** [action] is `stop`, `again`, `folder`, `recheck`, `skip_mismatch` or `replace_mismatch`; [dir] is only read by `folder`. */
    fun resolveFiles(id: String, action: String, indices: List<Int>, dir: String): Map<String, Any?> {
        // Replace for another app's files a take-over left: the engine can't delete them by path, so they go through
        // the folder the person allowed first.
        if (action == "replace_mismatch") {
            val c = ctx ?: return Json.failure("NOT_READY", "Maglev isn't ready yet.")
            val detail = call { NativeCore.nativeGetDetail(id) }
            val snap = detail["snapshot"] as? Map<*, *>
            val folder = snap?.get("output_folder") as? String
            val wanted = (snap?.get("mismatch_files") as? List<*>)?.mapNotNull { (it as? Number)?.toInt() }.orEmpty().toSet()
            val paths = (detail["files"] as? List<*>).orEmpty().mapNotNull { f ->
                val m = f as? Map<*, *> ?: return@mapNotNull null
                val index = (m["index"] as? Number)?.toInt() ?: return@mapNotNull null
                val rel = m["path"] as? String ?: return@mapNotNull null
                if (folder != null && index in wanted) java.io.File(folder, rel).path else null
            }
            if (!com.maglev.engine.storage.Takeover.deleteForeign(c, paths)) {
                return Json.failure("PERMISSION", "No access to this folder")
            }
        }
        // "Pick folder" hands over a SAF tree URI; Rust needs the POSIX path behind it, as Move does.
        var target = dir
        if (dir.startsWith("content://")) {
            val c = ctx ?: return Json.failure("NOT_READY", "Maglev isn't ready yet.")
            val uri = android.net.Uri.parse(dir)
            SafStorageManager.takePersistablePermission(c, uri)
            target = SafStorageManager.treeToPosixPath(uri)
                ?: return Json.failure("FILES_MISSING", "Maglev can't read that folder directly. Pick a folder on this phone.")
        }
        resolvesInFlight.incrementAndGet()
        val res = try {
            call { NativeCore.nativeResolveFiles(id, action, Json.toJson(indices), target) }
        } finally {
            resolvesInFlight.decrementAndGet()
        }
        pollNow()
        return res
    }

    // endregion

    /** JS setSchedule: persist, re-arm the alarm and apply the new state now. */
    fun setSchedule(cfg: Map<String, Any?>): Map<String, Any?> {
        val c = requireCtx() ?: return Json.failure("ENGINE_UNAVAILABLE", "Module is not attached")
        ScheduleManager.setConfig(c, cfg)
        ScheduleManager.resetResumeThrottle()
        scheduleIdleSince = 0L
        if (initialized) {
            evaluateGovernance(force = false)
            pollNow()
        }
        return ScheduleManager.status(c)
    }

    /** Alarm or clock change reached the process. */
    fun onScheduleChanged() {
        if (!initialized) return
        scope.launch {
            evaluateGovernance(false)
            pollNow()
        }
    }

    /** Service action ACTION_SCHEDULE_RESUME: the schedule allows transfers again. */
    fun scheduleResume() {
        val c = ctx ?: return
        // The work starts now, so "Scheduled downloads are ready" has nothing left to ask.
        Notifications.cancel(c, Notifications.ID_SCHEDULE_READY)
        ScheduleManager.resetResumeThrottle()
        scheduleIdleSince = 0L
        if (!ScheduleManager.state(c).paused) ScheduleManager.setHeld(c, false)
        headlessStart(countKill = false)
    }

    fun setFeedAutomation(cfg: Map<String, Any?>): Map<String, Any?> {
        val c = requireCtx() ?: return Json.failure("ENGINE_UNAVAILABLE", "Module is not attached")
        FeedStore.setConfig(c, cfg)
        FeedScheduler.apply(c)
        return FeedStore.status(c)
    }

    fun feedStatus(): Map<String, Any?> {
        val c = requireCtx() ?: return Json.failure("ENGINE_UNAVAILABLE", "Module is not attached")
        return FeedStore.status(c)
    }

    fun runFeedCheckNow(): Map<String, Any?> {
        val c = requireCtx() ?: return Json.failure("ENGINE_UNAVAILABLE", "Module is not attached")
        return if (FeedScheduler.runNow(c)) linkedMapOf("ok" to true) else Json.failure("INTERNAL", "Could not start the feed check")
    }

    /**
     * Admission check for a feed match. Reads the size from the torrent's metadata; a source
     * whose size cannot be read in time (a magnet with no peers yet) is let through, as it was before.
     */
    private fun feedFits(source: String): Boolean {
        val meta = resolveMetadata(source, FEED_RESOLVE_MS)
        if (!isOk(meta)) return true
        val selection = Json.long(meta["total_bytes"])
        val space = freeSpace()
        if (!isOk(space)) return true
        val staged = space["mode"] == "staging"
        val ownFree = Json.long(space["freeBytes"])
        val free = if (staged) (space["targetFreeBytes"] as? Number)?.toLong()?.coerceAtMost(ownFree) ?: ownFree else ownFree
        val list = call { NativeCore.nativeListTorrents() }
        // Torrents and link downloads both still need space.
        val pending = if (isOk(list)) Admission.pendingNeedFromList(list) else 0L
        // Less the storage rule's reserve, as the share card and the app do, so a feed match isn't paused at once.
        val usable = com.maglev.engine.service.StorageGuard.shareCardFree(free, Json.long(space["totalBytes"]))
        val out = Admission.admit(usable, pending, if (staged) 2 else 1, selection)
        if (out.result == Admission.Result.DoesntFit) Log.i(TAG, "feed match does not fit: need ${out.need}, budget ${out.budget}")
        return out.result != Admission.Result.DoesntFit
    }

    /**
     * Service action ACTION_DRAIN_FEED_ADDS: starts the engine if needed, then adds every queued match through
     * the normal add path. A duplicate counts as done. Network and disk failures stay queued for the next drain.
     */
    fun drainFeedAdds() {
        scope.launch {
            val c = ctx ?: return@launch
            if (!initialized) {
                val res = startEngine("")
                if (!isOk(res)) {
                    Log.w(TAG, "feed drain: engine did not start: ${res["code"]}")
                    stopService()
                    return@launch
                }
            }
            ioScope.launch {
                val pending = FeedStore.pending(c)
                val done = ArrayList<com.maglev.engine.feeds.PendingAdd>()
                var added = 0
                val feedUrls = FeedStore.config(c).feeds.associate { it.id to it.url }
                val config = savedConfig()
                val direct = config != null && (config["proxy_url"] as? String).isNullOrBlank()
                for (p in pending) {
                    val feedUrl = feedUrls[p.feedId]
                    // An outside feed may not name a host that turns out to be on the user's own network. Literal addresses
                    // were already left out by FeedWorker; a name is looked up only with no proxy to reach past.
                    // A match whose feed was removed since has nothing to compare with and is added as before.
                    if (feedUrl != null && direct && !OwnNetwork.isOwnLink(p.source, false) && OwnNetwork.isOwnLink(p.source, true) &&
                        !OwnNetwork.isOwnLink(feedUrl, true)
                    ) {
                        Log.w(TAG, "feed match skipped: an outside feed pointed at the own network")
                        done.add(p)
                        continue
                    }
                    val fits = feedFits(p.source)
                    val res = addTorrent(p.source, mapOf("paused" to (p.startPaused || !fits)))
                    // A match that does not fit is kept, paused, and marked as out of space.
                    if (!fits && isOk(res)) (res["id"] as? String)?.let { setHealth(it, "storage_full") }
                    val code = res["code"]
                    when {
                        isOk(res) -> { added++; done.add(p) }
                        code == "DUPLICATE" || code == "INVALID_SOURCE" || code == "UNSUPPORTED" -> done.add(p)
                        else -> Log.w(TAG, "feed add kept for retry: $code")
                    }
                }
                FeedStore.remove(c, done)
                // Their "Tap to download" notices go only once nothing is left to add: a match kept for retry, or an
                // engine that didn't start, still needs that prompt.
                if (FeedStore.pending(c).isEmpty()) Notifications.cancelFeedMatches(c)
                FeedStore.addedDone(c, added)
                pollNow()
            }
        }
    }

    // endregion

    private fun send(reason: String, allowed: Boolean, force: Boolean) {
        if (!force && lastAllowed[reason] == allowed) return
        lastAllowed[reason] = allowed
        call { NativeCore.nativeSetTransfersAllowed(allowed, reason) }
        pollNow()
    }

    private fun checkAutoExit(torrents: List<Map<String, Any?>>) {
        if (!governance.autoExitOnComplete || autoExitFired || !sawDownloading || torrents.isEmpty()) return
        val allDone = torrents.all { isFinished(it) }
        if (allDone) {
            autoExitFired = true
            shutdownAndExit()
        }
    }

    // endregion

    // region URL downloads

    /** Per download: its last seen state, to find the edge to `finished`. Guarded by itself. */
    private val prevDownloadState = HashMap<String, String>()

    fun probeUrl(url: String, options: Map<String, Any?>, timeoutMs: Long): Map<String, Any?> =
        call { NativeCore.nativeProbeUrl(url, Json.toJson(Json.snakeify(options)), timeoutMs) }

    /** Reads an HLS or DASH link: qualities, audio tracks and size estimates. */
    fun probeStream(url: String, options: Map<String, Any?>, timeoutMs: Long): Map<String, Any?> =
        call { NativeCore.nativeProbeStream(url, Json.toJson(Json.snakeify(options)), timeoutMs) }

    /** Downloads whose join was started and whose state hasn't left `verifying` yet (see [MuxTracker]). */
    private val muxTracker = MuxTracker()

    /** Leftover join files are cleared once per process (see [runPendingMuxes]). Read and set under the poll lock. */
    private var joinWorkSwept = false

    /** The lyrics copies an earlier run left are cleared once per process (see [sweepLyricsTemp]). Under the poll lock. */
    private var lyricsTempSwept = false

    /**
     * Deletes the `.<id>.lyrics.tmp` copies an app that died mid-way left beside songs: in every listed download's folder,
     * and in the default save folder and the type folders inside it, where a removed download's song may have been. Runs
     * on the first poll whose downloads list is not empty, before any lyrics of this process are placed (nothing is
     * placed without a finished download in the list), so no copy being written is touched.
     */
    private fun sweepLyricsTemp(c: Context, downloads: List<Map<String, Any?>>) {
        lyricsTempSwept = true
        try {
            val folders = downloads.mapNotNull { (it["folder"] as? String)?.let { f -> java.io.File(f) } }.toMutableList()
            val home = StorageManager.resolveDefaultDownloadDir(c).first
            folders += home
            home.listFiles()?.filter { it.isDirectory }?.let { folders += it }
            val n = com.maglev.engine.videosites.LyricsStaging.sweepTemp(folders)
            if (n > 0) Log.i(TAG, "lyrics: removed $n leftover file(s) from an earlier run")
        } catch (t: Throwable) {
            Log.w(TAG, "lyrics: couldn't clear leftovers (${t.javaClass.simpleName})")
        }
    }

    /** Lets one MP3 conversion run at a time (see [runPendingMuxes]). */
    private val mp3Slot = java.util.concurrent.Semaphore(1)

    /** The picture each MP3 download carries, from the last poll, so removing a download can delete it. */
    private val coverByDownload = ConcurrentHashMap<String, String>()

    /**
     * A stream download with separate video and audio parts waits in `verifying` with `mux_needed`.
     * Joins them once per wait on an IO thread (no re-encode), then tells Rust. Runs before the copy into a chosen
     * folder, which only looks at `finished`. A failure goes to Rust as `MUX_FAILED`; Retry makes the state
     * `verifying` again and this joins again. After a process restart the wait is still there and starts again
     * (an output finished before the restart is reported as joined). The logic lives in [MuxRunner] (JVM-tested).
     */
    private fun runPendingMuxes(downloads: List<Map<String, Any?>>) {
        val c = ctx
        // Before the first join of this process, so no running join can lose its file. Runs under the poll lock,
        // and joins are only started below.
        if (c != null && !joinWorkSwept) {
            joinWorkSwept = true
            try {
                val folders = downloads.mapNotNull { (it["folder"] as? String)?.let { f -> java.io.File(f) } }
                val n = StreamMuxer.sweepWork(c) + StreamMuxer.sweepTemp(folders)
                if (n > 0) Log.i(TAG, "join: removed $n leftover file(s) from an earlier run")
            } catch (t: Throwable) {
                Log.w(TAG, "join: couldn't clear leftovers (${t.javaClass.simpleName})")
            }
            try {
                // Pictures of downloads that are gone (removed while the app was closed, or never added).
                val keep = downloads.mapNotNull { AudioConvert.from(it["audio_convert"])?.coverPath?.takeIf { p -> p.isNotEmpty() } }.toSet()
                Mp3Converter.sweepCovers(c, keep, 10 * 60 * 1000L)
            } catch (t: Throwable) {
                Log.w(TAG, "mp3: couldn't clear old pictures (${t.javaClass.simpleName})")
            }
        }
        val withCover = HashSet<String>()
        for (d in downloads) {
            val id = d["id"] as? String ?: continue
            val cover = AudioConvert.from(d["audio_convert"])?.coverPath?.takeIf { it.isNotEmpty() } ?: continue
            coverByDownload[id] = cover
            withCover.add(id)
        }
        coverByDownload.keys.retainAll(withCover)
        for (job in muxTracker.claim(downloads)) {
            // The poll sees `verifying` at most one busy poll period after Rust enters it.
            Log.i(TAG, "join ${job.id}: claimed")
            val claimedAt = SystemClock.elapsedRealtime()
            ioScope.launch {
                val outcome = MuxRunner.run(
                    job,
                    mux = { v, a, o ->
                        if (c == null) {
                            StreamMuxer.mux(v, a, o)
                        } else {
                            val r = StreamMuxer.mux(c, job.id, v, a, o, com.maglev.engine.videosites.VideoEmbed.finisher(c, job.id))
                            Log.i(TAG, "join ${job.id}: ${r.bytes / 1024} KiB via ${r.route} (${r.reason}), mux ${r.muxMs} ms, copy ${r.copyMs} ms")
                        }
                    },
                    finish = { id, ok, message ->
                        if (job.remux && !ok) Log.w(TAG, "rewrap $id: ${message.ifBlank { "MP4 rewrap failed" }}")
                        val told = isOk(call { NativeCore.nativeFinishMux(id, ok, message) })
                        Log.i(TAG, "join $id: engine told ok=$ok accepted=$told, ${SystemClock.elapsedRealtime() - claimedAt} ms after the claim")
                        told
                    },
                    remux = { src, o ->
                        if (c == null) {
                            StreamMuxer.remux(src, o)
                        } else {
                            val r = StreamMuxer.remux(c, job.id, src, o, com.maglev.engine.videosites.VideoEmbed.finisher(c, job.id))
                            Log.i(TAG, "rewrap ${job.id}: ${r.bytes / 1024} KiB via ${r.route} (${r.reason}), mux ${r.muxMs} ms, copy ${r.copyMs} ms")
                        }
                    },
                    extract = { src, o ->
                        if (c == null) {
                            StreamMuxer.extractAudio(src, o)
                        } else {
                            val r = StreamMuxer.extractAudio(c, job.id, src, o)
                            Log.i(TAG, "extractAudio ${job.id}: ${r.bytes / 1024} KiB via ${r.route} (${r.reason}), mux ${r.muxMs} ms, copy ${r.copyMs} ms")
                        }
                    },
                    stillWanted = { muxTracker.isWaiting(job.id) },
                    convert = convert@{ src, o, spec ->
                        if (spec.format == "m4a") return@convert saveM4a(c, job.id, src, o, spec)
                        val opus = spec.format == "opus"
                        if (c == null) throw StreamMuxer.MuxException(if (opus) OpusRoute.FAILED else Mp3Route.FAILED)
                        val stillWanted = { muxTracker.isWaiting(job.id) }
                        // Lyrics go in as plain text; a lookup still running is waited for, 10 s at most. Before the
                        // slot, so a slow lookup never holds up another download's conversion.
                        val lyrics = com.maglev.engine.videosites.LyricsStaging.forEmbed(c, job.id)
                        // One conversion at a time: each runs a decoder and the encoder flat out, and a phone has few
                        // hardware decoders. The others wait here, and drop out when their download is removed.
                        while (!mp3Slot.tryAcquire(500, java.util.concurrent.TimeUnit.MILLISECONDS)) {
                            if (!stillWanted()) throw Mp3Converter.Cancelled()
                        }
                        try {
                            // Only a picture Maglev made for this download is read; anything else is ignored.
                            val cover = Mp3Converter.prepareCover(
                                spec.coverPath.takeIf { it.isNotEmpty() }?.let { File(it) }?.takeIf { Mp3Converter.isOwnCover(c, it) },
                            )
                            if (opus) {
                                val r = OpusRoute.convert(
                                    c, job.id, src, o,
                                    OpusRoute.Spec(spec.title, spec.artist, cover, lyrics, spec.album, spec.track, spec.trackTotal),
                                    isCancelled = { !stillWanted() },
                                    onProgress = { p -> NativeCore.nativeMuxProgress(job.id, p) },
                                )
                                Log.i(TAG, "opus ${job.id}: ${r.bytes / 1024} KiB via ${r.route}")
                                com.maglev.engine.videosites.LyricsStaging.saved(c, job.id, o)
                            } else {
                                val r = Mp3Route.convert(
                                    c, job.id, src, o,
                                    Mp3Converter.Spec(spec.kbps, spec.title, spec.artist, cover, lyrics, spec.album, spec.track, spec.trackTotal),
                                    isCancelled = { !stillWanted() },
                                    onProgress = { p -> NativeCore.nativeMuxProgress(job.id, p) },
                                )
                                Log.i(TAG, "mp3 ${job.id}: ${r.bytes / 1024} KiB via ${r.route}")
                                com.maglev.engine.videosites.LyricsStaging.saved(c, job.id, o)
                            }
                        } finally {
                            mp3Slot.release()
                        }
                        false
                    },
                )
                // A finished conversion no longer needs its picture; a failed one keeps it for Retry.
                if (outcome == MuxOutcome.JOINED && c != null) Mp3Converter.deleteCover(c, job.convert?.coverPath)
                // The download was removed, or Rust couldn't be told: let the next poll try again if it still waits.
                if (outcome == MuxOutcome.NOT_REPORTED) muxTracker.release(job.id)
                pollNow()
            }
        }
    }

    /**
     * Saves an M4A download's sound with its tags (title, artist, album, track number, cover) through [M4aRoute]. No
     * decoder runs, so it doesn't wait for the conversion slot. Without tags it saves the sound as before tags existed.
     * True when the downloaded part itself was moved into place (see [M4aRoute.Report.moved]).
     */
    private fun saveM4a(c: Context?, id: String, src: File, o: File, spec: AudioConvert): Boolean {
        // No context, no temp-file route: fail as MP3 and Opus do, rather than write the real name in place.
        if (c == null) throw StreamMuxer.MuxException(StreamMuxer.failedMessage(true))
        // Only a picture Maglev made for this download is read; anything else is ignored.
        val cover = Mp3Converter.prepareCover(
            spec.coverPath.takeIf { it.isNotEmpty() }?.let { File(it) }?.takeIf { Mp3Converter.isOwnCover(c, it) },
        )
        val r = M4aRoute.convert(
            c, id, src, o,
            M4aRoute.Spec(spec.title, spec.artist, spec.album, spec.track, cover, com.maglev.engine.videosites.LyricsStaging.forEmbed(c, id), spec.trackTotal),
            spec.asIs,
            isCancelled = { !muxTracker.isWaiting(id) },
            onProgress = { p -> NativeCore.nativeMuxProgress(id, p) },
        )
        Log.i(TAG, "m4a $id: ${r.bytes / 1024} KiB via ${r.route}, tagged ${r.tagged}")
        com.maglev.engine.videosites.LyricsStaging.saved(c, id, o)
        return r.moved
    }

    fun addDownload(url: String, options: Map<String, Any?>): Map<String, Any?> {
        val c = requireCtx()
        val opts = LinkedHashMap(Json.snakeify(options) as Map<String, Any?>)
        val rawFolder = opts["folder"] as? String
        val explicitFolder = rawFolder != null && rawFolder.trim().isNotEmpty()
        if (opts["folder"] == null && c != null) {
            opts["folder"] = StorageManager.activeTarget(c).path
        } else if (rawFolder != null && rawFolder.trim().isEmpty() && c != null) {
            opts["folder"] = StorageManager.activeTarget(c).path
        }
        if (!opts.containsKey("sort")) {
            opts["sort"] = if (explicitFolder) false else currentSortEnabled()
        }
        // A playlist's number ("01 - ") goes in front of the name the caller built, whatever route built it (a video, a
        // stream, a joined pair or a sound), so every route numbers the same way.
        (opts.remove("name_prefix") as? String)?.takeIf { it.isNotEmpty() }?.let { prefix ->
            (opts["name"] as? String)?.let { opts["name"] = prefix + it }
        }
        // A link download that names no count (the Quick card, playlists, the browser batch, feeds) uses the Parts
        // setting. Only link downloads read `segments` (torrents ignore it), so the default belongs here.
        // A stream or a joined pair is fetched in chunks by the stream code, which takes no count of connections.
        if (c != null && !opts.containsKey("segments") && !opts.containsKey("stream") && !opts.containsKey("parts")) {
            opts["segments"] = com.maglev.engine.share.QuickSharePrefs.downloadParts(c)
        }
        // A stream or a joined pair has no connections to split. It is fetched in chunks, and the Video stream chunks
        // setting says how many at once.
        if (c != null && !opts.containsKey("stream_chunks") && (opts.containsKey("stream") || opts.containsKey("parts"))) {
            opts["stream_chunks"] = com.maglev.engine.share.QuickSharePrefs.streamChunks(c)
        }
        // A sound file's cover is copied to a file of this download's own: the caller may hand over the shared
        // thumbnail, which the list still shows after the download is gone and which another download may use too.
        // What a video carries inside its file is kept by Kotlin, not the engine: it is only read when the video is joined.
        val videoTags = opts.remove("video_tags") as? Map<*, *>
        var ownCover: String? = null
        if (c != null && (opts["audio_format"] == "mp3" || opts["audio_format"] == "opus" || opts["audio_format"] == "m4a")) {
            ownCover = Mp3Converter.adoptCover(c, opts["audio_cover_path"] as? String)
            if (ownCover != null) opts["audio_cover_path"] = ownCover else opts.remove("audio_cover_path")
        }
        // The lyrics hints (`lyrics_captions`, `lyrics_track`, `lyrics_artist`, `lyrics_private`) are Kotlin's alone; Rust has no use for them.
        val lyricsOpts = HashMap(opts)
        opts.keys.removeAll { it.startsWith("lyrics_") }
        // A link from a video-site read (`fromRead`) gets the cookies yt-dlp's read set for it (TikTok refuses its links
        // without them). Any other add, even of the same link, gets none.
        com.maglev.engine.videosites.ReadCookies.addTo(opts, url)
        val res = call { NativeCore.nativeAddDownload(url, Json.toJson(opts)) }
        if (ownCover != null && !isOk(res) && c != null) Mp3Converter.deleteCover(c, ownCover)
        // A song's words are looked up while it downloads; the conversion waits a short while for them (see LyricsStaging).
        // Best effort: nothing about lyrics may turn an add that worked into a failed one.
        if (c != null && isOk(res)) (res["id"] as? String)?.let {
            try {
                com.maglev.engine.videosites.LyricsStaging.start(c, it, lyricsOpts)
            } catch (t: Throwable) {
                Log.w(TAG, "lyrics lookup not started: ${t.javaClass.simpleName}")
            }
        }
        if (videoTags != null && c != null && isOk(res)) (res["id"] as? String)?.let { com.maglev.engine.videosites.VideoEmbed.stage(c, it, videoTags) }
        pollNow()
        return res
    }

    fun pauseDownload(id: String) = call { NativeCore.nativePauseDownload(id) }.also { pollNow() }
    fun stopLiveRecording(id: String) = call { NativeCore.nativeStopLiveRecording(id) }.also { pollNow() }
    fun resumeDownload(id: String) = call { NativeCore.nativeResumeDownload(id) }.also {
        // A failed resume leaves it paused, so Pause all's list must still name it.
        if (isOk(it)) forgetPausedByAll(DownloadNoticeModel.keyOfDownload(id))
        pollNow()
    }

    /**
     * A finished torrent whose staged copy was freed when it stopped sharing has its files only in the user's folder,
     * so it can't share again (turning Stop when done off doesn't change that). Resume says why, and leaves the torrent
     * as it is: done, with its files where the user put them.
     */
    private fun freedAtStopRefusal(id: String): Map<String, Any?>? {
        val c = ctx ?: return null
        if (!StorageManager.freedAtStop(c, id)) return null
        if (id !in freeingAtStop && !stillFreedAtStop(c, id)) {
            // A recheck, a move, a new folder or a file ticked since: the mark no longer says anything.
            StorageManager.clearFreedAtStop(c, id)
            return null
        }
        return linkedMapOf(
            "ok" to false,
            "code" to "FILES_MISSING",
            "message" to "Its files were moved to your folder when it finished, so it can't share any more.",
        )
    }

    /**
     * The mark still holds while the torrent is the finished stop in the staging folder and a file it downloaded is
     * gone from there. Anything else (it left the stop, it was moved, the files came back) means the torrent moved on,
     * and the engine's own file checks answer it.
     */
    private fun stillFreedAtStop(c: Context, id: String): Boolean {
        val detail = call { NativeCore.nativeGetDetail(id) }
        if (!isOk(detail)) return false
        val snap = detail["snapshot"] as? Map<*, *> ?: return false
        if (snap["paused_by"] != "seed_limit") return false
        val folder = snap["output_folder"] as? String ?: return false
        if (!StorageManager.isStagingPath(c, folder)) return false
        return Json.list(detail["files"]).any { f ->
            val rel = f["path"] as? String
            f["included"] == true && rel != null && !File(folder, rel).isFile
        }
    }

    /** Resume one torrent by hand. */
    fun resumeTorrent(id: String): Map<String, Any?> {
        freedAtStopRefusal(id)?.let { return it }
        return call { NativeCore.nativeResume(id) }.also {
            if (isOk(it)) forgetPausedByAll(DownloadNoticeModel.keyOfTorrent(id))
            pollNow()
        }
    }

    /** Resume one torrent and exempt it from the rule pauses. */
    fun resumeAnyway(id: String): Map<String, Any?> {
        freedAtStopRefusal(id)?.let { return it }
        return resumeExempt(DownloadNoticeModel.keyOfTorrent(id)) { NativeCore.nativeResumeAnyway(id) }
    }

    /** The same for a link download. */
    fun resumeDownloadAnyway(id: String): Map<String, Any?> {
        return resumeExempt(DownloadNoticeModel.keyOfDownload(id)) { NativeCore.nativeResumeDownloadAnyway(id) }
    }

    /**
     * The exempt item is real work. `setWanted(true)` clears an earlier user stop, and the next poll counts the
     * running item, which starts the service (`ensureServiceStarted`) even while the schedule had it down.
     */
    private fun resumeExempt(key: String, block: () -> String): Map<String, Any?> {
        val res = call(block)
        if (isOk(res)) {
            forgetPausedByAll(key)
            ctx?.let { setWanted(it, true) }
        }
        pollNow()
        return res
    }
    fun retryDownload(id: String): Map<String, Any?> {
        ctx?.let { AutoRetry.reset(it, id) } // a retry by hand starts the automatic count again
        val list = call { NativeCore.nativeListTorrents() }
        val d = Json.list(list["downloads"]).firstOrNull { it["id"] == id }
        if (d != null && d["state"] == "finished") return downloadAgain(id, d)
        return call { NativeCore.nativeRetryDownload(id) }.also { pollNow() }
    }

    /**
     * Download again for a finished download whose file was deleted outside Maglev. It looks at the file once more
     * first, so a file restored since the last check is never downloaded a second time under a free name. The copy
     * markers go, so the new file is copied into the custom folder again; Rust then starts from 0 under the same name.
     */
    private fun downloadAgain(id: String, d: Map<String, Any?>): Map<String, Any?> {
        val c = requireCtx() ?: return Json.failure("ENGINE_UNAVAILABLE", "Module is not attached")
        when (lookAtDownload(c, id, d)) {
            DownloadFileCheck.Seen.PRESENT -> {
                if (missingDownloads.remove(id)) forceEmit = true
                pollNow()
                return Json.failure("INVALID_STATE", "The file is still there")
            }
            DownloadFileCheck.Seen.UNKNOWN ->
                return Json.failure("STORAGE_UNAVAILABLE", "Maglev can't reach that folder right now")
            DownloadFileCheck.Seen.ABSENT -> {}
        }
        val key = DL_PREFIX + id
        StorageManager.clearCopied(c, key)
        mediaScanned.remove(key)
        copyFailedAt.remove(key)
        val res = call { NativeCore.nativeRetryDownload(id) }
        if (isOk(res)) missingDownloads.remove(id)
        pollNow()
        return res
    }

    /** True while a Wi-Fi only, VPN, battery, schedule or offline rule has transfers stopped. */
    private fun governanceBlocked(): Boolean = lastAllowed.values.any { it == false }

    /**
     * Automatic retry of one link download (AutoRetry worker). Starts the engine in this process when needed.
     * Returns true when a retry was started, false when there was nothing to retry, and null when a rule blocks
     * transfers right now (the worker tries again later).
     */
    suspend fun autoRetryDownload(id: String): Boolean? = kotlinx.coroutines.withContext(control) {
        val c = ctx ?: return@withContext false
        if (!AutoRetry.enabled(c)) return@withContext false
        if (RestartPolicy.decide(RestartPrefs.input(c).copy(activeTorrents = RestartPolicy.UNKNOWN_COUNT)) == RestartDecision.StayStopped) {
            return@withContext false
        }
        if (!initialized && !isOk(startEngine(""))) return@withContext null
        val list = call { NativeCore.nativeListTorrents() }
        if (!isOk(list)) return@withContext null
        val d = Json.list(list["downloads"]).firstOrNull { it["id"] == id }
        if (d == null) {
            AutoRetry.forget(c, id)
            return@withContext false
        }
        if (!AutoRetry.retryable(d)) return@withContext false
        if (governanceBlocked()) return@withContext null
        AutoRetry.countRound(c, id)
        val res = call { NativeCore.nativeRetryDownload(id) }
        pollNow()
        isOk(res)
    }
    fun removeDownload(id: String, deleteFiles: Boolean): Map<String, Any?> = removeDownload(id, deleteFiles, onlyUnfinished = false)

    /**
     * [onlyUnfinished]: Cancel from a download's own notification, which may still show a moment after the download
     * finished. The engine then refuses, under the same lock the finish takes, and the finished file stays.
     */
    private fun removeDownload(id: String, deleteFiles: Boolean, onlyUnfinished: Boolean): Map<String, Any?> {
        // The document this download's copy created, read before the marker goes. Delete file removes only it.
        val copyUri = if (deleteFiles && !onlyUnfinished) ctx?.let { StorageManager.copiedUri(it, DL_PREFIX + id) } else null
        val res = if (onlyUnfinished) call { NativeCore.nativeCancelDownload(id) } else call { NativeCore.nativeRemoveDownload(id, deleteFiles) }
        if (isOk(res)) {
            // Its MP3 cover picture goes too, not only after a finished conversion.
            ctx?.let { c -> Mp3Converter.deleteCover(c, coverByDownload.remove(id)) }
            val key = DL_PREFIX + id
            ctx?.let { StorageManager.clearCopied(it, key) }
            // Delete file also removes the copy in the chosen folder.
            if (copyUri != null) {
                try { ctx?.let { SafStorageManager.deleteDocument(it, android.net.Uri.parse(copyUri)) } }
                catch (t: Throwable) { Log.w(TAG, "could not delete the copy", t) }
            }
            if (copying.contains(key)) {
                cancelledCopies.add(key)
                if (deleteFiles) deleteCopyTargets.add(key)
            }
            copyFailedAt.remove(key)
            copyPendingSince.remove(key)
            mediaScanned.remove(key)
            missingDownloads.remove(id)
            // Its site subtitles, fetched or still being fetched, go with it.
            ctx?.let { com.maglev.engine.videosites.SubtitleStaging.discard(it, id) }
            // So does what was kept to put inside the video.
            ctx?.let { com.maglev.engine.videosites.VideoEmbed.discard(it, id) }
            // The ones already saved next to the video go too when its files are deleted.
            ctx?.let { com.maglev.engine.videosites.SubtitleStaging.removePlaced(it, id, deleteFiles) }
            // Its lyrics, found or still being looked up, and the .lrc written next to it when its files go.
            ctx?.let { com.maglev.engine.videosites.LyricsStaging.discard(it, id) }
            ctx?.let { com.maglev.engine.videosites.LyricsStaging.removePlaced(it, id, deleteFiles) }
            forgetPausedByAll(DownloadNoticeModel.keyOfDownload(id))
            dropFinishedNotice(DownloadNoticeModel.keyOfDownload(id), id)
        }
        pollNow()
        return res
    }

    fun refreshDownloadUrl(id: String, url: String, options: Map<String, Any?>): Map<String, Any?> {
        @Suppress("UNCHECKED_CAST")
        val opts = LinkedHashMap(Json.snakeify(options) as Map<String, Any?>)
        // A fresh link from reading the page again needs that read's cookies, like the first add (`ReadCookies`). The app
        // marks such a link `fromRead` here too; Rust ignores the mark on a new link, so it only picks the cookies.
        com.maglev.engine.videosites.ReadCookies.addTo(opts, url)
        return call { NativeCore.nativeRefreshDownloadUrl(id, url, Json.toJson(opts)) }.also { pollNow() }
    }

    /** The user allows the typed host of a download that failed with LAN_ADDRESS. The caller retries afterwards. */
    fun allowLanHost(id: String) = call { NativeCore.nativeAllowLanHost(id) }

    /** The answer for a download that waits on a file already in its folder: keep, again, continue or start_over. */
    fun resolveExistingDownload(id: String, action: String) = call { NativeCore.nativeResolveExistingDownload(id, action) }.also { pollNow() }

    fun setDownloadLimits(id: String, limits: Map<String, Any?>) =
        call { NativeCore.nativeSetDownloadLimits(id, Json.toJson(Json.snakeify(limits))) }

    /** Torrents plus active link downloads: the list [summarize] and every service decision must use. */
    private fun allTransfers(
        torrents: List<Map<String, Any?>>,
        downloads: List<Map<String, Any?>>,
    ): List<Map<String, Any?>> = torrents + downloadsAsTransfers(downloads)

    /**
     * Downloads restored without their link (cookies and signed URLs live in memory only) sit in `needs_link`.
     * They hold no service, so say so once with a dismissible notification that opens the app. The count is
     * updated when it changes and the notification goes away when none are left.
     */
    private fun notifyNeedsLink(downloads: List<Map<String, Any?>>) {
        val c = ctx ?: return
        // A debrid file gets its link again from its job, so it never asks the user for one.
        val count = downloads.count { it["state"] == "needs_link" && it["debrid_job_id"] == null }
        if (count == needsLinkShown) return
        needsLinkShown = count
        if (count > 0) Notifications.notifyNeedsLink(c, count) else Notifications.cancel(c, Notifications.ID_NEEDS_LINK)
    }

    /**
     * Active downloads in the shape [summarize] reads, so the service stays up and the notification shows them.
     * They have no `id`, so a single download never links to the torrent screen. Finished and failed ones are left out.
     */
    private fun downloadsAsTransfers(downloads: List<Map<String, Any?>>): List<Map<String, Any?>> =
        downloads.mapNotNull { d ->
            val state = when (d["state"]) {
                "downloading", "resolving", "verifying" -> "DOWNLOADING"
                "queued" -> "QUEUED"
                "paused" -> "PAUSED"
                else -> return@mapNotNull null
            }
            linkedMapOf<String, Any?>(
                "id" to null,
                "name" to d["name"],
                "state" to state,
                "paused_by" to d["paused_by"],
                "progress_bytes" to Json.long(d["downloaded"]),
                "total_bytes" to Json.long(d["size"]),
                "down_bps" to Json.long(d["down_bps"]),
                "up_bps" to 0L,
                "added_at" to Json.long(d["added_at"]),
                "eta_secs" to Json.long(d["eta"]),
                "finished" to false,
            )
        }

    /** Notification and media scan on the edge to `finished`. The first poll after a restart never notifies. */
    /** The "Open" action of a finished download's notice: the copy Maglev made in the user's folder, else its staged path. */
    private fun openActionFor(c: Context, id: String, name: String, folder: String?, sortedInto: String?) = try {
        val uri = StorageManager.copiedUri(c, DL_PREFIX + id)?.let { Uri.parse(it) }
            ?: if (folder != null) viewUri(c, folder, name, DL_PREFIX + id, sortedInto) else null
        if (uri != null) Notifications.openFileAction(c, id, uri, SafStorageManager.intentMimeFor(name)) else null
    } catch (t: Throwable) { Log.w(TAG, "open action failed", t); null }

    /**
     * Writes the site subtitles of finished video downloads next to the video. When they could not be fetched or
     * written, the finished notice is posted again saying so: the video itself is fine.
     */
    private fun placeVideoSubtitles(downloads: List<Map<String, Any?>>, restoring: Boolean) {
        val c = ctx ?: return
        com.maglev.engine.videosites.VideoEmbed.sweep(c, downloads, restoring)
        com.maglev.engine.videosites.SubtitleStaging.place(c, downloads, { StorageManager.copiedUri(c, DL_PREFIX + it) }) { d, note ->
            val id = d["id"] as? String ?: return@place
            val name = d["name"] as? String ?: id
            Notifications.notifyNote(c, id, name, openActionFor(c, id, name, d["folder"] as? String, d["sorted_into"] as? String), note)
        }
    }

    private fun detectDownloadCompletions(downloads: List<Map<String, Any?>>) {
        val c = ctx
        val done = ArrayList<Map<String, Any?>>()
        synchronized(prevDownloadState) {
            for (d in downloads) {
                val id = d["id"] as? String ?: continue
                val st = d["state"] as? String ?: continue
                val prev = prevDownloadState[id]
                if (prev != null && prev != "finished" && st == "finished") done.add(d)
                prevDownloadState[id] = st
            }
            prevDownloadState.keys.retainAll(downloads.mapNotNull { it["id"] as? String }.toSet())
        }
        if (c == null) return
        for (d in done) {
            val id = d["id"] as? String ?: continue
            // A download that just finished wrote a new file; an older "file missing" no longer applies.
            missingDownloads.remove(id)
            val name = d["name"] as? String ?: id
            val folder = d["folder"] as? String
            val kind = if (d["from_read"] == true || d["site"] != null) DownloadNoticeModel.Kind.VIDEO else DownloadNoticeModel.Kind.LINK
            val key = DownloadNoticeModel.keyOfDownload(id)
            noticeBatch.recordSaved(key, name, Json.long(d["size"]), kind, SystemClock.elapsedRealtime())
            openActionFor(c, id, name, folder, d["sorted_into"] as? String)?.let { finishOpen[key] = it }
            if (folder != null) ioScope.launch { try { scanPaths(c, folder, listOf(name)) } catch (t: Throwable) { Log.w(TAG, "media scan failed", t) } }
        }
    }

    // endregion

    // region storage

    private fun checkSafPermission(): Boolean? {
        val c = ctx ?: return null
        val uri = StorageManager.customUri(c) ?: return null
        val tree = android.net.Uri.parse(uri)
        // A folder deleted in a file manager keeps its permission, so also ask whether the folder itself is still there.
        return !SafStorageManager.hasPersistedPermission(c, tree) || !SafStorageManager.isRootWritable(c, tree)
    }

    private fun probeTypeFolders(c: Context, rootPath: String, safLost: Boolean): List<Map<String, Any?>> {
        if (safLost) return emptyList()
        val treeUri = StorageManager.customUri(c)?.let { android.net.Uri.parse(it) }
        val rootDir = File(rootPath)
        // If the root folder itself is broken or read-only, don't blame any individual type folder.
        if (treeUri != null) {
            if (!SafStorageManager.isRootWritable(c, treeUri)) return emptyList()
        } else if (!rootDir.exists() || !rootDir.isDirectory || !rootDir.canWrite()) {
            return emptyList()
        }
        val defaults = listOf(
            "videos" to "Videos",
            "music" to "Music",
            "documents" to "Documents",
            "archives" to "Archives",
            "apps" to "Apps",
            "images" to "Images",
            "other" to "Other",
            "livestream" to "Livestream",
        )
        val configured = if (NativeCore.loaded) {
            val eff = call { NativeCore.nativeGetEffectiveConfig() }
            (eff["sort_by_type"] as? Map<*, *>)?.get("folders") as? Map<*, *>
        } else {
            null
        }
        val posixChildren = if (treeUri == null) rootDir.listFiles() else null
        return defaults.map { (id, def) ->
            val name = (configured?.get(id) as? String)?.trim()?.takeIf { it.isNotEmpty() } ?: def
            val usable = if (treeUri != null) {
                SafStorageManager.isTypeFolderUsable(c, treeUri, name)
            } else {
                val sub = posixChildren?.firstOrNull { it.name.equals(name, ignoreCase = true) }
                    ?: File(rootDir, name)
                !sub.exists() || (sub.isDirectory && sub.canWrite())
            }
            linkedMapOf("id" to id, "name" to name, "usable" to usable)
        }
    }

    fun storageStatus(probeTypes: Boolean = true): Map<String, Any?> {
        val c = ctx ?: return linkedMapOf("ok" to false, "code" to "ENGINE_UNAVAILABLE")
        val t = StorageManager.activeTarget(c)
        val safLost = checkSafPermission() == true
        val typeFolders = if (probeTypes || !typeFoldersProbed) {
            probeTypeFolders(c, t.path, safLost).also {
                cachedTypeFolders = it
                typeFoldersProbed = true
            }
        } else {
            cachedTypeFolders
        }
        val m = linkedMapOf<String, Any?>(
            "ok" to true,
            "path" to t.path,
            "fallback" to t.fallback,
            "safLost" to safLost,
            "mode" to t.mode,
            "uri" to t.treeUri,
            "displayName" to StorageManager.customName(c),
            "typeFolders" to typeFolders,
        )
        lastCopyError?.let { m["copyError"] = it }
        return m
    }

    fun emitStorageStatus(probeTypes: Boolean = false) = emit("onStorageStatus", storageStatus(probeTypes))

    /**
     * Once per process, removes the temp documents an interrupted SAF copy left behind. It deletes only the URIs Maglev
     * recorded when it created them, so it covers every folder the user ever picked and never touches a file by name.
     * The record is read here, before the caller starts any copy, so a copy of this run is never in it. The delete runs
     * in the background and copies do not wait for it.
     */
    private fun startSafTempSweep(c: Context) {
        if (!safSweepStarted.compareAndSet(false, true)) return
        val recorded = StorageManager.recordedTemps(c)
        if (recorded.isEmpty()) return
        ioScope.launch {
            try {
                val n = SafStorageManager.sweepRecordedTemps(c, recorded)
                if (n > 0) Log.i(TAG, "saf copy: removed $n leftover temp file(s) from an earlier run")
            } catch (t: Throwable) {
                Log.w(TAG, "saf copy: couldn't clear leftovers (${t.javaClass.simpleName})")
            }
        }
    }

    /** Copies finished staging torrents into the user's tree. Idempotent, retried after failures. */
    private fun copyStagedTorrents(torrents: List<Map<String, Any?>>) {
        val c = ctx ?: return
        val treeStr = StorageManager.customUri(c) ?: return
        val tree = android.net.Uri.parse(treeStr)
        startSafTempSweep(c)
        for (t in torrents) {
            val id = t["id"] as? String ?: continue
            val folder = t["output_folder"] as? String ?: continue
            val sortedInto = (t["sorted_into"] as? String)?.takeIf { it.isNotBlank() }
            if (!isFinished(t)) continue
            if (!StorageManager.isStagingPath(c, folder) || StorageManager.isCopied(c, id, folder, treeStr)) continue
            val failedAt = copyFailedAt[id]
            if (failedAt != null && SystemClock.elapsedRealtime() - failedAt < COPY_RETRY_MS) continue
            if (!copying.add(id)) continue
            ioScope.launch {
                try {
                    copyOne(c, tree, id, folder, sortedInto)
                } finally {
                    copying.remove(id)
                }
            }
        }
    }

    private fun copyOne(c: Context, tree: android.net.Uri, id: String, folder: String, sortedInto: String? = null) {
        val detail = call { NativeCore.nativeGetDetail(id) }
        if (!isOk(detail)) return
        val (prefix, fellBack) = SafStorageManager.prepareSubfolderInTree(c, tree, sortedInto)
        var error: String? = null
        val copiedRels = ArrayList<String>()
        // Where an earlier run of this copy saved each file. Only those files may be skipped or replaced.
        // A record made for another folder is not used here: a same-named file in this folder is the user's.
        val earlier = StorageManager.copiedFilesIn(c, id, tree.toString()) ?: emptyMap()
        for (f in Json.list(detail["files"])) {
            val rel = f["path"] as? String ?: continue
            if (f["included"] == false) continue
            if (Json.long(f["progress_bytes"]) < Json.long(f["length"])) { error = "Not all files are complete yet"; break }
            val destRel = if (prefix.isNotEmpty()) "$prefix/$rel" else rel
            // A file of the user's in the way gets a free name; the path written is recorded for every later reader.
            val r = SafStorageManager.copyTorrentFileIntoTree(c, tree, destRel, File(folder, rel), earlier[rel]) {
                StorageManager.recordCopiedFile(c, id, rel, it, tree.toString())
            }
            if (r.error != null) { error = r.error; break }
            val written = r.writtenRel ?: destRel
            StorageManager.recordCopiedFile(c, id, rel, written, tree.toString())
            copiedRels.add(written)
        }
        if (cancelledCopies.remove(id)) return // deleted while copying
        if (error == null) {
            StorageManager.markCopied(c, id, folder, tree.toString())
            if (prefix.isNotEmpty()) StorageManager.markCopiedPrefix(c, id, prefix)
            if (fellBack) {
                StorageManager.markSortFallback(c, id)
                forceEmit = true
            }
            if (copyFailedAt.remove(id) != null) Notifications.cancel(c, Notifications.copyFailedId(id))
            lastCopyError = null
            // Only when the tree resolves to a real path. Otherwise the document provider indexes it itself.
            val treePath = SafStorageManager.treeToPosixPath(tree)
            if (treePath != null && mediaScanned.add(id)) {
                try { scanPaths(c, treePath, copiedRels) } catch (t: Throwable) { Log.w(TAG, "media scan failed", t) }
            }
        } else {
            val firstFailure = copyFailedAt.put(id, SystemClock.elapsedRealtime()) == null
            lastCopyError = error
            forceEmit = true
            if (firstFailure) announceCopyFailed(c, DownloadNoticeModel.keyOfTorrent(id), id, (detail["snapshot"] as? Map<*, *>)?.get("name") as? String ?: id)
        }
        emitStorageStatus()
    }

    /**
     * Copy-on-complete for link downloads written to the staging folder (a custom folder in staging mode).
     * Same rules as torrents: idempotent through the copied marker, retried every [COPY_RETRY_MS] after a failure,
     * errors shown through [storageStatus]. The staged file and its leftovers go once the copy is verified by size.
     */
    private fun copyStagedDownloads(downloads: List<Map<String, Any?>>) {
        val c = ctx ?: return
        val treeStr = StorageManager.customUri(c) ?: return
        val tree = android.net.Uri.parse(treeStr)
        startSafTempSweep(c)
        for (d in downloads) {
            if (d["state"] != "finished") continue
            val id = d["id"] as? String ?: continue
            val folder = d["folder"] as? String ?: continue
            val name = d["name"] as? String ?: continue
            val sortedInto = (d["sorted_into"] as? String)?.takeIf { it.isNotBlank() }
            val key = DL_PREFIX + id
            if (!StorageManager.isStagingPath(c, folder) || StorageManager.isCopied(c, key, folder, treeStr)) continue
            val failedAt = copyFailedAt[key]
            if (failedAt != null && SystemClock.elapsedRealtime() - failedAt < COPY_RETRY_MS) continue
            if (!copying.add(key)) continue
            ioScope.launch {
                try {
                    copyOneDownload(c, tree, key, folder, name, sortedInto)
                } finally {
                    copying.remove(key)
                }
            }
        }
    }

    private fun copyOneDownload(
        c: Context,
        tree: android.net.Uri,
        key: String,
        folder: String,
        name: String,
        sortedInto: String? = null,
    ) {
        val source = File(folder, name)
        // Always a new file in the user's folder (a free name when `name` is taken); never an existing one.
        val outcome = SafStorageManager.copyNewFileIntoTree(c, tree, name, source, pendingKey = key, subfolder = sortedInto)
        val error = outcome.error
        if (cancelledCopies.remove(key)) {
            // Removed while copying. A failed copy already removed what it created. A complete one stays unless
            // Delete file was asked, and then exactly the document this copy created goes.
            val deleteAsked = deleteCopyTargets.remove(key)
            val created = outcome.uri
            if (deleteAsked && created != null) {
                try { SafStorageManager.deleteDocument(c, created) } catch (t: Throwable) { Log.w(TAG, "could not delete the copy", t) }
            }
            return
        }
        val created = outcome.uri
        if (error == null && created != null) {
            val target = outcome.name ?: name
            val actualSub = outcome.resolvedSubfolder?.takeIf { it.isNotEmpty() }
                ?: sortedInto?.takeIf { !it.isNullOrBlank() }
            val copiedRel = if (!outcome.fellBackToRoot && actualSub != null) "$actualSub/$target" else target
            StorageManager.markCopied(c, key, folder, tree.toString())
            StorageManager.markCopiedUri(c, key, created.toString())
            if (!outcome.fellBackToRoot && actualSub != null) {
                StorageManager.markCopiedPrefix(c, key, actualSub)
            }
            StorageManager.clearPendingFinal(c, key)
            if (outcome.fellBackToRoot) {
                StorageManager.markSortFallback(c, key)
                forceEmit = true
            }
            val downloadId = key.removePrefix(DL_PREFIX)
            val noticeKey = DownloadNoticeModel.keyOfDownload(downloadId)
            val safOpen = try {
                Notifications.openFileAction(c, downloadId, created, SafStorageManager.intentMimeFor(target))
            } catch (t: Throwable) {
                Log.w(TAG, "open action failed", t)
                null
            }
            if (safOpen != null) {
                synchronized(batchDoneLock) {
                    if (noticeBatch.hasSaved(noticeKey) || finishOpen.containsKey(noticeKey)) {
                        finishOpen[noticeKey] = safOpen
                    } else {
                        val shown = batchDoneShown
                        if (shown != null && shown.first.saved.size == 1 && shown.first.saved[0].key == noticeKey) {
                            batchDoneShown = shown.first to safOpen
                            if (NoticePoster.isShowing(Notifications.ID_BATCH_DONE)) {
                                NoticePoster.postBatchDone(shown.first, safOpen, quiet = true)
                            }
                        }
                    }
                }
            }
            if (copyFailedAt.remove(key) != null) Notifications.cancel(c, Notifications.copyFailedId(downloadId))
            lastCopyError = null
            val treePath = SafStorageManager.treeToPosixPath(tree)
            if (treePath != null && mediaScanned.add(key)) {
                try { scanPaths(c, treePath, listOf(copiedRel)) } catch (t: Throwable) { Log.w(TAG, "media scan failed", t) }
            }
            try { StorageManager.freeStagedDownload(c, folder, name, copiedRel) } catch (t: Throwable) { Log.w(TAG, "staged cleanup failed", t) }
        } else {
            val firstFailure = copyFailedAt.put(key, SystemClock.elapsedRealtime()) == null
            lastCopyError = error ?: "Copy failed"
            forceEmit = true
            if (firstFailure) announceCopyFailed(c, DownloadNoticeModel.keyOfDownload(key.removePrefix(DL_PREFIX)), key.removePrefix(DL_PREFIX), name)
        }
        emitStorageStatus()
    }

    /**
     * The file finished but could not be moved into the person's folder. A "Saved" notice with an Open for it would be
     * wrong, so it goes (or is never announced) and a notice that says what happened takes its place. Told once per
     * run of failures; the retries stay quiet.
     */
    private fun announceCopyFailed(c: Context, key: String, id: String, name: String) {
        dropFinishedNotice(key, id)
        Notifications.notifyCopyFailed(c, id, name)
    }

    /** Resolves (outputFolder, relPath, sortedInto) for a torrent file, or null. Blocking. */
    private fun fileLocation(id: String, fileIndex: Int): Triple<String, String, String?>? {
        val d = call { NativeCore.nativeGetDetail(id) }
        if (!isOk(d)) return null
        return fileLocationIn(d, fileIndex)
    }

    private fun fileLocationIn(d: Map<String, Any?>, fileIndex: Int): Triple<String, String, String?>? {
        @Suppress("UNCHECKED_CAST")
        val snap = d["snapshot"] as? Map<String, Any?> ?: return null
        val folder = snap["output_folder"] as? String ?: return null
        val sortedInto = snap["sorted_into"] as? String
        val rel = Json.list(d["files"]).firstOrNull { (it["index"] as? Number)?.toInt() == fileIndex }?.get("path") as? String
            ?: return null
        return Triple(folder, rel, sortedInto)
    }

    private fun fileAction(id: String, fileIndex: Int, act: (Context, String, String, String?, Boolean, String?) -> String?): Map<String, Any?> {
        val c = requireCtx() ?: return Json.failure("ENGINE_UNAVAILABLE", "Module is not attached")
        val loc = fileLocation(id, fileIndex) ?: return Json.failure("NOT_FOUND", "File not found")
        // With a record the tree path is exactly where the copy saved it; without one, the older name guesses apply.
        val recorded = StorageManager.copiedFiles(c, id)
        val sortedRel = if (recorded != null) recorded[loc.second]
            else safRelCandidates(c, id, loc.second, loc.third).firstOrNull { it != loc.second }
        // Open and Share only read, so a record without a folder is still used (in the current one); a record with one is read there.
        val err = act(c, loc.first, loc.second, sortedRel, recorded != null, StorageManager.copiedFilesTree(c, id))
        return if (err == null) linkedMapOf("ok" to true) else Json.failure("NOT_FOUND", err)
    }

    /**
     * Opens one torrent file with the app the phone picks (an APK goes to the system installer).
     * Errors: NOT_FOUND (the file is gone), PERMISSION (Maglev can't read the folder it is in), NO_APP (no app
     * handles its type). An APK goes to the system installer, which asks about "Install unknown apps" itself.
     */
    fun openFile(id: String, fileIndex: Int): Map<String, Any?> {
        val c = requireCtx() ?: return Json.failure("ENGINE_UNAVAILABLE", "Module is not attached")
        val d = call { NativeCore.nativeGetDetail(id) }
        if (!isOk(d)) return d
        val loc = fileLocationIn(d, fileIndex) ?: return Json.failure("NOT_FOUND", "File not found")
        val recorded = StorageManager.copiedFiles(c, id)
        val sortedRel = if (recorded != null) recorded[loc.second]
            else safRelCandidates(c, id, loc.second, loc.third).firstOrNull { it != loc.second }
        return openOutcome(FileActions.open(c, loc.first, loc.second, sortedRel, recorded != null, StorageManager.copiedFilesTree(c, id)))
    }

    private fun openOutcome(r: FileActions.OpenResult): Map<String, Any?> = when (r) {
        FileActions.OpenResult.Opened -> linkedMapOf("ok" to true)
        FileActions.OpenResult.NoApp -> Json.failure("NO_APP", "No app on this phone can open this file")
        is FileActions.OpenResult.NoAccess -> Json.failure("PERMISSION", r.message)
        FileActions.OpenResult.Refused -> Json.failure("OPEN_FAILED", "The other app wouldn't take the file")
        is FileActions.OpenResult.Failed -> Json.failure("NOT_FOUND", r.message)
    }
    fun shareFile(id: String, fileIndex: Int) = fileAction(id, fileIndex) { c, f, r, alt, exact, tree -> FileActions.shareFile(c, f, r, alt, exact, tree) }

    /**
     * Opens a finished link download with the app the phone picks. Same file resolution as
     * [openFile]: FileProvider for a POSIX path, else the SAF tree once the staged copy was moved there.
     * Errors: NOT_FOUND (unknown id, or the file is gone), INVALID_STATE (not finished), NO_APP,
     * PERMISSION (Maglev can't read the folder it is in).
     */
    fun openDownload(id: String): Map<String, Any?> {
        val c = requireCtx() ?: return Json.failure("ENGINE_UNAVAILABLE", "Module is not attached")
        val res = call { NativeCore.nativeListTorrents() }
        if (!isOk(res)) return res
        val d = Json.list(res["downloads"]).firstOrNull { it["id"] == id }
            ?: return Json.failure("NOT_FOUND", "That download isn't in your list")
        if (d["state"] != "finished") return Json.failure("INVALID_STATE", "This download isn't finished yet")
        val folder = d["folder"] as? String
        val name = d["name"] as? String
        if (folder == null || name.isNullOrEmpty()) return Json.failure("NOT_FOUND", "File not found")
        // Once the file was copied into the user's folder (maybe under a free name) the staged one is gone: open the
        // document Maglev created, by its URI.
        val copyUri = StorageManager.copiedUri(c, DL_PREFIX + id)
        val result = if (copyUri != null && !File(folder, name).exists()) {
            FileActions.openUri(c, android.net.Uri.parse(copyUri), name)
        } else {
            FileActions.open(c, folder, name)
        }
        return openOutcome(result)
    }


    /**
     * Opens the share sheet for a finished link download. Same lookup and file resolution as [openDownload]:
     * FileProvider for a POSIX path, else the document Maglev created in the user's folder.
     * Errors: NOT_FOUND (unknown id, or the file is gone), INVALID_STATE (not finished).
     */
    fun shareDownload(id: String): Map<String, Any?> {
        val c = requireCtx() ?: return Json.failure("ENGINE_UNAVAILABLE", "Module is not attached")
        val res = call { NativeCore.nativeListTorrents() }
        if (!isOk(res)) return res
        val d = Json.list(res["downloads"]).firstOrNull { it["id"] == id }
            ?: return Json.failure("NOT_FOUND", "That download isn't in your list")
        if (d["state"] != "finished") return Json.failure("INVALID_STATE", "This download isn't finished yet")
        val folder = d["folder"] as? String
        val name = d["name"] as? String
        if (folder == null || name.isNullOrEmpty()) return Json.failure("NOT_FOUND", "File not found")
        val copyUri = StorageManager.copiedUri(c, DL_PREFIX + id)
        val err = if (copyUri != null && !File(folder, name).exists()) {
            FileActions.shareUri(c, android.net.Uri.parse(copyUri), name)
        } else {
            FileActions.shareFile(c, folder, name)
        }
        return if (err == null) linkedMapOf("ok" to true) else Json.failure("NOT_FOUND", err)
    }

    /**
     * Whether the phone is online and whether the current link counts as mobile data. `metered` is true on any
     * link that is not an unmetered Wi-Fi or Ethernet one: the same test Wi-Fi only uses (see
     * NetworkGovernanceManager). Read straight from ConnectivityManager so it works when no rule is watching.
     * https://developer.android.com/reference/android/net/NetworkCapabilities#NET_CAPABILITY_NOT_METERED
     */
    fun networkState(): Map<String, Any?> {
        val c = requireCtx() ?: return Json.failure("ENGINE_UNAVAILABLE", "Module is not attached")
        val cm = c.getSystemService(Context.CONNECTIVITY_SERVICE) as? android.net.ConnectivityManager
        val caps = try {
            cm?.activeNetwork?.let { cm.getNetworkCapabilities(it) }
        } catch (_: Exception) {
            null
        }
        val unmetered = caps != null &&
            caps.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_NOT_METERED) &&
            (caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_WIFI) ||
                caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_ETHERNET))
        return linkedMapOf("ok" to true, "metered" to (caps != null && !unmetered), "connected" to (caps != null))
    }

    fun openFolder(id: String): Map<String, Any?> {
        val c = requireCtx() ?: return Json.failure("ENGINE_UNAVAILABLE", "Module is not attached")
        val d = call { NativeCore.nativeGetDetail(id) }
        if (!isOk(d)) return d
        @Suppress("UNCHECKED_CAST")
        val folder = (d["snapshot"] as? Map<String, Any?>)?.get("output_folder") as? String
            ?: return Json.failure("NOT_FOUND", "Folder not found")
        val err = FileActions.openFolder(c, folder)
        return if (err == null) linkedMapOf("ok" to true) else Json.failure("NOT_FOUND", err)
    }

    /** Opens the folder a "Pick a folder" answer left a torrent's old files in (`old_folder` in the snapshot). */
    fun openOldFolder(id: String): Map<String, Any?> {
        val c = requireCtx() ?: return Json.failure("ENGINE_UNAVAILABLE", "Module is not attached")
        val d = call { NativeCore.nativeGetDetail(id) }
        if (!isOk(d)) return d
        @Suppress("UNCHECKED_CAST")
        val folder = (d["snapshot"] as? Map<String, Any?>)?.get("old_folder") as? String
            ?: return Json.failure("NOT_FOUND", "The old folder isn't there any more")
        val err = FileActions.openFolder(c, folder)
        return if (err == null) linkedMapOf("ok" to true) else Json.failure("NOT_FOUND", err)
    }

    /**
     * Opens the folder new downloads go to: the chosen folder, or the default Download/Maglev. Needs no download id,
     * so the Transfers menu can offer it even when the list is empty. Same result shape as [openFolder].
     */
    fun openDefaultFolder(): Map<String, Any?> {
        val c = requireCtx() ?: return Json.failure("ENGINE_UNAVAILABLE", "Module is not attached")
        val err = FileActions.openFolder(c, StorageManager.activeTarget(c).path)
        return if (err == null) linkedMapOf("ok" to true) else Json.failure("NOT_FOUND", err)
    }

    /** Opens the folder of a link download in any state. Same result shape as [openFolder]. */
    fun openDownloadFolder(id: String): Map<String, Any?> {
        val c = requireCtx() ?: return Json.failure("ENGINE_UNAVAILABLE", "Module is not attached")
        val res = call { NativeCore.nativeListTorrents() }
        if (!isOk(res)) return res
        val d = Json.list(res["downloads"]).firstOrNull { it["id"] == id }
            ?: return Json.failure("NOT_FOUND", "That download isn't in your list")
        val folder = d["folder"] as? String
        if (folder.isNullOrEmpty()) return Json.failure("NOT_FOUND", "Folder not found")
        val err = FileActions.openFolder(c, folder)
        return if (err == null) linkedMapOf("ok" to true) else Json.failure("NOT_FOUND", err)
    }

    // endregion

    // region Restart and storage

    /** Per-poll hook: storage health, background error notice, restart bookkeeping, resolve retry work. */
    private fun healthTick(torrents: List<Map<String, Any?>>, summary: TransferSummary) {
        val c = ctx ?: return
        StorageHealthDriver.onTelemetry(c, torrents)
        RestartPrefs.recordTick(c, summary.busy + summary.pausedByRules + summary.pausedBySchedule)
        ResolveRetry.sync(c, torrents.any { it["health"] == "no_peers" })
    }

    /** App-in-front hook: the one-time "stopped by Android" notice, and a file health scan. */
    private fun onForegroundHealth() {
        val c = ctx ?: return
        if (RestartEntry.onAppOpen(c)) emit("onNotificationAction", mapOf("action" to "stopped_by_android", "message" to RestartEntry.STOPPED_NOTICE))
        // On the IO pool: a scan looks at every file on disk and must not hold up user actions on the control thread.
        if (initialized) ioScope.launch { scanFileHealth() }
    }

    /**
     * Scans every [FOREGROUND_SCAN_MS] while the app is on screen. The loop runs on the IO pool, not the control thread:
     * a scan is a long run of blocking disk checks, and user actions on the control thread would wait behind it. One
     * loop runs its scans one after another, and a pass is skipped while another scan or a Needs your choice answer is
     * running (Rust also skips a scan that starts while another runs). A pass with the engine not initialized does
     * nothing and the loop waits for the next one. Stopped by [onBackground].
     */
    private fun startForegroundScans() = synchronized(foregroundScanLock) {
        if (foregroundScanJob?.isActive == true) return@synchronized
        foregroundScanJob = ioScope.launch {
            while (isActive) {
                delay(FOREGROUND_SCAN_MS)
                if (!appInForeground) break
                if (!initialized || scansInFlight.get() > 0 || resolvesInFlight.get() > 0) continue
                scanFileHealth()
            }
        }
    }

    private fun stopForegroundScans() = synchronized(foregroundScanLock) {
        foregroundScanJob?.cancel()
        foregroundScanJob = null
    }

    private val debridAlerted = HashMap<String, String>()
    private var debridAlertedLoaded = false

    /**
     * Tells the user once when a debrid job stops and needs them (see [DebridAlerts]), only while the app is in the
     * background. What was told is kept in SharedPreferences, so a restart does not tell it again.
     */
    private fun notifyDebridStops(jobs: List<Map<String, Any?>>) {
        val c = ctx ?: return
        val p = c.getSharedPreferences("maglev_debrid_alerts", Context.MODE_PRIVATE)
        synchronized(debridAlerted) {
            if (!debridAlertedLoaded) {
                for ((k, v) in p.all) if (v is String) debridAlerted[k] = v
                debridAlertedLoaded = true
            }
            val plan = DebridAlerts.plan(debridAlerted, jobs, announce = !appInForeground)
            if (plan.next == debridAlerted) return
            val next = LinkedHashMap(plan.next)
            for (a in plan.post) {
                // Not posted (notifications off, permission missing): not told, so the next look tries again.
                if (!Notifications.notifyDebridStopped(c, a.jobId, a.title, a.text)) {
                    val before = debridAlerted[a.jobId]
                    if (before != null) next[a.jobId] = before else next.remove(a.jobId)
                }
            }
            for (id in plan.clear) Notifications.cancel(c, Notifications.debridId(id))
            if (next == debridAlerted) return
            debridAlerted.clear()
            debridAlerted.putAll(next)
            p.edit().clear().apply { for ((k, v) in next) putString(k, v) }.apply()
        }
    }

    /** True while the Rust engine runs in this process. */
    fun engineRunning(): Boolean = initialized

    /**
     * One round for the torrents a debrid service is still fetching, started by the service ([MaglevTorrentService]
     * with ACTION_DEBRID_WAIT). See [awaitDebridRound]; with nothing running at its end the service stops by itself.
     */
    fun debridWaitRound() {
        scope.launch {
            if (awaitDebridRound() == null) stopService()
        }
    }

    /**
     * One round for the debrid jobs, run to its end: the wait worker awaits it, so the process is not let go halfway.
     * Rust's own poller asks the service about each job every few seconds once the engine runs, so this starts the
     * engine, gives it [DEBRID_ROUND_MS] for an answer and keeps going while a job is mid-step (being checked, added or
     * getting its links, up to [DEBRID_ROUND_MAX_MS]), then polls once: a job that became ready has started its
     * downloads, and the poll hands them to the service as for any download. Waiting alone never keeps it on.
     *
     * Null when the round could not run (the restart rule says stay stopped, or the engine would not start); else
     * whether transfers are running at its end.
     */
    suspend fun awaitDebridRound(): Boolean? {
        val c = ctx ?: return null
        if (RestartPolicy.decide(RestartPrefs.input(c).copy(activeTorrents = RestartPolicy.UNKNOWN_COUNT)) == RestartDecision.StayStopped) return null
        if (!isOk(ensureStarted())) return null
        val started = SystemClock.elapsedRealtime()
        while (true) {
            delay(DEBRID_ROUND_STEP_MS)
            val elapsed = SystemClock.elapsedRealtime() - started
            if (elapsed >= DEBRID_ROUND_MAX_MS) break
            if (elapsed < DEBRID_ROUND_MS) continue
            val res = call { NativeCore.nativeListTorrents() }
            if (!isOk(res)) break
            if (Json.list(res["debrid_jobs"]).none { it["phase"] in DebridWait.MID_STEP }) break
        }
        try {
            pollOnce()
        } catch (t: Throwable) {
            Log.w(TAG, "poll failed", t)
        }
        return (lastSummary?.busy ?: 0) > 0
    }

    /** Polls once and says whether transfers run now. For a worker holding downloads with no service polling. */
    fun pollTransfersBusy(): Boolean {
        if (!initialized) return false
        try {
            pollOnce()
        } catch (t: Throwable) {
            Log.w(TAG, "poll failed", t)
        }
        return (lastSummary?.busy ?: 0) > 0
    }

    /** The ongoing notification for the transfers running now, for a worker that must hold them in the foreground. */
    fun ongoingNotification(c: Context): android.app.Notification? =
        lastNotice?.let { Notifications.ongoing(c, it) }

    /** Clears every no_peers tag so the 10 minute resolve window starts again. Starts the engine if needed. */
    fun resolveRetry() {
        scope.launch {
            val c = ctx ?: return@launch
            // A worker started the service for this: when there is nothing to do the service must not stay up on its own.
            if (RestartPolicy.decide(RestartPrefs.input(c).copy(activeTorrents = RestartPolicy.UNKNOWN_COUNT)) == RestartDecision.StayStopped) { stopService(); return@launch }
            if (!initialized && !isOk(startEngine(""))) { stopService(); return@launch }
            val list = call { NativeCore.nativeListTorrents() }
            for (t in Json.list(list["torrents"])) {
                if (t["health"] == "no_peers") (t["id"] as? String)?.let { setHealth(it, "") }
            }
            pollNow()
        }
    }

    // endregion

    fun emit(name: String, body: Map<String, Any?>) {
        try {
            emitter?.invoke(name, body)
        } catch (t: Throwable) {
            Log.w(TAG, "event $name not delivered: ${t.message}")
        }
    }
}
