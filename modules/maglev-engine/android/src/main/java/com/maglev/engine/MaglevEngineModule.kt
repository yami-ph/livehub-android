package com.maglev.engine

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import com.maglev.engine.appicon.AppIconManager
import com.maglev.engine.browser.filters.FilterStore
import com.maglev.engine.browser.BrowserData
import com.maglev.engine.browser.PrivateProfiles
import com.maglev.engine.browser.HistoryWipe
import com.maglev.engine.browser.MaglevBrowserView
import com.maglev.engine.browser.StreamLinkRefresh
import com.maglev.engine.browser.TabStates
import com.maglev.engine.browser.WebViewSupport
import com.maglev.engine.debrid.debridFunctions
import com.maglev.engine.feeds.FeedScheduler
import com.maglev.engine.network.NetworkWatcher
import com.maglev.engine.videosites.StreamlinkSmokeTest
import com.maglev.engine.permissions.PermissionHelper
import com.maglev.engine.schedule.ScheduleManager
import com.maglev.engine.share.TrustedShare
import com.maglev.engine.service.Notifications
import com.maglev.engine.storage.SafStorageManager
import com.maglev.engine.storage.StorageManager
import com.maglev.engine.subtitles.SubtitleException
import com.maglev.engine.subtitles.SubtitleFiles
import com.maglev.engine.subtitles.SubtitleZip
import com.maglev.engine.update.AppUpdater
import com.maglev.engine.update.InstallSource
import com.maglev.engine.update.ReleaseFeed
import com.maglev.engine.update.ReleaseSigner
import com.maglev.engine.update.UpdateSchedule
import com.maglev.engine.update.UpdateNotices
import com.maglev.engine.update.UpdateAudit
import com.maglev.engine.update.UpdatePicker
import com.maglev.engine.update.UpdateStore
import com.maglev.engine.videosites.VideoSites
import com.maglev.engine.videosites.PythonRuntimeProbe
import com.maglev.engine.videosites.StreamlinkRuntimeProbe
import com.maglev.engine.videosites.StreamlinkNativeImportProbe
import com.maglev.engine.videosites.StreamlinkLiveTest
import com.maglev.engine.videosites.signin.SignInCodes
import com.maglev.engine.videosites.signin.SignInCookies
import com.maglev.engine.videosites.signin.SignInException
import com.maglev.engine.videosites.signin.SignInSites
import com.maglev.engine.videosites.signin.SignInSources
import com.maglev.engine.videosites.signin.SignInStore
import com.maglev.engine.videosites.signin.SignInTickets
import com.maglev.engine.videosites.VideoSitesUpdater
import com.maglev.engine.util.Json
import com.maglev.engine.util.ZipEntryText
import expo.modules.interfaces.permissions.PermissionsResponseListener
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.modules.ModuleDefinitionBuilder
import kotlinx.coroutines.launch
import java.io.File

/**
 * Expo module `MaglevEngine`. The methods mirror `MaglevEngineApi` in `MaglevEngine.types.ts`.
 * Heavy lifting lives in [EngineHost]; this class only adapts it to JS.
 */
class MaglevEngineModule : Module() {

    companion object {
        private const val REQ_PICK_FOLDER = 7421
    }

    @Volatile
    private var networkWatcher: NetworkWatcher? = null

    private var pendingPick: Promise? = null
    /** False for pickFolder (Move): return the folder without making it the default download folder. */
    private var pendingPickSaves = true

    private val context: Context?
        get() = appContext.reactContext?.applicationContext

    /** Runs [block] on the serialized engine thread and resolves the camelCased result. */
    private fun engine(promise: Promise, block: () -> Map<String, Any?>) {
        EngineHost.scope.launch {
            val result = try {
                block()
            } catch (t: Throwable) {
                Json.failure("INTERNAL", t.message ?: "Engine call failed")
            }
            promise.resolve(Json.camelize(result))
        }
    }

    /** Like [engine] but off the serialized thread, for calls that can block for a long time. */
    private fun io(promise: Promise, block: () -> Map<String, Any?>) {
        EngineHost.ioScope.launch {
            val result = try {
                block()
            } catch (t: Throwable) {
                Json.failure("INTERNAL", t.message ?: "Engine call failed")
            }
            promise.resolve(Json.camelize(result))
        }
    }

    private fun native(promise: Promise, block: () -> String) = engine(promise) { EngineHost.call(block) }

    /**
     * Runs a subtitle call off the main thread. The result resolves; a [SubtitleException]
     * rejects with its error code, anything else rejects `IO`.
     */
    private fun subtitles(promise: Promise, block: () -> Any?) {
        EngineHost.ioScope.launch {
            val result: Any? = try {
                block()
            } catch (e: SubtitleException) {
                promise.reject(e.code, e.message ?: e.code, null)
                return@launch
            } catch (t: Throwable) {
                promise.reject("IO", t.message ?: "The subtitle call failed", null)
                return@launch
            }
            promise.resolve(result)
        }
    }

    /** Runs a video site lookup off the main thread. Failures resolve as `{ ok: false, code, message }`. */
    /** Runs a video-work call off the main thread; its disk writes are synced, so they don't belong on the UI thread. */
    private fun videoWork(promise: Promise, block: (android.content.Context) -> Map<String, Any?>) {
        val c = context
        if (c == null) {
            promise.resolve(Json.failure(VideoSites.UNAVAILABLE, "Video sites aren't available in this build."))
            return
        }
        EngineHost.ioScope.launch {
            val result = try {
                block(c)
            } catch (t: Throwable) {
                Json.failure("INTERNAL", t.message ?: "Video work failed")
            }
            promise.resolve(Json.camelize(result))
        }
    }

    /**
     * A read's bridge answer: `{ ok: true, json, readAt?, signIn }`, or `{ ok: false, code, message, details? }` where
     * `details` is the error's `site` and `source` (a sign-in error). Off the main thread.
     */
    private fun videoSitesLookup(promise: Promise, readAtOf: String? = null, lookup: (android.content.Context) -> VideoSites.Answer) {
        val c = context
        if (c == null) {
            promise.resolve(Json.failure(VideoSites.UNAVAILABLE, "Video sites aren't available in this build."))
            return
        }
        EngineHost.ioScope.launch {
            val result: Map<String, Any?> = try {
                val answer = lookup(c)
                val body = linkedMapOf<String, Any?>("ok" to true, "json" to answer.json)
                if (readAtOf != null) body["readAt"] = VideoSites.readAt(c, readAtOf.trim()) ?: System.currentTimeMillis()
                body["signIn"] = answer.signIn.toMap()
                body
            } catch (e: VideoSites.VideoSitesException) {
                Json.failure(e.code, e.message ?: e.code, e.details())
            } catch (e: com.maglev.engine.videosites.signin.SignInException) {
                val d = linkedMapOf<String, Any?>()
                e.site?.let { d["site"] = it }
                e.source?.let { d["source"] = it.wire }
                Json.failure(e.code, e.code, d)
            } catch (t: Throwable) {
                Json.failure(VideoSites.FAILED, "Couldn't read this video. Try again.")
            }
            promise.resolve(result)
        }
    }

    /**
     * A sign-in call, off the main thread: [block]'s map comes back with `ok: true`; a sign-in error becomes
     * `{ ok: false, code, message: code, details? }`. Never a cookie name or value, and never a message that isn't a code.
     */
    private fun signInWork(promise: Promise, block: (android.content.Context) -> Map<String, Any?>) {
        val c = context
        if (c == null) {
            promise.resolve(Json.failure(VideoSites.UNAVAILABLE, "Video sites aren't available in this build."))
            return
        }
        EngineHost.ioScope.launch {
            val result: Map<String, Any?> = try {
                linkedMapOf<String, Any?>("ok" to true).also { it.putAll(block(c)) }
            } catch (e: com.maglev.engine.videosites.signin.SignInException) {
                val d = linkedMapOf<String, Any?>()
                e.site?.let { d["site"] = it }
                e.source?.let { d["source"] = it.wire }
                Json.failure(e.code, e.code, d)
            } catch (t: Throwable) {
                Json.failure("INTERNAL", t.javaClass.simpleName)
            }
            promise.resolve(result)
        }
    }

    /** Re-reads a found stream's player page and finds a fresh link to the same playlist. Off the main thread; never throws. */
    private fun resolveFreshStreamLink(promise: Promise, frameUrl: String, foundUrl: String, userAgent: String, cookie: String?, referer: String?, timeoutMs: Long) {
        EngineHost.ioScope.launch {
            val result: Map<String, Any?> = try {
                StreamLinkRefresh.resolve(frameUrl, foundUrl, userAgent, cookie, referer, timeoutMs)
            } catch (t: Throwable) {
                Json.failure("NETWORK", "Couldn't read the page.")
            }
            promise.resolve(result)
        }
    }

    private fun decodeBase64(b64: String): ByteArray = try {
        android.util.Base64.decode(b64, android.util.Base64.DEFAULT)
    } catch (e: IllegalArgumentException) {
        throw SubtitleException("CANT_WRITE", "The subtitle data is not valid")
    }

    private fun requireContext(): Context = context ?: throw SubtitleException("IO", "Module is not attached")

    override fun definition() = ModuleDefinition {
        Name("MaglevEngine")

        Events("onTelemetry", "onTorrentCompleted", "onNotificationAction", "onStorageStatus", "onUpdateProgress", "onUpdateResult", "onBlocksChanged", "onNetworkChanged", "onFilterStatus", "onWebViewChanged")

        // Network changes are pushed only while JS listens for them.
        OnStartObserving("onNetworkChanged") {
            val watcher = networkWatcher ?: context?.let { c -> NetworkWatcher(c) { n, b -> sendEvent(n, b) } }?.also { networkWatcher = it }
            watcher?.start()
        }
        OnStopObserving("onNetworkChanged") { networkWatcher?.stop() }

        OnCreate {
            context?.let {
                // Pull request builds only: WebView inspection over USB for every WebView of the app.
                com.maglev.engine.debug.PrDebugHooks.install(it)
                EngineHost.attach(it)
                // Alarms do not survive a reboot, and the work constraint can change: re-arm on app start.
                ScheduleManager.rearm(it)
                FeedScheduler.apply(it)
                // Ticket images shared from Stats are only needed for one share.
                com.maglev.engine.storage.ViewPng.clean(it)
            }
            EngineHost.emitter = { name, body -> sendEvent(name, body) }
            // Learn whether this phone has a working WebView once the main thread is idle after the first frames: loading
            // the provider can block the main thread for hundreds of ms. Whatever needs the answer sooner asks for it itself.
            // The browser screens read the answer once at mount, usually before that probe ran: tell them how it ended.
            WebViewSupport.settledListener = { ok -> sendEvent("onWebViewChanged", mapOf("available" to ok)) }
            WebViewSupport.warmWhenIdle()
            FilterStore.listener = { body -> sendEvent("onFilterStatus", body) }
            // Not on a phone without a WebView (no browser to block for), nor with little memory: there it loads when the
            // browser first opens.
            context?.let { FilterStore.warmAtStart(it) }
        }

        OnDestroy {
            networkWatcher?.stop()
            context?.let { AppIconManager.applyPending(it) }
            EngineHost.emitter = null
            FilterStore.listener = null
            WebViewSupport.settledListener = null
            pendingPick?.resolve(mapOf("ok" to true, "cancelled" to true))
            pendingPick = null
        }

        // "Clear history when I close Maglev": only when the activity is really finishing, not on a rotation.
        OnActivityDestroys {
            val a = appContext.currentActivity
            if (a != null && a.isFinishing) {
                context?.let { HistoryWipe.wipeIfArmed(it) }
                // Maglev is closing; drop the slept tabs' page states saved so far.
                TabStates.clear()
            }
        }

        OnActivityEntersForeground {
            AppUpdater.inForeground = true
            EngineHost.onForeground()
        }

        // The launcher icon switch waits until the app is out of sight.
        OnActivityEntersBackground {
            AppUpdater.inForeground = false
            EngineHost.onBackground()
            context?.let { AppIconManager.applyPending(it) }
        }

        // Each group of functions lives in its own method below: the DSL inlines every entry into the method that
        // declares it, and the JVM caps one method at 64 KB. scripts/check-bridge.js fails a group past 30 entries.
        engineFunctions()
        urlDownloadFunctions()
        torrentFunctions()
        torrentToolFunctions()
        scheduleFunctions()
        storageFunctions()
        permissionFunctions()
        videoSitesFunctions()
        signInFunctions()
        selfUpdatingFunctions { context }
        filterFunctions { context }
        siteCheckFunctions()
        subtitleFunctions()
        browserFunctions()
        updateFunctions()
        boostFunctions()
        governanceFunctions()
    }

    // region Definition parts

    /** The engine session and adding torrents. */
    private fun ModuleDefinitionBuilder.engineFunctions() {
        AsyncFunction("init") { config: Map<String, Any?>, promise: Promise ->
            engine(promise) { EngineHost.init(config) }
        }
        AsyncFunction("shutdown") { promise: Promise ->
            engine(promise) { EngineHost.shutdownEngine() }
        }
        // The Stop Maglev row: the same path as the notification's old Shut down, which also closes the app.
        AsyncFunction("stopMaglev") { promise: Promise ->
            engine(promise) {
                EngineHost.shutdownFromNotification()
                mapOf("ok" to true)
            }
        }
        // Restart the engine session. Blocks for seconds (the session stops, then starts), so it runs off the serialized thread.
        AsyncFunction("restartEngine") { promise: Promise ->
            io(promise) { EngineHost.restartEngine() }
        }
        AsyncFunction("resolveMetadata") { source: String, timeoutMs: Double, promise: Promise ->
            // Can block for the full timeout, so it must not hold up the serialized engine thread.
            EngineHost.ioScope.launch {
                val r = EngineHost.resolveMetadata(source, timeoutMs.toLong())
                promise.resolve(Json.camelize(r))
            }
        }
        // Off the serialized engine thread, so polling and cancelling work while resolveMetadata blocks.
        AsyncFunction("getResolveActivity") { infoHash: String, promise: Promise ->
            io(promise) { EngineHost.resolveActivity(infoHash) }
        }
        AsyncFunction("cancelResolve") { infoHash: String, promise: Promise ->
            io(promise) { EngineHost.cancelResolve(infoHash) }
        }
        AsyncFunction("addTorrent") { source: String, options: Map<String, Any?>?, promise: Promise ->
            io(promise) { EngineHost.addTorrent(source, options ?: emptyMap()) }
        }
    }

    /** URL downloads, debrid, and the network state. */
    private fun ModuleDefinitionBuilder.urlDownloadFunctions() {
        // URL downloads
        AsyncFunction("probeUrl") { url: String, options: Map<String, Any?>?, timeoutMs: Double, promise: Promise ->
            io(promise) { EngineHost.probeUrl(url, options ?: emptyMap(), timeoutMs.toLong()) }
        }
        AsyncFunction("probeStream") { url: String, options: Map<String, Any?>?, timeoutMs: Double, promise: Promise ->
            io(promise) { EngineHost.probeStream(url, options ?: emptyMap(), timeoutMs.toLong()) }
        }
        // Not through the engine: Kotlin reads the player page. `{ ok: true, url, userAgent }` or NOT_FOUND (no fresh link), NETWORK, INVALID_SOURCE.
        AsyncFunction("resolveFreshStreamLink") { frameUrl: String, foundUrl: String, userAgent: String, cookie: String?, referer: String?, timeoutMs: Double, promise: Promise ->
            resolveFreshStreamLink(promise, frameUrl, foundUrl, userAgent, cookie, referer, timeoutMs.toLong())
        }
        AsyncFunction("addDownload") { url: String, options: Map<String, Any?>?, promise: Promise ->
            io(promise) { EngineHost.addDownload(url, options ?: emptyMap()) }
        }
        AsyncFunction("pauseDownload") { id: String, promise: Promise ->
            engine(promise) { EngineHost.pauseDownload(id) }
        }
        AsyncFunction("stopLiveRecording") { id: String, promise: Promise ->
            engine(promise) { EngineHost.stopLiveRecording(id) }
        }
        AsyncFunction("resumeDownload") { id: String, promise: Promise ->
            engine(promise) { EngineHost.resumeDownload(id) }
        }
        AsyncFunction("resolveExistingDownload") { id: String, action: String, promise: Promise ->
            engine(promise) { EngineHost.resolveExistingDownload(id, action) }
        }
        AsyncFunction("resumeDownloadAnyway") { id: String, promise: Promise ->
            engine(promise) { EngineHost.resumeDownloadAnyway(id) }
        }
        AsyncFunction("retryDownload") { id: String, promise: Promise ->
            engine(promise) { EngineHost.retryDownload(id) }
        }
        AsyncFunction("removeDownload") { id: String, deleteFiles: Boolean, promise: Promise ->
            io(promise) { EngineHost.removeDownload(id, deleteFiles) }
        }
        AsyncFunction("refreshDownloadUrl") { id: String, url: String, options: Map<String, Any?>?, promise: Promise ->
            io(promise) { EngineHost.refreshDownloadUrl(id, url, options ?: emptyMap()) }
        }
        AsyncFunction("setDownloadLimits") { id: String, limits: Map<String, Any?>, promise: Promise ->
            engine(promise) { EngineHost.setDownloadLimits(id, limits) }
        }
        AsyncFunction("allowLanHost") { id: String, promise: Promise ->
            io(promise) { EngineHost.allowLanHost(id) }
        }
        AsyncFunction("openDownload") { id: String, promise: Promise ->
            engine(promise) { EngineHost.openDownload(id) }
        }
        AsyncFunction("shareDownload") { id: String, promise: Promise ->
            engine(promise) { EngineHost.shareDownload(id) }
        }
        debridFunctions { context }
    }

    /** Torrent list, detail and per-torrent actions. */
    private fun ModuleDefinitionBuilder.torrentFunctions() {
        AsyncFunction("getNetworkState") { promise: Promise ->
            engine(promise) { EngineHost.networkState() }
        }
        // Every rule holding transfers now. [] before init. Never rejects.
        AsyncFunction("getActiveBlocks") { promise: Promise ->
            val list = try {
                EngineHost.activeBlocksList()
            } catch (t: Throwable) {
                emptyList<Map<String, Any?>>()
            }
            promise.resolve(list)
        }
        // Kotlin only: whether a download has its own notification. Plain values, never rejects.
        AsyncFunction("setFollowed") { key: String, on: Boolean, promise: Promise ->
            try {
                EngineHost.setFollowed(key, on)
            } catch (t: Throwable) {
                android.util.Log.w("MaglevEngine", "setFollowed failed", t)
            }
            promise.resolve(null)
        }
        AsyncFunction("getFollowed") { promise: Promise ->
            val keys = try {
                EngineHost.followedKeys()
            } catch (t: Throwable) {
                emptyList<String>()
            }
            promise.resolve(keys)
        }
        AsyncFunction("listTorrents") { promise: Promise ->
            engine(promise) { EngineHost.listTorrents() }
        }
        AsyncFunction("getDetail") { id: String, promise: Promise ->
            native(promise) { NativeCore.nativeGetDetail(id) }
        }
        AsyncFunction("pause") { id: String, promise: Promise ->
            engine(promise) { EngineHost.call { NativeCore.nativePause(id) }.also { EngineHost.pollNow() } }
        }
        AsyncFunction("resume") { id: String, promise: Promise ->
            engine(promise) { EngineHost.resumeTorrent(id) }
        }
        AsyncFunction("resumeAnyway") { id: String, promise: Promise ->
            engine(promise) { EngineHost.resumeAnyway(id) }
        }
        AsyncFunction("recheck") { id: String, promise: Promise ->
            io(promise) { EngineHost.call { NativeCore.nativeRecheck(id, true) } }
        }
        AsyncFunction("pauseAll") { promise: Promise ->
            engine(promise) { EngineHost.pauseAll() }
        }
        AsyncFunction("resumeAll") { promise: Promise ->
            engine(promise) { EngineHost.resumeAll() }
        }
        AsyncFunction("delete") { id: String, deleteFiles: Boolean, promise: Promise ->
            io(promise) { EngineHost.deleteTorrent(id, deleteFiles) }
        }
        AsyncFunction("setIncludedFiles") { id: String, indices: List<Int>, promise: Promise ->
            native(promise) { NativeCore.nativeSetIncludedFiles(id, Json.toJson(indices)) }
        }
        AsyncFunction("setFilePriorities") { id: String, priorities: List<Map<String, Any?>>, promise: Promise ->
            io(promise) { EngineHost.setFilePriorities(id, priorities) }
        }
        AsyncFunction("removeFiles") { id: String, indices: List<Int>, promise: Promise ->
            io(promise) { EngineHost.removeFiles(id, indices) }
        }
        AsyncFunction("reannounce") { id: String, promise: Promise ->
            io(promise) { EngineHost.reannounce(id) }
        }
        // A tracker change restarts the torrent's peer sources, so keep it off the serialized thread.
        AsyncFunction("addTrackers") { id: String, urls: List<String>, promise: Promise ->
            io(promise) { EngineHost.addTrackers(id, urls) }
        }
        AsyncFunction("removeTracker") { id: String, url: String, promise: Promise ->
            io(promise) { EngineHost.removeTracker(id, url) }
        }
        AsyncFunction("exportTorrent") { id: String, promise: Promise ->
            io(promise) { EngineHost.exportTorrent(id) }
        }
        AsyncFunction("shareExportedTorrent") { path: String, promise: Promise ->
            io(promise) { EngineHost.shareExportedTorrent(path) }
        }
    }

    /** Limits, config, debug log, streaming, file health and sorting. */
    private fun ModuleDefinitionBuilder.torrentToolFunctions() {
        // Stats year ticket: draws the view with this React tag to a PNG and opens the share sheet. The view is drawn on the
        // main thread; writing the file and sharing run off it.
        AsyncFunction("shareViewPng") { viewTag: Int, widthPx: Int, fileName: String, promise: Promise ->
            val ctx = context
            if (ctx == null) {
                promise.resolve(Json.camelize(Json.failure("ENGINE_UNAVAILABLE", "Module is not attached")))
                return@AsyncFunction
            }
            appContext.mainQueue.launch {
                val result = try {
                    val view = appContext.findView<android.view.View>(viewTag)
                    val file = if (view == null) null else com.maglev.engine.storage.ViewPng.write(ctx, view, widthPx, fileName)
                    if (file == null) {
                        Json.failure("NOT_FOUND", "The ticket couldn't be drawn.")
                    } else {
                        val err = com.maglev.engine.storage.FileActions.shareLocalFile(ctx, file, "image/png")
                        if (err == null) linkedMapOf<String, Any?>("ok" to true) else Json.failure("UNSUPPORTED", err)
                    }
                } catch (t: Throwable) {
                    Json.failure("INTERNAL", t.message ?: "The ticket couldn't be drawn.")
                }
                promise.resolve(Json.camelize(result))
            }
        }
        AsyncFunction("setGlobalLimits") { down: Double, up: Double, promise: Promise ->
            engine(promise) { EngineHost.setGlobalLimits(down.toLong(), up.toLong()) }
        }
        AsyncFunction("applyConfig") { config: Map<String, Any?>, promise: Promise ->
            native(promise) { NativeCore.nativeApplyConfig(Json.toJson(Json.snakeify(config))) }
        }
        AsyncFunction("getEffectiveConfig") { promise: Promise ->
            native(promise) { NativeCore.nativeGetEffectiveConfig() }
        }
        // Debug log. Runs logcat and writes a file, so off the serialized engine thread.
        AsyncFunction("exportDebugLog") { promise: Promise ->
            io(promise) { EngineHost.exportDebugLog() }
        }
        AsyncFunction("readZipEntryText") { uri: String, nameContains: String, maxBytes: Double, promise: Promise ->
            io(promise) {
                val c = context ?: return@io Json.failure("ENGINE_UNAVAILABLE", "Module is not attached")
                ZipEntryText.read(c, uri, nameContains, maxBytes.toLong())
            }
        }
        AsyncFunction("shareDebugLog") { uri: String, promise: Promise ->
            io(promise) { EngineHost.shareDebugLog(uri) }
        }
        AsyncFunction("getPlaybackSupport") { promise: Promise ->
            EngineHost.scope.launch { promise.resolve(CodecProbe.get(context)) }
        }
        AsyncFunction("getPieceBitfield") { id: String, promise: Promise ->
            EngineHost.scope.launch { promise.resolve(EngineHost.pieceBitfield(id)) }
        }
        AsyncFunction("streamUrl") { id: String, fileIndex: Int, promise: Promise ->
            native(promise) { NativeCore.nativeStreamUrl(id, fileIndex) }
        }
        AsyncFunction("setTorrentLimits") { id: String, limits: Map<String, Any?>, promise: Promise ->
            engine(promise) { EngineHost.setTorrentLimits(id, limits) }
        }
        AsyncFunction("setTorrentStopWhenDone") { id: String, value: Boolean?, promise: Promise ->
            engine(promise) { EngineHost.setTorrentStopWhenDone(id, value) }
        }
        AsyncFunction("moveStorage") { id: String, target: Map<String, Any?>, promise: Promise ->
            // Probes the disk and may read free space, so keep it off the serialized engine thread.
            io(promise) { EngineHost.moveStorage(id, target) }
        }
        // Fixing missing files can mean a recheck, so these stay off the serialized thread.
        AsyncFunction("setHealth") { id: String, tag: String, promise: Promise ->
            io(promise) { EngineHost.setHealth(id, tag) }
        }
        AsyncFunction("scanFileHealth") { promise: Promise ->
            io(promise) { EngineHost.scanFileHealth() }
        }
        AsyncFunction("fileHealth") { id: String, promise: Promise ->
            io(promise) { EngineHost.fileHealth(id) }
        }
        AsyncFunction("resolveFiles") { id: String, action: String, indices: List<Int>, dir: String, promise: Promise ->
            io(promise) { EngineHost.resolveFiles(id, action, indices, dir) }
        }
        // Continue for another app's files: treeUri is the folder the picker just gave, or null to use one allowed before.
        AsyncFunction("takeOverFiles") { id: String, treeUri: String?, promise: Promise ->
            io(promise) { EngineHost.takeOverFiles(id, treeUri) }
        }
        AsyncFunction("takeOverDownload") { id: String, folder: String, treeUri: String?, promise: Promise ->
            io(promise) { EngineHost.takeOverDownload(id, folder, treeUri) }
        }
        AsyncFunction("cancelTakeOver") { id: String, promise: Promise ->
            io(promise) { EngineHost.cancelTakeOver(id) }
        }
        AsyncFunction("openStream") { url: String, mime: String, title: String, promise: Promise ->
            io(promise) { EngineHost.openStream(url, mime, title) }
        }
        AsyncFunction("version") { promise: Promise ->
            native(promise) { NativeCore.nativeVersion() }
        }
        AsyncFunction("sortPreview") { request: Map<String, Any?>, promise: Promise ->
            native(promise) { NativeCore.nativeSortPreview(Json.toJson(Json.snakeify(request))) }
        }
    }

    /** Scheduler and feeds. */
    private fun ModuleDefinitionBuilder.scheduleFunctions() {
        AsyncFunction("setSchedule") { cfg: Map<String, Any?>, promise: Promise ->
            engine(promise) { EngineHost.setSchedule(cfg) }
        }
        AsyncFunction("getScheduleStatus") { promise: Promise ->
            io(promise) {
                val c = context
                if (c == null) Json.failure("ENGINE_UNAVAILABLE", "Module is not attached") else ScheduleManager.status(c)
            }
        }
        AsyncFunction("setFeedAutomation") { cfg: Map<String, Any?>, promise: Promise ->
            io(promise) { EngineHost.setFeedAutomation(cfg) }
        }
        AsyncFunction("getFeedAutomationStatus") { promise: Promise ->
            io(promise) { EngineHost.feedStatus() }
        }
        AsyncFunction("runFeedCheckNow") { promise: Promise ->
            io(promise) { EngineHost.runFeedCheckNow() }
        }
    }

    /** Storage: folder pickers and opening files. */
    private fun ModuleDefinitionBuilder.storageFunctions() {
        AsyncFunction("pickDownloadFolder") { promise: Promise ->
            startFolderPicker(promise, saveAsDefault = true)
        }
        // Use default folder: the picked folder lives here too, and every save path reads it from here, so clearing only
        // the app's setting would leave new downloads going to the old folder.
        AsyncFunction("useDefaultDownloadFolder") { promise: Promise ->
            val c = context
            if (c == null) promise.resolve(mapOf("ok" to true))
            else EngineHost.scope.launch {
                StorageManager.clearCustomFolder(c)
                com.maglev.engine.storage.GalleryHide.apply(c) // the folder changed: re-check the .nomedia
                promise.resolve(mapOf("ok" to true))
                EngineHost.emitStorageStatus(probeTypes = true)
            }
            Unit
        }
        // initialPath: the folder the picker opens at (the torrent's own folder), or null for Android's default.
        AsyncFunction("pickFolder") { initialPath: String?, promise: Promise ->
            startFolderPicker(promise, saveAsDefault = false, initialPath = initialPath)
        }
        AsyncFunction("getStorageStatus") { promise: Promise ->
            engine(promise) { EngineHost.storageStatus() }
        }
        AsyncFunction("getFreeSpace") { promise: Promise ->
            io(promise) { EngineHost.freeSpace() }
        }
        AsyncFunction("openFile") { id: String, fileIndex: Int, promise: Promise ->
            engine(promise) { EngineHost.openFile(id, fileIndex) }
        }
        AsyncFunction("shareFile") { id: String, fileIndex: Int, promise: Promise ->
            engine(promise) { EngineHost.shareFile(id, fileIndex) }
        }
        AsyncFunction("openFolder") { id: String, promise: Promise ->
            engine(promise) { EngineHost.openFolder(id) }
        }
        AsyncFunction("openOldFolder") { id: String, promise: Promise ->
            engine(promise) { EngineHost.openOldFolder(id) }
        }
        AsyncFunction("openDefaultFolder") { promise: Promise ->
            engine(promise) { EngineHost.openDefaultFolder() }
        }
        AsyncFunction("openDownloadFolder") { id: String, promise: Promise ->
            engine(promise) { EngineHost.openDownloadFolder(id) }
        }

        OnActivityResult { _, payload ->
            if (payload.requestCode == REQ_PICK_FOLDER) handlePickResult(payload.resultCode, payload.data)
        }
    }

    /** Permissions, the app icon and system settings screens. */
    private fun ModuleDefinitionBuilder.permissionFunctions() {
        AsyncFunction("getPermissionStatus") { promise: Promise ->
            val c = context
            promise.resolve(
                if (c == null) Json.failure("ENGINE_UNAVAILABLE", "Module is not attached")
                else PermissionHelper.status(c).also { legacyAccessMayHaveChanged(c, it) },
            )
        }
        AsyncFunction("requestNotifications") { promise: Promise ->
            requestRuntimePermission(promise, Manifest.permission.POST_NOTIFICATIONS, Build.VERSION_CODES.TIRAMISU, true)
        }
        AsyncFunction("getAppIcon") { promise: Promise ->
            val c = context
            promise.resolve(
                if (c == null) Json.failure("ENGINE_UNAVAILABLE", "Module is not attached")
                else mapOf("ok" to true, "id" to AppIconManager.current(c)),
            )
        }
        AsyncFunction("setAppIcon") { id: String, promise: Promise ->
            val err = AppIconManager.request(id)
            promise.resolve(
                if (err == null) mapOf("ok" to true, "id" to id, "appliesWhenLeaving" to true)
                else Json.failure("INVALID_ARGUMENT", err),
            )
        }
        AsyncFunction("openBatterySettings") { promise: Promise ->
            val c = context
            val err = if (c == null) "Module is not attached" else PermissionHelper.openBatterySettings(c)
            promise.resolve(if (err == null) mapOf("ok" to true) else Json.failure("INTERNAL", err))
        }
        AsyncFunction("openLiveUpdateSettings") { promise: Promise ->
            val c = context
            val err = if (c == null) "Module is not attached" else PermissionHelper.openLiveUpdateSettings(c)
            promise.resolve(if (err == null) mapOf("ok" to true) else Json.failure("INTERNAL", err))
        }
        // From Transfers: while it is on screen, notifications don't repeat what it shows (service/NoticeGate.kt).
        AsyncFunction("setTransfersOnScreen") { onScreen: Boolean, promise: Promise ->
            context?.let { com.maglev.engine.service.NoticeGate.setTransfersOnScreen(it, onScreen) }
            promise.resolve(mapOf("ok" to true))
        }

        // Once, for someone who had blocked the old Problems channel: Transfers says where those notices went.
        AsyncFunction("takeNeedsYouNote") { promise: Promise ->
            val c = context
            promise.resolve(
                c != null && runCatching {
                    Notifications.ensureChannels(c)
                    com.maglev.engine.service.NoticeGate.takeMovedNote(c)
                }.getOrDefault(false),
            )
        }

        // For the app's reduce-motion flag: React Native reads only the transition scale, and some ways of turning
        // animations off set only this one.
        AsyncFunction("animationsOff") { promise: Promise ->
            val c = context
            val off = c != null && runCatching {
                android.provider.Settings.Global.getFloat(c.contentResolver, android.provider.Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
            }.getOrDefault(false)
            promise.resolve(off)
        }

        AsyncFunction("openNotificationSettings") { channel: String?, promise: Promise ->
            val c = context
            val err = if (c == null) "Module is not attached" else if (channel == "problems") {
                // "problems" names what the screen asks about; those notices now live on Needs you. With Maglev's
                // notifications off as a whole, a channel page can't turn them on, so the app's own page opens.
                if (!androidx.core.app.NotificationManagerCompat.from(c).areNotificationsEnabled()) Notifications.openAppSettings(c)
                else Notifications.openChannelSettings(c, Notifications.CH_NEEDS_YOU)
            } else {
                Notifications.openChannelSettings(c, channel ?: Notifications.CH_COMPLETED)
            }
            promise.resolve(if (err == null) mapOf("ok" to true) else Json.failure("INTERNAL", err))
        }
        AsyncFunction("requestLegacyStorage") { promise: Promise ->
            // Only API 28 and below use the runtime permission. Newer versions answer "n/a" in the status.
            requestRuntimePermission(promise, Manifest.permission.WRITE_EXTERNAL_STORAGE, 0, false, maxSdk = Build.VERSION_CODES.P)
        }
    }

    /** Site checks: trusted shares and the WebView cookie jar. */
    private fun ModuleDefinitionBuilder.siteCheckFunctions() {
        // True once if the quick share card just handed the app exactly this link (see TrustedShare), so the add screen
        // can read a shared link without a tap while an outside maglev:// link still waits.
        AsyncFunction("consumeTrustedShare") { url: String, promise: Promise ->
            promise.resolve(TrustedShare.consume(url))
        }

        // Cookies the shared WebView jar holds for a URL ("a=1; b=2"), or "" when none.
        // CookieManager.getCookie includes HttpOnly cookies such as cf_clearance.
        AsyncFunction("getCookies") { url: String, promise: Promise ->
            promise.resolve(WebViewSupport.cookies(url))
        }

        // False when this phone has no working WebView (Chrome and Android System WebView both off or broken): the
        // browser, browser sign-in and the Cloudflare check are hidden. Sync, so a screen can decide before it renders.
        Function("webViewAvailable") { WebViewSupport.available(context) }

        // Asks the WebView again on the main thread, even after a kept load failure, so turning the WebView's app back
        // on and returning to Maglev brings the browser back without closing the app. Resolves the fresh answer.
        AsyncFunction("recheckWebView") { promise: Promise ->
            android.os.Handler(android.os.Looper.getMainLooper()).post {
                val ok = try {
                    val was = WebViewSupport.loadedNow()
                    WebViewSupport.recheck().also { now ->
                        // The start skipped the private-profile sweep while the WebView didn't load. No browser view could
                        // exist until now, so the profiles of earlier sessions can go before the first one is made.
                        if (now && !was) PrivateProfiles.sweep()
                    }
                } catch (_: Throwable) {
                    false
                }
                promise.resolve(ok)
            }
        }

        // "none", "ready" or "busy": whether only a new process can bring the browser back, and whether one can start now.
        Function("webViewRestartState") { context?.let { WebViewSupport.restartState(it) } ?: "none" }

        // Ends this process and opens Maglev again, only while nothing runs (WebViewSupport.restartApp). Resolves
        // {ok: false, code: "BUSY"} when downloads run, {ok: false, code: "FAILED"} when the restart couldn't start.
        AsyncFunction("restartMaglev") { promise: Promise ->
            val c = context
            android.os.Handler(android.os.Looper.getMainLooper()).post {
                if (c != null && WebViewSupport.restartState(c) == "busy") {
                    promise.resolve(mapOf("ok" to false, "code" to "BUSY"))
                } else {
                    val started = c != null && try {
                        WebViewSupport.restartApp(c, appContext.currentActivity)
                    } catch (t: Throwable) {
                        android.util.Log.w("MaglevWebView", "restart failed: ${t.javaClass.simpleName}")
                        false
                    }
                    if (!started) promise.resolve(mapOf("ok" to false, "code" to "FAILED"))
                }
            }
        }

        // Opens the system page of Chrome or Android System WebView (whichever is installed), else the list of apps.
        AsyncFunction("openWebViewSettings") { promise: Promise ->
            val c = context
            promise.resolve(c != null && WebViewSupport.openSettings(c))
        }

        // The browser's sign-in for a pasted link: {Cookie, User-Agent}, or {} when the jar holds no cookie for that exact
        // URL, the link is not http(s), or a private session may have used the jar.
        AsyncFunction("getLinkHeaders") { url: String, promise: Promise ->
            promise.resolve(runCatching { com.maglev.engine.share.LinkSignIn.headersFor(context, url) }.getOrNull() ?: emptyMap<String, Any?>())
        }

        // Expires every cookie the jar returns for each URL (hosts the user passed a check on, or a private session
        // visited). Returns how many names were expired.
        // CookieManager.setCookie(url, value): "Any existing cookie with the same host, path and name will be replaced";
        // an already-expired value (Max-Age=0) is how the Chromium jar deletes. getCookie(url) only returns cookies that
        // match that URL (host-only cookies of www.site.com are NOT returned for https://site.com/), so callers pass
        // each host they care about. Per name this expires the host-only form and the Domain=.host form, each at "/" and
        // at every directory of the URL's own path, with Secure set so __Secure-/__Host- cookies are accepted.
        // https://developer.android.com/reference/android/webkit/CookieManager#setCookie(java.lang.String,%20java.lang.String)
        AsyncFunction("clearCookies") { urls: List<String>, promise: Promise ->
            var removed = 0
            // First through SignInCookies.expire, which also drops the "signed in here" record of each site it touches (the
            // jar those records vouched for is being cleared). It holds no lock while it touches CookieManager.
            runCatching {
                val c = context
                val hosts = urls.mapNotNull { SignInSites.hostOf(it) }.distinct()
                if (c != null && hosts.isNotEmpty()) removed += SignInCookies.expire(c, hosts)
            }
            // Then the page-path pass below, which also reaches cookies on the directories of each link's own path.
            runCatching {
                val cm = WebViewSupport.cookieManager() ?: return@runCatching
                for (url in urls) {
                    val parsed = Uri.parse(url)
                    val host = parsed.host ?: continue
                    val names = cm.getCookie(url)?.split(";")?.map { it.substringBefore("=").trim() }?.filter { it.isNotEmpty() }?.distinct() ?: continue
                    val paths = linkedSetOf("/")
                    var dir = ""
                    for (seg in (parsed.path ?: "").split("/").filter { it.isNotEmpty() }.dropLast(1)) {
                        dir += "/$seg"
                        paths.add(dir)
                    }
                    for (name in names) {
                        for (path in paths) {
                            cm.setCookie(url, "$name=; Max-Age=0; Path=$path; Secure")
                            cm.setCookie(url, "$name=; Domain=.$host; Max-Age=0; Path=$path; Secure")
                        }
                        removed++
                    }
                }
                cm.flush()
            }
            promise.resolve(removed)
        }
    }

    /** Subtitles. */
    private fun ModuleDefinitionBuilder.subtitleFunctions() {
        // OpenSubtitles 64-bit hash of a finished video. Errors: FILE_TOO_SMALL, NOT_FOUND, IO.
        AsyncFunction("subtitleHash") { pathOrUri: String, promise: Promise ->
            subtitles(promise) {
                val (hash, bytes) = SubtitleFiles.hash(requireContext(), pathOrUri)
                linkedMapOf("hash" to hash, "bytes" to bytes.toDouble())
            }
        }

        // Writes a subtitle next to the video. Errors: NAME_TAKEN, VERIFY_FAILED, CANT_WRITE, NO_SPACE.
        AsyncFunction("saveSubtitle") { videoPathOrUri: String, fileName: String, base64: String, replace: Boolean, promise: Promise ->
            subtitles(promise) {
                val data = decodeBase64(base64)
                val path = SubtitleFiles.save(requireContext(), videoPathOrUri, fileName, data, replace)
                linkedMapOf("path" to path)
            }
        }

        // Subtitle members of a zip, in memory. Error: ARCHIVE_UNSAFE.
        AsyncFunction("unzipSubtitles") { base64: String, promise: Promise ->
            subtitles(promise) {
                val zip = try {
                    android.util.Base64.decode(base64, android.util.Base64.DEFAULT)
                } catch (e: IllegalArgumentException) {
                    throw SubtitleException("ARCHIVE_UNSAFE", "This is not a readable zip")
                }
                SubtitleZip.unzip(zip).map {
                    linkedMapOf("name" to it.name, "base64" to android.util.Base64.encodeToString(it.bytes, android.util.Base64.NO_WRAP))
                }
            }
        }
    }

    /** Browser: data, history wipe, tab states and the browser view. */
    private fun ModuleDefinitionBuilder.browserFunctions() {
        // Checks a signed list file against the key embedded in the app. Never throws.
        AsyncFunction("verifyListSignature") { body: String, sigB64: String, promise: Promise ->
            promise.resolve(com.maglev.engine.lists.ListSignature.verify(body, sigB64))
        }
        // Cookies and web storage (`cookies`), cache and form data (`cache`). History is cleared by the JS store.
        // Works without the view mounted.
        AsyncFunction("clearBrowserData") { options: Map<String, Any?>, promise: Promise ->
            val c = context
            if (c == null) {
                promise.resolve(Json.failure("ENGINE_UNAVAILABLE", "Module is not attached"))
            } else {
                BrowserData.clear(c, null, options["cookies"] == true, options["cache"] == true) { promise.resolve(mapOf("ok" to true)) }
            }
        }

        // The "Clear history when I close Maglev" flag. JS sends it at start and on every change.
        AsyncFunction("setHistoryWipeOnClose") { enabled: Boolean, promise: Promise ->
            val c = context
            if (c == null) {
                promise.resolve(Json.failure("ENGINE_UNAVAILABLE", "Module is not attached"))
            } else {
                HistoryWipe.setArmed(c, enabled)
                promise.resolve(mapOf("ok" to true))
            }
        }

        // How many times the history was emptied because Maglev closed. JS compares it with the last count it saw.
        AsyncFunction("getHistoryWipeCount") { promise: Promise ->
            val c = context
            promise.resolve(if (c == null) 0 else HistoryWipe.wipeCount(c))
        }

        // Keep only the saved page states of these tabs (every tab that still exists). JS calls it on each tab change.
        AsyncFunction("retainTabStates") { ids: List<String>, promise: Promise ->
            TabStates.retain(ids)
            promise.resolve(null)
        }

        // Forget every saved page state (history cleared).
        AsyncFunction("clearTabStates") { promise: Promise ->
            TabStates.clear()
            promise.resolve(null)
        }

        View(MaglevBrowserView::class) {
            Events("onPage", "onFound", "onBlockedCount", "onDownloadRequest", "onMagnet", "onRefused", "onCrashed", "onPageNote",
                "onNewWindow", "onPopupRequest", "onPopupBlocked", "onLongPress", "onFindResult", "onMediaHit",
                "onReloadState", "onBlockedPage", "onLoadError", "onNoWebView")

            Prop("url") { view: MaglevBrowserView, url: String -> view.setUrl(url) }
            Prop("urlSource") { view: MaglevBrowserView, source: String -> view.setUrlSource(source) }
            Prop("referrer") { view: MaglevBrowserView, value: String? -> view.setReferrer(value) }
            Prop("tabId") { view: MaglevBrowserView, id: String -> view.setTabId(id) }
            Prop("adBlock") { view: MaglevBrowserView, enabled: Boolean -> view.setAdBlock(enabled) }
            Prop("allowAdsHosts") { view: MaglevBrowserView, hosts: List<String> -> view.setAllowAdsHosts(hosts) }
            Prop("desktopMode") { view: MaglevBrowserView, enabled: Boolean -> view.setDesktopMode(enabled) }
            Prop("active") { view: MaglevBrowserView, value: Boolean -> view.setActive(value) }
            Prop("popupPolicy") { view: MaglevBrowserView, value: String -> view.setPopupPolicy(value) }
            Prop("popupAllowHosts") { view: MaglevBrowserView, hosts: List<String> -> view.setPopupAllowHosts(hosts) }
            Prop("popupBlockHosts") { view: MaglevBrowserView, hosts: List<String> -> view.setPopupBlockHosts(hosts) }
            Prop("redirectBlockHosts") { view: MaglevBrowserView, hosts: List<String> -> view.setRedirectBlockHosts(hosts) }
            Prop("redirectAllowPairs") { view: MaglevBrowserView, pairs: List<List<String>> -> view.setRedirectAllowPairs(pairs) }
            Prop("textZoom") { view: MaglevBrowserView, value: Int -> view.setTextZoom(value) }
            Prop("privateMode") { view: MaglevBrowserView, value: Boolean -> view.setPrivateMode(value) }
            Prop("pullToRefresh") { view: MaglevBrowserView, value: Boolean -> view.setPullToRefresh(value) }
            Prop("blockThirdPartyCookies") { view: MaglevBrowserView, value: Boolean -> view.setBlockThirdPartyCookies(value) }
            Prop("httpsFirst") { view: MaglevBrowserView, value: Boolean -> view.setHttpsFirst(value) }
            Prop("globalPrivacyControl") { view: MaglevBrowserView, value: Boolean -> view.setGlobalPrivacyControl(value) }
            Prop("refreshColor") { view: MaglevBrowserView, value: String -> view.setRefreshColor(value) }
            Prop("refreshBackground") { view: MaglevBrowserView, value: String -> view.setRefreshBackground(value) }
            Prop("appDark") { view: MaglevBrowserView, value: Boolean -> view.setAppDark(value) }
            Prop("darkPages") { view: MaglevBrowserView, value: Boolean -> view.setDarkPages(value) }
            Prop("mediaHitScript") { view: MaglevBrowserView, value: String -> view.setMediaHitScript(value) }

            AsyncFunction("goBack") { view: MaglevBrowserView -> view.goBack() }
            AsyncFunction("goForward") { view: MaglevBrowserView -> view.goForward() }
            AsyncFunction("reload") { view: MaglevBrowserView -> view.reload() }
            AsyncFunction("stop") { view: MaglevBrowserView -> view.stop() }
            AsyncFunction("loadUrl") { view: MaglevBrowserView, url: String -> view.loadTyped(url) }
            AsyncFunction("setVisitExempt") { view: MaglevBrowserView, on: Boolean -> view.setVisitExempt(on) }
            AsyncFunction("openAnyway") { view: MaglevBrowserView, url: String -> view.openAnyway(url) }
            AsyncFunction("scan") { view: MaglevBrowserView -> view.scan() }
            AsyncFunction("resetFound") { view: MaglevBrowserView, promise: Promise -> view.resetFound(promise) }
            AsyncFunction("clearData") { view: MaglevBrowserView, options: Map<String, Any?> ->
                view.clearData(options["cookies"] == true, options["cache"] == true)
            }
            AsyncFunction("followRedirect") { view: MaglevBrowserView, url: String, promise: Promise -> view.followRedirect(url, promise) }
            AsyncFunction("openApp") { view: MaglevBrowserView, url: String, promise: Promise -> view.openApp(url, promise) }
            AsyncFunction("clearHistoryList") { view: MaglevBrowserView -> view.clearHistoryList() }
            AsyncFunction("clearSiteStorage") { view: MaglevBrowserView -> view.clearSiteStorage() }
            AsyncFunction("findInPage") { view: MaglevBrowserView, query: String, promise: Promise -> view.findInPage(query, promise) }
            AsyncFunction("findNext") { view: MaglevBrowserView, forward: Boolean, promise: Promise -> view.findNext(forward, promise) }
            AsyncFunction("clearFind") { view: MaglevBrowserView, promise: Promise -> view.clearFind(promise) }

            OnViewDidUpdateProps { view: MaglevBrowserView -> view.applyProps() }
            OnViewDestroys { view: MaglevBrowserView -> view.destroyBrowser() }
        }
    }

    /** Governance. */
    private fun ModuleDefinitionBuilder.governanceFunctions() {
        AsyncFunction("setGovernance") { rules: Map<String, Any?>, promise: Promise ->
            engine(promise) {
                @Suppress("UNCHECKED_CAST")
                val ssids = (rules["ssidWhitelist"] as? List<Any?>)?.mapNotNull { it?.toString() } ?: emptyList()
                // Read headless by RestartEntry after a reboot or update, so it lives in SharedPreferences.
                context?.let { RestartPrefs.setResumeAfterRestart(it, rules["resumeAfterRestart"] != false) }
                // Quick share reads these headless, in its own activity.
                context?.let { com.maglev.engine.share.QuickSharePrefs.save(it, rules) }
                // Hide from gallery and automatic retry are read in Kotlin only (never sent to Rust).
                context?.let { c ->
                    com.maglev.engine.storage.GalleryHide.save(c, rules)
                    AutoRetry.save(c, rules)
                    // Downloads in notifications and the big-download switch: read by every poll, so redraw now.
                    com.maglev.engine.service.NoticePrefs.save(c, rules)
                    EngineHost.pollNow()
                    EngineHost.ioScope.launch { com.maglev.engine.storage.GalleryHide.apply(c) }
                }
                EngineHost.setGovernance(
                    Governance(
                        wifiOnly = rules["wifiOnly"] == true,
                        ssidWhitelist = ssids,
                        chargingOnly = rules["chargingOnly"] == true,
                        batteryCutoffPct = (rules["batteryCutoffPct"] as? Number)?.toInt() ?: 0,
                        autoExitOnComplete = rules["autoExitOnComplete"] == true,
                        vpnOnly = rules["vpnOnly"] == true,
                        seedOnMobileData = rules["seedOnMobileData"] == true,
                        boost = com.maglev.engine.network.BoostPrefs.fromRules(rules["boost"]),
                    ),
                )
            }
        }
    }

    /** Boost: the state for Settings and Transfers, Stop boost, and Reset count. */
    private fun ModuleDefinitionBuilder.boostFunctions() {
        AsyncFunction("getBoostStatus") { promise: Promise ->
            EngineHost.scope.launch {
                promise.resolve(
                    try {
                        EngineHost.boostStatus()
                    } catch (t: Throwable) {
                        linkedMapOf<String, Any?>(
                            "state" to "idle", "downloading" to false, "mobileBps" to 0.0, "usedBytes" to 0.0,
                            "limitBytes" to 0.0, "period" to "day", "mobileConnections" to 0.0,
                        )
                    },
                )
            }
        }

        AsyncFunction("boostStop") { promise: Promise -> engine(promise) { EngineHost.boostStop() } }

        AsyncFunction("resetBoostCount") { promise: Promise -> engine(promise) { EngineHost.resetBoostCount() } }
    }

    /**
     * Sign-in for video sites (specs/video-sites-cookies, "Bridge → New"). Every function resolves `{ ok: true, … }` or
     * `{ ok: false, code, message, details? }`, runs off the main thread, and never returns a cookie name or value.
     */
    private fun ModuleDefinitionBuilder.signInFunctions() {
        // The site an input (a site or a link) means, or SIGN_IN_BAD_SITE.
        fun site(input: String?): String = SignInSites.siteOf(input)
            ?: throw SignInException(SignInCodes.BAD_SITE)

        AsyncFunction("signInStatus") { siteOrUrl: String, promise: Promise ->
            signInWork(promise) { c -> SignInSources.snapshot(c, site(siteOrUrl)).toMap() }
        }

        AsyncFunction("signInSites") { promise: Promise ->
            signInWork(promise) { c ->
                val sites = SignInStore.listSites(c).map {
                    linkedMapOf<String, Any?>("site" to it.site, "status" to SignInSources.status(c, it.site), "addedAt" to it.addedAt.toDouble())
                }
                val file = SignInStore.fileInfo(c)?.let {
                    linkedMapOf<String, Any?>(
                        "importedAt" to it.importedAt.toDouble(), "sites" to it.sites, "cookies" to it.cookies, "unreadable" to it.unreadable,
                    )
                }
                mapOf("sites" to sites, "file" to file)
            }
        }

        AsyncFunction("signInAddSite") { siteOrUrl: String, promise: Promise ->
            signInWork(promise) { c ->
                val s = site(siteOrUrl)
                SignInStore.addSite(c, s)
                mapOf("site" to s)
            }
        }

        AsyncFunction("signInDeclineSite") { siteOrUrl: String, promise: Promise ->
            signInWork(promise) { c ->
                SignInStore.declineSite(c, site(siteOrUrl))
                emptyMap()
            }
        }

        // The sign-in tab's first page has loaded: notes (in memory) which cookies the jar holds for the site.
        AsyncFunction("signInBeginTab") { siteOrUrl: String, promise: Promise ->
            signInWork(promise) { _ -> mapOf("tabToken" to SignInTickets.beginTab(site(siteOrUrl))) }
        }

        // "Signed in? Back to the video": records "signed in here" only when a new cookie appeared during the tab.
        AsyncFunction("signInRecordTab") { siteOrUrl: String, tabToken: String?, promise: Promise ->
            signInWork(promise) { c -> mapOf("recorded" to SignInTickets.recordTab(c, site(siteOrUrl), tabToken)) }
        }

        // Download options, opened by the Quick card's Sign in: the site its one-shot ticket was issued for, or null.
        AsyncFunction("signInTakeTicket") { ticket: String?, promise: Promise ->
            signInWork(promise) { _ -> mapOf("site" to SignInTickets.take(ticket)) }
        }

        // Stop using the site (and, with signOut, sign Maglev's browser out of it and its auth domains). Order: the list and
        // the grants under SignInFiles.lock, then the cookies with no lock held.
        AsyncFunction("signInRemoveSite") { siteOrUrl: String, signOut: Boolean?, promise: Promise ->
            signInWork(promise) { c ->
                val s = SignInSites.siteOf(siteOrUrl) ?: siteOrUrl.trim().lowercase()
                SignInStore.removeSite(c, s)
                val signedOut = if (signOut == true) SignInCookies.expire(c, listOf(s) + SignInSites.authDomains(s)) else 0
                mapOf("signedOut" to signedOut)
            }
        }

        AsyncFunction("signInImportCookies") { contentUri: String, promise: Promise ->
            signInWork(promise) { c ->
                val r = SignInStore.importFromUri(c, contentUri)
                mapOf("sites" to r.sites, "cookies" to r.cookies, "skipped" to r.skipped)
            }
        }

        AsyncFunction("signInRemoveCookies") { promise: Promise ->
            signInWork(promise) { c ->
                SignInStore.removeFile(c)
                emptyMap()
            }
        }

        // True when private views get their own profile: the TS per-host wipe is skipped then (private cookies never reach the Default jar).
        AsyncFunction("browserPrivateIsolation") { promise: Promise ->
            signInWork(promise) { _ -> mapOf("profiles" to PrivateProfiles.supported()) }
        }
    }

    private fun ModuleDefinitionBuilder.videoSitesFunctions() {

        // Read-only POC: prove the bundled CPython can run separately while yt-dlp still works.
        AsyncFunction("pythonRuntimeProbe") { promise: Promise ->
            videoWork(promise) { PythonRuntimeProbe.run(it) }
        }

        // Read-only Streamlink package/dependency diagnostic and latest published version check.
        AsyncFunction("streamlinkRuntimeProbe") { promise: Promise ->
            videoWork(promise) { StreamlinkRuntimeProbe.run(it) }
        }

        AsyncFunction("streamlinkNativeImportProbe") { promise: Promise ->
            videoWork(promise) { StreamlinkNativeImportProbe.run(it) }
        }

        // Reads a deterministic loopback HLS fixture through Streamlink; no external account or stream is used.
        AsyncFunction("streamlinkSmokeTest") { promise: Promise ->
            videoWork(promise) { StreamlinkSmokeTest.run(it) }
        }
        AsyncFunction("streamlinkLiveTest") { url: String, promise: Promise ->
            videoWork(promise) { StreamlinkLiveTest.run(it, url) }
        }
        AsyncFunction("streamlinkLiveResolve") { url: String, promise: Promise ->
            videoWork(promise) { StreamlinkLiveTest.resolve(it, url) }
        }

        // The page's video files as trimmed yt-dlp JSON text: `{ ok: true, json }`. Errors: SITE_NOT_SUPPORTED,
        // SITE_NEEDS_LOGIN, SITE_FAILED, VIDEO_SITES_UNAVAILABLE. Starts the library on the first call, off the main thread.
        // The read runs under its own process id; [readId] lets the caller kill it with videoSitesCancel. The hold is
        // registered here, on the caller's thread, so a cancel that arrives before the read starts still stops it.
        // [fresh] skips the 10-minute read cache (a refresh of expired links, or Try again).
        // [signIn] is "auto" (default), "on" or "off"; see specs/video-sites-cookies. The answer also carries `signIn`
        // (`{used, site, source, stale}`), and a sign-in error carries `details.site` (and `details.source`).
        AsyncFunction("videoSitesResolve") { url: String, readId: String?, fresh: Boolean?, signIn: String?, promise: Promise ->
            val holder = readId ?: VideoSites.newHolder()
            VideoSites.reserve(holder)
            videoSitesLookup(promise) { VideoSites.read(it, url, holder, fresh == true, null, signIn) }
        }

        // Download options' read (`YouTapMoreOptions`, `OptionsReadsAgain`, `YouRetryOptions`). [takeOver] is the holder the
        // Quick card handed its running read to: the hold moves to [readId] in one step, so the read never has no holder.
        // The answer carries [readAt], when it was read, so the screen knows when it goes stale (10 minutes).
        AsyncFunction("videoSitesOptions") { url: String, readId: String, takeOver: String?, fresh: Boolean?, since: Double?, signIn: String?, promise: Promise ->
            VideoSites.reserve(readId)
            // The 3-minute limit counts from [since], when the Quick card began the read, so a hand-over doesn't restart it.
            VideoSites.limitRead(readId, since?.toLong())
            // The hand-over, the claim and the cache read are one step under one lock inside resolve.
            videoSitesLookup(promise, readAtOf = url) { VideoSites.read(it, url, readId, fresh == true, takeOver, signIn) }
        }

        // The site's subtitles for a download just added, saved next to the video when it finishes. Returns at once;
        // a failure shows on the finished notice and never touches the video.
        AsyncFunction("videoSitesSubtitles") { url: String, languages: List<String>, downloadId: String, signIn: String? ->
            val c = context
            if (c != null) com.maglev.engine.videosites.SubtitleStaging.start(c, url, languages, downloadId, signIn)
            mapOf("ok" to true)
        }

        // A YouTube video's title and channel from its oEmbed page, in about a second, while the read still runs:
        // `{title, channel, thumbnail}` or null. Never qualities, never throws.
        AsyncFunction("videoSitesPeek") { url: String, promise: Promise ->
            EngineHost.ioScope.launch {
                val p = try { com.maglev.engine.videosites.YouTubePeek.peek(url) } catch (t: Throwable) { null }
                promise.resolve(p?.let { mapOf("title" to it.title, "channel" to it.channel, "thumbnail" to it.thumbnail) })
            }
        }

        AsyncFunction("videoSitesCancel") { readId: String ->
            mapOf("ok" to true, "killed" to VideoSites.cancel(readId))
        }

        // A playlist's entries, 100 at a time from [start] (1-based).
        AsyncFunction("videoSitesResolvePlaylist") { url: String, start: Int?, readId: String?, signIn: String?, promise: Promise ->
            val holder = readId ?: VideoSites.newHolder()
            VideoSites.reserve(holder)
            videoSitesLookup(promise) { VideoSites.readPlaylist(it, url, start ?: 1, holder, signIn) }
        }

        // The playlist queue and the Quick card's background jobs: kept on disk, run under the foreground service.
        AsyncFunction("videoQueueStart") { queue: Map<String, Any?>, promise: Promise ->
            videoWork(promise) { com.maglev.engine.videosites.PlaylistQueue.start(it, queue) }
        }

        AsyncFunction("videoQueueStop") { id: String, promise: Promise ->
            videoWork(promise) { com.maglev.engine.videosites.PlaylistQueue.stop(it, id) }
        }

        // "Add multiple links": a batch of links of mixed kinds on the same queue. Undo stops it and removes what it added.
        AsyncFunction("linkQueueStart") { queue: Map<String, Any?>, promise: Promise ->
            videoWork(promise) { com.maglev.engine.videosites.PlaylistQueue.startLinks(it, queue) }
        }

        AsyncFunction("linkQueueUndo") { id: String, promise: Promise ->
            videoWork(promise) { com.maglev.engine.videosites.PlaylistQueue.undo(it, id) }
        }

        AsyncFunction("linkQueueGet") { id: String, promise: Promise ->
            videoWork(promise) { com.maglev.engine.videosites.PlaylistQueue.get(it, id) }
        }

        // Text a share wrote for the review list: read once, then deleted.
        AsyncFunction("linkShareTake") { id: String, promise: Promise ->
            videoWork(promise) { com.maglev.engine.share.LinkShare.take(it, id) }
        }

        // Start all after a restore: the queue stops holding its adds and the downloads it already added are resumed.
        AsyncFunction("videoQueueStartAll") { id: String, promise: Promise ->
            videoWork(promise) { com.maglev.engine.videosites.PlaylistQueue.startAll(it, id) }
        }

        AsyncFunction("videoWorkList") { promise: Promise ->
            videoWork(promise) { com.maglev.engine.videosites.VideoWork.list(it) }
        }

        AsyncFunction("videoWorkDismiss") { id: String, promise: Promise ->
            videoWork(promise) {
                val r = com.maglev.engine.videosites.VideoWork.dismiss(it, id)
                // After the VideoWork step: a dismissed queue's grant ends with it. A kill in between leaves a grant for a
                // queue that doesn't run, which nothing can use and the next start's sweep drops.
                if (r["ok"] == true) com.maglev.engine.videosites.signin.SignInGrants.revokeQueue(it, id)
                r
            }
        }

        // Undo on the share's bar and Cancel on a live job's banner: the job goes at any state, and a video it added
        // moments ago goes with it.
        AsyncFunction("videoWorkCancel") { id: String, promise: Promise ->
            videoWork(promise) { com.maglev.engine.videosites.VideoJobs.cancel(it, id) }
        }

        // "Try these with my account" on a queue that is done: one grant per site the entries need, then the queue runs again.
        AsyncFunction("videoQueueRetryWithAccount") { id: String, promise: Promise ->
            videoWork(promise) { com.maglev.engine.videosites.PlaylistQueue.retryWithAccount(it, id) }
        }

        // Try again on a playlist queue that is done: the entries that failed (or one of them) run again in the same queue.
        AsyncFunction("videoQueueRetryFailed") { id: String, entryId: String?, promise: Promise ->
            videoWork(promise) { com.maglev.engine.videosites.PlaylistQueue.retryFailed(it, id, entryId) }
        }

        // "Stop using my account" on a running queue's card: that queue's grant goes, the list is untouched.
        AsyncFunction("videoQueueStopAccount") { id: String, promise: Promise ->
            videoWork(promise) { c ->
                val running = synchronized(com.maglev.engine.videosites.VideoWork.lock) {
                    val q = com.maglev.engine.videosites.VideoWork.load(c, id)
                    q != null && q.optString("kind") == "queue" && q.optString("state") == "running"
                }
                // Under SignInFiles.lock, after the VideoWork lock is released: no step holds both.
                if (running && com.maglev.engine.videosites.signin.SignInGrants.revokeQueue(c, id)) {
                    mapOf("ok" to true)
                } else {
                    Json.failure("INVALID_STATE", "That list isn't using your account.")
                }
            }
        }

        // Downloads the newest yt-dlp: `{ ok: true, status: 'updated' | 'current' | 'failed', version }`. Off the main thread.
        AsyncFunction("videoSitesUpdate") { promise: Promise ->
            val c = context
            if (c == null) {
                promise.resolve(Json.failure(VideoSites.UNAVAILABLE, "Video sites aren't available in this build."))
            } else {
                EngineHost.ioScope.launch {
                    val r = VideoSites.update(c, true)
                    promise.resolve(linkedMapOf("ok" to true, "status" to r.status, "version" to r.version))
                }
            }
        }
        // The version of the yt-dlp that runs (read from the file), or null before the first read put one in place.
        AsyncFunction("videoSitesVersion") { promise: Promise ->
            val c = context
            promise.resolve(if (c == null) null else VideoSites.versionLabel(c))
        }
        // What the Settings row shows: `{ version, lastCheckAt }` (version of the yt-dlp that runs, null before the
        // first read put one in place; lastCheckAt epoch ms or null when never checked).
        AsyncFunction("videoSitesStatus") { promise: Promise ->
            val c = context
            if (c == null) {
                promise.resolve(linkedMapOf("version" to null, "lastCheckAt" to null))
            } else {
                EngineHost.ioScope.launch {
                    val last = VideoSites.lastCheck(c)
                    promise.resolve(linkedMapOf("version" to VideoSites.versionLabel(c), "lastCheckAt" to (if (last > 0L) last else null)))
                }
            }
        }
        // Schedules (enabled) or cancels the daily background yt-dlp update. `mobileData` allows a metered network.
        AsyncFunction("videoSitesConfigure") { enabled: Boolean, mobileData: Boolean ->
            context?.let { VideoSitesUpdater.apply(it, enabled, mobileData) }
            true
        }

    }

    private fun ModuleDefinitionBuilder.updateFunctions() {

        AsyncFunction("getInstallSource") { promise: Promise ->
            val c = context
            if (c == null) {
                promise.resolve(Json.failure("ENGINE_UNAVAILABLE", "Module is not attached"))
            } else {
                EngineHost.ioScope.launch {
                    val installer = InstallSource.installer(c)
                    // signer: "release", "foreign" (signed with another key, so it can't update itself) or "unknown".
                    promise.resolve(mapOf("ok" to true, "installer" to installer, "managedBy" to InstallSource.managedBy(installer), "versionCode" to AppUpdater.installedVersionCode(c)?.toDouble(), "signer" to ReleaseSigner.check(c)))
                }
            }
        }
        // Blocks for the whole download, so it stays off the serialized engine thread. A second call joins the first.
        AsyncFunction("downloadUpdate") { url: String, sha256: String, size: Double, requireVpn: Boolean, promise: Promise ->
            val c = context
            if (c == null) {
                promise.resolve(Json.failure("ENGINE_UNAVAILABLE", "Module is not attached"))
            } else {
                EngineHost.ioScope.launch { promise.resolve(Json.camelize(AppUpdater.download(c, url, sha256, size.toLong(), requireVpn))) }
            }
        }
        AsyncFunction("getUpdateNetwork") { promise: Promise ->
            val c = context
            promise.resolve(if (c == null) Json.failure("ENGINE_UNAVAILABLE", "Module is not attached") else AppUpdater.network(c))
        }
        AsyncFunction("cancelUpdateDownload") { promise: Promise ->
            AppUpdater.cancelDownload()
            promise.resolve(mapOf("ok" to true))
        }
        AsyncFunction("installUpdate") { path: String, silent: Boolean, sha256: String, promise: Promise ->
            val c = context
            if (c == null) {
                promise.resolve(Json.failure("ENGINE_UNAVAILABLE", "Module is not attached"))
            } else {
                EngineHost.ioScope.launch { promise.resolve(Json.camelize(AppUpdater.install(c, path, silent, sha256))) }
            }
        }
        AsyncFunction("openInstallPermissionSettings") { promise: Promise ->
            val c = context
            val err = if (c == null) "Module is not attached" else AppUpdater.openInstallPermissionSettings(c)
            promise.resolve(if (err == null) mapOf("ok" to true) else Json.failure("INTERNAL", err))
        }
        AsyncFunction("cleanupUpdates") { keepPath: String?, keepSha: String?, promise: Promise ->
            val c = context
            if (c == null) {
                promise.resolve(Json.failure("ENGINE_UNAVAILABLE", "Module is not attached"))
            } else {
                EngineHost.ioScope.launch {
                    AppUpdater.cleanup(c, keepPath, keepSha)
                    promise.resolve(mapOf("ok" to true))
                }
            }
        }
        // kind: "available" | "ready". The "updated" notice comes from UpdateReplacedReceiver. A notice the background
        // check already posted for this version is not posted again.
        AsyncFunction("postUpdateNotice") { kind: String, version: String, path: String?, sha256: String?, promise: Promise ->
            val c = context
            val known = kind == "available" || kind == "ready"
            if (c != null && known && UpdateSchedule.claimNotice(c, kind, version)) UpdateNotices.show(c, kind, version, path, sha256)
            promise.resolve(if (c != null && known) mapOf("ok" to true) else Json.failure("INVALID_ARGUMENT", "Unknown notice"))
        }
        // The settings the background check follows: `{ autoCheck, mode, skippedVersion, wifiOnly, vpnOnly }`, and
        // `waitForWifi` while the app waits for Wi-Fi to download. Schedules or cancels the daily check.
        AsyncFunction("configureUpdates") { config: Map<String, Any?>, waitForWifi: Boolean, promise: Promise ->
            val c = context
            if (c == null) {
                promise.resolve(Json.failure("ENGINE_UNAVAILABLE", "Module is not attached"))
            } else {
                EngineHost.ioScope.launch {
                    UpdateSchedule.apply(c, UpdateSchedule.Config.from(config), waitForWifi)
                    promise.resolve(mapOf("ok" to true))
                }
            }
        }
        // The release list from GitHub as text: `{ ok: true, body }`. Shares the ETag and the rate-limit wait with the
        // background check. Errors: NETWORK, HTTP_STATUS, RATE_LIMITED (with retryAt, epoch ms).
        AsyncFunction("fetchReleases") { appVersion: String, promise: Promise ->
            val c = context
            if (c == null) {
                promise.resolve(Json.failure("ENGINE_UNAVAILABLE", "Module is not attached"))
            } else {
                EngineHost.ioScope.launch {
                    when (val r = ReleaseFeed.fetch(c, appVersion)) {
                        is ReleaseFeed.Result.Ok -> promise.resolve(mapOf("ok" to true, "body" to r.body))
                        is ReleaseFeed.Result.Failed -> promise.resolve(
                            linkedMapOf("ok" to false, "code" to r.code, "message" to "Couldn't check for updates.", "retryAt" to r.retryAt?.toDouble()),
                        )
                    }
                }
            }
        }
        // The picker: signed manifests first, 1.1.2's list reader only if that throws. `{ ok: true, info, reason,
        // newerAndroid, pulled }`; errors NETWORK, HTTP_STATUS, RATE_LIMITED (with retryAt).
        AsyncFunction("checkUpdate") { appVersion: String, promise: Promise ->
            val c = context
            if (c == null) {
                promise.resolve(Json.failure("ENGINE_UNAVAILABLE", "Module is not attached"))
            } else {
                // The installed versionName, not the JS app version: a dev build adds -dev.<run>, which the unsigned list reader must see.
                EngineHost.ioScope.launch { promise.resolve(with(UpdatePicker) { check(c, versionName(c)).toMap() }) }
            }
        }
        // Settings > Updates > "Check for updates another way": tags and GitHub's digests, after a warning.
        // Same answer as checkUpdate. Writes nothing to the trusted memory.
        AsyncFunction("checkUpdateUnsigned") { appVersion: String, promise: Promise ->
            val c = context
            if (c == null) {
                promise.resolve(Json.failure("ENGINE_UNAVAILABLE", "Module is not attached"))
            } else {
                EngineHost.ioScope.launch {
                    val r = try { UpdatePicker.checkUnsigned(c, UpdatePicker.versionName(c), UpdatePicker.MODE_MANUAL) } catch (t: Throwable) { UpdatePicker.Result.Failed("NETWORK") }
                    promise.resolve(with(UpdatePicker) { r.toMap() })
                }
            }
        }
        // What the updater remembers: `{ ok: true, pulled, cantInstall }` (base codes, APK codes), so a saved find can be dropped.
        AsyncFunction("updateMemory") { promise: Promise ->
            val c = context
            if (c == null) {
                promise.resolve(Json.failure("ENGINE_UNAVAILABLE", "Module is not attached"))
            } else {
                EngineHost.ioScope.launch {
                    UpdateStore.clearIfUpdated(c)
                    promise.resolve(mapOf("ok" to true, "pulled" to UpdateStore.pulled(c).map { it.toDouble() }, "cantInstall" to UpdateStore.cantInstall(c).map { it.toDouble() }))
                }
            }
        }
        // What the background check found since the last call, then forgotten: `{ ok: true, info, path }`.
        AsyncFunction("takeBackgroundUpdate") { promise: Promise ->
            val c = context
            if (c == null) {
                promise.resolve(Json.failure("ENGINE_UNAVAILABLE", "Module is not attached"))
            } else {
                EngineHost.ioScope.launch { promise.resolve(UpdateSchedule.takeFound(c)) }
            }
        }
        // For an install the app thinks is running: `{ ok: true, live, result }`. `result` is an onUpdateResult body that
        // arrived while JS wasn't listening, for this session; kept until asked again with its `resultId`.
        AsyncFunction("installStatus") { consumeId: Double?, promise: Promise ->
            val c = context
            if (c == null) {
                promise.resolve(Json.failure("ENGINE_UNAVAILABLE", "Module is not attached"))
            } else {
                EngineHost.ioScope.launch { promise.resolve(AppUpdater.installStatus(c, consumeId?.toLong())) }
            }
        }
        // One line in the updater's audit trail (the last 40 events, written into the exported debug log).
        AsyncFunction("recordUpdateEvent") { trigger: String, event: String, from: String, toState: String, code: String?, promise: Promise ->
            context?.let { UpdateAudit.record(it, trigger, event, from, toState, code) }
            promise.resolve(mapOf("ok" to true))
        }
        AsyncFunction("clearUpdateNotice") { kind: String, promise: Promise ->
            context?.let { UpdateNotices.clear(it, kind) }
            promise.resolve(mapOf("ok" to true))
        }

    }

    // endregion

    // region helpers

    private fun requestRuntimePermission(
        promise: Promise,
        permission: String,
        minSdk: Int,
        isNotification: Boolean,
        maxSdk: Int = Int.MAX_VALUE,
    ) {
        val c = context
        if (c == null) {
            promise.resolve(Json.failure("ENGINE_UNAVAILABLE", "Module is not attached"))
            return
        }
        val applicable = Build.VERSION.SDK_INT >= minSdk && Build.VERSION.SDK_INT <= maxSdk
        val perms = appContext.permissions
        if (!applicable || perms == null) {
            promise.resolve(PermissionHelper.status(c))
            return
        }
        if (isNotification) PermissionHelper.markNotificationsAsked(c)
        perms.askForPermissions(PermissionsResponseListener {
            val status = PermissionHelper.status(c)
            promise.resolve(status)
            if (!isNotification) legacyAccessMayHaveChanged(c, status)
        }, permission)
    }

    /**
     * On Android 9 and older the default folder is Download/Maglev only while storage access is granted, so the folder's
     * .nomedia and the status the screens hold (read before the grant) must be redone when access changes. It runs from
     * the permission answer and from every permission read (the app reads it on each return to the foreground), so a
     * grant made in system settings is covered too. The last answer is remembered, so a change is acted on once.
     */
    private fun legacyAccessMayHaveChanged(c: Context, status: Map<String, Any?>) {
        val now = status["legacyStorage"] as? String ?: return
        val before = lastLegacyAccess.getAndSet(now)
        if (before == null || before == now) return
        EngineHost.scope.launch {
            com.maglev.engine.storage.GalleryHide.apply(c)
            EngineHost.emitStorageStatus(probeTypes = true)
        }
    }

    private val lastLegacyAccess = java.util.concurrent.atomic.AtomicReference<String?>(null)

    private fun startFolderPicker(promise: Promise, saveAsDefault: Boolean, initialPath: String? = null) {
        if (pendingPick != null) {
            promise.resolve(Json.failure("INTERNAL", "A folder picker is already open"))
            return
        }
        val activity: Activity? = appContext.currentActivity
        if (activity == null) {
            promise.resolve(Json.failure("INTERNAL", "No visible screen to show the folder picker"))
            return
        }
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION or
                Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
                Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION or
                Intent.FLAG_GRANT_PREFIX_URI_PERMISSION,
        )
        // A document URI, not a tree URI: the picker ignores a tree URI as the starting folder.
        val initial = initialPath?.let { SafStorageManager.documentUriForPath(it) }
        if (initial != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            intent.putExtra(android.provider.DocumentsContract.EXTRA_INITIAL_URI, initial)
        }
        pendingPick = promise
        pendingPickSaves = saveAsDefault
        try {
            activity.startActivityForResult(intent, REQ_PICK_FOLDER)
        } catch (e: Exception) {
            pendingPick = null
            promise.resolve(Json.failure("INTERNAL", e.message ?: "No folder picker available"))
        }
    }

    private fun handlePickResult(resultCode: Int, data: Intent?) {
        val promise = pendingPick ?: return
        pendingPick = null
        val saves = pendingPickSaves
        val tree: Uri? = data?.data
        val c = context
        if (resultCode != Activity.RESULT_OK || tree == null || c == null) {
            promise.resolve(mapOf("ok" to true, "cancelled" to true))
            return
        }
        // Probing touches the disk, so leave the main thread.
        EngineHost.scope.launch {
            val persisted = SafStorageManager.takePersistablePermission(c, tree)
            val path = SafStorageManager.treeToPosixPath(tree)
            val direct = path != null && StorageManager.probeWritable(File(path))
            val mode = if (direct) "direct" else "staging"
            val name = SafStorageManager.displayName(c, tree)
            if (saves) StorageManager.saveCustomFolder(c, tree.toString(), if (direct) path else null, mode, name)
            if (saves) com.maglev.engine.storage.GalleryHide.apply(c) // the folder changed: re-check the .nomedia
            promise.resolve(
                linkedMapOf(
                    "ok" to true,
                    "uri" to tree.toString(),
                    "displayName" to name,
                    "mode" to mode,
                    "path" to (if (direct) path else null),
                    "permissionPersisted" to persisted,
                ),
            )
            if (saves) EngineHost.emitStorageStatus(probeTypes = true)
        }
    }

    // endregion
}
