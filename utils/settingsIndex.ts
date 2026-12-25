/**
 * Searchable index of the settings rows and controls on every page in app/settings.
 * Used by the search box on the Settings tab. Titles are the visible labels.
 */


export interface SettingEntry {
  id: string;
  /** Visible label of the row or control. */
  title: string;
  /** Route segment under app/settings, for example 'network' for app/settings/network.tsx. */
  page: string;
  /** Title of that page. */
  pageTitle: string;
  section?: string;
  /** Extra words people might type for this setting. */
  keywords: string[];
  /**
   * Whole queries (ignoring case, spaces and punctuation) for which this entry is the first result, when several
   * rows would otherwise tie, such as "folder" (Download folder, not Type folders).
   */
  lead?: string[];
  /** A screen outside app/settings that holds the row, for example '/stats'. Replaces the /settings/<page> route. */
  route?: string;
}

const e = (
  id: string,
  title: string,
  page: string,
  pageTitle: string,
  keywords: string[],
  section?: string,
  extra?: { lead?: string[]; route?: string },
): SettingEntry => ({
  id,
  title,
  page,
  pageTitle,
  section,
  keywords,
  ...extra,
});

const ALL_SETTINGS: SettingEntry[] = [
  // Debrid services
  e(
    "debrid-services",
    "Debrid services",
    "debrid",
    "Debrid services",
    ["debrid", "torbox", "alldebrid", "all debrid", "real-debrid", "realdebrid", "real debrid", "offcloud", "off cloud", "premium", "cloud", "cached", "cache", "debrid account", "experimental"],
  ),
  e(
    "debrid-use",
    "Use debrid",
    "debrid",
    "Debrid services",
    ["use debrid", "debrid", "turn on", "turn off", "enable", "disable", "switch", "torbox", "alldebrid", "real-debrid", "offcloud", "cloud", "premium"],
  ),
  e(
    "debrid-torbox",
    "TorBox",
    "debrid",
    "Debrid services",
    ["torbox", "debrid", "connect", "sign in", "api key", "account", "disconnect", "code"],
    "Services",
  ),
  e(
    "debrid-alldebrid",
    "AllDebrid",
    "debrid",
    "Debrid services",
    ["alldebrid", "all debrid", "debrid", "pin", "connect", "sign in", "api key", "account", "disconnect", "experimental"],
    "Services",
  ),
  e(
    "debrid-realdebrid",
    "Real-Debrid",
    "debrid",
    "Debrid services",
    ["real-debrid", "realdebrid", "real debrid", "rd", "debrid", "code", "connect", "sign in", "api token", "api key", "account", "disconnect", "experimental"],
    "Services",
  ),
  e(
    "debrid-offcloud",
    "Offcloud",
    "debrid",
    "Debrid services",
    ["offcloud", "off cloud", "debrid", "connect", "api key", "account", "disconnect", "experimental"],
    "Services",
  ),
  e(
    "debrid-default",
    "Default for new torrents",
    "debrid",
    "Debrid services",
    ["default", "download torrents with", "download with", "direct", "debrid", "torbox", "service", "peers", "send to"],
    "Adding torrents",
  ),
  e(
    "debrid-not-cached",
    "If the service doesn't have it",
    "debrid",
    "Debrid services",
    ["not cached", "uncached", "cache", "cached", "fetch", "slot", "wait", "fallback", "torbox", "alldebrid", "debrid", "real-debrid"],
    "Adding torrents",
  ),
  e(
    "debrid-remove-done",
    "Remove from the service after download",
    "debrid",
    "Debrid services",
    ["delete", "clean up", "remove", "space", "slot", "cloud", "cache", "torbox", "alldebrid", "debrid", "real-debrid"],
    "Adding torrents",
  ),
  // About
  e(
    "updates-version",
    "App version",
    "updates",
    "Updates",
    ["version", "build", "release", "about"],
    "App",
  ),
  e(
    "about-report-bug",
    "Report a bug",
    "about",
    "About",
    [
    "bug",
    "issue",
    "github",
    "problem",
    "feedback",
    "report",
  ],
  ),
  e(
    "about-export-debug-log",
    "Export debug log",
    "about",
    "About",
    ["logs", "log", "debug", "bug report", "diagnostics", "support", "share"],
  ),
  e(
    "about-built-by",
    "Built by Kaos",
    "about",
    "About",
    [
    "author",
    "developer",
    "kaos",
    "source code",
    "github",
  ],
  ),
  e(
    "about-reddit",
    "Reddit community",
    "about",
    "About",
    ["reddit", "community", "subreddit", "forum", "chat", "help", "questions", "maglevdownloader"],
  ),
  e(
    "about-support-maglev",
    "Support Maglev",
    "about",
    "About",
    ["donate", "sponsor", "sponsors", "support", "tip", "ko-fi", "kofi", "coffee", "upi", "pay", "money", "github", "free", "ad-free"],
  ),
  e(
    "about-crash-log",
    "Clear crash log",
    "about",
    "About",
    [
    "crash",
    "error",
    "log",
    "report",
    "copy crash report",
  ],
  ),

  // Tips (the deck at app/settings/tips.tsx)
  e(
    "tips-open",
    "Tips",
    "tips",
    "Tips",
    [
      "tips",
      "help",
      "how to",
      "guide",
      "guides",
      "how-to guides",
      "tutorial",
      "learn",
      "what can maglev do",
      "change link",
      "expired link",
      "link stopped working",
      "new link",
      "dead link",
    ],
    "App",
  ),

  // Updates (new page)
  e(
    "updates-check",
    "Check for updates",
    "updates",
    "Updates",
    [
      "update",
      "version",
      "new version",
      "upgrade",
      "latest",
      "app update",
      "new version of maglev",
      "update maglev",
    ],
    "App", { lead: ["update","updates","app update"] },
  ),
  e(
    "updates-mode",
    "When an update is found",
    "updates",
    "Updates",
    [
      "tell me",
      "download on wi-fi, then ask",
      "install automatically",
      "auto",
      "install",
      "download",
      "wifi",
      "notify",
      "ask",
      "automatic",
    ],
    "App",
  ),
  e(
    "updates-unsigned",
    "Check for updates another way",
    "updates",
    "Updates",
    [
      "unsigned",
      "signature",
      "verify",
      "couldn't verify",
      "github",
      "manual",
      "update",
      "check",
      "tags",
      "check github",
      "update signature",
      "without signature",
    ],
    "App",
  ),
  e(
    "updates-auto-check",
    "Check automatically",
    "updates",
    "Updates",
    [
      "daily",
      "schedule",
      "automatic",
      "github",
    ],
    "App",
  ),
  e(
    "updates-lists-auto",
    "Update lists automatically",
    "updates",
    "Updates",
    ["lists", "daily", "automatic", "block list", "trackers", "sources"],
    "Lists",
  ),
  e(
    "updates-ad-list",
    "Filter lists",
    "updates",
    "Updates",
    [
      "ads",
      "adblock",
      "ad blocking",
      "block list",
      "easylist",
      "ublock",
      "list",
      "browser",
      "trackers",
    ],
    "Lists",
  ),
  e(
    "updates-sources",
    "Search sources and trackers",
    "updates",
    "Updates",
    ["search", "providers", "trackers", "sources", "list", "torrent"],
    "Lists",
  ),
  e(
    "updates-highlights",
    "Show new features after updates",
    "updates",
    "Updates",
    ["highlights", "what's new", "new features", "whats new", "release notes", "popup", "card", "after update"],
    "App",
  ),

  // Subtitles
  e(
    "subtitles-enabled",
    "Subtitles",
    "subtitles",
    "Subtitles",
    ["subtitles", "captions", "srt", "cc", "closed captions", "find subtitles", "switch", "on", "off", "video"],
  ),
  e(
    "subtitles-auto-new-videos",
    "Get subtitles for new videos",
    "subtitles",
    "Subtitles",
    ["subtitles", "captions", "automatic", "auto", "new videos", "once a video starts", "download", "add", "switch", "on", "off"],
  ),
  e(
    "subtitles-languages",
    "Languages",
    "subtitles",
    "Subtitles",
    ["subtitles", "captions", "language", "languages", "phone language", "order", "english", "foreign"],
    "Looking for",
  ),
  e(
    "subtitles-hearing",
    "Hearing impaired",
    "subtitles",
    "Subtitles",
    ["hearing impaired", "sdh", "deaf", "captions", "sounds", "closed captions", "cc", "show both", "prefer", "avoid"],
    "Looking for",
  ),
  e(
    "subtitles-sources",
    "Subtitle sources",
    "subtitles",
    "Subtitles",
    ["subtitles", "sources", "providers", "opensubtitles", "websites", "where from", "turn on", "turn off"],
    "Where from",
  ),
  e(
    "subtitles-opensubtitles-account",
    "OpenSubtitles",
    "subtitles",
    "Subtitles",
    ["opensubtitles", "add opensubtitles", "account", "api key", "login", "sign in", "subtitles", "captions", "download limit", "fingerprint", "hash"],
    "Where from",
  ),
  e(
    "opensubtitles-enabled",
    "Use OpenSubtitles",
    "opensubtitles",
    "OpenSubtitles",
    ["opensubtitles", "enable", "disable", "api key", "fingerprint", "moviehash", "subtitles", "account", "sign in", "allowance", "quota"],
  ),
  e(
    "opensubtitles-auto",
    "Use for automatic subtitles",
    "opensubtitles",
    "OpenSubtitles",
    ["opensubtitles", "automatic", "auto", "allowance", "daily limit", "quota", "subtitles"],
    "Today's allowance",
  ),
  e(
    "subtitles-privacy",
    "Subtitle privacy",
    "subtitles",
    "Subtitles",
    ["privacy", "fingerprint", "file name", "sent", "what is sent", "subtitles", "lookup"],
  ),
  e(
    "subtitle-languages-yours",
    "Your languages",
    "subtitle-languages",
    "Languages",
    ["subtitles", "language", "languages", "order", "move up", "move down", "remove", "phone language", "captions"],
    "Your languages",
  ),
  e(
    "subtitle-languages-all",
    "All languages",
    "subtitle-languages",
    "Languages",
    ["subtitles", "language", "languages", "search languages", "add language", "captions"],
    "All languages",
  ),
  e(
    "subtitle-sources-list",
    "Subtitle sources",
    "subtitle-sources",
    "Subtitle sources",
    ["subtitles", "sources", "providers", "opensubtitles", "fingerprint", "imdb", "turned off by maglev", "list updated", "on", "off", "captions"],
  ),

  // Appearance
  e(
    "appearance-mode",
    "Mode",
    "interface",
    "Appearance",
    [
    "dark",
    "light",
    "oled",
    "dim",
    "night",
    "theme",
    "black",
    "system",
    "color",
    "colour",
    "day",
  ],
  ),
  e(
    "appearance-accent",
    "Accent",
    "interface",
    "Appearance",
    [
    "color",
    "colour",
    "theme",
    "lime",
    "cyan",
    "pink",
    "orange",
    "highlight",
    "violet",
    "blue",
    "amber",
    "mint",
    "purple",
    "magenta",
    "yellow",
    "green",
  ],
  ),
  e(
    "appearance-font",
    "Font",
    "interface",
    "Appearance",
    [
    "font style",
    "typeface",
    "text",
    "clean",
    "retro",
    "mono",
    "inter",
    "pixel",
    "change font",
    "font size",
  ],
  ),
  // The row is named "Download page look"; the ListRow title matches, so opening it scrolls to the row and does not open the sheet.
  e(
    "appearance-transfer-details",
    "Download page look",
    "interface",
    "Appearance",
    [
      "compact",
      "detailed",
      "download page",
      "download page look",
      "transfer page",
      "details",
      "stats",
      "peers",
      "ratio",
      "density",
    ],
  ),
  e(
    "appearance-transfer-name-lines",
    "Transfer name lines",
    "interface",
    "Appearance",
    [
      "name lines",
      "long names",
      "long name",
      "full name",
      "title",
      "wrap",
      "lines",
      "cut off",
      "truncated",
      "filename",
      "transfers",
      "cards",
    ],
  ),
  e(
    "appearance-file-name-lines",
    "File name lines",
    "interface",
    "Appearance",
    [
      "file name lines",
      "filename",
      "long file names",
      "long names",
      "full name",
      "wrap",
      "lines",
      "cut off",
      "truncated",
      "torrent files",
      "file list",
      "folder names",
      "choose files",
    ],
  ),
  e(
    "appearance-speed-totals",
    "Speed totals",
    "interface",
    "Appearance",
    [
    "speed",
    "total",
    "pause all",
    "transfers",
  ],
  ),
  e(
    "appearance-tabs",
    "Tabs",
    "interface",
    "Appearance",
    [
      "tab bar",
      "navigation",
      "hide tab",
      "reorder",
      "order",
      "remove tab",
    ],
    undefined,
  ),
  e(
    "appearance-reorder-tabs",
    "Reorder tabs",
    "interface",
    "Appearance",
    [
      "move tab",
      "tab order",
      "arrange tabs",
      "move up",
      "move down",
    ],
    undefined,
  ),
  e(
    "appearance-app-icon",
    "App icon",
    "interface",
    "Appearance",
    [
    "icon",
    "launcher",
    "home screen",
    "teal",
    "logo",
    "theme",
  ],
  ),

  // Assistant
  e(
    "assistant-enable",
    "Assistant",
    "assistant",
    "Assistant",
    [
    "ai",
    "chat",
    "bot",
    "llm",
    "experimental",
    "tab",
    "enable",
    "on",
    "off",
  ],
  ),
  e(
    "assistant-tokens",
    "Tokens used",
    "assistant",
    "Assistant",
    [
    "usage",
    "tokens",
    "cost",
    "input",
    "output",
    "billing",
  ],
  ),
  e(
    "assistant-notice",
    "Show the usage notice again",
    "assistant",
    "Assistant",
    ["notice", "warning", "privacy", "usage", "sent"],
  ),
  e(
    "assistant-provider-address",
    "Address",
    "assistant",
    "Assistant",
    [
      "provider",
      "url",
      "endpoint",
      "server",
      "ollama",
      "local",
      "base url",
      "api",
    ],
    "Provider",
  ),
  e(
    "assistant-provider-paste-key",
    "Use another provider or paste a key",
    "assistant",
    "Assistant",
    [
      "api key",
      "key",
      "provider",
      "openai",
      "token",
      "model",
      "secret",
      "chatgpt",
      "chat gpt",
      "gemini",
      "claude",
    ],
    "Provider",
  ),

  // Backup
  e(
    "backup-export",
    "Export backup",
    "backup",
    "Backup and restore",
    [
    "save",
    "backup",
    "file",
    "export",
    "settings",
    "lists",
  ],
  ),
  e(
    "backup-restore",
    "Restore from backup",
    "backup",
    "Backup and restore",
    [
    "restore",
    "import",
    "backup",
    "file",
    "load",
  ],
  ),
  e(
    "backup-part-settings",
    "Settings",
    "backup",
    "Backup and restore",
    ["restore", "preferences", "config"],
    "What to restore",
  ),
  e(
    "backup-part-search",
    "Search sources",
    "backup",
    "Backup and restore",
    ["restore", "providers", "search"],
    "What to restore",
  ),
  e(
    "backup-part-feeds",
    "Feeds, rules and watched titles",
    "backup",
    "Backup and restore",
    ["restore", "rss", "auto-download", "rules"],
    "What to restore",
  ),
  e(
    "backup-part-schedule",
    "Schedule",
    "backup",
    "Backup and restore",
    ["restore", "timer", "night", "rules"],
    "What to restore",
  ),
  e(
    "backup-part-assistant",
    "Assistant",
    "backup",
    "Backup and restore",
    ["restore", "ai", "chat"],
    "What to restore",
  ),
  e(
    "backup-part-torrents",
    "Torrents",
    "backup",
    "Backup and restore",
    ["restore", "transfers", "magnet", "added paused"],
    "What to restore",
  ),
  e(
    "backup-part-downloads",
    "Downloads",
    "backup",
    "Backup and restore",
    ["restore", "files", "transfers"],
    "What to restore",
  ),

  // Browser
  e(
    "browser-ad-blocking",
    "Ad blocking",
    "browser-blocking",
    "Browser · Ads and pop-ups",
    [
      "ads",
      "adblock",
      "trackers",
      "block",
      "ad block",
      "privacy",
    ],
    "Ads",
  ),
  e(
    "browser-list-easylist",
    "EasyList",
    "browser-blocklists",
    "Browser · Filter lists",
    ["easylist", "ad list", "filter list"],
    "Built in",
  ),
  e(
    "browser-list-ubo-filters",
    "uBlock Origin filters",
    "browser-blocklists",
    "Browser · Filter lists",
    ["ublock", "ubo", "pop-ups", "filter list"],
    "Built in",
  ),
  e(
    "browser-list-easyprivacy",
    "EasyPrivacy",
    "browser-blocklists",
    "Browser · Filter lists",
    ["trackers", "privacy", "tracking", "easyprivacy", "filter list"],
    "Built in",
  ),
  e(
    "browser-list-ubo-privacy",
    "uBlock Origin privacy",
    "browser-blocklists",
    "Browser · Filter lists",
    ["ublock", "trackers", "tracking links", "privacy", "filter list"],
    "Built in",
  ),
  e(
    "browser-list-ubo-badware",
    "uBlock Origin badware",
    "browser-blocklists",
    "Browser · Filter lists",
    ["scam", "malware", "phishing", "security", "ublock", "filter list"],
    "Built in",
  ),
  e(
    "browser-list-ubo-unbreak",
    "uBlock Origin unbreak",
    "browser-blocklists",
    "Browser · Filter lists",
    ["broken sites", "fixes", "unbreak", "ublock", "filter list"],
    "Built in",
  ),
  e(
    "browser-list-ubo-quick-fixes",
    "uBlock Origin quick fixes",
    "browser-blocklists",
    "Browser · Filter lists",
    ["quick fixes", "broken sites", "ublock", "filter list"],
    "Built in",
  ),
  e(
    "browser-list-maglev-fixes",
    "Maglev fixes",
    "browser-blocklists",
    "Browser · Filter lists",
    ["maglev fixes", "one tap", "google sign in", "open in app", "app banner", "pop-ups", "filter list"],
    "Built in",
  ),
  e(
    "browser-list-hagezi-pro",
    "HaGeZi Pro: trackers and telemetry",
    "browser-blocklists",
    "Browser · Filter lists",
    ["hagezi", "dns", "telemetry", "trackers", "domain list", "filter list"],
    "Built in",
  ),
  e(
    "browser-list-stevenblack",
    "StevenBlack hosts",
    "browser-blocklists",
    "Browser · Filter lists",
    ["hosts", "stevenblack", "malware", "ads", "filter list"],
    "Built in",
  ),
  e(
    "browser-group-malware",
    "Malware",
    "browser-blocklists",
    "Browser · Filter lists",
    ["urlhaus", "online malicious url blocklist", "phishing", "scam", "malicious", "filter list"],
    "Malware",
  ),
  e(
    "browser-group-multipurpose",
    "Multipurpose",
    "browser-blocklists",
    "Browser · Filter lists",
    ["peter lowe", "ad and tracking server list", "dan pollock", "hosts", "filter list"],
    "Multipurpose",
  ),
  e(
    "browser-group-annoyances",
    "Annoyances",
    "browser-blocklists",
    "Browser · Filter lists",
    ["cookie notices", "cookie banners", "consent", "social widgets", "pop-up overlays", "filter list"],
    "Annoyances",
  ),
  e(
    "browser-list-regions",
    "Regions",
    "browser-blocklists",
    "Browser · Filter lists",
    ["regional", "language", "country", "indianlist", "easylist germany", "filter list"],
    "Regions",
  ),
  e(
    "browser-add-list",
    "Add list address",
    "browser-blocklists",
    "Browser · Filter lists",
    ["block list", "hosts", "domain list", "custom list", "url", "https", "filter"],
    "Built in",
  ),
  e(
    "browser-update-list",
    "Update now",
    "browser-blocklists",
    "Browser · Filter lists",
    ["block list", "filter lists", "refresh", "fetch", "download", "update lists"],
  ),
  e(
    "browser-allowed-ads",
    "Allowed sites",
    "browser-blocking",
    "Browser · Ads and pop-ups",
    ["allow", "whitelist", "ads", "exception", "blocking off", "sites allowed to show ads", "turn off blocking"],
    "Ads",
  ),
  e(
    "browser-engine-duckduckgo",
    "DuckDuckGo",
    "browser-general",
    "Browser · General",
    [
      "search engine",
      "search",
      "default",
      "ddg",
      "private",
      "change search engine",
    ],
    "Search engine",
  ),
  e(
    "browser-add-search-engine",
    "Add search engine",
    "browser-general",
    "Browser · General",
    ["custom search engine", "add search engine", "searxng", "kagi", "own search engine", "search address", "custom search", "other search engine"],
    "Search engine",
  ),
  e(
    "browser-engine-google",
    "Google",
    "browser-general",
    "Browser · General",
    ["search engine", "search", "default", "change search engine"],
    "Search engine",
  ),
  e(
    "browser-engine-bing",
    "Bing",
    "browser-general",
    "Browser · General",
    ["search engine", "search", "default", "microsoft", "change search engine"],
    "Search engine",
  ),
  e(
    "browser-engine-brave",
    "Brave",
    "browser-general",
    "Browser · General",
    ["search engine", "search", "default", "change search engine"],
    "Search engine",
  ),
  e(
    "browser-open-links",
    "Open links from other apps",
    "browser-general",
    "Browser · General",
    ["open with", "default browser", "browser app", "links", "open links", "other apps", "chooser", "1dm", "download manager", "make default", "make maglev open links", "links open in maglev", "open links in maglev"],
    "Links from other apps",
    { lead: ["open with", "default browser"] },
  ),
  e(
    "browser-desktop-site",
    "Desktop site by default",
    "browser-general",
    "Browser · General",
    [
    "desktop",
    "mobile",
    "user agent",
    "site",
    "pc",
    "request",
    "desktop mode",
    "mode",
  ],
    "Pages",
  ),
  e(
    "browser-text-size",
    "Text size",
    "browser-general",
    "Browser · General",
    [
    "zoom",
    "font",
    "larger",
    "smaller",
    "size",
    "percent",
    "big",
    "small",
  ],
    "Text size",
  ),
  e(
    "browser-popups-ask",
    "Ask me",
    "browser-blocking",
    "Browser · Ads and pop-ups",
    [
      "pop-up",
      "popup",
      "redirect",
      "window",
      "block",
      "ask",
    ],
    "Pop-ups and redirects",
  ),
  e(
    "browser-popups-block",
    "Always block",
    "browser-blocking",
    "Browser · Ads and pop-ups",
    [
      "pop-up",
      "popup",
      "redirect",
      "window",
      "block",
      "block without asking",
    ],
    "Pop-ups and redirects",
  ),
  e(
    "browser-popups-allow",
    "Always allow",
    "browser-blocking",
    "Browser · Ads and pop-ups",
    [
      "pop-up",
      "popup",
      "redirect",
      "window",
      "open",
      "allow",
    ],
    "Pop-ups and redirects",
  ),
  e(
    "browser-site-list",
    "Sites with their own setting",
    "browser-blocking",
    "Browser · Ads and pop-ups",
    [
      "pop-up",
      "popup",
      "redirect",
      "allow",
      "exception",
      "automatic redirects",
      "site settings",
      "redirect block list",
    ],
    "Pop-ups and redirects",
  ),
  e(
    "browser-redirect-toggle",
    "Block automatic redirects",
    "browser-site-list",
    "Browser · Sites with their own setting",
    ["block redirects", "automatic jumps", "site settings"],
  ),
  e(
    "browser-site-redirect-destination",
    "Add destination",
    "browser-site-list",
    "Browser · Sites with their own setting",
    ["allow redirect", "redirect exceptions", "allowed redirect destinations", "saved destinations", "saved destination", "allowed destinations"],
  ),
  e(
    "browser-site-popup-control",
    "Pop-ups",
    "browser-site-list",
    "Browser · Sites with their own setting",
    ["pop-up exception", "allow popups", "block popups"],
  ),
  e(
    "browser-redirect-add-site",
    "Add site",
    "browser-site-list",
    "Browser · Sites with their own setting",
    ["redirect", "block redirects", "website", "domain", "host"],
  ),
  e(
    "browser-clear-data",
    "Clear browsing data",
    "browser-privacy",
    "Browser · Privacy and site data",
    [
      "cookies",
      "cache",
      "history",
      "clear",
      "sign out",
      "site data",
      "privacy",
    ],
    "Cookies and site data", { lead: ["clear cookies"] },
  ),
  e(
    "browser-private-browsing",
    "Private browsing",
    "browser-privacy",
    "Browser · Privacy and site data",
    [
      "private",
      "incognito",
      "history",
      "cookies",
      "tabs",
      "don't save",
      "dont save",
      "open tabs",
      "forget",
      "clear on leave",
      "private mode",
      "private window",
      "no history",
    ],
    "History", { lead: ["incognito"] },
  ),
  e(
    "browser-keep-private-site-choices",
    "Keep pop-up and ad choices from private tabs",
    "browser-privacy",
    "Browser · Privacy and site data",
    [
      "private",
      "incognito",
      "pop-ups",
      "popups",
      "ads",
      "site settings",
      "allowed sites",
      "blocked sites",
      "forget",
      "remember",
      "private pop-ups",
      "forget site settings",
      "private tab ads",
      "site choices",
      "keep site choices from private tabs",
    ],
    "History",
  ),
  e(
    "browser-save-history",
    "Save history",
    "browser-privacy",
    "Browser · Privacy and site data",
    [
      "history",
      "record",
      "pages",
      "log",
      "browsing",
    ],
    "History",
  ),
  e(
    "browser-suggest-history",
    "Suggest from history",
    "browser-privacy",
    "Browser · Privacy and site data",
    [
    "history",
    "suggestions",
    "autocomplete",
    "address bar",
    "type",
  ],
    "History",
  ),
  e(
    "browser-clear-on-close",
    "Clear history when Maglev closes",
    "browser-privacy",
    "Browser · Privacy and site data",
    [
      "history",
      "close",
      "exit",
      "clear",
      "privacy",
      "auto",
      "delete",
      "delete history",
      "app",
      "when app closes",
    ],
    "History",
  ),
  e(
    "browser-open-bookmarks",
    "Bookmarks",
    "browser",
    "Browser",
    [
    "bookmark",
    "bookmarks",
    "saved pages",
    "favourites",
    "favorites",
    "star",
    "start page",
  ],
    "Your pages",
  ),
  e(
    "browser-import-bookmarks",
    "Import bookmarks",
    "browser",
    "Browser",
    ["import", "bookmarks", "chrome", "firefox", "safari", "brave", "edge", "html", "transfer", "move", "bookmarks.html", "favorites", "favourites", "zip"],
    "Your pages",
  ),
  e(
    "browser-export-bookmarks",
    "Export bookmarks",
    "browser",
    "Browser",
    ["export", "bookmarks", "backup", "save", "html", "transfer", "move", "chrome", "firefox", "safari", "favorites", "favourites"],
    "Your pages",
  ),
  e(
    "browser-open-history",
    "History",
    "browser",
    "Browser",
    [
    "history",
    "pages",
    "visited",
    "log",
  ],
    "Your pages",
  ),
  e(
    "browser-clear-history",
    "Clear history",
    "browser-privacy",
    "Browser · Privacy and site data",
    [
    "history",
    "delete",
    "remove",
    "erase",
  ],
    "History",
  ),

  // Auto-download (feeds)
  e(
    "feeds-auto",
    "Download new items automatically",
    "feeds",
    "Auto-download",
    [
      "feeds",
      "rss",
      "background",
      "auto",
      "check",
      "torrents",
      "automatic",
      "new episodes",
      "episodes",
      "new items",
    ],
  ),
  e(
    "feeds-interval",
    "Check every",
    "feeds",
    "Auto-download",
    [
    "interval",
    "minutes",
    "how often",
    "frequency",
    "schedule",
    "timer",
  ],
  ),
  e(
    "feeds-add-rule",
    "Add rule",
    "feeds",
    "Auto-download",
    [
    "rule",
    "filter",
    "match",
    "include",
    "new rule",
  ],
    "Rules",
  ),
  e(
    "feeds-check-now",
    "Check now",
    "feeds",
    "Auto-download",
    [
    "refresh",
    "run",
    "recheck",
    "feeds",
  ],
    "Status",
  ),
  e(
    "feeds-open",
    "Open Feeds",
    "feeds",
    "Auto-download",
    [
    "feeds",
    "rss",
    "follow",
    "tab",
  ],
    "Rules",
  ),

  // Network
  e(
    "network-wifi-only",
    "Wi-Fi only",
    "network",
    "Network",
    [
    "wifi",
    "wlan",
    "wireless",
    "mobile data",
    "cellular",
    "data",
    "metered",
    "network",
    "pause",
    "download",
    "downloads",
    "download over wifi",
    "save data",
  ],
    undefined,
    { lead: ["stop using data"] },
  ),
  e(
    "network-share-mobile",
    "Share on mobile data",
    "network",
    "Network",
    [
    "seed",
    "upload",
    "mobile data",
    "cellular",
    "wifi",
    "data",
    "sharing",
    "torrents",
    "4g",
    "5g",
    "lte",
    "share on 4g",
    "seed on mobile data",
  ],
    undefined,
    { lead: ["cellular"] },
  ),
  e(
    "network-vpn-only",
    "Only download over a VPN",
    "network",
    "Network",
    [
    "vpn",
    "privacy",
    "tunnel",
    "secure",
    "network",
  ],
  ),
  e(
    "speed-boost",
    "Boost mode",
    "speed",
    "Speed and sharing",
    [
    "boost",
    "boost mode",
    "speed up",
    "faster",
    "wifi and mobile data",
    "both networks",
    "combine",
    "dual",
    "bonding",
    "download booster",
    "use mobile data",
    "mobile data",
    "unlimited data",
    "slow download",
    "why is my download slow",
    "slow",
    "cost",
    "does it cost money",
    "data usage",
    "cellular",
  ],
    "Boost",
  ),
  e(
    "speed-boost-limit",
    "Mobile data limit",
    "speed",
    "Speed and sharing",
    [
    "data cap",
    "limit",
    "mobile data",
    "cellular",
    "per day",
    "per month",
    "used",
    "unlimited",
    "unlimited data",
    "unlimited plan",
    "how much data",
    "data plan",
    "no limit",
    "no cap",
  ],
    "Boost mode",
  ),
  e(
    "speed-boost-period",
    "Count data used",
    "speed",
    "Speed and sharing",
    [
    "per day",
    "per month",
    "daily",
    "monthly",
    "reset",
    "mobile data used",
  ],
    "Boost mode",
  ),
  e(
    "speed-boost-month-start",
    "Month starts on",
    "speed",
    "Speed and sharing",
    [
    "billing day",
    "plan renews",
    "month start",
    "reset day",
    "mobile data",
  ],
    "Boost mode",
  ),
  e(
    "speed-boost-charging",
    "Only while charging",
    "speed",
    "Speed and sharing",
    [
    "charger",
    "plugged in",
    "battery",
    "boost",
  ],
    "Boost mode",
  ),
  e(
    "network-ssid-enable",
    "Only on these networks",
    "network",
    "Network",
    [
    "wifi",
    "wi-fi",
    "ssid",
    "network name",
    "allow list",
    "whitelist",
    "location",
    "home",
    "home wifi",
    "home network",
  ],
  ),
  e(
    "network-ssid-add",
    "Add network name",
    "network",
    "Network",
    [
    "wifi",
    "wi-fi",
    "ssid",
    "network name",
    "add",
    "home",
    "home wifi",
  ],
  ),
  e(
    "network-advanced",
    "Advanced",
    "network",
    "Network",
    ["advanced", "port", "proxy", "dht", "upnp", "blocklist", "torrent", "peers"],
  ),
  e(
    "network-port",
    "Incoming port",
    "network-advanced",
    "Advanced network",
    [
      "port",
      "listening",
      "firewall",
      "peers",
      "connection",
    ],
    "Connection", { lead: ["port"] },
  ),
  e(
    "network-upnp",
    "UPnP",
    "network-advanced",
    "Advanced network",
    [
    "router",
    "port",
    "forward",
    "open port",
    "firewall",
    "upnp",
    "port forwarding",
  ],
    "Connection",
  ),
  e(
    "network-dht",
    "DHT",
    "network-advanced",
    "Advanced network",
    [
    "peers",
    "trackers",
    "distributed",
    "find peers",
    "torrent",
  ],
    "Connection",
  ),
  e(
    "network-lsd",
    "Local peer discovery",
    "network-advanced",
    "Advanced network",
    [
    "lan",
    "wifi",
    "wi-fi",
    "local",
    "peers",
    "discovery",
  ],
    "Connection",
  ),
  e(
    "network-proxy-enable",
    "SOCKS5 proxy",
    "network-advanced",
    "Advanced network",
    [
    "proxy",
    "socks",
    "socks5",
    "tunnel",
    "vpn",
  ],
    "Proxy",
  ),
  e(
    "network-proxy-host",
    "Host",
    "network-advanced",
    "Advanced network",
    [
    "proxy",
    "socks",
    "address",
    "ip",
    "server",
    "hostname",
  ],
    "Proxy",
  ),
  e(
    "network-proxy-port",
    "Port",
    "network-advanced",
    "Advanced network",
    [
    "proxy",
    "socks",
    "number",
  ],
    "Proxy",
  ),
  e(
    "network-proxy-user",
    "Username",
    "network-advanced",
    "Advanced network",
    [
    "proxy",
    "socks",
    "login",
    "user",
    "account",
  ],
    "Proxy",
  ),
  e(
    "network-proxy-pass",
    "Password",
    "network-advanced",
    "Advanced network",
    [
    "proxy",
    "socks",
    "login",
    "secret",
    "pass",
  ],
    "Proxy",
  ),
  e(
    "network-encryption",
    "Encrypt peer connections",
    "network-advanced",
    "Advanced network",
    [
      "encryption",
      "encrypt",
      "obfuscate",
      "scramble",
      "provider",
      "isp",
      "throttle",
      "require",
      "peers",
      "encrypt torrents",
      "encrypted",
      "what is encryption",
      "protocol encryption",
      "hide torrents",
      "private",
    ],
    "Encryption",
  ),
  e(
    "network-ip-blocklist",
    "Block bad addresses",
    "network-advanced",
    "Advanced network",
    [
      "ip filter",
      "blocklist",
      "block list",
      "peers",
      "firewall",
      "ip",
      "file",
      "block listed ips",
      "bad ips",
    ],
    "IP blocklist",
  ),

  // Notifications
  e(
    "notifications-finished",
    "Finished-download alerts",
    "notifications",
    "Notifications",
    [
      "alerts",
      "notify",
      "sound",
      "banner",
      "complete",
      "done",
      "finished",
      "downloads",
      "notifs",
      "notifications",
      "vibrate",
      "vibration",
      "silent",
      "mute",
      "ringtone",
      "alert sound",
    ],
    // "Downloads in notifications" has the word in its title; the shorthand still means the alerts first.
    undefined, { lead: ["notifs"] },
  ),
  e(
    "notifications-progress",
    "Live progress in status bar",
    "notifications",
    "Notifications",
    [
      "progress",
      "status bar",
      "ongoing",
      "persistent",
      "download progress",
      "live",
      "notifs",
      "notifications",
      "background",
      "in the background",
      "running in background",
    ],
    undefined, { lead: ["background"] },
  ),
  e(
    "notifications-downloads",
    "How downloads look in notifications",
    "notifications",
    "Notifications",
    [
      "downloads in notifications",
      "one summary",
      "one per download",
      "each download",
      "grouped",
      "shade",
      "progress",
      "calm",
      "many notifications",
    ],
    undefined,
  ),
  e(
    "notifications-big-own",
    "Own notification for big downloads",
    "notifications",
    "Notifications",
    ["big", "large", "1 GB", "own notification", "follow", "separate"],
    undefined,
  ),

  // Power
  e(
    "power-charging-only",
    "Charging only",
    "power",
    "Power",
    [
      "battery",
      "charging",
      "plug",
      "power",
      "charger",
      "wall",
      "plugged in",
    ],
    undefined,
  ),
  e(
    "video-sites-keep-working",
    "Keep video sites working",
    "video-sites",
    "Video sites",
    [
      "youtube",
      "yt-dlp",
      "ytdlp",
      "video sites",
      "update",
      "automatic",
      "daily",
      "instagram",
      "x",
      "twitter",
    ],
    "Keeping video sites working",
  ),
  e(
    "video-sites-update-mobile",
    "Update on mobile data",
    "video-sites",
    "Video sites",
    [
      "youtube",
      "yt-dlp",
      "video sites",
      "update",
      "cellular",
      "metered",
      "data",
      "mobile",
    ],
    "Keeping video sites working",
  ),
  e(
    "video-sites-helper",
    "Video site helper",
    "video-sites",
    "Video sites",
    [
      "youtube",
      "yt-dlp",
      "ytdlp",
      "video sites",
      "update",
      "version",
      "check now",
      "refused",
      "instagram",
      "x",
      "twitter",
      "video site reader",
      "reader",
      "helper",
    ],
    "Keeping video sites working",
  ),
  e(
    "video-sites-python-runtime",
    "Python runtime",
    "video-sites",
    "Video sites",
    ["python", "embedded python", "runtime", "diagnostic", "interpreter"],
    "Python runtime diagnostic",
  ),
  e(
    "video-sites-streamlink-runtime",
    "Streamlink runtime",
    "video-sites",
    "Video sites",
    ["streamlink", "runtime", "installed version", "package", "dependencies", "live streaming"],
    "Streamlink",
  ),
  e(
    "video-sites-native-compatibility",
    "Native dependency compatibility",
    "video-sites",
    "Video sites",
    ["native imports", "lxml", "pycryptodome", "cffi", "python extensions", "abi"],
    "Streamlink",
  ),
  e(
    "video-sites-local-hls-playback",
    "Local HLS playback",
    "video-sites",
    "Video sites",
    ["hls", "playlist", "stream", "playback", "smoke test", "segments"],
    "Streamlink",
  ),
  e(
    "downloads-close-when-done",
    "Close when done",
    "downloads",
    "Adding and finishing",
    [
    "exit",
    "quit",
    "shut down",
    "battery",
    "stop",
    "finish",
  ],
    "When downloads finish",
  ),
  e(
    "downloads-resume-restart",
    "Resume after restart",
    "downloads",
    "Adding and finishing",
    [
    "restart",
    "reboot",
    "continue",
    "startup",
    "resume",
  ],
    "When downloads finish",
  ),
  e(
    "power-pause-below",
    "Pause below",
    "power",
    "Power",
    [
    "battery",
    "cutoff",
    "low battery",
    "percent",
    "power",
    "threshold",
  ],
  ),

  // Scheduling
  e(
    "scheduling-use",
    "Use a schedule",
    "scheduling",
    "Scheduling",
    [
    "timer",
    "time",
    "times",
    "pause",
    "slow",
    "set times",
    "automatic",
    "schedule",
    "downloads",
    "timetable",
    "time of day",
  ],
  ),
  e(
    "scheduling-night",
    "Only download at night",
    "scheduling",
    "Scheduling",
    [
    "night",
    "time",
    "sleep",
    "evening",
    "morning",
    "pause daytime",
    "preset",
  ],
  ),
  e(
    "scheduling-add-rule",
    "Add rule",
    "scheduling",
    "Scheduling",
    [
    "rule",
    "time",
    "limit",
    "pause",
    "new rule",
    "speed",
  ],
    "Rules",
  ),

  // Search sources
  e(
    "search-adult",
    "Show adult sources",
    "search-providers",
    "Search sources",
    [
      "adult",
      "nsfw",
      "18+",
      "explicit",
      "porn",
      "sources",
      "hide",
      "adult sites",
      "porn sites",
      "block",
    ],
    "What sources to show",
  ),
  e(
    "search-adult-in-all",
    "Include adult results in All",
    "search-providers",
    "Search sources",
    ["adult", "nsfw", "porn", "18+", "explicit", "all", "mixed", "chip", "results"],
    "What sources to show",
  ),
  e(
    "search-warn-unsafe",
    "Warn about risky sources",
    "search-providers",
    "Search sources",
    [
      "warning",
      "unsafe",
      "malware",
      "virus",
      "fake",
      "harmful",
      "safety",
      "risky",
    ],
    "What sources to show",
  ),
  e(
    "search-clear-checks",
    "Clear robot-check passes",
    "search-providers",
    "Search sources",
    [
      "cloudflare",
      "captcha",
      "check",
      "clearance",
      "site",
      "i'm not a robot",
      "not a robot",
      "robot",
      "passes",
      "clear site checks",
    ],
    "What sources to show",
  ),
  e(
    "search-wait-slow",
    "Wait for slow sources",
    "search-providers",
    "Search sources",
    ["timeout", "slow", "seconds", "wait", "time", "delay", "speed"],
    "How search behaves",
  ),
  e(
    "search-results-per-source",
    "Results per source",
    "search-providers",
    "Search sources",
    [
      "limit",
      "count",
      "how many",
      "number",
      "results",
      "max",
      "per site",
      "per source",
    ],
    "How search behaves",
  ),
  e(
    "search-trusted-uploaders",
    "Trusted uploaders only",
    "search-providers",
    "Search sources",
    [
      "trusted",
      "vip",
      "fake",
      "malware",
      "pirate bay",
      "tpb",
      "safe",
      "uploader",
    ],
    "How search behaves",
  ),
  e(
    "search-hide-dead",
    "Hide dead torrents",
    "search-providers",
    "Search sources",
    [
      "seeds",
      "seeders",
      "dead",
      "no seeders",
      "unseeded",
      "results",
      "empty",
      "filter",
    ],
    "How search behaves",
  ),
  e(
    "search-category",
    "Show sources for",
    "search-providers",
    "Search sources",
    [
      "category",
      "movies",
      "tv",
      "anime",
      "music",
      "apps",
      "filter",
      "type",
      "only movies",
      "only",
    ],
    "Show sources for",
  ),
  e(
    "search-name-lines",
    "Result name lines",
    "search-providers",
    "Search sources",
    [
      "name",
      "title",
      "lines",
      "wrap",
      "filename",
      "results",
      "list",
      "compact",
      "two lines",
      "cut off",
      "cut",
      "truncated",
    ],
    "Results",
  ),
  e(
    "search-jackett",
    "Connect Jackett or Prowlarr",
    "search-providers",
    "Search sources",
    [
      "jackett",
      "prowlarr",
      "torznab",
      "indexer",
      "api key",
      "private tracker",
      "own server",
      "tracker",
    ],
    "Your own indexer",
  ),

  // Speed & queue
  e(
    "speed-download-limit",
    "Download limit",
    "speed",
    "Speed and sharing",
    [
      "bandwidth",
      "throttle",
      "cap",
      "limit",
      "speed",
      "download speed",
      "kbps",
      "mbps",
      "slow down",
    ],
    "Speed",
  ),
  e(
    "speed-upload-limit",
    "Upload limit",
    "speed",
    "Speed and sharing",
    [
      "bandwidth",
      "throttle",
      "cap",
      "limit",
      "speed",
      "upload speed",
      "seed",
      "share",
      "kbps",
      "mbps",
    ],
    "Speed",
  ),
  e(
    "speed-connections",
    "Connections per torrent",
    "speed",
    "Speed and sharing",
    [
    "peers",
    "threads",
    "connections",
    "speed",
    "parallel",
    "per torrent",
    "more",
    "more connections",
  ],
    "Speed",
  ),
  e(
    "speed-active-downloads",
    "Active downloads",
    "speed",
    "Speed and sharing",
    [
      "queue",
      "at a time",
      "concurrent",
      "simultaneous",
      "max",
      "parallel",
      "downloads",
      "at once",
      "downloads at once",
    ],
    "Queue", { lead: ["how many at once"] },
  ),
  e(
    "speed-peer-timeout",
    "Give up on a stuck torrent after",
    "speed",
    "Speed and sharing",
    [
      "timeout",
      "peers",
      "stalled",
      "stuck",
      "waiting",
      "no one sharing",
      "never starts",
      "give up",
      "queue",
      "stop waiting for peers after",
      "stop waiting",
    ],
    "Queue",
  ),
  e(
    "speed-sharing-at-once",
    "Sharing at once",
    "speed",
    "Speed and sharing",
    [
    "queue",
    "seeding",
    "seed",
    "upload",
    "share",
    "at a time",
    "concurrent",
  ],
    "Queue",
  ),
  e(
    "speed-stop-when-done",
    "Stop when done",
    "speed",
    "Speed and sharing",
    [
      "seeding",
      "seed",
      "share",
      "sharing",
      "upload",
      "ratio",
      "stop seeding",
      "no seeding",
      "don't seed",
      "stop sharing",
      "stop uploading when done",
      "stop after download",
      "finished",
    ],
    "Queue", { lead: ["stop when done", "stop seeding", "no seeding"] },
  ),
  e(
    "speed-upload-until-shared",
    "Share until I have uploaded N× the size",
    "speed",
    "Speed and sharing",
    [
      "ratio",
      "seed ratio",
      "share ratio",
      "upload",
      "seeding",
      "share",
      "stop seeding",
      "stop uploading when done",
      "upload until shared",
    ],
    "Queue",
  ),
  e(
    "speed-share-for",
    "Share for at most",
    "speed",
    "Speed and sharing",
    [
      "seed time",
      "seeding",
      "hours",
      "minutes",
      "upload",
      "time",
      "stop sharing",
      "stop seeding",
      "stop uploading",
    ],
    "Queue", { lead: ["stop sharing","stop uploading"] },
  ),

  // Storage
  e(
    "storage-folder",
    "Download folder",
    "storage",
    "Storage",
    [
      "folder",
      "location",
      "sd card",
      "path",
      "directory",
      "save",
      "where",
      "storage",
      "default folder",
    ],
    undefined, { lead: ["folder","where do downloads go"] },
  ),
  e(
    "storage-change",
    "Change folder",
    "storage",
    "Storage",
    [
    "folder",
    "location",
    "sd card",
    "path",
    "directory",
    "pick",
    "choose",
    "browse",
    "where",
    "files",
    "where files go",
    "move downloads",
  ],
  ),
  e(
    "storage-default",
    "Use default folder",
    "storage",
    "Storage",
    [
    "folder",
    "location",
    "reset",
    "default",
    "path",
  ],
  ),
  e(
    "storage-sort-by-type",
    "Sort by type",
    "storage",
    "Storage",
    [
      "subfolders",
      "folders",
      "sort",
      "organize",
      "organise",
      "categories",
      "type",
      "videos folder",
      "music folder",
      "documents",
      "apps",
      "archives",
      "1dm",
      "adm",
      "subfolder",
      "folder",
      "videos",
      "music",
      "images",
      "other",
      "sort downloads",
      "sort files",
      "organise files",
      "organize files",
      "organise downloads",
      "organize downloads",
      "sort my downloads",
      "file types",
      "tidy",
      "auto folders",
    ],
    undefined,
  ),
  e(
    "storage-type-folders",
    "Type folders",
    "storage",
    "Storage",
    [
      "rename folder",
      "folders",
      "type folders",
      "sort by type",
      "videos",
      "music",
      "documents",
      "archives",
      "apps",
      "images",
      "other",
      "rename",
      "subfolder",
      "music folder",
      "videos folder",
      "rename videos",
      "folder names",
    ],
    "Type folders",
  ),
  e(
    "downloads-add-without-asking",
    "Add without asking",
    "downloads",
    "Adding and finishing",
    [
    "magnet",
    "torrent",
    "share",
    "quick add",
    "confirm",
    "skip",
    "shared links",
    "file links",
  ],
    "Adding downloads",
  ),

  // Watches
  e(
    "watch-risky-sources",
    "Download from risky sources",
    "watch",
    "Watches",
    [
    "risky",
    "unsafe",
    "malware",
    "fake",
    "pirate bay",
    "notification",
    "download button",
    "watch",
  ],
  ),
  e(
    "watch-mobile-data",
    "Use mobile data",
    "watch",
    "Watches",
    [
    "wifi",
    "wi-fi",
    "cellular",
    "data",
    "metered",
    "check",
    "watch",
  ],
  ),
  e(
    "watch-interval",
    "Check every",
    "watch",
    "Watches",
    [
    "interval",
    "hours",
    "how often",
    "frequency",
    "watch",
    "timer",
  ],
  ),
  e(
    "watch-list",
    "Watches",
    "watch",
    "Watches",
    [
    "watch",
    "titles",
    "new copies",
    "notify",
    "alerts",
    "search",
    "new episodes",
    "episodes",
  ],
  ),
  e(
    "storage-hide-gallery",
    "Hide from gallery",
    "storage",
    "Storage",
    ["photos", "gallery", "video", "media", "pictures", "scan", "hide", "apps"],
  ),
  e(
    "downloads-offer-links",
    "Offer to download copied links",
    "downloads",
    "Adding and finishing",
    ["clipboard", "copied", "copy", "paste", "links", "magnet", "share", "ask"],
    "Adding downloads",
  ),
  e(
    "downloads-parts",
    "Parts per download",
    "downloads",
    "Adding and finishing",
    ["parts", "threads", "split", "segments", "connections", "faster", "speed", "link"],
    "Link downloads",
  ),
  e(
    "downloads-stream-chunks",
    "Video stream chunks at once",
    "downloads",
    "Adding and finishing",
    ["stream", "chunks", "segments", "hls", "dash", "video", "faster", "speed", "memory", "parallel"],
    "Link downloads",
  ),
  e(
    "downloads-retry",
    "Retry failed downloads",
    "downloads",
    "Adding and finishing",
    [
      "retry",
      "again",
      "failed",
      "fail",
      "tries",
      "attempts",
      "error",
      "auto retry",
      "custom",
      "minutes",
      "wait",
    ],
    "Link downloads",
  ),
  e(
    "downloads-keep-trying",
    "Keep trying",
    "downloads",
    "Adding and finishing",
    ["retry", "keep", "tries", "forever", "stop", "no peers", "after 3 tries"],
    "Link downloads",
  ),
  e(
    "licenses-read",
    "Read the license",
    "licenses",
    "Licenses",
    [
    "licence",
    "license",
    "gpl",
    "terms",
    "legal",
    "copyright",
  ],
  ),
  e(
    "licenses-built-with",
    "Built with",
    "licenses",
    "Licenses",
    [
    "libraries",
    "packages",
    "credits",
    "dependencies",
    "open source",
    "software",
  ],
  ),
  e(
    "about-website",
    "Website",
    "about",
    "About",
    ["website", "homepage", "site", "web", "link"],
  ),
  e(
    "about-privacy",
    "Privacy policy",
    "about",
    "About",
    ["privacy", "data", "policy", "tracking"],
  ),
  e(
    "about-open-source-licence",
    "Open-source license",
    "about",
    "About",
    [
    "licence",
    "license",
    "gpl",
    "gpl-3.0",
    "legal",
    "open source",
  ],
  ),
  e(
    "about-source-code",
    "Source code on GitHub",
    "about",
    "About",
    [
    "github",
    "code",
    "repo",
    "source",
    "open source",
  ],
  ),
  e(
    "whats-new-latest",
    "Release notes",
    "whats-new",
    "Release notes",
    [
    "what's new",
    "whats new",
    "changelog",
    "release notes",
    "changes",
    "new",
    "version",
    "update",
  ],
  ),

  // Swipe, file icons, tab swipe, stats backup, crash report, rule editor
  e(
    "appearance-swipe-actions",
    "Swipe to pause or remove",
    "interface",
    "Appearance",
    ["swipe", "gesture", "slide", "pause", "resume", "remove", "delete", "transfers", "downloads", "list"],
  ),
  e(
    "appearance-vibration",
    "Vibration",
    "interface",
    "Appearance",
    ["vibration", "haptic", "haptics", "buzz", "vibrate", "feedback"],
  ),
  e(
    "appearance-file-icons",
    "Show file type icons in Transfers",
    "interface",
    "Appearance",
    ["file icon", "file type", "icon", "icons", "media", "video", "audio", "kind of file", "transfers", "downloads"],
  ),
  e(
    "browser-links-in-group",
    "Open links in this group",
    "browser-general",
    "Browser · General",
    ["tab groups", "group", "groups", "links", "new tab", "tabs", "browser"],
    "Tabs",
  ),
  e(
    "browser-dark-pages",
    "Dark pages",
    "browser-general",
    "Browser · General",
    ["dark", "night", "pages", "websites", "theme", "dark mode", "darken", "browser"],
    "Pages",
  ),
  e(
    "browser-start-frequent",
    "Show often visited sites",
    "browser-start",
    "Browser · Start page",
    ["start page", "frequent", "often visited", "most visited", "top sites", "history", "tiles", "home"],
    "On a blank tab",
  ),
  e(
    "browser-start-bookmarks",
    "Show bookmarks",
    "browser-start",
    "Browser · Start page",
    ["start page", "bookmarks", "saved pages", "tiles", "favourites", "favorites", "home"],
    "On a blank tab",
  ),
  e(
    "browser-block-lists",
    "Filter lists",
    "browser-blocking",
    "Browser · Ads and pop-ups",
    ["block list", "blocklist", "filter lists", "easylist", "ublock", "hosts", "trackers", "lists", "update", "filter"],
    "Ads",
  ),
  e(
    "browser-hide-small",
    "Hide small files in Find videos",
    "browser-more",
    "Browser · Found files and security",
    [
      "hide small",
      "small files",
      "videos",
      "find videos",
      "found files",
      "audio",
      "images",
      "icons",
      "tray",
      "size",
    ],
    "Found files",
  ),
  e(
    "video-sites-share-action",
    "When you share a link",
    "video-sites",
    "Video sites",
    [
      "share",
      "quick card",
      "skip card",
      "download right away",
      "one tap",
      "instant",
      "without asking",
      "share sheet",
      "share link",
      "snaptube",
    ],
    undefined,
  ),
  e(
    "video-sites-type",
    "Save as",
    "video-sites",
    "Video sites",
    [
      "video",
      "audio",
      "music",
      "sound only",
      "m4a",
      "default",
      "quick card",
      "youtube",
      "mp3",
      "download saves",
      "music only",
      "save as mp3",
      "video or audio",
      "podcast",
      "extract audio",
    ],
    undefined,
  ),
  e(
    "video-sites-audio-quality",
    "Audio quality",
    "video-sites",
    "Video sites",
    [
      "sound",
      "sound quality",
      "music",
      "song",
      "songs",
      "bitrate",
      "kbps",
      "160 kbps",
      "128 kbps",
      "96 kbps",
      "64 kbps",
      "best audio",
      "smallest",
      "audio",
      "podcast",
      "mp3 quality",
      "youtube music",
      "quality",
    ],
    undefined, { lead: ["audio quality", "sound quality", "mp3 quality"] },
  ),
  e(
    "video-sites-audio-format",
    "Audio format",
    "video-sites",
    "Video sites",
    [
      "format",
      "best quality",
      "highest quality",
      "best audio",
      "sound",
      "music",
      "song",
      "songs",
      "mp3",
      "opus",
      "m4a",
      "aac",
      "original",
      "webm",
      "ogg",
      "audio",
      "save as mp3",
      "convert",
      "podcast",
    ],
    undefined, { lead: ["mp3", "format", "audio format", "opus", "m4a"] },
  ),
  e(
    "video-sites-mp3-bitrate",
    "MP3 bitrate",
    "video-sites",
    "Video sites",
    [
      "mp3",
      "bitrate",
      "kbps",
      "320",
      "256",
      "192",
      "128",
      "96",
      "variable",
      "vbr",
      "cbr",
      "sound",
      "music",
      "song",
      "audio",
      "quality",
    ],
    undefined, { lead: ["mp3 bitrate", "bitrate"] },
  ),
  e(
    "video-sites-lyrics",
    "Lyrics",
    "video-sites",
    "Video sites",
    [
      "lyrics",
      "song lyrics",
      "words",
      "lrc",
      "synced lyrics",
      "karaoke",
      "music",
      "song",
      "songs",
      "mp3",
      "musicolet",
      "lrclib",
      "privacy",
      "what is sent",
    ],
    undefined, { lead: ["lyrics", "lrc"] },
  ),
  e(
    "video-sites-quality",
    "Video quality",
    "video-sites",
    "Video sites",
    [
      "quality",
      "resolution",
      "2160p",
      "4k",
      "1440p",
      "1080p",
      "720p",
      "480p",
      "360p",
      "hd",
      "stream",
      "streams",
      "ask",
      "video links",
      "youtube",
      "default quality",
      "ask each time",
      "always ask",
      "best quality",
      "highest quality",
      "preferred quality",
      "max quality",
      "high definition",
      "full hd",
      "ultra hd",
      "8k",
    ],
    undefined, { lead: ["always ask", "ask each time", "best quality"] },
  ),
  e(
    "video-sites-sound-language",
    "Sound language",
    "video-sites",
    "Video sites",
    [
      "dub",
      "dubbed",
      "original",
      "language",
      "phone language",
      "audio track",
      "youtube",
      "anime",
      "japanese",
      "subtitles or dub",
    ],
    undefined,
  ),
  e(
    "video-sites-embed",
    "Put subtitles, cover and chapters in the video",
    "video-sites",
    "Video sites",
    [
      "embed",
      "embed subtitles",
      "soft subtitles",
      "subtitle track",
      "captions",
      "cover",
      "thumbnail",
      "artwork",
      "chapters",
      "metadata",
      "tags",
      "title",
      "description",
      "inside the file",
      "mp4",
    ],
    undefined, { lead: ["embed", "chapters", "metadata"] },
  ),
  e(
    "video-sites-playlist-folders",
    "Playlists get their own folder",
    "video-sites",
    "Video sites",
    ["playlist", "album", "folder", "subfolder", "own folder", "youtube playlist", "jiosaavn", "music album", "organize", "group"],
    undefined,
  ),
  e(
    "video-sites-playlist-numbering",
    "Number files in playlist order",
    "video-sites",
    "Video sites",
    ["playlist", "album", "number", "numbered", "order", "track number", "01", "file names", "sort by position"],
    undefined,
  ),
  e(
    "video-sites-sign-in",
    "Sites that use your account",
    "video-sites",
    "Video sites",
    [
      "sign in",
      "signed in",
      "login",
      "log in",
      "account",
      "cookies",
      "private video",
      "age restricted",
      "age-restricted",
      "age",
      "members",
      "members-only",
      "bot",
      "confirm",
      "youtube",
      "instagram",
      "sign out",
      "log out",
      "logout",
      "remove account",
      "stop using my account",
      "not a bot",
      "verify you are human",
      "login required",
      "facebook",
      "x",
      "twitter",
    ],
    undefined, { lead: ["sign in","sign out","log out","logout"] },
  ),
  e(
    "video-sites-sign-in-add",
    "Add a site",
    "video-sites-sign-in",
    "Sites that use your account",
    [
      "sign in",
      "login",
      "account",
      "site",
      "add",
      "youtube.com",
      "new site",
      "another site",
    ],
    undefined,
  ),
  e(
    "video-sites-sign-in-other",
    "Use a cookies file",
    "video-sites-sign-in",
    "Sites that use your account",
    [
      "cookies",
      "cookies.txt",
      "cookies file",
      "netscape",
      "export",
      "computer",
      "desktop",
      "browser add-on",
      "extension",
      "file",
      "import",
      "replace",
      "remove",
      "log in",
      "cookie file",
      "chrome",
      "firefox",
      "import cookies file",
      "other ways to sign in",
      "other ways",
    ],
    undefined,
  ),
  e(
    "browser-block-cookies",
    "Block cookies from other sites",
    "browser-privacy",
    "Browser · Privacy and site data",
    [
      "cookies",
      "third-party",
      "third party",
      "tracking",
      "tracker",
      "track",
      "follow",
      "privacy",
      "cross-site",
      "other sites",
    ],
    "Cookies and site data", { lead: ["cookies"] },
  ),
  e(
    "browser-gpc",
    "Ask sites not to sell or share my data",
    "browser-privacy",
    "Browser · Privacy and site data",
    [
      "global privacy control",
      "gpc",
      "do not sell",
      "do not share",
      "sec-gpc",
      "ccpa",
      "privacy signal",
      "tracking",
      "privacy",
      "data",
    ],
    "Cookies and site data",
  ),
  e(
    "browser-https-first",
    "Try https first",
    "browser-more",
    "Browser · Found files and security",
    [
      "https",
      "secure",
      "ssl",
      "http",
      "tls",
      "encrypted",
      "padlock",
      "security",
      "upgrade",
    ],
    "Security",
  ),
  e(
    "browser-hub-general",
    "General",
    "browser",
    "Browser",
    ["search engine", "text size", "zoom", "dark pages", "desktop site", "tab groups", "settings"],
    "Browsing",
  ),
  e(
    "browser-hub-start",
    "Start page",
    "browser",
    "Browser",
    ["home", "new tab", "frequent", "bookmarks", "recent", "tiles"],
    "Browsing",
  ),
  e(
    "browser-hub-privacy",
    "Privacy and site data",
    "browser",
    "Browser",
    ["privacy", "history", "cookies", "clear", "incognito", "site data", "private"],
    "Privacy and safety",
  ),
  e(
    "browser-hub-blocking",
    "Ads and pop-ups",
    "browser",
    "Browser",
    [
      "adblock",
      "pop-ups",
      "popups",
      "block lists",
      "trackers",
      "redirects",
      "blocking",
    ],
    "Privacy and safety",
  ),
  e(
    "browser-hub-more",
    "Found files and security",
    "browser",
    "Browser",
    [
      "https",
      "secure",
      "ssl",
      "http",
      "advanced",
      "hide small",
      "small files",
      "found files",
      "find videos",
    ],
    "More",
  ),
  // Site lists (list screens with a search field; the rows that open them are indexed on Blocking).
  e(
    "browser-ad-sites-search",
    "Search sites",
    "browser-ad-sites",
    "Browser · Allowed sites",
    ["sites", "find site", "filter", "host", "domain", "allowed"],
  ),
  e(
    "browser-blocking-this-site",
    "Blocking on this site",
    "browser-ad-sites",
    "Browser · Allowed sites",
    ["site", "turn off", "allow ads", "this site", "per site", "exception", "reload without blocking", "broken page"],
  ),
  e(
    "browser-site-rules-search",
    "Search sites",
    "browser-site-list",
    "Browser · Sites with their own setting",
    ["sites", "find site", "filter", "host", "domain", "allowed"],
  ),
  e(
    "browser-blocked-popups-search",
    "Search sites",
    "browser-blocked-popups",
    "Browser · Blocked pop-ups",
    ["sites", "find site", "filter", "host", "domain", "blocked", "links", "url"],
  ),
  e(
    "browser-popups-blocked",
    "Blocked pop-ups",
    "browser-blocking",
    "Browser · Ads and pop-ups",
    [
      "pop-up",
      "popup",
      "blocked",
      "remember",
      "log",
      "unblock",
      "always block",
      "block list",
      "allow instead",
      "clear log",
      "forget",
      "stop blocking",
    ],
    "Pop-ups and redirects",
  ),
  e(
    "backup-include-stats",
    "Include stats",
    "backup",
    "Backup and restore",
    ["backup", "export", "stats", "statistics", "history", "downloaded", "names", "save"],
  ),
  e(
    "backup-part-stats",
    "Stats",
    "backup",
    "Backup and restore",
    ["restore", "stats", "statistics", "history", "backup"],
    "What to restore",
  ),
  e(
    "about-copy-crash-report",
    "Copy crash report",
    "about",
    "About",
    ["crash", "error", "log", "report", "bug", "copy", "problem"],
  ),
  e(
    "feeds-rule-skip-episodes",
    "Skip episodes I already have",
    "feeds",
    "Auto-download",
    ["episodes", "new only", "duplicates", "already have", "rule", "tv", "series"],
    "Rules",
  ),
  e(
    "feeds-rule-start-paused",
    "Start paused",
    "feeds",
    "Auto-download",
    ["paused", "wait", "resume", "rule", "added torrents", "manual"],
    "Rules",
  ),
  e(
    "feeds-rule-enabled",
    "Rule is on",
    "feeds",
    "Auto-download",
    ["rule", "enable", "disable", "on", "off", "turn off rule"],
    "Rules",
  ),
  e(
    "stats-open",
    "Stats",
    "stats",
    "Stats",
    [
      "statistics",
      "downloads by day",
      "city",
      "chart",
      "graph",
      "usage",
      "how much did i download",
    ],
    "App", { lead: ["stats","statistics"], route: "/stats" },
  ),
  e(
    "stats-forget",
    "Forget Stats history",
    "stats",
    "Stats",
    ["forget stats", "delete stats", "clear stats", "stats history", "privacy", "what stats keeps"],
    "App", { route: "/stats?sheet=menu" },
  ),
  e(
    "stats-year-ticket",
    "Year in review",
    "stats",
    "Stats",
    ["year in review", "wrapped", "ticket", "year card", "share stats"],
    "App", { route: "/stats?section=records" },
  ),
  // Stats opens the card while it is offered (1 December to 31 January, Keep stats on). Out of season the link lands on
  // Stats → Records, which says when the card arrives (or that stats are off), so the result is never a dead end.
  e(
    "stats-share-card",
    "Share year card",
    "stats",
    "Stats",
    ["share card", "year card", "wrapped", "year in review", "share stats", "share image", "ticket", "recap"],
    "App", { route: "/stats?sheet=ticket" },
  ),
  e(
    "stats-keep",
    "Keep stats",
    "stats",
    "Stats",
    ["turn off stats", "stop stats", "disable stats", "stats off", "turn on stats", "record", "tracking", "privacy", "history"],
    "App", { route: "/stats?sheet=menu" },
  ),
  e(
    "settings-stop-maglev",
    "Stop Maglev",
    "settings",
    "Settings",
    ["stop", "shut down", "shutdown", "quit", "exit", "close", "kill", "turn off", "stop the app", "stop app", "force stop", "end", "stop everything", "stop downloads", "stop running in background"],
    undefined,
    { route: "/settings" },
  ),
  e(
    "video-sites-page",
    "Video sites",
    "video-sites",
    "Video sites",
    [
      "youtube",
      "instagram",
      "tiktok",
      "download videos",
      "video downloader",
      "video links",
    ],
    undefined,
  ),
];

/** What the search box can reach. */
export const SETTINGS_INDEX: SettingEntry[] = ALL_SETTINGS;

const MAX_RESULTS = 30;

/**
 * Concept groups for query words. A query word that belongs to a group also matches any other member of that
 * group: "cellular" finds "Share on mobile data", "plugged" finds "Charging only". Expansion applies to query words
 * only, never to the index. Typos are not expanded. Keep groups to general concepts, never to one fixture query.
 */
export const SYNONYM_GROUPS: string[][] = [
  ["cellular", "mobile", "data", "4g", "5g", "lte"],
  ["wifi", "wlan", "wireless"],
  ["battery", "charging", "charge", "plugged", "plug", "power"],
  ["reboot", "restart", "startup", "boot", "start"],
  ["ads", "ad", "adverts", "popups", "pop-ups"],
  ["web", "website", "websites", "page", "pages", "browser", "site"],
  ["big", "bigger", "large", "size", "text", "zoom"],
  ["hot", "heat", "temperature", "battery", "power"],
  ["night", "nighttime", "overnight", "schedule"],
  ["speed", "fast", "slow", "bandwidth", "bw", "throttle", "limit"],
  ["share", "seed", "seeding", "upload"],
  ["adult", "nsfw", "porn", "18"],
  ["folder", "location", "path", "directory", "storage", "sd"],
  ["notifications", "notifs", "alerts"],
  ["theme", "dark", "light", "oled", "colour", "color", "accent"],
  ["ai", "assistant", "chat", "model"],
];

/**
 * Filler words that carry no meaning for a setting search. "stop" and "use" are dropped too,
 * because no setting is titled that way. "change", "only", "off" and "night" stay: they name things.
 */
const STOP_WORDS = new Set([
  "a", "after", "an", "and", "any", "are", "at", "be", "by", "can", "do", "does", "for", "from", "get",
  "how", "i", "in", "is", "it", "make", "many", "me", "my", "of", "on", "over", "please", "set", "stop",
  "the", "this", "that", "to", "too", "turn", "use", "using", "want", "when", "will", "with", "you",
]);

/**
 * Words that say little on their own ("sort downloads", "best quality", "language app"). In a two-word query with one
 * of them, the other word alone is enough to qualify an entry; an entry that matches both still ranks first.
 */
const WEAK_WORDS = new Set([
  "app", "always", "best", "download", "downloads", "each", "file", "files", "option", "options", "setting", "settings", "time",
]);

/** Lowercase and drop every character that is not a letter or digit, so "Wi-Fi", "wi fi" and "wifi" match alike. */
function norm(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9À-￿]/g, "");
}

/** Consonant pair left by a suffix ("plugg" -> "plug"). l, s, f and z keep their pair ("call", "pass"). */
function collapseDouble(s: string): string {
  const last = s[s.length - 1];
  if (s.length >= 2 && last === s[s.length - 2] && !"aeioulsfz".includes(last)) {
    return s.slice(0, -1);
  }
  return s;
}

/**
 * Light stemming, applied to query words and index words alike. Strips -ies (to -y), -ing, -ed, -es after a
 * sibilant, -er and -s, only when the stem keeps 4 or more letters. A final "e" is then dropped from stems over
 * 4 letters, so "share", "shared" and "sharing" all become "shar".
 */
export function stem(raw: string): string {
  const w = raw;
  let s = w;
  if (w.endsWith("ies") && w.length - 3 >= 4) s = `${w.slice(0, -3)}y`;
  else if (w.endsWith("ing") && w.length - 3 >= 4) s = collapseDouble(w.slice(0, -3));
  else if (w.endsWith("ed") && w.length - 2 >= 4) s = collapseDouble(w.slice(0, -2));
  else if (w.endsWith("er") && w.length - 2 >= 4) s = collapseDouble(w.slice(0, -2));
  else if (/(s|x|z|ch|sh)es$/.test(w) && w.length - 2 >= 4) s = w.slice(0, -2);
  else if (w.endsWith("s") && !w.endsWith("ss") && w.length - 1 >= 4) s = w.slice(0, -1);
  return s.length > 4 && s.endsWith("e") ? s.slice(0, -1) : s;
}

/** Stem -> stems of the other members of every group that contains it. Built once. */
const SYNONYMS = new Map<string, Set<string>>();
for (const group of SYNONYM_GROUPS) {
  const forms = group.map((g) => stem(norm(g)));
  for (const f of forms) {
    const set = SYNONYMS.get(f) ?? new Set<string>();
    for (const other of forms) if (other !== f) set.add(other);
    SYNONYMS.set(f, set);
  }
}

/** A field split into stemmed words. `flat` is the words joined, so a long word can match across a hyphen. */
interface Part {
  words: string[];
  flat: string;
}

function partOf(text: string): Part {
  const words = text
    .toLowerCase()
    .split(/\s+/)
    .map(norm)
    .filter(Boolean)
    .map(stem);
  return { words, flat: words.join("") };
}

interface Fields {
  title: Part;
  keywords: Part[];
  /** Section and page name. Never fuzzy-matched. */
  place: Part;
  /** Title and keyword words of 3+ letters, the only words a typo can match. */
  tokens: string[];
  /** Title words of 3+ letters. A typo that hits one ranks above a typo that only hits a keyword. */
  titleTokens: string[];
}

const fieldCache = new WeakMap<SettingEntry, Fields>();

function fieldsOf(entry: SettingEntry): Fields {
  let f = fieldCache.get(entry);
  if (!f) {
    const title = partOf(entry.title);
    const keywords = entry.keywords.map(partOf);
    const place = partOf(`${entry.section ?? ""} ${entry.pageTitle}`);
    const tokens = [title, ...keywords]
      .flatMap((p) => p.words)
      .filter((t) => t.length >= 3);
    f = { title, keywords, place, tokens, titleTokens: title.words.filter((t) => t.length >= 3) };
    fieldCache.set(entry, f);
  }
  return f;
}

/** True when a stemmed query word occurs in a field. Words over 3 letters match anywhere; shorter ones match a word start. */
function partMatch(part: Part, q: string): boolean {
  if (q.length > 3) return part.flat.includes(q);
  return part.words.some((w) => w.startsWith(q));
}

/** Optimal string alignment distance: insertions, deletions, substitutions and adjacent swaps. */
function editDistance(a: string, b: string): number {
  const d: number[][] = [];
  for (let i = 0; i <= a.length; i++) d[i] = [i];
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[a.length][b.length];
}

/**
 * Typo rule on stems. Words of 7+ letters may be 2 edits from a title or keyword word, 4-6 letters 1 edit.
 * A 3-letter word matches a 4-letter word when deleting one letter from that word gives it ("wfi" -> "wifi").
 */
function typoMatch(q: string, token: string): boolean {
  const max = q.length >= 7 ? 2 : q.length >= 4 ? 1 : 0;
  if (max > 0) return editDistance(q, token) <= max;
  if (q.length === 3 && token.length === 4) {
    for (let i = 0; i < token.length; i++) {
      if (token.slice(0, i) + token.slice(i + 1) === q) return true;
    }
  }
  return false;
}

/**
 * Where one stemmed word matches directly: 0 title starts with it, 1 title contains it, 2 keyword,
 * 3 section or page. -1 when it does not match.
 */
function directTier(f: Fields, q: string): number {
  if (f.title.flat.startsWith(q)) return 0;
  if (partMatch(f.title, q)) return 1;
  if (f.keywords.some((k) => partMatch(k, q))) return 2;
  if (partMatch(f.place, q)) return 3;
  return -1;
}

/**
 * Where a synonym (a member of the query word's group) matches. Short members must equal a whole word, so "ad"
 * finds "Ad blocking" but not "Add rule". A synonym never ranks above a direct keyword match (tier 2), so a word
 * typed as itself always outranks the same word found only through its group.
 */
function memberTier(f: Fields, m: string): number {
  if (m.length <= 3) {
    if (f.title.words.includes(m) || f.keywords.some((k) => k.words.includes(m))) return 2.5;
    if (f.place.words.includes(m)) return 3.5;
    return -1;
  }
  const t = directTier(f, m);
  return t < 0 ? -1 : Math.max(t + 0.5, 2.5);
}

/**
 * Best tier of one query word against an entry, or -1. Tiers: 0 title start, 1 title contains, 2 keyword,
 * 3 section or page, 4 typo, and +0.5 for a synonym. With `expand`, the word's concept group is tried too.
 */
function wordTier(f: Fields, raw: string, expand: boolean): number {
  const q = stem(raw);
  let best = directTier(f, q);
  if (best < 0 && f.titleTokens.some((t) => typoMatch(q, t))) best = 4;
  else if (best < 0 && f.tokens.some((t) => typoMatch(q, t))) best = 4.5;
  if (expand) {
    for (const m of SYNONYMS.get(q) ?? []) {
      const t = memberTier(f, m);
      if (t >= 0 && (best < 0 || t < best)) best = t;
    }
  }
  return best;
}

interface Score {
  /** Query words that matched the entry. More is better. */
  matched: number;
  /** Matched words at title level (tier 0 or 1, synonyms included). More is better. */
  titleHits: number;
  /** Worst tier among the matched words. Lower is better. */
  worst: number;
  /** 0 the title is the query, 1 the title starts with it, 2 otherwise. Lower is better. */
  exact: number;
  /** 1 when the entry is pinned first for this exact query (its `lead` list). */
  lead: number;
  titleLength: number;
  order: number;
}

function better(a: Score, b: Score): boolean {
  if (a.lead !== b.lead) return a.lead > b.lead;
  if (a.matched !== b.matched) return a.matched > b.matched;
  if (a.titleHits !== b.titleHits) return a.titleHits > b.titleHits;
  if (a.exact !== b.exact) return a.exact < b.exact;
  if (a.worst !== b.worst) return a.worst < b.worst;
  if (a.titleLength !== b.titleLength) return a.titleLength < b.titleLength;
  return a.order < b.order;
}

/**
 * Settings whose title, keywords, section or page match the query.
 *
 * Filler words are dropped first (a query made only of filler words keeps its words). Words of 1-2 letters are
 * ignored unless they are the whole query. Each remaining word matches when it hits the entry directly, through its
 * synonym group, or as a typo. Soft AND: an entry qualifies when it matches at least ceil(words / 2) of them (and at
 * least one), so a single-word query must match that word. The whole query with spaces removed is also tried ("wi fi").
 *
 * A two-word query with a weak word ("sort downloads") needs only the other word. An entry can pin itself first for a
 * whole query with `lead`.
 *
 * Ranking: a pinned entry, then more matched words, then more matched words at title level, then a title that is
 * the query or starts with it, then the better worst match (title > keyword > section or page > synonym and typo),
 * then the shorter title, then index order. At most 30.
 */
export function searchSettings(
  query: string,
  index: SettingEntry[] = SETTINGS_INDEX,
): SettingEntry[] {
  const spaced = query.toLowerCase().trim();
  if (!spaced) return [];
  const all = spaced.split(/\s+/).map(norm).filter(Boolean);
  if (all.length === 0) return [];
  const kept = all.filter((w) => !STOP_WORDS.has(w));
  const content = kept.length > 0 ? kept : all;
  const matchable =
    content.length === 1
      ? content
      : content.filter((w) => w.length >= 3 || /\d/.test(w));
  const strong = matchable.filter((w) => !WEAK_WORDS.has(w));
  const relaxed = matchable.length === 2 && strong.length === 1;
  const need =
    matchable.length === 2 ? (relaxed ? 1 : 2) : Math.max(1, Math.ceil(matchable.length / 2));
  const joined = norm(spaced);
  const queryFlat = partOf(spaced).flat;

  const scored: { entry: SettingEntry; score: Score }[] = [];
  index.forEach((entry, order) => {
    const f = fieldsOf(entry);
    const titleLength = norm(entry.title).length;
    const exact = f.title.flat === queryFlat ? 0 : f.title.flat.startsWith(queryFlat) ? 1 : 2;
    const lead = entry.lead?.some((l) => norm(l) === joined) ? 1 : 0;
    let best: Score | null = null;

    if (matchable.length > 0) {
      let matched = 0;
      let titleHits = 0;
      let worst = -1;
      let strongHit = false;
      for (const word of matchable) {
        const tier = wordTier(f, word, true);
        if (tier < 0) continue;
        matched++;
        if (!WEAK_WORDS.has(word)) strongHit = true;
        if (tier <= 1) titleHits++;
        worst = Math.max(worst, tier);
      }
      if (matched >= need && (!relaxed || strongHit)) best = { matched, titleHits, worst, exact, lead, titleLength, order };
    }

    if (all.length > 1) {
      const tier = wordTier(f, joined, false);
      if (tier >= 0) {
        const candidate: Score = {
          matched: all.length,
          titleHits: tier <= 1 ? all.length : 0,
          worst: tier,
          exact,
          lead,
          titleLength,
          order,
        };
        if (!best || better(candidate, best)) best = candidate;
      }
    }

    if (!best && lead) best = { matched: all.length, titleHits: 0, worst: 0, exact, lead, titleLength, order };
    if (best) scored.push({ entry, score: best });
  });

  scored.sort((a, b) =>
    better(a.score, b.score) ? -1 : better(b.score, a.score) ? 1 : 0,
  );
  return scored.slice(0, MAX_RESULTS).map((s) => s.entry);
}
