//! A small, line based reader for HLS playlists (RFC 8216). No crate: the format is a list of tags and links.
//!
//! What it refuses:
//! - `STREAM_PROTECTED`: any `#EXT-X-KEY` that is not `METHOD=NONE` or plain `METHOD=AES-128` (`SAMPLE-AES`,
//!   `SAMPLE-AES-CTR`, a `KEYFORMAT` other than `identity`, a key link that is not http(s)).
//! - `STREAM_LIVE`: a media playlist without `#EXT-X-ENDLIST`.
//! - `STREAM_UNSUPPORTED`: more than 20,000 segments, no segments, an invalid `IV`, `#EXT-X-I-FRAMES-ONLY`, a
//!   `#EXT-X-BYTERANGE` with no offset and nothing before it.
//!
//! A key link is only resolved here; it is never fetched by the parser.

use super::{is_http, resolve_url, MediaPlan, SegKey, Segment, StreamError, MAX_SEGMENTS};

/// One `#EXT-X-STREAM-INF` entry of a master playlist.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Variant {
    /// Position among the stream entries (the id is `v<index>`).
    pub index: usize,
    pub uri: String,
    pub bandwidth: u64,
    pub avg_bandwidth: Option<u64>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub codecs: Option<String>,
    pub audio_group: Option<String>,
}

/// One `#EXT-X-MEDIA:TYPE=AUDIO` entry.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AudioEntry {
    /// Position among the audio entries (the id is `a<index>`).
    pub index: usize,
    pub group: String,
    pub name: Option<String>,
    pub lang: Option<String>,
    /// `None` when the audio is inside the video segments.
    pub uri: Option<String>,
    pub default: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Master {
    pub variants: Vec<Variant>,
    pub audio: Vec<AudioEntry>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Doc {
    Master(Master),
    Media(MediaPlan),
}

/// One parsed live media-playlist snapshot. The media sequence is the stable identity of its first segment;
/// callers use it to ignore segments already written when a sliding playlist is polled again.
#[derive(Debug, Clone, PartialEq)]
pub struct LiveMediaSnapshot {
    pub media_sequence: u64,
    pub target_duration_sec: Option<f64>,
    /// True once the publisher has marked the media playlist complete with `#EXT-X-ENDLIST`.
    pub end_list: bool,
    pub plan: MediaPlan,
}

/// Tracks which media-sequence numbers have already been accepted from successive live snapshots.
/// A sliding playlist may repeat older segments; those are ignored, while a forward gap is reported so a
/// recorder can stop rather than silently produce an incomplete file.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct LiveSequenceTracker {
    next_sequence: Option<u64>,
}

impl LiveSequenceTracker {
    /// Restores the next media sequence from a live recording's sidecar. This is absent for a new recording and for older sidecars; in those cases the first snapshot establishes the start.
    pub fn from_next_sequence(next_sequence: Option<u64>) -> Self {
        Self { next_sequence }
    }

    /// Accepts the not-yet-seen tail of a snapshot in playlist order. The first snapshot may begin at any sequence.
    pub fn accept(&mut self, snapshot: &LiveMediaSnapshot) -> Result<Vec<(u64, Segment)>, StreamError> {
        let first = snapshot.media_sequence;
        let mut accepted = Vec::new();
        // An empty playlist has no media identity to checkpoint yet. Do not pin the tracker to the
        // default sequence (often zero) before the publisher announces its first actual segment.
        if self.next_sequence.is_none() && snapshot.plan.segments.is_empty() {
            return Ok(accepted);
        }
        let mut expected = self.next_sequence.unwrap_or(first);
        for (index, segment) in snapshot.plan.segments.iter().enumerate() {
            let sequence = first.checked_add(index as u64).ok_or(StreamError::Unsupported)?;
            if sequence < expected { continue; }
            if sequence > expected { return Err(StreamError::Live); }
            accepted.push((sequence, segment.clone()));
            expected = expected.checked_add(1).ok_or(StreamError::Unsupported)?;
        }
        if self.next_sequence.is_none() || !accepted.is_empty() { self.next_sequence = Some(expected); }
        Ok(accepted)
    }

    /// The next media sequence expected from a later snapshot.
    pub fn next_sequence(&self) -> Option<u64> { self.next_sequence }
}

/// `KEY=value,KEY="quoted, value"` into upper-case keys and unquoted values. A comma inside quotes stays.
pub fn parse_attrs(s: &str) -> Vec<(String, String)> {
    let b: Vec<char> = s.chars().collect();
    let mut out = Vec::new();
    let mut i = 0;
    while i < b.len() {
        while i < b.len() && (b[i] == ',' || b[i].is_whitespace()) {
            i += 1;
        }
        let ks = i;
        while i < b.len() && b[i] != '=' && b[i] != ',' {
            i += 1;
        }
        let key: String = b[ks..i].iter().collect();
        if i >= b.len() || b[i] != '=' {
            if !key.trim().is_empty() {
                out.push((key.trim().to_ascii_uppercase(), String::new()));
            }
            continue;
        }
        i += 1;
        let val: String;
        if i < b.len() && b[i] == '"' {
            i += 1;
            let vs = i;
            while i < b.len() && b[i] != '"' {
                i += 1;
            }
            val = b[vs..i].iter().collect();
            if i < b.len() {
                i += 1;
            }
        } else {
            let vs = i;
            while i < b.len() && b[i] != ',' {
                i += 1;
            }
            val = b[vs..i].iter().collect::<String>().trim().to_string();
        }
        out.push((key.trim().to_ascii_uppercase(), val));
    }
    out
}

fn attr<'a>(attrs: &'a [(String, String)], key: &str) -> Option<&'a str> {
    attrs.iter().find(|(k, _)| k == key).map(|(_, v)| v.as_str())
}

/// `0x...` of up to 32 hex digits as a 16 byte big-endian IV.
pub fn parse_iv(s: &str) -> Option<[u8; 16]> {
    let h = s.trim().strip_prefix("0x").or_else(|| s.trim().strip_prefix("0X"))?;
    if h.is_empty() || h.len() > 32 || !h.chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    Some(u128::from_str_radix(h, 16).ok()?.to_be_bytes())
}

/// The IV of a segment with no `IV` attribute: its media sequence number as a 128-bit big-endian integer.
pub fn iv_from_sequence(seq: u64) -> [u8; 16] {
    (seq as u128).to_be_bytes()
}

/// `len` or `len@offset`.
fn parse_byterange(s: &str) -> Option<(u64, Option<u64>)> {
    match s.trim().split_once('@') {
        Some((l, o)) => Some((l.trim().parse().ok()?, Some(o.trim().parse().ok()?))),
        None => Some((s.trim().parse().ok()?, None)),
    }
}

#[derive(Clone)]
struct KeyState {
    uri: String,
    iv: Option<[u8; 16]>,
}

/// `Ok(None)` is `METHOD=NONE`.
fn parse_key(attrs: &[(String, String)], base: &str) -> Result<Option<KeyState>, StreamError> {
    match attr(attrs, "METHOD") {
        Some("NONE") => Ok(None),
        Some("AES-128") => {
            if let Some(kf) = attr(attrs, "KEYFORMAT") {
                if !kf.eq_ignore_ascii_case("identity") {
                    return Err(StreamError::Protected);
                }
            }
            let raw = attr(attrs, "URI").ok_or(StreamError::Unsupported)?;
            let abs = resolve_url(base, raw).ok_or(StreamError::Unsupported)?;
            if !is_http(&abs) {
                return Err(StreamError::Protected);
            }
            let iv = match attr(attrs, "IV") {
                Some(v) => Some(parse_iv(v).ok_or(StreamError::Unsupported)?),
                None => None,
            };
            Ok(Some(KeyState { uri: abs, iv }))
        }
        // SAMPLE-AES, SAMPLE-AES-CTR and anything we don't know.
        Some(_) => Err(StreamError::Protected),
        None => Err(StreamError::Unsupported),
    }
}

fn is_fmp4_name(url: &str) -> bool {
    let path = url.split(['?', '#']).next().unwrap_or("").to_ascii_lowercase();
    [".m4s", ".mp4", ".m4a", ".m4v", ".cmfv", ".cmfa", ".cmf"].iter().any(|e| path.ends_with(e))
}

fn data_lines(text: &str) -> Vec<&str> {
    text.trim_start_matches('\u{feff}').lines().map(str::trim).filter(|l| !l.is_empty()).collect()
}

/// Parses one snapshot of a live media playlist. Unlike `parse`, this accepts a playlist without ENDLIST.
/// The returned segments are only those visible in this snapshot; callers must poll again and deduplicate them.
/// This parser does not itself implement continuous recording.
pub fn parse_live_snapshot(text: &str, base: &str) -> Result<LiveMediaSnapshot, StreamError> {
    let lines = data_lines(text);
    if lines.first().map(|l| l.starts_with("#EXTM3U")) != Some(true)
        || lines.iter().any(|l| l.starts_with("#EXT-X-STREAM-INF"))
    {
        return Err(StreamError::Unsupported);
    }
    let media_sequence = lines.iter()
        .find_map(|l| l.strip_prefix("#EXT-X-MEDIA-SEQUENCE:"))
        .map(|v| v.trim().parse().map_err(|_| StreamError::Unsupported))
        .transpose()?
        .unwrap_or(0);
    let target_duration_sec = lines.iter()
        .find_map(|l| l.strip_prefix("#EXT-X-TARGETDURATION:"))
        .map(|v| {
            let seconds = v.trim().parse::<f64>().map_err(|_| StreamError::Unsupported)?;
            if !seconds.is_finite() || seconds <= 0.0 {
                return Err(StreamError::Unsupported);
            }
            Ok(seconds)
        })
        .transpose()?;
    let end_list = lines.iter().any(|l| l.starts_with("#EXT-X-ENDLIST"));
    let plan = parse_media(&lines, base, true)?;
    Ok(LiveMediaSnapshot { media_sequence, target_duration_sec, end_list, plan })
}

/// Parses one snapshot of a live media playlist, without exposing its sequence metadata.
pub fn parse_live_media(text: &str, base: &str) -> Result<MediaPlan, StreamError> {
    Ok(parse_live_snapshot(text, base)?.plan)
}

/// Reads a master or a media playlist. `base` is the playlist's own (final) link; every other link is resolved
/// against it.
pub fn parse(text: &str, base: &str) -> Result<Doc, StreamError> {
    let lines = data_lines(text);
    if lines.first().map(|l| l.starts_with("#EXTM3U")) != Some(true) {
        return Err(StreamError::Unsupported);
    }
    if lines.iter().any(|l| l.starts_with("#EXT-X-STREAM-INF")) {
        return parse_master(&lines, base).map(Doc::Master);
    }
    parse_media(&lines, base, false).map(Doc::Media)
}

fn parse_master(lines: &[&str], base: &str) -> Result<Master, StreamError> {
    let mut variants: Vec<Variant> = Vec::new();
    let mut audio: Vec<AudioEntry> = Vec::new();
    let mut i = 0;
    while i < lines.len() {
        let l = lines[i];
        if let Some(rest) = l.strip_prefix("#EXT-X-STREAM-INF:") {
            let attrs = parse_attrs(rest);
            // The link is the next line that is not a tag or comment.
            let mut j = i + 1;
            while j < lines.len() && lines[j].starts_with('#') {
                j += 1;
            }
            let Some(raw) = lines.get(j) else { break };
            let uri = resolve_url(base, raw).ok_or(StreamError::Unsupported)?;
            let (width, height) = match attr(&attrs, "RESOLUTION").and_then(|r| r.split_once(['x', 'X'])) {
                Some((w, h)) => (w.trim().parse().ok(), h.trim().parse().ok()),
                None => (None, None),
            };
            variants.push(Variant {
                index: variants.len(),
                uri,
                bandwidth: attr(&attrs, "BANDWIDTH").and_then(|v| v.parse().ok()).unwrap_or(0),
                avg_bandwidth: attr(&attrs, "AVERAGE-BANDWIDTH").and_then(|v| v.parse().ok()),
                width,
                height,
                codecs: attr(&attrs, "CODECS").map(str::to_string).filter(|c| !c.is_empty()),
                audio_group: attr(&attrs, "AUDIO").map(str::to_string),
            });
            if variants.len() > 200 {
                return Err(StreamError::Unsupported);
            }
            i = j + 1;
            continue;
        }
        if let Some(rest) = l.strip_prefix("#EXT-X-MEDIA:") {
            let attrs = parse_attrs(rest);
            if attr(&attrs, "TYPE") == Some("AUDIO") {
                let uri = match attr(&attrs, "URI").filter(|u| !u.is_empty()) {
                    Some(u) => Some(resolve_url(base, u).ok_or(StreamError::Unsupported)?),
                    None => None,
                };
                audio.push(AudioEntry {
                    index: audio.len(),
                    group: attr(&attrs, "GROUP-ID").unwrap_or("").to_string(),
                    name: attr(&attrs, "NAME").map(str::to_string),
                    lang: attr(&attrs, "LANGUAGE").map(str::to_string),
                    uri,
                    default: attr(&attrs, "DEFAULT") == Some("YES"),
                });
            }
        }
        i += 1;
    }
    if variants.is_empty() {
        return Err(StreamError::Unsupported);
    }
    Ok(Master { variants, audio })
}

fn parse_media(lines: &[&str], base: &str, allow_live: bool) -> Result<MediaPlan, StreamError> {
    let mut media_seq: u64 = 0;
    let mut key: Option<KeyState> = None;
    let mut map: Option<(String, Option<(u64, u64)>, Option<KeyState>)> = None;
    let mut pending_dur = 0.0_f64;
    let mut bigo_seed: Option<u32> = None;
    let mut pending_range: Option<(u64, Option<u64>)> = None;
    // The resource and end offset of the previous byte range, for a range with no offset.
    let mut last_range_end: Option<(String, u64)> = None;
    let mut endlist = false;
    let mut duration = 0.0_f64;
    let mut segments: Vec<Segment> = Vec::new();
    let mut map_key_seq: Option<u64> = None;

    for l in lines {
        if let Some(rest) = l.strip_prefix("#EXT-X-MEDIA-SEQUENCE:") {
            media_seq = rest.trim().parse().map_err(|_| StreamError::Unsupported)?;
        } else if let Some(rest) = l.strip_prefix("#EXT-X-KEY:") {
            key = parse_key(&parse_attrs(rest), base)?;
        } else if let Some(rest) = l.strip_prefix("#EXT-X-MAP:") {
            // The current live writer emits one initialization segment at the start of the file. It cannot
            // switch CMAF initialization sections mid-recording yet, so refuse rather than concatenate
            // incompatible fragments into a file that appears complete.
            if allow_live && map.is_some() {
                return Err(StreamError::Unsupported);
            }
            let attrs = parse_attrs(rest);
            let raw = attr(&attrs, "URI").ok_or(StreamError::Unsupported)?;
            let uri = resolve_url(base, raw).ok_or(StreamError::Unsupported)?;
            let range = match attr(&attrs, "BYTERANGE") {
                Some(r) => {
                    let (len, off) = parse_byterange(r).ok_or(StreamError::Unsupported)?;
                    Some((off.unwrap_or(0), len))
                }
                None => None,
            };
            map = Some((uri, range, key.clone()));
            map_key_seq = Some(media_seq.checked_add(segments.len() as u64).ok_or(StreamError::Unsupported)?);
        } else if let Some(rest) = l.strip_prefix("#EXT-X-BIGO-WEB-PROTECTION:") {
            // Streamlink's BigoHLSSegment decrypts the first 16 bytes of each of the first two TS packets.
            // The seed applies to subsequent media segments in this playlist.
            bigo_seed = attr(&parse_attrs(rest), "SEED").and_then(|v| v.parse::<u32>().ok());
        } else if let Some(rest) = l.strip_prefix("#EXTINF:") {
            let d = rest.split(',').next().unwrap_or("").trim();
            pending_dur = d.parse().unwrap_or(0.0);
        } else if let Some(rest) = l.strip_prefix("#EXT-X-BYTERANGE:") {
            pending_range = Some(parse_byterange(rest).ok_or(StreamError::Unsupported)?);
        } else if l.starts_with("#EXT-X-ENDLIST") {
            endlist = true;
        } else if l.starts_with("#EXT-X-I-FRAMES-ONLY") {
            return Err(StreamError::Unsupported);
        } else if l.starts_with("#EXT-X-DISCONTINUITY") && allow_live {
            // A live recording must not concatenate across a codec/timestamp discontinuity until the
            // writer can preserve and signal those boundaries in the output container.
            return Err(StreamError::Unsupported);
        } else if l.starts_with("#EXT-X-GAP") && allow_live {
            // A declared missing segment must not be silently fetched or skipped into an apparently complete file.
            return Err(StreamError::Unsupported);
        } else if l.starts_with('#') {
            // VOD retains its established behavior for discontinuities. Live parsing rejects them above.
        } else {
            if segments.len() >= MAX_SEGMENTS {
                return Err(StreamError::Unsupported);
            }
            let url = resolve_url(base, l).ok_or(StreamError::Unsupported)?;
            let seq = media_seq.checked_add(segments.len() as u64).ok_or(StreamError::Unsupported)?;
            let range = match pending_range.take() {
                Some((len, Some(off))) => Some((off, len)),
                Some((len, None)) => match &last_range_end {
                    Some((u, end)) if *u == url => Some((*end, len)),
                    _ => return Err(StreamError::Unsupported),
                },
                None => None,
            };
            if let Some((off, len)) = range {
                last_range_end = Some((url.clone(), off.checked_add(len).ok_or(StreamError::Unsupported)?));
            }
            let seg_key = key.as_ref().map(|k| SegKey { uri: k.uri.clone(), iv: k.iv.unwrap_or_else(|| iv_from_sequence(seq)) });
            segments.push(Segment { url, range, key: seg_key, whole_file: false });
            duration += pending_dur;
            pending_dur = 0.0;
        }
    }
    // A live encoder may publish its playlist before the first media segment is ready. Keep that empty
    // snapshot pollable; ordinary VOD parsing still rejects an empty playlist.
    if segments.is_empty() && !allow_live {
        return Err(StreamError::Unsupported);
    }
    if !endlist && !allow_live {
        return Err(StreamError::Live);
    }
    let init = match map {
        Some((url, range, k)) => {
            // The init segment uses the key in effect where the map tag stood; with no IV, the sequence number of
            // the segment that follows it.
            let seq = map_key_seq.unwrap_or(media_seq);
            let seg_key = k.map(|k| SegKey { uri: k.uri, iv: k.iv.unwrap_or_else(|| iv_from_sequence(seq)) });
            Some(Segment { url, range, key: seg_key, whole_file: false })
        }
        None => None,
    };
    let fmp4 = init.is_some() || segments.first().map(|s| is_fmp4_name(&s.url)).unwrap_or(false);
    Ok(MediaPlan { init, segments, duration_sec: duration, fmp4, bigo_seed })
}

#[cfg(test)]
mod tests {
    use super::*;

    const BASE: &str = "https://cdn.test/v/index.m3u8";

    fn media(text: &str) -> Result<MediaPlan, StreamError> {
        match parse(text, BASE)? {
            Doc::Media(m) => Ok(m),
            Doc::Master(_) => panic!("expected a media playlist"),
        }
    }

    #[test]
    fn attributes_keep_commas_inside_quotes() {
        let a = parse_attrs("BANDWIDTH=800000,CODECS=\"avc1.4d401e,mp4a.40.2\",RESOLUTION=640x360,AUDIO=\"aud\"");
        assert_eq!(attr(&a, "BANDWIDTH"), Some("800000"));
        assert_eq!(attr(&a, "CODECS"), Some("avc1.4d401e,mp4a.40.2"));
        assert_eq!(attr(&a, "RESOLUTION"), Some("640x360"));
        assert_eq!(attr(&a, "AUDIO"), Some("aud"));
        assert_eq!(a.len(), 4);
    }

    #[test]
    fn master_lists_variants_and_audio_groups() {
        let text = "#EXTM3U\n\
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID=\"aud\",NAME=\"English, main\",LANGUAGE=\"en\",DEFAULT=YES,URI=\"audio/en.m3u8\"\n\
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID=\"s\",NAME=\"x\",URI=\"s.m3u8\"\n\
#EXT-X-STREAM-INF:BANDWIDTH=2000000,AVERAGE-BANDWIDTH=1800000,RESOLUTION=1280x720,CODECS=\"avc1.64001f,mp4a.40.2\",AUDIO=\"aud\"\n\
720/index.m3u8\n\
#EXT-X-I-FRAME-STREAM-INF:BANDWIDTH=100,URI=\"iframe.m3u8\"\n\
#EXT-X-STREAM-INF:BANDWIDTH=500000,RESOLUTION=640x360\n\
# a comment\n\
https://other.test/360.m3u8\n";
        let Doc::Master(m) = parse(text, BASE).unwrap() else { panic!("master") };
        assert_eq!(m.variants.len(), 2);
        assert_eq!(m.variants[0].uri, "https://cdn.test/v/720/index.m3u8");
        assert_eq!(m.variants[0].height, Some(720));
        assert_eq!(m.variants[0].width, Some(1280));
        assert_eq!(m.variants[0].avg_bandwidth, Some(1_800_000));
        assert_eq!(m.variants[0].audio_group.as_deref(), Some("aud"));
        assert_eq!(m.variants[1].uri, "https://other.test/360.m3u8");
        assert_eq!(m.variants[1].index, 1);
        assert_eq!(m.audio.len(), 1);
        assert_eq!(m.audio[0].name.as_deref(), Some("English, main"));
        assert_eq!(m.audio[0].uri.as_deref(), Some("https://cdn.test/v/audio/en.m3u8"));
        assert!(m.audio[0].default);
    }

    #[test]
    fn media_playlist_with_map_and_endlist() {
        let text = "#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-MEDIA-SEQUENCE:10\n#EXT-X-MAP:URI=\"init.mp4\"\n\
#EXTINF:4.0,\nseg10.m4s\n#EXTINF:3.5,\nhttps://cdn2.test/seg11.m4s\n#EXT-X-ENDLIST\n";
        let m = media(text).unwrap();
        assert_eq!(m.init.as_ref().unwrap().url, "https://cdn.test/v/init.mp4");
        assert_eq!(m.segments.len(), 2);
        assert_eq!(m.segments[0].url, "https://cdn.test/v/seg10.m4s");
        assert_eq!(m.segments[1].url, "https://cdn2.test/seg11.m4s");
        assert!((m.duration_sec - 7.5).abs() < 1e-9);
        assert!(m.fmp4);
        assert_eq!(m.items().len(), 3);
        assert_eq!(m.items()[0].url, "https://cdn.test/v/init.mp4");
    }

    #[test]
    fn ts_playlist_is_not_fmp4_and_discontinuity_is_fine() {
        let text = "#EXTM3U\n#EXTINF:2,\na.ts\n#EXT-X-DISCONTINUITY\n#EXTINF:2,\nb.ts\n#EXT-X-ENDLIST";
        let m = media(text).unwrap();
        assert!(!m.fmp4);
        assert_eq!(m.segments.len(), 2);
        assert!(m.init.is_none());
    }

    #[test]
    fn byterange_with_and_without_offset() {
        let text = "#EXTM3U\n#EXT-X-MAP:URI=\"f.mp4\",BYTERANGE=\"720@0\"\n\
#EXTINF:2,\n#EXT-X-BYTERANGE:1000@720\nf.mp4\n\
#EXTINF:2,\n#EXT-X-BYTERANGE:500\nf.mp4\n#EXT-X-ENDLIST";
        let m = media(text).unwrap();
        assert_eq!(m.init.as_ref().unwrap().range, Some((0, 720)));
        assert_eq!(m.segments[0].range, Some((720, 1000)));
        assert_eq!(m.segments[1].range, Some((1720, 500)));
    }

    #[test]
    fn byterange_without_offset_and_no_previous_is_unsupported() {
        let text = "#EXTM3U\n#EXTINF:2,\n#EXT-X-BYTERANGE:500\nf.ts\n#EXT-X-ENDLIST";
        assert_eq!(media(text), Err(StreamError::Unsupported));
    }

    #[test]
    fn no_endlist_is_live() {
        let text = "#EXTM3U\n#EXTINF:2,\na.ts\n#EXTINF:2,\nb.ts\n";
        assert_eq!(media(text), Err(StreamError::Live));
        let snapshot = parse_live_media(text, BASE).unwrap();
        assert_eq!(snapshot.segments.len(), 2);
        assert!(!snapshot.fmp4);
    }

    #[test]
    fn live_sequence_tracker_deduplicates_overlapping_snapshots_and_detects_gaps() {
        let first = parse_live_snapshot(
            "#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:900\n#EXTINF:2,\na.ts\n#EXTINF:2,\nb.ts\n",
            BASE,
        )
        .unwrap();
        let mut tracker = LiveSequenceTracker::default();
        let accepted = tracker.accept(&first).unwrap();
        assert_eq!(accepted.iter().map(|(s, _)| *s).collect::<Vec<_>>(), vec![900, 901]);
        assert_eq!(tracker.next_sequence(), Some(902));

        let overlap = parse_live_snapshot(
            "#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:901\n#EXTINF:2,\nb.ts\n#EXTINF:2,\nc.ts\n",
            BASE,
        )
        .unwrap();
        let accepted = tracker.accept(&overlap).unwrap();
        assert_eq!(accepted.iter().map(|(s, _)| *s).collect::<Vec<_>>(), vec![902]);
        assert_eq!(accepted[0].1.url, "https://cdn.test/v/c.ts");

        let gap = parse_live_snapshot(
            "#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:904\n#EXTINF:2,\ne.ts\n",
            BASE,
        )
        .unwrap();
        assert!(matches!(tracker.accept(&gap), Err(StreamError::Live)));
    }

    #[test]
    fn live_sequence_tracker_restores_its_checkpoint_and_ignores_old_overlap() {
        let snapshot = parse_live_snapshot(
            "#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:120\n#EXTINF:2,\nold.ts\n#EXTINF:2,\nnew.ts\n",
            BASE,
        )
        .unwrap();
        let mut tracker = LiveSequenceTracker::from_next_sequence(Some(121));
        let accepted = tracker.accept(&snapshot).unwrap();
        assert_eq!(accepted.len(), 1);
        assert_eq!(accepted[0].0, 121);
        assert_eq!(accepted[0].1.url, "https://cdn.test/v/new.ts");
        assert_eq!(tracker.next_sequence(), Some(122));
    }

    #[test]
    fn empty_live_snapshots_wait_for_the_first_media_sequence() {
        let empty = parse_live_snapshot(
            "#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:700\n#EXT-X-TARGETDURATION:4\n",
            BASE,
        ).unwrap();
        let mut tracker = LiveSequenceTracker::default();
        assert!(tracker.accept(&empty).unwrap().is_empty());
        assert_eq!(tracker.next_sequence(), None);

        let still_empty = parse_live_snapshot(
            "#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:700\n#EXT-X-TARGETDURATION:4\n",
            BASE,
        ).unwrap();
        assert!(tracker.accept(&still_empty).unwrap().is_empty());
        assert_eq!(tracker.next_sequence(), None);

        let first_media = parse_live_snapshot(
            "#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:700\n#EXTINF:4,\nfirst.ts\n",
            BASE,
        ).unwrap();
        let accepted = tracker.accept(&first_media).unwrap();
        assert_eq!(accepted.iter().map(|(seq, _)| *seq).collect::<Vec<_>>(), vec![700]);
        assert_eq!(tracker.next_sequence(), Some(701));
    }

    #[test]
    fn live_snapshot_reports_endlist_and_accepts_an_initially_empty_playlist() {
        let empty = parse_live_snapshot("#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXT-X-MEDIA-SEQUENCE:12\n", BASE).unwrap();
        assert_eq!(empty.media_sequence, 12);
        assert_eq!(empty.target_duration_sec, Some(4.0));
        assert!(!empty.end_list);
        assert!(empty.plan.segments.is_empty());

        let complete = parse_live_snapshot("#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:12\n#EXTINF:4,\na.ts\n#EXT-X-ENDLIST\n", BASE).unwrap();
        assert!(complete.end_list);
        assert_eq!(complete.plan.segments.len(), 1);
    }

    #[test]
    fn live_playlist_rejects_sequence_and_byte_range_overflow() {
        let sequence = r#"#EXTM3U
#EXT-X-MEDIA-SEQUENCE:18446744073709551615
#EXTINF:1,
a.ts
#EXTINF:1,
b.ts
"#;
        assert_eq!(parse_live_snapshot(sequence, BASE), Err(StreamError::Unsupported));

        let map = r#"#EXTM3U
#EXT-X-MEDIA-SEQUENCE:18446744073709551615
#EXTINF:1,
a.ts
#EXT-X-MAP:URI="init.mp4"
"#;
        assert_eq!(parse_live_snapshot(map, BASE), Err(StreamError::Unsupported));

        let range = r#"#EXTM3U
#EXTINF:1,
#EXT-X-BYTERANGE:1@18446744073709551615
f.mp4
"#;
        assert_eq!(parse_live_snapshot(range, BASE), Err(StreamError::Unsupported));
    }

    #[test]
    fn live_snapshot_rejects_invalid_target_durations() {
        for value in ["0", "-1", "NaN", "inf", "not-a-number"] {
            let text = format!("#EXTM3U\n#EXT-X-TARGETDURATION:{value}\n#EXTINF:1,\na.ts\n");
            assert_eq!(parse_live_snapshot(&text, BASE), Err(StreamError::Unsupported), "{value}");
        }
    }

    #[test]
    fn live_snapshot_rejects_declared_gap_segments() {
        let text = "#EXTM3U\n#EXTINF:2,\na.ts\n#EXT-X-GAP\n#EXTINF:2,\nb.ts\n";
        assert_eq!(parse_live_snapshot(text, BASE), Err(StreamError::Unsupported));
    }

    #[test]
    fn live_snapshot_rejects_discontinuities_but_vod_behavior_is_unchanged() {
        let text = "#EXTM3U\n#EXTINF:2,\na.ts\n#EXT-X-DISCONTINUITY\n#EXTINF:2,\nb.ts\n";
        assert_eq!(parse_live_snapshot(text, BASE), Err(StreamError::Unsupported));
        let vod = format!("{text}#EXT-X-ENDLIST");
        assert_eq!(media(&vod).unwrap().segments.len(), 2);
    }

    #[test]
    fn live_snapshot_rejects_initialization_map_changes() {
        let text = "#EXTM3U\n#EXT-X-MAP:URI=\"init-a.mp4\"\n#EXTINF:2,\na.m4s\n#EXT-X-MAP:URI=\"init-b.mp4\"\n#EXTINF:2,\nb.m4s\n";
        assert_eq!(parse_live_snapshot(text, BASE), Err(StreamError::Unsupported));
        // A single initialization section remains supported.
        let single = "#EXTM3U\n#EXT-X-MAP:URI=\"init.mp4\"\n#EXTINF:2,\na.m4s\n";
        assert!(parse_live_snapshot(single, BASE).unwrap().plan.init.is_some());
    }

    #[test]
    fn live_snapshot_exposes_media_sequence_and_target_duration() {
        let text = "#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXT-X-MEDIA-SEQUENCE:900\n#EXTINF:5.5,\nseg900.ts\n#EXTINF:5.5,\nseg901.ts\n";
        let snapshot = parse_live_snapshot(text, BASE).unwrap();
        assert_eq!(snapshot.media_sequence, 900);
        assert_eq!(snapshot.target_duration_sec, Some(6.0));
        assert_eq!(snapshot.plan.segments.len(), 2);
        assert_eq!(snapshot.plan.segments[1].url, "https://cdn.test/v/seg901.ts");
    }

    #[test]
    fn live_snapshot_reads_bigo_web_protection_seed() {
        let text = "#EXTM3U\\n#EXT-X-BIGO-WEB-PROTECTION:SEED=123456789\\n#EXTINF:5,\\nseg.ts\\n";
        let snapshot = parse_live_snapshot(text, BASE).unwrap();
        assert_eq!(snapshot.plan.bigo_seed, Some(123456789));
        assert_eq!(snapshot.plan.segments.len(), 1);
    }

    #[test]
    fn live_snapshot_resolves_urls_and_preserves_aes_keys() {
        let text = "#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:41\n#EXT-X-KEY:METHOD=AES-128,URI=\"key.bin\"\n#EXTINF:3,\nseg41.ts\n#EXTINF:3,\nseg42.ts\n";
        let snapshot = parse_live_media(text, BASE).unwrap();
        assert_eq!(snapshot.segments.len(), 2);
        assert_eq!(snapshot.segments[0].url, "https://cdn.test/v/seg41.ts");
        assert_eq!(snapshot.segments[0].key.as_ref().unwrap().iv, iv_from_sequence(41));
        assert_eq!(snapshot.segments[1].key.as_ref().unwrap().iv, iv_from_sequence(42));
    }

    #[test]
    fn live_snapshot_does_not_accept_master_playlist() {
        let text = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000\nvariant.m3u8\n";
        assert_eq!(parse_live_media(text, BASE), Err(StreamError::Unsupported));
    }

    #[test]
    fn key_method_none_is_fine() {
        let text = "#EXTM3U\n#EXT-X-KEY:METHOD=NONE\n#EXTINF:2,\na.ts\n#EXT-X-ENDLIST";
        let m = media(text).unwrap();
        assert!(m.segments[0].key.is_none());
    }

    #[test]
    fn aes128_gives_a_key_and_an_iv_per_segment() {
        let text = "#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:7\n\
#EXT-X-KEY:METHOD=AES-128,URI=\"keys/k1.bin\"\n#EXTINF:2,\na.ts\n#EXTINF:2,\nb.ts\n\
#EXT-X-KEY:METHOD=AES-128,URI=\"https://k.test/k2\",IV=0x000102030405060708090A0B0C0D0E0F\n#EXTINF:2,\nc.ts\n\
#EXT-X-KEY:METHOD=NONE\n#EXTINF:2,\nd.ts\n#EXT-X-ENDLIST";
        let m = media(text).unwrap();
        let k0 = m.segments[0].key.as_ref().unwrap();
        assert_eq!(k0.uri, "https://cdn.test/v/keys/k1.bin");
        assert_eq!(k0.iv, iv_from_sequence(7));
        assert_eq!(m.segments[1].key.as_ref().unwrap().iv, iv_from_sequence(8));
        let k2 = m.segments[2].key.as_ref().unwrap();
        assert_eq!(k2.uri, "https://k.test/k2");
        assert_eq!(k2.iv[15], 0x0f);
        assert_eq!(k2.iv[0], 0);
        assert_eq!(k2.iv[1], 1);
        assert!(m.segments[3].key.is_none());
    }

    #[test]
    fn iv_from_the_sequence_number_is_128_bit_big_endian() {
        let iv = iv_from_sequence(0x0102);
        assert_eq!(&iv[..14], &[0u8; 14]);
        assert_eq!(iv[14], 1);
        assert_eq!(iv[15], 2);
        let big = iv_from_sequence(u64::MAX);
        assert_eq!(&big[..8], &[0u8; 8]);
        assert_eq!(&big[8..], &[0xff; 8]);
    }

    #[test]
    fn iv_attribute_parsing() {
        assert_eq!(parse_iv("0x1").unwrap()[15], 1);
        assert!(parse_iv("1234").is_none());
        assert!(parse_iv("0x").is_none());
        assert!(parse_iv("0xzz").is_none());
        assert!(parse_iv(&format!("0x{}", "1".repeat(33))).is_none());
    }

    #[test]
    fn the_map_segment_is_decrypted_with_the_key_in_effect() {
        let text = "#EXTM3U\n#EXT-X-MEDIA-SEQUENCE:3\n#EXT-X-KEY:METHOD=AES-128,URI=\"k\"\n#EXT-X-MAP:URI=\"i.mp4\"\n\
#EXTINF:2,\na.m4s\n#EXT-X-ENDLIST";
        let m = media(text).unwrap();
        let ik = m.init.as_ref().unwrap().key.as_ref().unwrap();
        assert_eq!(ik.uri, "https://cdn.test/v/k");
        assert_eq!(ik.iv, iv_from_sequence(3));
    }

    #[test]
    fn sample_aes_and_other_formats_are_protected() {
        for k in [
            "METHOD=SAMPLE-AES,URI=\"skd://x\"",
            "METHOD=SAMPLE-AES-CTR,URI=\"https://k.test/k\"",
            "METHOD=AES-128,URI=\"https://k.test/k\",KEYFORMAT=\"com.apple.streamingkeydelivery\"",
            "METHOD=AES-128,URI=\"skd://abc\"",
            "METHOD=AES-128,URI=\"data:text/plain;base64,AAAA\"",
            "METHOD=SOMETHING-NEW,URI=\"https://k.test/k\"",
        ] {
            let text = format!("#EXTM3U\n#EXT-X-KEY:{k}\n#EXTINF:2,\na.ts\n#EXT-X-ENDLIST");
            assert_eq!(media(&text), Err(StreamError::Protected), "{k}");
        }
    }

    #[test]
    fn keyformat_identity_is_allowed() {
        let text = "#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI=\"k\",KEYFORMAT=\"identity\"\n#EXTINF:2,\na.ts\n#EXT-X-ENDLIST";
        assert!(media(text).unwrap().segments[0].key.is_some());
    }

    #[test]
    fn a_bad_iv_or_missing_uri_is_unsupported() {
        let bad_iv = "#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI=\"k\",IV=nothex\n#EXTINF:2,\na.ts\n#EXT-X-ENDLIST";
        assert_eq!(media(bad_iv), Err(StreamError::Unsupported));
        let no_uri = "#EXTM3U\n#EXT-X-KEY:METHOD=AES-128\n#EXTINF:2,\na.ts\n#EXT-X-ENDLIST";
        assert_eq!(media(no_uri), Err(StreamError::Unsupported));
    }

    #[test]
    fn empty_and_odd_input_is_unsupported() {
        assert_eq!(media("#EXTM3U\n#EXT-X-ENDLIST"), Err(StreamError::Unsupported));
        assert!(parse("<html>", BASE).is_err());
        assert!(parse("#EXTM3U\n#EXT-X-I-FRAMES-ONLY\n#EXTINF:1,\na.ts\n#EXT-X-ENDLIST", BASE).is_err());
    }

    #[test]
    fn too_many_segments_are_refused() {
        let mut text = String::from("#EXTM3U\n");
        for i in 0..(MAX_SEGMENTS + 1) {
            text.push_str(&format!("#EXTINF:1,\ns{i}.ts\n"));
        }
        text.push_str("#EXT-X-ENDLIST\n");
        assert_eq!(media(&text), Err(StreamError::Unsupported));
    }
}
