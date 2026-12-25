import { Platform, requireOptionalNativeModule } from 'expo-modules-core';
import type {
  ActiveBlock,
  AddDebridOptions,
  AddTorrentOptions,
  DebridAccount,
  DebridAccountState,
  DebridCheck,
  DebridConnectStart,
  DebridConnectState,
  DebridJob,
  DebridJobAction,
  DebridService,
  Detail,
  DownloadOptions,
  ExistingAnswer,
  TakeOverStart,
  StreamProbe,
  DownloadSnapshot,
  EngineErrorCode,
  EngineResult,
  ResumeResult,
  ResumeAllResult,
  EngineStatus,
  FeedAutomationConfig,
  FeedAutomationStatus,
  FileHealthEntry,
  FilePriorityEntry,
  FreeSpace,
  NetworkChangeEvent,
  NetworkState,
  BoostStatus,
  HealthTag,
  ResolveFilesAction,
  ExistingFiles,
  TorrentExport,
  TrackersAdded,
  GovernanceConfig,
  SubtitleHashResult,
  SubtitleSaveResult,
  SubtitleZipEntry,
  BlocklistState,
  EffectiveConfig,
  MaglevEngineApi,
  Metadata,
  MoveTarget,
  NativeConfig,
  NativePermissionStatus,
  NotificationActionEvent,
  PickFolderResult,
  ResolveActivity,
  ScheduleConfig,
  ScheduleStatus,
  Snapshot,
  SortPreviewRequest,
  SortPreviewResult,
  StorageStatus,
  PlaybackSupport,
  TelemetryEvent,
  TorrentCompletedEvent,
  TorrentLimits,
  UrlProbe,
  Unsubscribe,
  InstallSource,
  UpdateProgressEvent,
  UpdateNetwork,
  UpdateResultEvent,
  UpdateScheduleConfig,
  BackgroundRelease,
  UpdateCheck,
  VideoQueueRequest,
  LinkQueueRequest,
  SignInMode,
  SignInUse,
  VideoSitePeek,
  SignInStatus,
  SignInSite,
  CookiesFileInfo,
  VideoQueue,
  VideoJob,
  PythonRuntimeProbeResult,
  StreamlinkRuntimeProbeResult,
  StreamlinkNativeImportProbeResult,
  StreamlinkSmokeTestResult,
  StreamlinkLiveTestResult,
  StreamlinkLiveResolveResult,
} from './MaglevEngine.types.ts';
import { subtitleError } from './MaglevEngine.types.ts';
import type { MaglevSettings } from './MaglevSettings.types.ts';
import { ipFilter } from './MaglevIpFilter.ts';
import { settingsStore } from './MaglevSettingsStore.ts';
import { camelizeKeys, snakeizeKeys } from './snapshotMapping.ts';
import { restartReasons, toGovernance, toNativeConfig } from './toNativeConfig.ts';

/**
 * Thin typed wrapper over the Expo native module `MaglevEngine`.
 *
 * Engine selection:
 * - Android with the native module present: native engine.
 * - Module missing or init returns ENGINE_UNAVAILABLE: simulator in `__DEV__` and on web (with a warning);
 *   in a release build there is NO fallback and `engineStatus` becomes `{ kind: 'unavailable' }`.
 */

const SIMULATOR_ALLOWED = __DEV__ || Platform.OS === 'web';

/** Returns the simulator only where allowed. Never reachable in a release build on a device. */
function simulatorIfAllowed(): MaglevEngineApi | null {
  // A literal require inside a branch Metro folds to `false` in release (__DEV__ and process.env.EXPO_OS are both
  // inlined per platform), so the mock engine never reaches the release bundle. Do not hoist it to an import.
  if (__DEV__ || process.env.EXPO_OS === 'web') {
    const { mockEngine } = require('./MaglevMockEngine.ts') as typeof import('./MaglevMockEngine.ts');
    return mockEngine;
  }
  return null;
}

let NativeModule: any = null;
try {
  NativeModule = Platform.OS === 'android' ? requireOptionalNativeModule('MaglevEngine') : null;
} catch {
  NativeModule = null;
}

/**
 * Kotlin still names the engine's own text `message`. It is moved to `debugMessage` here, once, so no screen can read
 * it by habit: words on screen come from `code` (see `utils/videoSites.ts` and `constants/copy.ts`).
 */
function withDebugMessage<T>(res: T): T {
  const r = res as any;
  if (r && typeof r === 'object' && r.ok === false && typeof r.message === 'string') {
    const { message, ...rest } = r;
    return { ...rest, debugMessage: message } as T;
  }
  return res;
}

const VIDEO_SITES_OFF = "Video sites aren't available in this build.";

const unavailable = (message: string, code: EngineErrorCode = 'ENGINE_UNAVAILABLE'): EngineResult<any> => ({
  ok: false,
  code,
  debugMessage: message,
});

/**
 * The module answers the saved config plus `restart_pending` and `blocklist`. The config keeps
 * snake_case; the two new fields are exposed as `restartPending` and `blocklist: { state, rules }`. A missing or odd
 * `blocklist` reads as off; a missing `restart_pending` as false.
 */
export function toEffectiveConfig(snake: Record<string, unknown>): EngineResult<EffectiveConfig> {
  const { restart_pending, blocklist, ...config } = snake;
  const b = (blocklist ?? {}) as { state?: unknown; rules?: unknown };
  const state: BlocklistState = b.state === 'on' || b.state === 'unreadable' ? b.state : 'off';
  const rules = typeof b.rules === 'number' && b.rules > 0 ? Math.floor(b.rules) : 0;
  return {
    ...(config as unknown as NativeConfig),
    ok: true,
    restartPending: restart_pending === true,
    blocklist: { state, rules },
  } as EngineResult<EffectiveConfig>;
}

type StateListener = () => void;

const BLOCK_TAGS: ReadonlySet<string> = new Set([
  'wifi_only', 'battery', 'charging_only', 'network_unvalidated', 'vpn_required', 'offline', 'schedule', 'storage_full', 'seed_metered',
]);

/** Keeps only entries with a known tag and a numeric `sinceMs`. Input is already camelized or still raw. */
function cleanBlocks(raw: unknown): ActiveBlock[] {
  if (!Array.isArray(raw)) return [];
  const out: ActiveBlock[] = [];
  for (const item of camelizeKeys<unknown[]>(raw)) {
    const b = item as Partial<ActiveBlock> | null;
    if (!b || typeof b.tag !== 'string' || !BLOCK_TAGS.has(b.tag)) continue;
    out.push({ ...b, tag: b.tag, sinceMs: typeof b.sinceMs === 'number' ? b.sinceMs : 0 } as ActiveBlock);
  }
  return out;
}

/**
 * Every bridge method that reaches the native module is in exactly one group.
 *
 * USER_ACTION_METHODS change engine state because the user asked. Only these restart a stopped engine: when one
 * answers NOT_INITIALIZED the bridge starts the engine once with the last config and retries once. This is what
 * lets an add work after the notification "Shut down".
 *
 * READ_METHODS (reads, polling, config pushes, pickers, opening or sharing files) return their NOT_INITIALIZED
 * failure untouched, so a poll between "Shut down" and the activity closing cannot undo the shutdown. The UI's
 * "engine stopped" notice with Start engine (restart()) handles that failure.
 *
 * A new bridge method must be added to one of the two lists (grep `this.route(`).
 */
const USER_ACTION_METHODS: readonly string[] = [
  // Add flow (a paste, share, search or feed add, including the preflight lookups)
  'addTorrent', 'addDownload', 'resolveMetadata', 'probeUrl', 'probeStream',
  // Torrents
  'pause', 'resume', 'resumeAnyway', 'recheck', 'pauseAll', 'resumeAll', 'delete',
  'setIncludedFiles', 'setFilePriorities', 'removeFiles', 'resolveFiles', 'takeOverFiles', 'takeOverDownload', 'cancelTakeOver', 'setHealth', 'scanFileHealth',
  'reannounce', 'addTrackers', 'removeTracker', 'moveStorage',
  // Limits
  'setGlobalLimits', 'setTorrentLimits', 'setTorrentStopWhenDone', 'setDownloadLimits',
  // Link downloads
  'pauseDownload', 'stopLiveRecording', 'resumeDownload', 'resumeDownloadAnyway', 'resolveExistingDownload', 'retryDownload', 'removeDownload',
  'allowLanHost', 'refreshDownloadUrl',
  // Debrid: sign-in, lookups and everything that changes a job
  'debridConnectStart', 'debridConnectPoll', 'debridSaveKey', 'debridCheck', 'addDebridTorrent', 'debridJobAction',
  'debridChooseFiles', 'debridToTorrent', 'debridRefreshLink',
  // Feeds: "Check now" adds torrents
  'runFeedCheckNow',
];
export const READ_METHODS: readonly string[] = [
  'shutdown', 'stopMaglev', 'restartEngine', 'cancelResolve', 'getResolveActivity', 'listTorrents', 'getDetail', 'fileHealth', 'exportTorrent',
  'shareExportedTorrent', 'shareViewPng', 'getFreeSpace', 'applyConfig', 'getEffectiveConfig', 'exportDebugLog', 'shareDebugLog', 'getPieceBitfield', 'streamUrl',
  'version', 'sortPreview', 'pickDownloadFolder', 'useDefaultDownloadFolder', 'pickFolder', 'getPlaybackSupport', 'getStorageStatus', 'openFile', 'shareFile',
  'openFolder', 'openOldFolder', 'openDefaultFolder', 'openDownloadFolder', 'openDownload', 'shareDownload', 'getActiveBlocks', 'getNetworkState', 'setFollowed', 'getFollowed',
  'getBoostStatus', 'boostStop', 'resetBoostCount',
  'openStream', 'setSchedule', 'getScheduleStatus', 'setFeedAutomation', 'getFeedAutomationStatus', 'setGovernance',
  // Debrid: account reads, and the calls that only forget or cancel
  'debridAccounts', 'debridConnectCancel', 'debridDisconnect', 'debridRefreshAccount',
];
const RESTART_ON_NOT_INITIALIZED: ReadonlySet<string> = new Set(USER_ACTION_METHODS);

type VideoSitePrefs = Required<Pick<GovernanceConfig, 'videoQuality' | 'videoType' | 'soundLanguage' | 'audioQuality' | 'audioFormat' | 'mp3Bitrate' | 'lyrics' | 'shareAction' | 'embedInVideo'>>;

export class MaglevEngineBridge implements MaglevEngineApi {
  private impl: MaglevEngineApi | null = null;
  private usingNative = false;
  private status: EngineStatus = { kind: 'starting', message: 'Starting…' };
  private started = false;
  private startPromise: Promise<EngineStatus> | null = null;
  /** Set by expectStart(): a start is about to be requested. Calls wait for it. Settled when start() is called. */
  private startExpected: { promise: Promise<void>; release: () => void } | null = null;
  /** How long a call waits for a start that is in flight or expected (the 15 s safety net of app/_layout.tsx). */
  public static startWaitMs = 15_000;
  private lastConfig: NativeConfig | null = null;
  private restartNeeded = false;
  private warning: string | null = null;
  private lastSettings: MaglevSettings | null = null;
  /** The Video sites defaults (kept with the browser's prefs), sent with every governance push. */
  private videoPrefs: VideoSitePrefs | null = null;
  private downloadParts: number | null = null;
  private streamChunks: number | null = null;
  private stateListeners = new Set<StateListener>();

  private telemetryListeners = new Set<(e: TelemetryEvent) => void>();
  private completedListeners = new Set<(e: TorrentCompletedEvent) => void>();
  private actionListeners = new Set<(e: NotificationActionEvent) => void>();
  private storageListeners = new Set<(e: StorageStatus) => void>();
  private blocksListeners = new Set<(blocks: ActiveBlock[]) => void>();
  private networkListeners = new Set<(e: NetworkChangeEvent) => void>();
  /** Held only while someone listens, so the native side watches the network only then. */
  private networkSub: { remove(): void } | null = null;
  private detach: Unsubscribe[] = [];

  // ---- state surface for the UI ------------------------------------------------

  public get engineStatus(): EngineStatus {
    return this.status;
  }

  /** True when a changed setting (port, dht, upnp, proxy) only applies after an app restart. */
  public get restartRequired(): boolean {
    return this.restartNeeded;
  }

  /** True when the real native engine is serving calls. False for the simulator or when unavailable. */
  public isNativeMode(): boolean {
    return this.usingNative;
  }

  /** Set when init fell back to the last persisted or default config because the supplied one was invalid. */
  public get configWarning(): string | null {
    return this.warning;
  }

  public subscribeState(listener: StateListener): Unsubscribe {
    this.stateListeners.add(listener);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  private setState(patch: { status?: EngineStatus; restartNeeded?: boolean }): void {
    if (patch.status) this.status = patch.status;
    if (patch.restartNeeded !== undefined) this.restartNeeded = patch.restartNeeded;
    this.stateListeners.forEach((l) => l());
  }

  // ---- lifecycle ---------------------------------------------------------------

  /**
   * Starts the engine with the persisted settings and pushes governance and limits.
   * Idempotent: later calls return the first outcome.
   */
  public start(settings: MaglevSettings): Promise<EngineStatus> {
    this.lastSettings = settings;
    this.startExpected?.release();
    if (!this.startPromise) {
      this.startPromise = (async () => {
        const config = toNativeConfig(settings);
        const res = await this.init(config);
        if (res.ok) {
          await this.pushGovernanceAndLimits(settings, config);
          // Settings may have changed while init was in flight.
          if (this.lastSettings && this.lastSettings !== settings) await this.applySettings(this.lastSettings);
        } else {
          this.startPromise = null; // allow a retry after failure
        }
        return this.status;
      })();
    }
    return this.startPromise;
  }

  /**
   * Tells the bridge a start() is coming (the provider defers it one frame after the first paint, and child
   * screens mount before it). Engine calls made meanwhile wait for that start instead of failing with
   * "Engine not started", for at most `startWaitMs`. Without this (or a start) calls still fail fast.
   */
  public expectStart(): void {
    if (this.started || this.startPromise || this.startExpected) return;
    let release!: () => void;
    const promise = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.startExpected = { promise, release };
  }

  /** Waits for an in-flight or expected start, up to `startWaitMs`. Returns at once when there is none. */
  private async awaitStart(): Promise<void> {
    if (this.usingNative || this.impl) return;
    const gate = this.startPromise ?? this.startExpected?.promise ?? null;
    if (!gate) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, MaglevEngineBridge.startWaitMs);
    });
    const settled = (async () => {
      await gate;
      if (this.startPromise) await this.startPromise;
    })().catch(() => {});
    await Promise.race([settled, timeout]);
    if (timer) clearTimeout(timer);
  }

  /** Re-attempts engine start with the latest settings after a failure. No-op while ready. */
  public async retry(settings?: MaglevSettings): Promise<EngineStatus> {
    if (this.started) return this.status;
    this.startPromise = null;
    this.setState({ status: { kind: 'starting', message: 'Starting…' } });
    const s = settings ?? this.lastSettings;
    if (!s) return this.status;
    return this.start(s);
  }

  /** Re-applies settings after a change: config, governance and global limits. */
  public async applySettings(settings: MaglevSettings): Promise<void> {
    this.lastSettings = settings;
    if (!this.started) return;
    const config = toNativeConfig(settings);
    const prev = this.lastConfig;
    const res = await this.applyConfig(config);
    if (res.ok && (res.restartRequired || (prev && restartReasons(prev, config).length > 0))) {
      this.setState({ restartNeeded: true });
    }
    await this.pushGovernanceAndLimits(settings, config);
  }

  private async pushGovernanceAndLimits(settings: MaglevSettings, config: NativeConfig): Promise<void> {
    await this.setGovernance(this.withVideoQuality(toGovernance(settings)));
    await this.setGlobalLimits(config.download_limit_bps, config.upload_limit_bps);
  }

  public async init(config: NativeConfig): Promise<EngineResult> {
    this.lastConfig = config;
    if (NativeModule) {
      const res = await this.callNative<EngineResult>('init', config);
      if (res.ok) {
        const w = (res as { configWarning?: unknown }).configWarning;
        this.warning = typeof w === 'string' && w ? w : null;
        this.bind(null, true);
        return this.markReady('Native engine running.', false);
      }
      if (res.code !== 'ENGINE_UNAVAILABLE') {
        this.setState({ status: { kind: 'unavailable', message: res.debugMessage, code: res.code } });
        return res;
      }
      return this.fallbackOrFail(res.debugMessage, config);
    }
    return this.fallbackOrFail("The downloader isn't installed in this build.", config);
  }

  private async fallbackOrFail(reason: string, config: NativeConfig): Promise<EngineResult> {
    const sim = simulatorIfAllowed();
    if (sim) {
      console.warn(`[Maglev] ${reason} Falling back to the simulator engine.`);
      this.bind(sim, false);
      await sim.init(config);
      return this.markReady('Simulator engine (no real transfers).', true);
    }
    this.impl = null;
    this.setState({ status: { kind: 'unavailable', message: reason } });
    return unavailable(reason);
  }

  private markReady(message: string, simulated: boolean): EngineResult {
    this.started = true;
    this.setState({ status: { kind: 'ready', message, simulated } });
    return { ok: true };
  }

  /** Selects the implementation and (re)wires events once. */
  private bind(sim: MaglevEngineApi | null, native: boolean): void {
    this.detach.forEach((d) => d());
    this.detach = [];
    this.networkSub?.remove();
    this.networkSub = null;
    this.usingNative = native;
    this.syncNetworkSub();
    if (native) {
      this.impl = null; // native calls go through callNative
      // `camelize` is false only for events Kotlin already ran through Json.camelize (EngineHost.kt: onTelemetry).
      const sub = (name: string, fan: (payload: any) => void, camelize = true) => {
        const s = NativeModule.addListener(name, (payload: unknown) => fan(camelize ? camelizeKeys(payload) : payload));
        this.detach.push(() => s.remove());
      };
      sub('onTelemetry', (p) => {
        const torrents: Snapshot[] = Array.isArray(p) ? p : (p?.torrents ?? []);
        const downloads: DownloadSnapshot[] = Array.isArray(p?.downloads) ? p.downloads : [];
        const debridJobs: DebridJob[] = Array.isArray(p?.debridJobs) ? p.debridJobs : [];
        const debridAccounts: DebridAccountState[] = Array.isArray(p?.debridAccounts) ? p.debridAccounts : [];
        this.telemetryListeners.forEach((l) => l({ torrents, downloads, debridJobs, debridAccounts }));
      }, false);
      sub('onTorrentCompleted', (p) => this.completedListeners.forEach((l) => l(p)));
      sub('onNotificationAction', (p) => this.actionListeners.forEach((l) => l(p)));
      sub('onStorageStatus', (p) => this.storageListeners.forEach((l) => l(p)));
      sub('onBlocksChanged', (p) => {
        const blocks = cleanBlocks(p?.blocks);
        this.blocksListeners.forEach((l) => l(blocks));
      });
    } else {
      if (!sim) return;
      this.impl = sim;
      this.detach.push(
        sim.onTelemetry((e) => this.telemetryListeners.forEach((l) => l(e))),
        sim.onTorrentCompleted((e) => this.completedListeners.forEach((l) => l(e))),
        sim.onNotificationAction((e) => this.actionListeners.forEach((l) => l(e))),
        sim.onStorageStatus((e) => this.storageListeners.forEach((l) => l(e))),
        sim.addBlocksListener((b) => this.blocksListeners.forEach((l) => l(b)))
      );
    }
  }

  // ---- dispatch ----------------------------------------------------------------

  private async callNative<T>(method: string, ...args: unknown[]): Promise<T> {
    try {
      const fn = NativeModule?.[method];
      if (typeof fn !== 'function') {
        return unavailable(`Native method "${method}" is missing.`) as T;
      }
      const raw = await fn.apply(NativeModule, args);
      return withDebugMessage(camelizeKeys<T>(raw));
    } catch (e: any) {
      // Expo rejections carry a code such as NO_APP. Keep it when it looks like an engine code.
      const code = typeof e?.code === 'string' && /^[A-Z][A-Z_]+$/.test(e.code) ? e.code : 'INTERNAL';
      return { ok: false, code, debugMessage: String(e?.message ?? e) } as T;
    }
  }

  /** One shared restart of the native engine after it was stopped behind the bridge's back. */
  private restartPromise: Promise<EngineResult> | null = null;

  /**
   * The engine can be stopped natively (notification "Shut down", auto-exit) while this JS runtime survives.
   * Starts it again with the last config. Kotlin init is idempotent. Parallel callers share one attempt.
   */
  private restartNative(config: NativeConfig): Promise<EngineResult> {
    if (!this.restartPromise) {
      this.restartPromise = (async () => {
        const res = await this.callNative<EngineResult>('init', config);
        if (!res.ok) return res; // The caller shows the reason with a "Start the downloader" action; screens stay where they are.
        this.setState({ status: { kind: 'ready', message: 'Native engine running.', simulated: false } });
        if (this.lastSettings) await this.pushGovernanceAndLimits(this.lastSettings, config);
        return res;
      })().finally(() => {
        this.restartPromise = null;
      });
    }
    return this.restartPromise;
  }

  /**
   * A native call. Only methods in RESTART_ON_NOT_INITIALIZED (user-initiated changes) restart the engine once, and
   * retry once, when it answers NOT_INITIALIZED. Reads and polling return the failure as it is.
   */
  private async callNativeRecovering<T>(method: string, ...args: unknown[]): Promise<T> {
    const first = await this.callNative<T>(method, ...args);
    const r = first as unknown as { ok?: boolean; code?: string };
    // Reads and polling (anything not in USER_ACTION_METHODS) return the failure as it is.
    if (r?.ok !== false || r.code !== 'NOT_INITIALIZED' || !RESTART_ON_NOT_INITIALIZED.has(method) || !this.lastConfig) {
      return first;
    }
    // One shared restart (single flight), then one retry below.
    const restarted = await this.restartNative(this.lastConfig);
    // `engineStopped` tells the UI to offer "Start engine" with the real reason in `message`.
    if (!restarted.ok) return { ...restarted, engineStopped: true } as unknown as T;
    return this.callNative<T>(method, ...args);
  }

  /**
   * The "Start engine" button. Restarts the native engine with the last config (or starts it, when it never
   * came up). Resolves ok when the engine runs; otherwise the failure carries the real reason.
   */
  public async restart(settings?: MaglevSettings): Promise<EngineResult> {
    if (this.usingNative && this.lastConfig) return this.restartNative(this.lastConfig);
    const st = await this.retry(settings);
    return st.kind === 'ready' ? { ok: true } : unavailable(st.message);
  }

  /** Routes to native or simulator. Before a successful start, returns a typed failure. */
  private async route<T>(method: keyof MaglevEngineApi, ...args: unknown[]): Promise<T> {
    if (!this.usingNative && !this.impl) await this.awaitStart();
    if (this.usingNative) return this.callNativeRecovering<T>(method, ...args);
    if (this.impl) {
      try {
        return await (this.impl[method] as (...a: unknown[]) => Promise<T>)(...args);
      } catch (e: any) {
        return { ok: false, code: 'INTERNAL', debugMessage: String(e?.message ?? e) } as T;
      }
    }
    return (this.startPromise === null && this.status.kind === 'starting'
      ? unavailable('The downloader is not running.', 'NOT_INITIALIZED')
      : unavailable(this.status.message)) as T;
  }

  // ---- MaglevEngineApi ---------------------------------------------------------

  public shutdown(): Promise<EngineResult> {
    return this.route('shutdown');
  }
  public stopMaglev(): Promise<EngineResult> {
    return this.route('stopMaglev');
  }
  public resolveMetadata(source: string, timeoutMs: number): Promise<EngineResult<Metadata>> {
    return this.route('resolveMetadata', source, timeoutMs);
  }
  public getResolveActivity(infoHash: string): Promise<EngineResult<ResolveActivity>> {
    return this.route('getResolveActivity', infoHash);
  }
  public cancelResolve(infoHash: string): Promise<EngineResult> {
    return this.route('cancelResolve', infoHash);
  }
  public addTorrent(source: string, options: AddTorrentOptions = {}) {
    // The module forwards options to Rust as JSON, so they keep their snake_case keys.
    const wire = this.usingNative ? snakeizeKeys(options) : options;
    return this.route<EngineResult<{ id: string; infoHash: string; needsChoice?: 'files_foreign'; holdReason?: 'longer'; existing?: ExistingFiles }>>('addTorrent', source, wire);
  }
  public listTorrents() {
    return this.route<
      EngineResult<{ torrents: Snapshot[]; downloads?: DownloadSnapshot[]; debridJobs?: DebridJob[]; debridAccounts?: DebridAccountState[] }>
    >('listTorrents');
  }
  public getDetail(id: string): Promise<EngineResult<Detail>> {
    return this.route('getDetail', id);
  }
  public pause(id: string): Promise<EngineResult> {
    return this.route('pause', id);
  }
  public resume(id: string): Promise<ResumeResult> {
    return this.route('resume', id);
  }
  public resumeAnyway(id: string): Promise<ResumeResult> {
    return this.route('resumeAnyway', id);
  }
  public recheck(id: string): Promise<EngineResult> {
    return this.route('recheck', id);
  }
  public pauseAll(): Promise<EngineResult> {
    return this.route('pauseAll');
  }
  public resumeAll(): Promise<ResumeAllResult> {
    return this.route('resumeAll');
  }
  public delete(id: string, deleteFiles: boolean): Promise<EngineResult> {
    return this.route('delete', id, deleteFiles);
  }
  public setIncludedFiles(id: string, indices: number[]): Promise<EngineResult> {
    return this.route('setIncludedFiles', id, indices);
  }
  public setFilePriorities(id: string, priorities: FilePriorityEntry[]): Promise<EngineResult> {
    return this.route('setFilePriorities', id, priorities);
  }
  public removeFiles(id: string, indices: number[]): Promise<EngineResult<{ freedBytes: number }>> {
    return this.route('removeFiles', id, indices);
  }
  public setHealth(id: string, tag: HealthTag | ''): Promise<EngineResult> {
    return this.route('setHealth', id, tag);
  }
  public scanFileHealth(): Promise<EngineResult<{ changed: number }>> {
    return this.route('scanFileHealth');
  }
  public fileHealth(id: string): Promise<EngineResult<{ files: FileHealthEntry[] }>> {
    return this.route('fileHealth', id);
  }
  public resolveFiles(id: string, action: ResolveFilesAction, indices: number[], dir: string): Promise<EngineResult> {
    return this.route('resolveFiles', id, action, indices, dir);
  }

  public takeOverFiles(id: string, treeUri: string | null): Promise<EngineResult<TakeOverStart>> {
    return this.route<EngineResult<TakeOverStart>>('takeOverFiles', id, treeUri);
  }

  public takeOverDownload(id: string, folder: string, treeUri: string | null): Promise<EngineResult<TakeOverStart>> {
    return this.route<EngineResult<TakeOverStart>>('takeOverDownload', id, folder, treeUri);
  }

  public cancelTakeOver(id: string): Promise<EngineResult> {
    return this.route('cancelTakeOver', id);
  }
  public reannounce(id: string): Promise<EngineResult<{ retryAfterSecs?: number }>> {
    return this.route('reannounce', id);
  }
  public addTrackers(id: string, urls: string[]): Promise<EngineResult<TrackersAdded>> {
    return this.route('addTrackers', id, urls);
  }
  public removeTracker(id: string, url: string): Promise<EngineResult<{ announced: boolean }>> {
    return this.route('removeTracker', id, url);
  }
  public exportTorrent(id: string): Promise<EngineResult<TorrentExport>> {
    return this.route('exportTorrent', id);
  }
  public shareExportedTorrent(path: string): Promise<EngineResult> {
    return this.route('shareExportedTorrent', path);
  }

  public shareViewPng(viewTag: number, widthPx: number, fileName: string): Promise<EngineResult> {
    return this.route('shareViewPng', viewTag, widthPx, fileName);
  }
  public getFreeSpace(): Promise<EngineResult<FreeSpace>> {
    return this.route('getFreeSpace');
  }
  public async openLiveUpdateSettings(): Promise<void> {
    if (this.usingNative) await this.callNative('openLiveUpdateSettings');
  }
  public async openNotificationSettings(channel: 'completed' | 'problems' = 'completed'): Promise<void> {
    if (this.usingNative) await this.callNative('openNotificationSettings', channel);
  }
  public setGlobalLimits(down: number, up: number): Promise<EngineResult> {
    return this.route('setGlobalLimits', down, up);
  }
  public async applyConfig(config: NativeConfig): Promise<EngineResult<{ restartRequired: boolean }>> {
    this.lastConfig = config;
    return this.route('applyConfig', config);
  }
  public async getEffectiveConfig(): Promise<EngineResult<EffectiveConfig>> {
    const res = await this.route<EngineResult<EffectiveConfig>>('getEffectiveConfig');
    // NativeConfig is snake_case; accept either casing from the module.
    return res.ok ? toEffectiveConfig(snakeizeKeys<Record<string, unknown>>(res)) : res;
  }
  public exportDebugLog(): Promise<EngineResult<{ uri: string }>> {
    return this.route('exportDebugLog');
  }
  public shareDebugLog(uri: string): Promise<EngineResult> {
    return this.route('shareDebugLog', uri);
  }
  /** Pure file work in Kotlin: it neither needs the torrent engine nor waits for its start, so it skips route(). */
  public readZipEntryText(uri: string, nameContains: string, maxBytes: number): Promise<EngineResult<{ name: string; text: string }>> {
    if (NativeModule) return this.callNative('readZipEntryText', uri, nameContains, maxBytes);
    return Promise.resolve(unavailable('Reading a ZIP is not available in this build.', 'UNSUPPORTED') as EngineResult<{ name: string; text: string }>);
  }
  public restartEngine(): Promise<EngineResult> {
    return this.route('restartEngine');
  }
  public async getPieceBitfield(id: string): Promise<number[]> {
    const res = await this.route<number[] | EngineResult>('getPieceBitfield', id);
    return Array.isArray(res) ? res : [];
  }
  public streamUrl(id: string, fileIndex: number): Promise<EngineResult<{ url: string; mime: string }>> {
    return this.route('streamUrl', id, fileIndex);
  }
  public async version(): Promise<{ engine: string; version: string }> {
    const res = await this.route<{ engine?: string; version?: string }>('version');
    return { engine: res?.engine ?? 'unavailable', version: res?.version ?? '' };
  }
  public async sortPreview(request: SortPreviewRequest): Promise<SortPreviewResult> {
    const res = await this.route<{ folder?: string | null; known?: boolean; ok?: boolean }>('sortPreview', request);
    if (res && res.ok !== false && typeof res.known === 'boolean') {
      return { folder: typeof res.folder === 'string' ? res.folder : null, known: res.known };
    }
    return { folder: null, known: false };
  }
  public async pickDownloadFolder(): Promise<PickFolderResult> {
    const res = await this.route<any>('pickDownloadFolder');
    if (res && res.ok === false) return { cancelled: true };
    return res;
  }
  public async useDefaultDownloadFolder(): Promise<void> {
    await this.route<any>('useDefaultDownloadFolder');
  }
  public async pickFolder(initialPath: string | null = null): Promise<PickFolderResult> {
    // Always passed, null included, so the native function never sees a missing argument.
    const res = await this.route<any>('pickFolder', initialPath);
    if (res && res.ok === false) return { cancelled: true };
    return res;
  }
  public async getPlaybackSupport(): Promise<PlaybackSupport> {
    const unknown: PlaybackSupport = {
      avc: 'unknown', hevc: 'unknown', hevc10: 'unknown', av1: 'unknown', av1_10: 'unknown',
      vp9: 'unknown', dolbyVision: 'unknown', hdr10: null, hdr10plus: null, hlg: null,
    };
    try {
      const res = await this.route<any>('getPlaybackSupport');
      return res && typeof res.avc === 'string' ? { ...unknown, ...res } : unknown;
    } catch {
      return unknown;
    }
  }
  public async getStorageStatus(): Promise<StorageStatus> {
    const res = await this.route<any>('getStorageStatus');
    return res && res.ok !== false ? res : { path: '', fallback: false, safLost: false };
  }
  public openFile(id: string, fileIndex: number): Promise<EngineResult> {
    return this.route('openFile', id, fileIndex);
  }
  public shareFile(id: string, fileIndex: number): Promise<EngineResult> {
    return this.route('shareFile', id, fileIndex);
  }
  public openFolder(id: string): Promise<EngineResult> {
    return this.route('openFolder', id);
  }
  public openOldFolder(id: string): Promise<EngineResult> {
    return this.route('openOldFolder', id);
  }
  public openDefaultFolder(): Promise<EngineResult> {
    return this.route('openDefaultFolder');
  }
  public openDownloadFolder(id: string): Promise<EngineResult> {
    return this.route('openDownloadFolder', id);
  }
  // URL downloads. The module snake_cases option keys for Rust itself.
  public probeUrl(url: string, options: DownloadOptions = {}, timeoutMs = 15_000): Promise<EngineResult<UrlProbe>> {
    return this.route('probeUrl', url, options, timeoutMs);
  }
  public probeStream(url: string, options: DownloadOptions = {}, timeoutMs = 15_000): Promise<EngineResult<StreamProbe>> {
    return this.route('probeStream', url, options, timeoutMs);
  }
  /** Kotlin reads the page; the engine is not involved, so this skips `route` and its restart rule. */
  public resolveFreshStreamLink(
    frameUrl: string,
    foundUrl: string,
    userAgent: string,
    options: { cookie?: string | null; referer?: string | null } = {},
    timeoutMs = 12_000,
  ): Promise<EngineResult<{ url: string; userAgent: string }>> {
    if (NativeModule) return this.callNative('resolveFreshStreamLink', frameUrl, foundUrl, userAgent, options.cookie ?? null, options.referer ?? null, timeoutMs);
    const sim = simulatorIfAllowed();
    if (!sim) return Promise.resolve(unavailable("Maglev can't read that page here.", 'NOT_FOUND') as EngineResult<{ url: string; userAgent: string }>);
    return sim.resolveFreshStreamLink(frameUrl, foundUrl, userAgent, options, timeoutMs);
  }
  public addDownload(url: string, options: DownloadOptions = {}): Promise<EngineResult<{ id: string }>> {
    return this.route('addDownload', url, options);
  }
  // Video sites (prototype). They do not need the engine, so they skip `route` and its restart rule.
  public videoSitesResolve(url: string, readId?: string, fresh?: boolean, signIn?: SignInMode): Promise<EngineResult<{ json: string; readAt?: number; signIn: SignInUse }>> {
    if (NativeModule) return this.callNative('videoSitesResolve', url, readId ?? null, fresh ?? null, signIn ?? null);
    const sim = simulatorIfAllowed();
    if (!sim) return Promise.resolve(unavailable(VIDEO_SITES_OFF, 'VIDEO_SITES_UNAVAILABLE') as EngineResult<{ json: string; readAt?: number; signIn: SignInUse }>);
    return sim.videoSitesResolve(url, readId, fresh, signIn);
  }
  public videoSitesOptions(url: string, readId: string, takeOver?: string | null, fresh?: boolean, since?: number | null, signIn?: SignInMode): Promise<EngineResult<{ json: string; readAt: number; signIn: SignInUse }>> {
    if (NativeModule) return this.callNative('videoSitesOptions', url, readId, takeOver ?? null, fresh ?? null, since ?? null, signIn ?? null);
    const sim = simulatorIfAllowed();
    if (!sim) return Promise.resolve(unavailable(VIDEO_SITES_OFF, 'VIDEO_SITES_UNAVAILABLE') as EngineResult<{ json: string; readAt: number; signIn: SignInUse }>);
    return sim.videoSitesOptions(url, readId, takeOver, fresh, since, signIn);
  }
  public videoSitesSubtitles(url: string, languages: string[], downloadId: string, signIn?: 'auto' | 'off'): Promise<EngineResult<{}>> {
    if (NativeModule) return this.callNative('videoSitesSubtitles', url, languages, downloadId, signIn ?? null);
    return Promise.resolve({ ok: true });
  }
  // Plain: null when there is no native module, so the simulator never shows a made-up title.
  public async videoSitesPeek(url: string): Promise<VideoSitePeek | null> {
    if (!NativeModule || typeof NativeModule.videoSitesPeek !== 'function') return null;
    try {
      const p = await NativeModule.videoSitesPeek(url);
      if (!p || typeof p.title !== 'string' || !p.title || typeof p.thumbnail !== 'string') return null;
      return { title: p.title, channel: typeof p.channel === 'string' && p.channel ? p.channel : null, thumbnail: p.thumbnail };
    } catch {
      return null;
    }
  }
  public videoSitesCancel(readId: string): Promise<EngineResult<{ killed: boolean }>> {
    if (NativeModule) return this.callNative('videoSitesCancel', readId);
    return Promise.resolve({ ok: true, killed: false });
  }
  public videoSitesResolvePlaylist(url: string, start?: number, readId?: string, signIn?: SignInMode): Promise<EngineResult<{ json: string; signIn: SignInUse }>> {
    if (NativeModule) return this.callNative('videoSitesResolvePlaylist', url, start ?? null, readId ?? null, signIn ?? null);
    const sim = simulatorIfAllowed();
    if (!sim) return Promise.resolve(unavailable(VIDEO_SITES_OFF, 'VIDEO_SITES_UNAVAILABLE') as EngineResult<{ json: string; signIn: SignInUse }>);
    return sim.videoSitesResolvePlaylist(url, start, readId, signIn);
  }
  public videoQueueStart(queue: VideoQueueRequest): Promise<EngineResult<{ id: string }>> {
    if (NativeModule) return this.callNative('videoQueueStart', queue);
    const sim = simulatorIfAllowed();
    if (!sim) return Promise.resolve(unavailable("Video sites aren't available in this build.", 'VIDEO_SITES_UNAVAILABLE') as EngineResult<{ id: string }>);
    return sim.videoQueueStart(queue);
  }
  public linkQueueStart(req: LinkQueueRequest): Promise<EngineResult<{ id: string }>> {
    if (NativeModule) return this.callNative('linkQueueStart', req);
    const sim = simulatorIfAllowed();
    if (!sim) return Promise.resolve(unavailable("Adding links isn't available in this build.", 'VIDEO_SITES_UNAVAILABLE') as EngineResult<{ id: string }>);
    return sim.linkQueueStart(req);
  }
  public linkQueueUndo(id: string): Promise<EngineResult<{}>> {
    if (NativeModule) return this.callNative('linkQueueUndo', id);
    const sim = simulatorIfAllowed();
    if (!sim) return Promise.resolve(unavailable("Adding links isn't available in this build.", 'VIDEO_SITES_UNAVAILABLE') as EngineResult<{}>);
    return sim.linkQueueUndo(id);
  }
  public linkQueueGet(id: string): Promise<EngineResult<{ queue: VideoQueue }>> {
    if (NativeModule) return this.callNative('linkQueueGet', id);
    const sim = simulatorIfAllowed();
    if (!sim) return Promise.resolve(unavailable("Adding links isn't available in this build.", 'VIDEO_SITES_UNAVAILABLE') as EngineResult<{ queue: VideoQueue }>);
    return sim.linkQueueGet(id);
  }
  public linkShareTake(id: string): Promise<EngineResult<{ text: string }>> {
    if (NativeModule) return this.callNative('linkShareTake', id);
    const sim = simulatorIfAllowed();
    if (!sim) return Promise.resolve(unavailable("Adding links isn't available in this build.", 'VIDEO_SITES_UNAVAILABLE') as EngineResult<{ text: string }>);
    return sim.linkShareTake(id);
  }
  public videoQueueStop(id: string): Promise<EngineResult<{}>> {
    if (NativeModule) return this.callNative('videoQueueStop', id);
    const sim = simulatorIfAllowed();
    if (!sim) return Promise.resolve(unavailable("Video sites aren't available in this build.", 'VIDEO_SITES_UNAVAILABLE') as EngineResult<{}>);
    return sim.videoQueueStop(id);
  }
  public videoQueueStartAll(id: string): Promise<EngineResult<{ started: number }>> {
    if (NativeModule) return this.callNative('videoQueueStartAll', id);
    const sim = simulatorIfAllowed();
    if (!sim) return Promise.resolve(unavailable("Video sites aren't available in this build.", 'VIDEO_SITES_UNAVAILABLE') as EngineResult<{ started: number }>);
    return sim.videoQueueStartAll(id);
  }
  // Sign-in for video sites. Like the other video-site calls they skip `route`; the simulator has no account to use.
  private signInCall<T>(method: string, ...args: unknown[]): Promise<EngineResult<T>> {
    if (NativeModule) return this.callNative(method, ...args);
    const sim = simulatorIfAllowed();
    if (!sim) return Promise.resolve(unavailable(VIDEO_SITES_OFF, 'VIDEO_SITES_UNAVAILABLE') as EngineResult<T>);
    return (sim as any)[method](...args);
  }
  public signInStatus(siteOrUrl: string): Promise<EngineResult<SignInStatus>> {
    return this.signInCall('signInStatus', siteOrUrl);
  }
  public signInSites(): Promise<EngineResult<{ sites: SignInSite[]; file: CookiesFileInfo | null }>> {
    return this.signInCall('signInSites');
  }
  public signInAddSite(siteOrUrl: string): Promise<EngineResult<{ site: string }>> {
    return this.signInCall('signInAddSite', siteOrUrl);
  }
  public signInDeclineSite(site: string): Promise<EngineResult<{}>> {
    return this.signInCall('signInDeclineSite', site);
  }
  public signInBeginTab(site: string): Promise<EngineResult<{ tabToken: string }>> {
    return this.signInCall('signInBeginTab', site);
  }
  public signInRecordTab(site: string, tabToken?: string | null): Promise<EngineResult<{ recorded: boolean }>> {
    return this.signInCall('signInRecordTab', site, tabToken ?? null);
  }
  public signInTakeTicket(ticket: string): Promise<EngineResult<{ site: string | null }>> {
    return this.signInCall('signInTakeTicket', ticket);
  }
  public signInRemoveSite(site: string, signOut: boolean): Promise<EngineResult<{ signedOut: number }>> {
    return this.signInCall('signInRemoveSite', site, signOut);
  }
  public signInImportCookies(contentUri: string): Promise<EngineResult<{ sites: string[]; cookies: number; skipped: number }>> {
    return this.signInCall('signInImportCookies', contentUri);
  }
  public signInRemoveCookies(): Promise<EngineResult<{}>> {
    return this.signInCall('signInRemoveCookies');
  }
  public browserPrivateIsolation(): Promise<EngineResult<{ profiles: boolean }>> {
    return this.signInCall('browserPrivateIsolation');
  }
  public videoQueueRetryWithAccount(id: string): Promise<EngineResult<{}>> {
    return this.signInCall('videoQueueRetryWithAccount', id);
  }
  public videoQueueRetryFailed(id: string, entryId?: string | null): Promise<EngineResult<{}>> {
    return this.signInCall('videoQueueRetryFailed', id, entryId ?? null);
  }
  public videoQueueStopAccount(id: string): Promise<EngineResult<{}>> {
    return this.signInCall('videoQueueStopAccount', id);
  }
  public videoWorkList(): Promise<EngineResult<{ queues: VideoQueue[]; jobs: VideoJob[] }>> {
    if (NativeModule) return this.callNative('videoWorkList');
    const sim = simulatorIfAllowed();
    if (!sim) return Promise.resolve(unavailable("Video sites aren't available in this build.", 'VIDEO_SITES_UNAVAILABLE') as EngineResult<{ queues: VideoQueue[]; jobs: VideoJob[] }>);
    return sim.videoWorkList();
  }
  public videoWorkDismiss(id: string): Promise<EngineResult<{}>> {
    if (NativeModule) return this.callNative('videoWorkDismiss', id);
    const sim = simulatorIfAllowed();
    if (!sim) return Promise.resolve(unavailable("Video sites aren't available in this build.", 'VIDEO_SITES_UNAVAILABLE') as EngineResult<{}>);
    return sim.videoWorkDismiss(id);
  }
  public videoWorkCancel(id: string): Promise<EngineResult<{}>> {
    if (NativeModule) return this.callNative('videoWorkCancel', id);
    const sim = simulatorIfAllowed();
    if (!sim) return Promise.resolve(unavailable("Video sites aren't available in this build.", 'VIDEO_SITES_UNAVAILABLE') as EngineResult<{}>);
    return sim.videoWorkCancel(id);
  }
  public async pythonRuntimeProbe(): Promise<PythonRuntimeProbeResult> {
    if (!NativeModule || typeof NativeModule.pythonRuntimeProbe !== 'function') {
      return { ok: false, stage: 'unavailable', message: 'Python runtime diagnostic is not available in this build.' };
    }
    try {
      return await NativeModule.pythonRuntimeProbe() as PythonRuntimeProbeResult;
    } catch (error) {
      return { ok: false, stage: 'bridge', message: error instanceof Error ? error.message : String(error) };
    }
  }
  public async streamlinkRuntimeProbe(): Promise<StreamlinkRuntimeProbeResult> {
    if (!NativeModule || typeof NativeModule.streamlinkRuntimeProbe !== 'function') return { ok: false, stage: 'unavailable', message: 'Streamlink runtime check is not available in this build.' };
    try { return await NativeModule.streamlinkRuntimeProbe() as StreamlinkRuntimeProbeResult; }
    catch (error) { return { ok: false, stage: 'bridge', message: error instanceof Error ? error.message : String(error) }; }
  }
  public async streamlinkNativeImportProbe(): Promise<StreamlinkNativeImportProbeResult> {
    if (!NativeModule || typeof NativeModule.streamlinkNativeImportProbe !== 'function') return { ok: false, stage: 'unavailable', message: 'Streamlink native import test is not available in this build.' };
    try { return await NativeModule.streamlinkNativeImportProbe() as StreamlinkNativeImportProbeResult; }
    catch (error) { return { ok: false, stage: 'bridge', message: error instanceof Error ? error.message : String(error) }; }
  }
  public async streamlinkSmokeTest(): Promise<StreamlinkSmokeTestResult> {
    if (!NativeModule || typeof NativeModule.streamlinkSmokeTest !== 'function') return { ok: false, stage: 'unavailable', message: 'Streamlink local HLS test is not available in this build.' };
    try { return await NativeModule.streamlinkSmokeTest() as StreamlinkSmokeTestResult; }
    catch (error) { return { ok: false, stage: 'bridge', message: error instanceof Error ? error.message : String(error) }; }
  }
  public async streamlinkLiveTest(url: string): Promise<StreamlinkLiveTestResult> {
    if (!NativeModule || typeof NativeModule.streamlinkLiveTest !== 'function') return { ok: false, stage: 'unavailable', message: 'Streamlink live URL test is not available in this build.' };
    try { return await NativeModule.streamlinkLiveTest(url) as StreamlinkLiveTestResult; }
    catch (error) { return { ok: false, stage: 'bridge', message: error instanceof Error ? error.message : String(error) }; }
  }
  public async streamlinkLiveResolve(url: string): Promise<StreamlinkLiveResolveResult> {
    if (!NativeModule || typeof NativeModule.streamlinkLiveResolve !== 'function') return { ok: false, stage: 'unavailable', message: 'Streamlink live recording is not available in this build.' };
    try { return await NativeModule.streamlinkLiveResolve(url) as StreamlinkLiveResolveResult; }
    catch (error) { return { ok: false, stage: 'bridge', message: error instanceof Error ? error.message : String(error) }; }
  }
  public async videoSitesVersion(): Promise<string | null> {
    if (!NativeModule || typeof NativeModule.videoSitesVersion !== 'function') return null;
    try {
      const v = await NativeModule.videoSitesVersion();
      return typeof v === 'string' && v ? v : null;
    } catch {
      return null;
    }
  }
  public async videoSitesStatus(): Promise<{ version: string | null; lastCheckAt: number | null }> {
    const none = { version: null, lastCheckAt: null };
    if (!NativeModule || typeof NativeModule.videoSitesStatus !== 'function') return none;
    try {
      const r = await NativeModule.videoSitesStatus();
      return {
        version: typeof r?.version === 'string' && r.version ? r.version : null,
        lastCheckAt: typeof r?.lastCheckAt === 'number' && r.lastCheckAt > 0 ? r.lastCheckAt : null,
      };
    } catch {
      return none;
    }
  }
  public async setTransfersOnScreen(onScreen: boolean): Promise<void> {
    // An older native build has no such function: notifications then behave as before, which is safe.
    if (!NativeModule || typeof NativeModule.setTransfersOnScreen !== 'function') return;
    try {
      await NativeModule.setTransfersOnScreen(onScreen);
    } catch {
      // Only a hint for notifications; nothing on screen depends on it.
    }
  }

  public async takeNeedsYouNote(): Promise<boolean> {
    // An older native build has no such function and no note to give.
    if (!NativeModule || typeof NativeModule.takeNeedsYouNote !== 'function') return false;
    try {
      return (await NativeModule.takeNeedsYouNote()) === true;
    } catch {
      return false;
    }
  }

  public async animationsOff(): Promise<boolean> {
    // An older native build has no such function: React Native's own reduce-motion flag still applies.
    if (!NativeModule || typeof NativeModule.animationsOff !== 'function') return false;
    try {
      return (await NativeModule.animationsOff()) === true;
    } catch {
      return false;
    }
  }

  public async videoSitesConfigure(enabled: boolean, mobileData: boolean): Promise<void> {
    if (!NativeModule || typeof NativeModule.videoSitesConfigure !== 'function') return;
    try {
      await NativeModule.videoSitesConfigure(enabled, mobileData);
    } catch {
      // The next app start applies it again.
    }
  }
  public async videoSitesUpdate(): Promise<EngineResult<{ status: 'updated' | 'current' | 'failed'; version: string | null }>> {
    type R = EngineResult<{ status: 'updated' | 'current' | 'failed'; version: string | null }>;
    if (!NativeModule || typeof NativeModule.videoSitesUpdate !== 'function') {
      const sim = simulatorIfAllowed();
      if (sim) return sim.videoSitesUpdate();
      return unavailable("Video sites aren't available in this build.", 'VIDEO_SITES_UNAVAILABLE') as R;
    }
    return this.callNative<R>('videoSitesUpdate');
  }
  public pauseDownload(id: string): Promise<EngineResult> {
    return this.route('pauseDownload', id);
  }
  public stopLiveRecording(id: string): Promise<EngineResult> {
    return this.route('stopLiveRecording', id);
  }
  public resumeDownload(id: string): Promise<ResumeResult> {
    return this.route('resumeDownload', id);
  }
  public resumeDownloadAnyway(id: string): Promise<ResumeResult> {
    return this.route('resumeDownloadAnyway', id);
  }
  public resolveExistingDownload(id: string, action: ExistingAnswer): Promise<EngineResult> {
    return this.route('resolveExistingDownload', id, action);
  }
  public retryDownload(id: string): Promise<ResumeResult> {
    return this.route('retryDownload', id);
  }
  public removeDownload(id: string, deleteFiles: boolean): Promise<EngineResult> {
    return this.route('removeDownload', id, deleteFiles);
  }
  public allowLanHost(id: string): Promise<EngineResult> {
    return this.route('allowLanHost', id);
  }
  public openDownload(id: string): Promise<EngineResult> {
    return this.route('openDownload', id);
  }
  public shareDownload(id: string): Promise<EngineResult> {
    return this.route('shareDownload', id);
  }
  /** Never throws: any failure is an empty list. Unknown tags are dropped. */
  public async getActiveBlocks(): Promise<ActiveBlock[]> {
    try {
      const raw = await this.route<unknown>('getActiveBlocks');
      return cleanBlocks(raw);
    } catch {
      return [];
    }
  }
  /** Never throws: the toggle just doesn't stick when the engine can't be reached. */
  public async setFollowed(key: string, on: boolean): Promise<void> {
    try {
      await this.route('setFollowed', key, on);
    } catch {
      // Nothing to tell the user: the menu reads the real state again when it opens.
    }
  }
  /** Never throws: any failure is an empty list. */
  public async getFollowed(): Promise<string[]> {
    try {
      const raw = await this.route<unknown>('getFollowed');
      return Array.isArray(raw) ? raw.filter((k): k is string => typeof k === 'string') : [];
    } catch {
      return [];
    }
  }
  public addBlocksListener(listener: (blocks: ActiveBlock[]) => void): () => void {
    this.blocksListeners.add(listener);
    return () => {
      this.blocksListeners.delete(listener);
    };
  }
  public getNetworkState(): Promise<EngineResult<NetworkState>> {
    return this.route('getNetworkState');
  }
  /** Never throws: a failed read says Boost is idle with nothing used. */
  public async getBoostStatus(): Promise<BoostStatus> {
    const idle: BoostStatus = { state: 'idle', downloading: false, mobileBps: 0, usedBytes: 0, limitBytes: 0, period: 'day', mobileConnections: 0 };
    try {
      const r = await this.route<Partial<BoostStatus> | EngineResult>('getBoostStatus');
      if (!r || typeof r !== 'object' || typeof (r as BoostStatus).state !== 'string') return idle;
      return { ...idle, ...(r as BoostStatus) };
    } catch {
      return idle;
    }
  }
  public boostStop(): Promise<EngineResult> {
    return this.route('boostStop');
  }
  public resetBoostCount(): Promise<EngineResult> {
    return this.route('resetBoostCount');
  }
  public refreshDownloadUrl(id: string, url: string, options: DownloadOptions = {}): Promise<EngineResult> {
    return this.route('refreshDownloadUrl', id, url, options);
  }
  // Debrid services. Keys stay in Kotlin: the only one that passes here is a pasted one, on its way in.
  public debridAccounts(): Promise<EngineResult<{ accounts: DebridAccount[] }>> {
    return this.route('debridAccounts');
  }
  public debridConnectStart(service: DebridService): Promise<EngineResult<DebridConnectStart>> {
    return this.route('debridConnectStart', service);
  }
  public debridConnectPoll(service: DebridService): Promise<EngineResult<{ state: DebridConnectState; name?: string | null }>> {
    return this.route('debridConnectPoll', service);
  }
  public debridConnectCancel(service: DebridService): Promise<EngineResult> {
    return this.route('debridConnectCancel', service);
  }
  public debridSaveKey(service: DebridService, key: string): Promise<EngineResult<{ name: string | null }>> {
    return this.route('debridSaveKey', service, key);
  }
  public debridDisconnect(service: DebridService): Promise<EngineResult> {
    return this.route('debridDisconnect', service);
  }
  public debridRefreshAccount(service: DebridService): Promise<EngineResult<{ account: DebridAccount }>> {
    return this.route('debridRefreshAccount', service);
  }
  public debridCheck(service: DebridService, source: string): Promise<EngineResult<DebridCheck>> {
    return this.route('debridCheck', service, source);
  }
  public addDebridTorrent(source: string, options: AddDebridOptions): Promise<EngineResult<{ jobId: string }>> {
    // The module forwards options to Rust as JSON, so they keep their snake_case keys.
    const wire = this.usingNative ? snakeizeKeys(options) : options;
    return this.route('addDebridTorrent', source, wire);
  }
  public debridJobAction(jobId: string, action: DebridJobAction): Promise<EngineResult<{ magnet?: string }>> {
    return this.route('debridJobAction', jobId, action);
  }
  public debridChooseFiles(jobId: string, files: 'all' | string[]): Promise<EngineResult> {
    // One JSON string, so the module takes the same argument for "all" and for a list.
    return this.route('debridChooseFiles', jobId, this.usingNative ? JSON.stringify(files) : files);
  }
  public debridToTorrent(jobId: string): Promise<EngineResult<{ torrentId: string }>> {
    return this.route('debridToTorrent', jobId);
  }
  public debridRefreshLink(jobId: string): Promise<EngineResult> {
    return this.route('debridRefreshLink', jobId);
  }
  public setDownloadLimits(id: string, limits: { downLimitBps: number }): Promise<EngineResult> {
    return this.route('setDownloadLimits', id, limits);
  }
  public setTorrentLimits(id: string, limits: TorrentLimits): Promise<EngineResult> {
    return this.route('setTorrentLimits', id, limits);
  }
  public setTorrentStopWhenDone(id: string, value: boolean | null): Promise<EngineResult> {
    return this.route('setTorrentStopWhenDone', id, value);
  }
  public moveStorage(id: string, target: MoveTarget): Promise<EngineResult> {
    return this.route('moveStorage', id, target);
  }
  public openStream(url: string, mime: string, title: string): Promise<EngineResult> {
    return this.route('openStream', url, mime, title);
  }
  public setSchedule(config: ScheduleConfig): Promise<EngineResult> {
    return this.route('setSchedule', config);
  }
  public async getScheduleStatus(): Promise<ScheduleStatus> {
    const res = await this.route<ScheduleStatus | EngineResult>('getScheduleStatus');
    return res && (res as { ok?: boolean }).ok !== false
      ? (res as ScheduleStatus)
      : { enabled: false, paused: false, activeRuleIds: [], nextBoundary: null };
  }
  public setFeedAutomation(config: FeedAutomationConfig): Promise<EngineResult> {
    return this.route('setFeedAutomation', config);
  }
  public async getFeedAutomationStatus(): Promise<FeedAutomationStatus> {
    const res = await this.route<FeedAutomationStatus | EngineResult>('getFeedAutomationStatus');
    return res && (res as { ok?: boolean }).ok !== false
      ? (res as FeedAutomationStatus)
      : { lastRunAt: null, lastError: null, addedTotal: 0, pending: 0 };
  }
  public runFeedCheckNow(): Promise<EngineResult> {
    return this.route('runFeedCheckNow');
  }
  public async getPermissionStatus(): Promise<NativePermissionStatus> {
    if (this.usingNative) {
      const res = await this.callNative<any>('getPermissionStatus');
      if (res && res.ok !== false) return res;
    }
    return { notifications: 'granted', batteryUnrestricted: true, legacyStorage: 'n/a', liveUpdates: 'n/a' };
  }
  public requestNotifications(): Promise<EngineResult> {
    return this.permissionCall('requestNotifications');
  }
  public async openBatterySettings(): Promise<void> {
    if (this.usingNative) await this.callNative('openBatterySettings');
  }
  public async getAppIcon(): Promise<string> {
    if (this.usingNative) {
      const res = await this.callNative<{ ok?: boolean; id?: string }>('getAppIcon');
      return res && res.ok !== false && typeof res.id === 'string' ? res.id : 'teal';
    }
    return this.impl ? this.impl.getAppIcon() : 'teal';
  }
  public async setAppIcon(id: string): Promise<EngineResult> {
    if (this.usingNative) return this.callNative<EngineResult>('setAppIcon', id);
    return this.impl ? this.impl.setAppIcon(id) : { ok: true };
  }
  public requestLegacyStorage(): Promise<EngineResult> {
    return this.permissionCall('requestLegacyStorage');
  }

  // ---- in-app updates ---------------------------------------
  // These talk to the native module directly (no engine start needed). Without it, only the dev simulator
  // answers, and it refuses to download or install.

  private updateCall<T>(method: string, ...args: unknown[]): Promise<T> {
    if (NativeModule) return this.callNative<T>(method, ...args);
    const sim = simulatorIfAllowed();
    if (!sim) return Promise.resolve(unavailable("The downloader isn't installed in this build.") as T);
    return (sim as unknown as Record<string, (...a: unknown[]) => Promise<T>>)[method](...args);
  }
  // ---- subtitles -------------------------------------------
  // Unlike the calls above these reject with an Error whose `code` is a SubtitleErrorCode.

  private async subtitleCall<T>(method: 'subtitleHash' | 'saveSubtitle' | 'unzipSubtitles', ...args: unknown[]): Promise<T> {
    if (NativeModule) {
      const fn = NativeModule[method];
      if (typeof fn !== 'function') throw subtitleError('UNSUPPORTED', `Native method "${method}" is missing.`);
      try {
        return (await fn.apply(NativeModule, args)) as T;
      } catch (e: any) {
        const known = typeof e?.code === 'string' && /^[A-Z][A-Z_]+$/.test(e.code);
        throw subtitleError(known ? e.code : 'IO', String(e?.message ?? e));
      }
    }
    const sim = simulatorIfAllowed();
    if (!sim) throw subtitleError('UNSUPPORTED', "The downloader isn't installed in this build.");
    return (sim[method] as (...a: unknown[]) => Promise<T>).apply(sim, args);
  }
  public subtitleHash(pathOrUri: string): Promise<SubtitleHashResult> {
    return this.subtitleCall('subtitleHash', pathOrUri);
  }
  public saveSubtitle(videoPathOrUri: string, fileName: string, base64: string, replace: boolean): Promise<SubtitleSaveResult> {
    return this.subtitleCall('saveSubtitle', videoPathOrUri, fileName, base64, replace);
  }
  public unzipSubtitles(base64: string): Promise<SubtitleZipEntry[]> {
    return this.subtitleCall('unzipSubtitles', base64);
  }

  public async getInstallSource(): Promise<InstallSource> {
    const res = await this.updateCall<Partial<InstallSource> & { ok?: boolean }>('getInstallSource');
    if (res && res.ok !== false) {
      return { installer: res.installer ?? null, managedBy: res.managedBy ?? null, versionCode: res.versionCode ?? null, signer: res.signer ?? 'unknown' };
    }
    return { installer: null, managedBy: null, versionCode: null };
  }
  public downloadUpdate(url: string, sha256: string, size: number, requireVpn: boolean): Promise<EngineResult<{ path: string }>> {
    return this.updateCall('downloadUpdate', url, sha256, size, requireVpn);
  }
  public getUpdateNetwork(): Promise<EngineResult<UpdateNetwork>> {
    return this.updateCall('getUpdateNetwork');
  }
  /** False when the native module is missing: an unverified list is never applied. */
  public async verifyListSignature(body: string, sigB64: string): Promise<boolean> {
    if (!NativeModule) return false;
    try {
      return (await this.callNative<boolean>('verifyListSignature', body, sigB64)) === true;
    } catch {
      return false;
    }
  }
  public cancelUpdateDownload(): Promise<EngineResult> {
    return this.updateCall('cancelUpdateDownload');
  }
  public installUpdate(path: string, silent: boolean, sha256: string): Promise<EngineResult<{ status: 'started' | 'needs_permission' | 'needs_user'; sessionId?: number }>> {
    return this.updateCall('installUpdate', path, silent, sha256);
  }
  public openInstallPermissionSettings(): Promise<EngineResult> {
    return this.updateCall('openInstallPermissionSettings');
  }
  public cleanupUpdates(keepPath: string | null, keepSha: string | null = null): Promise<EngineResult> {
    return this.updateCall('cleanupUpdates', keepPath, keepSha);
  }
  public postUpdateNotice(kind: 'available' | 'ready', version: string, path: string | null = null, sha256: string | null = null): Promise<EngineResult> {
    return this.updateCall('postUpdateNotice', kind, version, path, sha256);
  }
  public clearUpdateNotice(kind: 'available' | 'ready'): Promise<EngineResult> {
    return this.updateCall('clearUpdateNotice', kind);
  }
  public configureUpdates(config: UpdateScheduleConfig, waitForWifi: boolean): Promise<EngineResult> {
    return this.updateCall('configureUpdates', config, waitForWifi);
  }
  public fetchReleases(appVersion: string): Promise<EngineResult<{ body: string }>> {
    return this.updateCall('fetchReleases', appVersion);
  }
  public takeBackgroundUpdate(): Promise<EngineResult<{ info: BackgroundRelease | null; path: string | null }>> {
    return this.updateCall('takeBackgroundUpdate');
  }
  public checkUpdate(appVersion: string): Promise<EngineResult<UpdateCheck>> {
    return this.updateCall('checkUpdate', appVersion);
  }
  public installStatus(consumeId: number | null): Promise<EngineResult<{ live: boolean; result: UpdateResultEvent | null }>> {
    return this.updateCall('installStatus', consumeId);
  }
  public recordUpdateEvent(trigger: string, event: string, from: string, to: string, code: string | null): Promise<EngineResult> {
    return this.updateCall('recordUpdateEvent', trigger, event, from, to, code);
  }
  public checkUpdateUnsigned(appVersion: string): Promise<EngineResult<UpdateCheck>> {
    return this.updateCall('checkUpdateUnsigned', appVersion);
  }
  public updateMemory(): Promise<EngineResult<{ pulled: number[]; cantInstall: number[] }>> {
    return this.updateCall('updateMemory');
  }
  public onUpdateProgress(listener: (e: UpdateProgressEvent) => void): Unsubscribe {
    if (!NativeModule) return () => {};
    const sub = NativeModule.addListener('onUpdateProgress', (p: unknown) => listener(camelizeKeys<UpdateProgressEvent>(p)));
    return () => sub.remove();
  }
  public onUpdateResult(listener: (e: UpdateResultEvent) => void): Unsubscribe {
    if (!NativeModule) return () => {};
    const sub = NativeModule.addListener('onUpdateResult', (p: unknown) => listener(camelizeKeys<UpdateResultEvent>(p)));
    return () => sub.remove();
  }
  private async permissionCall(method: string): Promise<EngineResult> {
    if (!this.usingNative) return { ok: true };
    const res = await this.callNative<any>(method);
    return res && res.ok === false ? res : { ok: true };
  }
  private withVideoQuality<T extends GovernanceConfig>(g: T): T {
    const withVideo = this.videoPrefs ? { ...g, ...this.videoPrefs } : g;
    const withParts = this.downloadParts ? { ...withVideo, downloadParts: this.downloadParts } : withVideo;
    return this.streamChunks ? { ...withParts, streamChunks: this.streamChunks } : withParts;
  }

  /**
   * A Video sites setting changed (or the app started): Kotlin keeps them for the Quick card, which runs with no JS.
   * [q] is the quality setting's own value ('2160' to '360', or 'ask').
   */
  public async setVideoSitePrefs(
    q: string,
    type: 'video' | 'audio',
    soundLanguage: 'original' | 'phone',
    audio: Pick<VideoSitePrefs, 'audioQuality' | 'audioFormat' | 'mp3Bitrate'> & Partial<Pick<VideoSitePrefs, 'lyrics' | 'shareAction' | 'embedInVideo'>>,
  ): Promise<void> {
    const quality = q === 'ask' ? 'ask' : `${q}p`;
    const next: VideoSitePrefs = {
      videoQuality: quality as VideoSitePrefs['videoQuality'],
      videoType: type,
      soundLanguage,
      audioQuality: audio.audioQuality,
      audioFormat: audio.audioFormat,
      mp3Bitrate: audio.mp3Bitrate,
      // Lyrics are on unless turned off.
      lyrics: audio.lyrics !== false,
      shareAction: audio.shareAction === 'download' ? 'download' : 'card',
      embedInVideo: audio.embedInVideo !== false,
    };
    const prev = this.videoPrefs;
    if (
      prev &&
      prev.videoQuality === next.videoQuality &&
      prev.videoType === next.videoType &&
      prev.soundLanguage === next.soundLanguage &&
      prev.audioQuality === next.audioQuality &&
      prev.audioFormat === next.audioFormat &&
      prev.mp3Bitrate === next.mp3Bitrate &&
      prev.lyrics === next.lyrics &&
      prev.shareAction === next.shareAction &&
      prev.embedInVideo === next.embedInVideo
    ) {
      return;
    }
    this.videoPrefs = next;
    if (this.started && this.lastSettings) await this.setGovernance(this.withVideoQuality(toGovernance(this.lastSettings)));
  }

  /**
   * The Parts setting changed (or the app started). Kotlin keeps it and gives it to every download added without a
   * `segments` of its own: the Quick card, the playlist queue, feeds and the rest that run with no JS.
   */
  public async setDownloadParts(parts: number): Promise<void> {
    if (this.downloadParts === parts) return;
    this.downloadParts = parts;
    if (this.started && this.lastSettings) await this.setGovernance(this.withVideoQuality(toGovernance(this.lastSettings)));
  }

  /**
   * The Video stream chunks setting changed (or the app started). Kotlin keeps it and gives it to every stream or joined
   * pair added without a `streamChunks` of its own.
   */
  public async setStreamChunks(chunks: number): Promise<void> {
    if (this.streamChunks === chunks) return;
    this.streamChunks = chunks;
    if (this.started && this.lastSettings) await this.setGovernance(this.withVideoQuality(toGovernance(this.lastSettings)));
  }

  public setGovernance(config: GovernanceConfig): Promise<EngineResult> {
    return this.route('setGovernance', config);
  }

  // ---- events (stable across engine selection) ---------------------------------

  public onTelemetry(listener: (e: TelemetryEvent) => void): Unsubscribe {
    this.telemetryListeners.add(listener);
    return () => {
      this.telemetryListeners.delete(listener);
    };
  }
  public onTorrentCompleted(listener: (e: TorrentCompletedEvent) => void): Unsubscribe {
    this.completedListeners.add(listener);
    return () => {
      this.completedListeners.delete(listener);
    };
  }
  public onNotificationAction(listener: (e: NotificationActionEvent) => void): Unsubscribe {
    this.actionListeners.add(listener);
    return () => {
      this.actionListeners.delete(listener);
    };
  }
  public onNetworkChanged(listener: (e: NetworkChangeEvent) => void): Unsubscribe {
    this.networkListeners.add(listener);
    this.syncNetworkSub();
    return () => {
      this.networkListeners.delete(listener);
      this.syncNetworkSub();
    };
  }

  /** Attaches the native listener while there are JS listeners and the native engine is bound, and detaches it after. */
  private syncNetworkSub(): void {
    const want = this.usingNative && !!NativeModule && this.networkListeners.size > 0;
    if (want && !this.networkSub) {
      this.networkSub = NativeModule.addListener('onNetworkChanged', (p: any) => {
        if (typeof p?.connected !== 'boolean' || typeof p?.metered !== 'boolean') return;
        const event: NetworkChangeEvent = { connected: p.connected, metered: p.metered };
        this.networkListeners.forEach((l) => l(event));
      });
    } else if (!want && this.networkSub) {
      this.networkSub.remove();
      this.networkSub = null;
    }
  }

  public onStorageStatus(listener: (e: StorageStatus) => void): Unsubscribe {
    this.storageListeners.add(listener);
    return () => {
      this.storageListeners.delete(listener);
    };
  }

  /**
   * Parses a PeerGuardian/eMule .dat for the rule count and, on device, writes it to app storage so the
   * engine can load it through `NativeConfig.ip_filter_path` (applied on the next settings push).
   */
  public async loadIpFilterDat(content: string): Promise<number> {
    const count = ipFilter.parseDatContent(content);
    let path = '';
    if (this.usingNative && count > 0) {
      try {
        const { File, Paths } = require('expo-file-system');
        const file = new File(Paths.document, 'maglev-ipfilter.dat');
        file.create({ overwrite: true });
        file.write(content);
        path = String(file.uri).replace(/^file:\/\//, '');
      } catch {
        path = '';
      }
    }
    const net = settingsStore.getSettings().network;
    settingsStore.updateSettings({
      network: { ...net, ipFilterEnabled: count > 0, ipFilterRulesCount: count, ipFilterPath: path },
    });
    return count;
  }

  public get simulatorAllowed(): boolean {
    return SIMULATOR_ALLOWED;
  }
}

export const maglevEngine = new MaglevEngineBridge();
