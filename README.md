# LiveHub

**A dedicated Android app for watching, recording, downloading, and managing livestreams.**

LiveHub is being built on the open-source [Maglev](https://github.com/Kaos599/Maglev) Android app foundation. It keeps the parts of Maglev that make a strong mobile app—its interface, internal browser, Android integration, background work, and file-management foundations—while focusing the product on livestreams.

> **Development status:** Early development. The repository is being adapted; the workflows below describe the intended product, not a claim that every feature is already implemented.

## Product scope

| Area | Intended behavior |
| --- | --- |
| **WATCH** | Open a platform page in LiveHub's internal browser, or hand the extracted live stream to a compatible player installed on the device. LiveHub will not include its own dedicated video player. |
| **RECORD** | Capture a livestream as a raw `.ts` file. Support multiple recording jobs at the same time, subject to device and network limits. |
| **DOWNLOAD** | Save a livestream as an `.mp4` file when its codecs and container can be safely muxed. The app is intended to offer both an in-app workflow and a browser-visible save workflow. |
| **MANAGE** | View and control active jobs; browse completed recordings and downloads; open, share, rename, move, and delete saved files. |

## Stream support

The target is **all platforms supported by Streamlink**, subject to each platform's current plugin behavior, authentication requirements, and Android compatibility.

The planned extraction order is:

1. **Streamlink** as the primary live-stream resolver and reader.
2. **yt-dlp** as an automatic fallback when Streamlink cannot resolve or access a stream and the failure is eligible for fallback.

A fallback attempt must not overwrite or corrupt data from the first attempt. Cancellation, storage failures, and permission errors are not extraction failures and must not trigger an alternate engine.

## Engineering direction

- Preserve and adapt Maglev's existing UI and navigation rather than replacing it with a new design.
- Reuse its internal browser, Android native integration, background-service and notification patterns, transfer-management UI, storage access, and media muxing where they fit.
- Add a dedicated live-stream engine boundary. Ordinary file downloads and on-demand HLS/DASH downloads are not substitutes for a live recorder.
- Keep WATCH, RECORD, and DOWNLOAD on a shared extraction layer, with separate output and lifecycle policies.
- Preserve source license notices and comply with GPL-3.0 and the licenses of bundled dependencies.

## Repository

- **Android app:** this repository, `yami-ph/livehub-android`
- **Upstream UI and app foundation:** [Kaos599/Maglev](https://github.com/Kaos599/Maglev)
- **Existing command-line project:** [yami-ph/livehub](https://github.com/yami-ph/livehub) — a separate Termux/Python tool; it is not being merged into this Android app.
- **Shared core project:** [yami-ph/livehub-core](https://github.com/yami-ph/livehub-core) — remains a separate repository.

## Build

LiveHub currently inherits Maglev's Expo/React Native and custom Android native-module build system. Build instructions and required native artifacts will be updated as the fork is adapted and verified.

The upstream foundation uses Node 22, the Android SDK, and a development build (not Expo Go). See the upstream [build instructions](https://github.com/Kaos599/Maglev#building-from-source) while this repository's build setup is being adapted.

## License

GPL-3.0. See [LICENSE](LICENSE) and retain all applicable third-party notices.
