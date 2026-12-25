# LiveHub Android — product and architecture scope

## Product promise

A focused Android app for livestream WATCHING, RECORDING, DOWNLOADING, and MANAGING. Maglev is the application foundation and design reference; this fork is not intended to remain a general-purpose torrent and video downloader.

## Product decisions

- **Platform coverage:** target every platform supported by Streamlink, subject to plugin, authentication, and Android runtime compatibility.
- **WATCH:** internal browser for browsing platform pages; alternatively pass an extracted stream URL to the Android system chooser so the user selects an installed media player. No dedicated built-in video player.
- **RECORD:** raw MPEG-TS (`.ts`) output, with multiple concurrent recording jobs.
- **DOWNLOAD:** MP4 output when a valid remux is possible; offer both an in-app save flow and a browser-visible save flow.
- **MANAGE:** active job controls and a library for completed files, including open/play, share, rename, move, and delete.
- **Extraction:** Streamlink first; yt-dlp fallback only for eligible extraction/resolution failures.
- **Existing projects:** keep the Python CLI and livehub-core repositories separate.
- **License:** GPL-3.0 is acceptable; preserve upstream and third-party notices.

## Proposed architecture

| Responsibility | Foundation / implementation direction |
| --- | --- |
| UI, navigation, browser, preferences | Adapt Maglev's existing Expo / React Native application and design system. |
| Android lifecycle, player chooser, notifications, storage | Reuse and extend Maglev's Kotlin native module and foreground-service patterns. |
| Stream extraction | Introduce a provider-neutral interface backed by Streamlink, with yt-dlp fallback. |
| Live stream reading and output | Dedicated live-session pipeline; do not route live playlists through Maglev's on-demand downloader. |
| RECORD | Write raw TS to an isolated per-job temporary output, finalize safely, and preserve recoverable partial recordings. |
| DOWNLOAD | Capture to an isolated temporary output, validate codecs/container, remux to MP4 without re-encoding where possible; never label TS as MP4. |
| WATCH | Supply a playable stream URL to the Android ACTION_VIEW chooser; preserve headers/cookies where the chosen player can support them. |
| MANAGE | Integrate live jobs and saved outputs with durable job state, notifications, and file-management UI. |

## Reliability requirements

1. Each live job owns its process/session, temporary files, cancellation, and final output.
2. Concurrent jobs must not share writable partial files.
3. A yt-dlp fallback starts with a clean attempt output; it must not append to a failed Streamlink output.
4. Do not fall back after cancellation, permission denial, disk-full, or other local-device failures.
5. Retry transient network failures within a bounded policy before deciding whether fallback is appropriate.
6. Keep raw TS if MP4 remux is unsupported or fails; report the actual resulting format clearly.
7. Persist enough state to recover or clearly mark interrupted jobs after process death or reboot.
8. Surface the selected extraction engine and useful, privacy-safe diagnostics in job details.

## Implementation sequence

1. Rebrand app metadata and document the product boundary.
2. Map Maglev's existing browser, native bridge, foreground service, transfer database, storage, and muxer seams.
3. Define and test the live-session/extractor contract independently of the UI.
4. Integrate background live jobs and notifications.
5. Build WATCH, RECORD, and DOWNLOAD flows on the shared extraction layer.
6. Adapt MANAGE to live jobs and the saved-file library.
7. Run static checks, native builds, and device tests; only then claim platform/device support.

## Non-goals

- No dedicated built-in media player.
- No replacement of the existing Maglev visual design without a demonstrated need.
- No assumption that Maglev's ordinary HTTP or on-demand HLS/DASH downloader can record a live stream.
- No merging of the separate Python CLI or livehub-core repositories into this Android repository.
