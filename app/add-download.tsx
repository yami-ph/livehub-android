import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChipGroup, friendlyPath } from '../components/settings/SettingsParts';
import { DownloadParts, PART_CHOICES, useLinkDownloadPrefs } from '../utils/prefs/linkDownloads';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { consumeTrustedShare, getLinkHeaders, maglevEngine, infoHashToMagnet, isDownloadLink, isShareOpen, isTorrentSource, normalizeIncoming, sanitizeFileName, type SignInMode, type SignInUse, type UrlProbe } from 'maglev-engine';
import { useTheme } from '../context/ThemeContext';
import { useMaglevEngine } from '../context/EngineContext';
import { ThemeColors, radius, spacing, touch, type } from '../constants/theme';
import { formatBytes } from '../constants/format';
import { haptic } from '../constants/haptics';
import { StreamSheet } from '../components/browser/StreamSheet';
import { streamKindOfLink } from '../components/browser/streamChoice';
import type { DownloadOptions, FoundItem, VideoSitePeek } from 'maglev-engine';
import { Banner, Button, EmptyBlock, ExperimentalTag, MorphButton, ProgressBar, RadioCard, Screen, TextField, useMorphSettle } from '../components/ui';
import { openBugReport } from '../utils/update/reportBug';
import { useDownloadAdmission } from '../utils/useDownloadAdmission';
import { NoSpaceBanner } from '../components/add/NoSpaceBanner';
import { actionRoute, probeErrorView } from '../utils/downloadCopy';
import { banners, empty, mobileDataLine, notices, recognisedCopy } from '../constants/copy';
import { isCloudShareLink, recognisedLink } from '../utils/linkRecognised';
import { pickFolderForThisDownload } from '../utils/downloadFolder';
import { buildSavePreview, categoryIdForFolder } from '../utils/sortDestination';
import { useSettings } from '../context/SettingsContext';
import { START_ENGINE_LABEL, engineStoppedBody, isEngineStopped } from '../utils/addErrorNotice';
import { findFinishedDownload } from '../utils/alreadyDownloaded';
import { extractYouTubePlaylistUrl, isPlaylistUrl } from '../utils/videoPlaylist';
import { openBrowser } from '../utils/browser/openBrowser';
import { NextTimeQuestion, SignInErrorBlock, useNextTimeQuestion } from '../components/videoSites/SignInBlock';
import { isSignInCode, startFailureText } from '../utils/signIn';
import { fileKind } from '../utils/fileKind';
import { SubtitlesAutoRow, useSubtitlesAuto } from '../components/search/SubtitlesAutoRow';
import { askSubtitles, markNotThisOne } from '../utils/subtitles/requests';
import { buildAsk } from '../utils/addedTray';
import { videoSitesCopy } from '../constants/selfUpdateCopy';
import { joinTrayIfShowing } from '../components/search/AddedTray';
import {
  applySoundQuality, baseNameProblem, buildVideoSiteInfo, defaultSoundQuality, defaultVideoOption, engineHeaders, errorEndsHere, errorOffersBrowser,
  isMusicLink, isNoVideoError, videoSiteErrorAction, isPostLink, isVideoLink, offersReaderUpdate, partsOption, suggestedBaseName, videoSiteErrorMessage,
  type SoundQuality, type VideoSiteErrorDetails, type VideoSiteInfo,
} from '../utils/videoSites';
import { startVideoSiteStream } from '../utils/videoSiteStream';
import { coverPath, dropCover, fetchCover } from '../utils/audioCover';
import { useBrowserPrefs } from '../utils/prefs/browser';
import { audioFormatOf, statsOption, videoFormat } from '../utils/stats/tag';
import { useDebugControls } from '../utils/debug/debugControls';

/** Add a download from a web link: probe the link, show what it is, then start. */
type Phase = 'input' | 'probing' | 'reading' | 'ready' | 'adding' | 'error';

/** Splits "movie.final.mp4" into "movie.final" and ".mp4". A leading dot or a long tail is not an extension. */
function splitName(name: string): { base: string; ext: string } {
  const i = name.lastIndexOf('.');
  if (i <= 0 || name.length - i > 9 || /\s/.test(name.slice(i))) return { base: name, ext: '' };
  return { base: name.slice(0, i), ext: name.slice(i) };
}

/** How long a guess on a page that isn't a known video site may take before it gives up and ends as a page link does. */
const PAGE_READ_MS = 20_000;

/** The read failures that prove a video is on an unlisted page, so they show their own message instead of "no video here". */
const PAGE_READ_KEEPS: ReadonlySet<string> = new Set(['SITE_NEEDS_LOGIN', 'SITE_PROTECTED', 'VIDEO_SITES_OUTDATED', 'SITE_STREAM_ONLY', 'STREAM_LIVE', 'SITE_UPCOMING']);

const INVALID_TEXT = "That isn't a link. Use a link that starts with http or https.";

/** A supported BIGO/TikTok live room is recorded through Streamlink, not the VOD page reader. */
function streamlinkLiveSubfolder(raw: string): string | null {
  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'tiktok.com' || host.endsWith('.tiktok.com')) {
      const match = url.pathname.match(/^\/@([^/]+)\/live(?:\/|$)/i);
      if (!match) return null;
      const username = sanitizeFileName(decodeURIComponent(match[1]));
      return username ? `TikTok/${username}` : null;
    }
    if (host === 'bigo.tv' || host.endsWith('.bigo.tv')) {
      const match = url.pathname.match(/^\/(\d+)(?:\/|$)/);
      return match ? `BIGO/${match[1]}` : null;
    }
  } catch {
    return null;
  }
  return null;
}

function streamlinkRecordingFileName(stem: string): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  const timestamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
  const safeStem = sanitizeFileName(stem.trim()) || 'Live';
  return `${timestamp}_${safeStem}.mp4`;
}

function streamlinkLiveFileName(raw: string): string | null {
  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    if ((host === 'tiktok.com' || host.endsWith('.tiktok.com'))) {
      const match = url.pathname.match(/^\/@([^/]+)\/live(?:\/|$)/i);
      return match ? `TikTok_${sanitizeFileName(decodeURIComponent(match[1]))}.mp4` : null;
    }
    if (host === 'bigo.tv' || host.endsWith('.bigo.tv')) {
      const match = url.pathname.match(/^\/(\d+)(?:\/|$)/);
      return match ? `BIGO_${match[1]}.mp4` : null;
    }
  } catch {
    return null;
  }
  return null;
}

const PART_OPTIONS: { value: DownloadParts; label: string }[] = PART_CHOICES.map((n) => ({ value: n, label: String(n) }));

export default function AddDownloadScreen() {
  const { colors } = useTheme();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const router = useRouter();
  const params = useLocalSearchParams<{ url?: string; source?: string; from?: string; private?: string }>();
  const { defaultStoragePath, storageStatus, downloads, probeUrl, probeStream, startDownload, showNotice, onMeteredNetwork, restartEngine } = useMaglevEngine();
  const { settings } = useSettings();
  // The browser adds `private=1` when it hands a video over from private browsing: Stats then stores no site for it.
  const privateOpen = params.private === '1';
  // Still the link a share opened this screen with (not one typed or pasted over it): Stats files it under "Shared to Maglev".
  const shareHere = () => isShareOpen({ url: params.url, from: params.from }) && [(params.url ?? '').trim(), normalizeIncoming((params.url ?? '').trim())].includes(urlRef.current);

  const [text, setText] = useState('');
  const [phase, setPhase] = useState<Phase>('input');
  const [message, setMessage] = useState<string | null>(null);
  const [errorView, setErrorView] = useState<ReturnType<typeof probeErrorView> | null>(null);
  const [probe, setProbe] = useState<UrlProbe | null>(null);
  const [streamlinkLive, setStreamlinkLive] = useState(false);
  const [notAFile, setNotAFile] = useState(false);
  // The page has no video: the error shows its message with Back only.
  const [noVideo, setNoVideo] = useState(false);
  // The read failed on the video support that came with the app: the error offers Update now.
  const [readerOld, setReaderOld] = useState(false);
  // The read is a guess on a link that isn't on the video-site list (the check called it a page): it says so while it
  // works and gives up after PAGE_READ_MS.
  const [pageRead, setPageRead] = useState(false);
  // The video-site read's error code, for the second action of its error screen (Open in Maglev's browser).
  const [siteCode, setSiteCode] = useState<string | null>(null);
  // The site (and where an account would have come from) the read's error names, for the sign-in block.
  const [siteDetails, setSiteDetails] = useState<VideoSiteErrorDetails | null>(null);
  // What the last read said about your account: the next-time question asks only after a read that used it.
  const [signInUse, setSignInUse] = useState<SignInUse | null>(null);
  const nextTime = useNextTimeQuestion(signInUse);
  const [addError, setAddError] = useState<string | null>(null);
  const [addStopped, setAddStopped] = useState(false);
  const [folderLabel, setFolderLabel] = useState<string | null>(null);
  const [folderPath, setFolderPath] = useState<string | null>(null);
  const [previewFolder, setPreviewFolder] = useState<string | null>(null);
  const [streamItem, setStreamItem] = useState<FoundItem | null>(null);
  const [baseName, setBaseName] = useState('');
  // A link to a video page: the qualities found on it, and the one picked.
  const [site, setSite] = useState<VideoSiteInfo | null>(null);
  // A YouTube video's title, channel and picture from its oEmbed page, shown while the read runs. Never its qualities.
  const [peek, setPeek] = useState<VideoSitePeek | null>(null);
  const [failedThumb, setFailedThumb] = useState<string | null>(null);
  const [optionId, setOptionId] = useState<string | null>(null);
  // The Video quality setting, read through a ref because the page read below is a stable callback.
  const [videoPrefs] = useBrowserPrefs();
  const streamQualityRef = useRef(videoPrefs.streamQuality);
  streamQualityRef.current = videoPrefs.streamQuality;
  const [soundOverride, setSoundOverride] = useState<SoundQuality | null>(null);
  // Parts default to the Settings > Downloads pref; the chips below override it for this download only.
  const [linkPrefs] = useLinkDownloadPrefs();
  const [partsOverride, setPartsOverride] = useState<DownloadParts | null>(null);
  const parts: DownloadParts = partsOverride ?? linkPrefs.downloadParts;
  const token = useRef(0);
  const urlRef = useRef('');
  // A video link gets the Subtitles row.
  const fullName = probe ? baseName.trim() + splitName(probe.name).ext : '';
  const subs = useSubtitlesAuto(!!probe && !streamlinkLive && fileKind(fullName || probe.name) === 'video');
  const allowLanRef = useRef(false);
  // The browser's sign-in the probe went out with; the download sends the same so both see the same file.
  const linkHeadersRef = useRef<Pick<DownloadOptions, 'headers'>>({});
  const startingRef = useRef(false);
  const settleMorph = useMorphSettle();
  // The id of the video-site read in flight, so Cancel, a new link or leaving kills its read process.
  const readIdRef = useRef<string | null>(null);

  const cancelRead = useCallback(() => {
    const id = readIdRef.current;
    readIdRef.current = null;
    if (id) void maglevEngine.videoSitesCancel(id);
  }, []);

  // Set once the person leaves, so a finished button settle does not send them to Transfers afterwards.
  const leftRef = useRef(false);
  useEffect(() => {
    leftRef.current = false;
    return () => {
      leftRef.current = true;
      cancelRead();
    };
  }, [cancelRead]);

  const close = useCallback(() => {
    leftRef.current = true;
    cancelRead();
    if (router.canGoBack()) router.back();
    else router.dismissTo('/');
  }, [router, cancelRead]);

  // Back to a blank slate for a new link, so nothing from the last one (an error, a quality list, a picked name) shows through.
  const resetState = useCallback(() => {
    token.current++;
    cancelRead();
    setSiteCode(null);
    setSiteDetails(null);
    setSignInUse(null);
    startingRef.current = false;
    setMessage(null);
    setErrorView(null);
    setProbe(null);
    setStreamlinkLive(false);
    setSite(null);
    setPeek(null);
    setOptionId(null);
    setSoundOverride(null);
    setBaseName('');
    setNotAFile(false);
    setNoVideo(false);
    setReaderOld(false);
    setPageRead(false);
    setAddError(null);
    setAddStopped(false);
    setStreamItem(null);
    setPartsOverride(null);
    setPhase('input');
  }, [cancelRead]);

  // Reads a video page. Returns true when it took over (the quality list or an error is showing).
  // `quiet` keeps the page's own "not a file" answer when the page isn't a video site, instead of an error of ours.
  // `fresh` skips the 10-minute read cache: Try again must really read again.
  const readSite = useCallback(async (input: string, mine: number, quiet: boolean, fresh = false, signIn?: SignInMode): Promise<boolean> => {
    setPageRead(quiet);
    setPhase('reading');
    const readId = `add-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    readIdRef.current = readId;
    // The title and channel land in about a second on YouTube; the native side answers null at once for other links.
    // Only while this read is the one on screen: a late answer after the read, a new link or Cancel shows nothing.
    setPeek(null);
    void maglevEngine.videoSitesPeek(input).then((p) => {
      if (p && mine === token.current && readIdRef.current === readId) setPeek(p);
    });
    // A guess on an unlisted page gets a short time: past it this screen stops waiting and the page's own ending shows.
    // The cancel only lets go of this screen's hold on the read. When another caller (a background job) is reading
    // the same link the read joins that one and keeps running for it, so the wait must end here, not on the answer.
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const deadline = quiet
      ? new Promise<null>((resolve) => {
          timer = setTimeout(() => {
            timedOut = true;
            if (readIdRef.current === readId) void maglevEngine.videoSitesCancel(readId);
            resolve(null);
          }, PAGE_READ_MS);
        })
      : null;
    const answer = maglevEngine.videoSitesResolve(input, readId, fresh, signIn);
    const res = deadline ? await Promise.race([answer, deadline]) : await answer;
    if (timer) clearTimeout(timer);
    if (readIdRef.current === readId) readIdRef.current = null;
    if (mine !== token.current) return true;
    if (!res || (quiet && timedOut)) return false;
    if (res.ok) {
      let raw: { formats?: unknown } | null = null;
      let info: VideoSiteInfo | null = null;
      try {
        raw = JSON.parse(res.json);
        info = buildVideoSiteInfo(raw);
      } catch {
        info = null;
      }
      // A post with photos (Instagram, X, Pinterest, Flickr...) is chosen on Download options: this screen only lists a
      // video's qualities, so it would end such a post on "no video". The read is cached, so that screen doesn't read again.
      // The person may have left while the read ran (a background job reading the same link still answers this call),
      // so a finished read must not open a screen over where they are now.
      if (info && info.photos.length > 0) {
        if (leftRef.current) return true;
        // `from=add-link` vouches for the link (the user already tapped Get info), `account` keeps a sign-in choice this
        // read succeeded with, and `private` keeps the host out of Stats.
        router.push({
          pathname: '/download-options',
          params: { url: input, from: 'add-link', ...(signIn === 'on' || signIn === 'off' ? { account: signIn } : {}), ...(fresh ? { fresh: '1' } : {}), ...(privateOpen ? { private: '1' } : {}) },
        });
        return true;
      }
      if (info && info.options.length > 0) {
        setSignInUse(res.signIn ?? null);
        setSite(info);
        // Start on the tallest row at or below the Video quality setting, not on the tallest row there is.
        const start = defaultVideoOption(info.options, streamQualityRef.current) ?? info.options[0];
        setOptionId(start.id);
        setSoundOverride(null);
        setBaseName(suggestedBaseName(info, start));
        setPhase('ready');
        return true;
      }
      // A page that lists no format at all has no video. One that lists formats Maglev can't save may still play in the browser.
      const none = !Array.isArray(raw?.formats) || raw.formats.length === 0;
      // On a page that isn't a known video site, no formats is just a page: it ends as a page link always did.
      if (quiet && none) return false;
      setSiteCode(none ? 'SITE_NO_VIDEO' : 'SITE_NO_FORMAT');
      // Both answers offer Maglev's browser, so both take the generic error view with that button.
      setNoVideo(false);
      setNotAFile(true);
      setErrorView({ body: videoSiteErrorMessage(none ? 'SITE_NO_VIDEO' : 'SITE_NO_FORMAT', null, isPostLink(input)), primary: 'retry' });
      setPhase('error');
      return true;
    }
    // On a page that isn't a known video site, only an answer that proves a video is there (sign-in, locked, old reader)
    // gets its own message. Every other failure is "no video here" and ends as a page link always did.
    if (quiet && !PAGE_READ_KEEPS.has(res.code ?? '') && !isSignInCode(res.code)) return false;
    setSiteCode(res.code ?? null);
    setSiteDetails(res.details ?? null);
    // A no-video post still offers Maglev's browser, so it takes the generic error view with that button.
    setNoVideo((isNoVideoError(res.code) || errorEndsHere(res.code)) && !errorOffersBrowser(res.code));
    setNotAFile(errorOffersBrowser(res.code));
    setReaderOld(offersReaderUpdate(res.code));
    setErrorView({ body: videoSiteErrorMessage(res.code, res.details, isPostLink(input)), primary: 'retry' });
    setPhase('error');
    return true;
  }, [router]);

  const submit = useCallback(
    async (raw: string, allowLan = false, fresh = false, signIn?: SignInMode) => {
      const input = normalizeIncoming(raw);
      // A magnet or a .torrent link is a torrent: hand it to Add torrent instead of refusing it.
      if (isTorrentSource(input)) {
        router.replace({ pathname: '/add-torrent', params: { source: input } });
        return;
      }
      // A bare info hash (40 hex or 32 base32) is a torrent too.
      const hashMagnet = infoHashToMagnet(input);
      if (hashMagnet) {
        router.replace({ pathname: '/add-torrent', params: { source: hashMagnet } });
        return;
      }
      if (!isDownloadLink(input)) {
        setMessage(INVALID_TEXT);
        setPhase('input');
        return;
      }
      // A Drive, MediaFire or OneDrive share link is a file link: it goes to the probe, never to a video read.
      const cloudShare = isCloudShareLink(input);
      // A playlist link opens the picker instead of being read as one video.
      if (!cloudShare && isPlaylistUrl(input)) {
        router.replace({ pathname: '/choose-videos', params: { url: input } });
        return;
      }
      // A song on a music site (YouTube Music, SoundCloud, JioSaavn) is chosen on Download options, which opens on Audio like
      // the share card. This screen's quality list is for video: it would open on 1080p with no audio row. An album or
      // set went to Choose videos above. The read is cached by the engine, and `from=add-link` vouches for the link.
      // Only a page of one song goes: an artist page or a file on a music host keeps the paths below. Every choice the
      // person made here travels along (the account pick either way, Try again as a fresh read), as the photo hand-off
      // does. `allowLan` is left out: a music host is a known public site, so no private-address check applies.
      if (!cloudShare && isMusicLink(input) && isVideoLink(input)) {
        router.push({
          pathname: '/download-options',
          params: {
            url: input,
            from: 'add-link',
            ...(signIn === 'on' || signIn === 'off' ? { account: signIn } : {}),
            ...(fresh ? { fresh: '1' } : {}),
            ...(privateOpen ? { private: '1' } : {}),
          },
        });
        return;
      }
      resetState();
      const mine = ++token.current;
      urlRef.current = input;
      linkHeadersRef.current = {};
      allowLanRef.current = allowLan;
      // BIGO/TikTok live rooms use Streamlink's "best" stream and then enter the normal download queue.
      const liveName = !cloudShare ? streamlinkLiveFileName(input) : null;
      if (liveName) {
        setStreamlinkLive(true);
        setProbe({ name: liveName, size: null, resumable: false, urlDisplay: input, contentType: 'video/mp2t' });
        setBaseName(splitName(liveName).base);
        setPhase('ready');
        return;
      }
      // A video page (YouTube, X, Instagram...) has no file to probe: read the page for its videos.
      if (!cloudShare && isVideoLink(input)) {
        await readSite(input, mine, false, fresh, signIn);
        return;
      }
      setPhase('probing');
      // An .m3u8 or .mpd link is a stream: offer the same quality sheet the browser uses.
      // When the probe says it is not a stream, carry on as a plain file.
      // The browser's sign-in for this link (cookies for its exact address), so a file behind a login is not "Forbidden".
      const linkHeaders = await getLinkHeaders(input);
      if (mine !== token.current) return;
      linkHeadersRef.current = Object.keys(linkHeaders).length ? { headers: linkHeaders } : {};
      const streamKind = streamKindOfLink(input);
      if (streamKind) {
        const sp = await probeStream(input, { ...(allowLan ? { allowLan: true } : {}), ...linkHeadersRef.current });
        if (mine !== token.current) return;
        if (sp.ok || (sp.code ?? '').toUpperCase().startsWith('STREAM_')) {
          setStreamItem({
            id: input, url: input, kind: 'video', mime: null, ext: streamKind === 'hls' ? 'm3u8' : 'mpd',
            name: '', size: null, width: null, height: null, source: 'page', stream: streamKind, pageUrl: '', pageTitle: '',
          });
          setPhase('input');
          return;
        }
      }
      const res = await probeUrl(input, { ...(allowLan ? { allowLan: true } : {}), ...linkHeadersRef.current });
      if (mine !== token.current) return;
      if (res.ok) {
        setProbe(res);
        setBaseName(splitName(res.name).base);
        setPhase('ready');
        return;
      }
      setProbe(null);
      // The server says the link is a playlist (its link has no .m3u8 or .mpd): the stream sheet takes it.
      if ((res.code ?? '').toUpperCase() === 'IS_STREAM') {
        setStreamItem({
          id: input, url: input, kind: 'video', mime: null, ext: 'm3u8',
          name: '', size: null, width: null, height: null, source: 'page', stream: 'hls', pageUrl: '', pageTitle: '',
        });
        setPhase('input');
        return;
      }
      // A web page that isn't a known video site may still hold a video: try it before giving up. A 403 is the same
      // guess (many pages refuse a plain request) and so is a page; a busy server (429, 503) is left alone.
      // The engine reports a 403 as LINK_REFUSED (a 403 on a link with a login is AUTH_REQUIRED, which is not guessed).
      const code = (res.code ?? '').toUpperCase();
      const pageGuess = !cloudShare && (code === 'NOT_A_FILE' || code === 'LINK_REFUSED');
      if (pageGuess && (await readSite(input, mine, true))) return;
      if (mine !== token.current) return;
      setNotAFile((res.code ?? '').toUpperCase() === 'NOT_A_FILE');
      setErrorView(probeErrorView(res.code, res.debugMessage, res.httpStatus));
      setPhase('error');
    },
    [probeUrl, probeStream, router, readSite, resetState, privateOpen],
  );

  // Update now: the person asked, so this may use mobile data even with "Update on mobile data" off. Then the same
  // link is read again with the new copy.
  const updateReaderAndRetry = useCallback(async () => {
    const mine = ++token.current;
    setPhase('reading');
    const res = await maglevEngine.videoSitesUpdate();
    if (mine !== token.current) return;
    if (res.ok && res.status !== 'failed') {
      void submit(urlRef.current);
      return;
    }
    setErrorView({ body: videoSitesCopy.add.updateFailed, primary: 'retry' });
    setPhase('error');
  }, [submit]);

  // The `url` or `source` param (a share, a maglev:// link, or another screen) fills the field.
  // Only a share (`from=share`, set by app/+native-intent.tsx and stripped from every outside link)
  // or the Add torrent hand-off (`from=add-torrent`) checks the link at once. Anything else waits for a tap, so a web page or app cannot make the
  // phone fetch a link by opening maglev://add-download.
  const lastIncoming = useRef<string | null>(null);
  useEffect(() => {
    const raw = params.url || params.source;
    const incoming = typeof raw === 'string' ? raw.trim() : '';
    if (!incoming) {
      lastIncoming.current = null;
      return;
    }
    if (incoming === lastIncoming.current) return;
    lastIncoming.current = incoming;
    // A new link while this screen is open (an error, the quality list or anything else showing) starts over.
    resetState();
    const shared = isShareOpen({ url: params.url, from: params.from });
    const clean = normalizeIncoming(incoming);
    // Add torrent hands a plain web link over with `from=add-torrent` (also stripped from outside links):
    // the user already tapped Get info there, so run it once here instead of asking again.
    const handoff = params.from === 'add-torrent' && isDownloadLink(clean);
    if (shared || handoff) {
      setText(clean);
      void submit(clean);
      return;
    }
    if (isTorrentSource(clean)) {
      router.replace({ pathname: '/add-torrent', params: { source: clean } });
      return;
    }
    setText(clean);
    // The share card records the link it opens this screen with. If Android confirms it, this was a real share
    // whose `from` marker did not survive, so read it now. An outside maglev:// link has no record and waits.
    if (typeof params.url === 'string') {
      void consumeTrustedShare(incoming).then((trusted) => {
        if (trusted && lastIncoming.current === incoming) void submit(clean);
      });
    }
  }, [params.url, params.source, params.from, submit, router, resetState]);

  // Free space refreshes when the preview opens.
  const displayedOptions = useMemo(
    () => (site ? (soundOverride ? applySoundQuality(site, soundOverride) : site.options) : []),
    [site, soundOverride],
  );
  const picked = displayedOptions.find((o) => o.id === optionId) ?? null;
  const activeSoundTier: SoundQuality = soundOverride ?? defaultSoundQuality(picked, site?.audioOptions ?? []);
  // A size from the server is exact; a site's format size is a guess (an absurd one is treated as unknown).
  const space = useDownloadAdmission(probe?.size ?? picked?.estBytes ?? null, phase === 'ready', { estimate: probe?.size == null });
  const { doesntFit } = space;
  const sortEnabled = settings.storage.sortByType.enabled;
  const sortFolders = settings.storage.sortByType.folders;
  const previewInputName =
    site && picked
      ? `${sanitizeFileName(baseName.trim()) || 'video'}.${picked.extractAudio ? (picked.ext === 'mp3' ? 'mp3' : 'm4a') : picked.ext}`
      : probe
        ? (baseName.trim() ? baseName.trim() + splitName(probe.name).ext : '') || probe.name
        : null;

  useEffect(() => {
    if ((phase !== 'ready' && phase !== 'adding') || !sortEnabled || folderPath || !previewInputName) {
      setPreviewFolder(null);
      return;
    }
    let alive = true;
    maglevEngine
      .sortPreview({ name: previewInputName })
      .then((r) => {
        if (alive) setPreviewFolder(r.known ? r.folder : null);
      })
      .catch(() => {
        if (alive) setPreviewFolder(null);
      });
    return () => {
      alive = false;
    };
  }, [phase, sortEnabled, sortFolders, folderPath, previewInputName]);

  const savePreview = buildSavePreview({
    sortEnabled,
    customFolderLabel: folderLabel,
    isStagingRoot: settings.downloadFolder?.mode === 'staging',
    previewFolder: streamlinkLive ? sortFolders.livestream : previewFolder,
    storageStatus,
    rootDisplay: settings.downloadFolder?.displayName ?? storageStatus?.path ?? defaultStoragePath,
  });
  const previewCategoryId = !folderPath && sortEnabled
    ? categoryIdForFolder(sortFolders, streamlinkLive ? sortFolders.livestream : previewFolder)
    : null;
  const explicitCategoryId = previewCategoryId && previewCategoryId !== 'other' ? previewCategoryId : null;

  const onChangeText = (next: string) => {
    token.current++;
    setText(next);
    setMessage(null);
    setProbe(null);
    setStreamlinkLive(false);
    setSite(null);
    setSoundOverride(null);
    setPhase('input');
  };

  const handlePaste = async () => {
    haptic('tap');
    let clip = '';
    try {
      clip = (await Clipboard.getStringAsync()).trim();
    } catch {
      clip = '';
    }
    if (!clip) {
      setMessage(notices.inline.clipboardEmpty);
      setPhase('input');
      return;
    }
    const link = normalizeIncoming(clip);
    setText(link);
    void submit(link);
  };

  // "Change" picks a folder for this download only: the path goes to startDownload and the default folder is untouched.
  const handleChangeFolder = async () => {
    haptic('tap');
    try {
      const res = await pickFolderForThisDownload(() => maglevEngine.pickFolder());
      if (res.kind === 'cancelled') return;
      if (res.kind === 'unsupported') {
        setAddError(notices.inline.folderNotDirect);
        return;
      }
      setFolderPath(res.path);
      setFolderLabel(res.label);
    } catch {
      setAddError(notices.inline.folderPickerFailed);
    }
  };

  const nameProblem = baseNameProblem(baseName);
  const nameInvalid = nameProblem !== null;
  const nameError = nameProblem === 'empty' ? 'Enter a file name.' : nameProblem === 'slash' ? "A file name can't contain a slash." : null;
  // The same link was downloaded before: say so, and still allow another copy.
  const already = phase === 'ready' || phase === 'adding' ? findFinishedDownload(urlRef.current, downloads) : null;
  const alreadyNote = already ? <Banner tone="info" title={notices.addDownload.alreadyDownloaded} body={already.name} /> : null;

  const start = async (fromError = false) => {
    if (startingRef.current) return;
    startingRef.current = true;
    try {
      setPhase('adding');
      setAddError(null);
      setAddStopped(false);
      const renamed = !fromError && probe && !nameInvalid && baseName.trim() + splitName(probe.name).ext !== probe.name
        ? baseName.trim() + splitName(probe.name).ext
        : null;
      let res;
      if (streamlinkLive) {
        const resolved = await maglevEngine.streamlinkLiveResolve(urlRef.current);
        if (!resolved.ok || !resolved.streamUrl) {
          haptic('fail');
          setAddError(resolved.message || 'Streamlink could not prepare this live recording.');
          setPhase('ready');
          return;
        }
        // BIGO's HLS playlist is not a plain HLS feed: Streamlink decrypts its segments.
        // Do not send the raw playlist to the native recorder, which would save unusable TS data.
        if (resolved.streamProtocol === 'bigo-hls') {
          haptic('fail');
          setAddError(notices.inline.bigoLiveNeedsStreamlinkReader);
          setPhase('ready');
          return;
        }
        res = await startDownload(resolved.streamUrl, {
          ...statsOption({ via: 'video', format: videoFormat(null) }),
          ...(resolved.headers && Object.keys(resolved.headers).length ? { headers: resolved.headers } : {}),
          liveRecording: true,
          remuxLiveToMp4: true,
          ...(streamlinkLiveSubfolder(urlRef.current) ? { subfolder: streamlinkLiveSubfolder(urlRef.current)! } : {}),
          ...(resolved.streamKind === 'hls' ? { stream: { kind: 'hls', variantId: 'best', live: true } } : {}),
          name: streamlinkRecordingFileName(renamed ? splitName(renamed).base : baseName.trim()),
          ...(folderPath ? { folder: folderPath } : {}),
          sort: !folderPath && sortEnabled,
          ...(explicitCategoryId ? { category: explicitCategoryId } : {}),
          segments: 1,
        });
      } else {
        res = await startDownload(urlRef.current, {
          ...statsOption({ via: shareHere() ? 'share' : 'link', ...(privateOpen ? { noSite: true } : {}) }),
          ...(allowLanRef.current ? { allowLan: true } : {}),
          ...linkHeadersRef.current,
          ...(renamed ? { name: renamed } : {}),
          ...(folderPath ? { folder: folderPath } : {}),
          sort: !folderPath && sortEnabled,
          ...(explicitCategoryId ? { category: explicitCategoryId } : {}),
          segments: parts,
        });
      }
      if (res.ok) {
        haptic('commit');
        if (probe && subs.show) {
          const ask = buildAsk({ infoHash: '', key: `d:${res.id}`, name: renamed ?? probe.name, sizeBytes: probe.size ?? undefined });
          // A link added while the Added message is on screen joins it; otherwise Auto asks on its own.
          const joined = joinTrayIfShowing({ hash: ask.key, name: renamed ?? probe.name, ask, auto: subs.on });
          if (!joined && subs.on) askSubtitles([ask], { auto: true });
          // Settings auto is on and this screen's switch is off: "not this one".
          else if (!joined && !subs.on && subs.settingsOn) markNotThisOne([ask]);
        }
        await settleMorph();
        if (leftRef.current) return;
        router.dismissTo('/');
        return;
      }
      if (res.code === 'DUPLICATE') {
        showNotice({ message: notices.addDownload.duplicate });
        router.dismissTo('/');
        return;
      }
      haptic('fail');
      const stopped = isEngineStopped(res);
      const reason = stopped ? engineStoppedBody(res) : startFailureText(res);
      if (fromError) {
        setErrorView({ body: reason, primary: 'retry' });
        setPhase('error');
        return;
      }
      setAddStopped(stopped);
      setAddError(reason || notices.inline.startDownloadFailed);
      setPhase('ready');
    } finally {
      startingRef.current = false;
    }
  };

  // A video page: add the picked quality. Two files (video and audio) are fetched and joined by the engine.
  const startSite = async () => {
    if (!site || !picked || startingRef.current) return;
    startingRef.current = true;
    try {
      setPhase('adding');
      setAddError(null);
      setAddStopped(false);
      const joined = partsOption(picked);
      // An Audio only row that ends as an M4A Maglev writes (a video's sound, a playlist, a plain M4A) carries the title,
      // artist, album and thumbnail as tags. The thumbnail is fetched to a cache file the engine copies when the
      // download is added, so the file goes again right after.
      const tagM4a = picked.audioOnly && !joined && !!(picked.extractAudio || picked.stream || picked.ext.toLowerCase() === 'm4a');
      const cover = tagM4a ? await fetchCover(site.thumbnail, site.id || String(Date.now())) : null;
      const coverFile = coverPath(cover);
      const artist = site.artist ?? site.uploader;
      const tags: DownloadOptions = tagM4a
        ? {
            audioFormat: 'm4a',
            audioTitle: site.title,
            ...(artist ? { audioArtist: artist } : {}),
            ...(site.album ? { audioAlbum: site.album } : {}),
            ...(site.trackNumber ? { audioTrack: site.trackNumber } : {}),
            ...(coverFile ? { audioCoverPath: coverFile } : {}),
          }
        : {};
      const base = {
        headers: engineHeaders(picked.video),
        pageUrl: urlRef.current,
        fromRead: true,
        ...statsOption({
          via: 'video',
          format: picked.audioOnly ? audioFormatOf(null, !picked.extractAudio, picked.ext) : videoFormat(picked.height),
          durationSec: site.durationSec ?? undefined,
          ...(privateOpen ? { noSite: true } : {}),
        }),
        name: `${sanitizeFileName(baseName.trim()) || 'Video'}.${picked.ext}`,
        ...(folderPath ? { folder: folderPath } : {}),
        sort: !folderPath && sortEnabled,
      };
      // A site that only streams: the row is a playlist, saved by the same stream path the browser's stream sheet uses.
      let res;
      try {
        res = picked.stream
          ? await startVideoSiteStream({ probeStream, startDownload }, picked, { ...base, ...tags })
          : await startDownload(picked.video.url, {
              ...base,
              ...(joined ? { parts: joined } : picked.extractAudio ? { extractAudio: true, segments: parts } : { segments: parts }),
              ...tags,
            });
      } finally {
        dropCover(cover);
      }
      if (res.ok) {
        haptic('commit');
        await settleMorph();
        if (leftRef.current) return;
        router.dismissTo('/');
        return;
      }
      if (res.code === 'DUPLICATE') {
        showNotice({ message: notices.addDownload.duplicate });
        router.dismissTo('/');
        return;
      }
      haptic('fail');
      const stopped = isEngineStopped(res);
      setAddStopped(stopped);
      setAddError(stopped ? engineStoppedBody(res) : startFailureText(res));
      setPhase('ready');
    } finally {
      startingRef.current = false;
    }
  };

  // The debug actions (pull request builds only) drive this screen through its own setters and its own Start.
  useDebugControls('add-download', {
    phase,
    failure: addError ?? (phase === 'error' ? errorView?.body ?? message : null),
    isSite: !!site,
    options: displayedOptions.map((o) => ({ id: o.id, height: o.height, audioOnly: o.audioOnly })),
    submit: (link: string) => {
      const clean = normalizeIncoming(link);
      setText(clean);
      void submit(clean);
    },
    setParts: (n: DownloadParts) => setPartsOverride(n),
    // Same as a tap on the row: the name follows the row, so an audio pick never keeps the video's height.
    pickOption: (id: string) => {
      setOptionId(id);
      const row = displayedOptions.find((o) => o.id === id);
      if (row && site) setBaseName(suggestedBaseName(site, row));
    },
    setFolder: (path: string) => {
      setFolderPath(path);
      setFolderLabel(friendlyPath(path));
    },
    start: () => void (site ? startSite() : start()),
  });

  // ---------- Reading a video page ----------
  if (phase === 'reading') {
    return (
      <Screen title="Add a link" onBack={close}>
        <View style={styles.centered}>
          {peek ? (
            <View style={styles.peek}>
              {failedThumb !== peek.thumbnail ? (
                <Image source={{ uri: peek.thumbnail }} style={styles.peekThumb} resizeMode="cover" onError={() => setFailedThumb(peek.thumbnail)} accessibilityIgnoresInvertColors />
              ) : null}
              <Text style={styles.peekTitle} numberOfLines={2}>{peek.title}</Text>
              {peek.channel ? <Text style={styles.peekChannel} numberOfLines={1}>{peek.channel}</Text> : null}
            </View>
          ) : null}
          <Text style={peek ? styles.caption : styles.heading} accessibilityLiveRegion="polite">{pageRead ? 'Looking for a video on this page…' : 'Reading the video…'}</Text>
          <View style={styles.loadingBar}>
            <ProgressBar indeterminate decorative />
          </View>
          <Button label="Cancel" variant="ghost" onPress={() => { token.current++; cancelRead(); setPhase('input'); }} />
        </View>
      </Screen>
    );
  }

  // ---------- Probing ----------
  if (phase === 'probing') {
    return (
      <Screen title="Add a link" onBack={close}>
        <View style={styles.centered}>
          <Text style={styles.heading} accessibilityLiveRegion="polite">Checking the link…</Text>
          <View style={styles.loadingBar}>
            <ProgressBar indeterminate decorative />
          </View>
          <Button label="Cancel" variant="ghost" onPress={() => { token.current++; setPhase('input'); }} />
        </View>
      </Screen>
    );
  }

  // ---------- Error ----------
  if (phase === 'error' && errorView?.primary === 'blocked') {
    return (
      <Screen title="Add a link" onBack={close}>
        <EmptyBlock
          icon="warning"
          error
          // BLOCKED comes from Wi-Fi only or from the VPN rule; only the first is "waiting for Wi-Fi".
          title={settings.network.wifiOnly ? empty.addDownload.waitingForNetwork.title : 'Blocked by your network settings'}
          body={errorView.body}
          primary={{ label: 'Open settings', onPress: () => router.push(actionRoute('openNetworkSettings') ?? '/settings/network') }}
          secondary={{ label: 'Add anyway', onPress: () => void start(true) }}
        />
      </Screen>
    );
  }
  if (phase === 'error' && errorView?.primary === 'allowDevice') {
    return (
      <Screen title="Add a link" onBack={close}>
        <EmptyBlock
          icon="warning"
          error
          title={empty.addDownload.deviceOnNetwork.title}
          body={errorView.body}
          primary={{ label: 'Allow this device', onPress: () => void submit(urlRef.current, true) }}
          secondary={{ label: 'Back', onPress: () => setPhase('input') }}
        />
      </Screen>
    );
  }
  if (phase === 'error' && siteCode && isSignInCode(siteCode)) {
    return (
      <Screen title="Add a link" onBack={close} scroll>
        <SignInErrorBlock
          code={siteCode}
          details={siteDetails}
          pageUrl={urlRef.current}
          onTryWithAccount={() => void submit(urlRef.current, false, true, 'on')}
          onRetry={() => void submit(urlRef.current, false, true, 'auto')}
          onClose={() => setPhase('input')}
          below={<Button label="Paste another link" variant="ghost" fullWidth onPress={() => { setText(''); void handlePaste(); }} />}
        />
      </Screen>
    );
  }
  if (phase === 'error' && readerOld) {
    return (
      <Screen title="Add a link" onBack={close}>
        <EmptyBlock
          icon="warning"
          error
          title={empty.addDownload.badLink.title}
          body={errorView?.body}
          primary={{ label: videoSitesCopy.add.updateNow, onPress: () => void updateReaderAndRetry() }}
          secondary={{ label: 'Back', onPress: () => setPhase('input') }}
        />
      </Screen>
    );
  }
  if (phase === 'error' && noVideo) {
    return (
      <Screen title="Add a link" onBack={close}>
        <EmptyBlock
          icon="warning"
          error
          title={empty.addDownload.badLink.title}
          body={errorView?.body}
          primary={{ label: 'Back', onPress: () => setPhase('input') }}
          secondary={
            videoSiteErrorAction(siteCode ?? undefined).secondary === 'browser'
              ? { label: "Open in Maglev's browser", onPress: () => openBrowser(router, { url: urlRef.current }, 'replace') }
              : undefined
          }
        />
      </Screen>
    );
  }
  if (phase === 'error') {
    return (
      <Screen title="Add a link" onBack={close}>
        <EmptyBlock
          icon="warning"
          error
          title={errorView?.title ?? empty.addDownload.badLink.title}
          body={errorView?.body}
          primary={
            notAFile
              ? { label: 'Open in browser', onPress: () => openBrowser(router, { url: urlRef.current }, 'replace') }
              : errorView?.primary === 'pasteAnother'
                ? { label: 'Paste another link', onPress: () => { setText(''); void handlePaste(); } }
                : { label: 'Try again', onPress: () => void submit(urlRef.current, false, true) }
          }
          secondary={
            notAFile
              ? { label: 'Paste another link', onPress: () => { setText(''); void handlePaste(); } }
              : siteCode && videoSiteErrorAction(siteCode).secondary === 'browser'
                ? { label: "Open in Maglev's browser", onPress: () => openBrowser(router, { url: urlRef.current }, 'replace') }
                : { label: 'Back', onPress: () => setPhase('input') }
          }
        />
      </Screen>
    );
  }

  // ---------- Ready: a video page ----------
  if ((phase === 'ready' || phase === 'adding') && site && picked) {
    const adding = phase === 'adding';
    // A video shared from a playlist (`watch?v=…&list=…`): offer the whole list, from Choose videos.
    const fullPlaylistUrl = extractYouTubePlaylistUrl(urlRef.current);
    const mobileNote = mobileDataLine(onMeteredNetwork, settings.network.wifiOnly, picked.estBytes, picked.sizeExact);
    return (
      <Screen title="Add a link" onBack={close} scroll contentStyle={styles.content}>
        {alreadyNote}
        <TextField
          value={baseName}
          onChangeText={setBaseName}
          editable={!adding}
          mono
          multiline
          minLines={1}
          size="lg"
          trailing={<Text style={styles.ext}>{`.${picked.ext}`}</Text>}
          error={nameError ?? undefined}
          accessibilityLabel="File name"
        />
        {fullPlaylistUrl ? (
          <View style={styles.actions}>
            <Button
              label="Open full playlist"
              variant="secondary"
              disabled={adding}
              onPress={() => router.replace({ pathname: '/choose-videos', params: { url: fullPlaylistUrl } })}
            />
          </View>
        ) : null}
        {nextTime.site ? <NextTimeQuestion site={nextTime.site} onAnswer={nextTime.answer} /> : null}
        <View style={styles.labelRow}>
          <Text style={styles.meta}>Quality</Text>
          <ExperimentalTag />
        </View>
        <View style={styles.cards} accessibilityRole="radiogroup">
          {displayedOptions.map((o) => (
            <RadioCard
              key={o.id}
              title={o.label}
              description=""
              icon={o.audioOnly ? 'file-audio' : 'file-video'}
              selected={o.id === optionId}
              onPress={() => {
                haptic('select');
                setOptionId(o.id);
                setBaseName(suggestedBaseName(site, o));
              }}
            />
          ))}
        </View>
        {site.audioOptions.length > 1 && !!picked && (picked.audio !== null || picked.audioOnly) ? (
          <ChipGroup
            label="Sound"
            options={site.audioOptions.map((a) => ({ value: a.tier, label: a.label }))}
            value={activeSoundTier}
            onChange={(tier) => {
              haptic('select');
              setSoundOverride(tier);
            }}
          />
        ) : null}
        <View style={styles.captionRow}>
          <Text style={styles.caption}>Video links are experimental. If this one fails,</Text>
          <Pressable
            onPress={openBugReport}
            hitSlop={{ top: 14, bottom: 14, left: 8, right: 8 }}
            accessibilityRole="link"
            accessibilityLabel="Report a bug"
          >
            <Text style={styles.captionLink}>report it</Text>
          </Pressable>
          <Text style={styles.caption}>.</Text>
        </View>
        <View style={styles.destRow}>
          <View style={styles.destText}>
            <Text style={styles.meta}>Save to</Text>
            <Text style={styles.dest} numberOfLines={1} ellipsizeMode="middle" accessibilityLabel={`Save to ${savePreview.destination}`}>
              {savePreview.destination}
            </Text>
            {savePreview.note ? <Text style={styles.meta}>{savePreview.note}</Text> : null}
          </View>
          <Button label="Change" variant="secondary" disabled={adding} onPress={() => void handleChangeFolder()} />
        </View>
        {mobileNote ? <Banner tone="info" title={mobileNote} /> : null}
        <NoSpaceBanner admission={space} />
        {addError ? (
          addStopped ? (
            <Banner
              tone="danger"
              title={empty.engineStopped.title}
              body={addError}
              actionLabel={START_ENGINE_LABEL}
              onAction={() => void restartEngine().then((ok) => { if (ok) void startSite(); })}
              actionBeside
            />
          ) : (
            <Banner tone="danger" title={addError} />
          )
        ) : null}
        <View style={styles.gap}>
          <MorphButton label="Start" morphed={adding} disabled={doesntFit || nameInvalid} onPress={() => void startSite()} />
          <Button label="Cancel" variant="ghost" size="lg" fullWidth disabled={adding} onPress={close} />
        </View>
      </Screen>
    );
  }

  // ---------- Ready ----------
  if ((phase === 'ready' || phase === 'adding') && probe) {
    const adding = phase === 'adding';
    const size = probe.size;
    const mobileNote = mobileDataLine(onMeteredNetwork, settings.network.wifiOnly, size);
    return (
      <Screen title="Add a link" onBack={close} scroll contentStyle={styles.content}>
        {alreadyNote}
        <TextField
          value={baseName}
          onChangeText={setBaseName}
          editable={!adding}
          mono
          multiline
          minLines={1}
          size="lg"
          trailing={splitName(probe.name).ext ? <Text style={styles.ext}>{splitName(probe.name).ext}</Text> : null}
          error={nameError ?? undefined}
          accessibilityLabel="File name"
        />
        <Text style={styles.meta}>{size != null ? formatBytes(size) : 'Size unknown'}</Text>
        <Text style={styles.meta} numberOfLines={2}>{probe.urlDisplay}</Text>
        <Text style={styles.meta}>
          {probe.resumable ? 'You can pause and resume this one.' : "This server can't resume. It starts over if it stops."}
        </Text>
        <View style={styles.destRow}>
          <View style={styles.destText}>
            <Text style={styles.meta}>Save to</Text>
            <Text style={styles.dest} numberOfLines={1} ellipsizeMode="middle" accessibilityLabel={`Save to ${savePreview.destination}`}>
              {savePreview.destination}
            </Text>
            {savePreview.note ? <Text style={styles.meta}>{savePreview.note}</Text> : null}
          </View>
          <Button label="Change" variant="secondary" disabled={adding} onPress={() => void handleChangeFolder()} />
        </View>
        {subs.show ? <SubtitlesAutoRow on={subs.on} onChange={subs.setOn} disabled={adding} /> : null}
        {subs.node}
        <ChipGroup label="Parts" options={PART_OPTIONS} value={parts} onChange={(v) => setPartsOverride(v)} />
        {mobileNote ?<Banner tone="info" title={mobileNote} /> : null}
        <NoSpaceBanner admission={space} />
        {addError ? (
          addStopped ? (
            <Banner
              tone="danger"
              title={empty.engineStopped.title}
              body={addError}
              actionLabel={START_ENGINE_LABEL}
              onAction={() => void restartEngine().then((ok) => { if (ok) void start(); })}
              actionBeside
            />
          ) : (
            <Banner tone="danger" title={addError} />
          )
        ) : null}
        <View style={styles.gap}>
          <MorphButton label="Start" morphed={adding} disabled={doesntFit || nameInvalid} onPress={() => void start()} />
          <Button label="Cancel" variant="ghost" size="lg" fullWidth disabled={adding} onPress={close} />
        </View>
      </Screen>
    );
  }

  // ---------- Input ----------
  const canSubmit = text.trim().length > 0;
  const recognised = recognisedLink(text);
  return (
    <Screen title="Add a link" onBack={close} scroll contentStyle={styles.content}>
      <TextField
        label="Link"
        value={text}
        onChangeText={onChangeText}
        placeholder="Paste a link"
        mono
        multiline
        minLines={3}
        returnKeyType="go"
        onSubmitEditing={() => canSubmit && void submit(text)}
        error={message ?? undefined}
        help={recognised ? recognisedCopy.line(recognised) : undefined}
        accessibilityLabel="Link"
      />
      <View style={styles.actions}>
        <Button label="Paste" icon="clipboard" variant="secondary" onPress={() => void handlePaste()} />
      </View>
      <View style={styles.gap}>
        <Button label="Get info" size="lg" fullWidth disabled={!canSubmit} onPress={() => void submit(text)} />
      </View>
      <StreamSheet item={streamItem} onClose={() => setStreamItem(null)} onStarted={() => { setStreamItem(null); close(); }} onCopyLink={(u) => Clipboard.setStringAsync(u).then(() => true, () => false)} />
    </Screen>
  );
}

const makeStyles = (c: ThemeColors) =>
  StyleSheet.create({
    content: { padding: spacing.lg, gap: spacing.md },
    actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
    gap: { marginTop: spacing.sm },
    cards: { gap: spacing.sm },
    labelRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    captionRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
    caption: { ...type.body, fontSize: type.size.sm, color: c.textMuted },
    captionLink: { ...type.bodyStrong, fontSize: type.size.sm, color: c.accentText, marginLeft: 4 },
    centered: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.lg, paddingHorizontal: spacing.xxxl },
    heading: { ...type.bodyStrong, fontSize: type.size.xl, color: c.text, textAlign: 'center' },
    loadingBar: { width: '70%' },
    peek: { alignSelf: 'stretch', alignItems: 'center', gap: spacing.sm },
    peekThumb: { width: '100%', aspectRatio: 16 / 9, borderRadius: radius.md, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border },
    peekTitle: { ...type.bodyStrong, fontSize: type.size.lg, color: c.text, textAlign: 'center' },
    peekChannel: { ...type.body, fontSize: type.size.sm, color: c.textMuted, textAlign: 'center' },
    ext: { ...type.mono, fontSize: type.size.lg, lineHeight: Math.round(type.size.lg * 1.4), color: c.textMuted },
    meta: { ...type.mono, fontSize: type.size.sm, color: c.textMuted },
    destRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: radius.md,
      padding: spacing.md,
      minHeight: touch.min,
    },
    destText: { flex: 1 },
    dest: { ...type.mono, fontSize: type.size.md, color: c.text, marginTop: 2 },
  });
