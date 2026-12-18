package com.maglev.engine.videosites

import android.content.Context
import com.yausername.youtubedl_android.YoutubeDL
import com.yausername.youtubedl_android.YoutubeDLRequest
import java.io.File
import java.util.concurrent.TimeUnit

/**
 * Read-only proof that the CPython executable shipped by youtubedl-android can run independently
 * of yt-dlp, using the same Python home and environment as YoutubeDL.execute().
 *
 * This deliberately does not install packages, alter the runtime archive, or touch yt-dlp's
 * updater. It is a diagnostic gate, not the Streamlink integration.
 */
object PythonRuntimeProbe {
    private const val TIMEOUT_SECONDS = 30L

    fun run(context: Context): Map<String, Any?> {
        val app = context.applicationContext
        YtDlpInstall.recover(app)
        YoutubeDL.init(app)

        val base = File(app.noBackupFilesDir, YoutubeDL.baseName)
        val pythonHome = File(File(base, "packages"), "python")
        val usr = File(pythonHome, "usr")
        val python = File(app.applicationInfo.nativeLibraryDir, "libpython.so")
        val ffmpegLib = File(File(File(base, "packages"), "ffmpeg"), "usr/lib")
        val aria2Lib = File(File(File(base, "packages"), "aria2c"), "usr/lib")
        val pythonLib = File(usr, "lib")
        val certFile = File(usr, "etc/tls/cert.pem")

        val missing = listOf(
            "interpreter" to python,
            "python home" to usr,
            "Python library directory" to pythonLib,
            "CA certificate bundle" to certFile,
        ).filter { !it.second.exists() }.map { it.first }

        if (missing.isNotEmpty()) {
            return mapOf(
                "ok" to false,
                "stage" to "layout",
                "message" to "Missing runtime files: ${missing.joinToString()}",
                "pythonPath" to python.absolutePath,
                "pythonHome" to usr.absolutePath,
            )
        }

        val script = """
import json, ssl, sys
print(json.dumps({
    "python": sys.version.split()[0],
    "executable": sys.executable,
    "prefix": sys.prefix,
    "ssl": ssl.OPENSSL_VERSION,
    "sitePackages": [p for p in sys.path if "site-packages" in p]
}))
""".trimIndent()

        val process = try {
            ProcessBuilder(python.absolutePath, "-c", script)
                .redirectErrorStream(true)
                .apply {
                    environment()["PYTHONHOME"] = usr.absolutePath
                    environment()["LD_LIBRARY_PATH"] = listOf(pythonLib, ffmpegLib, aria2Lib)
                        .filter { it.isDirectory }
                        .joinToString(File.pathSeparator)
                    environment()["SSL_CERT_FILE"] = certFile.absolutePath
                    environment()["HOME"] = usr.absolutePath
                    environment()["TMPDIR"] = app.cacheDir.absolutePath
                    environment()["PATH"] = System.getenv("PATH").orEmpty() + File.pathSeparator + app.applicationInfo.nativeLibraryDir
                }
                .start()
        } catch (t: Throwable) {
            return mapOf(
                "ok" to false,
                "stage" to "start-python",
                "message" to (t.message ?: t.javaClass.simpleName),
            )
        }

        val finished = try {
            process.waitFor(TIMEOUT_SECONDS, TimeUnit.SECONDS)
        } catch (t: InterruptedException) {
            Thread.currentThread().interrupt()
            process.destroyForcibly()
            return mapOf("ok" to false, "stage" to "wait-python", "message" to "Interrupted")
        }

        if (!finished) {
            process.destroyForcibly()
            return mapOf("ok" to false, "stage" to "python-timeout", "message" to "CPython did not finish within ${TIMEOUT_SECONDS}s")
        }

        val output = process.inputStream.bufferedReader().use { it.readText() }.trim()
        val pythonOk = process.exitValue() == 0 && output.contains("\"python\"") && output.contains("\"ssl\"")
        if (!pythonOk) {
            return mapOf(
                "ok" to false,
                "stage" to "python-execution",
                "exitCode" to process.exitValue(),
                "output" to output.take(2000),
            )
        }

        val ytDlp = try {
            val result = YoutubeDL.execute(YoutubeDLRequest(emptyList<String>()).addOption("--version"))
            mapOf("ok" to (result.exitCode == 0), "version" to result.out.trim(), "stderr" to result.err.take(1000))
        } catch (t: Throwable) {
            mapOf("ok" to false, "error" to (t.message ?: t.javaClass.simpleName))
        }

        val ytOk = ytDlp["ok"] == true
        return mapOf(
            "ok" to (pythonOk && ytOk),
            "stage" to if (ytOk) "complete" else "yt-dlp-regression",
            "python" to output,
            "ytDlp" to ytDlp,
            "pythonHome" to usr.absolutePath,
        )
    }
}
