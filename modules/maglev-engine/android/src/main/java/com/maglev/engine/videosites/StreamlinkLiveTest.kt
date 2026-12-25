package com.maglev.engine.videosites

import android.content.Context
import com.yausername.youtubedl_android.YoutubeDL
import java.io.File
import java.net.URI
import java.util.concurrent.TimeUnit
import org.json.JSONObject

/** Resolves BIGO/TikTok live rooms and exposes HTTP or HLS streams to the existing download queue. */
object StreamlinkLiveTest {
    private const val TIMEOUT_SECONDS = 65L

    fun run(context: Context, rawUrl: String): Map<String, Any?> = execute(context, rawUrl, includeStream = false)

    fun resolve(context: Context, rawUrl: String): Map<String, Any?> = execute(context, rawUrl, includeStream = true)

    private fun execute(context: Context, rawUrl: String, includeStream: Boolean): Map<String, Any?> {
        val url = rawUrl.trim()
        val uri = try { URI(url) } catch (_: Throwable) {
            return mapOf("ok" to false, "stage" to "invalid-url", "message" to "Enter a valid BIGO or TikTok live-room URL.")
        }
        val host = uri.host?.lowercase()?.removePrefix("www.") ?: ""
        val platform = when {
            host == "tiktok.com" || host.endsWith(".tiktok.com") -> "TikTok"
            host == "bigo.tv" || host.endsWith(".bigo.tv") -> "BIGO"
            else -> null
        }
        if (uri.scheme != "https" || platform == null || uri.rawUserInfo != null || uri.path.isNullOrBlank() || uri.path == "/") {
            return mapOf("ok" to false, "stage" to "unsupported-url", "message" to "Only HTTPS BIGO and TikTok live-room URLs are supported.")
        }

        val app = context.applicationContext
        val runtime = StreamlinkRuntimeProbe.run(app)
        if (runtime["ok"] != true) return mapOf("ok" to false, "stage" to "runtime-check", "platform" to platform, "runtime" to runtime)

        val base = File(File(File(app.noBackupFilesDir, YoutubeDL.baseName), "packages"), "python/usr")
        val python = File(app.applicationInfo.nativeLibraryDir, "libpython.so")
        val pythonLib = File(base, "lib")
        val cert = File(base, "etc/tls/cert.pem")
        val ffmpeg = File(File(File(app.noBackupFilesDir, YoutubeDL.baseName), "packages/ffmpeg"), "usr/lib")
        val aria2 = File(File(File(app.noBackupFilesDir, YoutubeDL.baseName), "packages/aria2c"), "usr/lib")
        val pure = File(app.noBackupFilesDir, "streamlink-runtime/site-packages")
        val abi = android.os.Build.SUPPORTED_ABIS.firstOrNull { it == "arm64-v8a" || it == "armeabi-v7a" }
            ?: return mapOf("ok" to false, "stage" to "unsupported-abi")
        val native = File(File(app.noBackupFilesDir, "streamlink-native-probe"), abi)
        val log = File(app.cacheDir, "streamlink-live-test.log")
        log.delete()

        val script = """
import json, os
from streamlink import Streamlink
url = os.environ["LIVEHUB_STREAMLINK_TEST_URL"]
try:
    session = Streamlink()
    streams = session.streams(url)
    qualities = sorted(str(name) for name in streams.keys())
    if not qualities:
        raise RuntimeError("Streamlink found no playable streams. The live room may be offline, private, region-restricted, or unsupported.")
    best = streams.get("best")
    selected = best or next(iter(streams.values()))
    result = {
        "ok": True,
        "qualities": qualities,
        "streamType": type(selected).__name__,
        "python": __import__("sys").version.split()[0]
    }
    if os.environ.get("LIVEHUB_STREAMLINK_INCLUDE_STREAM") == "1":
        from streamlink.stream.hls import HLSStream
        from streamlink.stream.http import HTTPStream
        stream_type = type(selected).__name__
        # BIGO's BigoHLSStream subclasses HLSStream. Keep it on the standard HLS resolution path,
        # and retain a protocol marker so callers can distinguish its custom segment handling.
        is_bigo_hls = any(cls.__name__ == "BigoHLSStream" for cls in type(selected).__mro__)
        is_hls = isinstance(selected, HLSStream)
        is_http = isinstance(selected, HTTPStream)
        if not (is_hls or is_http):
            raise RuntimeError("This live stream uses " + stream_type + "; the recorder supports HTTPStream and HLSStream subclasses.")
        import requests
        args = getattr(selected, "args", {})
        prepared = session.http.prepare_request(requests.Request(
            method=args.get("method", "GET"),
            url=selected.url,
            headers=args.get("headers"),
            cookies=args.get("cookies")
        ))
        result["streamUrl"] = selected.url
        result["streamKind"] = "hls" if is_hls else "http"
        result["streamProtocol"] = "bigo-hls" if any(cls.__name__ == "BigoHLSStream" for cls in type(selected).__mro__) else result["streamKind"]
        result["headers"] = dict(prepared.headers)
    print(json.dumps(result))
except Exception as exc:
    print(json.dumps({
        "ok": False,
        "errorType": type(exc).__name__,
        "error": (str(exc) or "Streamlink could not resolve this live room.")[:700],
        "python": __import__("sys").version.split()[0]
    }))
""".trimIndent()

        val process = try {
            ProcessBuilder(python.absolutePath, "-c", script).apply {
                environment()["PYTHONHOME"] = base.absolutePath
                environment()["LD_LIBRARY_PATH"] = listOf(pythonLib, ffmpeg, aria2).filter { it.isDirectory }.joinToString(File.pathSeparator)
                environment()["SSL_CERT_FILE"] = cert.absolutePath
                environment()["HOME"] = base.absolutePath
                environment()["TMPDIR"] = app.cacheDir.absolutePath
                environment()["PYTHONPATH"] = listOf(pure, native).joinToString(File.pathSeparator)
                environment()["PATH"] = System.getenv("PATH").orEmpty() + File.pathSeparator + app.applicationInfo.nativeLibraryDir
                environment()["LIVEHUB_STREAMLINK_TEST_URL"] = url
                environment()["LIVEHUB_STREAMLINK_INCLUDE_STREAM"] = if (includeStream) "1" else "0"
            }.redirectErrorStream(true).redirectOutput(log).start()
        } catch (t: Throwable) {
            return mapOf("ok" to false, "stage" to "start-python", "platform" to platform, "message" to (t.message ?: t.javaClass.simpleName))
        }

        val done = try { process.waitFor(TIMEOUT_SECONDS, TimeUnit.SECONDS) } catch (t: InterruptedException) {
            Thread.currentThread().interrupt()
            process.destroyForcibly()
            log.delete()
            return mapOf("ok" to false, "stage" to "wait-python", "platform" to platform, "message" to "Interrupted")
        }
        if (!done) {
            process.destroyForcibly()
            log.delete()
            return mapOf("ok" to false, "stage" to "timeout", "platform" to platform, "message" to "Stream resolution timed out after $TIMEOUT_SECONDS seconds.")
        }
        val output = runCatching { log.readText().takeLast(5000).trim() }.getOrDefault("")
        // A download resolution contains a short-lived signed URL and request cookies; never leave them in cache logs.
        log.delete()
        if (process.exitValue() != 0) return mapOf("ok" to false, "stage" to "python-execution", "platform" to platform, "exitCode" to process.exitValue(), "output" to if (includeStream) null else output.takeLast(2500))
        val jsonLine = output.lineSequence().lastOrNull { it.trim().startsWith("{") && it.trim().endsWith("}") }
            ?: return mapOf("ok" to false, "stage" to "python-output", "platform" to platform, "message" to "Streamlink returned no structured result.", "output" to output.takeLast(2500))
        val json = try { JSONObject(jsonLine) } catch (t: Throwable) {
            return mapOf("ok" to false, "stage" to "python-output", "platform" to platform, "message" to (t.message ?: "Invalid JSON"), "output" to output.takeLast(2500))
        }
        val qualities = json.optJSONArray("qualities")
        val names = if (qualities == null) emptyList() else (0 until qualities.length()).map { qualities.optString(it) }
        val ok = json.optBoolean("ok", false)
        return mapOf(
            "ok" to ok,
            "stage" to if (ok) "resolved" else "resolve-failed",
            "platform" to platform,
            "abi" to abi,
            "python" to json.optString("python").takeIf { it.isNotBlank() },
            "streamType" to json.optString("streamType").takeIf { it.isNotBlank() },
            "streamKind" to json.optString("streamKind").takeIf { it == "http" || it == "hls" },
            "streamProtocol" to json.optString("streamProtocol").takeIf { it == "http" || it == "hls" || it == "bigo-hls" },
            "qualities" to names,
            "errorType" to json.optString("errorType").takeIf { it.isNotBlank() },
            "message" to json.optString("error").takeIf { it.isNotBlank() },
            "streamUrl" to json.optString("streamUrl").takeIf { it.isNotBlank() },
            "headers" to json.optJSONObject("headers")?.let { obj ->
                buildMap<String, String> {
                    val keys = obj.keys()
                    while (keys.hasNext()) {
                        val key = keys.next()
                        val value = obj.optString(key)
                        if (value.isNotBlank()) put(key, value)
                    }
                }
            },
            "output" to if (ok || includeStream) null else output.takeLast(2500)
        )
    }
}
