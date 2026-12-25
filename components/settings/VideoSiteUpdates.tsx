import React, { useCallback, useEffect, useState } from 'react';
import { Pressable } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { maglevEngine } from 'maglev-engine';
import { useMaglevEngine } from '../../context/EngineContext';
import { Button, ExperimentalTag, ListRow, SectionHeader, TextField, Toggle } from '../ui';
import { Caption, Card } from './SettingsParts';
import { listsCopy, notices } from '../../constants/copy';
import { videoSitesCopy } from '../../constants/selfUpdateCopy';
import { useUpdatePrefs } from '../../utils/prefs/update';
import { getVideoSitesReport, type VideoSitesReport } from '../../utils/videoSitesStatus';
import { relativeTime } from '../../utils/feeds';

/** The library's version name already reads "yt-dlp 2026.11.23"; keep only the number so the copy says yt-dlp once. */
const bareVersion = (v: string | null | undefined): string | null => (v ? v.replace(/^yt-dlp\s+/i, '') : null);

/** Notice text for the video site reader's Check now button. A failure says which kind, from the updater's record. */
function readerNotice(status: string, rawVersion: string | null, report: VideoSitesReport | null): string {
  const version = bareVersion(rawVersion);
  const n = videoSitesCopy.notices;
  if (status === 'updated') return n.updated(version);
  if (status === 'current') return n.current(version);
  if (report?.result === 'rolledBack') return n.rolledBack;
  if (report?.result === 'blocked') return n.blocked;
  return n.failed;
}

/** The line under the reader row: why the last check didn't update, or that the built-in copy still runs. */
function readerResult(report: VideoSitesReport | null): string | null {
  if (!report) return null;
  const r = videoSitesCopy.results;
  // The run's own words (Python errors) stay in the debug log; Settings only says which kind of failure it was.
  if (report.result === 'rolledBack') {
    if (report.errorKind === 'timeout') return `${r.rolledBack}\n${r.rolledBackTimeout}`;
    return report.error ? `${r.rolledBack}\n${r.rolledBackError}` : r.rolledBack;
  }
  if (report.result === 'blocked') return r.blocked;
  if (report.result === 'failed') return r.failed(report.error);
  return report.builtIn ? videoSitesCopy.builtIn : null;
}

/** The updater's own report; where it isn't there (an older native build), the version and check time alone. */
async function readReport(): Promise<VideoSitesReport> {
  const full = await getVideoSitesReport();
  if (full) return full;
  const r = await maglevEngine.videoSitesStatus();
  return { version: r.version, lastCheckAt: r.lastCheckAt, result: null, error: null, errorKind: null, builtIn: false };
}

const VIDEO_SITES_CAPTION = "The part that reads video links from YouTube, X, Instagram and more. Experimental: some sites may fail. It downloads yt-dlp's newest release from GitHub in the background.";

/** Long-press a diagnostic report to copy its complete, untruncated contents. */
function CopyableDiagnosticLog({ children, copyText }: { children: React.ReactNode; copyText: string }) {
  const { showNotice } = useMaglevEngine();
  const copy = useCallback(async () => {
    try {
      await Clipboard.setStringAsync(copyText);
      showNotice({ message: notices.inline.logsCopied }, 2200);
    } catch (error) {
      showNotice({ message: error instanceof Error ? error.message : notices.inline.logsCopyFailed, error: true }, 3500);
    }
  }, [copyText, showNotice]);
  return (
    <Pressable onLongPress={() => void copy()} delayLongPress={450} accessibilityRole="button" accessibilityHint="Long-press to copy the complete diagnostic log">
      <Caption>{children}</Caption>
      <Caption>Long-press to copy full log</Caption>
    </Pressable>
  );
}

/** Temporary read-only gate before adding Streamlink to the embedded Python runtime. */
function PythonRuntimeDiagnostic() {
  const [running, setRunning] = useState(false);
  const [report, setReport] = useState<Awaited<ReturnType<typeof maglevEngine.pythonRuntimeProbe>> | null>(null);
  const run = useCallback(async () => {
    setRunning(true);
    try {
      setReport(await maglevEngine.pythonRuntimeProbe());
    } catch (error) {
      setReport({ ok: false, stage: 'ui', message: error instanceof Error ? error.message : String(error) });
    } finally {
      setRunning(false);
    }
  }, []);
  return (
    <>
      <SectionHeader title="Python runtime diagnostic" trailing={<ExperimentalTag />} />
      <Caption>Read-only check of the embedded Python runtime and bundled yt-dlp baseline. This does not install or update Streamlink.</Caption>
      <Card>
        <ListRow
          title="Python runtime"
          subtitle={report ? (report.ok ? 'Diagnostic passed' : `Diagnostic failed · ${report.stage ?? 'unknown stage'}`) : 'Check whether the embedded runtime starts correctly.'}
          accessory={
            <Button
              label="Run diagnostic"
              variant="secondary"
              loading={running}
              onPress={() => void run()}
              accessibilityLabel="Run Python runtime diagnostic"
            />
          }
        />
        {report ? <CopyableDiagnosticLog copyText={JSON.stringify(report, null, 2)}>{JSON.stringify(report, null, 2)}</CopyableDiagnosticLog> : null}
      </Card>
    </>
  );
}

function StreamlinkLiveUrlTest() {
  const [url, setUrl] = useState('');
  const [running, setRunning] = useState(false);
  const [report, setReport] = useState<Awaited<ReturnType<typeof maglevEngine.streamlinkLiveTest>> | null>(null);
  const run = useCallback(async () => {
    const target = url.trim();
    if (!target) return;
    setRunning(true);
    try { setReport(await maglevEngine.streamlinkLiveTest(target)); }
    catch (error) { setReport({ ok: false, stage: 'ui', message: error instanceof Error ? error.message : String(error) }); }
    finally { setRunning(false); }
  }, [url]);
  const resultText = report ? [
    report.ok ? 'Live stream resolved successfully' : 'Live stream could not be resolved',
    report.platform ? 'Platform: ' + report.platform : null,
    report.streamType ? 'Stream type: ' + report.streamType : null,
    report.qualities?.length ? 'Available qualities: ' + report.qualities.join(', ') : null,
    report.stage ? 'Stage: ' + report.stage : null,
    report.errorType ? 'Error: ' + report.errorType : null,
    report.message,
    report.output,
  ].filter(Boolean).join('\\n') : null;
  return (
    <>
      <SectionHeader title="Live stream URL test" trailing={<ExperimentalTag />} />
      <Caption>Paste a live-room link you found on BIGO or TikTok. This checks whether Streamlink can resolve it and lists available qualities. It does not record or play the stream.</Caption>
      <Card>
        <TextField value={url} onChangeText={(value) => { setUrl(value); setReport(null); }} placeholder="Paste BIGO or TikTok live-room URL" accessibilityLabel="BIGO or TikTok live-room URL" autoCapitalize="none" autoCorrect={false} keyboardType="url" multiline minLines={2} maxLines={4} mono onSurface />
        <Button label="Test live stream" variant="secondary" loading={running} disabled={!url.trim() || running} onPress={() => void run()} accessibilityLabel="Test pasted live stream URL" />
        {report ? <CopyableDiagnosticLog copyText={JSON.stringify(report, null, 2)}>{resultText}</CopyableDiagnosticLog> : null}
      </Card>
    </>
  );
}

function StreamlinkRuntimeChecker() {
  const [running, setRunning] = useState(false);
  const [report, setReport] = useState<Awaited<ReturnType<typeof maglevEngine.streamlinkRuntimeProbe>> | null>(null);
  const [nativeRunning, setNativeRunning] = useState(false);
  const [nativeReport, setNativeReport] = useState<Awaited<ReturnType<typeof maglevEngine.streamlinkNativeImportProbe>> | null>(null);
  const [smokeRunning, setSmokeRunning] = useState(false);
  const [smokeReport, setSmokeReport] = useState<Awaited<ReturnType<typeof maglevEngine.streamlinkSmokeTest>> | null>(null);
  const runNative = useCallback(async () => {
    setNativeRunning(true);
    try { setNativeReport(await maglevEngine.streamlinkNativeImportProbe()); }
    catch (error) { setNativeReport({ ok: false, stage: 'ui', message: error instanceof Error ? error.message : String(error) }); }
    finally { setNativeRunning(false); }
  }, []);
  const run = useCallback(async () => {
    setRunning(true);
    try { setReport(await maglevEngine.streamlinkRuntimeProbe()); }
    catch (error) { setReport({ ok: false, stage: 'ui', message: error instanceof Error ? error.message : String(error) }); }
    finally { setRunning(false); }
  }, []);
  const runSmoke = useCallback(async () => {
    setSmokeRunning(true);
    try { setSmokeReport(await maglevEngine.streamlinkSmokeTest()); }
    catch (error) { setSmokeReport({ ok: false, stage: 'ui', message: error instanceof Error ? error.message : String(error) }); }
    finally { setSmokeRunning(false); }
  }, []);
  const deps = report?.dependencies ? Object.entries(report.dependencies).map(([name, item]) => (item.ok ? '✓ ' : '✗ ') + name + (item.error ? ' — ' + item.error : '')).join('\n') : null;
  const installed = report ? (report.installedVersion ? 'Installed: ' + report.installedVersion : 'Streamlink is not installed') : 'Check the embedded Python runtime for Streamlink.';
  const update = report?.latestVersion ? (report.updateAvailable ? 'Update available: ' : 'Latest published version: ') + report.latestVersion : (report?.updateError ? 'Version check unavailable: ' + report.updateError : null);
  return <>
    <StreamlinkLiveUrlTest />
    <SectionHeader title="Streamlink" trailing={<ExperimentalTag />} />
    <Caption>Read-only check of Streamlink, its runtime dependencies, and the latest published PyPI version. No packages are downloaded or installed.</Caption>
    <Card>
      <ListRow title="Streamlink runtime" subtitle={report ? (report.ok ? 'Runtime check passed' : 'Check incomplete · ' + (report.stage ?? 'unknown stage')) : installed}
        accessory={<Button label="Check Streamlink" variant="secondary" loading={running} onPress={() => void run()} accessibilityLabel="Check Streamlink installation and updates" />} />
      {report ? <CopyableDiagnosticLog copyText={JSON.stringify(report, null, 2)}>{[installed, update, report.message, deps].filter(Boolean).join('\n\n')}</CopyableDiagnosticLog> : null}
      <ListRow
        title="Native dependency compatibility"
        subtitle={nativeReport ? (nativeReport.ok ? 'All native imports and yt-dlp passed' : 'Import test failed · ' + (nativeReport.stage ?? 'unknown stage')) : 'Test lxml, PyCryptodome and CFFI against the existing Python runtime.'}
        accessory={<Button label="Test native imports" variant="secondary" loading={nativeRunning} onPress={() => void runNative()} accessibilityLabel="Test Streamlink native imports" />}
      />
      {nativeReport ? <CopyableDiagnosticLog copyText={JSON.stringify(nativeReport, null, 2)}>{JSON.stringify(nativeReport, null, 2)}</CopyableDiagnosticLog> : null}
      <ListRow
        title="Local HLS playback"
        subtitle={smokeReport ? (smokeReport.ok ? 'Streamlink read the local HLS fixture' : 'Smoke test failed · ' + (smokeReport.stage ?? 'unknown stage')) : 'Test playlist resolution and segment reading without an external stream.'}
        accessory={<Button label="Run HLS test" variant="secondary" loading={smokeRunning} onPress={() => void runSmoke()} accessibilityLabel="Run Streamlink local HLS smoke test" />}
      />
      {smokeReport ? <CopyableDiagnosticLog copyText={JSON.stringify(smokeReport, null, 2)}>{JSON.stringify(smokeReport, null, 2)}</CopyableDiagnosticLog> : null}
    </Card>
  </>;
}
/** "Keeping video sites working": the reader behind video page links changes often, so the app keeps it current. */
export function VideoSiteUpdates() {
  const { showNotice } = useMaglevEngine();
  const [prefs, setPrefs] = useUpdatePrefs();
  const [status, setStatus] = useState<VideoSitesReport | null>(null);
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    let alive = true;
    void readReport().then((r) => {
      if (alive) setStatus(r);
    });
    return () => {
      alive = false;
    };
  }, []);
  const check = useCallback(async () => {
    setChecking(true);
    const res = await maglevEngine.videoSitesUpdate();
    const next = await readReport();
    setChecking(false);
    setStatus(next);
    showNotice({ message: readerNotice(res.ok ? res.status : 'failed', res.ok ? res.version : null, next) }, 3000);
  }, [showNotice]);
  const subtitle = status
    ? [videoSitesCopy.readerLine(bareVersion(status.version), status.lastCheckAt ? relativeTime(status.lastCheckAt) : null), readerResult(status)]
        .filter(Boolean)
        .join('\n')
    : ' ';
  return (
    <>
      <SectionHeader title="Keeping video sites working" trailing={<ExperimentalTag />} />
      <Caption>{VIDEO_SITES_CAPTION}</Caption>
      <Card>
        <ListRow
          title="Keep video sites working"
          subtitle="Update the reader once a day, in the background, on Wi-Fi."
          accessory={
            <Toggle
              value={prefs.videoSitesAuto}
              onValueChange={(videoSitesAuto) => setPrefs({ videoSitesAuto })}
              accessibilityLabel="Keep video sites working"
            />
          }
        />
        <ListRow
          title="Update on mobile data"
          subtitle="Also update when you are not on Wi-Fi."
          accessory={
            <Toggle
              value={prefs.videoSitesMobile}
              onValueChange={(videoSitesMobile) => setPrefs({ videoSitesMobile })}
              accessibilityLabel="Update on mobile data"
            />
          }
        />
        <ListRow
          title="Video site helper"
          subtitle={subtitle}
          accessory={
            <Button
              label={listsCopy.checkNow}
              variant="secondary"
              loading={checking}
              onPress={() => void check()}
              accessibilityLabel="Check now: Video site helper"
            />
          }
        />
      </Card>
      <PythonRuntimeDiagnostic />
      <StreamlinkRuntimeChecker />
    </>
  );
}

