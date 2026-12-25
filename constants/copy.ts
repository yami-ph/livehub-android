import { sizeLabel } from './format.ts';

/**
 * One voice for notices, banners and empty states. Every string a notice, banner or empty state
 * shows lives here, grouped by screen, so scripts/test-copy-voice.js can lint them all.
 * (Native error messages, assistant output and the assistant system prompt are out of scope.)
 *
 * Voice
 *   - Plain, calm, second person. Sentence case. No "!", "Successfully", "Oops", "Uh oh",
 *     "Error:", emoji, ALL CAPS words (acronyms such as VPN, URL, RSS are fine) or ellipses.
 *   - Contractions: "Couldn't", "Can't". Never "Could not", "Cannot", "Please", or a sentence that starts "Unable to" or "Failed to".
 *
 * Notices (toasts)
 *   - Say what happened in the past tense, or what is true now. At most 12 words. Ends with a period.
 *   - An error names the cause in plain words. When the user can do something, the notice carries an
 *     action (Undo, Retry, Open settings), matching AGENTS.md rule 8 (errors) and components/detail/errorActions.ts.
 *     Do not repeat that mapping here.
 *
 * Banners
 *   - A title of at most 8 words with no period, then an optional body of at most 16 words that ends
 *     with a period. At most one action.
 *
 * Empty states
 *   - A title saying what is empty: at most 5 words, no period.
 *   - One line saying how to fill it: at most 16 words, ends with a period.
 *   - At most one primary action. The same structure on every screen.
 *   - A body that comes from the engine at run time (an error message) is passed in by the screen.
 *
 * Glossary: the same word for the same thing everywhere.
 *   - transfer: any item in the Transfers list. The tab, filters and bulk actions say "transfers".
 *   - torrent: an item added from a magnet link or a .torrent file ("Add torrent", the torrent screen).
 *   - download: an item added from a web link ("Add download"), and the act of downloading.
 *   - magnet link: never "magnet URL". folder: never "directory" or "path".
 *   - source: a place Search looks in. Never "provider" or "indexer" on screen.
 *   Known outliers left alone because they come from outside this file: native error messages
 *   ("already in your list") and the assistant ("Already in your downloads").
 */

export const glossary = {
  transfer: { use: 'transfer', avoid: [/\byour list\b/i, /\bqueue item\b/i] },
  torrent: { use: 'torrent', avoid: [/\btorrent url\b/i] },
  magnet: { use: 'magnet link', avoid: [/\bmagnet url\b/i] },
  folder: { use: 'folder', avoid: [/\bdirectory\b/i, /\bfile path\b/i] },
  source: { use: 'source', avoid: [/\bprovider\b/i, /\bindexer\b/i] },
} as const;

/** Words that may be written in capitals. */
export const ACRONYMS = ['VPN', 'URL', 'RSS', 'SD', 'DHT', 'IP', 'ID', 'USB', 'UI', 'OK', 'API', 'VLC', 'HTTP', 'HTTPS', 'UPnP'] as const;

/** Capitalised words that may appear mid-sentence. */
export const PROPER_WORDS = ['Maglev', "Maglev's", 'Android', 'Transfers', 'Wi-Fi', 'Atom', 'Settings', 'Search', 'Feeds', 'Undo', 'Retry', 'Install', 'Remove'] as const;

const toName = (s: string | number) => String(s);

// ---------------------------------------------------------------------------------------------
// Notices
// ---------------------------------------------------------------------------------------------
export const notices = {
  statsForgotten: 'Stats history forgotten.',
  statsForgetFailed: "Stats history couldn't be forgotten. Try again.",
  statsTicketFailed: "The ticket couldn't be shared. Try again.",
  /** Used by more than one screen. */
  common: {
    retryFailed: "Couldn't try again.",
  },
  /** Inline errors set by a screen and shown in a banner or sheet. */
  inline: {
    notTorrentFile: "That isn't a .torrent file.",
    openFileFailed: "Couldn't open that file.",
    clipboardEmpty: 'Your clipboard is empty.',
    clipboardNoLink: "What you copied isn't a link.",
    startDownloadFailed: "Couldn't start this download.",
    folderPickerFailed: "Couldn't open the folder picker. Try again.",
    folderNotDirect: "Maglev can't save straight into that folder. Pick another one.",
    storageRefused: 'Storage access was refused. Files are saved in app storage instead.',
    readFileFailed: "Couldn't read that file. Pick another one.",
    removeTorrentFailed: "Couldn't remove this torrent. Try again.",
    shareFailed: "Couldn't share. Try again.",
    resumeFailed: "Couldn't resume the torrent.",
    streamFailed: "Couldn't start the stream.",
    noPlayer: 'No video player found. Install VLC or another player.',
    readInfoFailed: "Couldn't read torrent info.",
    apiKeyFailed: "Couldn't save the API key on this device. Try again.",
    logsCopied: 'Logs copied.',
    logsCopyFailed: "Couldn't copy logs. Try again.",
  },
  /** context/EngineContext.tsx */
  engine: {
    removed: (name: string | number) => `Removed ${toName(name)}.`,
    removedMany: (count: string | number) => `Removed ${toName(count)} transfers.`,
    removeFailed: (name: string | number) => `Couldn't remove ${toName(name)}. Try again.`,
    removeFailedMany: (count: string | number) => `Couldn't remove ${toName(count)} transfers. Try again.`,
    /** A finished file couldn't be moved into the chosen folder (deleted, say). It stays in app storage. */
    copyFailed: "Can't save to your folder.",
    pauseFailed: (label: string | number) => `Couldn't pause ${toName(label)}. Try again.`,
    resumeFailed: (label: string | number) => `Couldn't resume ${toName(label)}. Try again.`,
    pauseAllFailed: "Couldn't pause all. Try again.",
    resumeAllFailed: "Couldn't resume all. Try again.",
    /** A resume the engine held as Storage full because the room for what is left isn't there. */
    resumeNoSpace: 'Not enough space to resume. Free up space.',
    /** A Retry the engine held as Storage full the same way. */
    retryNoSpace: 'Not enough space to retry. Free up space.',
    /** Held the same way, but it alone would fit: the downloads already writing on that storage take the room. */
    resumeNoSpaceOthers: 'Other downloads need this space. Pause one or free up space.',
    downloadActionFailed: (verb: string | number) => `Couldn't ${toName(verb)}. Try again.`,
  },
  /** Multi-select actions on Transfers. */
  bulk: {
    someFailed: (done: string | number, failed: string | number, verb: string | number) =>
      `${toName(verb)} ${toName(done)}. Couldn't finish ${toName(failed)}.`,
    allFailed: (failed: string | number, verb: string | number) => `Couldn't ${toName(verb)} ${toName(failed)}.`,
  },
  browser: {
    popup: 'Blocked a pop-up.',
    scheme: 'Blocked a link that opens another app.',
    permission: 'Blocked a request for your camera, mic or location.',
    drm: "This video is protected. Maglev can't save it.",
    blob: "This player streams in a way Maglev can't save.",
    /** Copying a file the page built itself (a Download or Export button). */
    fileBusy: 'Getting the file from the page.',
    fileFailed: "Couldn't save this file from this page.",
    fileTooBig: 'This file is too big to save from a page.',
    fileNoSpace: "There isn't enough space to save this file.",
    linkCopied: 'Link copied.',
    linkCopyFailed: "Couldn't copy the link.",
    addedToTransfers: 'Added to Transfers.',
    /** The summary after a batch. `duplicate` is files already in Transfers. */
    batchDone: (added: string | number, duplicate: string | number, failed: string | number) => {
      const a = Number(added);
      const d = Number(duplicate);
      const f = Number(failed);
      if (a === 0 && d === 0) return `Couldn't add ${f} ${f === 1 ? 'file' : 'files'}.`;
      return [a > 0 ? `Added ${a}.` : '', d > 0 ? `${d} already in Transfers.` : '', f > 0 ? `${f} failed.` : ''].filter(Boolean).join(' ');
    },
    adsAllowed: (site: string | number) => `Blocking off on ${toName(site)}.`,
    adsBlocked: (site: string | number) => `Blocking on for ${toName(site)}.`,
    listAddressAdded: 'List address added.',
    dataCleared: 'Browsing data cleared.',
    dataClearFailed: "Couldn't clear browsing data.",
    historyCleared: 'History cleared.',
    historyClearFailed: "Couldn't clear history.",
    historyRemoved: 'Removed from history.',
    historyHostRemoved: (count: string | number, host: string | number) =>
      `Removed ${toName(count)} ${Number(count) === 1 ? 'page' : 'pages'} from ${toName(host)}.`,
    historyRemoveFailed: "Couldn't remove that page.",
    historyRestoreFailed: "Couldn't bring it back.",
    /** Filter list update errors, keyed by the native error code. Blocking always keeps the lists in use. */
    listError: {
      BLOCKED: 'Blocked by your network settings.',
      INVALID_STATE: 'Blocking is busy. Try again in a moment.',
      NO_WEBVIEW: "The browser can't open on this phone, so its lists aren't used.",
      OTHER: "Couldn't update the lists. Blocking still uses the copies on your phone.",
    },
  },
  addDownload: {
    duplicate: 'This link is already in Transfers.',
    /** Shown on Add a link above the name of the finished download that has the same link. */
    alreadyDownloaded: 'You already downloaded this.',
  },
  addTorrent: {
    addedWaiting: 'Added. You can choose files once its details arrive.',
    addFailed: 'Something went wrong. Try again.',
  },
  detail: {
    keepOneFile: 'Keep at least one file.',
    skippedSome: (n: number | string) => `Skipped ${n} ${Number(n) === 1 ? 'file' : 'files'}. Finished files can't be skipped. Use Remove.`,
    finishedCantSkip: "Finished files can't be skipped. Use Remove to delete them.",
    priorityFailed: "Couldn't change the file priority.",
    lookingForPeers: 'Looking for more peers.',
    retryIn: (seconds: string | number) => `Try again in ${toName(seconds)} s.`,
    peersFailed: "Couldn't ask for more peers.",
    magnetCopied: 'Magnet link copied.',
    magnetCopyFailed: "Couldn't copy the magnet link.",
    magnetShareFailed: "Couldn't share the magnet link.",
    torrentSaveFailed: "Couldn't save the .torrent file.",
    limitFailed: "Couldn't change the speed limit.",
    stopWhenDoneFailed: "Couldn't change sharing for this torrent.",
    moving: 'Moving files.',
    checking: 'Checking files.',
    openFolderFailed: "Couldn't open the folder.",
    stateFailed: "Couldn't change the torrent state.",
    resumedToStream: 'Resumed to stream.',
  },
} as const;

// ---------------------------------------------------------------------------------------------
// Banners (inline notices with a title, an optional body and at most one action)
// ---------------------------------------------------------------------------------------------
export const banners = {
  settings: {
    notificationsOff: { title: 'Notifications are off', body: 'Downloads may stop in the background.' },
    batteryRestricted: { title: 'Battery limits may stop downloads' },
    legacyStorageDenied: { title: 'Storage access denied', body: 'Files are saved in app storage instead.' },
  },
  storage: {
    folderAccessLost: { title: 'Folder access lost', body: 'Maglev can no longer write to your chosen folder.' },
    appStorageFallback: { title: 'Files are saved in app storage', body: 'Choose a folder to save them where your file manager can see them.' },
  },
  browser: {
    installer: { title: 'This is an app installer', body: 'Only download it if you trust the site.' },
    sslRefused: { title: "Couldn't open this page securely", body: "The site's certificate isn't trusted, so Maglev stopped." },
    localRefused: { title: 'Blocked a device on your network', body: "Pages can't send you there. Type the address yourself if you trust it." },
    streamProtected: { title: 'This video is protected' },
    streamLive: { title: 'This is a live stream' },
    streamUnsupported: { title: "Maglev can't save this kind of stream" },
    streamFailed: { title: "Couldn't read this stream" },
  },
  addDownload: {
    notEnoughSpace: { title: 'Not enough space', body: 'Free up some storage, then try again.' },
  },
  addTorrent: {
    addFailed: { title: "Couldn't add this torrent" },
  },
  feeds: {
    loadFailed: (name: string | number) => ({ title: `Couldn't load ${toName(name)}` }),
  },
  transfers: {
    magnetInClipboard: { title: 'Add the magnet you copied?' },
    torrentLinkInClipboard: { title: 'Add the torrent link you copied?' },
    linkInClipboard: { title: 'Add the link you copied?' },
  },
  detail: {
    updatesPaused: { title: 'Updates paused' },
    // A magnet that has found no one to ask for its file list after a couple of minutes.
    noMetadata: {
      title: 'No one has sent the file list yet',
      body: "Some listings aren't shared any more. The site's page or .torrent file may still work.",
      openPage: 'Open page',
      tryTorrent: 'Try the .torrent',
    },
    torrentProblem: { title: 'This torrent has a problem' },
    deleteFailed: { title: "Couldn't delete" },
    removeFailed: { title: "Couldn't remove" },
    shareFailed: { title: "Couldn't share" },
    actionFailed: { title: "Couldn't do that" },
    moveFailed: { title: "Couldn't move" },
  },
  sources: {
    unsafe: { title: 'Unsafe source' },
  },
} as const;

// ---------------------------------------------------------------------------------------------
// Empty states: a title (what is empty) and a body (how to fill it)
// ---------------------------------------------------------------------------------------------
/** Prompt shown when switched-off sources could have answered. */
export const SEARCH_TURN_ON_MORE = 'Turn on more sources';
/** The button on the idle Search screen that opens Settings → Search sources. */
export const SEARCH_ADD_SOURCES = 'Add sources';
export const offSourcesSentence = (k: number): string => (k === 1 ? '1 more source is off.' : `${k} more sources are off.`);

export const empty = {
  statsCargo: { title: 'Nothing finished here', body: 'Finished downloads in this range show up here, by where they came from.' },
  statsSites: { title: 'No sites yet', body: 'Downloads from video sites, links and the browser show their site here. Torrents have none.' },
  statsQuality: { title: 'No site downloads yet', body: 'Pick a quality when you download from a video site and it shows up here.' },
  statsSpeed: { title: 'Not enough downloads yet', body: 'After 5 finished downloads, your busiest day and hour show up here.' },
  statsBlocker: { title: 'Nothing blocked yet', body: 'Open a page in the browser and blocked ads and trackers show up here.' },
  statsStreak: { title: 'No streak yet', body: 'Finish a download today to start one.' },
  statsAll: { title: 'Nothing downloaded yet', body: 'Download something and your first building appears here.' },
  transfers: {
    none: { title: 'Nothing downloading', body: 'Paste a link to a video, file, magnet or torrent, or find something.' },
    /** Under the finder tiles: the Share route, which the screen's buttons don't cover. */
    shareHint: 'In another app, tap "Share", then Maglev.',
    noMatch: { title: 'No matching transfers', body: 'Try a different search.' },
    noneInFilter: (filter: string | number) => ({
      title: `No ${toName(filter).toLowerCase()} transfers`,
      body: 'Pick another filter to see more.',
    }),
  },
  search: {
    unavailable: { title: 'Search is unavailable right now', body: 'Check your connection and try again.' },
    noSource: { title: 'No source covers this category', body: 'Turn on a source that searches it.' },
    /** Every source is off, so no category (including All) can be searched. */
    noneOn: { title: 'No sources are on', body: 'Turn on a source in Settings → Search sources.' },
    /** `canAdd`: some source is still off and can be turned on, so the body points at the Add sources button. */
    idle: (sources: number | string, canAdd = false) => ({
      title: `Search ${toName(sources)} ${Number(sources) === 1 ? 'source' : 'sources'} at once`,
      body: canAdd ? 'Add more sources for wider results. Tap the box for recent searches.' : 'Tap the box to see your recent searches.',
    }),
    noAnswer: { title: 'No source answered', body: 'Check your connection or try other sources.' },
    /** `off`: the sources that are switched off and could have answered. */
    noResults: (query: string | number, off = 0) => ({
      title: 'No results',
      body: `Nothing matches "${toName(query)}". Try fewer words or another category.${off > 0 ? ` ${offSourcesSentence(off)}` : ''}`,
    }),
  },
  feeds: {
    none: { title: 'No feeds yet', body: 'Follow a feed to see new releases here.' },
    nothingNew: { title: 'Nothing new yet', body: 'Pull down to check for new releases.' },
  },
  addTorrent: {
    noFiles: { title: 'No files listed', body: 'This torrent has no files to choose from.' },
    noMatchingFiles: { title: 'No files match', body: 'Try a different search or clear the filter.' },
    duplicate: { title: 'Already in Transfers', body: 'This torrent is already added.' },
    timedOut: { title: "Couldn't find torrent info" },
    timedOutMagnet: 'No peers answered in time. Retry, or add it anyway and Maglev keeps looking.',
    timedOutFile: 'No peers answered in time.',
    readFailed: { title: "Couldn't read this torrent" },
    /** A .torrent another app handed over could not be read (Android only shares it for a moment): the picker is the way out. */
    fileUnreadable: { title: "Couldn't read this file", body: 'Pick it again.' },
  },
  addDownload: {
    waitingForNetwork: { title: 'Waiting for Wi-Fi' },
    deviceOnNetwork: { title: 'A device on your network' },
    badLink: { title: "Couldn't use this link" },
  },
  detail: {
    notFound: { title: 'Torrent not found', body: 'It may have been removed.' },
    /** The page of a link download whose id is not in the list (removed, or a stale link). */
    downloadNotFound: { title: 'Download not found', body: 'It may have been removed.' },
    loadFailed: { title: "Couldn't load this torrent" },
    noFiles: { title: 'No files yet', body: 'File info appears once the torrent has its metadata.' },
    noMatchingFiles: { title: 'No files match', body: 'Try a different search or clear the filter.' },
    peersUnavailable: (connected: string | number) => ({
      title: "Peer details aren't available yet",
      body: `${toName(connected)} connected. The list fills in shortly.`,
    }),
    noPeers: { title: 'No peers connected', body: 'Peers show up while the torrent is running.' },
    noTrackers: { title: 'No trackers', body: 'Peers can still be found without one. Add a tracker to look for more.' },  },
  browser: {
    start: { title: 'Nothing open yet', body: 'Type an address or search for something above.' },
    crashed: { title: 'This page stopped working', body: 'Reload to try it again.' },
    noFiles: { title: 'No files found yet', body: 'Play a video or open a page with files. Maglev lists what it finds here.' },
    noAllowedSites: { title: 'No allowed sites', body: 'Sites where you turn blocking off show up here.' },
    historyEmpty: { title: 'No history yet', body: 'Pages you open in the browser show up here.' },
    historyOff: { title: 'History is off', body: 'Turn it on in the browser settings to keep pages you open.' },
    historyNoneInRange: { title: 'Nothing here', body: 'No pages from this time. Tap the chip again to see everything.' },
    historyNoResults: { title: 'No matches', body: 'Try another word or part of an address.' },
    historyFailed: { title: "History isn't available", body: "Maglev couldn't open it. Try again." },
  },
  engineError: {
    title: "The downloader didn't start",
  },
  /** utils/addErrorNotice.ts, app/add-torrent.tsx, app/engine-error.tsx */
  engineStopped: {
    title: 'The downloader stopped',
    noReason: "It couldn't be started again.",
  },
} as const;

/**
 * The Filter files box on Add torrent and on a torrent's Files tab, and the buttons that act on the files that match.
 * Short labels and button names, not sentences.
 */
/** Torrent page, Trackers tab: the count beside Add tracker, over the list. */
export const trackerListCopy = {
  count: (n: number) => (n === 1 ? '1 tracker' : `${n} trackers`),
} as const;

export const addTorrentFilterCopy = {
  placeholder: 'Filter files',
  clear: 'Clear file filter',
  label: 'Filter files by name',
  clearButton: 'Clear filter',
  match: 'match',
  matches: 'matches',
  selectAllMatching: 'Select all matching files',
  selectAll: 'Select all files',
  deselectAllMatching: 'Deselect all matching files',
  deselectAll: 'Deselect all files',
  /** Files tab: starts selecting with every matching file ticked, so First, Normal, Skip or Remove act on them. */
  selectThese: 'Select these',
} as const;

/** The selection card on Add torrent: how many files are ticked and whether they fit on the phone. */
export const addTorrentSpaceCopy = {
  selected: (n: number, of: number) => `${n} of ${of} selected`,
  fits: (leaves: string, afterOthers: boolean) => `Fits. Leaves ${leaves} free${afterOthers ? ' after your other downloads finish' : ''}.`,
  tight: (leaves: string, afterOthers: boolean) => `Tight fit. Leaves ${leaves} free${afterOthers ? ' after your other downloads finish' : ''}.`,
  over: (over: string, othersUseRest: boolean) =>
    `${over} over the line. Untick files to fit.${othersUseRest ? ' Your other downloads are using the rest.' : ''}`,
  picked: (size: string) => `${size} picked`,
  roomFor: (size: string) => `Room for ${size}`,
  biggestFirst: 'Biggest first',
  biggestFirstHint: 'Untick the largest files until the rest fits',
  skipToFit: 'Untick this and it fits',
  stagingMaglev: 'Maglev storage',
  stagingTarget: 'Target folder',
  stagingFree: (size: string) => `${size} free`,
  stagingNote: 'Files wait in Maglev storage before they move, so room there counts twice.',
  barLabel: (picked: string, room: string, over: boolean) =>
    `${picked} picked. Room for ${room}.${over ? ' Over the room.' : ''}`,
} as const;

/**
 * The "Not enough space" banner on the download sheets. The banner re-checks on its own (coming back to the app, every
 * few seconds while it shows); Check again does it at once.
 */
export const spaceCheckCopy = {
  checkAgain: 'Check again',
  freeUp: 'Free up space',
  /** Opens the download named in the body. */
  openHolder: 'Open it',
  /** The download holding the most space, and the rest when there are others. */
  holder: (name: string, more: string, others: number, othersMore: string) =>
    `${name} needs ${more} more${others > 0 ? `, and ${others === 1 ? '1 other download needs' : `${others} other downloads need`} ${othersMore}` : ''}.`,
  /** Pausing it alone makes room: a link download the user paused holds no space. Shown only when it can be paused. */
  pauseToFit: 'Pause it to download this first.',
} as const;

/** Labels for browser history: the screen, the suggestions, the clear sheet and its settings. */
/** The full-screen address surface while the address bar is being edited. */
export const addressCopy = {
  back: 'Back',
  clear: 'Clear',
  thisPage: 'This page',
  copyLink: 'Copy link',
  share: 'Share',
  edit: 'Edit address',
  bookmarks: 'Bookmarks',
  recent: 'Recent',
  surfaceLabel: 'Address suggestions',
  searchFor: (engine: string, text: string) => `Search ${engine} for \u201c${text}\u201d`,
  goTo: (address: string) => `Go to ${address}`,
  addMagnet: 'Add this magnet link',
  copiedLink: 'Link you copied',
  copiedMagnet: 'Magnet link you copied',
  copiedText: 'Search for text you copied',
  fill: (title: string) => `Put ${title} in the address bar`,
} as const;

export const historyCopy = {
  title: 'History',
  menuRow: 'History',
  searchPlaceholder: 'Search history',
  searchLabel: 'Search history',
  clear: 'Clear history',
  clearLabel: 'Clear history',
  /** Day headers always carry the full date; Today and Yesterday keep their name in front of it. */
  todayDate: (date: string) => `Today · ${date}`,
  yesterdayDate: (date: string) => `Yesterday · ${date}`,
  /** "12 pages"; with more still to load the last day reads "100+ pages". */
  pageCount: (n: number, atLeast: boolean) => `${n}${atLeast ? '+' : ''} ${n === 1 && !atLeast ? 'page' : 'pages'}`,
  expandHint: 'Shows the pages from this day',
  collapseHint: 'Hides the pages from this day',
  rangesLabel: 'Jump to a time range',
  ranges: { today: 'Today', yesterday: 'Yesterday', week: 'Last 7 days', month: 'This month', older: 'Older' },
  rowMenuLabel: (title: string | number) => `Options for ${title}`,
  remove: 'Remove',
  removeHost: (host: string | number) => `Remove all from ${host}`,
  loadMore: 'Loading more',
  retry: 'Retry',
  suggestionsLabel: 'Suggestions from history',
  bookmarkHint: 'Bookmark',
  /** The ⋮ sheet title: with a page open, and on a blank tab. */
  menuTitlePage: 'This page',
  menuTitleBlank: 'Browser',
  /** "Recent" on the new-tab page. */
  recent: { title: 'Recent', label: 'Recent pages', seeAll: 'See all', seeAllLabel: 'See all history' },
  settings: {
    section: 'History',
    private: 'Private browsing',
    privateSubtitle: "Don't keep history or open tabs, and clear cookies and cached pages from sites you visit when you leave the browser. Site storage and third-party cookies can stay.",
    privateIndicator: 'Private browsing is on',
    keepSiteChoices: 'Keep pop-up and ad choices from private tabs',
    keepSiteChoicesSubtitle:
      'Off: sites you allow or block in a private tab go back to normal when you leave private browsing.',
    save: 'Save history',
    saveSubtitle: 'Keeps the pages you open on this phone.',
    savePrivateNote: 'Nothing is saved while Private browsing is on.',
    suggest: 'Suggest from history',
    suggestSubtitle: 'Shows matching pages while you type an address.',
    suggestPrivateNote: 'Hidden while Private browsing is on.',
    clearOnClose: 'Clear history when Maglev closes',
    clearOnCloseSubtitle: 'Clears history when you close Maglev, and again when it next starts.',
    open: 'History',
    clear: 'Clear history',
  },
  sheet: {
    rangeTitle: 'Clear history',
    rangeSubtitle: 'Removes pages you opened in the browser.',
    dataTitle: 'Clear browsing data',
    dataSubtitle: 'Cookies sign you out of sites. Clearing them also resets the checks Search passed with Cloudflare.',
    ranges: { hour: 'Last hour', today: 'Today', week: 'Last 7 days', all: 'All time' },
    history: 'History',
    cookies: 'Cookies and site data',
    cache: 'Cache',
    clear: 'Clear',
    cancel: 'Cancel',
    retry: 'Retry',
    clearing: 'Clearing',
  },
} as const;

/** Labels for browser tabs, the link menu and pop-ups. */
/**
 * A phone with no working WebView (Chrome and Android System WebView both off or broken). Maglev's browser, its sign-in
 * and the Cloudflare check need one; downloads, torrents and video links don't.
 */
export const noWebView = {
  title: "The browser can't open",
  body:
    "Maglev's browser needs Android System WebView or Chrome. Turn one of them on in app settings, then come back. If the browser still doesn't open, close Maglev from your recent apps and open it again. Downloads, torrents and video links still work.",
  openSettings: 'Open app settings',
  back: 'Back',
  /** A WebView part broke while no WebView was on: only a new start of Maglev brings the browser back. */
  restartBody:
    "Maglev's browser needs Android System WebView or Chrome. Turn one of them on in app settings, then restart Maglev so the browser can use it. Downloads, torrents and video links still work.",
  /** The same, while downloads run: Maglev restarts itself only when nothing would be cut off. */
  restartBusyBody:
    "Maglev's browser needs Android System WebView or Chrome. Turn one of them on in app settings. Then Maglev has to restart, and it can only do that while nothing is downloading or seeding. Pause your downloads, then come back here.",
  restart: 'Restart Maglev',
  restartFailed: "Maglev couldn't restart. Close it from your recent apps and open it again.",
  solver:
    "This check needs Android System WebView or Chrome. Turn one of them on, then come back. If it still doesn't open, close Maglev from your recent apps and open it again.",
};

export const browserTabs = {
  tabButtonLabel: (count: number | string) => `Tabs, ${count} open`,
  /** Shown in the tab button above 99. */
  tabButtonMany: ':D',
  switcher: {
    title: 'Tabs',
    newTab: 'New tab',
    menuLabel: 'Tab options',
    closeAll: 'Close all tabs',
    closeTabLabel: (title: string | number) => `Close ${title}`,
    blankTitle: 'New tab',
  },
  closedTab: 'Tab closed.',
  closedAll: 'All tabs closed.',
  undo: 'Undo',
  capNotice: 'You have 50 tabs open. Close some to open more.',
  longPress: {
    openNewTab: 'Open in new tab',
    openBackground: 'Open in background tab',
    copyLink: 'Copy link',
    downloadLink: 'Download link',
    shareLink: 'Share link',
    openImageNewTab: 'Open image in new tab',
    downloadImage: 'Download image',
    copyImageLink: 'Copy image link',
    shareImageLink: 'Share image link',
    addTorrent: 'Add torrent',
  },
  openedInNewTab: 'Opened in a new tab.',
  switchTo: 'Switch',
  popup: {
    windowTitle: 'This page wants to open a pop-up',
    redirectTitle: 'This page wants to take you to another site',
    appTitle: 'This link wants to open another app',
    open: 'Open',
    block: 'Block',
    alwaysAllow: (host: string | number) => `Always allow on ${host}`,
    moreBlocked: (n: number | string) => `and ${n} more blocked`,
    noApp: 'No app can open this link.',
  },
  thisPage: {
    popupsRow: 'Pop-ups',
    blockedOnPage: (n: number | string) => `${n} blocked on this page`,
    clearSiteRow: "Clear this site's data",
    clearSiteTitle: "Clear this site's data?",
    clearSiteBody: (host: string) => `You'll be signed out of ${host}.`,
    clearSiteAction: 'Clear',
    clearSiteDone: "Cleared this site's data",
  },
  settings: {
    section: 'Pop-ups and redirects',
    ask: 'Ask me',
    block: 'Always block',
    allow: 'Always allow',
    allowedSites: 'Sites allowed to open pop-ups',
    remove: 'Remove',
    darkPages: 'Dark pages',
    darkPagesSubtitle: 'Darken pages that only have a light look, when Maglev is dark.',
  },
  /** Tab groups (handbook/designs/tab-groups.md). */
  groups: {
    newGroup: 'New tab group',
    editGroup: 'Edit group',
    nameLabel: 'Name',
    namePlaceholder: 'Optional',
    colourLabel: 'Color',
    create: 'Create group',
    done: 'Done',
    count: (n: number) => (n === 1 ? '1 tab' : `${n} tabs`),
    unnamed: 'Unnamed group',
    addToGroup: 'Add tab to group',
    newGroupRow: 'New group',
    removeFromGroup: 'Remove from group',
    closeTab: 'Close tab',
    openInGroup: 'Open in new tab in group',
    newTabInGroup: 'New tab in group',
    rename: 'Rename',
    changeColour: 'Change color',
    ungroup: 'Ungroup',
    deleteGroup: 'Delete group',
    menuLabel: 'Group options',
    moveUp: 'Move up',
    moveDown: 'Move down',
    deleted: (name: string) => (name ? `Deleted ${name}.` : 'Deleted group.'),
    added: (name: string) => (name ? `Added to ${name}.` : 'Added to group.'),
    openedInGroup: (name: string) => (name ? `Opened in ${name}.` : 'Opened in group.'),
    setting: 'Open links in this group',
    settingSubtitle: 'New tabs opened from a tab in a group join that group.',
    settingsSection: 'Tabs',
    colours: {
      blue: 'Blue',
      purple: 'Purple',
      pink: 'Pink',
      red: 'Red',
      orange: 'Orange',
      yellow: 'Yellow',
      green: 'Green',
      cyan: 'Cyan',
      grey: 'Gray',
    },
    cardLabel: (name: string, n: number, colour: string) =>
      name ? `${name}, group, ${n === 1 ? '1 tab' : `${n} tabs`}, ${colour.toLowerCase()}` : `Group, ${n === 1 ? '1 tab' : `${n} tabs`}, ${colour.toLowerCase()}`,
    deleteGroupLabel: (name: string) => (name ? `Delete group ${name}` : 'Delete group'),
    colourDotLabel: (colour: string) => `Color: ${colour.toLowerCase()}. Change color`,
    titleLabel: (title: string) => `${title}. Rename group`,
    newTabInLabel: (name: string) => (name ? `New tab in ${name}` : 'New tab in group'),
    stripGroupLabel: (name: string, n: number) => `${name ? `${name} group` : 'Group'}, ${n === 1 ? '1 tab' : `${n} tabs`}. Show group`,
  },
} as const;

/** Labels on the browser's found-files list. Short field names, not notices. */
export const foundTray = {
  title: 'Files',
  count: (n: string | number) => `${n} found on this page`,
  clear: 'Clear',
  clearLabel: 'Clear the list of found files',
  remove: (name: string | number) => `Remove ${name} from the list`,
  hideSmall: 'Hide small files',
  hidden: (n: string | number) => `${n} hidden`,
  showHidden: (n: string | number) => `Show ${n} hidden small files`,
  hideAgain: 'Hide small files again',
  inTransfers: 'In Transfers',
  view: 'View',
  downloading: (n: string | number) => `${n} downloading`,
  downloadingLabel: (text: string) => `${text}. Open Transfers`,
  select: 'Select',
  /** Button on the already-in-Transfers notice. */
  open: 'Open',
  selectLabel: 'Select several files',
  selectAll: 'Select all',
  selectNone: 'Select none',
  cancelSelect: 'Cancel',
  downloadN: (n: string | number) => `Download (${n})`,
  copyLink: 'Copy link',
  selectedLabel: (n: string | number) => `${n} selected`,
  capNote: (n: string | number) => `Up to ${n} files at once.`,
  batchTitle: (n: string | number) => `Download ${n} files`,
  batchKnown: (size: string) => `${size} in total`,
  unknownSizes: (n: string | number) => (Number(n) === 1 ? '1 file has no known size, so it is not counted.' : `${n} files have no known size, so they are not counted.`),
  scanAgain: 'Scan again',
  scanAgainLabel: 'Forget this list and scan the page again',
  undo: 'Undo',
  removed: (name: string | number) => `Removed ${name}.`,
  cleared: (n: string | number) => `Cleared ${n} files.`,
} as const;

/** Labels for the one-download folder choice in the browser's download sheet. Short field names. */
export const saveTo = {
  title: 'Save to',
  defaultFolder: 'Default folder',
  subfolder: 'Subfolder',
  namePlaceholder: 'Folder name',
  onlyThis: 'Only for this download.',
  nameNeeded: 'Type a folder name to continue.',
} as const;

/** Labels on the browser's stream sheet. Not linted as notices; they are short field names. */
export const streamSheet = {
  title: 'Video stream',
  reading: 'Reading the stream',
  quality: 'Quality',
  audio: 'Audio',
  name: 'Name',
} as const;

// ---------------------------------------------------------------------------------------------
// Onboarding: what each step says. Plain, concrete, no hype.
// ---------------------------------------------------------------------------------------------
export const onboarding = {
  welcome: {
    title: 'Download almost any link',
    body: 'Share it to Maglev, or paste it here. Torrents work too.',
    detail: 'Search many sources at once, find videos in the browser, and follow feeds for new releases.',
  },
  notifications: {
    title: 'Know when it is done',
    body: 'Maglev tells you when a download finishes, and shows progress while it runs in the background.',
  },
  folder: {
    title: 'Download folder',
    body: 'Finished files are saved here. You can change it later in Settings.',
  },
  background: {
    title: 'Keep running',
    body: 'Android may stop downloads to save battery. Allow Maglev to keep running?',
  },
  mobileData: {
    title: 'Download on mobile data?',
    body: 'Large downloads can use a lot of your data plan.',
  },
};
/** The + button's menu (components/add/AddMenuSheet.tsx). */
export const addMenu = {
  title: 'Add',
  magnet: 'Magnet link',
  pasteHint: 'Use the link you copied',
  typeHint: 'Enter any link, including a magnet link',
  fileHint: 'Pick one from your phone',
  searchHint: 'Look in your sources',
  browseHint: 'Find a file or video on a web page',
  multipleTitle: 'Add multiple links',
  multipleHint: 'Paste a list or import a .txt file',
} as const;

/** The "Save to" row on the add screens (components/add/SaveToRow.tsx). */
export const saveToRowCopy = {
  title: 'Save to',
  change: 'Change',
  /** The wide label on the stacked row, where the button has a whole line to itself. */
  changeFolder: 'Change folder',
  /** Clears the folder picked for this add only. */
  useDefault: 'Use default folder',
} as const;

/** Add multiple links: the Add a link field's count, the review screen, and what Add says. */
export const linkBatchCopy = {
  title: 'Review links',
  fieldLabel: 'Links',
  found: (n: number) => `Found ${n} ${n === 1 ? 'link' : 'links'}`,
  foundInFile: (file: string, n: number) => `${file}: found ${n} ${n === 1 ? 'link' : 'links'}`,
  noneFound: 'No links found in this text.',
  review: (n: number) => `Review ${n} ${n === 1 ? 'link' : 'links'}`,
  importTxt: 'Import a .txt file',
  fileTooBig: 'This file is too big to read. Split it and try again.',
  fileUnreadable: "Couldn't read this file.",
  counts: {
    found: (n: number) => `${n} found`,
    ticked: (n: number) => `${n} ticked`,
    inTransfers: (n: number) => `${n} already in Transfers`,
    cantAdd: (n: number) => `${n} can't be added`,
  },
  filters: { all: 'All', ticked: 'Ticked', notTicked: 'Not ticked', selectAll: 'Select all', clear: 'Clear' },
  add: (n: number) => `Add ${n} ${n === 1 ? 'link' : 'links'}`,
  addNone: 'Tick at least one link',
  capNote: (n: number) => `Only the first ${n} are added`,
  lines: {
    torrent: 'Magnet link',
    hash: 'Info hash. Tick it to add it as a torrent.',
    hashName: 'Torrent by info hash',
    serviceOn: 'Your saved service is on. Add this on its own.',
    torrentFile: (host: string) => `Torrent file · ${host}`,
    video: (host: string) => `Video page · ${host}`,
    stream: (host: string) => `Stream · ${host}`,
    file: (host: string) => `File · ${host}`,
    link: (host: string) => `Link · ${host}`,
    playlist: 'A playlist. Add it on its own to pick videos.',
    ownNetwork: 'On your own network. Add it on its own.',
    unsupported: "Not a web link. Maglev can't add it.",
    inTransfers: 'Already in Transfers',
    overCap: 'Over the limit for one add',
    later: 'Link · checked when added',
  },
  notices: {
    added: (ok: number, total: number) => `Added ${ok} of ${total} links.`,
    someFailed: (n: number) => `${n} couldn't be added.`,
  },
  undo: 'Undo',
  /** The options row above Add: folder, video quality (only when a video page is ticked) and when it starts. */
  options: {
    row: (folder: string, videos: string | null, paused: boolean) =>
      ['Options', folder, videos, paused ? 'Add paused' : 'Start now'].filter(Boolean).join(' · '),
    title: 'Options for these links',
    videoPages: 'Video pages',
    videoNote: (q: string) => `Each video gets the tallest picture up to ${q}. Sound follows your Audio settings.`,
    audioNote: 'Each video is saved as sound only, in your Audio settings format.',
    whenAdded: 'When added',
    startNow: 'Start now',
    addPaused: 'Add paused',
    network: 'Follows Settings › Network. With Wi-Fi only on, these wait for Wi-Fi.',
    done: 'Done',
  },
  saveFailed: "Couldn't save the list of links. Try again.",
  /** The Transfers line for a batch. */
  line: {
    adding: (at: number, total: number) => `Adding links: ${at} of ${total}`,
    videos: (n: number) => `${n} video ${n === 1 ? 'page is' : 'pages are'} read one at a time.`,
    waitingWifi: 'Waiting for Wi-Fi',
    waitingOnline: 'No internet connection',
    waitingTurn: 'Waiting for the list before it',
    removing: 'Removing the links you added',
  },
  /** Words for an entry's result on the details screen. `failed` entries use the one-link messages. */
  results: {
    added: 'Added',
    duplicate: 'Already in Transfers',
    no_space: 'Not added: storage full',
    stopped: 'Not added: you stopped',
    listStopped: 'Not added: the site stopped these',
    timeout: 'Took too long',
    removed: 'Removed',
    waiting: 'Waiting',
    reading: 'Reading…',
    adding: 'Adding…',
  },
  /** `failed` counts only real failures: already in Transfers and stopped by you are not failures. */
  summary: (added: number, total: number, failed: number) =>
    failed > 0 ? `Added ${added} of ${total}. ${failed} couldn't be added.` : `Added ${added} of ${total}.`,
  summaryUndone: 'Removed the links you added.',
  detailsTitle: 'Links',
  notAFile: 'Not a file, and no video on the page.',
  /** A link that isn't a video page and couldn't be added, by its kind, on the details screen. */
  failedByKind: {
    file: "Couldn't download this file. Try again.",
    stream: "Couldn't download this file. Try again.",
    torrent: "Couldn't add this torrent. Try again.",
    link: "Couldn't use this link. Try again.",
  },
  /** Why a file or link entry failed, by the check's own code. Anything not listed reads as the one-link message. */
  failures: {
    NETWORK: "Can't reach this site. Check the address.",
    HTTP_404: "This page doesn't exist (404).",
    HTTP_STATUS: 'The server returned an error.',
    AUTH_REQUIRED: 'This link needs a sign in.',
    LINK_REFUSED: 'The site refused this link.',
  },
  siteStopped: (site: string) => `${site} stopped these. The rest carried on.`,
  shareGone: "This shared list isn't here any more.",
} as const;

// ---------------------------------------------------------------------------------------------
// Mobile data note on the add screens (one quiet line; the size is formatted at run time)
// ---------------------------------------------------------------------------------------------
/**
 * The one line the add screens show under the size. Null when there is nothing to say: not on mobile data,
 * or on mobile data with Wi-Fi only off and no known size. With Wi-Fi only on the download waits, so the
 * size doesn't matter.
 */
export function mobileDataLine(onMetered: boolean, wifiOnly: boolean, sizeBytes: number | null, exact = true): string | null {
  if (!onMetered) return null;
  if (wifiOnly) return 'This waits for Wi-Fi.';
  if (sizeBytes == null || !(sizeBytes > 0)) return null;
  return `You're on mobile data. This is ${sizeLabel(sizeBytes, exact)}.`;
}
/** The count form of `mobileDataLine` for a list: sizes aren't known before Add, so it says how many links and when sizes arrive. */
export function mobileDataCountLine(onMetered: boolean, wifiOnly: boolean, n: number): string | null {
  if (!onMetered) return null;
  if (wifiOnly) return 'This waits for Wi-Fi.';
  if (!(n > 0)) return null;
  return `You're on mobile data. ${n} ${n === 1 ? 'link' : 'links'}. Each size is known once it's checked.`;
}
/**
 * Settings > Interface > Font. Each description is linted by scripts/test-copy-voice.js like a
 * banner body: at most 16 words, ends with a period. The sample is a made-up file shown in each style.
 */
export const fontStyleCopy = {
  label: 'Font',
  hint: 'Applies as soon as you pick it.',
  sampleName: 'Big Buck Bunny 1080p',
  sampleSize: '691 MB',
  options: [
    { value: 'clean', title: 'Clean', description: 'Easy to read. Inter for titles, names and numbers.' },
    { value: 'retro', title: 'Retro', description: 'Pixel titles and fixed-width numbers, like an old terminal.' },
    { value: 'mono', title: 'Mono', description: 'Fixed-width titles, names and numbers. Labels and text stay easy to read.' },
  ],
} as const;

/** Settings > Interface > Tabs. */
export const tabsCopy = {
  label: 'Tabs',
  hint: 'Choose which tabs show and their order. Applies as soon as you change it.',
  reorderHint: 'Hold a tab and drag to reorder.',
  reorder: {
    title: 'Reorder tabs',
    position: (n: number, total: number) => `Position ${n} of ${total}`,
    moveUp: (name: string) => `Move ${name} up`,
    moveDown: (name: string) => `Move ${name} down`,
  },
  alwaysShown: 'Always shown',
  assistantNote: 'Turn the Assistant on in Settings to add its tab here.',
  names: {
    index: 'Transfers',
    search: 'Search',
    feeds: 'Feeds',
    assistant: 'Assistant',
    browse: 'Browser',
    settings: 'Settings',
  },
} as const;

/** Settings > Appearance > App icon. The hint is linted like a banner body: at most 16 words, ends with a period. */
export const appIconCopy = {
  label: 'App icon',
  hint: 'Changes when you leave Maglev. Your home screen may take a moment to update.',
  /** "Teal app icon, selected" */
  a11y: (name: string, selected: boolean) => `${name} app icon${selected ? ', selected' : ''}`,
} as const;

/** The screen shown when a screen crashes, and the crash log row in Settings > About. */
export const errorScreenCopy = {
  title: 'Something went wrong',
  body: 'Maglev hit a problem on this screen. Reload to try again.',
  reload: 'Reload',
  copy: 'Copy crash report',
  copied: 'Report copied',
  copyFailed: 'Couldn\'t copy the report',
  about: {
    title: 'Crash report',
    subtitle: 'Saved on this phone only. Nothing is sent.',
    clear: 'Clear crash log',
  },
} as const;

// ---------------------------------------------------------------------------------------------
// play (0.19: Play while downloading)
// ---------------------------------------------------------------------------------------------
export const playCopy = {
  label: 'Play',
  a11y: (name: string) => `Play ${name}`,
  needsResume: 'Resume the download first.',
  storageFull: 'Phone storage is full. Free up space to keep downloading.',
  noFile: "There's nothing to play in this torrent yet.",
  failed: "Couldn't start playing.",
  resumedToPlay: 'Resumed so it can play.',
} as const;

// ---------------------------------------------------------------------------------------------
// storage (0.19: low-storage protection and the Free up space screen)
// ---------------------------------------------------------------------------------------------
export const storageCopy = {
  /** Same words as the notification: StorageGuard.PAUSED_TITLE / PAUSED_TEXT. */
  pausedTitle: 'Paused: phone storage is almost full',
  freeUp: 'Free up space',
  screenTitle: 'Free up space',
  freeLabel: 'Free now',
  reserveLabel: 'Kept free for your phone',
  unknown: '—',
  listTitle: 'Finished downloads, largest first',
  emptyTitle: 'Nothing finished to remove',
  emptyBody: 'Finished torrents and downloads show up here, largest first.',
  removeAction: 'Remove and delete files',
  removeSelected: (n: number) => `Remove and delete ${n} ${n === 1 ? 'item' : 'items'}`,
  confirmTitle: 'Delete files from your phone?',
  confirmBody: (count: number, size: string) =>
    `This removes ${count} ${count === 1 ? 'item' : 'items'} and deletes ${size} from your phone. There is no undo.`,
  removed: (count: number) => `Removed ${count} ${count === 1 ? 'item' : 'items'}.`,
  removeFailed: "Couldn't remove everything. Try again.",
  selectNone: 'Select none',
  selectAll: 'Select all',
} as const;

export const sortByTypeCopy = {
  toggle: {
    title: 'Sort by type',
    subtitle: 'New downloads go into a folder for their type, like Videos or Music.',
  },
  section: {
    title: 'Type folders',
    caption: 'Only new downloads are sorted. Files you already have stay where they are. A folder you pick for one download is used as it is.',
    captionOff: 'Turn on Sort by type to rename these.',
  },
  subtitles: {
    videos: 'Films, episodes, clips and subtitles',
    music: 'Songs, albums, audio-only downloads',
    documents: 'PDFs, books, text and office files',
    archives: 'Zip, RAR, 7z and disc images',
    apps: 'APK files',
    images: 'Photos and pictures',
    other: 'Anything else',
    livestream: 'BIGO LIVE, TikTok LIVE and other Streamlink recordings',
  },
  examples: {
    videos: 'Goes here: mp4, mkv, avi, mov and more.',
    music: 'Goes here: mp3, flac, m4a, opus and more.',
    documents: 'Goes here: pdf, epub, docx, txt and more.',
    archives: 'Goes here: zip, rar, 7z, iso and more.',
    apps: 'Goes here: apk, xapk, apks, aab and more.',
    images: 'Goes here: jpg, png, webp, heic and more.',
    other: 'Goes here: bin, cue and anything else.',
    livestream: 'Streamlink live recordings, grouped by platform and username.',
  },
  unwritableBanner: {
    title: (folderName: string) => `${folderName} folder can't be used`,
    body: (rootName: string) =>
      `New downloads for this type go straight into ${rootName} instead. Rename the folder or check it in Files.`,
    action: 'Rename',
  },
  renameSheet: {
    title: (folderName: string) => `Rename the ${folderName} folder`,
    label: 'Folder name',
    help: 'Files already in the old folder stay there.',
    rename: 'Rename',
    useDefault: (def: string) => `Use "${def}"`,
    cancel: 'Cancel',
    emptyError: 'Enter a folder name.',
    takenError: (otherName: string) => `${otherName} already uses this name.`,
  },
  preview: {
    sortedByType: 'Sorted by type',
    pickedAsIs: 'A folder you pick is used as it is.',
    sortedCopiedWhenDone: 'Sorted by type. Copied here when the download finishes.',
    torrentLargestDecides: (fileName: string) => `Sorted by type. The largest file you ticked decides: ${fileName}.`,
    pickedWhenItStarts: 'Folder: picked when it starts',
    batchSaveTo: (root: string) => `Save to ${root}, each file in its type folder.`,
    unwritableFallback: (folderName: string, rootName: string) =>
      `The ${folderName} folder can't be used, so this goes to ${rootName}.`,
  },
  transferRow: {
    savedToRoot: (rootName: string) => `Done · Saved to the ${rootName} folder`,
  },
  detailBanner: {
    title: (rootName: string) => `Saved to the ${rootName} folder`,
    body: (folderName: string) => `Maglev couldn't write to ${folderName}, so it saved here.`,
  },
} as const;

// ---- backup (Settings > Backup and restore) ----
export const backupCopy = {
  title: 'Backup and restore',
  /** The name of the queue a restore hands its video downloads to. */
  restoredQueueTitle: 'Restored downloads',
  export: { title: 'Export backup', subtitle: 'Save your settings, bookmarks and lists to one file.' },
  restore: { title: 'Restore from backup', subtitle: 'Pick a backup file from this phone.' },
  includeStats: { title: 'Include stats', restore: 'Stats', note: 'Stats include the names of what you downloaded and the sites they came from.' },
  last: (when: string) => `Last backup ${when}`,
  never: 'No backup yet',
  secrets: 'Passwords, API keys and tokens are never saved in a backup.',
  notIncluded: 'Downloaded files, browsing history, chat history and the crash log are not included.',
  exportDone: 'Backup saved',
  /** The file name goes in the body with break points after each dash and dot, so a narrow screen wraps it between words, not inside one. */
  exportDoneName: (name: string) => name.replace(/([-.])/g, '$1\u{200b}'),
  exportFailed: "Couldn't save the backup",
  exportFailedFolder: "That folder isn't there any more. Pick another one.",
  exportFailedOther: 'Try again, or pick another folder.',
  readFailed: "Couldn't read that file",
  previewTitle: 'Restore this backup',
  partsHeader: 'What to restore',
  parts: {
    settings: 'Settings',
    search: 'Search sources',
    feeds: 'Feeds, rules and watched titles',
    schedule: 'Schedule',
    assistant: 'Assistant',
    torrents: 'Torrents',
    downloads: 'Downloads',
  },
  torrentsNote: 'Torrents and downloads are added paused. Files are not in the backup, so Maglev checks the saved folder first.',
  settingsConfirm: {
    title: 'Replace your settings?',
    body: 'The settings in this backup replace the ones on this phone. Bookmarks are added to yours.',
    action: 'Replace and restore',
  },
  restoreAction: 'Restore',
  restoring: 'Restoring',
  doneTitle: 'Restore finished',
  added: (n: number) => `${n} added`,
  skipped: (n: number) => `${n} already here, skipped`,
  failed: (n: number) => `${n} couldn't be added`,
  queued: (n: number) => (n === 1 ? '1 video download is being read and will show in Downloads when it is ready' : `${n} video downloads are being read and will show in Downloads when they are ready`),
  expired: (n: number) => (n === 1 ? "1 download couldn't be restored because its link expired" : `${n} downloads couldn't be restored because their links expired`),
  signInAgain: (name: string) => `Sign in again to ${name}`,
  openDebrid: 'Open Debrid services',
  defaultFolder: (n: number) => `${n} saved to the default folder, because the old folder isn't on this phone`,
  sortFoldersReset: (defaults: string[]) =>
    defaults.length === 1
      ? `Restored. One folder name wasn't valid, so ${defaults[0]} went back to its default.`
      : `Restored. Some folder names weren't valid, so ${defaults.join(', ')} went back to their defaults.`,
  restartNote: 'Some changes show after you restart Maglev.',
  startAll: 'Start all',
  started: (n: number) => `Started ${n}`,
  done: 'Done',
} as const;

// ---- stats (Stats screen) ----
export const statsCopy = {
  title: 'Stats',
  ranges: { week: 'Week', month: 'Month', year: 'Year', all: 'All' },
  allTitle: 'All time',
  sections: { overview: 'Overview', cargo: 'Cargo', saved: 'Saved', speed: 'Speed', blocker: 'Blocker', records: 'Records' },
  sectionBarLabel: 'Stats sections',
  hero: {
    week: 'downloaded this week', weekOpen: 'downloaded this week so far',
    month: (m: string) => `downloaded in ${m}`, monthOpen: (m: string) => `downloaded in ${m} so far`,
    year: (y: string) => `downloaded in ${y}`, yearOpen: (y: string) => `downloaded in ${y} so far`,
    all: 'downloaded with Maglev',
    vs: (size: string, more: boolean, what: string, soFar: boolean) => `${size} ${more ? 'more' : 'less'} than ${what}${soFar ? ' so far' : ''}`,
    same: (what: string) => `Same as ${what}`,
    since: (d: string) => `Since ${d}`,
  },
  tiles: {
    finished: 'Finished', failed: (n: string) => `${n} failed`, noneFailed: 'none failed',
    time: 'Time spent', timeSub: 'while downloading',
    topSource: 'Top place', ofBytes: (p: number) => `${p}% of finished bytes`, notEnough: 'Not enough yet',
    blocked: 'Blocked', blockedSub: 'ads and trackers', countingFromToday: 'Counting from today',
  },
  vias: { torrent: 'Torrents', video: 'Video sites', link: 'File links', browser: 'Browser', debrid: 'Debrid', share: 'Shared to Maglev', unknown: 'Unknown (before the update)' },
  viaShort: { torrent: 'torrent', video: 'video site', link: 'file link', browser: 'browser', debrid: 'debrid', share: 'shared' },
  cargo: {
    title: 'Where it came from', size: 'Size', count: 'Count', measureLabel: 'Measure by',
    biggest: 'Biggest share', selected: 'Selected', ofDownloads: 'of all downloads',
    items: (n: string) => `${n} items`,
    olderLeftOut: "Some older downloads aren't counted here",
    ofFinishedBytes: 'of finished bytes',
  },
  sites: {
    title: 'Top stations', rankLabel: 'Rank sites by', lead: 'Where your cargo was loaded. Torrents have no site and are left out.',
    debridTag: 'debrid service', mainTag: 'main station',
  },
  saved: {
    title: 'What you saved',
    video: 'Video', videoSub: 'of watching saved', videoOnly: 'Video sites only',
    songs: 'Songs', albums: (n: string, count: number) => `in ${n} ${count === 1 ? 'album or playlist' : 'albums or playlists'}`,
    photos: 'Photos', photosSub: 'pictures and posts',
    files: 'Other files', filesSub: 'apps, archives, documents',
    records: 'Records', noNames: 'No names shown',
    biggest: 'Biggest', longestVideo: 'Longest video', longestWait: 'Longest wait',
  },
  quality: {
    title: 'Quality and format',
    mostly: (q: string) => `Mostly ${q}.`, picked4k: (n: string) => ` You picked 4K ${n} times.`,
    video: 'Video', audio: 'Audio only', photo: 'Photos',
    videos: (n: number) => (n === 1 ? 'video' : 'videos'), tracks: (n: number) => (n === 1 ? 'track' : 'tracks'), photosUnit: (n: number) => (n === 1 ? 'photo' : 'photos'),
    lowest: '480p or less', original: 'Original',
    favouriteNote: 'Lime squares are your favorite in each group.',
  },
  speed: {
    title: 'Speed corner', scope: 'for the nerds',
    fastest: 'Fastest download', bySource: 'Average speed by where it came from',
    debridFaster: (x: string) => `Debrid ran ${x}× faster than your torrents.`,
    boostFaster: (x: string) => `Boosted downloads ran ${x}× faster than your others from the same site.`,
    boost: 'Boost mode', boosted: 'downloads boosted', boostOf: 'Of the bytes in boosted downloads.',
    wifi: 'Wi-Fi', mobile: 'Mobile',
    busiest: 'Busiest day and hour', usually: (h: string) => `Downloads usually finish around ${h}`,
    heatHint: 'Tap or drag across the squares to read them.', heatLabel: 'Downloads finished by weekday and hour',
    heatRead: (d: string, from: string, to: string, n: string, busiest: boolean) => `${d} ${from}–${to} · ${n} finished${busiest ? ' · busiest' : ''}`,
    histTitle: 'How fast your downloads ran, in MB/s',
    histMost: (a: string, b: string) => `Most ran at ${a} to ${b} MB/s. Tap a bar to read it.`,
    histTop: (a: string) => `Most ran at ${a} MB/s or more. Tap a bar to read it.`,
    histRead: (k: string, n: string) => `${k} MB/s · ${n} downloads`,
  },
  blocker: {
    title: 'Ad blocker', lead: 'Blocked in the browser', sub: 'ads, trackers and cookie notices',
    ads: 'Ads', trackers: 'Trackers', cookies: 'Cookie notices', adsAndTrackers: 'Ads and trackers',
    dataSaved: 'Data not loaded', timeSaved: 'Time not waited', estimate: 'Estimate', about: 'about',
    howTitle: 'How the estimates work',
    how: 'Each blocked request counts as about 24 KB and 0.3 seconds, the average for ad and tracker requests. Hidden cookie notices are not counted. Real numbers vary a lot per site, so these are rounded and always say "about".',
    since: (d: string) => `Counting since ${d}`,
  },
  streak: {
    title: 'Streaks and milestones', scope: 'all time',
    inARow: 'Days in a row', longest: (n: string, span: string) => `Longest: ${n}, ${span}`,
    stripLabel: 'Last 28 days, a filled square is a day something finished',
    today: 'Today',
    quiet: 'A new ticket is stamped quietly here. No bursts, no pop-ups.',
    notYet: 'Not yet', fresh: 'New', ticketsLabel: 'Milestone tickets',
    milestones: {
      gb100: 'First 100 GB', dl1000: '1,000 downloads', first4k: 'First 4K video', streak: 'Longest streak',
      firstDebrid: 'First debrid download', night50: '50 downloads after midnight',
      tb1: (gb: string) => `${gb} of 1,024 GB`, dl5000: (n: string) => `${n} of 5,000`,
    },
  },
  year: {
    title: 'Year in review',
    teaser: (y: string) => `Your ${y} card arrives on 1 December`, teaserSub: 'It stays here until 31 January.',
    here: (y: string) => `Your ${y} card is here until 31 January. Pick what it shows, then share it.`,
    shareTicket: 'Share card', shareLabel: 'Share year card', nothing: 'Nothing to put on a card yet',
    sheetTitle: (y: string) => `Your ${y} card`,
    sheetLead: 'Made on this phone. Nothing leaves it until you share the image.',
    show: 'Show on the card',
    options: { media: 'Video and music', shared: 'Shared back', run: 'Longest run', speed: 'Top speed', biggest: 'Biggest file', site: 'Top site', ads: 'Ads and trackers blocked', hour: 'Usual departure time' },
    /** The short labels under each figure on the card. */
    labels: { media: 'video & music', shared: 'shared back', run: 'longest run', speed: 'top speed', biggest: 'biggest file', site: 'top site', ads: 'blocked' },
    /** "blocked" counts ads and trackers; the longer words do not fit under a figure in a row of three. */
    loadFailed: "Your card couldn't be loaded.", retry: 'Retry',
    downloadsUnit: (count: number) => (count === 1 ? 'download' : 'downloads'),
    privacyNote: 'Amounts and one site name at most. Never titles, file names, page addresses or search words.',
    shareImage: 'Share image', close: 'Close',
    /** Drawn in capitals on the card (textTransform), so the copy itself stays in sentence case. */
    kicker: (y: string) => `My ${y} on Maglev`,
    /** "1,284 downloads, mostly after dark." The night words only when most finishes were from 21:00 to 04:59. Without the count (it is the big number) only the night words. */
    story: (n: string, count: number, night: boolean, withCount = true) =>
      withCount ? `${n} ${count === 1 ? 'download' : 'downloads'}${night ? ', mostly after dark.' : '.'}` : night ? 'Mostly after dark.' : '',
    /** The hour goes where the bar is, so it can be bold. */
    departs: 'Usually departs at |.',
    tagline: 'downloads almost any link',
  },
  board: {
    title: 'Nerd details', button: 'Departure board', sub: 'Raw numbers for this range',
    head: { platform: 'Platform', number: 'Number' },
    p1: 'Platform 1 · Torrents', p2: 'Platform 2 · Network', p3: 'Platform 3 · Reliability', p4: 'Platform 4 · Time',
    downloaded: 'Downloaded', uploaded: 'Uploaded', ratio: 'Share ratio',
    wifi: 'Over Wi-Fi', mobile: 'Over mobile data', boost: 'Boost mode mobile bytes', debrid: 'Through debrid',
    firstTry: 'Finished first try', retried: 'Retried', failed: 'Failed', cancelled: 'Canceled',
    downloading: 'Downloading', avgWait: 'Average wait to finish', kept: 'Records kept',
  },
  tabsLabel: 'Range', prev: (k: string) => `Previous ${k}`, next: (k: string) => `Next ${k}`,
  footer: 'Stats stay on this phone.',
  menu: { title: 'Stats options', label: 'More options', shareCard: 'Share year card', keepsLabel: 'What Stats keeps' },
  privacy: {
    title: 'What Stats keeps',
    rows: { title: 'One row per finished download', keep: '1 year', what: 'Size, time, Wi-Fi and mobile bytes, retries, kind, file name, where it came from, site name (host only), format, length.' },
    days: { title: 'Daily totals', keep: 'Until you forget them', what: 'Bytes, finished, failed, time spent, ads and trackers blocked (overall only).' },
    months: { title: 'Monthly totals', keep: 'Until you forget them', what: 'Rows older than 1 year are folded in here.' },
    names: 'File names stay on this phone. They never go on the shared ticket.',
    never: 'Never kept: page addresses, page titles, search words.',
    backup: 'Stats, new data included, go in a backup when you tick them.',
    forget: 'Forget history', close: 'Close',
    keep: 'Keep stats', keepOn: 'New downloads are counted on this phone.', keepOff: "Off: nothing new is counted. What's kept stays until you forget it.",
  },
  forget: {
    title: 'Forget Stats history?',
    body: "This removes every recorded download, day and month. Your downloaded files stay. This can't be undone.",
    confirm: 'Forget history', cancel: 'Cancel',
  },
  off: { title: 'Stats are off', body: "Maglev isn't keeping stats right now.", turnOn: 'Turn on stats', card: 'Turn on stats to see your downloads here. Nothing is recorded while they are off.' },
  failedRead: { title: "Stats couldn't be read", body: 'Try again later.' },
} as const;

// region photos
/**
 * Photo, the third choice beside Video and Audio for a post with photos (Instagram): on Download options, and on the
 * Quick card (share/QuickShareText.kt holds the card's words; scripts/test-video-sites.js keeps them equal).
 */
export const photoCopy = {
  label: 'Photo',
  listLabel: 'Photos',
  row: (position: number) => `Photo ${position}`,
  size: (width: number | null, height: number | null) => (width && height ? `${width} × ${height}` : 'Full size'),
  one: (width: number | null, height: number | null) => (width && height ? `Photo · ${width} × ${height}` : 'Photo'),
  youllGetOne: (width: number | null, height: number | null) => (width && height ? `You'll get the photo · ${width} × ${height}` : "You'll get the photo"),
  youllGetSome: (n: number) => (n === 1 ? "You'll get 1 photo" : `You'll get ${n} photos`),
  cardAll: (n: number) => `You'll get all ${n} photos`,
  oneByOne: 'Full size, saved one after another.',
  picked: (k: number, n: number) => `${k} of ${n} picked`,
  pickAll: 'Pick all',
  clearAll: 'Clear all',
  pickOne: 'Pick at least one photo.',
  /** The file names of a carousel: the name you type, then each photo's place in the post. */
  namesHint: (ext: string) => `Each photo gets its number: 2.${ext}, 3.${ext}…`,
  /** All: a post with photos and videos, every item saved, photos as photos and videos as video. Where such a post opens. */
  allLabel: 'All',
  itemsLabel: 'Photos and videos',
  videoRow: (position: number) => `Video ${position}`,
  youllGetItems: (photos: number, videos: number) =>
    photos === 0
      ? `You'll get ${videos === 1 ? '1 video' : `${videos} videos`}`
      : videos === 0
        ? `You'll get ${photos === 1 ? '1 photo' : `${photos} photos`}`
        : `You'll get ${photos === 1 ? '1 photo' : `${photos} photos`} and ${videos === 1 ? '1 video' : `${videos} videos`}`,
  allOneByOne: (quality: string) =>
    quality === 'best' ? 'Photos full size, videos at their best, saved one after another.' : `Photos full size, videos up to ${quality}, saved one after another.`,
  itemNamesHint: 'Each photo and video gets its place in the post as its number.',
  pickOneItem: 'Pick at least one photo or video.',
} as const;
// endregion photos
// region snapchat
/**
 * Snapchat's read errors. Its reader breaks whenever Snapchat changes its pages and catches up when the video reader
 * updates itself, so the message says to come back later rather than to try again or open the browser. Kotlin's
 * `VideoSites` and `QuickShareText` hold the same words; scripts/test-video-sites.js keeps them equal.
 */
export const snapchatCopy = {
  downTitle: 'Try Snapchat again later',
  down: "Snapchat isn't working right now. Maglev updates its video reader on its own, so try again later.",
  storyTitle: "Maglev can't save this from Snapchat",
  story: "Snapchat stories and profiles can't be saved.",
} as const;
// endregion snapchat

// region quick share
/** The card that floats over the app you shared from. Mirrored in share/QuickShareText.kt; scripts/test-quick-share.js keeps them equal. */
export const quickShareCopy = {
  setting: {
    title: 'Add without asking',
    subtitle: 'Shared magnets, torrent files and file links start at once with all their files. A torrent file opened from a file manager still asks which files, and web pages still show the card.',
  },
  gettingDetails: 'Getting details…',
  magnetName: 'Magnet link',
  torrentName: 'Torrent file',
  adding: 'Adding…',
  sizeUnknown: 'Size unknown',
  savesTo: 'Saves to',
  download: 'Download',
  downloadAnyway: 'Download anyway',
  openInMaglev: 'Open in Maglev',
  freeUpSpace: 'Free up space',
  findVideos: 'Find videos on this page',
  close: 'Close',
  webPage: 'This is a web page, not a file',
  /** A link whose name doesn't say what it is, while the card asks its server (at most 5 s). */
  checking: 'Checking the link…',
  /** The server answered 429 or 503 when the card asked what the link is. */
  serverBusy: 'The server is busy',
  /** The card got no usable answer (no network, an error, or 5 s passed). It is not a claim that the link is a page. */
  couldNotCheck: "Couldn't check this link",
  tryAgain: 'Try again',
  /** A cloud share link with no file behind it (a folder, a private or deleted file): opens Add a link. */
  pasteAnother: 'Paste another link',
  noLink: 'No link in what you shared',
  copyDetails: 'Copy details',
  detailsCopied: 'Copied. Paste it into your bug report.',
  alreadyIn: 'Already in Maglev',
  added: 'Added to Maglev',
  addedServiceLater: 'Added to Maglev. It starts when you open the app.',
  couldNotAdd: "Couldn't add that. Try again.",
  /** A magnet sent to the default debrid service without the card. The service gets it a few seconds later, so this
   * says it is on its way, not that it arrived. Mirrored in share/QuickShareText.kt sendingTo. */
  sendingTo: (service: string) => `Sending to ${service}`,
  engineFailed: "Maglev couldn't start. Open the app and try again.",
  /** The low-space line. Same wording as freeUpLine in utils/admissionCopy.ts; mirrored in QuickShareText.kt notEnoughSpace. */
  notEnoughSpace: (shortfall: string, othersPending: boolean) =>
    `Not enough space. Free up ${shortfall} to download this.${othersPending ? ' Your other downloads are using the rest.' : ''}`,
  /** Mirrored in share/QuickShareText.kt someKept. */
  someKept: (kept: number, total: number) => `Added ${kept} of ${total} files. The rest couldn't be read.`,
  /**
   * The bar a share shows with Download right away on (share/QuickShareBar.kt): "Adding to Maglev" with Undo and Open,
   * its muted line is the site and what will be saved (`video.upTo`, the audio format), never a claim about the video.
   */
  bar: {
    startsLater: 'It starts when you open the app.',
    already: 'Already adding this video',
    cancelled: 'Canceled',
    undo: 'Undo',
    open: 'Open',
  },
  /** The Quick card for a video link (share/QuickVideoFlow.kt) and its background job's notices (VideoJobs.kt). */
  video: {
    experimental: 'Experimental',
    readingVideo: 'Reading the video…',
    lookingForVideo: 'Looking for a video on this page…',
    readingPlaylist: 'Reading the playlist…',
    stillReading: 'Still reading. Some sites take a while.',
    downloadAfterRead: "Download saves it as soon as it's read.",
    gettingReady: 'Getting video support ready…',
    moreOptions: 'More options',
    pickQuality: 'Pick a quality',
    readThisVideo: 'Read this video',
    pageLinkTitle: 'A link to a video page',
    partOfPlaylist: 'Part of a playlist',
    getPlaylist: 'Get the playlist',
    chooseVideos: 'Choose videos',
    openInBrowser: "Open in Maglev's browser",
    updateNow: 'Update now',
    addingToMaglev: 'Adding to Maglev',
    slowTitle: 'This site is taking too long',
    slowBody: "Maglev keeps trying for a little longer. You can also open it in Maglev's browser.",
    playlistTitle: 'This link is a playlist',
    playlistBody: 'Choose which videos to download.',
    tooLongBody: "Try again, or open it in Maglev's browser.",
    noSpaceTitle: 'Not enough space for this video',
    alreadyBody: "It's in Transfers.",
    /** A background job whose add the engine refused because the download folder can't be written. */
    storageTitle: "Maglev can't save to your download folder",
    storageBody: 'Pick the folder again in Storage settings.',
    openStorage: 'Storage settings',
    show: 'Show',
    /** Under the quality chips when Download right away is on and Video quality is Ask each time; Change opens the setting. */
    askHint: 'You chose Ask each time for video quality. To download without this card, pick a quality in Settings › Video sites.',
    change: 'Change',
    /** Under the title when Download right away is on but notifications are off, so the card opened. */
    needsNotifications: 'Download right away needs notifications. Turn them on in Settings.',
    upTo: (quality: string) => `Up to ${quality === '720p' ? '720p' : '1080p'}`,
    postVideos: (n: number) => `This post has ${n} videos. Maglev saves the first.`,
    tooLong: (host: string) => `${host} took too long to answer`,
    freeUp: (size: string) => `Free up ${size} to download it.`,
    /** Error titles, banner style. The bodies are VIDEO_SITE_MESSAGES' wording. */
    errorTitles: {
      SITE_NOT_SUPPORTED: 'No video Maglev can read here',
      SITE_STREAM_ONLY: "Save this one from Maglev's browser",
      SITE_NO_FORMAT: "Maglev can't save this video",
      SITE_PROTECTED: 'This video is locked',
      SITE_UNAVAILABLE: "This video isn't available",
      SITE_NEEDS_LOGIN: 'Needs your account',
      SITE_SIGN_IN_REFUSED: "Your account can't watch this",
      SITE_BLOCKED_WITH_SIGN_IN: 'YouTube blocked it',
      SITE_RATE_LIMITED: 'Too many videos for now',
      SIGN_IN_PRIVATE: 'Private browsing is on',
      SIGN_IN_BROWSER_UNSUPPORTED: "Can't use Maglev's browser",
      SIGN_IN_MISSING: 'Needs your account',
      /** `SIGN_IN_MISSING` from your cookies file. */
      SIGN_IN_MISSING_FILE: 'Not in your cookies file',
      SIGN_IN_FILE_UNREADABLE: 'Import your cookies file again',
      SIGN_IN_UNAVAILABLE: "Couldn't use your account",
      SITE_NO_VIDEO: 'No video in this post',
      SITE_SNAPCHAT_DOWN: snapchatCopy.downTitle,
      SITE_SNAPCHAT_STORY: snapchatCopy.storyTitle,
      STREAM_LIVE: 'This is a live stream',
      SITE_UPCOMING: "This video hasn't started yet",
      NETWORK: "You're offline",
      VIDEO_SITES_OUTDATED: 'Video support needs an update',
      SITE_JS_ENGINE_FAILED: "Can't read YouTube on this phone",
      PLAYLIST_EMPTY: 'Nothing to download in this playlist',
      LAN_ADDRESS: 'This address is on your own network',
      SITE_FAILED: "Couldn't read this video",
    },
  },
} as const;
// endregion quick share

// region watch
/** Watch for a title. Screens: Settings > Watches, the Watch button on Search. */
export const watchCopy = {
  title: 'Watches',
  rowTitle: 'Watches',
  rowValue: (n: number) => (n === 0 ? 'None' : n === 1 ? '1 title' : `${n} titles`),
  intro: 'Maglev checks for new copies of a title in the background and tells you when one shows up.',
  empty: 'You are not watching anything yet. Search for a title and tap Watch.',
  watchButton: 'Watch',
  watchHint: 'Watch this search',
  watching: (q: string) => `Watching "${q}"`,
  watchingBody: 'You will get a notification when a new copy shows up. Change it in Settings, Watches.',
  capNotice: 'You can watch up to 20 titles. Delete one first.',
  alreadyNotice: 'You are already watching that.',
  mobileData: 'Use mobile data',
  mobileDataHint: 'Off means Wi-Fi only.',
  pause: 'Pause',
  resume: 'Resume',
  paused: 'Paused',
  delete: 'Delete',
  deleteTitle: 'Delete this watch?',
  deleteBody: 'You will stop getting notifications for it.',
  lastNew: (name: string) => `Last new: ${name}`,
  noneNew: 'Nothing new yet',
  every: 'Check every',
  backgroundNote: 'Android decides the exact time, so a check can come later than you chose. It does not run after you force-stop Maglev, until you open it again.',
  riskyRow: 'Download from risky sources',
  riskyHint: 'Off: a new copy only on a source known for fakes or malware opens Search, where you see the warning.',
  riskyHintNoWarnings: 'Turn on "Warn about risky sources" in Settings, Search sources first.',
  /** The Add screen banner for a copy a watch found only on risky sources. Same words as the Search row. */
  riskyBanner: (names: string) => `Risky source: ${names}`,
} as const;
// endregion watch

// region updates
/** In-app updates and Report a bug. Screens: Settings > About. */
export const updateCopy = {
  versionBadge: 'Update available',
  check: {
    title: 'Check for updates',
    checking: 'Checking…',
    upToDate: "You're up to date",
    failed: "Couldn't check. Try again.",
    /** GitHub's rate limit, and github.com's own address couldn't answer either. `time` is local, like 14:20. */
    busy: (time: string | null) => (time ? `GitHub is busy right now. Try again after ${time}.` : 'GitHub is busy right now. Try again later.'),
    unverified: "Couldn't verify the update information",
    noKey: "This build can't check for updates",
  },
  /** The newest release needs a newer Android than this phone has. */
  newerAndroid: (version: string, needs: string, stays: string, here: string) =>
    `Maglev ${version} needs Android ${needs}. This phone stays on ${stays}, the last version for Android ${here}.`,
  /** Settings > Updates: the manual check that reads GitHub's tags and digests, not the signed update information. */
  unsigned: {
    title: 'Check for updates another way',
    subtitle: 'Use this only if the usual check fails. Maglev will ask first.',
    dialogTitle: 'Check without the signature?',
    dialogBody:
      "Maglev normally offers only releases whose update information is signed. This check reads GitHub's release list instead. Maglev and Android still check that the file is ours and newer before it installs. It won't install on its own, and nothing it finds is remembered.",
    confirm: 'Check GitHub',
    cancel: 'Cancel',
  },
  available: (version: string) => `Maglev ${version} is available`,
  managedBy: (by: 'fdroid' | 'obtainium' | 'play' | 'accrescent' | 'store') =>
    by === 'accrescent'
      ? 'Updates come from Accrescent.'
      : by === 'store'
        ? 'Updates come from the app store you installed Maglev from.'
        : `Updates come from ${by === 'fdroid' ? 'F-Droid' : by === 'obtainium' ? 'Obtainium' : 'Google Play'}.`,
  updatesRow: { title: 'Updates', autoCheck: 'Check automatically', autoCheckHint: 'Once a day, Maglev asks GitHub for the latest version.' },
  modes: [
    { value: 'ask', title: 'Tell me', description: 'Get a notification when a new version is out.' },
    { value: 'download', title: 'Download on Wi-Fi, then ask', description: 'The file downloads on Wi-Fi. You choose when to install.' },
    { value: 'auto', title: 'Install automatically', description: 'Downloads on Wi-Fi, then installs when nothing is transferring.' },
  ],
  card: {
    title: (version: string) => `Maglev ${version}`,
    whatsNew: "What's new",
    noNotes: 'No release notes.',
    download: 'Download',
    downloadSize: (size: string) => `Download · ${size}`,
    unsigned: "Found without the update signature. Maglev still checks the file before it installs, and you'll confirm the install.",
    later: 'Later',
    openNetwork: 'Open network settings',
    skip: 'Skip this version',
    checkAgain: 'Check again',
    stillNewest: 'This is still the newest version.',
    checkAgainFailed: "Couldn't check. Try again later.",
    install: 'Install',
    retry: 'Try again',
    allowInstalls: 'Allow installs',
    downloading: 'Downloading',
    waitingForWifi: 'Waiting for Wi-Fi',
    /** A tapped Download while Wi-Fi only is on and the phone is on mobile data. */
    waitingForWifiRule: 'Waiting for Wi-Fi. Wi-Fi only is on in Settings → Network.',
    installing: 'Installing',
    confirm: 'Confirm on the screen Android shows.',
    ready: (version: string) => `Maglev ${version} is ready`,
  },
  /** Two-sentence status lines on the card; they name the setting and the way out, so they run past the notice length. */
  blockedBy: {
    wifi: 'Wi-Fi only is on, so this waits for Wi-Fi. Connect to Wi-Fi, or change it in Settings → Network.',
    vpn: 'VPN only is on, so this waits for a VPN. Turn on your VPN, or change it in Settings → Network.',
  },
  /** Why a file failed its checks, one short line under the notice. The keys are the engine's reason strings. */
  refusals: {
    'missing file': 'The download was damaged.',
    'size mismatch': 'The download was damaged.',
    'sha256 mismatch': 'The download was damaged.',
    'unreadable package': 'The download was damaged.',
    'installed app unreadable': "Maglev couldn't read the installed app.",
    'installed signer unreadable': "Maglev couldn't read the installed app.",
    'not a release copy': "This copy of Maglev can't update itself. Install the release from GitHub.",
    'wrong package': "It isn't a Maglev update.",
    'different signer': "It wasn't signed by Maglev.",
    'signer unreadable': "It wasn't signed by Maglev.",
    "versionCode not the manifest's": "It doesn't match the release that was announced.",
    "versionCode not the tag's": "It doesn't match the release that was announced.",
    pulled: 'This release was withdrawn.',
    'not newer': "It isn't newer than this version.",
    'needs a newer Android': 'It needs a newer version of Android.',
    "no code for this phone's ABI": "It isn't built for this phone.",
    'too large': "It's too large.",
    'unexpected address': 'It came from an unexpected address.',
  } as Record<string, string>,
  notices: {
    invalid: "This update didn't pass Maglev's checks, so it wasn't installed.",
    needsPermission: 'To install updates, allow Maglev to install apps.',
    restartWarning: 'Maglev closes to install. Tap the notice to open it again.',    downloadFailed: "Couldn't download the update. Try again.",
    blocked: "Can't download right now. Check your connection, then try again.",
    storageFull: "There isn't enough space for the update.",
    installFailed: "Android didn't install the update. Try again.",
    cantInstallHere: "This update can't install on this phone.",
    notOffered: 'This update is no longer offered. Checking again.',
    androidBlocked: 'Android blocked the update. Tap to try again.',
    checkFirst: "Couldn't check the update again. Try again later.",
    checkFirstAt: (time: string) => `Couldn't check the update again. Try again after ${time}.`,
    /** The install never reported back, so the file is still here and Install tries again. */
    installDidntFinish: "The install didn't finish. Tap Install to try again.",
  },
  hints: {
    firstUpdate: 'Android asks you to confirm the first update. After that, updates can install on their own.',
  },
  /** A copy signed with another key than the releases: Android refuses every update over it. */
  foreign: {
    body: "This copy of Maglev was built by someone else, so it can't update itself. Install the version from GitHub once, and updates work from then on.",
    button: 'Open GitHub',
    devBuild: "This is a debug build, so it doesn't update itself.",
  },
  report: {
    title: 'Report a bug',
    subtitle: 'Opens GitHub',
  },
} as const;
// endregion updates

// region self-updating lists
export const listsCopy = {
  autoUpdate: 'Update lists automatically',
  checkNow: 'Check now',
  checking: 'Checking',
  adList: {
    title: 'Filter lists',
    updated: (when: string) => `Updated ${when}`,
  },
  sources: {
    title: 'Search sources and trackers',
    updated: (when: string) => `Updated ${when}`,
    /** After a check that found the list current or applied a new one. */
    checked: (when: string) => `Checked ${when}`,
    builtIn: 'Built in',
  },
  /** Short results shown in the row value. */
  values: {
    upToDate: 'Up to date',
    updated: 'Updated',
    updatedSources: (n: number | string) => `Updated. ${n} sources changed`,
    failed: "Couldn't check. Try again.",
  },
  /** Sentences shown under a row. */
  hints: {
    autoUpdateSubtitle: 'Filter lists, search sources and trackers, once a day.',
    rejected: "The list didn't pass Maglev's checks, so it wasn't used.",
    blocked: 'Your network settings block this download right now.',
    noBrowser: "The browser can't open on this phone, so the ad lists aren't used.",
  },
  providers: {
    turnedOff: 'Turned off by Maglev',
    turnedOffWithNote: (note: string) => `Turned off by Maglev. ${note}`,
  },
  browser: {
    upToDate: 'The block list is already up to date.',
  },
} as const;
// endregion self-updating lists

// region browser find and text size
export const findCopy = {
  menuRow: 'Find in page',
  placeholder: 'Find in page',
  noMatches: 'No matches',
  count: (n: number | string, total: number | string) => `${n}/${total}`,
  matchLabel: (n: number | string, total: number | string) => `Match ${n} of ${total}`,
  previous: 'Previous match',
  next: 'Next match',
  close: 'Close find',
} as const;

export const textSizeCopy = {
  menuRow: 'Text size',
  title: 'Text size',
  settingsLabel: 'Text size',
  value: (percent: number | string) => `${percent}%`,
  smaller: 'Smaller text',
  larger: 'Larger text',
  reset: 'Reset',
} as const;
// endregion browser find and text size

// region long names: a transfer's whole name on its detail screen and above the selection bar
export const longNameCopy = {
  more: 'Show more',
  less: 'Show less',
} as const;
// endregion long names

// region star prompt
export const starCopy = {
  title: 'Enjoying Maglev?',
  body: 'A star on GitHub helps other people find it.',
  star: 'Star on GitHub',
  notNow: 'Not now',
  never: "Don't ask again",
} as const;
// endregion star prompt

// region subtitle settings. Strings shared with the sheet live in utils/subtitles/copy.ts.
export const subtitleSettingsCopy = {
  languages: {
    title: 'Languages',
    caption: 'Maglev looks for the first language on the list, then the next. Leave it empty to follow your phone.',
    yours: 'Your languages',
    all: 'All languages',
    search: 'Search languages',
    followsPhone: 'Follows your phone until you pick a language.',
    noMatch: (query: string) => `No language matches "${query}".`,
    moveUp: (name: string) => `Move ${name} up`,
    moveDown: (name: string) => `Move ${name} down`,
    remove: (name: string) => `Remove ${name}`,
  },
  hearing: {
    title: 'Hearing impaired',
    caption: 'Subtitles that also describe sounds. Show both lists them next to the others.',
  },
  sources: {
    title: 'Subtitle sources',
    pageTitle: 'Subtitle sources',
    caption: 'Maglev asks the sources you turn on when you tap Find subtitles.',
    empty: 'No sources yet',
    emptyBody: 'Sources arrive with app and list updates.',
    on: (n: number) => `On · ${n}`,
    off: 'Off',
    nothingOn: 'Nothing is on. Turn on a source below.',
    footer: "Maglev doesn't host any subtitles. Sources are third-party websites.",
    listLine: (when: string) => `Source list: ${when}`,
    toggle: (name: string) => `Use ${name} for subtitles`,
    matchesBy: 'Finds subtitles',
    spokenLanguages: 'Languages',
    website: 'Website',
  },
  account: {
    title: 'OpenSubtitles account',
    subtitle: 'Sign in to raise your daily limit',
  },
  opensubtitles: {
    addTitle: 'Add OpenSubtitles',
    addSubtitle: 'Needs a free API key',
    title: 'OpenSubtitles',
    pageTitle: 'OpenSubtitles',
    enableTitle: 'Use OpenSubtitles',
    enableSubtitle: 'Searches by file fingerprint and title',
    enableNeedKey: 'Add an API key below first',
    keySection: 'API key',
    keyHelp: 'Create a free key under API Consumers on opensubtitles.com. Kept in secure storage.',
    testAndSave: 'Test & save key',
    recheck: 'Re-check',
    removeKey: 'Remove key',
    testing: 'Testing',
    accountSection: 'Account',
    modeKeyOnly: 'Key only · 5/day',
    modeAccount: 'Free account · 20/day',
    anonNote: 'Without signing in, OpenSubtitles allows 5 downloads every 24 hours per IP.',
    passwordNote: 'Exchanged once for a 24-hour token. Your password is never saved.',
    signIn: 'Sign in',
    signingIn: 'Signing in',
    signOut: 'Sign out',
    quotaSection: "Today's allowance",
    useForAutoTitle: 'Use for automatic subtitles',
    useForAutoSubtitle: 'Downloads exact matches up to your daily limit.',
    privacyCaption:
      'Searching sends file names and a 64 KB fingerprint of finished videos to OpenSubtitles. Typed names never send a fingerprint.',
    banners: {
      rejectedTitle: "OpenSubtitles didn't accept this key",
      rejectedBody: 'Paste it again or make a new consumer key on opensubtitles.com.',
      badCredentialsTitle: "Couldn't sign in",
      badCredentialsBody: 'Check your OpenSubtitles username and password and try again.',
      exhaustedTitle: "You've used today's OpenSubtitles downloads",
      exhaustedBody: (time: string) => `More at ${time}. Search still works without downloading.`,
      offlineTitle: "Couldn't reach OpenSubtitles",
      offlineBody: 'Check your connection, then test again.',
      tokenExpiredTitle: 'OpenSubtitles sign-in expired',
      tokenExpiredBody: 'Sign in again to use your 20 daily downloads.',
      saveFailedTitle: "Couldn't save the key on this phone",
      saveFailedBody: 'Try again.',
    },
    sheet: {
      rejectedTitle: "OpenSubtitles didn't accept this key",
      quotaUsedUp: (time: string) => `Out of OpenSubtitles downloads until ${time}`,
      openSettings: 'Open settings',
      quotaLeft: (remaining: number, limit: number) => `OpenSubtitles · ${remaining} of ${limit} left today`,
    },
  },
} as const;
// endregion subtitle settings

// region new-feature highlight
export const highlightCopy = {
  notNow: 'Not now',
  allNotes: 'All release notes',
  footer: 'You can turn these off in Settings → Updates',
  settingTitle: 'Show new features after updates',
  settingSubtitle: 'A short card after an update, when it has a headline feature.',
} as const;
// endregion new-feature highlight

// region network advanced
/** app/settings/network.tsx, app/settings/network-advanced.tsx, components/settings/NetworkRestartBanner.tsx, utils/networkStatus.ts */
export const networkAdvancedCopy = {
  rowTitle: 'Advanced',
  rowSubtitle: 'Port, encryption, peer finding, proxy and block list.',
  pageTitle: 'Advanced network',
  restartTitle: 'Restart the downloader to apply these changes',
  restartAction: 'Restart',
  restarting: 'Restarting\u2026',
  restarted: 'The downloader restarted.',
  restartFailed: "Couldn't restart the downloader. Try again.",
  noFile: 'No file chosen',
  unreadable: "Couldn't read the block list",
  rules: (count: number) => (count === 1 ? '1 rule' : `${toName(count)} rules`),
  // Peer connection encryption. Each choice says what it costs; the note is true for all three.
  encryptionTitle: 'Encrypt peer connections',
  encryptionPrefer: 'When possible',
  encryptionPreferDetail: "Encrypts when the other side can, so your provider can't spot torrent traffic as easily. Falls back to a normal connection when it can't, and those can be spotted.",
  encryptionRequire: 'Always',
  encryptionRequireDetail: "Skips peers that don't support encryption. Harder for your provider to spot, but some torrents may find no peers. Switch to When possible to reach them.",
  encryptionOff: 'Off',
  encryptionOffDetail: "Never encrypts. Peers that insist on it won't connect.",
  encryptionCaption: 'Makes torrent traffic harder for your provider to spot.',
  encryptionNote: "Encryption doesn't hide what you download or your address from other peers. Use a VPN for that.",
} as const;
// endregion network advanced

// region boost
/** components/settings/BoostCard.tsx, components/transfers/BoostStrip.tsx, components/transfers/DownloadStats.tsx. The notification's words live in Kotlin. */
export const networkCopy = {
  boost: {
    header: 'Boost mode',
    title: 'Boost mode',
    subtitle: 'Use Wi-Fi and mobile data together for faster downloads.',
    caption: 'Some parts of each download come over mobile data. It uses more battery, and stops at your limit if you set one, while roaming and while a VPN is on.',
    limitLabel: 'Mobile data limit',
    noLimit: 'No limit',
    limitRange: 'Pick between 50 MB and 1 TB.',
    limitAmountLabel: 'Mobile data limit amount',
    limitUnitLabel: (unit: string) => `Unit: ${unit}. Tap to change.`,
    periodLabel: 'Count data used',
    perDay: 'Per day',
    perMonth: 'Per month',
    monthStartTitle: 'Month starts on',
    monthStartSheetTitle: 'Month starts on',
    monthStartSheetBody: 'Enter the day of the month your plan renews, from 1 to 31. A day past the end of a short month means its last day.',
    monthStartInvalid: 'Enter a whole number from 1 to 31.',
    chargingTitle: 'Only while charging',
    chargingSubtitle: 'Boost mode pauses when the phone is not charging.',
    usedDay: 'Used today',
    usedMonth: 'Used this month',
    reset: 'Reset count',
    disabledVpnOnly: "Boost mode can't run while Only download over a VPN is on.",
    disabledProxy: "Boost mode can't run while a proxy is set.",
    disabledWifiOnly: "Boost mode can't run while Wi-Fi only is on.",
    sheetTitle: 'Turn on Boost mode?',
    sheetBody: 'Boost mode uses your mobile data and more battery while it runs. It stops at your limit if you set one, while roaming, and while a VPN is on.',
    sheetNote: 'Some sites only work on one connection. Those stay on Wi-Fi.',
    sheetConfirm: 'Turn on',
    sheetCancel: 'Cancel',
    stripOn: 'Boost mode on',
    stripStarting: 'Boost mode is starting',
    stripWaiting: 'Waiting for mobile data',
    stripUnavailable: "Mobile data isn't available",
    stripUnavailableLine: 'Turn on mobile data for Boost mode.',
    stripMobileFailing: "Mobile data isn't reaching the server",
    stripMobileFailingLine: 'Wi-Fi carries on. Boost mode keeps trying.',
    stripPaused: 'Boost mode paused',
    stripLimitDay: (size: string) => `You've used today's ${size}. Wi-Fi carries on.`,
    stripLimitMonth: (size: string) => `You've used this month's ${size}. Wi-Fi carries on.`,
    stripVpn: 'Boost mode is off while a VPN is on',
    stripVpnLine: 'Your VPN keeps your address hidden.',
    stripRoaming: 'Boost mode is off while roaming',
    stripHot: 'Your phone is warm. Boost mode comes back when it cools.',
    stripBatterySaver: 'Battery saver is on.',
    stripCharging: 'Boost mode runs only while charging.',
    stripDataSaver: 'Boost mode is off',
    stripDataSaverLine: 'Data Saver is on for Maglev.',
    stop: 'Stop',
    changeLimit: 'Change limit',
    openSettings: 'Open settings',
    onMobileData: 'on mobile data',
    connectionsOnMobile: (n: number) => `${n} on mobile data`,
    oneConnection: 'This site works on one connection, so it stays on Wi-Fi.',
  },
} as const;
// endregion boost

/** The browser's ⋮ page menu: icon-row labels and the Site settings row. */
export const pageMenuCopy = {
  back: 'Back',
  forward: 'Forward',
  reload: 'Reload',
  stop: 'Stop',
  bookmark: 'Bookmark',
  share: 'Share',
  desktopSite: 'Desktop site',
  siteSettings: 'Site settings',
  browserSettings: 'Browser settings',
  closeBrowser: 'Close browser',
  adsBlocked: 'Blocking on',
  adsAllowed: 'Blocking off',
  /** "Reload without blocking": this visit only. */
  reloadWithout: 'Reload without blocking',
  reloadWithoutLine: 'For when this page looks broken.',
  reloadWith: 'Reload with blocking',
  reloadWithLine: 'Blocking is off for this visit.',
  /** The note at the bottom of an exempt page. */
  visitOff: 'Blocking is off for this visit',
  visitOn: 'Turn it back on',
  popupsSummary: (mode: 'Ask' | 'Allow' | 'Block') => `Pop-ups: ${mode}`,
  blockedHere: (n: number | string) => `${n} blocked here`,
} as const;

/** The Site settings sheet: opens from the ⋮ menu and from the padlock in the address bar. */
export const siteSheetCopy = {
  title: 'Site settings',
  secure: 'Secure connection',
  notSecure: 'Not secure',
  adsSection: 'Ads and trackers',
  adsToggle: 'Blocking on this site',
  adsOff: 'Off. Ads and trackers load here.',
  popupsSection: 'Pop-ups and redirects',
  blockedOnPage: (n: number | string) => `${n} blocked on this page`,
  ask: 'Ask',
  allow: 'Allow',
  block: 'Block',
  askHint: 'A card asks before a pop-up opens.',
  allowHint: 'Pop-ups from this site open in a new tab.',
  blockHint: 'Pop-ups from this site never open.',
  redirectToggle: 'Block automatic redirects',
  redirectHint: 'Stops this site from moving you to another site by itself.',
  redirectBlocked: 'Redirect blocked',
  redirectChoices: 'Blocked redirects',
  redirectUnavailable: 'Opening again is unavailable',
  redirectFrom: (host: string) => `From ${host}`,
  redirectOpenOnce: 'Open once',
  redirectApp: 'Another app',
  clear: 'Clear data for this site',
  padlockLabel: 'Site settings',
} as const;

/**
 * The browser's blocked page: a filter list blocks the whole address (a scam site, a tracking redirect), or the first
 * filter engine never came. What was stopped, why in one plain sentence, and two ways out.
 */
export const blockedPageCopy = {
  siteTitle: 'Maglev stopped this site',
  linkTitle: 'Maglev stopped this link',
  /** Lists of trackers: the page is a tracking link on the way somewhere else. */
  trackerBody: (host: string, list: string) => `This link goes through ${host}, which is on ${list}, a list of sites that track you.`,
  scamBody: (host: string, list: string) => `${host} is on ${list}, a list of sites known for scams and malware.`,
  adBody: (host: string, list: string) => `${host} is on ${list}, a list of ad and tracker addresses.`,
  unknownBody: (host: string) => `${host} is on one of your filter lists.`,
  openOnce: "If you know it's safe, you can open it this once.",
  goBack: 'Go back',
  openAnyway: 'Open anyway',
  couldntStartTitle: "Blocking couldn't start",
  couldntStartBody: "Maglev couldn't get ad blocking ready, so it didn't open this page without it.",
  tryAgain: 'Try again',
} as const;

/** The browser's own page for a load that failed. A title that says what happened, one line on what to do, Try again. */
export const loadErrorCopy = {
  notFound: { title: "Can't find this site", body: 'Check the address for typos, then try again.' },
  redirectNotFound: { title: "Can't find where this link goes", body: 'The site sent you to an address that does not exist.' },
  offline: { title: 'No connection', body: 'Check your Wi-Fi or mobile data, then try again.' },
  timeout: { title: 'This site took too long', body: 'It may be down or slow. Try again in a moment.' },
  refused: { title: "Can't connect to this site", body: "The site didn't accept the connection. It may be down." },
  other: { title: "Couldn't open this page", body: 'Something stopped it from loading. Try again.' },
  tryAgain: 'Try again',
  goBack: 'Go back',
} as const;

/** Detail screens: when a download was added and when it finished. Unknown times hide their row. */
export const timeRowsCopy = {
  started: 'Started',
  finished: 'Finished',
} as const;

/** Search: the Custom size sheet under the size slider. */
export const customSizeCopy = {
  button: 'Custom size',
  title: 'Custom size',
  subtitle: 'Files of unknown size always show.',
  smallest: 'Smallest',
  largest: 'Largest',
  noMinimum: 'No minimum',
  noMaximum: 'No maximum',
  clearSmallest: 'Clear smallest',
  clearLargest: 'Clear largest',
  smallestUnit: 'Smallest unit',
  largestUnit: 'Largest unit',
  apply: 'Apply',
  cancel: 'Cancel',
  removeChip: 'Remove size filter',
  errors: {
    bad: 'Enter a number, like 1.5',
    over: "That's more than 1024 TB",
    zero: 'Largest must be more than 0',
    order: 'Smallest must be less than largest',
  },
} as const;

/** Playlists: the Choose videos screen, its result list and the lines on Transfers. */
export const PLAYLIST_COPY = {
  title: 'Choose videos',
  reading: 'Reading the playlist…',
  readFailedTitle: "Couldn't read this playlist",
  tryAgain: 'Try again',
  /** On a finished playlist: runs only the videos that failed again, in the same list. */
  tryAgainFailed: (n: number) => `Try again for ${n} failed`,
  back: 'Back',
  picked: (n: number, total: number) => `${n} of ${total} picked`,
  showingFirst: (shown: number, total: number) => `Showing the first ${shown} of ${total}`,
  selectAll: 'Select all',
  clear: 'Clear',
  pickRange: 'Pick a range',
  rangeTitle: 'Pick a range',
  from: 'From',
  to: 'To',
  pickThese: 'Pick these',
  rangeHelper: "Adds to what's already picked.",
  rangeError: (total: number) => `Use numbers from 1 to ${total}, with From first.`,
  loadMore: 'Load 100 more',
  loadingMore: 'Loading…',
  qualityLabel: 'Quality for all',
  qualities: { best: 'Best', '720p': '720p', '480p': '480p', audio: 'Audio only' },
  unavailable: "Can't be downloaded",
  pickAtLeastOne: 'Pick at least one video',
  download: (n: number) => `Download ${n} ${n === 1 ? 'video' : 'videos'}`,
  /** One add takes this many videos (the engine keeps the same cap), so a long playlist goes in several adds. */
  addLimit: 500,
  /** Shown under the picks when more than `addLimit` are picked: the first ones go in, the rest wait for another add. */
  capNote: (limit: number, picked: number) =>
    `Only the first ${limit.toLocaleString('en-US')} of ${picked.toLocaleString('en-US')} videos are added at once. Pick the rest again afterwards.`,
  starting: 'Starting…',
  startFailed: "Couldn't start the list. Try again.",
  /** A queue that is running: `at` is the video being added. */
  adding: (at: number, total: number) => `Adding ${at} of ${total}…`,
  stopAdding: 'Stop adding',
  stopping: 'Stopping…',
  resultsTitle: 'Results',
  done: 'Done',
  gone: "This list isn't here any more.",
  results: {
    added: 'Added',
    duplicate: 'Already in Maglev',
    timeout: 'Took too long',
    no_space: 'Not added: storage full',
    stopped: 'Not added: you stopped',
    /** An entry that never ran because the list stopped itself. The queue card's line is `signInCopy.queueListStoppedLine`. */
    listStopped: 'The list stopped',
    waiting: 'Waiting',
    reading: 'Reading…',
    adding: 'Adding…',
  },
  /** The line on Transfers and the top of the result list once a queue has ended. */
  summary: {
    done: (added: number, total: number, notAdded: number) =>
      notAdded > 0
        ? `Added ${added} of ${total}. ${notAdded} couldn't be downloaded.`
        : `Added ${added} of ${total}.`,
    full: (added: number, total: number) => `Storage full. Added ${added} of ${total}.`,
    stopped: (added: number, total: number) => `Stopped. Added ${added} of ${total}.`,
  },
  showDetails: 'Show details',
  dismiss: 'Dismiss',
  openJob: 'Open',
  jobWaiting: 'Waiting to start…',
  jobReading: 'Reading the video…',
  jobAdding: 'Adding to Maglev',
  jobFailedTitle: "Couldn't add the video",
  /** On a job's banner while it waits, reads or adds: stops it. */
  cancelJob: 'Cancel',
} as const;

/** The same screen on a music site's album or set: songs, not videos. Only the words that name the items differ. */
const PLAYLIST_SONGS_COPY = {
  ...PLAYLIST_COPY,
  title: 'Choose songs',
  reading: 'Reading the list…',
  readFailedTitle: "Couldn't read this list",
  pickAtLeastOne: 'Pick at least one song',  download: (n: number) => `Download ${n} ${n === 1 ? 'song' : 'songs'}`,
  capNote: (limit: number, picked: number) =>
    `Only the first ${limit.toLocaleString('en-US')} of ${picked.toLocaleString('en-US')} songs are added at once. Pick the rest again afterwards.`,
} as const;

/** The Choose videos words for a video list, or the song words for a music list. */
export function playlistCopy(music: boolean): typeof PLAYLIST_COPY | typeof PLAYLIST_SONGS_COPY {
  return music ? PLAYLIST_SONGS_COPY : PLAYLIST_COPY;
}

// region sign-in
/**
 * Sign-in for video sites: every word a screen shows about it. Built from codes only (never an engine message or a
 * code string); the card's and the notifications' copy is `share/QuickShareText.kt`, mirrored in
 * `quickShareCopy.video.errorTitles`. `{site}` in the spec is the `site` argument, `{n}` a count.
 */
export const signInCopy = {
  needsTitle: 'This video needs your account',
  needsTitleShort: 'Needs your account',
  needsBody: (site: string) => `${site} only shows this video to people who are signed in.`,
  signInTo: (site: string) => `Sign in to ${site}`,
  signInToCaption: "Opens Maglev's browser. Come back here when you're done.",
  tryWithAccount: 'Try again with my account',
  signedInTo: (site: string) => `Signed in to ${site}`,
  anotherAccount: 'Sign in with another account',
  otherWays: 'Use a cookies file',
  otherWaysCaption: "For sites that won't sign in here",
  askNextTime: (site: string) => `Use your account on ${site} automatically next time?`,
  yes: 'Yes',
  no: 'No',
  ytRisk: 'Using your account for lots of downloads can get it limited or banned by YouTube.',
  optionsRow: 'Your account',
  optionsDontUse: "Don't use",
  optionsUse: 'Use my account',
  checkingAgain: 'Checking the video again…',
  tabBar: 'Signed in? Back to the video',
  tabNotPrivate: "This tab isn't private, so you stay signed in. Your private tabs stay private.",
  privateSignInTitle: 'Private browsing is on',
  privateSignInBody: 'On this phone, signing in only lasts until you leave the browser.',
  openSettings: 'Open settings',
  close: 'Close',
  tryAgain: 'Try again',
  openCookiesFile: 'Open cookies file',
  queueUseAccount: (n: number) => `Use my account for these ${n} videos`,
  queueNextTime: (site: string) => `Also use it on ${site} next time`,
  queueTryWithAccount: 'Try these with my account',
  queueListStopped: 'The list stopped',
  queueListStoppedLine: (reason: string) => `The list stopped. ${reason}`,
  queueNeedAccount: (n: number) => `${n} need your account`,
  queueRetryFailed: "Couldn't run these again.",
  queueStopAccount: 'Stop using my account',
  /** Why a queue stopped itself, by the code that stopped it (`VideoQueue.listStoppedBy`). */
  listStoppedReasons: {
    SITE_RATE_LIMITED: 'YouTube is limiting your account for up to an hour.',
    SIGN_IN_PRIVATE: 'Private browsing is on.',
    SIGN_IN_FILE_UNREADABLE: 'Import your cookies file again.',
    SIGN_IN_BROWSER_UNSUPPORTED: "Maglev's browser can't share its sign-in on this phone.",
  },
  listStoppedNotSignedIn: (site: string) => `Maglev isn't signed in to ${site}.`,
  settingsRow: 'Sites that use your account',
  settingsRowNone: 'None yet',
  settingsRowMore: (site: string, n: number) => `${site} and ${n} more`,
  pageIntro:
    "When a video needs it, Maglev uses your account for that site only. It gives the downloader a copy of that site's sign-in for one download, then deletes the copy.",
  /** The status word of a site's row (`SignInStatusWord`). */
  status: {
    signedIn: 'Signed in',
    notSignedIn: 'Not signed in',
    signedInHere: 'Signed in here',
    notSignedInYet: 'Not signed in yet',
    file: 'Uses your cookies file',
    private: 'Turn off private browsing to use it',
  },
  addSite: 'Add a site',
  siteField: 'Site',
  add: 'Add',
  siteBad: "That isn't a site Maglev can use your account on. Try something like youtube.com.",
  stopUsing: 'Stop using my account',
  removeTitle: (site: string) => `Stop using your account on ${site}?`,
  removeKeep: 'Stay signed in',
  removeSignOut: 'Sign out too',
  /** Screen readers hear what each short button does to the account. */
  removeKeepLabel: 'Stop using your account, stay signed in',
  removeSignOutLabel: 'Stop using your account and sign out',
  cancel: 'Cancel',
  removeSignOutCaption: (site: string) => `Also signs you out of ${site} in Maglev's browser.`,
  removeSignOutCaptionGoogle: "Also signs you out of YouTube and Google (Gmail too) in Maglev's browser.",
  otherIntro:
    "If a site won't let you sign in in Maglev's browser, you can bring your sign-in from a computer as a cookies file.",
  otherStep1: 'On a computer, sign in to the site in Chrome or Firefox.',
  otherStep2: 'Use a browser add-on that saves a "cookies.txt" file.',
  otherStep3: 'Send the file to your phone and tap Import here.',
  importRow: 'Import a cookies file',
  importCaption: 'Maglev keeps it encrypted on this phone and never backs it up.',
  fileRow: 'Cookies file',
  /** `list` is up to three sites joined with commas and "and", then "and {n} more"; `date` is the short date (2 Dec). */
  fileCovers: (list: string, date: string) => `Covers ${list}. Imported ${date}.`,
  fileUnreadable: 'Import your cookies file again',
  imported: (n: number) => `Imported cookies for ${n} ${n === 1 ? 'site' : 'sites'}.`,
  /** The inline line under Import, by the code Kotlin answered. */
  importErrors: {
    COOKIES_FILE_UNREADABLE: "Maglev couldn't open that file.",
    COOKIES_FILE_TOO_BIG: 'That file is too big for a cookies file.',
    COOKIES_FILE_JSON: 'This is a JSON cookies file. Export it as cookies.txt (Netscape format) instead.',
    COOKIES_FILE_NOT_NETSCAPE: "This isn't a cookies.txt file. Export it in Netscape format.",
    COOKIES_FILE_EMPTY: 'That file has no cookies Maglev can use. They may have run out.',
    /** The engine could not save a good file just now, or answered a code this screen doesn't know. */
    SAVE_FAILED: "Maglev couldn't save it just now. Try again.",
  },
  replace: 'Replace',
  removeFile: 'Remove',
  ytRotation:
    'For YouTube, export from a private window: sign in, go to youtube.com/robots.txt in the same tab, export, then close the window. Otherwise YouTube signs the copy out.',
  privateOffTitle: 'Turn off private browsing?',
  privateOffBody:
    "This signs you out of every site in Maglev's browser.",
  privateOffYes: 'Turn off',
  privateOffNo: 'Keep on',
  /** A title by code, for the screens (the card's shorter ones are `quickShareCopy.video.errorTitles`). */
  titles: {
    SITE_NEEDS_LOGIN: 'This video needs your account',
    SITE_SIGN_IN_REFUSED: "Your account can't watch this",
    SITE_BLOCKED_WITH_SIGN_IN: 'YouTube blocked it',
    SITE_RATE_LIMITED: 'Too many videos for now',
    SIGN_IN_PRIVATE: 'Private browsing is on',
    SIGN_IN_BROWSER_UNSUPPORTED: "Can't use Maglev's browser",
    SIGN_IN_MISSING: 'This video needs your account',
    SIGN_IN_FILE_UNREADABLE: 'Import your cookies file again',
    SIGN_IN_UNAVAILABLE: "Couldn't use your account",
  },
  notInCookiesFile: 'Not in your cookies file',
} as const;
// endregion sign-in

/**
 * The title of the error card when reading a video's options fails, by what went wrong: a slow site is not an
 * unusable link, and a missing video is not an outdated reader. Other codes get the general title.
 */
export function videoReadErrorTitle(code: string | null | undefined, post = false): string {
  switch (code) {
    case 'NETWORK':
      return "You're offline";
    case 'READ_TIMEOUT':
      return 'The site took too long';
    case 'SITE_UNAVAILABLE':
      return "This video isn't available";
    case 'SITE_NEEDS_LOGIN':
      return signInCopy.needsTitle;
    case 'SITE_SIGN_IN_REFUSED':
    case 'SITE_BLOCKED_WITH_SIGN_IN':
    case 'SITE_RATE_LIMITED':
    case 'SIGN_IN_PRIVATE':
    case 'SIGN_IN_BROWSER_UNSUPPORTED':
    case 'SIGN_IN_FILE_UNREADABLE':
    case 'SIGN_IN_UNAVAILABLE':
      return signInCopy.titles[code];
    case 'SIGN_IN_MISSING':
      return signInCopy.needsTitle;
    case 'SITE_PROTECTED':
      return "Maglev can't save this video";
    case 'SITE_UPCOMING':
    case 'STREAM_LIVE':
      return "This video isn't ready yet";
    case 'SITE_NO_VIDEO':
      return 'No video here';
    case 'SITE_SNAPCHAT_DOWN':
      return snapchatCopy.downTitle;
    case 'SITE_SNAPCHAT_STORY':
      return snapchatCopy.storyTitle;
    case 'SITE_NO_FORMAT':
    case 'SITE_STREAM_ONLY':
    case 'SITE_NOT_SUPPORTED':
      return "Maglev can't save this one yet";
    case 'VIDEO_SITES_OUTDATED':
    case 'OUTDATED':
      return 'Video support needs an update';
    case 'VIDEO_SITES_UNAVAILABLE':
      return "Video sites aren't available";
    case 'SITE_JS_ENGINE_FAILED':
      return "Can't read YouTube on this phone";
    case 'LAN_ADDRESS':
      return empty.addDownload.badLink.title;
    default:
      // A photo post is not a video: the general title names the post instead.
      return post ? "Couldn't read this post" : "Couldn't read this video";
  }
}

/** Giving a link download a new link: the row, the Change link sheet, the choice and the browser's hand-off (`specs/link-downloads`). */
export const RELINK = {
  rowTitle: 'Link',
  change: 'Change',
  copy: 'Copy',
  slowHint: 'Slow? Try another link.',
  sheetTitle: 'Change link',
  pausedWhile: 'Paused while you change the link',
  currentLink: 'Current link',
  copyLink: 'Copy link',
  newLink: 'New link',
  checking: 'Checking the link…',
  use: 'Use this link',
  openSettings: 'Open settings',
  fromPage: 'Find it on the page',
  fieldLabel: 'Paste a new link to the same file',
  pasteLabel: 'Paste',
  notALink: "That isn't a link.",
  clipboardEmpty: 'Your clipboard is empty.',
  /** The browser's banner while it waits: a short title beside Cancel, and the download's name in the line under it. */
  waitingTitle: 'Tap the file you want',
  waitingBody: (name: string) => `Maglev will use its link for ${name}.`,
  /** Short enough to sit beside Cancel; screen readers hear the whole sentence (useForThisLabel). */
  useForThis: 'Use this link',
  useForThisLabel: 'Use this link for this download',
  heldWifi: 'Waits until Wi-Fi only allows downloads.',
  heldOffline: 'Waits until you are back online.',
  heldVpn: 'Waits until VPN only allows downloads.',
  updated: 'Link updated.',
  /** A pasted link the site refused, after the download's own page gave a fresh one. */
  refusedReadPage: 'That link was refused. Got a fresh link from the page instead.',
  keepOld: 'Keep the old link',
  startOver: 'Start over with this link',
  choiceBody: 'Keep the old link, or start over from 0 with this one. Starting over deletes what this download has so far.',
  differentFile: 'That link is a different file.',
  failed: "Couldn't use that link.",
  blocked: "Maglev can't check a link while your Wi-Fi-only or VPN setting blocks downloads. Try again on Wi-Fi, or change it in Settings.",
} as const;

/** Settings › Video sites: "When you share a link", the first card on the page. */
export const videoSitesCopy = {
  shareAction: {
    label: 'When you share a link',
    card: 'Show the card',
    download: 'Download right away',
    captionCard: 'The card shows what you shared. Pick a quality or tap Download.',
    captionDownload: 'Video links start downloading with the settings below. A playlist still opens the card.',
    captionAsk: 'Video quality is set to Ask each time, so video links still open the card. Pick a quality below to skip it.',
    captionNoNotifications: "Maglev needs notifications to tell you when a download can't start, so the card still opens.",
    turnOnNotifications: 'Turn on notifications',
  },
  embedInVideo: {
    title: 'Put subtitles, cover and chapters in the video',
    caption:
      'Joined videos get their title, channel, date, cover, chapters and the subtitles you pick inside the file. Subtitles are still saved as their own file too.',
  },
  playlist: {
    folders: 'Playlists get their own folder',
    foldersSubtitle: 'A playlist or album is saved in a folder with its name.',
    numbering: 'Number files in playlist order',
    numberingSubtitle: 'Files start with their place in the list, like 01 - Title.',
  },
} as const;

/** Needs your choice when a bigger file with the same name is already in the torrent's folder. Adding it there would cut that file short. */
export const longerFileCopy = {
  title: 'A file with the same name is already here and is bigger than this one.',
  body: "Maglev left it alone, so nothing in it is lost. Pick a different folder for this download.",
} as const;

/**
 * The sheets for files that are already in the folder: a torrent's files from another app, files that were there and
 * don't match, files Maglev can't use, and the file-link and video versions. One idea per sheet: a short title, at most
 * one line, short buttons that say what happens, anything more behind Details. No "provider", "hash", "piece" or "SAF".
 */
export const existingFilesCopy = {
  // The card's lead for the first minute after files that were already there were counted.
  readyLead: (ready: number, toGo: number) => `${ready} ready · ${toGo} to go`,
  filesHere: {
    title: (n: number) => (n === 1 ? '1 file already here' : `${n} files already here`),
    // Both sentences stay true whoever saved the files: nothing differing is ever changed without asking.
    detailsContinue: 'Another app saved them. Android will ask you to open this folder for Maglev. Files that differ are never changed without asking.',
    detailsNoAccess: "Another app saved them, so Maglev can't open them. A new folder keeps them as they are.",
    // The picker gave a folder that doesn't hold the torrent's folder: it opens again, and this says which to pick.
    pickFolder: (name: string) => `Pick ${name}.`,
    // Continue couldn't start the copy at all.
    failed: "Couldn't start checking these files. Try again.",
  },
  differ: {
    title: (n: number) => (n === 1 ? '1 file is different' : `${n} files are different`),
    more: (n: number) => `and ${n} more`,
    // Another app made the file again while Maglev swapped its copy in, so Maglev's copy was saved under a new name.
    keptAside: (names: string) => `Maglev's copy is saved as ${names}`,
  },
  cantUse: {
    title: "Can't use these files",
    space: (more: string) => `Not enough space · ${more} more`,
    access: 'No access to this folder',
    removed: 'Storage was removed',
  },
  buttons: {
    continue: 'Continue',
    newFolder: 'New folder',
    notNow: 'Not now',
    skip: 'Skip them',
    replace: 'Replace',
    keep: 'Keep file',
    again: 'Download again',
    startOver: 'Start over',
  },
  checking: {
    title: 'Checking files',
    bar: (done: string, total: string) => `${done} of ${total} checked`,
    notHere: (n: number) => (n === 1 ? '1 file' : `${n} files`),
    ready: 'Ready',
    different: 'Different',
    checking: 'Checking',
    waiting: 'Waiting',
    toDownload: 'Not here',
    cancel: 'Cancel',
  },
} as const;

/** Audio defaults (Settings › Video sites) and the Audio section of Download options. Codec names stay; nothing else is jargon. */
export const audioCopy = {
  qualityLabel: 'Audio quality',
  qualityCaption: 'Maglev takes this bitrate, or the closest one below it.',
  qualities: {
    best: 'Best',
    '160': 'Up to 160 kbps',
    '128': 'Up to 128 kbps',
    '96': 'Up to 96 kbps',
    '64': 'Up to 64 kbps',
    smallest: 'Smallest',
  },
  formatLabel: 'Audio format',
  formatCaption: "Best quality takes the best sound the site has and saves it as it is. Original keeps the site's file. Opus is the best sound for its size. M4A and MP3 play everywhere.",
  formats: { best: 'Best quality', original: 'Original', opus: 'Opus', m4a: 'M4A', mp3: 'MP3' },
  mp3Label: 'MP3 bitrate',
  mp3Caption: 'Variable adapts to the sound. A fixed bitrate above the source makes a bigger file, not a better one.',
  lyricsLabel: 'Lyrics',
  lyricsCaption: 'Save song lyrics next to the audio and inside it, when they can be found.',
  /** The second line under the Lyrics toggle: exactly what leaves the phone (see LyricsStaging.kt). */
  lyricsSent: "When the site has no lyrics or is slow, LRCLIB gets the song's name, artist, album and length. Never for private videos.",
  mp3Rates: { variable: 'Variable', '320': '320 kbps', '256': '256 kbps', '192': '192 kbps', '128': '128 kbps', '96': '96 kbps' },
  /** Download options: the section titles above the ladder, the format chips and the MP3 chips. */
  soundQuality: 'Sound quality',
  format: 'Format',
  mp3Bitrate: 'MP3 bitrate',
  /** The lead of a Transfers row while the sound is being converted. */
  makingMp3: 'Making MP3…',
  makingOpus: 'Making the Opus file…',
  /** The MP3 is set above what the site's sound has, so it only gets bigger. */
  mp3Above: (kbps: number) => `Higher than the source (${kbps} kbps): bigger, not better`,
} as const;

/** Download notifications: the menu row that gives one download its own notification, and Stop Maglev (the row in Settings and in the Transfers menu, and its confirmation). */
export const notificationsCopy = {
  downloadsTitle: 'How downloads look in notifications',
  summaryTitle: 'One summary',
  summaryBody: 'One notification lists everything that is downloading, with one bar for all of it.',
  eachTitle: 'One per download',
  eachBody: 'Each download gets its own notification with its own bar, Pause and Cancel. Up to 5.',
  bigTitle: 'Own notification for big downloads',
  bigBody: 'Downloads over 1 GB get their own notification.',
  followTitle: 'Show in notifications',
  followBody: "Gets its own notification until it's done.",
  stopTitle: 'Stop Maglev',
  stopBody: 'Stops every download and closes Maglev.',
  stopConfirmTitle: 'Stop Maglev?',
  stopConfirmBody: 'Downloads stay stopped until you open Maglev again.',
  stopConfirmAction: 'Stop',
  stopFailed: "Couldn't stop Maglev. Try again.",
  stopRetry: 'Try again',
} as const;

/**
 * Sample words for the drawn notification previews in Settings → Notifications. They copy the real lines built in
 * modules/maglev-engine/android/src/main/java/com/maglev/engine/service/DownloadNoticeText.kt (severalTitle,
 * everyOwnTitle, oneText, EACH_HAS_OWN, and the PAUSE, CANCEL, PAUSE_ALL and OPEN_MAGLEV labels). Names and numbers
 * are made up, never live data. With several downloads the real summary has no text line: its expanded view lists
 * one "name · percent" row per file, so the preview does the same.
 */
export const notificationPreviewCopy = {
  summaryTitle: '4 on the way · 12.4 MB/s · about 4 min left',
  bigSummaryTitle: '2 on the way · 9.1 MB/s · about 3 min left',
  files: [
    { file: 'Holiday video.mp4', pct: 72, text: '72% · 5.2 MB/s' },
    { file: 'Album.zip', pct: 41, text: '41% · 3.9 MB/s' },
    { file: 'Linux.iso', pct: 18, text: '18% · 3.3 MB/s' },
    { file: 'Podcast.mp3', pct: 9, text: '9% · 1.2 MB/s' },
  ],
  pauseAll: 'Pause all',
  openMaglev: 'Open Maglev',
  previewLabel: 'How it looks in your notifications',
  pause: 'Pause',
  cancel: 'Cancel',
  appName: 'Maglev',
  spokenSummary: 'One notification shows everything that is downloading.',
  spokenSummaryBig: 'One notification shows everything that is downloading, and big downloads get their own.',
  spokenEach: 'Each download gets its own notification with its own progress bar.',
} as const;

/** Asked when an "Open Feeds" button is used while the Feeds tab is turned off. */
export const feedsTabOffCopy = {
  title: 'Feeds is turned off',
  body: 'Show the Feeds tab to see your feeds and add new ones.',
  show: 'Show Feeds tab',
  notNow: 'Not now',
} as const;

/** The header menu on the Transfers tab. */
export const transfersMenuCopy = {
  title: 'More',
  pauseAll: 'Pause all',
  pauseAllBody: 'Pauses every running download.',
  resumeAll: 'Resume all',
  resumeAllBody: 'Starts every paused download again.',
  select: 'Select…',
  selectBody: 'Pick several downloads to pause, resume or remove.',
  clearFinished: 'Clear finished…',
  clearFinishedBody: 'Removes finished downloads from the list.',
  clearFinishedNone: 'No finished downloads yet.',
  /** Beside Clear finished on the Done filter. */
  finishedCount: (n: number) => `${n} finished`,
  openFolder: 'Open download folder',
  openFolderBody: 'Shows your downloads in the Files app.',
  openFolderFailed: "Couldn't open the download folder. Open your Files app and look in Downloads.",
  /** Shown while a message on the message bar is hidden: puts every hidden one back. */
  showHidden: (n: number) => `Show hidden messages (${n})`,
  showHiddenBody: 'Puts the messages you hid back on the bar.',
} as const;

// ---------------------------------------------------------------------------------------------
// small touches (#531): refresh, copied, link recognised
// ---------------------------------------------------------------------------------------------
/** Pull to refresh: the word above the track while pulling, and the one word beside the still train while it works. */
export const refreshCopy = {
  pull: 'Pull to refresh',
  release: 'Let go to refresh',
  checking: 'Checking',
  accessibilityAction: 'Refresh',
  /** Spoken by the screen reader when a refresh starts and when it has finished. */
  refreshing: 'Refreshing',
  refreshed: 'Refreshed',
  failed: "Couldn't refresh. Try again.",
};

/** A torrent whose downloaded files were deleted outside Maglev: the card says how many are gone, never "Done". */
export const filesMissingCopy = {
  /** The card's status line. A count of 0 means the engine hasn't counted yet. */
  lead: (n: number): string => (n === 1 ? '1 file missing' : n > 1 ? `${n} files missing` : 'Files missing'),
  /** The card's button: it opens the torrent's page, where the choice (download them again, or pick a folder) is. */
  action: 'Fix files',
  /** Under Fix problems → Recheck files, while files are missing: a recheck downloads them again. */
  recheckHint: 'Missing files are downloaded again',
};

/** Said to screen readers when a copy button turns into a check (nothing is shown as a toast). */
export const copiedCopy = {
  link: 'Link copied',
  code: (word: string) => `${word} copied`,
};

/** The line under the Add a link field: what Maglev recognised, before the person taps anything. */
export const recognisedCopy = {
  line: (what: string) => `Recognized: ${what}`,
  /** A video page: "YouTube video". Posts and songs are named by the site's own word. */
  video: (site: string) => `${site} video`,
  post: (site: string) => `${site} post`,
  song: (site: string) => `${site} song`,
  /** A cloud share link Maglev downloads as a file: "Google Drive file", "MediaFire folder". */
  share: (site: string, folder: boolean) => `${site} ${folder ? 'folder' : 'file'}`,
  songs: (site: string) => `${site} album or playlist`,
  /** A music site's artist page, which lists the artist's songs. */
  artist: (site: string) => `${site} artist`,
  /** A music site's featured page, a playlist the site curates. */
  featured: (site: string) => `${site} playlist`,
  /** Any other address. */
  other: (host: string) => `Link to ${host}`,
};

/** A .torrent link tapped in the browser opens Add torrent; this is the way to still keep the file itself. */
export const torrentLinkCopy = {
  opening: 'Opening the torrent…',
  saveFile: 'Save the .torrent file',
  saved: 'Saved the .torrent file to Transfers.',
  alreadySaved: 'That .torrent file is already in Transfers.',
  saveFailed: "Couldn't save the .torrent file.",
};

/**
 * A file already in the folder when a link or video is added (the sheet on the download's page). One idea per sheet:
 * a short title, one line, buttons that say what happens. No file-system words.
 */
export const existingFile = {
  /** The card's status line, and its one button. */
  status: 'Already here · choose',
  choose: 'Choose',
  /** Keep file on a file Maglev can't open adds nothing to Transfers; this says so. */
  keptNotice: 'Kept the file already there.',
  failed: "Couldn't do that. Try again.",
  notNow: 'Not now',
  finished: {
    titleChecked: 'Already downloaded',
    titleUnchecked: 'Same name already here',
    keep: 'Keep file',
    again: 'Download again',
    /** What the check found, in the closed Details row. */
    detailsLink: 'Same size as the link, and samples of it match. Download again saves a copy under a new name.',
    detailsVideo: 'Same length and picture size as this video. Download again saves a copy under a new name.',
    detailsOther: "Another app saved it, so Maglev can't check it. Download again saves a copy under a new name.",
    detailsOwn: "Maglev couldn't check it. Download again saves a copy under a new name.",
  },
  part: {
    title: 'Part already here',
    continue: 'Continue',
    startOver: 'Start over',
    picture: 'Picture',
    sound: 'Sound',
    whole: 'Downloaded',
    /** A stream track counts whole parts, not bytes. */
    parts: (done: number, total: number) => `${done} of ${total} ${total === 1 ? 'part' : 'parts'}`,
    details: 'Maglev saved this part earlier. Start over deletes it and downloads again.',
    // Another downloader's shorter file of the same name: Continue takes it over once the folder is allowed.
    detailsOther: 'Another app saved it. Android will ask you to open this folder for Maglev. Start over saves a copy under a new name.',
  },
  details: 'Details',
  percent: (n: number) => `${n}%`,
  height: (h: number) => `${h}p`,
};

/** The message bar above Transfers: one line for what is not one download (see handbook/designs/message-bar.md). */
export const messageBarCopy = {
  notices: {
    /** After a swipe hid one message: its Undo brings back only that one. */
    hidden: 'Message hidden.',
    /** Once, for someone who had blocked the old Problems channel: where those notices went. */
    needsYou: "Videos and links that couldn't be added now send a notification.",
    undoFailed: "Couldn't remove the links you added. Try again.",
    /** Undo was tapped after the batch's window ended (or on a list that can't be undone): nothing to try again. */
    undoEnded: 'Undo has ended. The links you added stay.',
    /** A batch or playlist where everything went in: the one toast it gets. */
    added: (n: number, batch: boolean) => {
      const noun = batch ? 'link' : 'video';
      return n === 1 ? `Added 1 ${noun}.` : `Added all ${n} ${noun}s.`;
    },
  },
  undo: 'Undo',
  tryAgain: 'Try again',
  openSettings: 'Open settings',
  /** A batch's or playlist's line while it is being added (the folded bar's words when it leads). One link has no count. */
  adding: (done: number, total: number, noun: 'links' | 'videos' | null) =>
    total === 1 ? `Adding 1 ${noun === 'videos' ? 'video' : 'link'}` : `Adding ${done} of ${total}${noun ? ` ${noun}` : ''}`,
  /**
   * What a screen reader hears when links being added start to lead the bar: the batch's size and not how many are in
   * yet, so it is said once per batch, and a new batch leading says it again.
   */
  addingAnnounce: (total: number, noun: 'links' | 'videos') =>
    total === 1 ? (noun === 'videos' ? 'Adding 1 video' : 'Adding 1 link') : `Adding ${total} ${noun}`,
  /** What a screen reader hears when Boost leads the bar, the same for every Boost state: its details are in the open bar. */
  boostAnnounce: 'Boost',
  /** The muted count after the lead's words: how many more items the bar holds. */
  more: (n: number) => `+${n}`,
  /** The bar's line while the train docks. */
  arrived: (n: number, batch: boolean) => {
    const noun = batch ? 'link' : 'video';
    return n === 1 ? `1 ${noun} added` : `All ${n} ${noun}s added`;
  },
  lowSpace: 'Low space',
  copiedLink: 'Copied link',
  label: (n: number, line: string) => `Message bar, ${n} ${n === 1 ? 'item' : 'items'}. ${line}`,
  openHint: 'Shows the details.',
  foldHint: 'Hides the details.',
  /** The screen reader's action on one open message. */
  hideOne: 'Hide this message',
  /** The screen reader's action on the folded bar: it hides the message its line names. */
  hideLead: 'Hide the message on the bar',
  /** The same action while the train plays: it ends the arrival's line ("All 8 links added"). */
  hideArrival: (line: string) => `Hide "${line}"`,
} as const;

/** Rows in the Transfers list for links and videos that aren't transfers yet. */
export const workRowCopy = {
  links: 'Links',
  remove: 'Remove',
  freeSpace: 'Free up space',
  update: 'Update',
  openHint: 'Opens the details.',
} as const;

/** Folders in a torrent's file list: rows, the bar over them and the sort sheet. See handbook/designs/folder-view.md. */
export const folderViewCopy = {
  files: (n: number) => `${n} ${n === 1 ? 'file' : 'files'}`,
  filesOf: (k: number, n: number) => `${k} of ${n} files`,
  skipped: 'Skipped',
  upTitle: '..',
  backToAll: 'Back to all files',
  backTo: (name: string) => `Back to ${name}`,
  upLabel: (to: string) => `Up one folder, back to ${to}`,
  openFolder: 'Opens the folder',
  folderWord: 'folder',
  ticked: { all: 'all ticked', some: (k: number, n: number) => `${k} of ${n} ticked`, none: 'none ticked' },
  /** The torrent page says what is wanted, not what is ticked: a box there only means "selected" in selection mode. */
  wanted: { all: 'all wanted', some: (k: number, n: number) => `${k} of ${n} wanted`, none: 'all skipped' },
  selection: { all: 'selected', some: (k: number, n: number) => `${k} of ${n} selected`, none: 'not selected' },
  missing: (n: number) => `${n} missing`,
  selectAllIn: (name: string) => `Select all files in ${name}`,
  deselectAllIn: (name: string) => `Deselect all files in ${name}`,
  tickFolder: (name: string) => `Include all files in ${name}`,
  selectFolder: (name: string) => `Select all files in ${name}`,
  search: 'Search files',
  closeSearch: 'Close search',
  sort: 'Sort files',
  sortTitle: 'Sort by',
  ascending: 'Ascending',
  descending: 'Descending',
  sortKeys: { name: 'Name', size: 'Size', type: 'Type' },
  show: 'Show',
  all: 'All',
  kinds: { video: 'Videos', audio: 'Audio', subtitles: 'Subtitles', image: 'Images', other: 'Other' },
  /** What a folder row counts while one Show kind is on: "9 of 10 videos". */
  kindNouns: { video: 'videos', audio: 'audio files', subtitles: 'subtitle files', image: 'images', other: 'other files' },
  matches: (n: number) => `${n} ${n === 1 ? 'match' : 'matches'}`,
  only: (kind: string) => `${kind} only`,
  clear: 'Clear',
  clearLabel: 'Clear search and filter',
  selectedOf: (a: string, b: string) => `${a} of ${b} selected`,
  doneOf: (a: string, b: string) => `${a} of ${b} done`,
  doneLine: (files: number, skipped: number) => (skipped > 0 ? `${files} files · ${skipped} skipped` : `${files} files`),
  doneFilesOf: (k: number, n: number, skipped: number) => `${k} of ${n} files${skipped > 0 ? ` · ${skipped} skipped` : ''}`,
  done: 'Done',
} as const;
