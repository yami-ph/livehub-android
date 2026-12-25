/**
 * Browser prefs: persisted in the kv store, read through a hook.
 * The pure URL helpers live in utils/browserUrl.ts and are re-exported here.
 */
import { useSyncExternalStore } from 'react';
import { kvGet, kvSet } from './kv.ts';
import { isKnownEngine, normalizeCustomEngines, type CustomEngine, type SearchEngineId } from '../browserUrl.ts';
import { normalizeSiteHost } from '../browser/popups.ts';
import { redirectSiteKey } from '../browser/siteRules.ts';
import { normalizeRedirectPairs, type RedirectPair } from '../browser/redirects.ts';
import { DEFAULT_FILTER_LISTS, STEVENBLACK_URL, migrateBlocklistUrls } from '../filters/catalog.ts';
import {
  AUDIO_FORMATS, AUDIO_QUALITIES, MP3_BITRATES, type AudioFormatPref, type AudioQualityPref, type Mp3BitratePref,
} from '../audioLadder.ts';

export { toBrowserUrl, SEARCH_ENGINES } from '../browserUrl.ts';
export type { SearchEngine, SearchEngineId, CustomEngine, BrowserTarget } from '../browserUrl.ts';
export type { AudioFormatPref, AudioQualityPref, Mp3BitratePref } from '../audioLadder.ts';

/** The address of the one list Maglev used before 1.4 (StevenBlack). Read only to move old settings over. */
export const DEFAULT_BLOCKLIST_URL = STEVENBLACK_URL;

export interface BrowserPrefs {
  adBlock: boolean;
  /** Allowed sites: "Blocking on this site" is off on these (and their subdomains), without `www.`. */
  allowAdsHosts: string[];
  /** The filter lists switched on: ids from utils/filters/catalog.ts, and `custom-…` for an address in customLists. */
  filterLists: string[];
  /**
   * Built-in lists that are on by default and have already been switched on once for this install. A default list not
   * in here is turned on the next time the prefs are read, then recorded, so a user who turns it off keeps it off.
   */
  builtInApplied: string[];
  /** https addresses of hosts files added before 1.4. Each is a list under Hosts, on while its id is in filterLists. */
  customLists: string[];
  /**
   * Catalog lists Maglev has switched on by its own rule (the defaults, the phone's region), once each. A list here that is
   * off in filterLists was turned off by the user and stays off: nothing switches it on again.
   */
  filterAutoApplied: string[];
  desktopMode: boolean;
  /** Hide video and audio under 1 MB and images under 50 KB in the found-files list. */
  hideSmallFiles: boolean;
  /** A preset id, or `custom:<id>` of an entry in customEngines. Anything unknown reads as DuckDuckGo. */
  searchEngine: SearchEngineId;
  /** Search engines the user added (at most 8), in the order added. */
  customEngines: CustomEngine[];
  /** Keep a history of the pages opened in the browser. */
  saveHistory: boolean;
  /** Offer history matches under the address bar. */
  suggestFromHistory: boolean;
  /** Empty the history when Maglev closes, and again on the next start. */
  clearHistoryOnClose: boolean;
  /** What to do with pop-ups and redirects the user didn't tap for. */
  popupPolicy: PopupPolicy;
  /** Sites allowed to open pop-ups and redirects, normalised (no `www.` or `m.`; matched by suffix). */
  popupAllowHosts: string[];
  /**
   * Sites whose pop-ups and redirects are always blocked, normalised the same way. Precedence: block list > allow list >
   * policy (utils/browser/popups.ts `decideNewWindow`). Set by the card's Block button and Settings › Blocked pop-ups.
   */
  popupBlockHosts: string[];
  /** Sites blocked from sending automatic redirects to other sites, matched by site key. */
  redirectBlockHosts: string[];
  redirectAllowPairs: RedirectPair[];
  /** Page text size in percent. Always one of the values `normalizeTextZoom` returns. */
  browserTextZoom: number;
  /**
   * Private browsing: no history written or suggested, tabs kept in memory only, and cookies of the sites visited
   * wiped when the browser is left (utils/browser/privateSession.ts). UI only; never reaches the engine.
   */
  privateBrowsing: boolean;
  /**
   * Keep pop-up and ad choices made for a site in a private tab. Off: they are put back as they were when the private
   * session ends (utils/browser/privateSiteChoices.ts). UI only.
   */
  keepPrivateSiteChoices: boolean;
  /** Darken pages that only have a light look while Maglev is dark. UI only; the view gets it as a prop. */
  darkPages: boolean;
  /** Start page: the frequent sites section (read from history). */
  showFrequentSites: boolean;
  /** Start page: the bookmark tiles. */
  showBookmarksOnStart: boolean;
  /**
   * Video quality for video links and streams: the tallest height at or below it is taken, or none (ask). Lives here
   * because the stream sheet reads it too; the Video sites page edits it with the two below.
   */
  streamQuality: StreamQuality;
  /** What the Quick card for a video link starts on. The card's switch changes one download, never this. */
  videoType: VideoType;
  /** The sound track for video links: the original, or the phone's language when the video has it. */
  soundLanguage: SoundLanguage;
  /** Audio downloads: the highest sound rate taken, or the best or the smallest. Read like the video quality. */
  audioQuality: AudioQualityPref;
  /** The file an Audio download makes. Best quality takes the best sound the site has; a missing or unknown value reads as it. */
  audioFormat: AudioFormatPref;
  /** The MP3 rate when the format is MP3: Variable adapts to the sound, the others are fixed. */
  mp3Bitrate: Mp3BitratePref;
  /** A whole playlist or album is saved in a folder named after it (inside Videos or Music when Sort by type is on). On by default. */
  playlistFolders: boolean;
  /** The files of a playlist or album start with their place in the list ("01 - Title"). On by default. */
  playlistNumbering: boolean;
  /**
   * Find a song's words for an MP3, Opus or M4A save, write them into the file and as a `.lrc` next to it. On by
   * default; a missing or non-boolean value reads as on. Kotlin reads it when the download is added.
   */
  lyrics: boolean;
  /**
   * What sharing one video link does: open the Quick card, or start the download at once with the defaults above.
   * Kotlin reads it in the share activity with no JS running. A missing or unknown value reads as the card.
   */
  shareAction: ShareAction;
  /**
   * Put the title, channel, date, description, cover, chapters and chosen subtitles inside a video saved from a video
   * site. On by default; a missing or non-boolean value reads as on. Kotlin reads it (see setVideoSitePrefs).
   */
  embedInVideo: boolean;
  /** Refuse cookies set by other sites than the one in the address bar. Read by the browser view. */
  blockThirdPartyCookies: boolean;
  /** Try the https:// address of an http:// page first. Read by the browser view. */
  httpsFirst: boolean;
  /**
   * List Maglev under "Open with" for web links, and so under Settings › Default apps › Browser. Its own switch, not tied
   * to the Browser tab. On by default, and a missing or non-boolean value reads as on. The manifest alias is switched to
   * match at start-up and on every change (SettingsContext), so a restored backup applies too.
   */
  openLinksFromApps: boolean;
  /** Send Global Privacy Control, the legal "do not sell or share my data" signal, to every site. On by default. */
  globalPrivacyControl: boolean;
  /**
   * "Open links in this group": a new tab that a tab in a group opens (Open in new tab, Open in background tab, a page's
   * own new window) joins that group. Off by default, as in Brave. UI only; read by app/browser.tsx.
   */
  openLinksInGroup: boolean;
}

/** Quality a stream starts on. 'ask' preselects nothing, so the user picks in the stream sheet. */
export type StreamQuality = 'best' | '2160' | '1440' | '1080' | '720' | '480' | '360' | 'ask';
export const STREAM_QUALITIES: readonly StreamQuality[] = ['best', '2160', '1440', '1080', '720', '480', '360', 'ask'];

export type VideoType = 'video' | 'audio';
export const VIDEO_TYPES: readonly VideoType[] = ['video', 'audio'];
export type ShareAction = 'card' | 'download';
export const SHARE_ACTIONS: readonly ShareAction[] = ['card', 'download'];

export type SoundLanguage = 'original' | 'phone';
export const SOUND_LANGUAGES: readonly SoundLanguage[] = ['original', 'phone'];

export const TEXT_ZOOM_MIN = 50;
export const TEXT_ZOOM_MAX = 200;
export const TEXT_ZOOM_DEFAULT = 100;
/** The size sheet moves in steps of this many percent. */
export const TEXT_ZOOM_STEP = 10;

/**
 * Not a number: 100. Otherwise clamped to 50..200 and rounded to the nearest 5. The Settings chips include 115 and
 * 175, which a step of 10 would move, and every other chip and every sheet step (from a multiple of 5) already sits
 * on a multiple of 5, so a step of 5 keeps them all exact.
 */
export function normalizeTextZoom(v: unknown): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return TEXT_ZOOM_DEFAULT;
  return Math.round(Math.min(TEXT_ZOOM_MAX, Math.max(TEXT_ZOOM_MIN, v)) / 5) * 5;
}

export type PopupPolicy = 'ask' | 'block' | 'allow';
const POPUP_POLICIES: readonly PopupPolicy[] = ['ask', 'block', 'allow'];

const KEY = 'maglev.browser.prefs.v1';

export function defaultBrowserPrefs(): BrowserPrefs {
  return {
    adBlock: true,
    allowAdsHosts: [],
    filterLists: [...DEFAULT_FILTER_LISTS],
    builtInApplied: DEFAULT_FILTER_LISTS.map(appliedKey),
    customLists: [],
    filterAutoApplied: [],
    desktopMode: false,
    hideSmallFiles: true,
    searchEngine: 'duckduckgo',
    customEngines: [],
    saveHistory: true,
    suggestFromHistory: true,
    clearHistoryOnClose: false,
    popupPolicy: 'ask',
    popupAllowHosts: [],
    popupBlockHosts: [],
    redirectBlockHosts: [],
    redirectAllowPairs: [],
    browserTextZoom: TEXT_ZOOM_DEFAULT,
    privateBrowsing: false,
    keepPrivateSiteChoices: false,
    darkPages: true,
    showFrequentSites: true,
    showBookmarksOnStart: true,
    streamQuality: 'best',
    videoType: 'video',
    soundLanguage: 'original',
    audioQuality: 'best',
    audioFormat: 'best',
    mp3Bitrate: 'variable',
    lyrics: true,
    playlistFolders: true,
    playlistNumbering: true,
    shareAction: 'card',
    embedInVideo: true,
    blockThirdPartyCookies: true,
    httpsFirst: true,
    globalPrivacyControl: true,
    openLinksFromApps: true,
    openLinksInGroup: false,
  };
}

function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string' && s.trim() !== '').map((s) => s.trim()) : [];
}

/** A stored list of sites in normalised form: junk dropped, no duplicates. Old blobs without the field give []. */
function normalizeSiteList(v: unknown): string[] {
  return [...new Set(strings(v).map(normalizeSiteHost).filter((h) => h !== ''))];
}

/**
 * Default lists that earlier 1.4 builds shipped without. Prefs saved by those builds have no `builtInApplied`; they get
 * these switched on once, and every other default is taken as already seen, so a list the user turned off stays off.
 */
const ADDED_AFTER_TRACKING: readonly string[] = ['hagezi-pro', 'maglev-fixes'];

/**
 * The mark `builtInApplied` keeps for a default list. Maglev fixes has its own: builds before it loaded from the APK
 * tried to download it, failed (the address did not exist yet) and switched it off, so every install that never held
 * this mark gets it switched on once more. A later "off" is kept as for any default.
 */
const APPLIED_KEYS: Readonly<Record<string, string>> = { 'maglev-fixes': 'maglev-fixes:apk' };
function appliedKey(id: string): string {
  return APPLIED_KEYS[id] ?? id;
}

/** Tolerant parse: unknown or missing fields fall back to defaults. */
export function normalizeBrowserPrefs(raw: unknown): BrowserPrefs {
  const d = defaultBrowserPrefs();
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const redirectBlockHosts = [...new Set(strings(o.redirectBlockHosts).map(redirectSiteKey).filter(Boolean))];
  // Saved by 1.3 or older: the list addresses become filter lists, once (the old field is not written back).
  const lists = Array.isArray(o.filterLists)
    ? { filterLists: [...new Set(strings(o.filterLists))], customLists: [...new Set(strings(o.customLists).filter((u) => /^https:\/\/\S+$/i.test(u)))] }
    : migrateBlocklistUrls(strings(o.blocklistUrls));
  // A default list the install has not seen yet is switched on once. Fresh installs and 1.3 migrations already hold
  // every default; prefs saved by an earlier 1.4 build hold all but the ones added since.
  let builtInApplied = Array.isArray(o.builtInApplied)
    ? strings(o.builtInApplied)
    : Array.isArray(o.filterLists)
      ? DEFAULT_FILTER_LISTS.filter((id) => !ADDED_AFTER_TRACKING.includes(id)).map(appliedKey)
      : DEFAULT_FILTER_LISTS.map(appliedKey);
  for (const id of DEFAULT_FILTER_LISTS) {
    if (builtInApplied.includes(appliedKey(id))) continue;
    builtInApplied = [...builtInApplied, appliedKey(id)];
    if (!lists.filterLists.includes(id)) lists.filterLists = [...lists.filterLists, id];
  }
  // Saved by 1.3 or older: a plain preset id with no list. That value stays valid as it is.
  const customEngines = normalizeCustomEngines(o.customEngines);
  return {
    adBlock: o.adBlock !== false,
    // Sites allowed to show ads before 1.4 are Allowed sites now: the same list, the same matching.
    allowAdsHosts: [...new Set(strings(o.allowAdsHosts).map((h) => h.toLowerCase()))],
    filterLists: lists.filterLists,
    builtInApplied: [...new Set(builtInApplied)],
    customLists: lists.customLists,
    filterAutoApplied: [...new Set(strings(o.filterAutoApplied))],
    desktopMode: o.desktopMode === true,
    hideSmallFiles: o.hideSmallFiles !== false,
    // A selection that names a removed or broken custom engine falls back to DuckDuckGo.
    searchEngine: isKnownEngine(o.searchEngine, customEngines) ? o.searchEngine : d.searchEngine,
    customEngines,
    saveHistory: o.saveHistory !== false,
    suggestFromHistory: o.suggestFromHistory !== false,
    clearHistoryOnClose: o.clearHistoryOnClose === true,
    popupPolicy: POPUP_POLICIES.includes(o.popupPolicy as PopupPolicy) ? (o.popupPolicy as PopupPolicy) : 'ask',
    popupAllowHosts: normalizeSiteList(o.popupAllowHosts),
    popupBlockHosts: normalizeSiteList(o.popupBlockHosts),
    redirectBlockHosts,
    redirectAllowPairs: normalizeRedirectPairs(o.redirectAllowPairs, redirectBlockHosts),
    browserTextZoom: normalizeTextZoom(o.browserTextZoom),
    privateBrowsing: o.privateBrowsing === true,
    keepPrivateSiteChoices: o.keepPrivateSiteChoices === true,
    darkPages: o.darkPages !== false,
    showFrequentSites: o.showFrequentSites !== false,
    showBookmarksOnStart: o.showBookmarksOnStart !== false,
    // Keep Best available as an explicit choice; saved fixed resolutions remain unchanged.
    streamQuality: (STREAM_QUALITIES as readonly unknown[]).includes(o.streamQuality) ? (o.streamQuality as StreamQuality) : d.streamQuality,
    videoType: (VIDEO_TYPES as readonly unknown[]).includes(o.videoType) ? (o.videoType as VideoType) : d.videoType,
    soundLanguage: (SOUND_LANGUAGES as readonly unknown[]).includes(o.soundLanguage) ? (o.soundLanguage as SoundLanguage) : d.soundLanguage,
    audioQuality: (AUDIO_QUALITIES as readonly unknown[]).includes(o.audioQuality) ? (o.audioQuality as AudioQualityPref) : d.audioQuality,
    audioFormat: (AUDIO_FORMATS as readonly unknown[]).includes(o.audioFormat) ? (o.audioFormat as AudioFormatPref) : d.audioFormat,
    mp3Bitrate: (MP3_BITRATES as readonly unknown[]).includes(o.mp3Bitrate) ? (o.mp3Bitrate as Mp3BitratePref) : d.mp3Bitrate,
    lyrics: o.lyrics !== false,
    playlistFolders: o.playlistFolders !== false,
    playlistNumbering: o.playlistNumbering !== false,
    shareAction: (SHARE_ACTIONS as readonly unknown[]).includes(o.shareAction) ? (o.shareAction as ShareAction) : d.shareAction,
    embedInVideo: o.embedInVideo !== false,
    blockThirdPartyCookies: o.blockThirdPartyCookies !== false,
    httpsFirst: o.httpsFirst !== false,
    globalPrivacyControl: o.globalPrivacyControl !== false,
    openLinksFromApps: o.openLinksFromApps !== false,
    openLinksInGroup: o.openLinksInGroup === true,
  };
}

let cache: BrowserPrefs | null = null;
const listeners = new Set<() => void>();

export function getBrowserPrefs(): BrowserPrefs {
  if (cache) return cache;
  let parsed: unknown = null;
  try {
    const raw = kvGet(KEY);
    if (raw) parsed = JSON.parse(raw);
  } catch {
    // Unreadable: use defaults for this session.
  }
  cache = normalizeBrowserPrefs(parsed);
  return cache;
}

export function updateBrowserPrefs(change: Partial<BrowserPrefs> | ((p: BrowserPrefs) => Partial<BrowserPrefs>)): BrowserPrefs {
  const prev = getBrowserPrefs();
  const patch = typeof change === 'function' ? change(prev) : change;
  cache = normalizeBrowserPrefs({ ...prev, ...patch });
  try {
    kvSet(KEY, JSON.stringify(cache));
  } catch {
    // Kept in memory only.
  }
  listeners.forEach((l) => l());
  return cache;
}

/** Called after every change to the browser prefs. */
export function subscribeBrowserPrefs(l: () => void): () => void {
  return subscribe(l);
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/** Reactive prefs plus the updater. */
export function useBrowserPrefs(): [BrowserPrefs, typeof updateBrowserPrefs] {
  const prefs = useSyncExternalStore(subscribe, getBrowserPrefs, getBrowserPrefs);
  return [prefs, updateBrowserPrefs];
}
