// Video sites. Pure helpers: which links are video pages, and the quality list built from the format list the
// native side reads from the page. Plain node can import this file.
import { sizeLabel } from '../constants/format.ts';
import { videoSitesCopy } from '../constants/copy.ts';
import type { AudioCodec, AudioSource } from './audioLadder.ts';
import type { VideoTags } from '../modules/maglev-engine/src/MaglevEngine.types.ts';
import { VIDEO_HOST_RULES } from '../constants/videoHosts.generated.ts';
import { snapchatCopy } from '../constants/copy.ts';

/**
 * Hosts whose links can be video pages, not files. A subdomain counts (m.youtube.com, www.instagram.com). The list is
 * constants/videoHosts.json, shared with Kotlin; the longest name is tried first so clips.twitch.tv beats twitch.tv.
 */
const RULES = [...VIDEO_HOST_RULES].sort((a, b) => b.host.length - a.host.length);
export const VIDEO_SITE_HOSTS: readonly string[] = VIDEO_HOST_RULES.map((h) => h.host);
const PAGE_PATHS: Record<string, RegExp> = Object.fromEntries(VIDEO_HOST_RULES.map((h) => [h.host, new RegExp(h.path)]));
const PAGE_QUERIES: Record<string, RegExp> = Object.fromEntries(VIDEO_HOST_RULES.filter((h) => h.query).map((h) => [h.host, new RegExp(h.query as string)]));
const LIST_PATHS: Record<string, RegExp> = Object.fromEntries(VIDEO_HOST_RULES.filter((h) => h.list).map((h) => [h.host, new RegExp(h.list as string)]));

/** Most heights offered. */
export const MAX_QUALITIES = 8;

function hostOf(url: string): string {
  const m = /^https?:\/\/(?:[^/?#@]*@)?(\[[^\]]+\]|[^/?#:]+)/i.exec((url ?? '').trim());
  return m ? m[1].toLowerCase().replace(/\.$/, '') : '';
}

export function videoSiteHost(url: string): string | null {
  const host = hostOf(url);
  if (!host) return null;
  const hit = RULES.find((h) => host === h.host || host.endsWith(`.${h.host}`));
  return hit?.host ?? null;
}

/** The site's own name ("YouTube", "Twitch"), or null off the list. */
export function videoSiteName(url: string): string | null {
  const host = videoSiteHost(url);
  return host ? (RULES.find((h) => h.host === host)?.name ?? null) : null;
}

export function isVideoSiteUrl(url: string): boolean {
  return videoSiteHost(url) !== null;
}

/** Second-level names that sit under a country code ("bbc.co.uk"), so the brand is the label before them. */
const SHARED_SECOND_LEVEL = new Set(['co', 'com', 'org', 'net', 'gov', 'edu', 'ac']);

/** "https://www.snapchat.com/spotlight/x" is "Snapchat": the brand label of the host, capitalised. Empty when there is no host. */
function brandOfHost(host: string): string {
  const labels = host.replace(/^www\./, '').split('.').filter(Boolean);
  if (labels.length === 0) return '';
  if (labels.length === 1) return labels[0];
  let i = labels.length - 2;
  if (labels[labels.length - 1].length === 2 && SHARED_SECOND_LEVEL.has(labels[i]) && labels.length > 2) i -= 1;
  const brand = labels[i];
  return brand.charAt(0).toUpperCase() + brand.slice(1);
}

/**
 * The site's name for a card or sheet. A listed site keeps its own name. Any other site is named from the page address
 * yt-dlp settled on ("Snapchat"), or from the link when it gave none. The generic reader, which found a video on a page
 * no site-specific reader knows, has no site to name, so the host stands in ("example.com").
 */
export function siteDisplayName(url: string, info?: { site: string; webpageUrl?: string | null } | null): string {
  const listed = videoSiteName(url);
  if (listed) return listed;
  const plain = hostOf(url).replace(/^www\./, '');
  if (!info || !info.site || /^generic/i.test(info.site)) return plain;
  const host = hostOf(info.webpageUrl ?? '') || hostOf(url);
  return brandOfHost(host) || plain || info.site;
}

/** The query of a link, without the "?" or the fragment. Empty when it has none. */
function queryOf(url: string): string {
  const m = /^https?:\/\/[^/?#]+[^?#]*\?([^#]*)/i.exec((url ?? '').trim());
  return m?.[1] ?? '';
}

function pathOf(url: string): string {
  const m = /^https?:\/\/[^/?#]+(\/[^?#]*)?/i.exec((url ?? '').trim());
  return m?.[1] || '/';
}

/**
 * True for one video's page on a video site (or a YouTube playlist), not a channel, profile or feed. Those take the
 * server check like any other link, so a shared channel never turns into Download for its newest video.
 */
export function isVideoLink(url: string): boolean {
  const host = videoSiteHost(url);
  if (!host) return false;
  return (PAGE_PATHS[host]?.test(pathOf(url)) ?? false) || (PAGE_QUERIES[host]?.test(queryOf(url)) ?? false);
}

const VK_PAGE_PATH = /^\/(video|clip)(-?\d+_\d+)(?:_[\w-]+)?\/?$/;
const VK_Z = /(?:^|&)z=(video|clip)(-?\d+_\d+)/;

/** A VK link to one video as the plain page yt-dlp reads (`vk.com/feed?z=video-1_2%2Fabc` -> `https://vk.com/video-1_2`). As `VideoHosts.vkVideoLink`. */
export function vkVideoLink(url: string): string {
  const host = hostOf(url).replace(/^(?:www\.|m\.)/, '');
  if (host !== 'vk.com' && host !== 'vk.ru' && host !== 'vkvideo.ru') return url;
  const m = VK_PAGE_PATH.exec(pathOf(url)) ?? VK_Z.exec(queryOf(url));
  return m ? `https://vk.com/${m[1]}${m[2]}` : url;
}

/**
 * True for a link worth reading as a video site's page. Any link on a listed site counts, except on VK, whose pages are
 * also feeds, walls and chats: there only one video's own page counts.
 */
export function isReadableSiteUrl(url: string): boolean {
  if (!isVideoSiteUrl(url)) return false;
  return videoSiteName(url) === 'VK' ? isVideoLink(url) : true;
}

/** True for any link on a music site (JioSaavn, YouTube Music, SoundCloud): it opens on Audio. Mirrors `VideoHosts.isMusic`. */
export function isMusicLink(url: string): boolean {
  const host = videoSiteHost(url);
  return host !== null && RULES.some((h) => h.host === host && h.music === true);
}

/**
 * A music site's album or playlist page (a JioSaavn album, a YouTube Music album, a SoundCloud set). yt-dlp reads each
 * as a list of songs, so it opens Choose videos instead of saving only the first song. Mirrors `VideoHosts.isSongList`.
 */
export function isSongListUrl(url: string): boolean {
  const host = videoSiteHost(url);
  return host !== null && (LIST_PATHS[host]?.test(pathOf(url)) ?? false);
}

/** True for the page of one video on a video site, so the browser can offer that page's video even when the site plays it as a stream the page scan can't see. */
export function isVideoPageUrl(url: string): boolean {
  return isVideoLink(url) && !/^\/playlist\/?$/.test(pathOf(url));
}

/** One file to fetch. `size` is set only when the site states it exactly (it lets the engine fetch in ranged chunks). */
export interface VideoSitePart {
  url: string;
  headers: Record<string, string>;
  size: number | null;
}

/** #352's two sound qualities: Small is the smallest track when it is clearly smaller, Normal the best. */
export type SoundQuality = 'small' | 'normal';

export interface VideoSiteAudioOption {
  tier: SoundQuality;
  id: string;
  /** "Small · 4 MB", "Normal · 10 MB", or "Small" / "Normal" when the size is unknown. */
  label: string;
  abrKbps: number | null;
  estBytes: number | null;
  /** True when `estBytes` is the file's real length, false when it is an estimate. */
  sizeExact: boolean;
  part: VideoSitePart;
}

/**
 * One sound language a video offers, with the sound qualities that language has. A dubbed video lists every language;
 * the original is the one the site ranks 10 (YouTube's `language_preference`).
 */
export interface VideoSiteAudioTrack {
  /** Stable within one read: the language code, plus `#ad` for an audio description track. */
  key: string;
  /** The site's language code ("en", "es-419"), or null when it gives none. */
  language: string | null;
  /** `language_preference`: original 10, the site's default 5, other dubs -1, audio description -10. Null when unranked. */
  rank: number | null;
  /** Only at rank 10. A track ranked 5 is the site's default, shown without a tag. */
  isOriginal: boolean;
  /** "Audio description", from `format_note`. */
  isDescription: boolean;
  /** Where the site first listed it, for "Track 3" when it has no language. */
  position: number;
  tiers: VideoSiteAudioOption[];
}

/** A subtitle language the site offers. `auto` tracks are the ones it made automatically: listed, never picked by default. */
export interface VideoSiteSubtitle {
  language: string;
  auto: boolean;
}

/** The sound a download uses: a track (by key) and a quality. Null fields take the defaults. */
export interface SoundPick {
  track?: string | null;
  quality?: SoundQuality | null;
}

export interface VideoSiteOption {
  id: string;
  /** "1080p · 240 MB" (exact), "1080p · ~240 MB" (estimate or joined), "Audio only · downloads ~4.8 MB" (taken out of a video), "Audio only · —" (unknown). */
  label: string;
  /** The short edge of the picture, which is what the label shows (a 720x1280 phone video is 720p). Null for audio and unknown sizes. */
  height: number | null;
  /** True for an HDR row ("2160p HDR"): a 10-bit picture that keeps its HDR colour. Always its own choice, never what a quality setting or a Quick card picks. */
  hdr?: boolean;
  /** True for the audio-only row. */
  audioOnly: boolean;
  /** True when Audio only fetches a single combined video file and copies its sound track into `.m4a`. */
  extractAudio?: boolean;
  /** The video part's size when the sound comes separately, so a sound change updates the total. */
  videoEstBytes?: number | null;
  /** Whether `videoEstBytes` is exact. */
  videoSizeExact?: boolean;
  ext: string;
  estBytes: number | null;
  /** True only when the file Maglev writes is exactly this size: every part has the site's real length (a joined row is the sum of its parts). Never true for Audio only taken out of a video, nor for any size from a site off the list. */
  sizeExact: boolean;
  video: VideoSitePart;
  /** Set when the video file has no sound: the engine fetches both and joins them. */
  audio: VideoSitePart | null;
  /** Set when `video.url` is a playlist (a site that only streams, such as SoundCloud): the row starts the stream download instead of a file one. */
  stream?: 'hls' | 'dash';
  /** The sound quality this row uses, when the sound comes as its own file. */
  sound?: SoundQuality | null;
}

export interface VideoSiteInfo {
  title: string;
  /** The site's own id for the video, used for a fallback file name. */
  id: string;
  thumbnail: string | null;
  /** The channel or uploader, written into an MP3 as its artist. Null when the site gave none. */
  uploader: string | null;
  /** The song's performers as the site names them (yt-dlp's `artists`, else `artist`), joined with ", ". Null when it gave none. */
  artist: string | null;
  /** The album a song is from, written into an M4A. Null when the site gave none. */
  album: string | null;
  /** The song's place on its album, written into an M4A. Null when unknown. */
  trackNumber: number | null;
  /** The day the video came out as `YYYY-MM-DD`, written into a saved video. Null when unknown. */
  uploadDate: string | null;
  /** The start of the video's description, written into a saved video. Null when it has none. */
  description: string | null;
  /** The video's chapters in order of start, written into a saved video. Empty when the site lists none. */
  chapters: { startMs: number; title: string }[];
  durationSec: number | null;
  site: string;
  options: VideoSiteOption[];
  /** The sound qualities of the track in use (#352's chips). Empty on sites that only offer whole files. */
  audioOptions: VideoSiteAudioOption[];
  /** Every sound language, original first. Empty on sites that only offer whole files. */
  audioTracks: VideoSiteAudioTrack[];
  /** The key of the track `options` use. */
  trackKey: string | null;
  /** Every sound-only file of the chosen track, in any codec Maglev can save (the sound ladder's input). Empty on sites that only offer whole files. */
  audioSources: AudioSource[];
  /** The site's subtitles: its own tracks first, then the automatic ones. */
  subtitles: VideoSiteSubtitle[];
  /** The site's own subtitle track to try as a song's lyrics (`lyricsCaptionsOf`). Null or absent when there is none. */
  lyricsCaptions?: string | null;
  /** The song's name as the site gives it (yt-dlp's `track`): a music signal for lyrics. Null or absent when it gave none. */
  lyricsTrack?: string | null;
  /** The lead performer LRCLIB files the song under (`leadArtistOf`). Null or absent when the site named no artist. */
  lyricsLead?: string | null;
  /** True when no lyrics service may be asked about it: read with your account, not public (`lyricsPrivateOf`), or a song name or artist that is a placeholder or the uploader (`lyricsUnnamedOf`). */
  lyricsPrivate?: boolean;
  /** A post with several videos (a carousel, Bilibili parts): how many. Maglev saves the first. Null for one video. */
  postVideos: number | null;
  /** The page address yt-dlp settled on (`webpage_url`), so a site off the list can be named from it. Null when it gave none. */
  webpageUrl: string | null;
  /** The post's photos in their order (Instagram), each the largest size the read gave. Empty for a video. */
  photos: VideoSitePhoto[];
  /** Where each video of a post with photos is (Instagram carousels): with `photos`, what All saves. Empty otherwise. */
  videoItems: VideoSitePostVideo[];
}

/** One video of a post with photos: its place (1-based, counting the photos too), its picture and length when known. */
export interface VideoSitePostVideo {
  position: number;
  thumbnail: string | null;
  durationSec: number | null;
}

/**
 * One photo of a post: the largest picture the read gave, its size when known, the file type from its link, and its
 * place in the post (`position`, 1-based, counting the videos too). `preview` is a small size for a list row.
 */
export interface VideoSitePhoto {
  url: string;
  width: number | null;
  height: number | null;
  ext: string;
  position: number;
  preview: string;
}

export type VideoSiteErrorCode =
  | 'SITE_NOT_SUPPORTED' | 'SITE_NEEDS_LOGIN' | 'SITE_FAILED' | 'SITE_NO_VIDEO' | 'SITE_NO_FORMAT' | 'VIDEO_SITES_UNAVAILABLE'
  | 'VIDEO_SITES_OUTDATED' | 'SITE_STREAM_ONLY' | 'SITE_PROTECTED' | 'SITE_UNAVAILABLE' | 'SITE_UPCOMING' | 'STREAM_LIVE'
  | 'PLAYLIST_EMPTY' | 'READ_TIMEOUT' | 'LAN_ADDRESS' | 'SITE_SNAPCHAT_DOWN' | 'SITE_SNAPCHAT_STORY'
  | 'SITE_SIGN_IN_REFUSED' | 'SITE_BLOCKED_WITH_SIGN_IN' | 'SITE_RATE_LIMITED' | 'SIGN_IN_PRIVATE'
  | 'SIGN_IN_BROWSER_UNSUPPORTED' | 'SIGN_IN_MISSING' | 'SIGN_IN_FILE_UNREADABLE' | 'SIGN_IN_UNAVAILABLE' | 'NETWORK'
  | 'SITE_JS_ENGINE_FAILED';

/** The codes that mean "your account": the error block, the card and the notification take their rules from this list. */
export const SIGN_IN_ERROR_CODES: readonly VideoSiteErrorCode[] = [
  'SITE_NEEDS_LOGIN', 'SITE_SIGN_IN_REFUSED', 'SITE_BLOCKED_WITH_SIGN_IN', 'SITE_RATE_LIMITED', 'SIGN_IN_PRIVATE',
  'SIGN_IN_BROWSER_UNSUPPORTED', 'SIGN_IN_MISSING', 'SIGN_IN_FILE_UNREADABLE', 'SIGN_IN_UNAVAILABLE',
];

/** What a failed read says beside its code (`EngineResult.details`, a failed job's or queue entry's `site` and `source`). */
export interface VideoSiteErrorDetails {
  site?: string | null;
  source?: 'browser' | 'file' | null;
}

/**
 * Plain-English bodies by code (decision: copy only from codes). Kotlin's `QuickShareText.errorBody` holds the same
 * words; `scripts/test-video-sites.js` keeps them equal. Where a site is named, this is the text for "no site named"
 * and `videoSiteErrorMessage` puts the site in.
 */
export const VIDEO_SITE_MESSAGES: Record<VideoSiteErrorCode, string> = {
  SITE_NOT_SUPPORTED: "No video Maglev can read here. Open it in Maglev's browser to find the video.",
  SITE_NEEDS_LOGIN: 'This site only shows this video to people who are signed in.',
  SITE_FAILED: "Couldn't read this video. Try again.",
  /** The page has no video (a picture or text post). Nothing to retry; Maglev's browser can still show the post. */
  SITE_NO_VIDEO: "There's no video in this post. Open it in Maglev's browser to see it.",
  /** The page lists video, but none of it is a file Maglev can save. The browser may still find one. */
  SITE_NO_FORMAT: "The site offers it in a way Maglev can't save yet. Open it in Maglev's browser to look for another copy.",
  VIDEO_SITES_UNAVAILABLE: "Video sites aren't available in this build.",
  /**
   * The read failed while the copy that came with the app still runs (a fresh install that hasn't reached Wi-Fi yet).
   * The screen offers Update now, which may use mobile data because the person asked for it.
   */
  VIDEO_SITES_OUTDATED:
    'Video support still runs the version that came with the app, and sites refuse it. Maglev gets the new one by itself on Wi-Fi, or tap Update now.',
  /** Only HLS or DASH pieces: the browser's Find videos can save the stream. */
  SITE_STREAM_ONLY: "This site sends the video in small pieces. Open it in Maglev's browser, play it, then tap the video in Find videos.",
  SITE_PROTECTED: "The site locks this video, so Maglev can't save it.",
  SITE_UNAVAILABLE: 'It may be private, removed or blocked where you are.',
  SITE_UPCOMING: "Try again once it's out.",
  STREAM_LIVE: 'Maglev can save it once the stream has ended.',
  PLAYLIST_EMPTY: "It's empty, or every video in it is private or removed.",
  READ_TIMEOUT: "The site didn't answer in time. Try again.",
  LAN_ADDRESS: "Maglev doesn't read video from addresses on your own network.",
  /** Snapchat's reader is broken until it updates itself: nothing to retry now, and the browser can't save it either. */
  SITE_SNAPCHAT_DOWN: snapchatCopy.down,
  /** A Snapchat story or profile: no reader saves these. */
  SITE_SNAPCHAT_STORY: snapchatCopy.story,
  SITE_SIGN_IN_REFUSED: "Your account can't watch this video. It may be for members only or private.",
  SITE_BLOCKED_WITH_SIGN_IN: "YouTube blocked this video even with your account. Signing in again won't help. Try again later.",
  SITE_RATE_LIMITED: 'YouTube is limiting your account or connection for up to an hour. Try again later.',
  SIGN_IN_PRIVATE:
    "Turn off private browsing to use your account. On this phone, turning it off also signs you out of every site in Maglev's browser.",
  SIGN_IN_BROWSER_UNSUPPORTED: "Maglev's browser can't share its sign-in on this phone.",
  SIGN_IN_MISSING: 'This site only shows this video to people who are signed in.',
  SIGN_IN_FILE_UNREADABLE: "Maglev can't open the cookies file you imported any more.",
  SIGN_IN_UNAVAILABLE: "Maglev couldn't use your account just now. Try again.",
  NETWORK: 'Connect to the internet, then try again.',
  /** YouTube needs the JavaScript engine the app ships, and it doesn't run on this phone: a newer reader can't help. */
  SITE_JS_ENGINE_FAILED: "YouTube needs a part of Maglev that doesn't run on this phone. Reinstalling Maglev may fix it.",
};

/** The read failed because video support still runs the copy that came with the app: offer Update now. */
export function offersReaderUpdate(code: string | undefined): boolean {
  return code === 'VIDEO_SITES_OUTDATED';
}

/** What an error screen offers: open the page in Maglev's browser, read again, close, or update video support. */
export type VideoSiteErrorStep = 'browser' | 'retry' | 'close' | 'update' | 'open';

/**
 * The main action and the second one for each read error. Try again only where a second read can work (a failed or
 * timed-out read, being offline); a locked, upcoming or live video, or a local address, ends on Close; a page the
 * browser can still save from (stream-only, unavailable here, sign-in, unsupported) opens Maglev's browser. Any code
 * not listed is treated as a failed read.
 */
export function videoSiteErrorAction(code: string | undefined): { primary: VideoSiteErrorStep; secondary: VideoSiteErrorStep | null } {
  switch (code) {
    // A sign-in code is answered on Download options, which reads again and shows the code's block (`signInBlock`).
    case 'SITE_NEEDS_LOGIN':
    case 'SITE_SIGN_IN_REFUSED':
    case 'SITE_BLOCKED_WITH_SIGN_IN':
    case 'SIGN_IN_PRIVATE':
    case 'SIGN_IN_MISSING':
    case 'SIGN_IN_FILE_UNREADABLE':
    case 'SIGN_IN_BROWSER_UNSUPPORTED':
    case 'SIGN_IN_UNAVAILABLE':
      return { primary: 'open', secondary: 'close' };
    case 'SITE_RATE_LIMITED':
      return { primary: 'close', secondary: null };
    case 'SITE_NOT_SUPPORTED':
    case 'SITE_NO_FORMAT':
    case 'SITE_STREAM_ONLY':
    case 'SITE_UNAVAILABLE':
    case 'SITE_NO_VIDEO':
    case 'PLAYLIST_EMPTY':
      return { primary: 'browser', secondary: 'close' };
    case 'SITE_PROTECTED':
    case 'SITE_UPCOMING':
    case 'SITE_SNAPCHAT_DOWN':
    case 'SITE_SNAPCHAT_STORY':
    case 'LAN_ADDRESS':
    case 'VIDEO_SITES_UNAVAILABLE':
      return { primary: 'close', secondary: null };
    case 'STREAM_LIVE':
    case 'SITE_JS_ENGINE_FAILED':
      return { primary: 'close', secondary: 'browser' };
    case 'VIDEO_SITES_OUTDATED':
      return { primary: 'update', secondary: 'close' };
    case 'NETWORK':
      return { primary: 'retry', secondary: 'close' };
    default:
      return { primary: 'retry', secondary: 'browser' };
  }
}

/** The one step a background job's notification and Transfers line offer (`VideoJob.action`). */
export type VideoJobStep = 'open_browser' | 'try_again' | 'update' | 'open' | 'show' | 'storage';

/**
 * The job's step for a read or add error. Mirrors `VideoErrorSteps.jobAction` in QuickShareText.kt. Every code has one:
 * the card's main step, or its second where the main is Close; where the card only closes, a video that may be out by
 * now offers Try again and the rest Show (Transfers explains and can dismiss it). A download folder the engine can't
 * write to opens Storage settings.
 */
export function videoJobAction(code: string | undefined): VideoJobStep {
  switch (code) {
    case 'SITE_UPCOMING':
      return 'try_again';
    case 'SITE_PROTECTED':
    case 'LAN_ADDRESS':
    case 'VIDEO_SITES_UNAVAILABLE':
    case 'SITE_RATE_LIMITED':
      return 'show';
    case 'PERMISSION':
    case 'DISK_FULL':
      return 'storage';
  }
  const { primary, secondary } = videoSiteErrorAction(code);
  const step = primary !== 'close' ? primary : secondary ?? 'close';
  const wire: Record<VideoSiteErrorStep, VideoJobStep> = { browser: 'open_browser', retry: 'try_again', update: 'update', open: 'open', close: 'show' };
  return wire[step];
}

/** The error's main action opens Maglev's browser instead of offering a retry. */
export function errorOffersBrowser(code: string | undefined): boolean {
  return videoSiteErrorAction(code).primary === 'browser';
}

/** The error ends on Close: a second read can't help, and the browser can't save it either (a live stream offers it second). */
export function errorEndsHere(code: string | undefined): boolean {
  return videoSiteErrorAction(code).primary === 'close';
}

/** The page has no video. The screen shows the message with Back only. */
export function isNoVideoError(code: string | undefined): boolean {
  return code === 'SITE_NO_VIDEO';
}

/** True for a code Maglev holds copy for. Any other code reads as the fixed fallback, so a screen can pick its own. */
export function isVideoSiteErrorCode(code: string | undefined | null): code is VideoSiteErrorCode {
  return !!code && Object.prototype.hasOwnProperty.call(VIDEO_SITE_MESSAGES, code);
}

/**
 * What a person reads for an error: the copy Maglev holds for its code, with the site named where the code needs
 * one. Never the engine's own text; an unknown code reads as a failed read. `details` is `EngineResult.details` (or a
 * job's or queue entry's `site` and `source`). Mirrors `QuickShareText.errorBody`.
 */
export function videoSiteErrorMessage(code: string | undefined, details?: VideoSiteErrorDetails | null, post = false): string {
  const known = (code ?? '') as VideoSiteErrorCode;
  const site = details?.site?.trim() || null;
  switch (known) {
    case 'SITE_NEEDS_LOGIN':
      return `${site ?? 'This site'} only shows this ${post ? 'post' : 'video'} to people who are signed in.`;
    case 'SITE_SIGN_IN_REFUSED':
      return post
        ? `Your ${site ? `${site} ` : ''}account can't see this post. It may be for members only or private.`
        : `Your ${site ? `${site} ` : ''}account can't watch this video. It may be for members only or private.`;
    case 'SIGN_IN_MISSING':
      return details?.source === 'file'
        ? `The cookies file you imported has nothing for ${site ?? 'this site'}.`
        : `${site ?? 'This site'} only shows this ${post ? 'post' : 'video'} to people who are signed in.`;
    default: {
      const text = VIDEO_SITE_MESSAGES[known] ?? VIDEO_SITE_MESSAGES.SITE_FAILED;
      // Only the general failure names the kind of page; every other message already says what is wrong.
      return post && text === VIDEO_SITE_MESSAGES.SITE_FAILED ? POST_FAILED_MESSAGE : text;
    }
  }
}

/** The sites whose links are posts of photos (and sometimes videos), so a failed read must not say "video". */
const POST_SITE_NAMES = new Set(['Instagram', 'X', 'Bluesky', 'Pinterest', 'Tumblr', 'Flickr', 'Reddit', 'LinkedIn']);

/** True for a link to one of the post sites above. */
export function isPostLink(url: string): boolean {
  const name = videoSiteName(url);
  return name !== null && POST_SITE_NAMES.has(name);
}

const POST_FAILED_MESSAGE = "Couldn't read this post. Try again.";

interface RawFormat {
  format_id?: string;
  url?: string;
  ext?: string;
  vcodec?: string | null;
  acodec?: string | null;
  height?: number | null;
  width?: number | null;
  filesize?: number | null;
  filesize_approx?: number | null;
  tbr?: number | null;
  abr?: number | null;
  audio_channels?: number | null;
  language?: string | null;
  language_preference?: number | null;
  format_note?: string | null;
  protocol?: string;
  http_headers?: Record<string, string>;
  dynamic_range?: string | null;
  has_drm?: boolean | null;
  /** The playlist of a DASH format: its own `url` is a fragment base, not something the stream path can read. */
  manifest_url?: string | null;
}

interface Cand {
  fmt: RawFormat;
  index: number;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);

/** The quality of a picture is its short edge: 1280x720 and 720x1280 are both 720p. Falls back to the height alone. */
function shortEdge(f: RawFormat): number | null {
  const h = num(f.height);
  const w = num(f.width);
  return h && w ? Math.min(h, w) : h;
}

/** Plain files only: a playlist (m3u8, DASH manifest) or a storyboard is not one. */
function isFile(f: RawFormat): boolean {
  return typeof f.url === 'string' && /^https:\/\//i.test(f.url) && f.protocol === 'https';
}

/** Which playlist kind a format is, for the stream path: HLS (`m3u8`, `m3u8_native`) or DASH. Null for anything else. */
function streamKindOf(f: RawFormat): 'hls' | 'dash' | null {
  const p = f.protocol ?? '';
  if (p === 'm3u8' || p === 'm3u8_native') return 'hls';
  return p === 'http_dash_segments' ? 'dash' : null;
}

/** The playlist address of a stream format: its `url` for HLS, its `manifest_url` for DASH (the `url` there is a fragment base). */
function streamUrlOf(f: RawFormat): string | null {
  const u = streamKindOf(f) === 'dash' ? f.manifest_url : f.url;
  return typeof u === 'string' && /^https:\/\//i.test(u) ? u : null;
}

/** A stream Maglev's stream path can save as one track: a playlist that is not locked. Whether it carries a picture is `kindOf`'s question. */
function isStream(f: RawFormat): boolean {
  return streamKindOf(f) !== null && streamUrlOf(f) !== null && f.has_drm !== true;
}

type Kind = 'audio' | 'video' | 'single';

/**
 * `vcodec: none` is audio only. A real video codec with `acodec: none` is video only. Anything else is one file with
 * sound (X reports neither codec; Instagram's plain files report a missing video codec and `acodec: none`).
 */
function kindOf(f: RawFormat): Kind {
  if (f.vcodec === 'none') return 'audio';
  if (f.acodec === 'none' && typeof f.vcodec === 'string' && f.vcodec !== '') return 'video';
  return 'single';
}

const quality = (c: Cand): number => num(c.fmt.tbr) ?? num(c.fmt.abr) ?? 0;

/** Highest bitrate wins; on a tie the later format wins (yt-dlp lists worst first). */
function best(list: Cand[]): Cand | null {
  let top: Cand | null = null;
  for (const c of list) {
    if (!top || quality(c) > quality(top) || (quality(c) === quality(top) && c.index > top.index)) top = c;
  }
  return top;
}

/** Lowest known bitrate wins. Formats with no bitrate are skipped, since they can't be compared. */
function smallest(list: Cand[]): Cand | null {
  let low: Cand | null = null;
  for (const c of list) {
    if (quality(c) > 0 && (!low || quality(c) < quality(low))) low = c;
  }
  return low;
}

/** 144p and 240p get the small sound track; see `buildVideoSiteInfo`. */
const SMALL_SOUND_MAX_HEIGHT = 240;

/** The tallest height the list offers. Best available selects it; fixed quality settings cap the choice. */
export const MAX_VIDEO_HEIGHT = 2160;

/** What "best" has always meant (the playlist chip, jobs saved by an older build): up to 1080p, never 4K unasked. */
export const BEST_HEIGHT = 1080;

/** The sound the joiner is offered with: the picker only pairs a picture with AAC (`savableAudio` below). */
const JOIN_SOUND = 'mp4a.40.2';

/** Kotlin `StreamMuxer.mimeForCodec`, narrowed to the four pictures and two sounds Maglev can name. */
function mimeForCodec(codec: string | null | undefined): string | null {
  const c = (codec ?? '').trim().toLowerCase();
  if (c.startsWith('avc1') || c.startsWith('avc3') || c === 'h264') return 'video/avc';
  if (c.startsWith('hvc1') || c.startsWith('hev1') || c === 'h265' || c === 'hevc') return 'video/hevc';
  if (c.startsWith('vp09') || c === 'vp9') return 'video/x-vnd.on2.vp9';
  if (c.startsWith('av01') || c === 'av1') return 'video/av01';
  if (c.startsWith('mp4a.40.') || c === 'mp4a' || c === 'aac') return 'audio/mp4a-latm';
  if (c === 'opus') return 'audio/opus';
  return null;
}

/**
 * Whether a picture and a sound, named as yt-dlp names codecs, can go into one mp4. The same rule as Kotlin's
 * `StreamMuxer.canJoinCodecs` (storage/StreamMuxer.kt; table in handbook/engine-boundary.md "Joining video and
 * audio"): H.264, H.265, VP9 (profile 0 only; `vp09.01` to `.03` and yt-dlp's `vp9.2` HDR name are refused) and AV1
 * with AAC; Opus is off while `StreamMuxer.OPUS_IN_MP4` is false. Change one, change the other, and the checks in
 * scripts/test-video-sites.js that name both.
 */
export function canJoinCodecs(vcodec: string | null | undefined, acodec: string | null | undefined): boolean {
  const v = mimeForCodec(vcodec);
  const a = mimeForCodec(acodec);
  if (v === null || a !== 'audio/mp4a-latm' || !v.startsWith('video/')) return false;
  const c = (vcodec ?? '').trim().toLowerCase();
  if (!c.startsWith('vp09.')) return true;
  return Number(c.slice(5).split('.')[0]) === 0 && /^\d+$/.test(c.slice(5).split('.')[0]);
}

/**
 * Whether a picture-only stream is one the list offers: the joiner takes it with AAC, and it is not HDR. HDR is
 * checked here, on top of `canJoinCodecs`, because that rule only looks at VP9's profile: a 10-bit AV1 or HEVC
 * picture, or any stream the site calls HDR, would be saved as plain 8-bit and look washed out, so those heights
 * are left out and an HDR video lists only the SDR streams it also has.
 */
export function pictureJoins(f: { vcodec?: string | null; dynamic_range?: string | null }): boolean {
  if (!canJoinCodecs(f.vcodec, JOIN_SOUND)) return false;
  const range = (f.dynamic_range ?? '').trim().toUpperCase();
  if (range && range !== 'SDR') return false;
  const parts = (f.vcodec ?? '').trim().toLowerCase().split('.');
  if (parts[0] === 'av01') return parts.length < 4 || parts[3] === '08';
  if (parts[0] === 'hvc1' || parts[0] === 'hev1') return parts.length < 2 || parts[1] === '1';
  return true;
}

/** Shortest HDR picture offered: below 1080p an HDR copy is not worth a second row. */
const HDR_MIN_HEIGHT = 1080;

/** Most HDR rows offered, tallest first. */
const MAX_HDR_ROWS = 3;

/**
 * Whether a picture-only stream is an HDR one the joiner can keep as HDR: the site calls it HDR10 or HLG, and it is
 * VP9 profile 2 (yt-dlp names it `vp9.2` in WebM and `vp09.02.…` in mp4) or 10-bit AV1. Both go into an mp4 with their
 * colour information (Kotlin `StreamMuxer.vp9Joinable`); HDR10+ and Dolby Vision are not offered. `pictureJoins` stays
 * SDR-only, so no HDR picture can ever stand in for an SDR row.
 */
export function hdrPictureJoins(f: { vcodec?: string | null; dynamic_range?: string | null }): boolean {
  const range = (f.dynamic_range ?? '').trim().toUpperCase();
  if (range !== 'HDR10' && range !== 'HLG') return false;
  const parts = (f.vcodec ?? '').trim().toLowerCase().split('.');
  if (parts[0] === 'vp9') return parts[1] === '2';
  if (parts[0] === 'vp09') return Number(parts[1]) === 2 && (parts.length < 4 || parts[3] === '10');
  if (parts[0] === 'av01') return parts.length >= 4 && parts[3] === '10';
  return false;
}

/** VP9 is tried before AV1 for HDR: more phones decode it in hardware. */
function hdrCodecRank(vcodec: string | null | undefined): number {
  return (vcodec ?? '').trim().toLowerCase().startsWith('av01') ? 1 : 0;
}

function part(f: RawFormat): VideoSitePart {
  return { url: f.url as string, headers: { ...(f.http_headers ?? {}) }, size: num(f.filesize) };
}

/** The part of a stream format: its playlist, with the headers yt-dlp says the player sends. */
function streamPart(f: RawFormat): VideoSitePart {
  return { url: streamUrlOf(f) as string, headers: { ...(f.http_headers ?? {}) }, size: null };
}

/** A stream's size is never stated: the bitrate (audio streams give `abr`) times the length, or null when either is unknown. */
function streamSizeOf(f: RawFormat, durationSec: number | null): number | null {
  const kbps = num(f.tbr) ?? num(f.abr);
  return kbps && durationSec ? Math.round((kbps * 1000 * durationSec) / 8) : null;
}

function sizeOf(f: RawFormat): number | null {
  return num(f.filesize) ?? num(f.filesize_approx);
}

/** True when the size is the file's real length (`filesize`), not yt-dlp's rough `filesize_approx` or a bitrate guess. */
function isExactSize(f: RawFormat): boolean {
  return num(f.filesize) !== null;
}

/** The listed size, else the bitrate times the length. Null when neither is known. */
function sizeOrRate(f: RawFormat, durationSec: number | null): number | null {
  const listed = sizeOf(f);
  if (listed) return listed;
  const kbps = num(f.tbr);
  return kbps && durationSec ? Math.round((kbps * 1000 * durationSec) / 8) : null;
}

/**
 * X lists each plain mp4 with a bitrate that is the peak the encoder was allowed (the 270p file says 288 kbps), so
 * yt-dlp's size from it is about twice the real file. The playlist version of the same picture reports the average
 * bitrate, which matches the real file within a few percent. Used only when both the playlist bitrate and the
 * duration are known; otherwise the size stays unknown.
 */
function xSizeOf(f: RawFormat, formats: RawFormat[], durationSec: number | null): number | null {
  const exact = num(f.filesize);
  if (exact) return exact;
  const h = shortEdge(f);
  if (!h || !durationSec) return null;
  const hls = formats.find((x) => shortEdge(x) === h && x.vcodec !== 'none' && x.protocol === 'm3u8_native' && num(x.tbr));
  const kbps = hls ? num(hls.tbr) : null;
  return kbps ? Math.round((kbps * 1000 * durationSec) / 8) : null;
}

function labelFor(prefix: string, est: number | null, exact: boolean): string {
  return est ? `${prefix} · ${sizeLabel(est, exact)}` : `${prefix} · —`;
}

/** Audio only taken out of a video: the number is what is downloaded, the m4a that comes out is smaller. Always an estimate. */
function extractLabel(est: number | null): string {
  return est ? `Audio only · downloads ${sizeLabel(est, false)}` : 'Audio only · —';
}

/**
 * Whether a read's `filesize` can be trusted as the file's real length. A site on the video list states it; a page
 * read by the generic reader (any site, from the any-site fallback) can carry a guess in that field, so every size
 * there is an estimate. The address yt-dlp settled on (`webpage_url`) must be on the list; a read that has none (the
 * listed-site reads before the fallback) is judged by its extractor.
 */
function sizesTrusted(r: Record<string, unknown>): boolean {
  if (typeof r.extractor_key === 'string' && /^generic/i.test(r.extractor_key)) return false;
  const page = typeof r.webpage_url === 'string' ? r.webpage_url : '';
  return page ? isVideoSiteUrl(page) : true;
}

/** #352's chip label: "Small (4 MB)", or the word alone when the size is unknown. */
function audioChipLabel(word: string, est: number | null, exact: boolean): string {
  return est ? `${word} (${sizeLabel(est, exact)})` : word;
}

const rankOf = (c: Cand): number | null =>
  typeof c.fmt.language_preference === 'number' && Number.isFinite(c.fmt.language_preference) ? c.fmt.language_preference : null;

const isDescriptionTrack = (f: RawFormat): boolean => /descri/i.test(f.format_note ?? '');

/** A sound track's key: its language code (or its rank when it has none), and `#ad` for audio description. */
function trackKeyOf(c: Cand): string {
  const lang = (c.fmt.language ?? '').trim().toLowerCase();
  const base = lang || (rankOf(c) !== null ? `rank${rankOf(c)}` : 'default');
  return isDescriptionTrack(c.fmt) ? `${base}#ad` : base;
}

/** The two sound qualities of one language: Normal is its best track, Small its smallest when clearly smaller. */
function tiersOf(pool: Cand[]): { normal: Cand; small: Cand | null } | null {
  // Prefer stereo/mono over multi-channel surround (e.g. YouTube 5.1 formats 256/258, two to three times the
  // stereo size) so low qualities don't carry a surround audio track bigger than a higher muxed quality.
  const stereo = pool.filter((c) => (num(c.fmt.audio_channels) ?? 2) <= 2);
  const use = stereo.length > 0 ? stereo : pool;
  const normal = best(use);
  if (!normal) return null;
  const low = smallest(use);
  return { normal, small: low && low !== normal && quality(low) <= quality(normal) * 0.75 ? low : null };
}

function audioOption(tier: SoundQuality, c: Cand): VideoSiteAudioOption {
  const est = sizeOf(c.fmt);
  return {
    tier,
    id: String(c.fmt.format_id ?? `audio-${c.index}`),
    label: audioChipLabel(tier === 'small' ? 'Small' : 'Normal', est, isExactSize(c.fmt)),
    abrKbps: num(c.fmt.abr) ?? num(c.fmt.tbr),
    estBytes: est,
    sizeExact: est !== null && isExactSize(c.fmt),
    part: part(c.fmt),
  };
}

/** The codec of a sound-only format, as the ladder names it. Null for anything Maglev doesn't save (Vorbis, AC-3, E-AC-3, unknown). */
function audioCodecOf(f: RawFormat): AudioCodec | null {
  const ac = (f.acodec ?? '').trim().toLowerCase();
  const ext = (f.ext ?? '').toLowerCase();
  if (ac === 'opus') return 'opus';
  if (ac.startsWith('mp4a') || ac.startsWith('aac')) return 'aac';
  if (ac === 'mp3') return 'mp3';
  if (ac === 'flac') return 'flac';
  if (ac.startsWith('pcm') || ext === 'wav') return 'wav';
  return ac === '' && ext === 'm4a' ? 'aac' : null;
}

const SOURCE_EXT: Record<AudioCodec, string> = { opus: 'opus', aac: 'm4a', mp3: 'mp3', flac: 'flac', wav: 'wav' };

function audioSource(c: Cand, codec: AudioCodec, duration: number | null): AudioSource {
  const rate = num(c.fmt.abr) ?? num(c.fmt.tbr);
  const kbps = rate === null ? null : Math.round(rate);
  const listed = sizeOf(c.fmt);
  return {
    id: String(c.fmt.format_id ?? `audio-${c.index}`),
    codec,
    kbps,
    ext: c.fmt.ext || SOURCE_EXT[codec],
    estBytes: listed ?? (kbps && duration ? Math.round((kbps * 1000 * duration) / 8) : null),
    sizeExact: listed !== null && isExactSize(c.fmt),
    part: part(c.fmt),
  };
}

/**
 * The sound ladder's sources: every sound-only plain file of the sound track in use, in any codec Maglev saves (a
 * track that only exists as Opus still counts), skipping `-drc` copies and locked files and preferring stereo. With no
 * plain file at all, a site that only streams gives its AAC playlists. `trackKey` is the track `options` use; when
 * that track has no sound-only file here, the original (top rank) is used.
 */
function audioSourcesOf(all: Cand[], streams: Cand[], trackKey: string | null, duration: number | null): AudioSource[] {
  const plain = all.filter((c) => kindOf(c.fmt) === 'audio' && !/-drc$/.test(c.fmt.format_id ?? '') && c.fmt.has_drm !== true && audioCodecOf(c.fmt) !== null);
  if (plain.length === 0) {
    return streams
      .filter((c) => kindOf(c.fmt) === 'audio' && /^(mp4a|aac)/i.test(c.fmt.acodec ?? ''))
      .map((c) => {
        const kbps = num(c.fmt.abr) ?? num(c.fmt.tbr);
        const est = streamSizeOf(c.fmt, duration);
        return { id: String(c.fmt.format_id ?? `audio-${c.index}`), codec: 'aac' as const, kbps: kbps === null ? null : Math.round(kbps), ext: 'm4a', estBytes: est, sizeExact: false, part: streamPart(c.fmt), stream: streamKindOf(c.fmt) as 'hls' | 'dash' };
      });
  }
  const ranked = plain.some((c) => rankOf(c) !== null);
  const keyOf = (c: Cand): string => (ranked ? trackKeyOf(c) : 'default');
  let key = trackKey;
  if (key === null || !plain.some((c) => keyOf(c) === key)) {
    const ranks = plain.map(rankOf).filter((n): n is number => n !== null);
    const top = ranks.length > 0 ? Math.max(...ranks) : null;
    const lead = plain.filter((c) => top === null || rankOf(c) === top);
    key = keyOf(lead.find((c) => !isDescriptionTrack(c.fmt)) ?? lead[0]);
  }
  const track = plain.filter((c) => keyOf(c) === key);
  const stereo = track.filter((c) => (num(c.fmt.audio_channels) ?? 2) <= 2);
  return (stereo.length > 0 ? stereo : track).map((c) => audioSource(c, audioCodecOf(c.fmt) as AudioCodec, duration));
}

/** True only when a combined file's container and audio track can be copied straight into an `.m4a` container. */
function canExtractM4a(f: RawFormat): boolean {
  if (f.ext !== 'mp4' && f.ext !== 'm4v') return false;
  const ac = (f.acodec ?? '').trim().toLowerCase();
  if (!ac || ac === 'none') return true;
  return /^(?:mp4a|aac)/.test(ac);
}

type ExtractableSingle = {
  id: string;
  height: number | null;
  estBytes: number | null;
  sizeExact: boolean;
  tbr: number | null;
  video: VideoSitePart;
};

function pickSmallestSingle(list: ExtractableSingle[]): ExtractableSingle | null {
  let picked: ExtractableSingle | null = null;
  for (const o of list) {
    if (!picked) {
      picked = o;
      continue;
    }
    if (o.estBytes !== null && (picked.estBytes === null || o.estBytes < picked.estBytes)) {
      picked = o;
      continue;
    }
    if (o.estBytes === picked.estBytes) {
      if (o.height !== null && (picked.height === null || o.height < picked.height)) {
        picked = o;
        continue;
      }
      if (o.height === picked.height && o.tbr !== null && (picked.tbr === null || o.tbr < picked.tbr)) {
        picked = o;
      }
    }
  }
  return picked;
}

/**
 * Where a featured performer starts in one artist text ("A feat. B", "A ft. B", "A (featuring B)"), as `Lyrics.FEATURING`
 * in Kotlin. Commas and "&" are not cut: they are part of names such as "Tyler, The Creator" or "Simon & Garfunkel".
 */
const FEATURING = /\s*[([]?\s*\b(?:feat\.?|ft\.|featuring)\s+/i;

/**
 * The lead performer: the first name in yt-dlp's `artists` list, else its `artist` text up to "feat." (commas stay, as
 * in "Tyler, The Creator"). Null when it names no artist. As `VideoSiteInfo.leadArtistOf` in Kotlin.
 */
export function leadArtistOf(r: Record<string, unknown>): string | null {
  if (Array.isArray(r.artists)) {
    const first = r.artists.find((a): a is string => typeof a === 'string' && a.trim() !== '');
    if (first) return first.trim();
  }
  if (typeof r.artist !== 'string' || !r.artist.trim()) return null;
  const lead = r.artist.split(FEATURING).find((s) => s.trim() !== '');
  return (lead ?? r.artist).trim() || null;
}

/** yt-dlp's `upload_date` (`20240501`) as `2024-05-01`, or null when it isn't eight digits. As `dateOf` in VideoSiteInfo.kt. */
export function dateOf(raw: unknown): string | null {
  if (typeof raw !== 'string' || !/^\d{8}$/.test(raw.trim())) return null;
  const d = raw.trim();
  return `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
}

/** yt-dlp's `chapters` (`start_time` in seconds, `title`) in order of start, untitled ones left out. As `chaptersOf` in VideoSiteInfo.kt. */
export function chaptersOf(raw: unknown): { startMs: number; title: string }[] {
  if (!Array.isArray(raw)) return [];
  const out: { startMs: number; title: string }[] = [];
  for (const c of raw) {
    if (!c || typeof c !== 'object') continue;
    const { start_time: start, title } = c as { start_time?: unknown; title?: unknown };
    if (typeof start !== 'number' || !Number.isFinite(start) || start < 0 || typeof title !== 'string' || !title.trim()) continue;
    out.push({ startMs: Math.floor(start * 1000), title: title.trim() });
  }
  return out.sort((a, b) => a.startMs - b.startMs);
}

/**
 * What a saved video carries inside its file (`videoTags` of the add): the title, the uploader, the date, the
 * description, the chapters and the thumbnail's link. Empty values are left out. As `videoTagOptions` in VideoSiteInfo.kt.
 */
export function videoTagsOf(info: VideoSiteInfo): VideoTags {
  return {
    ...(info.title ? { title: info.title } : {}),
    ...(info.uploader ? { artist: info.uploader } : {}),
    ...(info.uploadDate ? { date: info.uploadDate } : {}),
    ...(info.description ? { description: info.description } : {}),
    ...(info.chapters.length > 0 ? { chapters: info.chapters } : {}),
    ...(info.thumbnail && /^https:\/\//i.test(info.thumbnail) ? { thumbnail: info.thumbnail } : {}),
  };
}

/** yt-dlp's `artists` (a list) joined with ", ", else its older `artist` text. As `artistOf` in VideoSiteInfo.kt. */
export function artistOf(r: Record<string, unknown>): string | null {
  if (Array.isArray(r.artists)) {
    const names = [...new Set(r.artists.filter((a): a is string => typeof a === 'string').map((a) => a.trim()).filter(Boolean))];
    if (names.length > 0) return names.join(', ');
  }
  return typeof r.artist === 'string' && r.artist.trim() ? r.artist.trim() : null;
}

/**
 * The quality list for a page, from the trimmed format list. Never invents a size. [pick] chooses the sound: a
 * language track (by key) and a quality for every row. Without it the original language is used, Normal sound, and
 * Small sound at 144p and 240p.
 */
export function buildVideoSiteInfo(raw: unknown, pick: SoundPick = {}): VideoSiteInfo {
  const r = (raw ?? {}) as Record<string, unknown>;
  const listed: RawFormat[] = Array.isArray(r.formats) ? (r.formats as RawFormat[]) : [];
  // Off the list, a stated size is only a guess: it moves to the approximate field, so nothing there reads as exact.
  const rawFormats: RawFormat[] = sizesTrusted(r)
    ? listed
    : listed.map((f) => (f && num(f.filesize) !== null ? { ...f, filesize: null, filesize_approx: num(f.filesize_approx) ?? num(f.filesize) } : f));
  const isX = r.extractor_key === 'Twitter';
  const duration = num(r.duration);
  const all: Cand[] = rawFormats
    .map((fmt, index) => ({ fmt, index }))
    .filter((c) => c.fmt && isFile(c.fmt));
  const singleEstimate = (fmt: RawFormat): number | null =>
    (isX ? xSizeOf(fmt, rawFormats, duration) : sizeOf(fmt)) ?? sizeOrRate(fmt, duration);

  const savableAudio = all.filter((c) => kindOf(c.fmt) === 'audio' && (c.fmt.ext === 'm4a' || /^mp4a/.test(c.fmt.acodec ?? '')) && !/-drc$/.test(c.fmt.format_id ?? ''));
  // A video with dubbed tracks lists every language at every bitrate, and the best bitrate can be a dub. yt-dlp ranks
  // the tracks in language_preference (YouTube: original 10, default 5, other dubs -1, audio description -10). The top
  // rank is taken over every audio track, not only the m4a ones we can save, so a dub can't win just because the
  // original came in another container. A track without a rank counts as lowest when others have one; sites that
  // rank nothing (X, Instagram, Reddit) keep every track as one.
  const topOf = (list: Cand[]): number | null => {
    const ranks = list.map(rankOf).filter((n): n is number => n !== null);
    return ranks.length > 0 ? Math.max(...ranks) : null;
  };
  const topRank = topOf(all.filter((c) => kindOf(c.fmt) === 'audio'));
  const isTop = (c: Cand, rank: number | null): boolean => rank === null || rankOf(c) === rank;
  // When the original has no m4a track, take the best-ranked language that does, rather than any track at all.
  const savableRank = savableAudio.some((c) => isTop(c, topRank)) ? topRank : topOf(savableAudio);
  const ranked = savableAudio.some((c) => rankOf(c) !== null);

  // Every savable language, each with its own Small and Normal. Unranked sites give one track.
  const groups = new Map<string, Cand[]>();
  for (const c of savableAudio) {
    const key = ranked ? trackKeyOf(c) : 'default';
    const list = groups.get(key);
    if (list) list.push(c);
    else groups.set(key, [c]);
  }
  const audioTracks: VideoSiteAudioTrack[] = [];
  for (const [key, list] of groups) {
    const t = tiersOf(list);
    if (!t) continue;
    const first = list.reduce((a, b) => (a.index < b.index ? a : b));
    const rank = ranked ? rankOf(first) : null;
    audioTracks.push({
      key,
      language: ranked ? ((first.fmt.language ?? '').trim() || null) : null,
      rank,
      isOriginal: rank === 10,
      isDescription: isDescriptionTrack(first.fmt),
      position: first.index,
      tiers: [...(t.small ? [audioOption('small', t.small)] : []), audioOption('normal', t.normal)],
    });
  }
  // The default: the original (rank 10), else the top-ranked savable track, else the site's first listed track.
  const defaultTrack =
    audioTracks.find((t) => savableRank !== null && t.rank === savableRank && !t.isDescription)
    ?? audioTracks.find((t) => savableRank !== null && t.rank === savableRank)
    ?? [...audioTracks].sort((a, b) => a.position - b.position)[0]
    ?? null;
  const chosen = (pick.track ? audioTracks.find((t) => t.key === pick.track) : null) ?? defaultTrack;
  const chosenCands = chosen ? (groups.get(chosen.key) ?? []) : [];
  const chosenTiers = tiersOf(chosenCands);
  const audio = chosenTiers?.normal ?? null;
  // People pick 144p or 240p to save data, and there the sound is most of the file: YouTube's 128 kbps track is
  // about twice the size of a 144p picture. Those qualities get the smallest track when it is clearly smaller
  // (YouTube's 48 kbps one). 360p and up keep the normal track, and so does Audio only, which is the row for
  // people who want the sound. A quality picked by hand applies to every row.
  const smallAudio = chosenTiers?.small ?? audio;
  const soundFor = (h: number | null): Cand | null => {
    if (!audio) return null;
    if (pick.quality === 'small') return smallAudio;
    if (pick.quality === 'normal') return audio;
    return h !== null && h <= SMALL_SOUND_MAX_HEIGHT && smallAudio ? smallAudio : audio;
  };
  const videos = all.filter((c) => kindOf(c.fmt) === 'video' && pictureJoins(c.fmt) && shortEdge(c.fmt));
  const hdrVideos = all.filter((c) => kindOf(c.fmt) === 'video' && hdrPictureJoins(c.fmt) && (shortEdge(c.fmt) ?? 0) >= HDR_MIN_HEIGHT);
  // A file with picture and sound together carries one language too. When the tracks are ranked, only one in the
  // chosen language is kept, so a dubbed single file can't stand in for the original at its height (and the
  // original's can't stand in for a dub you picked).
  const chosenRank = chosen && chosen !== defaultTrack ? chosen.rank : topRank;
  const chosenLang = chosen && chosen !== defaultTrack ? chosen.language : null;
  const singles = all.filter((c) => {
    if (kindOf(c.fmt) !== 'single' || (c.fmt.ext !== 'mp4' && c.fmt.ext !== 'm4v')) return false;
    if (chosenLang) return (c.fmt.language ?? '').trim().toLowerCase() === chosenLang.toLowerCase();
    return isTop(c, chosenRank);
  });

  const heights = new Set<number | null>();
  for (const c of singles) heights.add(shortEdge(c.fmt));
  if (audio) for (const c of videos) heights.add(shortEdge(c.fmt));
  const ordered = [...heights]
    .filter((h) => h === null || h <= MAX_VIDEO_HEIGHT)
    .sort((a, b) => (b ?? -1) - (a ?? -1))
    .slice(0, MAX_QUALITIES);

  const options: VideoSiteOption[] = [];
  for (const h of ordered) {
    const single = best(singles.filter((c) => shortEdge(c.fmt) === h));
    const here = videos.filter((c) => shortEdge(c.fmt) === h);
    // H.264 plays everywhere and joins fastest; VP9 and AV1 only win at a height H.264 doesn't reach.
    const plain = here.filter((c) => mimeForCodec(c.fmt.vcodec) === 'video/avc');
    const video = single ? null : best(plain.length ? plain : here);
    const prefix = h ? `${h}p` : 'Video';
    if (single) {
      const est = singleEstimate(single.fmt);
      const exact = est !== null && isExactSize(single.fmt);
      const opt: VideoSiteOption = {
        id: String(single.fmt.format_id ?? `single-${single.index}`),
        label: labelFor(prefix, est, exact),
        height: h,
        audioOnly: false,
        ext: single.fmt.ext ?? 'mp4',
        estBytes: est,
        sizeExact: exact,
        video: part(single.fmt),
        audio: null,
      };
      options.push(opt);
    } else if (video) {
      const sound = soundFor(h);
      if (!sound) continue;
      const v = sizeOf(video.fmt);
      const a = sizeOf(sound.fmt);
      const est = v !== null && a !== null ? v + a : null;
      const vExact = v !== null && isExactSize(video.fmt);
      const exact = est !== null && vExact && isExactSize(sound.fmt);
      options.push({
        id: `${video.fmt.format_id ?? video.index}+${sound.fmt.format_id ?? sound.index}`,
        label: labelFor(prefix, est, exact),
        height: h,
        audioOnly: false,
        videoEstBytes: v,
        videoSizeExact: vExact,
        ext: 'mp4',
        estBytes: est,
        sizeExact: exact,
        video: part(video.fmt),
        audio: part(sound.fmt),
        sound: chosenTiers?.small && sound === chosenTiers.small ? 'small' : 'normal',
      });
    }
  }
  // HDR rows sit under the SDR row of the same height. They are extra: the ladder's height cap and count above do not apply.
  const hdrHeights = [...new Set(hdrVideos.map((c) => shortEdge(c.fmt) as number))].filter((h) => h <= MAX_VIDEO_HEIGHT).sort((a, b) => b - a).slice(0, MAX_HDR_ROWS);
  for (const h of hdrHeights) {
    const sound = soundFor(h);
    if (!sound) break;
    const here = hdrVideos.filter((c) => shortEdge(c.fmt) === h);
    const topRank = Math.min(...here.map((c) => hdrCodecRank(c.fmt.vcodec)));
    const video = best(here.filter((c) => hdrCodecRank(c.fmt.vcodec) === topRank));
    if (!video) continue;
    const v = sizeOf(video.fmt);
    const a = sizeOf(sound.fmt);
    const est = v !== null && a !== null ? v + a : null;
    const vExact = v !== null && isExactSize(video.fmt);
    const exact = est !== null && vExact && isExactSize(sound.fmt);
    options.push({
      id: `${video.fmt.format_id ?? video.index}+${sound.fmt.format_id ?? sound.index}`,
      label: labelFor(`${h}p HDR`, est, exact),
      height: h,
      hdr: true,
      audioOnly: false,
      videoEstBytes: v,
      videoSizeExact: vExact,
      ext: 'mp4',
      estBytes: est,
      sizeExact: exact,
      video: part(video.fmt),
      audio: part(sound.fmt),
      sound: chosenTiers?.small && sound === chosenTiers.small ? 'small' : 'normal',
    });
  }
  // Only picture rows are in the list here (the sound rows follow), so this orders just those: tallest first, HDR after its SDR twin.
  options.sort((x, y) => (y.height ?? -1) - (x.height ?? -1) || Number(x.hdr === true) - Number(y.hdr === true));
  if (audio) {
    const sound = pick.quality === 'small' && smallAudio ? smallAudio : audio;
    const est = sizeOf(sound.fmt);
    options.push({
      id: `audio-${sound.fmt.format_id ?? sound.index}`,
      label: labelFor('Audio only', est, est !== null && isExactSize(sound.fmt)),
      height: null,
      audioOnly: true,
      ext: 'm4a',
      estBytes: est,
      sizeExact: est !== null && isExactSize(sound.fmt),
      video: part(sound.fmt),
      audio: null,
      sound: chosenTiers?.small && sound === chosenTiers.small ? 'small' : 'normal',
    });
  } else {
    // Pick Audio only from every extractable AAC-in-MP4 single, independent of per-height winners and MAX_QUALITIES.
    const extractableSingles: ExtractableSingle[] = singles
      .filter((c) => canExtractM4a(c.fmt))
      .map((c) => ({
        id: String(c.fmt.format_id ?? `single-${c.index}`),
        height: shortEdge(c.fmt),
        estBytes: singleEstimate(c.fmt),
        sizeExact: singleEstimate(c.fmt) !== null && isExactSize(c.fmt),
        tbr: num(c.fmt.tbr),
        video: part(c.fmt),
      }));
    const smallestSingle = pickSmallestSingle(extractableSingles);
    if (smallestSingle) {
      options.push({
        id: `audio-extract-${smallestSingle.id}`,
        label: extractLabel(smallestSingle.estBytes),
        height: null,
        audioOnly: true,
        extractAudio: true,
        ext: 'm4a',
        estBytes: smallestSingle.estBytes,
        sizeExact: false,
        video: smallestSingle.video,
        audio: null,
      });
    }
  }

  // A site that only streams (SoundCloud, some Twitch videos) has no plain file for a kind: the best stream of that kind
  // stands in, saved by the stream path. Plain files always win, so a site with both is listed exactly as before.
  const streams: Cand[] = rawFormats.map((fmt, index) => ({ fmt, index })).filter((c) => c.fmt && isStream(c.fmt));
  if (!options.some((o) => !o.audioOnly)) {
    // One track with picture and sound. A picture-only stream would need its sound joined, which the stream path does not do for a media playlist.
    const pictures = streams.filter((c) => kindOf(c.fmt) === 'single');
    const rows: VideoSiteOption[] = [];
    const heights = [...new Set(pictures.map((c) => shortEdge(c.fmt)))]
      .filter((h) => h === null || h <= MAX_VIDEO_HEIGHT)
      .sort((a, b) => (b ?? -1) - (a ?? -1))
      .slice(0, MAX_QUALITIES);
    for (const h of heights) {
      const c = best(pictures.filter((x) => shortEdge(x.fmt) === h));
      if (!c) continue;
      const est = streamSizeOf(c.fmt, duration);
      rows.push({
        id: String(c.fmt.format_id ?? `stream-${c.index}`),
        label: labelFor(h ? `${h}p` : 'Video', est, false),
        height: h,
        audioOnly: false,
        ext: 'mp4',
        estBytes: est,
        sizeExact: false,
        video: streamPart(c.fmt),
        audio: null,
        stream: streamKindOf(c.fmt) as 'hls' | 'dash',
      });
    }
    options.unshift(...rows);
  }
  if (!options.some((o) => o.audioOnly)) {
    // Only AAC is taken: it is copied into an `.m4a` as it is. Others (Opus in Ogg, MP3 in a playlist) are left out rather than saved as a file that won't play.
    const sounds = streams.filter((c) => kindOf(c.fmt) === 'audio' && /^(mp4a|aac)/i.test(c.fmt.acodec ?? ''));
    const c = best(sounds);
    if (c) {
      const est = streamSizeOf(c.fmt, duration);
      options.push({
        id: `audio-${c.fmt.format_id ?? c.index}`,
        label: labelFor('Audio only', est, false),
        height: null,
        audioOnly: true,
        ext: 'm4a',
        estBytes: est,
        sizeExact: false,
        video: streamPart(c.fmt),
        audio: null,
        stream: streamKindOf(c.fmt) as 'hls' | 'dash',
      });
    }
  }

  const title = typeof r.title === 'string' ? r.title.trim() : '';
  const count = typeof r.playlist_count === 'number' && r.playlist_count > 1 ? Math.floor(r.playlist_count) : null;
  return {
    title,
    id: typeof r.id === 'string' || typeof r.id === 'number' ? String(r.id).trim() : '',
    thumbnail: typeof r.thumbnail === 'string' && r.thumbnail ? r.thumbnail : null,
    uploader: typeof r.uploader === 'string' && r.uploader.trim() ? r.uploader.trim() : null,
    artist: artistOf(r),
    album: typeof r.album === 'string' && r.album.trim() ? r.album.trim() : null,
    trackNumber: typeof r.track_number === 'number' && Number.isInteger(r.track_number) && r.track_number >= 1 && r.track_number <= 65535 ? r.track_number : null,
    uploadDate: dateOf(r.upload_date),
    description: typeof r.description === 'string' && r.description.trim() ? r.description.trim() : null,
    chapters: chaptersOf(r.chapters),
    durationSec: duration,
    site: typeof r.extractor_key === 'string' ? r.extractor_key : '',
    options,
    audioOptions: chosen?.tiers ?? [],
    audioTracks: orderTracks(audioTracks),
    trackKey: chosen?.key ?? null,
    audioSources: audioSourcesOf(all, streams, chosen?.key ?? null, duration),
    subtitles: subtitlesOf(r),
    lyricsCaptions: lyricsCaptionsOf(r),
    lyricsTrack: typeof r.track === 'string' && r.track.trim() ? r.track.trim() : null,
    lyricsLead: leadArtistOf(r),
    lyricsPrivate: lyricsPrivateOf(r) || lyricsUnnamedOf(r),
    postVideos: count,
    webpageUrl: typeof r.webpage_url === 'string' && r.webpage_url ? r.webpage_url : null,
    photos: photosOf(r),
    videoItems: videoItemsOf(r),
  };
}

/** The videos of a post with photos, from the trimmed read's `video_items`, in order. As `VideoSiteInfo.videoItemsOf` in Kotlin. */
export function videoItemsOf(r: Record<string, unknown>): VideoSitePostVideo[] {
  const arr = Array.isArray(r.video_items) ? r.video_items : [];
  const out: VideoSitePostVideo[] = [];
  const seen = new Set<number>();
  for (const item of arr) {
    const v = (item ?? {}) as Record<string, unknown>;
    const position = typeof v.position === 'number' && Number.isInteger(v.position) ? v.position : 0;
    if (position < 1 || seen.has(position)) continue;
    seen.add(position);
    const thumb = typeof v.thumbnail === 'string' && /^https:\/\//i.test(v.thumbnail.trim()) ? v.thumbnail.trim() : null;
    const d = typeof v.duration === 'number' && v.duration > 0 ? v.duration : null;
    out.push({ position, thumbnail: thumb, durationSec: d });
  }
  return out.sort((a, b) => a.position - b.position);
}

/** The file type a photo link names (`jpg` for `.jpeg`), `jpg` when it names none. As `VideoSiteInfo.photoExtOf` in Kotlin. */
export function photoExtOf(url: string): string {
  const path = (url ?? '').split('#')[0].split('?')[0];
  // X names the type in its query (`?format=png&name=orig`) and a Bluesky original in its fragment (`#format=png`), instead of the path.
  const m = /\.(jpe?g|png|webp|heic|heif|avif)$/i.exec(path) ?? /[?&#]format=(jpe?g|png|webp)(?:&|#|$)/i.exec(url ?? '');
  if (!m) return 'jpg';
  const ext = m[1].toLowerCase();
  return ext === 'jpeg' ? 'jpg' : ext;
}

/**
 * The post's photos from the trimmed read's `images` (Kotlin's `trim` keeps them for Instagram): per photo the largest
 * size (width × height; a jpg wins a tie, since every gallery shows it; with no sizes at all, the last link, which
 * yt-dlp ranks best). As `VideoSiteInfo.photosOf` in Kotlin.
 */
export function photosOf(r: Record<string, unknown>): VideoSitePhoto[] {
  const arr = Array.isArray(r.images) ? r.images : [];
  const out: VideoSitePhoto[] = [];
  const seen = new Set<number>();
  for (const item of arr) {
    const img = (item ?? {}) as Record<string, unknown>;
    const position = typeof img.position === 'number' && Number.isInteger(img.position) ? img.position : 0;
    if (position < 1 || seen.has(position)) continue;
    const list: { url: string; w: number; h: number }[] = [];
    for (const c of Array.isArray(img.candidates) ? img.candidates : []) {
      const cand = (c ?? {}) as Record<string, unknown>;
      const u = typeof cand.url === 'string' ? cand.url.trim() : '';
      if (!/^https:\/\//i.test(u)) continue;
      const w = typeof cand.width === 'number' && cand.width > 0 ? Math.floor(cand.width) : 0;
      const h = typeof cand.height === 'number' && cand.height > 0 ? Math.floor(cand.height) : 0;
      list.push({ url: u, w, h });
    }
    if (list.length === 0) continue;
    seen.add(position);
    let best = list[list.length - 1];
    for (const c of list) {
      const area = c.w * c.h;
      const top = best.w * best.h;
      if (area > top || (area === top && area > 0 && photoExtOf(c.url) === 'jpg' && photoExtOf(best.url) !== 'jpg')) best = c;
    }
    const wide = list.filter((c) => c.w >= 150).sort((a, b) => a.w - b.w)[0];
    out.push({ url: best.url, width: best.w || null, height: best.h || null, ext: photoExtOf(best.url), position, preview: wide?.url ?? best.url });
  }
  return out.sort((a, b) => a.position - b.position);
}

const IMG_INDEX = /([?&])img_index=([^&#]*)&?/;
/** X's own link to one item of a post: `/status/<id>/photo/N` (or `/video/N`). As `VideoHosts.X_ITEM`. */
const X_ITEM = /(\/status(?:es)?\/\d+)\/(?:photo|video)\/(\d+)\/?(?=$|[?#])/;

function isXLink(url: string): boolean {
  const h = /^https?:\/\/(?:[^/?#@]*@)?([^/?#:]+)/i.exec(url.trim())?.[1]?.toLowerCase() ?? '';
  return h === 'x.com' || h.endsWith('.x.com') || h === 'twitter.com' || h.endsWith('.twitter.com');
}

/**
 * A photo's place in its post (1-based), from Instagram's own `img_index` on the link, or null when it has none. Each
 * photo of a carousel is saved with the post link plus its place, so it is read again by place, never by size.
 * As `VideoHosts.photoPosition` in Kotlin.
 */
export function photoPosition(url: string | null | undefined): number | null {
  const u = url ?? '';
  const m = (isXLink(u) ? X_ITEM.exec(u.split('#')[0].split('?')[0]) : null) ?? IMG_INDEX.exec(u.split('#')[0]);
  if (!m) return null;
  const n = Number(m[2]);
  return Number.isInteger(n) && n >= 1 && n <= 99 ? n : null;
}

/** The post link without its `img_index`. As `VideoHosts.postLink`. */
export function postLink(url: string): string {
  const hash = url.indexOf('#');
  const body = hash >= 0 ? url.slice(0, hash) : url;
  const tail = hash >= 0 ? url.slice(hash) : '';
  const cut0 = body.replace(IMG_INDEX, (whole, sep: string) => (whole.endsWith('&') ? sep : ''));
  const cut = isXLink(url) ? cut0.replace(X_ITEM, (_w, status: string) => status) : cut0;
  return cut.replace(/[?&]$/, '') + tail;
}

/** The post link of the photo at `position`. As `VideoHosts.photoLink`. */
export function photoLink(url: string, position: number): string {
  const post = postLink(url);
  const hash = post.indexOf('#');
  const body = hash >= 0 ? post.slice(0, hash) : post;
  // On X the place is in the path, where yt-dlp reads it too (a video picked this way is read alone).
  if (isXLink(url)) {
    const q = body.indexOf('?');
    const path = (q >= 0 ? body.slice(0, q) : body).replace(/\/+$/, '');
    return `${path}/photo/${position}${q >= 0 ? body.slice(q) : ''}`;
  }
  return `${body}${body.includes('?') ? '&' : '?'}img_index=${position}`;
}

/**
 * The page link a photo is saved with: the post with its place when the post has more than one photo or the photo
 * isn't its first item, else the post alone. As `QuickVideoFlow.photoPage` in Kotlin.
 */
export function photoPage(url: string, position: number, count: number): string {
  return count > 1 || position > 1 ? photoLink(url, position) : postLink(url);
}

/** The photo of `info` the saved page link points at (its `img_index`, else the first place). Null when the post has none there. */
export function photoAtPage(info: Pick<VideoSiteInfo, 'photos'>, pageUrl: string): VideoSitePhoto | null {
  const position = photoPosition(pageUrl) ?? 1;
  return info.photos.find((p) => p.position === position) ?? null;
}

/**
 * The row Download options starts on for the Video quality setting: the tallest height at or below it, else the
 * smallest one there is (as the Quick card picks). "Ask each time" starts on the tallest. Sizes with no known height
 * come last. Null when the video has no picture row.
 */
export function defaultVideoOption(options: readonly VideoSiteOption[], quality: string): VideoSiteOption | null {
  // An HDR row is a choice you make: no setting starts on one (unless the video has nothing else).
  const pictures = options.filter((o) => !o.audioOnly);
  const videos = pictures.some((o) => !o.hdr) ? pictures.filter((o) => !o.hdr) : pictures;
  if (videos.length === 0) return null;
  const tall = videos.filter((o) => o.height !== null);
  if (quality === 'best' || !Number.isFinite(Number(quality)) || tall.length === 0) return videos[0];
  const cap = Number(quality);
  const under = tall.filter((o) => (o.height as number) <= cap);
  if (under.length > 0) return under.reduce((a, b) => ((b.height as number) > (a.height as number) ? b : a));
  return tall.reduce((a, b) => ((b.height as number) < (a.height as number) ? b : a));
}

/** The default sound quality for a row: Small at 144p and 240p when the track has one, else Normal (#352). */
export function defaultSoundQuality(option: VideoSiteOption | null | undefined, audioOptions: readonly VideoSiteAudioOption[]): SoundQuality {
  if (option && !option.audioOnly && option.height !== null && option.height <= SMALL_SOUND_MAX_HEIGHT && audioOptions.some((a) => a.tier === 'small')) {
    return 'small';
  }
  return 'normal';
}

/** The rows with every separate sound file switched to [tier] of the track in use, keeping row ids stable (#352). */
export function applySoundQuality(info: VideoSiteInfo, tier: SoundQuality): VideoSiteOption[] {
  const pickedAudio = info.audioOptions.find((a) => a.tier === tier) ?? info.audioOptions[0];
  if (!pickedAudio) return info.options;
  return info.options.map((o) => {
    if (o.audio !== null) {
      const vBytes = o.videoEstBytes ?? null;
      const aBytes = pickedAudio.estBytes;
      const estBytes = vBytes !== null && aBytes !== null ? vBytes + aBytes : null;
      const sizeExact = estBytes !== null && (o.videoSizeExact ?? false) && pickedAudio.sizeExact;
      const prefix = o.height ? `${o.height}p${o.hdr ? ' HDR' : ''}` : 'Video';
      return { ...o, audio: pickedAudio.part, estBytes, sizeExact, label: labelFor(prefix, estBytes, sizeExact), sound: pickedAudio.tier };
    }
    if (o.audioOnly && !o.extractAudio) {
      return { ...o, video: pickedAudio.part, estBytes: pickedAudio.estBytes, sizeExact: pickedAudio.sizeExact, label: labelFor('Audio only', pickedAudio.estBytes, pickedAudio.sizeExact), sound: pickedAudio.tier };
    }
    return o;
  });
}

/**
 * The sound quality to keep when the language changes: the same level when the new language has it, else the
 * nearest one, Normal before Small.
 */
export function soundAfterLanguageChange(track: VideoSiteAudioTrack | null | undefined, current: SoundQuality): SoundQuality {
  const has = (q: SoundQuality) => track?.tiers.some((t) => t.tier === q) ?? false;
  if (has(current)) return current;
  return has('normal') ? 'normal' : 'small';
}

/**
 * The track "Phone's language" picks: the first one in the phone's language that isn't an audio description (the
 * original when it already is in that language, since the list puts it first). Null when the video has none, so the
 * original is used. A video that isn't dubbed has one track and gives null.
 */
export function phoneTrackKey(info: Pick<VideoSiteInfo, 'audioTracks'>): string | null {
  if (info.audioTracks.length < 2) return null;
  const mine = phoneLanguage();
  const t = info.audioTracks.find((x) => !x.isDescription && (x.language ?? '').toLowerCase().split('-')[0] === mine);
  return t?.key ?? null;
}

/** The phone's language, for the order of the language list. */
function phoneLanguage(): string {
  try {
    return (Intl.DateTimeFormat().resolvedOptions().locale || 'en').split('-')[0].toLowerCase();
  } catch {
    return 'en';
  }
}

/** Original first, then the phone's language, then A to Z by name, then audio description last. */
function orderTracks(tracks: VideoSiteAudioTrack[]): VideoSiteAudioTrack[] {
  const mine = phoneLanguage();
  const group = (t: VideoSiteAudioTrack) => (t.isDescription ? 3 : t.isOriginal ? 0 : (t.language ?? '').toLowerCase().split('-')[0] === mine ? 1 : 2);
  return [...tracks].sort((a, b) => group(a) - group(b) || soundLanguageName(a).localeCompare(soundLanguageName(b)) || a.position - b.position);
}

/** Language names for when the JS engine has no `Intl.DisplayNames`. */
const LANGUAGE_NAMES: Record<string, string> = {
  ar: 'Arabic', bn: 'Bengali', cs: 'Czech', da: 'Danish', de: 'German', el: 'Greek', en: 'English', es: 'Spanish',
  fa: 'Persian', fi: 'Finnish', fil: 'Filipino', fr: 'French', he: 'Hebrew', hi: 'Hindi', hu: 'Hungarian',
  id: 'Indonesian', it: 'Italian', ja: 'Japanese', kn: 'Kannada', ko: 'Korean', ml: 'Malayalam', mr: 'Marathi',
  ms: 'Malay', nl: 'Dutch', no: 'Norwegian', pa: 'Punjabi', pl: 'Polish', pt: 'Portuguese', ro: 'Romanian',
  ru: 'Russian', sv: 'Swedish', ta: 'Tamil', te: 'Telugu', th: 'Thai', tr: 'Turkish', uk: 'Ukrainian', ur: 'Urdu',
  vi: 'Vietnamese', zh: 'Chinese',
};

/** A language code as a name in the app's language ("es-419" → "Spanish (Latin America)"), else the code. */
export function languageName(code: string | null | undefined): string {
  const c = (code ?? '').trim();
  if (!c) return '';
  const regional = regionalName(c);
  if (regional) return regional;
  try {
    const DN = (Intl as unknown as { DisplayNames?: new (l: string[], o: { type: string }) => { of(x: string): string | undefined } }).DisplayNames;
    if (DN) {
      const name = new DN(['en'], { type: 'language' }).of(c);
      if (name && name.toLowerCase() !== c.toLowerCase()) return name;
    }
  } catch {
    // Fall through to the table.
  }
  return LANGUAGE_NAMES[c.toLowerCase().split('-')[0]] ?? c;
}

/**
 * Sites dub into both written forms of Chinese (and into Brazilian and European Portuguese, Latin American and
 * Spain Spanish). Without Intl.DisplayNames (Hermes has none) the base-language table would name both "Chinese", so
 * the sound-language sheet showed two identical rows.
 */
function regionalName(code: string): string | null {
  const parts = code.toLowerCase().replace(/_/g, '-').split('-');
  const rest = parts.slice(1);
  if (parts[0] === 'zh') {
    if (rest.includes('hant') || rest.some((p) => p === 'tw' || p === 'hk' || p === 'mo')) return 'Chinese (Traditional)';
    if (rest.includes('hans') || rest.some((p) => p === 'cn' || p === 'sg')) return 'Chinese (Simplified)';
  }
  if (parts[0] === 'pt' && rest.includes('br')) return 'Portuguese (Brazil)';
  if (parts[0] === 'pt' && rest.includes('pt')) return 'Portuguese (Portugal)';
  if (parts[0] === 'es' && rest.includes('419')) return 'Spanish (Latin America)';
  if (parts[0] === 'es' && rest.includes('es')) return 'Spanish (Spain)';
  return null;
}

/** A track's name for the list: its language, or "Track 3" when it has none. */
export function soundLanguageName(t: VideoSiteAudioTrack): string {
  return languageName(t.language) || `Track ${t.position + 1}`;
}

/** The Sound language row's value: "English (original)", "English · Audio description". */
export function soundLanguageLabel(t: VideoSiteAudioTrack): string {
  const name = soundLanguageName(t);
  if (t.isDescription) return `${name} · Audio description`;
  return t.isOriginal ? `${name} (original)` : name;
}

/** The tag a row shows in the language sheet: Original only at rank 10, Dubbed for the other ranked tracks. */
export function soundLanguageTag(t: VideoSiteAudioTrack): 'Original' | 'Dubbed' | 'Audio description' | null {
  if (t.isDescription) return 'Audio description';
  if (t.isOriginal) return 'Original';
  return t.rank !== null && t.rank < 5 ? 'Dubbed' : null;
}

/**
 * The site's own subtitle track in the video's own language (yt-dlp's `language`): the words as they are sung, so worth
 * trying as lyrics. Never an automatic track, and never one in another language, which would be a translation. As
 * `VideoSiteInfo.lyricsCaptionsOf` in Kotlin.
 */
export function lyricsCaptionsOf(r: Record<string, unknown>): string | null {
  const lang = typeof r.language === 'string' ? r.language.trim().toLowerCase() : '';
  const subs = r.subtitles;
  if (!lang || !subs || typeof subs !== 'object' || Array.isArray(subs)) return null;
  const keys = Object.keys(subs as object);
  const base = (s: string) => s.toLowerCase().split('-')[0];
  return keys.find((k) => k.toLowerCase() === lang) ?? keys.find((k) => base(k) === base(lang)) ?? null;
}

/** The key Kotlin adds to an answer read with your account (`VideoSites.READ_WITH_ACCOUNT`). yt-dlp has no such key. */
export const READ_WITH_ACCOUNT = 'maglev_read_with_account';

/** yt-dlp's `availability` values that say a video is not open to everyone, as `VideoSiteInfo.NOT_PUBLIC` in Kotlin. */
const NOT_PUBLIC = ['private', 'unlisted', 'needs_auth', 'subscriber_only', 'premium_only'];

/**
 * True when the answer came from a read with your account, or yt-dlp says the video is not open to everyone
 * (`private`, `unlisted`, `needs_auth`, `subscriber_only`, `premium_only`): the lyrics lookup then asks no outside
 * service. Only a positive sign counts: most sites, music sites included, give no `availability` for a public page, and
 * treating that as private would keep LRCLIB from every JioSaavn, SoundCloud or Bandcamp song. As
 * `VideoSiteInfo.lyricsPrivateOf` in Kotlin.
 */
export function lyricsPrivateOf(r: Record<string, unknown>): boolean {
  if (r[READ_WITH_ACCOUNT] === true) return true;
  if (isSoundCloudSecret(r.webpage_url) || isSoundCloudSecret(r.original_url)) return true;
  const availability = typeof r.availability === 'string' ? r.availability.trim().toLowerCase() : '';
  return NOT_PUBLIC.includes(availability);
}

/**
 * A SoundCloud secret link: a track or set shared privately, whose address carries its key as a path segment starting
 * "s-" after the track (`soundcloud.com/user/track/s-AbC`) or as `?secret_token=`. yt-dlp gives such a page no
 * `availability`, so the address is the only sign it is not public. As `VideoSiteInfo.isSoundCloudSecret` in Kotlin.
 */
export function isSoundCloudSecret(url: unknown): boolean {
  if (typeof url !== 'string') return false;
  const m = /^https?:\/\/(?:[^/?#@]*@)?([^/?#:]+)(?::\d+)?([^?#]*)(?:\?([^#]*))?/i.exec(url.trim());
  if (!m) return false;
  const host = m[1].toLowerCase().replace(/\.+$/, '');
  if (host !== 'soundcloud.com' && !host.endsWith('.soundcloud.com')) return false;
  if (m[2].split('/').filter(Boolean).slice(2).some((s) => s.startsWith('s-'))) return true;
  return (m[3] ?? '').split('&').some((p) => p.split('=')[0].toLowerCase() === 'secret_token');
}

/**
 * A short-video site's name for a clip's own sound: the whole name is the placeholder, optionally followed by " - " and
 * the poster's handle ("original sound - name"). As `Lyrics.PLACEHOLDER` in Kotlin.
 */
const LYRICS_PLACEHOLDER = /^\s*(?:original\s+(?:sound|audio)|sonido\s+original|som\s+original|son\s+original|suono\s+originale|audio\s+original|originalton)(?:\s*[-–—]\s*\S.*)?\s*$/i;

/** Sites whose clips file their sound under whoever posted it (yt-dlp's `extractor_key` starts with one of these). */
const POSTER_SOUND_SITES = ['tiktok', 'instagram', 'facebook'];

/**
 * True when the read's song name or artist is not a real song's: a short-video site's placeholder for a clip's own sound
 * ("original sound - name"), or, on TikTok, Instagram or Facebook, an artist that is just the uploader's name or handle
 * (`uploader`, `uploader_id`, `channel`): those sites file a clip's own sound under whoever posted it. Elsewhere an
 * artist named like the uploader is usually the artist's own channel or page, so those still ask LRCLIB. As
 * `VideoSiteInfo.lyricsUnnamedOf` in Kotlin (which also logs a line when the uploader rule skips LRCLIB).
 */
export function lyricsUnnamedOf(r: Record<string, unknown>): boolean {
  const artist = artistOf(r);
  if ((typeof r.track === 'string' && LYRICS_PLACEHOLDER.test(r.track)) || (artist !== null && LYRICS_PLACEHOLDER.test(artist))) return true;
  if (artist === null) return false;
  const site = typeof r.extractor_key === 'string' ? r.extractor_key.toLowerCase() : '';
  if (!POSTER_SOUND_SITES.some((s) => site.startsWith(s))) return false;
  const norm = (s: unknown): string | null => {
    if (typeof s !== 'string') return null;
    const n = s.trim().replace(/^@/, '').replace(/\s+/g, '').toLowerCase();
    return n || null;
  };
  const who = norm(artist);
  return [r.uploader, r.uploader_id, r.channel].some((v) => norm(v) === who);
}

function subtitlesOf(r: Record<string, unknown>): VideoSiteSubtitle[] {
  const keys = (o: unknown): string[] => (o && typeof o === 'object' && !Array.isArray(o) ? Object.keys(o as object) : []);
  const own = keys(r.subtitles);
  const auto = keys(r.automatic_captions).filter((l) => !own.includes(l));
  return [...own.map((language) => ({ language, auto: false })), ...auto.map((language) => ({ language, auto: true }))];
}

/**
 * The subtitle languages picked by default when Save subtitles is on: the video's original language and the
 * person's subtitle languages (Settings → Subtitles), from the site's own tracks only. Automatic tracks are never
 * picked by default.
 */
export function defaultSubtitlePicks(info: VideoSiteInfo, userLanguages: readonly string[]): string[] {
  const base = (l: string) => l.toLowerCase().split('-')[0];
  const original = info.audioTracks.find((t) => t.isOriginal)?.language ?? null;
  const want = [original, ...userLanguages].filter((l): l is string => !!l).map(base);
  const out: string[] = [];
  for (const w of want) {
    const hit = info.subtitles.find((s) => !s.auto && base(s.language) === w && !out.includes(s.language));
    if (hit) out.push(hit.language);
  }
  return out;
}

/** Why a file name can't be used, or null when it can. The screen and the default-name builder share this check. */
export function baseNameProblem(name: string): 'empty' | 'slash' | null {
  if (name.trim().length === 0) return 'empty';
  return /[\\/]/.test(name) ? 'slash' : null;
}

/**
 * A page title made safe as a file name: web addresses removed (a post's "https://t.co/abc" tail), characters a file
 * name can't hold turned into "_", runs of spaces or underscores collapsed to one, and the ends trimmed.
 */
export function cleanTitle(title: string): string {
  return (title ?? '')
    .replace(/https?:\/\/\S+/gi, ' ')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f\\/:*?"<>|]/g, '_')
    .replace(/[​-‏‪-‮⁠-⁤⁦-⁩﻿]/g, '')
    .replace(/[ _]{2,}/g, (run) => (run.includes(' ') ? ' ' : '_'))
    .replace(/^[\s._]+|[\s._]+$/g, '');
}

/** The file name without its extension: the cleaned title (else the site and id, else "Video"), then the height when there is one ("Title 1080p"). A sound has none: its height only says which video it came from. */
export function suggestedBaseName(info: VideoSiteInfo, option: VideoSiteOption): string {
  const site = cleanTitle(info.site);
  const fallback = cleanTitle(site && info.id ? `${site} ${info.id}` : site || info.id) || 'Video';
  const title = cleanTitle(info.title);
  const base = title && baseNameProblem(title) === null ? title : fallback;
  return option.height && !option.audioOnly ? `${base} ${option.height}p${option.hdr ? ' HDR' : ''}` : base;
}

/** A photo's file name without its extension: the post's title, else the site, else "Photo". As `VideoSiteInfo.photoFileName`'s base. */
export function photoBaseName(info: Pick<VideoSiteInfo, 'title' | 'site'>): string {
  const title = cleanTitle(info.title);
  if (title && baseNameProblem(title) === null) return title;
  return cleanTitle(info.site) || 'Photo';
}

/** The headers the engine understands, taken from a part's own (the engine sends one set for both files). */
export function engineHeaders(p: VideoSitePart): { Cookie?: string; Referer?: string; 'User-Agent'?: string; Origin?: string } {
  const out: { Cookie?: string; Referer?: string; 'User-Agent'?: string; Origin?: string } = {};
  for (const [k, v] of Object.entries(p.headers)) {
    const key = k.toLowerCase();
    if (key === 'cookie') out.Cookie = v;
    else if (key === 'referer') out.Referer = v;
    else if (key === 'user-agent') out['User-Agent'] = v;
    else if (key === 'origin') out.Origin = v;
  }
  return out;
}

/** `options.parts` of `addDownload`, or null for a single file. */
export function partsOption(option: VideoSiteOption): { video: { url: string; size?: number }; audio: { url: string; size?: number } } | null {
  if (!option.audio) return null;
  const side = (p: VideoSitePart) => (p.size ? { url: p.url, size: p.size } : { url: p.url });
  return { video: side(option.video), audio: side(option.audio) };
}

/**
 * The caption under "When you share a link". With Download right away on it says when the card still opens: Ask each
 * time for video (a quality is a promise to ask), or notifications off (a failure would have nowhere to show).
 */
export function shareActionCaption(action: 'card' | 'download', askForVideo: boolean, notificationsOn: boolean): string {
  if (action === 'card') return videoSitesCopy.shareAction.captionCard;
  if (!notificationsOn) return videoSitesCopy.shareAction.captionNoNotifications;
  return askForVideo ? videoSitesCopy.shareAction.captionAsk : videoSitesCopy.shareAction.captionDownload;
}
