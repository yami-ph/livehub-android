# LiveHub Android: Maglev Reuse Audit

Status: repository inspection only. No runtime integration has been implemented or device-tested.

## Executive decision

Keep Maglev's Expo/React Native application, navigation, visual system, internal browser, native storage/file actions, notification patterns, and selected media utilities. Do not carry forward BitTorrent as a LiveHub product feature.

LiveHub needs a separate livestream-session layer. It should integrate with the existing native app and file-management surfaces, but it must not pretend that Maglev's finite URL-download engine is already a livestream recorder.

## Reuse map

| LiveHub capability | Maglev foundation | Assessment |
|---|---|---|
| Internal browser | `MaglevBrowser` / native WebView | Reuse. It already reports found media and stream-sniff events with request metadata. |
| External player chooser | `EngineHost.openStream(url, mime, title)` | Reuse. It uses Android ACTION_VIEW and the system "Play with" chooser. |
| Saved-file management | Existing storage manager, SAF, file actions, open/share/move/delete flows | Reuse and adapt labels/categories for recordings and downloads. |
| Transfer notifications and UI patterns | Existing notification models and foreground-service patterns | Reuse concepts; do not reuse torrent-specific assumptions or notification copy unchanged. |
| MP4 finalization | `StreamMuxer.remux(...)` | Reuse as a candidate TS-to-MP4 remuxer. It only accepts compatible H.264/H.265 video with AAC or no audio and rejects unsafe timestamp jumps. Preserve the TS when remux fails. |
| Finite HLS/DASH downloads | Rust `http_dl/stream` pipeline | Reuse for supported finite streams, not continuous live capture. |
| Streamlink live extraction | No existing integration found in the inspected bridge | New integration required. |
| Raw TS recording | No existing continuous live TS writer/session API found in the inspected bridge | New integration required. |
| yt-dlp | Existing video-site extraction and download integration | Potential fallback candidate, but its current interface is video-site resolve/options/download workflow, not a confirmed generic live-recording backend. Validate live capabilities before relying on it. |

## Confirmed technical boundaries

### Existing stream downloader is finite

The Rust HLS parser explicitly returns `STREAM_LIVE` when a media playlist has no `#EXT-X-ENDLIST`. This is deliberate finite-download behavior. It must not be weakened casually: a continuously updating live playlist needs a separate session model with refresh, segment deduplication, discontinuity handling, cancellation, reconnect, and durable output.

### Existing MP4 remuxer is useful but conditional

The native Media3 remuxer can rewrap a single MPEG-TS file into MP4 without re-encoding. It accepts H.264/H.265 video and AAC audio (or no audio), checks timestamp discontinuities and truncation, and writes via a temporary output before promoting the completed file. If the stream is incompatible or remux fails, LiveHub must retain and label the original TS rather than produce a false `.mp4`.

### Existing foreground service is transfer-oriented

`MaglevTorrentService` is a shared foreground service driven by `EngineHost` transfer telemetry. Its manifest subtype currently describes user-started peer-to-peer BitTorrent transfers. It also contains Android 15 data-sync timeout handling. It is not yet a validated long-running livestream recording service.

Before using it for LiveHub sessions, split generic transfer/session lifecycle from torrent-specific state and review Android foreground-service types, permissions, timeout behavior, start restrictions, notifications, wake locks, and Android 16 behavior. Do not use `specialUse` merely to bypass data-sync limits; the declared use case must be accurate and policy-compliant.

## Proposed LiveHub architecture

1. **App/UI layer:** retain Maglev's navigation, design system, browser, and management screens; remove torrent product flows after dependency mapping.
2. **Live session contract:** introduce a platform-neutral session model for WATCH, RECORD, and DOWNLOAD. Track source URL, extractor, selected quality, state, bytes, elapsed time, output path, error, and cancellation.
3. **Extractor layer:** Streamlink is the primary live platform extractor. yt-dlp may be used only as a tested fallback for eligible extraction failures. Both feed the same session contract.
4. **Native Android session host:** own long-running sessions independently of the React Native JS lifecycle; persist job metadata; expose start/stop/status/events; manage notifications and storage.
5. **WATCH:** request a playable stream from the extractor, then either load a suitable URL in the internal browser or call the existing Android player chooser. No built-in video player.
6. **RECORD:** write the extractor's MPEG-TS output to an isolated, durable `.ts` file. Support multiple independent sessions and graceful stop/reconnect behavior.
7. **DOWNLOAD:** obtain a finite or completed media output, validate it, remux to MP4 when compatible, and retain TS or another truthful extension when not.
8. **MANAGE:** present sessions and completed files in one LiveHub-oriented management surface, reusing Maglev's file actions where appropriate.

## Blocking investigations before implementation

- Choose and prove an Android-compatible Streamlink runtime for supported ABIs. Validate Python/runtime packaging, Streamlink dependencies and plugins, process lifecycle, app size, updates, and licensing.
- Establish whether Streamlink should run in-process, in a dedicated Android process, or behind a Kotlin-owned worker/service. Do not assume the existing yt-dlp runtime can host Python Streamlink.
- Validate concurrent live sessions, memory use, reconnect behavior, process death, and notification actions on a physical Android device.
- Define a compliant foreground-service strategy for user-started, potentially multi-hour live recording on current Android versions. A data-sync service has a six-hour-per-24-hour background limit for apps targeting Android 15+; service types and exemptions must be selected based on the actual use case.
- Inspect all torrent-specific UI, database, Rust JNI, boot receiver, share-intent, notification, and settings dependencies before removing them.
- Remove stale Maglev branding and torrent intent filters only after confirming no retained app flow depends on them. The current app config still contains a Maglev privacy URL and torrent/magnet intent filters.

## Explicit non-goals

- No built-in media player.
- No BitTorrent client or torrent management as a LiveHub feature.
- No claim that all Streamlink platforms work until runtime, plugins, authentication, and device tests demonstrate compatibility.
- No automatic re-encoding just to force an incompatible stream into MP4.
- No merge with the separate LiveHub Python CLI or livehub-core repositories.
