package com.maglev.engine.videosites

import android.content.Context
import com.yausername.youtubedl_android.YoutubeDL
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.TimeUnit
import org.json.JSONObject

/** Read-only Streamlink runtime and PyPI version check. */
object StreamlinkRuntimeProbe {
    private const val TIMEOUT_SECONDS = 35L
    private const val NETWORK_TIMEOUT_MS = 8000

    fun run(context: Context): Map<String, Any?> {
        val app = context.applicationContext
        YtDlpInstall.recover(app)
        YoutubeDL.init(app)
        val base = File(app.noBackupFilesDir, YoutubeDL.baseName)
        val usr = File(File(base, "packages"), "python/usr")
        val python = File(app.applicationInfo.nativeLibraryDir, "libpython.so")
        val pythonLib = File(usr, "lib")
        val cert = File(usr, "etc/tls/cert.pem")
        val ffmpeg = File(File(File(base, "packages"), "ffmpeg"), "usr/lib")
        val aria2 = File(File(File(base, "packages"), "aria2c"), "usr/lib")
        val missing = listOf("interpreter" to python, "Python home" to usr, "Python library" to pythonLib, "CA bundle" to cert)
            .filter { !it.second.exists() }.map { it.first }
        if (missing.isNotEmpty()) return mapOf("ok" to false, "stage" to "layout", "message" to "Missing runtime files: " + missing.joinToString())

        val purePayload = File(app.noBackupFilesDir, "streamlink-runtime/site-packages")
        val nativePayload = File(File(app.noBackupFilesDir, "streamlink-native-probe"), android.os.Build.SUPPORTED_ABIS.firstOrNull { it == "arm64-v8a" || it == "armeabi-v7a" } ?: "unsupported")
        try {
            extractAsset(app, "streamlink-pure-python-payload.zip", purePayload)
            extractAsset(app, "streamlink-native-probe/${nativePayload.name}.zip", nativePayload)
        } catch (t: Throwable) {
            return mapOf("ok" to false, "stage" to "payload-extract", "message" to (t.message ?: t.javaClass.simpleName))
        }

        val script = """
import importlib, json, os, sys
sys.path.insert(0, os.environ["LIVEHUB_STREAMLINK_NATIVE_PATH"])
sys.path.insert(0, os.environ["LIVEHUB_STREAMLINK_PURE_PATH"])
checks = {
 "streamlink":"streamlink", "certifi":"certifi", "isodate":"isodate",
 "pycountry":"pycountry", "PySocks":"socks", "requests":"requests",
 "trio":"trio", "trio-websocket":"trio_websocket", "urllib3":"urllib3",
 "websocket-client":"websocket", "lxml":"lxml.etree", "pycryptodome":"Crypto.Cipher"
}
deps = {}
for label, name in checks.items():
 try:
  importlib.import_module(name)
  deps[label] = {"ok": True}
 except Exception as exc:
  deps[label] = {"ok": False, "error": (type(exc).__name__ + ": " + str(exc))[:240]}
version = None
try:
 version = str(getattr(importlib.import_module("streamlink"), "__version__", "")) or None
except Exception:
 pass
print(json.dumps({"python":sys.version.split()[0],"installedVersion":version,"dependencies":deps}))
""".trimIndent()
        val process = try {
            ProcessBuilder(python.absolutePath, "-c", script).redirectErrorStream(true).apply {
                environment()["PYTHONHOME"] = usr.absolutePath
                environment()["LD_LIBRARY_PATH"] = listOf(pythonLib, ffmpeg, aria2).filter { it.isDirectory }.joinToString(File.pathSeparator)
                environment()["SSL_CERT_FILE"] = cert.absolutePath
                environment()["HOME"] = usr.absolutePath
                environment()["TMPDIR"] = app.cacheDir.absolutePath
                environment()["LIVEHUB_STREAMLINK_PURE_PATH"] = purePayload.absolutePath
                environment()["LIVEHUB_STREAMLINK_NATIVE_PATH"] = nativePayload.absolutePath
                environment()["PATH"] = System.getenv("PATH").orEmpty() + File.pathSeparator + app.applicationInfo.nativeLibraryDir
            }.start()
        } catch (t: Throwable) {
            return mapOf("ok" to false, "stage" to "start-python", "message" to (t.message ?: t.javaClass.simpleName))
        }
        val done = try { process.waitFor(TIMEOUT_SECONDS, TimeUnit.SECONDS) } catch (t: InterruptedException) {
            Thread.currentThread().interrupt()
            process.destroyForcibly()
            return mapOf("ok" to false, "stage" to "wait-python", "message" to "Interrupted")
        }
        if (!done) {
            process.destroyForcibly()
            return mapOf("ok" to false, "stage" to "python-timeout", "message" to "CPython timed out")
        }
        val output = process.inputStream.bufferedReader().use { it.readText() }.trim()
        if (process.exitValue() != 0) return mapOf("ok" to false, "stage" to "python-execution", "exitCode" to process.exitValue(), "output" to output.take(3000))
        val json = try { JSONObject(output) } catch (t: Throwable) {
            return mapOf("ok" to false, "stage" to "python-output", "message" to (t.message ?: "Invalid JSON"), "output" to output.take(3000))
        }
        val installed = json.optString("installedVersion").takeIf { it.isNotBlank() && it != "null" }
        val rawDeps = json.optJSONObject("dependencies") ?: JSONObject()
        val deps = linkedMapOf<String, Map<String, Any?>>()
        val iterator = rawDeps.keys()
        while (iterator.hasNext()) {
            val key = iterator.next()
            val item = rawDeps.optJSONObject(key) ?: JSONObject()
            deps[key] = buildMap {
                put("ok", item.optBoolean("ok", false))
                if (item.has("error")) put("error", item.optString("error"))
            }
        }
        val (latest, updateError) = latestVersion()
        val updateAvailable = if (installed != null && latest != null) newer(latest, installed) else null
        val streamlinkOk = deps["streamlink"]?.get("ok") == true
        val ok = streamlinkOk && deps.values.all { it["ok"] == true }
        return mapOf(
            "ok" to ok,
            "stage" to if (ok) "complete" else if (!streamlinkOk) "streamlink-missing-or-broken" else "dependencies",
            "python" to json.optString("python"),
            "installedVersion" to installed,
            "latestVersion" to latest,
            "updateAvailable" to updateAvailable,
            "updateError" to updateError,
            "dependencies" to deps,
            "pythonHome" to usr.absolutePath
        )
    }

    /** Extracts a build-bundled payload once into app-private storage; never touches yt-dlp's Python home. */
    private fun extractAsset(context: Context, assetName: String, destination: File) {
        val marker = File(destination, ".complete")
        if (marker.isFile) return
        destination.deleteRecursively()
        if (!destination.mkdirs()) throw IllegalStateException("Cannot create payload directory: ${destination.name}")
        try {
            context.assets.open(assetName).use { raw ->
                java.util.zip.ZipInputStream(raw).use { zip ->
                    while (true) {
                        val entry = zip.nextEntry ?: break
                        val target = File(destination, entry.name)
                        if (!target.canonicalPath.startsWith(destination.canonicalPath + File.separator)) {
                            throw SecurityException("Unsafe path in Streamlink payload")
                        }
                        if (entry.isDirectory) target.mkdirs() else {
                            target.parentFile?.mkdirs()
                            target.outputStream().use { output -> zip.copyTo(output) }
                        }
                        zip.closeEntry()
                    }
                }
            }
            marker.writeText("ok")
        } catch (t: Throwable) {
            destination.deleteRecursively()
            throw t
        }
    }

    private fun latestVersion(): Pair<String?, String?> {
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL("https://pypi.org/pypi/streamlink/json").openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = NETWORK_TIMEOUT_MS
                readTimeout = NETWORK_TIMEOUT_MS
                setRequestProperty("Accept", "application/json")
                setRequestProperty("User-Agent", "Maglev-Streamlink-Checker")
            }
            val code = conn.responseCode
            if (code !in 200..299) null to "PyPI returned HTTP " + code
            else {
                val body = conn.inputStream.bufferedReader().use { it.readText() }
                val v = JSONObject(body).optJSONObject("info")?.optString("version")?.takeIf { it.isNotBlank() }
                if (v == null) null to "PyPI response omitted version" else v to null
            }
        } catch (t: Throwable) {
            null to (t.message ?: t.javaClass.simpleName)
        } finally { conn?.disconnect() }
    }

    private fun newer(candidate: String, installed: String): Boolean {
        fun nums(s: String) = Regex("""\d+""").findAll(s).mapNotNull { it.value.toLongOrNull() }.toList()
        val a = nums(candidate)
        val b = nums(installed)
        if (a.isEmpty() || b.isEmpty()) return candidate != installed
        for (i in 0 until maxOf(a.size, b.size)) {
            val x = a.getOrElse(i) { 0L }
            val y = b.getOrElse(i) { 0L }
            if (x != y) return x > y
        }
        return false
    }
}
