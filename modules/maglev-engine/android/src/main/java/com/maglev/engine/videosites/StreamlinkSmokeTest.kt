package com.maglev.engine.videosites

import android.content.Context
import com.yausername.youtubedl_android.YoutubeDL
import java.io.File
import java.util.concurrent.TimeUnit
import org.json.JSONObject

/** Exercises Streamlink's HLS reader against a loopback-only fixture; no external stream or account is needed. */
object StreamlinkSmokeTest {
    private const val TIMEOUT_SECONDS = 35L

    fun run(context: Context): Map<String, Any?> {
        val app = context.applicationContext
        val runtime = StreamlinkRuntimeProbe.run(app)
        if (runtime["ok"] != true) {
            return mapOf("ok" to false, "stage" to "runtime-check", "runtime" to runtime)
        }

        val usr = File(File(File(app.noBackupFilesDir, YoutubeDL.baseName), "packages"), "python/usr")
        val python = File(app.applicationInfo.nativeLibraryDir, "libpython.so")
        val pythonLib = File(usr, "lib")
        val cert = File(usr, "etc/tls/cert.pem")
        val ffmpeg = File(File(File(app.noBackupFilesDir, YoutubeDL.baseName), "packages/ffmpeg"), "usr/lib")
        val aria2 = File(File(File(app.noBackupFilesDir, YoutubeDL.baseName), "packages/aria2c"), "usr/lib")
        val pure = File(app.noBackupFilesDir, "streamlink-runtime/site-packages")
        val abi = android.os.Build.SUPPORTED_ABIS.firstOrNull { it == "arm64-v8a" || it == "armeabi-v7a" }
            ?: return mapOf("ok" to false, "stage" to "unsupported-abi")
        val native = File(File(app.noBackupFilesDir, "streamlink-native-probe"), abi)

        val script = """
import hashlib, json, threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from streamlink import Streamlink

segment = (b"\x47" + (b"\x00" * 187)) * 8
playlist = b"#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:2\n#EXTINF:2.0,\nsegment.ts\n#EXT-X-ENDLIST\n"

class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/index.m3u8":
            body, kind = playlist, "application/vnd.apple.mpegurl"
        elif self.path == "/segment.ts":
            body, kind = segment, "video/mp2t"
        else:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)
    def log_message(self, *_):
        pass

server = HTTPServer(("127.0.0.1", 0), Handler)
thread = threading.Thread(target=server.serve_forever, daemon=True)
thread.start()
result = {"ok": False}
try:
    url = "http://127.0.0.1:%d/index.m3u8" % server.server_port
    session = Streamlink()
    streams = session.streams(url)
    if "best" not in streams:
        raise RuntimeError("Streamlink did not resolve the local HLS playlist")
    reader = streams["best"].open()
    try:
        data = reader.read(len(segment))
    finally:
        reader.close()
    result = {
        "ok": data == segment,
        "bytes": len(data),
        "expectedBytes": len(segment),
        "sha256": hashlib.sha256(data).hexdigest(),
        "python": __import__("sys").version.split()[0],
        "streamType": type(streams["best"]).__name__
    }
    if not result["ok"]:
        result["error"] = "HLS segment bytes did not match the local fixture"
finally:
    server.shutdown()
    server.server_close()
print(json.dumps(result))
""".trimIndent()

        val process = try {
            ProcessBuilder(python.absolutePath, "-c", script).redirectErrorStream(true).apply {
                environment()["PYTHONHOME"] = usr.absolutePath
                environment()["LD_LIBRARY_PATH"] = listOf(pythonLib, ffmpeg, aria2).filter { it.isDirectory }.joinToString(File.pathSeparator)
                environment()["SSL_CERT_FILE"] = cert.absolutePath
                environment()["HOME"] = usr.absolutePath
                environment()["TMPDIR"] = app.cacheDir.absolutePath
                environment()["PYTHONPATH"] = listOf(pure, native).joinToString(File.pathSeparator)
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
            return mapOf("ok" to false, "stage" to "python-timeout", "message" to "Local HLS smoke test timed out")
        }
        val output = process.inputStream.bufferedReader().use { it.readText() }.trim()
        if (process.exitValue() != 0) return mapOf("ok" to false, "stage" to "python-execution", "exitCode" to process.exitValue(), "output" to output.take(3000))
        val json = try { JSONObject(output) } catch (t: Throwable) {
            return mapOf("ok" to false, "stage" to "python-output", "message" to (t.message ?: "Invalid JSON"), "output" to output.take(3000))
        }
        val ok = json.optBoolean("ok", false)
        return mapOf(
            "ok" to ok,
            "stage" to if (ok) "complete" else "hls-read",
            "abi" to abi,
            "python" to json.optString("python"),
            "streamType" to json.optString("streamType"),
            "bytes" to json.optInt("bytes"),
            "expectedBytes" to json.optInt("expectedBytes"),
            "sha256" to json.optString("sha256"),
            "message" to json.optString("error").takeIf { it.isNotBlank() && it != "null" },
            "output" to if (ok) null else output.take(3000)
        )
    }
}
