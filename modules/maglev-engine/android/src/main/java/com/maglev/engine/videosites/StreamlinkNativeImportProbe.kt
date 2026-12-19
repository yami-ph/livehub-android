package com.maglev.engine.videosites

import android.content.Context
import android.os.Build
import com.yausername.youtubedl_android.YoutubeDL
import com.yausername.youtubedl_android.YoutubeDLRequest
import java.io.File
import java.util.concurrent.TimeUnit
import java.util.zip.ZipInputStream
import org.json.JSONObject

/** Tests native extensions in a private directory against the app's existing embedded CPython. */
object StreamlinkNativeImportProbe {
    private const val TIMEOUT_SECONDS = 40L

    fun run(context: Context): Map<String, Any?> {
        val app = context.applicationContext
        YtDlpInstall.recover(app)
        YoutubeDL.init(app)
        val abi = Build.SUPPORTED_ABIS.firstOrNull { it == "arm64-v8a" || it == "armeabi-v7a" }
            ?: return mapOf("ok" to false, "stage" to "abi", "message" to "No supported ARM ABI")
        val base = File(app.noBackupFilesDir, YoutubeDL.baseName)
        val usr = File(File(base, "packages"), "python/usr")
        val python = File(app.applicationInfo.nativeLibraryDir, "libpython.so")
        val pythonLib = File(usr, "lib")
        val ffmpeg = File(File(File(base, "packages"), "ffmpeg"), "usr/lib")
        val aria2 = File(File(File(base, "packages"), "aria2c"), "usr/lib")
        val cert = File(usr, "etc/tls/cert.pem")
        val missing = listOf("interpreter" to python, "Python home" to usr,
            "Python library" to pythonLib, "CA bundle" to cert)
            .filter { !it.second.exists() }.map { it.first }
        if (missing.isNotEmpty()) return mapOf("ok" to false, "stage" to "runtime-layout",
            "message" to "Missing runtime files: " + missing.joinToString())

        val probeDir = File(File(app.noBackupFilesDir, "streamlink-native-probe"), abi)
        val marker = File(probeDir, ".complete")
        if (!marker.isFile) {
            probeDir.deleteRecursively()
            if (!probeDir.mkdirs()) return mapOf("ok" to false, "stage" to "extract",
                "message" to "Cannot create isolated probe directory")
            try {
                app.assets.open("streamlink-native-probe/$abi.zip").use { raw ->
                    ZipInputStream(raw).use { zip ->
                        while (true) {
                            val entry = zip.nextEntry ?: break
                            val target = File(probeDir, entry.name)
                            if (!target.canonicalPath.startsWith(probeDir.canonicalPath + File.separator))
                                throw SecurityException("Unsafe path in native probe archive")
                            if (entry.isDirectory) target.mkdirs() else {
                                target.parentFile?.mkdirs()
                                target.outputStream().use { out -> zip.copyTo(out) }
                            }
                            zip.closeEntry()
                        }
                    }
                }
                marker.writeText("ok")
            } catch (t: Throwable) {
                probeDir.deleteRecursively()
                return mapOf("ok" to false, "stage" to "extract",
                    "message" to (t.message ?: t.javaClass.simpleName))
            }
        }

        val script = """
import importlib, json, os, pathlib, sys
root = pathlib.Path(os.environ["LIVEHUB_NATIVE_PROBE_PATH"]).resolve()
sys.path.insert(0, str(root))
checks = {"lxml": "lxml.etree", "pycryptodome": "Crypto.Cipher.AES", "cffi": "_cffi_backend"}
results = {}
for label, name in checks.items():
    try:
        module = importlib.import_module(name)
        path = pathlib.Path(module.__file__).resolve()
        results[label] = {"ok": path.is_relative_to(root), "path": str(path),
                          "error": None if path.is_relative_to(root) else "Loaded outside isolated probe directory"}
    except Exception as exc:
        results[label] = {"ok": False, "error": (type(exc).__name__ + ": " + str(exc))[:400]}
print(json.dumps({"python": sys.version.split()[0], "modules": results}))
""".trimIndent()
        val process = try {
            ProcessBuilder(python.absolutePath, "-c", script).redirectErrorStream(true).apply {
                environment()["PYTHONHOME"] = usr.absolutePath
                environment()["LD_LIBRARY_PATH"] = listOf(pythonLib, ffmpeg, aria2)
                    .filter { it.isDirectory }.joinToString(File.pathSeparator)
                environment()["SSL_CERT_FILE"] = cert.absolutePath
                environment()["HOME"] = usr.absolutePath
                environment()["TMPDIR"] = app.cacheDir.absolutePath
                environment()["LIVEHUB_NATIVE_PROBE_PATH"] = probeDir.absolutePath
                environment()["PATH"] = System.getenv("PATH").orEmpty() + File.pathSeparator + app.applicationInfo.nativeLibraryDir
            }.start()
        } catch (t: Throwable) {
            return mapOf("ok" to false, "stage" to "start-python",
                "message" to (t.message ?: t.javaClass.simpleName))
        }
        val finished = try { process.waitFor(TIMEOUT_SECONDS, TimeUnit.SECONDS) }
        catch (t: InterruptedException) {
            Thread.currentThread().interrupt()
            process.destroyForcibly()
            return mapOf("ok" to false, "stage" to "wait-python", "message" to "Interrupted")
        }
        if (!finished) {
            process.destroyForcibly()
            return mapOf("ok" to false, "stage" to "python-timeout", "message" to "Native import test timed out")
        }
        val output = process.inputStream.bufferedReader().use { it.readText() }.trim()
        if (process.exitValue() != 0) return mapOf("ok" to false, "stage" to "native-import",
            "exitCode" to process.exitValue(), "output" to output.take(3000))
        val json = try { JSONObject(output) } catch (t: Throwable) {
            return mapOf("ok" to false, "stage" to "python-output",
                "message" to (t.message ?: "Invalid JSON"), "output" to output.take(3000))
        }
        val raw = json.optJSONObject("modules") ?: JSONObject()
        val modules = linkedMapOf<String, Map<String, Any?>>()
        val keys = raw.keys()
        while (keys.hasNext()) {
            val key = keys.next()
            val item = raw.optJSONObject(key) ?: JSONObject()
            modules[key] = buildMap {
                put("ok", item.optBoolean("ok", false))
                if (item.has("path")) put("path", item.optString("path"))
                if (item.has("error")) put("error", item.optString("error"))
            }
        }
        val ytDlp = try {
            val result = YoutubeDL.execute(YoutubeDLRequest(emptyList<String>()).addOption("--version"))
            mapOf("ok" to (result.exitCode == 0), "version" to result.out.trim())
        } catch (t: Throwable) {
            mapOf("ok" to false, "error" to (t.message ?: t.javaClass.simpleName))
        }
        val importsOk = modules.size == 3 && modules.values.all { it["ok"] == true }
        val ytOk = ytDlp["ok"] == true
        return mapOf("ok" to (importsOk && ytOk),
            "stage" to when { !importsOk -> "native-import"; !ytOk -> "yt-dlp-regression"; else -> "complete" },
            "abi" to abi, "python" to json.optString("python"), "modules" to modules,
            "ytDlpBaseline" to ytDlp, "probePath" to probeDir.absolutePath)
    }
}
