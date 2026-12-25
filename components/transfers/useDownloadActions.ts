import { useCallback, useMemo, useRef } from 'react';
import { useRouter } from 'expo-router';
import { maglevEngine, type DownloadOptions, type DownloadSnapshot, type EngineResult } from 'maglev-engine';
import { useEngineActions } from '../../context/EngineContext';
import { notices } from '../../constants/copy';
import {
  FRESH_LINK_FAILED_TEXT,
  OPEN_FOLDER_FAILED_TEXT,
  SHARE_FAILED_TEXT,
  actionRoute,
  allowDeviceFailureText,
  type DownloadAction,
} from '../../utils/downloadCopy';
import { openWithHelp } from '../../utils/openFile';
import { refreshVideoSiteDownload } from './useVideoSiteRefresh';
import { downloadTarget, type SubtitleTarget } from '../subtitles/flow';

/**
 * The one set of handlers for a link download. Transfers (card buttons) and the download page
 * (`app/download/[id].tsx`) both use it, so a failure gives the same notice text wherever the button was.
 *
 * Every handler takes the download's id. Failures are shown as a notice (the global toast), never thrown.
 * `run(d, action)` is the switch the buttons share: settings-style actions go to their screen, "Paste new link"
 * opens the download's page (the field is there), the rest call the handler of the same name.
 */
export interface DownloadActions {
  open: (id: string) => void;
  openFolder: (id: string) => void;
  share: (id: string) => void;
  allowDevice: (id: string) => void;
  resumeAnyway: (id: string) => void;
  retry: (id: string) => void;
  pause: (id: string) => void;
  resume: (id: string) => void;
  /** Keeping the files goes through the Undo window; deleting them happens now (the caller confirms first). */
  remove: (id: string, deleteFiles: boolean) => Promise<boolean>;
  /** Speed limit for this download in bytes per second, 0 = no limit. */
  setLimit: (id: string, downLimitBps: number) => void;
  /**
   * Points a `needs_link` or paused download at a new link to the same file; `{ restart: true }` is Start over with
   * this link. The caller shows the result (`relinkOutcome`).
   */
  newLink: (id: string, url: string, options?: DownloadOptions) => Promise<EngineResult>;
  /** The subtitle sheet's target for a finished video, or null. The caller owns the sheet. */
  findSubtitles: (d: DownloadSnapshot) => SubtitleTarget | null;
  /** Opens the page of a link download. */
  openPage: (id: string) => void;
  /** Runs one of `downloadActions`' buttons. */
  run: (d: DownloadSnapshot, action: DownloadAction) => void;
}

export function useDownloadActions(): DownloadActions {
  const router = useRouter();
  const { showNotice, pauseDownload, resumeDownload, retryDownload, removeDownload, setDownloadLimits, refreshDownloadUrl, resumeHeldNotice } = useEngineActions();
  const inFlightRef = useRef(new Set<string>());

  const open = useCallback(
    (id: string) => {
      void openWithHelp(() => maglevEngine.openDownload(id), { showNotice, showFolder: () => maglevEngine.openDownloadFolder(id) });
    },
    [showNotice],
  );
  const openFolder = useCallback(
    (id: string) => {
      void maglevEngine.openDownloadFolder(id).then((res) => {
        if (!res.ok) showNotice({ message: res.debugMessage || OPEN_FOLDER_FAILED_TEXT });
      });
    },
    [showNotice],
  );
  const share = useCallback(
    (id: string) => {
      void maglevEngine.shareDownload(id).then((res) => {
        if (!res.ok) showNotice({ message: res.debugMessage || SHARE_FAILED_TEXT });
      });
    },
    [showNotice],
  );
  const retry = useCallback((id: string) => void retryDownload(id), [retryDownload]);
  const allowDevice = useCallback(
    (id: string) => {
      void maglevEngine.allowLanHost(id).then((res) => {
        if (!res.ok) showNotice({ message: allowDeviceFailureText(res.code, res.debugMessage) });
        else retry(id);
      });
    },
    [showNotice, retry],
  );
  const resumeAnyway = useCallback(
    (id: string) => {
      void maglevEngine.resumeDownloadAnyway(id).then((res) => {
        if (!res.ok) showNotice({ message: res.debugMessage || notices.common.retryFailed });
        else if (res.held) resumeHeldNotice(res.forOthers);
      });
    },
    [showNotice, resumeHeldNotice],
  );
  const pause = useCallback((id: string) => void pauseDownload(id), [pauseDownload]);
  const resume = useCallback((id: string) => void resumeDownload(id), [resumeDownload]);
  const remove = useCallback((id: string, deleteFiles: boolean) => removeDownload(id, deleteFiles), [removeDownload]);
  const setLimit = useCallback((id: string, bps: number) => void setDownloadLimits(id, bps), [setDownloadLimits]);
  const newLink = refreshDownloadUrl;
  const findSubtitles = useCallback((d: DownloadSnapshot) => downloadTarget(d), []);
  const openPage = useCallback((id: string) => router.push({ pathname: '/download/[id]', params: { id } }), [router]);

  const run = useCallback(
    (d: DownloadSnapshot, action: DownloadAction) => {
      const route = actionRoute(action.kind, action.route);
      if (route) {
        router.push(route as never);
        return;
      }
      switch (action.kind) {
        case 'pause':
          pause(d.id);
          break;
        case 'stopRecording':
          void maglevEngine.stopLiveRecording(d.id).then((res) => {
            if (!res.ok) showNotice({ message: res.debugMessage || 'Could not stop this recording.' });
          });
          break;
        case 'resume':
          resume(d.id);
          break;
        case 'retry':
        case 'restart':
        // On a finished download whose file is gone, the engine's retry is Download again (from 0, same name).
        case 'downloadAgain':
          retry(d.id);
          break;
        // The page opens the sheet that asks what to do with the file already there.
        case 'chooseExisting':
        case 'newLink':
          openPage(d.id);
          break;
        case 'freshLink':
          if (inFlightRef.current.has(d.id)) break;
          // A debrid file: its job asks the service for a new link, keeping the bytes already here.
          if (d.debridJobId) {
            inFlightRef.current.add(d.id);
            void maglevEngine
              .debridRefreshLink(d.debridJobId)
              .then((res) => {
                if (!res.ok) showNotice({ message: res.debugMessage || FRESH_LINK_FAILED_TEXT });
              })
              .finally(() => {
                inFlightRef.current.delete(d.id);
              });
            break;
          }
          inFlightRef.current.add(d.id);
          // The Update button: update yt-dlp, then the refresh the app already tried by itself; when it can't, the card keeps its text and the page takes a pasted link.
          void refreshVideoSiteDownload(d, refreshDownloadUrl, true)
            .then((res) => {
              if (!res.ok) showNotice({ message: FRESH_LINK_FAILED_TEXT });
            })
            .finally(() => {
              inFlightRef.current.delete(d.id);
            });
          break;
        case 'open':
          open(d.id);
          break;
        case 'allowDevice':
          allowDevice(d.id);
          break;
        case 'resumeAnyway':
          resumeAnyway(d.id);
          break;
        // 'remove' is the card's own sheet step (it calls onPress); the page has Remove in its menu.
      }
    },
    [router, pause, resume, retry, openPage, open, allowDevice, resumeAnyway, refreshDownloadUrl, showNotice],
  );

  return useMemo(
    () => ({ open, openFolder, share, allowDevice, resumeAnyway, retry, pause, resume, remove, setLimit, newLink, findSubtitles, openPage, run }),
    [open, openFolder, share, allowDevice, resumeAnyway, retry, pause, resume, remove, setLimit, newLink, findSubtitles, openPage, run],
  );
}
