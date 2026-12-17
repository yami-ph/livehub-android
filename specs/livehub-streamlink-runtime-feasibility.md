# LiveHub Android runtime feasibility

Status: investigation in progress. No Streamlink Android runtime or live-session workflow is implemented by this note.

## Findings

### 1. Streamlink can plausibly run in an embedded Android Python runtime

The current Streamlink release line requires Python 3.10+ and its runtime dependencies include:

- Pure-Python packages: certifi, isodate, pycountry, PySocks, requests, trio, trio-websocket, urllib3, websocket-client.
- Native-extension packages that need Android-compatible builds: lxml and pycryptodomex (Streamlink documents pycryptodome as its crypto dependency).
- Optional FFmpeg for cases where separate audio/video streams must be muxed.

The Streamlink wheel itself is platform-independent, but that does not make its full dependency tree platform-independent. The native extensions are the main packaging risk.

### 2. Maglev already ships a Python runtime through yt-dlp — investigate reuse before adding Chaquopy

The Android module depends on `io.github.junkfood02.youtubedl-android:library:0.18.1`. Maglev's `withSizeReduction` config plugin explicitly finds and rewrites the dependency's `libpython.zip.so` during native-library merge. This confirms that the app already packages an embedded Python runtime, not merely a Java wrapper around a remote yt-dlp service.

This changes the preferred investigation order: first determine whether the existing runtime can safely host Streamlink as a second Python application. Inspect the library's initialization, interpreter version, Python home/site-packages layout, subprocess invocation, package update model, and license/redistribution terms. Determine whether dependencies can be installed or bundled without modifying yt-dlp's own files or creating conflicting package versions.

The runtime is not automatically a general-purpose Python SDK. It may be tailored to yt-dlp, and Maglev's build-time Python-zip slimming script deliberately removes files. Confirm that Streamlink and its dependencies survive that slimming step and can be imported at runtime. Never modify the embedded runtime until the original yt-dlp functionality has regression coverage.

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

1. Confirm generated Expo Gradle/AGP versions and Chaquopy plugin compatibility.
2. Build an ARM64-only runtime proof with Streamlink and all required dependencies imported.
3. Run a local HTTP test stream through Streamlink and verify continuous byte output, cancellation, and clean process shutdown.
4. Test one HLS live source and one platform plugin source on Android; record actual compatibility, not assumptions.
5. Verify multiple simultaneous sessions, app backgrounding, screen-off behavior, process death, notification stop/resume, and Android 16 restrictions.
6. Verify TS integrity and Media3 remux/validation on representative H.264/AAC and unsupported codec samples.
7. Only then choose whether the embedded Python runtime ships in the main app or as a separately updated runtime component.

## Decision

Proceed with a small Chaquopy + Streamlink proof of concept on a separate experimental branch or isolated module. Keep the production feature branch free of runtime plugin changes until dependency and device tests pass. Continue using Maglev's UI, browser, storage, notifications, and file-management work where their boundaries are genuinely reusable.
