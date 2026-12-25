# LiveHub Android runtime feasibility

Status: investigation in progress. No Streamlink Android runtime or live-session workflow is implemented by this note.

## Findings

### 1. Streamlink can plausibly run in an embedded Android Python runtime

The current Streamlink release line requires Python 3.10+ and its runtime dependencies include:

- Pure-Python packages: certifi, isodate, pycountry, PySocks, requests, trio, trio-websocket, urllib3, websocket-client.
- Native-extension packages that need Android-compatible builds: `lxml` and `pycryptodome`.
- Streamlink's current `pyproject.toml` declares `trio >=0.22` for Python 3.12, `lxml >=5,<8`, and `pycryptodome >=3.4.3,<5`. The existing Maglev runtime check requires the `Cryptodome` namespace (normally provided by `pycryptodomex`), while Streamlink declares `pycryptodome` (the `Crypto` namespace). Treat these as distinct import/package requirements; do not assume the bundled `Cryptodome` satisfies Streamlink's `Crypto` imports.
- Optional FFmpeg for cases where separate audio/video streams must be muxed.

The Streamlink wheel itself is platform-independent, but that does not make its full dependency tree platform-independent. The native extensions are the main packaging risk. The dependency list should be pinned to a tested Streamlink release in the eventual POC rather than tracking `master`.

### 2. Maglev already ships a Python runtime through yt-dlp — investigate reuse before adding Chaquopy

The Android module depends on `io.github.junkfood02.youtubedl-android:library:0.18.1`. Maglev's `withSizeReduction` config plugin explicitly finds and rewrites the dependency's `libpython.zip.so` during native-library merge. This confirms that the app already packages an embedded Python runtime, not merely a Java wrapper around a remote yt-dlp service.

This changes the preferred investigation order: first determine whether the existing runtime can safely host Streamlink as a second Python application. Inspect the library's initialization, interpreter version, Python home/site-packages layout, subprocess invocation, package update model, and license/redistribution terms. Determine whether dependencies can be installed or bundled without modifying yt-dlp's own files or creating conflicting package versions.

The runtime is not automatically a general-purpose Python SDK. It is tailored to launch yt-dlp, and Maglev's build-time Python-zip slimming script deliberately removes files. The exact library source now confirms:

- `YoutubeDL.init(context)` extracts `libpython.zip.so` to `noBackupFilesDir/youtubedl-android/packages/python`; its Python home is that directory's `usr` subdirectory.
- The interpreter executable is `applicationInfo.nativeLibraryDir/libpython.so`. `YoutubeDL.execute` launches it with `ProcessBuilder`, followed by the standalone yt-dlp zip, and sets `PYTHONHOME`, `LD_LIBRARY_PATH`, `SSL_CERT_FILE`, `HOME`, and `TMPDIR`.
- The bundled interpreter is CPython 3.12 (also stated by Maglev's slimming script). The wrapper's interpreter paths and environment fields are private, so a separate Streamlink launcher would need a small, explicit runtime adapter rather than reaching into the wrapper's private state.
- The slimming script removes interactive modules, curses/readline/dbm, test modules and other files; its required-entry checks currently protect yt-dlp imports, not Streamlink. It explicitly requires `Cryptodome`, but does not currently assert the presence of Streamlink or its Python dependencies.
- The youtubedl-android project documents adding Python packages by placing them under `/usr/lib/python3.x/site-packages/` in the runtime zip. This is evidence the archive is extensible, not proof that every Streamlink dependency works on Android.

This is a materially better starting point than introducing another runtime. A POC should initialize the existing library first, derive the runtime paths from the documented on-disk layout, and launch a separate Python entry point with an isolated process ID and environment. Do not invoke Streamlink through yt-dlp's mutable script path or share its update/rollback file. Do not modify the existing runtime archive or slimming rules until baseline yt-dlp tests pass.

Chaquopy 17.2 remains a fallback candidate if the existing interpreter cannot safely host Streamlink. Chaquopy documents Python 3.10–3.15, Android Gradle Plugin 7.3–9.5, and Android API 24+ with arm64-v8a support. Its plugin can be used in the application module or one Android library module, but only one module in the app. It still requires a real dependency-wheel compatibility proof; do not package two Python runtimes without a demonstrated need.

### 3. Maglev already has useful background-job patterns, but its service is not generic

The existing `VideoWork` / `VideoJobs` implementation persists jobs as atomic JSON files, resumes work after process restart, and reports progress through notifications. This is a useful reference for LiveHub's job persistence and recovery.

However, `MaglevTorrentService` and `EngineHost` are designed around the Rust transfer engine. The service's watchdog checks the torrent engine and video-download work; its foreground notification and lock decisions consume torrent-oriented transfer summaries. A live session must not be represented as a fake torrent or ordinary finite video download.

The service also selects Android's `specialUse` foreground-service type and explicitly notes that Google Play requires a written justification. LiveHub must define a truthful service subtype and policy for its distribution channel. Do not assume specialUse is automatically accepted by Play.

### 4. Existing yt-dlp support is a fallback building block, not proof of live recording

The native module already includes `io.github.junkfood02.youtubedl-android:library:0.18.1`, and Maglev's `VideoWork` / `VideoJobs` persists background video extraction jobs. This can be investigated as a fallback for eligible URLs.

It has not yet been verified that the current wrapper exposes a continuous live-stream output suitable for recording raw TS, or that it can provide the same stream contract as Streamlink. Keep fallback capability behind an adapter and test it separately.

### 5. Existing muxer is a post-processing candidate

`StreamMuxer` uses Media3 extractors and `Mp4Muxer` to remux supported completed media without re-encoding. Its own compatibility checks limit single-TS MP4 rewrapping to H.264/H.265 video and AAC audio (or no audio). Unsupported or discontinuous streams should remain TS.

For LiveHub, run remux only after the recording/download is complete and closed. Never remux a file while the recorder is still writing it. Validate the resulting MP4 before presenting it as MP4.

## Proposed implementation boundary

Create a LiveHub live-session abstraction independent of Maglev's torrent state:

- `LiveSessionRequest`: source URL, action (watch/record/download), quality, destination, and optional site credentials/cookies.
- `LiveEngine`: resolve, enumerate qualities, start, stop, and emit structured progress/errors.
- `StreamlinkEngine`: primary implementation backed by the embedded Python runtime.
- `YtDlpEngine`: optional fallback only for supported extraction cases.
- `LiveSessionService`: Android foreground service owning active sessions, wake locks, notification actions, and process-death recovery.
- `LiveSessionStore`: durable per-session state with atomic writes and safe restart reconciliation.
- Shared output contract: WATCH gets a playable stream endpoint or resolved URL; RECORD writes raw MPEG-TS; DOWNLOAD finalizes and validates MP4 where possible.

The existing UI should call this boundary through the Expo module. Do not couple React screens directly to Python, Rust JNI, or Android service internals.

## Proof-of-concept gates

1. Add a read-only/runtime diagnostic that initializes yt-dlp, reports the CPython version and resolved runtime paths, and confirms the existing yt-dlp version command still succeeds.
2. Prove a separate `libpython.so` process can import a tiny standalone Python script using the same `PYTHONHOME` and library environment, without calling yt-dlp or changing its installed script.
3. Package Streamlink and its pure-Python dependencies in a separate site-packages payload; test import resolution without modifying the current runtime zip first.
4. Resolve the native dependency question on ARM64: test whether the required `lxml` and `pycryptodomex` modules can be built/loaded from Android-compatible binaries and whether the existing runtime already supplies compatible native modules. Do not assume desktop wheels will work.
5. Run a local HTTP test stream through Streamlink and verify continuous byte output, cancellation, and clean process shutdown.
6. Test one HLS live source and one platform plugin source on Android; record actual compatibility, not assumptions.
7. Verify simultaneous sessions, app backgrounding, screen-off behavior, process death, notification stop/resume, and Android 16 restrictions.
8. Verify TS integrity and Media3 remux/validation on representative H.264/AAC and unsupported codec samples.
9. Only if the embedded runtime fails a documented gate, evaluate Chaquopy or another runtime as a separate fallback.

## Decision

The first POC target is the existing youtubedl-android CPython 3.12 runtime, not Chaquopy. Its library source proves that it is launched as a normal executable process with an explicit Python home and environment, and its runtime zip has a documented site-packages location. This gives LiveHub a credible path to run Streamlink beside yt-dlp without shipping a second interpreter.

No production runtime changes are authorized by this investigation. Build the POC as a separate experimental module/branch, preserve the current yt-dlp updater and runtime untouched, and require device-level ARM64 import and local-stream tests before changing the main app. Chaquopy remains a fallback only if the embedded runtime cannot meet the proof gates. Continue using Maglev's UI, browser, storage, notifications, and file-management work where their boundaries are genuinely reusable.
