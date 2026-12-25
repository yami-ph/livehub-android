#!/usr/bin/env node
// URL downloads: link parsing, card copy and actions, and the simulator's
// validation and transitions. The Rust side is covered by `cargo test` (http_dl/*).
// Needs Node 22.18+ (runs the TypeScript source directly via type stripping).

process.removeAllListeners('warning');

let failed = 0;
function check(name, cond, extra) {
  if (cond) console.log(`  ok   ${name}`);
  else {
    failed++;
    console.error(`  FAIL ${name}${extra ? ` (${extra})` : ''}`);
  }
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function main() {
  const link = await import('../modules/maglev-engine/src/downloadLink.ts');
  const copy = await import('../utils/downloadCopy.ts');
  const { MockDownloads, mockSizeFor } = await import('../modules/maglev-engine/src/MaglevMockDownloads.ts');

  // ---- links ----
  console.log('links');
  for (const good of ['https://x.test/a.zip', 'http://x.test:8080/a/b.bin?token=1', 'HTTPS://X.TEST/Path']) {
    check(`accepts ${good}`, link.parseDownloadUrl(good).ok === true);
  }
  for (const bad of ['ftp://x.test/a', 'magnet:?xt=urn:btih:abc', 'file:///etc/passwd', 'javascript:alert(1)', 'x.test/a.zip', '', 'https://', 'https:///a', 'https://x.test/a b']) {
    check(`refuses ${JSON.stringify(bad)}`, link.parseDownloadUrl(bad).ok === false);
  }
  check('display drops credentials, query and fragment', link.displayUrl('https://me:secret@files.test:8443/a/b.zip?token=abc#x') === 'https://files.test:8443/a/b.zip');
  check('display of a bare host has a slash', link.displayUrl('https://x.test') === 'https://x.test/');
  check('torrent links are not download links', link.isDownloadLink('https://x.test/a.torrent') === false && link.isDownloadLink('https://x.test/a.torrent?x=1') === false);
  check('plain web links are download links', link.isDownloadLink('https://x.test/movie.mkv') === true);
  check('magnets are not download links', link.isDownloadLink('magnet:?xt=urn:btih:' + 'a'.repeat(40)) === false);
  check('extracts a link from shared text', link.extractHttpUrl('Look at this: https://x.test/a.zip, nice') === 'https://x.test/a.zip');
  check('extract finds nothing in plain text', link.extractHttpUrl('no links here') === null);
  check('name from url decodes and drops the query', link.nameFromUrl('https://x.test/dir/My%20Song.mp3?x=1') === 'My Song.mp3');
  check('name from a bare host is download', link.nameFromUrl('https://x.test/') === 'download');
  check('sanitiser strips paths and bad characters', link.sanitizeFileName('../../a:b*c.txt') === 'a_b_c.txt');
  check('sanitiser never returns empty', link.sanitizeFileName('...') === 'download');

  // ---- card copy ----
  console.log('copy');
  const base = {
    id: 'dl_1', urlDisplay: 'https://x.test/a.bin', name: 'a.bin', state: 'downloading', pausedBy: null, size: 1000,
    downloaded: 250, downBps: 100, eta: 8, segmentsActive: 1, resumable: true, folder: '/d', addedAt: 1, error: null,
  };
  const d = (patch) => ({ ...base, ...patch });
  check('storage full copy', copy.downloadStatus(d({ state: 'paused', pausedBy: 'storage_full' })).lead === 'Storage full');
  check('link expired copy', copy.downloadStatus(d({ state: 'needs_link' })).lead === 'Link expired · Paste new link');
  check('file changed copy', copy.downloadStatus(d({ state: 'error', error: { code: 'FILE_CHANGED', message: 'x' } })).lead === 'That link points to a different file · Start over');
  check('not a file copy', copy.downloadStatus(d({ state: 'error', error: { code: 'NOT_A_FILE', message: 'x' } })).lead === 'This link opens a web page, not a file');
  check('checksum copy', copy.downloadStatus(d({ state: 'error', error: { code: 'CHECKSUM_MISMATCH', message: 'x' } })).lead === "File doesn't match the checksum");
  check('http status shows the engine message', copy.downloadStatus(d({ state: 'error', error: { code: 'HTTP_STATUS', message: 'The server returned an error (500).' } })).lead === 'The server returned an error (500).');
  check('wifi pause copy', copy.downloadStatus(d({ state: 'paused', pausedBy: 'wifi_only' })).lead === 'Waiting for Wi-Fi');
  check('done copy has the size', /^Done · /.test(copy.downloadStatus(d({ state: 'finished', downloaded: 1000 })).text) && copy.downloadStatus(d({ state: 'finished', downloaded: 1000 })).slot === 'size');
  check('downloading shows speed on the right, time left and percent on the left', /\/s$/.test(copy.downloadStatus(d({}), '8s').value) && copy.downloadStatus(d({}), '8s').lead === '8s left' && copy.downloadStatus(d({}), '8s').pct === '25%');
  check('no time left and no speed: Downloading, percent, amount on the right', (() => { const s = copy.downloadStatus(d({ downBps: 0, eta: -1 })); return s.lead === 'Downloading' && s.pct === '25%' && /^250(\.0)? B of 1000(\.0)? B$/.test(s.value) && s.slot === 'amount' && !/ of /.test(s.lead); })());
  check('progress is a fraction', copy.downloadProgress(d({})) === 0.25 && copy.downloadProgress(d({ size: null })) === 0 && copy.downloadProgress(d({ state: 'finished' })) === 1);

  console.log('actions');
  check('downloading pauses', copy.downloadAction(d({}))?.kind === 'pause');
  check('live stream offers Pause first and Stop recording separately', copy.downloadAction(d({ stream: { kind: 'hls', segmentsDone: 3, segmentsTotal: 0, live: true } }))?.kind === 'pause' && copy.downloadActions(d({ stream: { kind: 'hls', segmentsDone: 3, segmentsTotal: 0, live: true } })).map((a) => a.kind).join(',') === 'pause,stopRecording');
  check('direct HTTP live recording also offers Pause and Stop separately', copy.downloadActions(d({ liveRecording: true })).map((a) => a.kind).join(',') === 'pause,stopRecording');
  check('ordinary stream keeps Pause', copy.downloadAction(d({ stream: { kind: 'hls', segmentsDone: 3, segmentsTotal: 10, live: false } }))?.kind === 'pause');
  check('queued pauses', copy.downloadAction(d({ state: 'queued' }))?.kind === 'pause');
  check('user pause resumes', copy.downloadAction(d({ state: 'paused', pausedBy: 'user' }))?.kind === 'resume');
  check('storage full pause offers Resume first, then Free up space', copy.downloadAction(d({ state: 'paused', pausedBy: 'storage_full' }))?.kind === 'resume');
  check('rule pause offers Resume anyway (0.14)', copy.downloadAction(d({ state: 'paused', pausedBy: 'schedule' }))?.kind === 'resumeAnyway');
  check('governance pause with nothing to override or change has no button', copy.downloadAction(d({ state: 'paused', pausedBy: 'network_unvalidated' })) === null && copy.downloadAction(d({ state: 'paused', pausedBy: 'offline' })) === null);
  check('a background stop offers a plain Resume', copy.downloadAction(d({ state: 'paused', pausedBy: 'fgs_timeout' }))?.kind === 'resume');
  check('needs link offers a new link', copy.downloadAction(d({ state: 'needs_link' }))?.kind === 'newLink');
  // A file a debrid job started never offers a pasted link: its job gets a fresh one from the service.
  const kid = (o) => d({ debridJobId: 'dj_1', ...o });
  check('debrid child waiting for a link never says Paste new link', !/Paste new link/.test(copy.downloadStatus(kid({ state: 'needs_link' })).lead));
  check('debrid child waiting says Getting a fresh link from TorBox', copy.downloadStatus(kid({ state: 'needs_link' }), undefined, {}, { debrid: { service: 'torbox' } }).lead === 'Getting a fresh link from TorBox');
  check('debrid child says the job\'s stop when the job stopped', copy.downloadStatus(kid({ state: 'needs_link' }), undefined, {}, { debrid: { service: 'torbox', stoppedTitle: 'TorBox signed you out' } }).lead === 'TorBox signed you out');
  check('debrid child offers a fresh link, never newLink', eq(copy.downloadActions(kid({ state: 'needs_link' })).map((a) => a.kind), ['freshLink']) && copy.downloadAction(kid({ state: 'needs_link' })).label === 'Get a fresh link');
  check('debrid child refused as a site asks for a fresh link too', eq(copy.downloadActions(kid({ state: 'error', error: { code: 'LINK_REFUSED', message: '' } })).map((a) => a.kind), ['freshLink']));
  check('debrid child never needsNewLink and has no caption', !copy.needsNewLink(kid({ state: 'needs_link' })) && copy.downloadCaption(kid({ state: 'needs_link', error: { code: 'AUTH_REQUIRED', message: '' } })) === null);
  check('a debrid child that is running keeps its ordinary actions', copy.downloadAction(kid({ state: 'downloading' }))?.kind === 'pause');
  check('file changed offers restart', copy.downloadAction(d({ state: 'error', error: { code: 'FILE_CHANGED', message: '' } }))?.kind === 'restart');
  check('other errors offer retry', copy.downloadAction(d({ state: 'error', error: { code: 'NETWORK', message: '' } }))?.kind === 'retry');
  check('finished offers only Open', copy.downloadAction(d({ state: 'finished' }))?.kind === 'open');
  check('remove copy differs for a finished download', copy.removeCopy(d({ state: 'finished' })).keepLabel === 'Remove (keep file)' && copy.removeCopy(d({})).keepLabel.includes('partial'));

  // ---- recovery copy and actions ----
  console.log('recovery');
  const err = (code, extra) => d({ state: 'error', error: { code, message: 'x', ...extra } });
  const kinds = (x) => copy.downloadActions(x).map((a) => a.kind).join(',');
  check('auth needs sign-in label', copy.downloadStatus(d({ state: 'needs_link', error: { code: 'AUTH_REQUIRED', message: '' } })).lead === 'Needs sign-in · Paste new link');
  check('not a file offers Remove, not Retry', kinds(err('NOT_A_FILE')) === 'remove');
  check('checksum offers Remove, not Retry', kinds(err('CHECKSUM_MISMATCH')) === 'remove');
  check('permission offers Pick folder again then Retry', kinds(err('PERMISSION')) === 'pickFolder,retry' && copy.downloadStatus(err('PERMISSION')).lead === "Can't write to folder" && copy.downloadStatus(err('PERMISSION')).text.includes("Maglev can't write to that folder."));
  check('network offers Retry', kinds(err('NETWORK')) === 'retry');
  check('5xx and 404 both offer Retry', kinds(err('HTTP_STATUS', { httpStatus: 503 })) === 'retry' && kinds(err('HTTP_STATUS', { httpStatus: 404 })) === 'retry' && kinds(err('HTTP_STATUS', { httpStatus: 429 })) === 'retry');
  check('unknown code is a generic retry', kinds(err('WHATEVER')) === 'retry' && copy.downloadStatus(d({ state: 'error', error: null })).lead === 'Something went wrong');
  check('offline pause', copy.downloadStatus(d({ state: 'paused', pausedBy: 'offline' })).lead === 'No internet connection' && copy.downloadAction(d({ state: 'paused', pausedBy: 'offline' })) === null);
  check('folder gone pause offers Pick folder again', copy.downloadStatus(d({ state: 'paused', pausedBy: 'storage_unavailable' })).lead === 'Folder not available' && copy.downloadStatus(d({ state: 'paused', pausedBy: 'storage_unavailable' })).tone === 'danger' && /SD card/.test(copy.downloadStatus(d({ state: 'paused', pausedBy: 'storage_unavailable' })).text) && kinds(d({ state: 'paused', pausedBy: 'storage_unavailable' })) === 'pickFolder');
  check('folder gone error', copy.downloadStatus(err('STORAGE_UNAVAILABLE')).lead === 'Folder not available' && /SD card/.test(copy.downloadStatus(err('STORAGE_UNAVAILABLE')).text) && kinds(err('STORAGE_UNAVAILABLE')) === 'pickFolder');
  check('too big for the card', copy.downloadStatus(err('FILE_TOO_LARGE')).lead === "This file is bigger than the card's format allows (4 GB). Use phone storage." && kinds(err('FILE_TOO_LARGE')) === 'pickFolder');
  check('local redirect is blocked, Remove only', copy.downloadStatus(err('LOCAL_REDIRECT')).lead === 'A redirect tried to send Maglev to a device on your network, so it stopped.' && kinds(err('LOCAL_REDIRECT')) === 'remove');
  check('policy block opens settings', copy.downloadStatus(err('BLOCKED')).lead === 'Blocked by your Wi-Fi-only or VPN setting.' && kinds(err('BLOCKED')) === 'openNetworkSettings,retry');
  check('wifi pause offers mobile data and the setting', kinds(d({ state: 'paused', pausedBy: 'wifi_only' })) === 'resumeAnyway,openNetworkSettings' && copy.downloadActions(d({ state: 'paused', pausedBy: 'wifi_only' }))[1].route === '/settings/network');
  check('battery pause offers Resume anyway', copy.downloadAction(d({ state: 'paused', pausedBy: 'battery' }))?.label === 'Resume anyway');
  check('settings actions have routes', copy.actionRoute('pickFolder') === '/settings/storage' && copy.actionRoute('openNetworkSettings') === '/settings/network' && copy.actionRoute('retry') === null);
  const pv = (code, status) => copy.probeErrorView(code, 'm', status);
  check('probe: page and sign-in say Paste another link', pv('NOT_A_FILE').primary === 'pasteAnother' && pv('AUTH_REQUIRED').primary === 'pasteAnother');
  check('probe: page copy is exact', pv('NOT_A_FILE').body === 'This is a web page, not a file. On the page, long-press the download button, tap Copy link address, then paste it here.');
  check('probe: sign-in copy is exact', pv('AUTH_REQUIRED').body === 'This site wants you to sign in. Sign in on the site in your browser, copy the download link again, and paste it here.');
  check('probe: network and 5xx keep Try again, 404 does not', pv('NETWORK').primary === 'retry' && pv('HTTP_STATUS', 502).primary === 'retry' && pv('HTTP_STATUS', 404).primary === 'pasteAnother');

  check('probe: blocked offers settings and Add anyway, not Try again', pv('BLOCKED').primary === 'blocked' && /Open settings/.test(pv('BLOCKED').body) && /add it anyway and it starts when downloads are allowed/.test(pv('BLOCKED').body) && pv('blocked').primary === 'blocked');
  check('probe: other codes are not blocked', pv('BLOCKED_X').primary === 'retry');
  check('paused tags: storage_unavailable is a folder problem, storage_full is a full disk', copy.downloadStatus(d({ state: 'paused', pausedBy: 'storage_unavailable' })).lead !== copy.downloadStatus(d({ state: 'paused', pausedBy: 'storage_full' })).lead && kinds(d({ state: 'paused', pausedBy: 'storage_unavailable' })) === 'pickFolder' && kinds(d({ state: 'paused', pausedBy: 'storage_full' })) === 'resume,freeSpace' && !copy.isGovernancePause('storage_unavailable') && !copy.isGovernancePause('storage_full'));

  check('LAN_ADDRESS copy and actions', copy.downloadStatus(err('LAN_ADDRESS')).lead === 'This address points to a device on your network.' && kinds(err('LAN_ADDRESS')) === 'allowDevice,remove' && copy.downloadAction(err('LAN_ADDRESS')).label === 'Allow this device' && /Only do this for devices you trust/.test(copy.downloadCaption(err('LAN_ADDRESS'))));
  check('LAN_ADDRESS matches exactly', kinds(err('LAN_ADDRESS_X')) === 'retry' && kinds(err('LOCAL_REDIRECT')) === 'remove');
  check('probe: LAN_ADDRESS offers Allow this device', pv('LAN_ADDRESS').primary === 'allowDevice' && /allow this device/.test(pv('LAN_ADDRESS').body));
  check('allow device failures are plain', /find that device/.test(copy.allowDeviceFailureText('NETWORK')) && /anymore/.test(copy.allowDeviceFailureText('INVALID_STATE')) && copy.allowDeviceFailureText('NOT_FOUND', 'Gone') === 'Gone');

  // ---- torrents, pasted text and the share marker ----
  console.log('routing');
  const mag = 'magnet:?xt=urn:btih:' + 'a'.repeat(40);
  check('magnet is a torrent source', link.isTorrentSource(mag) && link.isTorrentSource('https://x.test/a.torrent?x=1') && !link.isTorrentSource('https://x.test/a.zip'));
  check('paste extracts the link from text', link.normalizeIncoming('Get it here https://x/a.zip') === 'https://x/a.zip');
  check('paste keeps a magnet whole', link.normalizeIncoming(mag + '&tr=http://t.test/announce') === mag + '&tr=http://t.test/announce');
  check('share route carries the marker', link.sharedDownloadRoute('https://x.test/a.zip?b=1') === '/add-download?url=https%3A%2F%2Fx.test%2Fa.zip%3Fb%3D1&from=share');
  check('share marker opens only with a link', link.isShareOpen({ url: 'https://x/a', from: 'share' }) && !link.isShareOpen({ url: 'https://x/a' }) && !link.isShareOpen({ from: 'share' }) && !link.isShareOpen({ url: 'https://x/a', from: 'other' }));
  for (const forged of [
    '/add-download?url=https%3A%2F%2Fevil.test%2Fa&from=share',
    'maglev://add-download?url=https%3A%2F%2Fevil.test%2Fa&from=share',
    '/add-download?from=share&url=x',
    '/add-download?url=x&%66rom=share',
    '/add-download?url=x&FROM=share',
    '/add-download?url=x&from=share&from=share#h',
  ]) {
    const out = link.stripShareMarker(forged);
    check(`forged marker is stripped: ${forged}`, !/from/i.test(out.replace(/^[^?]*/, '').replace(/https?%3A[^&]*/i, '')) && out.includes('url=') );
  }
  check('strip leaves other params and plain paths alone', link.stripShareMarker('/add-download?url=x&y=1') === '/add-download?url=x&y=1' && link.stripShareMarker('/settings/storage') === '/settings/storage');
  check('strip removes an empty query', link.stripShareMarker('/add-download?from=share') === '/add-download');
  check('a url value containing from=share is kept', link.stripShareMarker('/add-download?url=' + encodeURIComponent('https://x/a?from=share')).includes('url=https%3A%2F%2Fx%2Fa%3Ffrom%3Dshare'));

  // ---- simulator ----
  console.log('simulator');
  let blocked = null;
  let changes = 0;
  const m = new MockDownloads({ blockedReason: () => blocked, folder: () => '/storage/Download/Maglev', changed: () => changes++ });
  const find = (id) => m.snapshots().find((s) => s.id === id);
  const run = (n) => { for (let i = 0; i < n; i++) m.step(1); };

  check('ftp is INVALID_SOURCE', (await m.add('ftp://x.test/a', {})).code === 'INVALID_SOURCE');
  check('magnet is INVALID_SOURCE', (await m.add('magnet:?xt=urn:btih:abc', {})).code === 'INVALID_SOURCE');
  check('segments 0 is INVALID_ARGUMENT', (await m.add('https://x.test/a.bin', { segments: 0 })).code === 'INVALID_ARGUMENT');
  check('segments 33 is INVALID_ARGUMENT', (await m.add('https://x.test/a.bin', { segments: 33 })).code === 'INVALID_ARGUMENT');
  check('segments 32 is accepted', (await m.add('https://x.test/b.bin', { segments: 32 })).ok === true);
  check('a checksum is UNSUPPORTED', (await m.add('https://x.test/a.bin', { expectedHash: { alg: 'sha256', hex: 'ab' } })).code === 'UNSUPPORTED');
  check('probe 404 is HTTP_STATUS with the status', eq(
    (({ code, httpStatus }) => ({ code, httpStatus }))(await m.probeUrl('https://x.test/404/a.bin', {})),
    { code: 'HTTP_STATUS', httpStatus: 404 },
  ));
  check('probe of a page is NOT_A_FILE', (await m.probeUrl('https://x.test/index.html', {})).code === 'NOT_A_FILE');
  check('probe of a signed-in link is AUTH_REQUIRED', (await m.probeUrl('https://x.test/auth/a.bin', {})).code === 'AUTH_REQUIRED');
  check('probe offline is NETWORK', (await m.probeUrl('https://offline.test/a.bin', {})).code === 'NETWORK');
  const probe = await m.probeUrl('https://x.test/a.bin?token=1', {});
  check('probe ok gives name, size, resume and a clean display', probe.ok && probe.name === 'a.bin' && probe.size === mockSizeFor('https://x.test/a.bin') && probe.resumable === true && probe.urlDisplay === 'https://x.test/a.bin');
  check('probe of a server without resume', (await m.probeUrl('https://x.test/noresume/a.bin', {})).resumable === false);

  const a = await m.add('https://x.test/a.bin', {});
  check('add resolves first', a.ok && find(a.id).state === 'resolving');
  check('duplicate link is refused with the id', (await m.add('https://x.test/a.bin', {})).id === a.id);
  run(1);
  check('probe ok then downloading', find(a.id).state === 'downloading' && find(a.id).size === mockSizeFor('https://x.test/a.bin'));
  run(2);
  check('bytes and speed move', find(a.id).downloaded > 0 && find(a.id).downBps > 0 && find(a.id).eta > 0);
  check('pause is user pause', m.pause(a.id).ok && find(a.id).state === 'paused' && find(a.id).pausedBy === 'user');
  blocked = 'wifi_only';
  blocked = null;
  run(2);
  check('user pause wins over governance clearing', find(a.id).state === 'paused');
  check('resume queues then downloads', m.resume(a.id).ok && find(a.id).state === 'queued');
  run(1);
  check('resumed download continues', find(a.id).state === 'downloading');
  const heldBefore = find(a.id).downloaded;
  blocked = 'wifi_only';
  run(1);
  check('governance pauses with its tag', find(a.id).state === 'paused' && find(a.id).pausedBy === 'wifi_only' && find(a.id).downloaded >= heldBefore);
  blocked = null;
  run(2);
  check('governance clear resumes by itself', find(a.id).state === 'downloading');
  check('pause of an unknown id is NOT_FOUND', m.pause('dl_nope').code === 'NOT_FOUND');
  check('retry of a healthy download is INVALID_STATE', m.retry(a.id).code === 'INVALID_STATE');

  // run to the end
  run(400);
  check('finishes (verifying, then finished)', find(a.id).state === 'finished');
  check('finished card is done', copy.downloadProgress(find(a.id)) === 1);

  // errors
  const nf = await m.add('https://x.test/404/gone.bin', {});
  run(1);
  check('probe 404 on add is Error(HTTP_STATUS)', find(nf.id).state === 'error' && find(nf.id).error.code === 'HTTP_STATUS' && find(nf.id).error.httpStatus === 404);
  const page = await m.add('https://x.test/page.html', {});
  run(1);
  check('a page is Error(NOT_A_FILE)', find(page.id).error.code === 'NOT_A_FILE');
  const auth = await m.add('https://x.test/auth/private.bin', {});
  run(1);
  check('probe 403 needs a link', find(auth.id).state === 'needs_link' && find(auth.id).error.code === 'AUTH_REQUIRED');
  check('retry re-probes', m.retry(nf.id).ok && find(nf.id).state === 'resolving');

  // link expiry and a new link
  const ex = await m.add('https://x.test/expire/big.bin?sig=1', {});
  run(1);
  const exSize = find(ex.id).size;
  run(400);
  check('an expiring link needs a new link half way', find(ex.id).state === 'needs_link' && find(ex.id).downloaded > 0);
  check('a new link for a refresh only works in needs_link', (await m.refreshUrl(a.id, 'https://x.test/a.bin', {})).code === 'INVALID_STATE');
  check('a different file is FILE_CHANGED', (await m.refreshUrl(ex.id, 'https://x.test/expire/other.bin', {})).code === 'FILE_CHANGED' && find(ex.id).state === 'error');
  check('retry after FILE_CHANGED starts from zero', m.retry(ex.id).ok && find(ex.id).downloaded === 0);
  run(1);
  const ex2 = await m.add('https://y.test/expire/same.bin?sig=1', {});
  run(1);
  run(400);
  check('second expiring link expires', find(ex2.id).state === 'needs_link');
  check('the same file under a new query is accepted', (await m.refreshUrl(ex2.id, 'https://y.test/expire/same.bin?sig=2', {})).ok && find(ex2.id).state === 'queued');
  run(400);
  check('the refreshed download finishes', find(ex2.id).state === 'finished');
  void exSize;

  const ch = await m.add('https://x.test/changed/file.bin', {});
  run(1);
  run(400);
  check('a changed file is Error(FILE_CHANGED)', find(ch.id).state === 'error' && find(ch.id).error.code === 'FILE_CHANGED');
  check('restart shows the restart action', copy.downloadAction(find(ch.id)).kind === 'restart');

  // options
  const paused = await m.add('https://x.test/paused.bin', { paused: true });
  run(2);
  check('paused option starts paused', find(paused.id).state === 'paused' && find(paused.id).pausedBy === 'user');
  const lim = await m.add('https://x.test/limited.bin', { downLimitBps: 1000 });
  check('limit option is accepted', lim.ok && m.setLimits(lim.id, { downLimitBps: 500 }).ok);
  check('limit on an unknown id is NOT_FOUND', m.setLimits('dl_nope', { downLimitBps: 1 }).code === 'NOT_FOUND');

  // remove
  check('remove drops the row', m.remove(paused.id, true).ok && !find(paused.id));
  check('remove of an unknown id is NOT_FOUND', m.remove('dl_nope', false).code === 'NOT_FOUND');
  check('the simulator told the app about its changes', changes > 0);

  // ---- unknown size, stall, open, sign-in ----
  console.log('unknown size, stall, open');
  const unk = d({ size: null, downloaded: 120 * 1024 * 1024, downBps: 1000, eta: -1 });
  check('unknown size is indeterminate with bytes so far', copy.isIndeterminate(unk) && copy.downloadStatus(unk).lead === 'Downloading' && !copy.downloadStatus(unk).pct && /\/s$/.test(copy.downloadStatus(unk).value), JSON.stringify(copy.downloadStatus(unk)));
  check('unknown size without speed shows the downloaded bytes on the right', (() => { const s = copy.downloadStatus({ ...unk, downBps: 0 }); return /^120(\.0)? MB$/.test(s.value) && s.slot === 'amount'; })());
  check('known size is not indeterminate', !copy.isIndeterminate(d({})));
  check('unknown size label has bytes, not a percent', /so far$/.test(copy.downloadProgressLabel(unk)) && copy.downloadProgressLabel(d({})) === '25 percent');
  check('finished with no size is not unknown', !copy.isSizeUnknown(d({ state: 'finished', size: null })));
  check('stalled shows Waiting for the server', copy.downloadStatus(d({ stalled: true })).lead === 'Waiting for the server' && copy.downloadCaption(d({ stalled: true })) === 'Waiting for the server');
  check('not stalled has no caption', copy.downloadCaption(d({ stalled: false })) === null && copy.downloadCaption(d({})) === null);
  check('stalled error reads plainly and retries', copy.downloadStatus(err('STALLED')).lead === 'The server stopped sending data.' && kinds(err('STALLED')) === 'retry');
  check('finished offers Open', kinds(d({ state: 'finished' })) === 'open' && copy.downloadAction(d({ state: 'finished' })).label === 'Open');
  check('NO_APP text', copy.openFailureText('NO_APP', 'x') === 'No app on this phone can open this file.');
  check('other open errors get the plain line, never the engine text', ['INTERNAL', 'ENGINE_UNAVAILABLE', 'WHATEVER', undefined].every((c) => copy.openFailureText(c) === "Couldn't open that file."));
  check('AUTH_REQUIRED error asks for the link again', copy.downloadStatus(err('AUTH_REQUIRED')).lead === 'This link needs you to sign in again. Paste the link again.' && kinds(err('AUTH_REQUIRED')) === 'newLink' && copy.needsNewLink(err('AUTH_REQUIRED')));
  check('codes match exactly', kinds(err('STALLED_X')) === 'retry' && copy.downloadStatus(err('STALLED_X')).lead === 'x');

  const held = d({ state: 'paused', pausedBy: 'user', existing: { kind: 'finished', own: true, checked: true, size: 10, height: null, durationSecs: null, tracks: [] } });
  check('a file already there says so and offers Choose, never Resume', copy.downloadStatus(held).text.startsWith('Already here · choose') && kinds(held) === 'chooseExisting' && copy.downloadAction(held).label === 'Choose');
  check('without a file already there a user pause still offers Resume', kinds(d({ state: 'paused', pausedBy: 'user' })) === 'resume');

  if (failed) {
    console.error(`\n${failed} failed`);
    process.exit(1);
  }
  console.log('\nurl-download tests passed');
}
main();
