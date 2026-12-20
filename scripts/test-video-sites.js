#!/usr/bin/env node
// Video sites (prototype): host detection, the quality list built from saved
// yt-dlp output (YouTube pair, X single file, Instagram single file), error copy, the `parts` options shape, and
// source checks of the Kotlin, Rust and screen wiring. Pure; no network. Needs Node 22.18+ (type stripping).
//   node scripts/test-video-sites.js
process.removeAllListeners('warning');
const fs = require('fs');
const { readRustModule } = require('./lib/rust-module');
const path = require('path');

let failed = 0;
function check(name, cond, extra) {
  if (cond) console.log(`  ok   ${name}`);
  else {
    failed++;
    console.error(`  FAIL ${name}${extra !== undefined ? ` (${JSON.stringify(extra)})` : ''}`);
  }
}
const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
/** Every .kt file under a folder of the engine module, joined. */
const ktUnder = (rel) => {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
      if (e.isDirectory()) walk(`${d}/${e.name}`);
      else if (e.name.endsWith('.kt')) out.push(read(`${d}/${e.name}`));
    }
  };
  walk(rel);
  return out.join('\n');
};
const fixture = (n) => JSON.parse(read(`scripts/fixtures/video-sites/${n}.json`));

(async () => {
  const V = await import('../utils/videoSites.ts');
  const { defaultVideoOption } = V;

  // ---- host detection
  for (const u of [
    'https://www.youtube.com/watch?v=abc', 'https://youtu.be/abc', 'https://m.youtube.com/watch?v=abc', 'https://x.com/a/status/1',
    'https://twitter.com/a/status/1', 'https://www.instagram.com/reel/abc/', 'https://old.reddit.com/r/a/comments/1', 'https://vimeo.com/1',
    'https://www.tiktok.com/@a/video/1', 'HTTPS://YouTube.com/watch?v=1',
  ]) check(`video site: ${u}`, V.isVideoSiteUrl(u));
  for (const u of [
    'https://example.com/file.zip', 'https://notyoutube.com/x', 'https://youtube.com.evil.test/x', 'https://evil.test/?u=https://youtube.com/x',
    'https://user@evil.test/youtube.com', 'ftp://youtube.com/x', 'not a link', '',
  ]) check(`not a video site: ${u}`, !V.isVideoSiteUrl(u));

  // ---- YouTube: video-only avc1 MP4 + the best m4a, one option per height
  const yt = V.buildVideoSiteInfo(fixture('youtube'));
  check('youtube: title and duration', yt.title.startsWith('Big Buck Bunny') && yt.durationSec === 635 && yt.site === 'Youtube');
  const ytVideo = yt.options.filter((o) => o.audio);
  check('youtube: eight heights, tallest first, with 1440p and 2160p', ytVideo.map((o) => o.height).join() === '2160,1440,1080,720,480,360,240,144', ytVideo.map((o) => o.height));
  check('youtube: 1440p and 2160p are VP9 (webm 308, 315): no H.264 reaches them', yt.options[0].id === '315+140' && yt.options[1].id === '308+140', yt.options.slice(0, 2).map((o) => o.id));
  const top = ytVideo.find((o) => o.height === 1080);
  check('youtube: 1080p is the avc1 file 299 with audio 140', top.id === '299+140', top.id);
  check('youtube: both parts are plain https files', top.video.url.startsWith('https://') && top.audio.url.startsWith('https://') && top.video.url !== top.audio.url);
  check('youtube: exact sizes are kept for the engine', top.video.size === 257619653 && top.audio.size === 10271496, [top.video.size, top.audio.size]);
  check('youtube: estimate is video + audio', top.estBytes === 257619653 + 10271496);
  check('youtube: an exact size reads plainly, with no "~"', top.label === '1080p · 255 MB' && top.sizeExact === true, top.label);
  check('youtube: video-only formats come with an mp4 name', top.ext === 'mp4');
  check('youtube: never picks the dynamic-range-compressed audio', !yt.options.some((o) => (o.audio?.url ?? '').includes('140-drc')));
  const aud = yt.options[yt.options.length - 1];
  check('youtube: last option is Audio only (m4a)', aud.id === 'audio-140' && aud.ext === 'm4a' && aud.audio === null && aud.height === null);
  check('youtube: Audio only (the m4a itself, an exact length) reads plainly', aud.label === 'Audio only · 9.8 MB' && aud.sizeExact === true, aud.label);
  check('youtube: playlists and storyboards are never offered', yt.options.every((o) => /^https:\/\//.test(o.video.url) && !/sb\d|233|234|m3u8/.test(o.id)));
  check('youtube: at most eight qualities plus audio', yt.options.length === 9);

  // ---- YouTube with 5.1 surround audio (258) + muxed 360p (18): prefers stereo (140) so sizes stay monotonic (#217)
  const ytSurround = V.buildVideoSiteInfo({
    title: 'Big Buck Bunny', id: 'bbb', duration: 635, extractor_key: 'Youtube',
    formats: [
      { format_id: '140', url: 'https://a.test/140.m4a', ext: 'm4a', vcodec: 'none', acodec: 'mp4a.40.2', audio_channels: 2, abr: 129, tbr: 129, filesize: 10271496, protocol: 'https' },
      { format_id: '258', url: 'https://a.test/258.m4a', ext: 'm4a', vcodec: 'none', acodec: 'mp4a.40.2', audio_channels: 6, abr: 388, tbr: 388, filesize: 30767611, protocol: 'https' },
      { format_id: '160', url: 'https://a.test/160.mp4', ext: 'mp4', vcodec: 'avc1.4D400C', acodec: 'none', height: 144, width: 256, tbr: 55, filesize: 4323893, protocol: 'https' },
      { format_id: '133', url: 'https://a.test/133.mp4', ext: 'mp4', vcodec: 'avc1.4D4015', acodec: 'none', height: 240, width: 426, tbr: 118, filesize: 9323483, protocol: 'https' },
      { format_id: '18', url: 'https://a.test/18.mp4', ext: 'mp4', vcodec: 'avc1.42001E', acodec: 'mp4a.40.2', height: 360, width: 640, tbr: 360, filesize: null, filesize_approx: 28526904, protocol: 'https' },
      { format_id: '135', url: 'https://a.test/135.mp4', ext: 'mp4', vcodec: 'avc1.4D401F', acodec: 'none', height: 480, width: 854, tbr: 356, filesize: 28207144, protocol: 'https' },
    ],
  });
  check('youtube surround: picks stereo 140 over 6ch 258', ytSurround.options.filter((o) => o.audio).every((o) => o.id.endsWith('+140')), ytSurround.options.map((o) => o.id));
  const surroundSizes = ytSurround.options.map((o) => o.estBytes);
  check('youtube surround: sizes decrease monotonically', surroundSizes.every((s, i) => s !== null && (i === 0 || surroundSizes[i - 1] >= s)), surroundSizes);

  // ---- X: plain MP4 files that already have sound, plus Audio only (extracted from the smallest video)
  const x = V.buildVideoSiteInfo(fixture('x'));
  check('x: two single files, tallest first, then extracted Audio only', x.options.map((o) => `${o.height}:${o.id}`).join() === '360:http-832,180:http-256,null:audio-extract-http-256', x.options.map((o) => o.id));
  check('x: no second file', x.options.every((o) => o.audio === null));
  check('x: size is an estimate only (no exact size to range on), from the playlist average bitrate', x.options[0].video.size === null && x.options[0].estBytes === 4843570);
  check('x: HLS formats are skipped', !x.options.some((o) => o.id.startsWith('hls')));
  const xAud = x.options[x.options.length - 1];
  check('x: Audio only extracts from the smallest video into .m4a and clarifies download size', xAud.audioOnly && xAud.extractAudio === true && xAud.ext === 'm4a' && xAud.video.url === x.options[1].video.url && xAud.estBytes === x.options[1].estBytes && xAud.label === 'Audio only · downloads ~1.7 MB' && xAud.sizeExact === false, xAud.label);
  check('x: label', x.options[0].label === '360p · ~4.6 MB' && x.options[0].sizeExact === false, x.options[0].label);

  // ---- WebM / non-M4A single sources are never picked for .m4a extraction
  const webmMix = V.buildVideoSiteInfo({
    title: 'WebM Mix',
    formats: [
      { format_id: 'w', url: 'https://v.test/w.webm', ext: 'webm', vcodec: 'vp9', acodec: 'opus', height: 240, filesize: 500_000, protocol: 'https' },
      { format_id: 'm_opus', url: 'https://v.test/m.mp4', ext: 'mp4', vcodec: 'avc1.4D4015', acodec: 'opus', height: 240, filesize: 600_000, protocol: 'https' },
      { format_id: 'm_aac', url: 'https://v.test/ok.mp4', ext: 'mp4', vcodec: 'avc1.4D401E', acodec: 'mp4a.40.2', height: 360, filesize: 1_200_000, protocol: 'https' },
    ],
  });
  const mixAud = webmMix.options.find((o) => o.audioOnly);
  check('extractAudio skips WebM and Opus-in-MP4 and picks MP4 AAC only', mixAud?.id === 'audio-extract-m_aac' && mixAud?.video.url === 'https://v.test/ok.mp4', mixAud);
  const webmOnly = V.buildVideoSiteInfo({
    title: 'WebM Only',
    formats: [{ format_id: 'w', url: 'https://v.test/w.webm', ext: 'webm', vcodec: 'vp9', acodec: 'opus', height: 360, filesize: 900_000, protocol: 'https' }],
  });
  check('WebM-only site offers no incompatible .m4a extraction option', !webmOnly.options.some((o) => o.extractAudio));
  // Higher-bitrate Opus-in-MP4 wins the height row, but Audio only still finds the AAC single at the same height.
  const sameHeightOpusVsAac = V.buildVideoSiteInfo({
    title: 'Opus vs AAC same height',
    formats: [
      { format_id: '360_aac', url: 'https://v.test/360_aac.mp4', ext: 'mp4', vcodec: 'avc1.4D401E', acodec: 'mp4a.40.2', height: 360, tbr: 500, filesize: 1_000_000, protocol: 'https' },
      { format_id: '360_opus', url: 'https://v.test/360_opus.mp4', ext: 'mp4', vcodec: 'avc1.4D401E', acodec: 'opus', height: 360, tbr: 700, filesize: 1_400_000, protocol: 'https' },
    ],
  });
  check('extractAudio still finds AAC single hidden behind a higher-bitrate Opus-in-MP4 at the same height',
    sameHeightOpusVsAac.options.find((o) => o.audioOnly)?.id === 'audio-extract-360_aac');
  // Heights below MAX_QUALITIES are trimmed from the video picker, but Audio only still picks the smallest overall.
  const manyHeights = V.buildVideoSiteInfo({
    title: 'Many Heights',
    formats: [2160, 1440, 1080, 720, 480, 360, 240, 144].map((h) => ({
      format_id: `h${h}`, url: `https://v.test/${h}.mp4`, ext: 'mp4', vcodec: 'avc1.4D401E', acodec: 'mp4a.40.2', height: h, filesize: h * 1000, protocol: 'https',
    })),
  });
  check('extractAudio picks the smallest AAC single even when that height is cut past MAX_QUALITIES',
    manyHeights.options.filter((o) => !o.audioOnly).length === V.MAX_QUALITIES
      && manyHeights.options.find((o) => o.audioOnly)?.id === 'audio-extract-h144');

  // ---- Instagram: formats 0/1/2 are plain files; the dash-*v video-only ones have no audio partner and are skipped
  const ig = V.buildVideoSiteInfo(fixture('instagram'));
  check('instagram: single-file option plus extracted Audio only', ig.options.length === 2 && ig.options[0].audio === null && ig.options[0].height === null && ig.options[1].audioOnly && ig.options[1].extractAudio === true && ig.options[1].ext === 'm4a', ig.options.map((o) => o.id));
  check('instagram: the best (last) plain file wins', ig.options[0].id === '2', ig.options[0].id);
  check('instagram: dash video-only files are never offered', !ig.options.some((o) => o.id.startsWith('dash')));
  check('instagram: label shows a dash when the size is unknown', ig.options[0].label === 'Video · —', ig.options[0].label);

  // ---- sound quality picker (#289)
  const ytSmallAud = yt.audioOptions.find((a) => a.tier === 'small');
  const ytNormAud = yt.audioOptions.find((a) => a.tier === 'normal');
  check('youtube: exposes both Small and Normal audio options', !!ytSmallAud && !!ytNormAud && ytSmallAud.part.url !== ytNormAud.part.url && (ytSmallAud.estBytes ?? 0) < (ytNormAud.estBytes ?? 0), yt.audioOptions);
  const yt240 = yt.options.find((o) => o.height === 240);
  check('defaultSoundQuality follows height threshold', V.defaultSoundQuality(top, yt.audioOptions) === 'normal' && V.defaultSoundQuality(yt240, yt.audioOptions) === 'small' && V.defaultSoundQuality(aud, yt.audioOptions) === 'normal');
  const withSmallSound = V.applySoundQuality(yt, 'small');
  const small1080 = withSmallSound.find((o) => o.height === 1080);
  const smallAudioOnly = withSmallSound.find((o) => o.audioOnly);
  check(
    'applySoundQuality updates 1080p and Audio only sizes/tracks live while keeping option ids stable',
    small1080?.id === top.id
      && small1080?.audio?.url === ytSmallAud?.part.url
      && small1080?.estBytes === top.video.size + ytSmallAud.estBytes
      && small1080?.label !== top.label
      && small1080?.sizeExact === true && !small1080?.label.includes('~')
      && smallAudioOnly?.sizeExact === true && !smallAudioOnly?.label.includes('~')
      && smallAudioOnly?.id === aud.id
      && smallAudioOnly?.video.url === ytSmallAud?.part.url
      && smallAudioOnly?.estBytes === ytSmallAud?.estBytes
      && smallAudioOnly?.label !== aud.label,
  );
  const withNormSound = V.applySoundQuality(yt, 'normal');
  const norm240 = withNormSound.find((o) => o.height === 240);
  check('applySoundQuality normal upgrades 240p audio and updates its size', norm240?.audio?.url === ytNormAud?.part.url && norm240?.estBytes > yt240?.estBytes);
  // ---- an exact single file that is taken out as audio: the download is that size, the m4a is smaller, so never plain
  const exactSingle = V.buildVideoSiteInfo({
    title: 'Clip', id: 'c', duration: 60, extractor_key: 'Youtube',
    formats: [{ format_id: 's1', url: 'https://a.test/s1.mp4', ext: 'mp4', vcodec: 'avc1.4D401F', acodec: 'mp4a.40.2', height: 360, width: 640, tbr: 500, filesize: 5000000, protocol: 'https' }],
  });
  check('exact single: the picture row is plain and exact', exactSingle.options[0].label === '360p · 4.8 MB' && exactSingle.options[0].sizeExact === true, exactSingle.options[0].label);
  check('exact single: Audio only taken out of it says "downloads ~" and is never exact', exactSingle.options[1].extractAudio === true && exactSingle.options[1].sizeExact === false && exactSingle.options[1].label === 'Audio only · downloads ~4.8 MB', exactSingle.options[1].label);
  const unknownExtract = V.buildVideoSiteInfo({
    title: 'Clip', id: 'c', extractor_key: 'Youtube',
    formats: [{ format_id: 's1', url: 'https://a.test/s1.mp4', ext: 'mp4', vcodec: 'avc1.4D401F', acodec: 'mp4a.40.2', height: 360, width: 640, protocol: 'https' }],
  });
  check('exact single: Audio only with no size is a dash', unknownExtract.options[1].label === 'Audio only · —', unknownExtract.options[1].label);

  // ---- a size from a page off the list (the generic reader) is a guess: every label gets "~", nothing is ranged on it
  const generic = V.buildVideoSiteInfo({ ...fixture('youtube'), extractor_key: 'Generic', webpage_url: 'https://blog.example.net/post' });
  check('generic page: no size is exact, so every row reads "~" or a dash', generic.options.every((o) => o.sizeExact === false && !/· \d/.test(o.label)) && generic.audioOptions.every((o) => o.sizeExact === false && !/\(\d/.test(o.label)), generic.options.map((o) => o.label));
  check('generic page: the guess is not handed to the engine as a size', generic.options.every((o) => o.video.size === null && (o.audio?.size ?? null) === null));
  const offList = V.buildVideoSiteInfo({ ...fixture('youtube'), webpage_url: 'https://blog.example.net/post' });
  check('a page address off the list is never exact either', offList.options.every((o) => o.sizeExact === false));
  const onList = V.buildVideoSiteInfo({ ...fixture('youtube'), webpage_url: 'https://www.youtube.com/watch?v=x' });
  check('a listed page address keeps exact sizes', onList.options.find((o) => o.audioOnly).sizeExact === true);

  // ---- You'll get and the mobile-data line follow the same rule, and MP3 is always an estimate
  const DO = await import('../utils/downloadOptions.ts');
  const CP = await import('../constants/copy.ts');
  const pickOf = (o) => ({ height: o.height, estBytes: o.estBytes, sizeExact: o.sizeExact, extractAudio: o.extractAudio });
  check('youllGet: exact single video is plain', DO.youllGet({ mode: 'video', picked: pickOf(exactSingle.options[0]), soundLanguage: null, soundQuality: null, subtitleCount: 0 }) === '360p video · 4.8 MB');
  check('youllGet: a joined video of two exact parts is plain', DO.youllGet({ mode: 'video', picked: pickOf(top), soundLanguage: null, soundQuality: null, subtitleCount: 0 }).endsWith('· 255 MB'));
  check('youllGet: M4A taken out of a video says downloads ~', DO.youllGet({ mode: 'audio', picked: pickOf(exactSingle.options[1]), soundLanguage: null, soundQuality: null, subtitleCount: 0 }) === 'M4A audio · downloads ~4.8 MB');
  check('youllGet: the m4a stream itself is plain', DO.youllGet({ mode: 'audio', picked: pickOf(aud), soundLanguage: null, soundQuality: 'normal', subtitleCount: 0 }) === 'M4A audio, Normal quality · 9.8 MB');
  const mp3Est = DO.mp3EstBytes('small', 600);
  check('youllGet: MP3 is an estimate with "~", and a dash row when the length is unknown', DO.youllGet({ mode: 'audio', picked: { height: null, estBytes: mp3Est, sizeExact: false }, soundLanguage: null, soundQuality: null, subtitleCount: 0, mp3: 'small' }) === 'MP3 audio, Small quality · ~9.3 MB' && DO.mp3RowLabel(mp3Est) === 'Audio only · ~9.3 MB' && DO.mp3RowLabel(null) === 'Audio only · —');
  check('mobileDataLine: an estimate has "~", an exact size does not', CP.mobileDataLine(true, false, 5000000, false) === "You're on mobile data. This is ~4.8 MB." && CP.mobileDataLine(true, false, 5000000) === "You're on mobile data. This is 4.8 MB.");
  check('download options: MP3 mode shows the MP3 estimate on the card, and Audio has no Small/Normal sound chips', /mp3Mode \? mp3RowLabel\(mp3Est\)/.test(read('app/download-options.tsx')) && /const showSoundQuality = !audioMode && /.test(read('app/download-options.tsx')));
  check('combined-site audioOptions is empty', x.audioOptions.length === 0 && ig.audioOptions.length === 0);

  // ---- dubbed video: every language kept, original first, sound quality follows the language
  const dub = (id, lang, pref, abr, note) => ({ format_id: id, url: `https://a.test/${id}.m4a`, ext: 'm4a', vcodec: 'none', acodec: 'mp4a.40.2', audio_channels: 2, abr, tbr: abr, filesize: abr * 1000, language: lang, language_preference: pref, format_note: note ?? '', protocol: 'https' });
  const dubbed = {
    title: 'Dubbed', id: 'd', duration: 60, extractor_key: 'Youtube',
    formats: [
      dub('139-es', 'es', -1, 48), dub('140-es', 'es', -1, 129), dub('139-en', 'en', 10, 48), dub('140-en', 'en', 10, 129),
      dub('140-hi', 'hi', -1, 129), dub('140-ad', 'en', -10, 129, 'English - audio description'),
      { format_id: '137', url: 'https://a.test/137.mp4', ext: 'mp4', vcodec: 'avc1.640028', acodec: 'none', height: 1080, width: 1920, tbr: 4000, filesize: 4_000_000, protocol: 'https' },
      { format_id: '160', url: 'https://a.test/160.mp4', ext: 'mp4', vcodec: 'avc1.4d400c', acodec: 'none', height: 144, width: 256, tbr: 80, filesize: 80_000, protocol: 'https' },
    ],
  };
  const d0 = V.buildVideoSiteInfo(dubbed);
  check('dubbed: every language is kept', d0.audioTracks.length === 4, d0.audioTracks.map((t) => t.key));
  check('dubbed: the original comes first and is the default', d0.audioTracks[0].isOriginal && d0.trackKey === 'en' && d0.options[0].audio.url.endsWith('140-en.m4a'));
  check('dubbed: audio description comes last', d0.audioTracks[3].isDescription && V.soundLanguageTag(d0.audioTracks[3]) === 'Audio description');
  check('dubbed: Original only at rank 10, other ranked tracks are Dubbed', V.soundLanguageLabel(d0.audioTracks[0]) === 'English (original)' && d0.audioTracks.filter((t) => V.soundLanguageTag(t) === 'Dubbed').length === 2);
  const dEs = V.buildVideoSiteInfo(dubbed, { track: 'es' });
  check('dubbed: picking Spanish uses its tracks for every row', dEs.options.filter((o) => !o.audioOnly).every((o) => o.audio.url.includes('-es')) && dEs.options.find((o) => o.audioOnly).video.url.endsWith('140-es.m4a'));
  const hi = d0.audioTracks.find((t) => t.key === 'hi');
  check('dubbed: a language with one quality keeps the nearest level', V.soundAfterLanguageChange(hi, 'small') === 'normal' && V.soundAfterLanguageChange(d0.audioTracks[0], 'small') === 'small');
  const dSmall = V.buildVideoSiteInfo(dubbed, { quality: 'small' });
  check('dubbed: a picked quality applies to every row', dSmall.options.filter((o) => o.audio).every((o) => o.audio.url.endsWith('139-en.m4a')));
  const tall = (h) => V.buildVideoSiteInfo({ formats: [{ format_id: 'u', url: 'https://a.test/u.mp4', ext: 'mp4', height: h, protocol: 'https' }] }).options.map((o) => o.height).filter((x) => x !== null);
  check('a plain file is offered up to 2160p and never above', tall(1440).join() === '1440' && tall(2160).join() === '2160' && tall(4320).length === 0, [tall(1440), tall(2160), tall(4320)]);
  check('Best available selects the tallest row; 1080p remains a cap when explicitly selected', defaultVideoOption(V.buildVideoSiteInfo({ formats: [{ format_id: 'a', url: 'https://a.test/a.mp4', ext: 'mp4', height: 2160, protocol: 'https' }, { format_id: 'b', url: 'https://a.test/b.mp4', ext: 'mp4', height: 1080, protocol: 'https' }] }).options, 'best').height === 2160 && defaultVideoOption(V.buildVideoSiteInfo({ formats: [{ format_id: 'a', url: 'https://a.test/a.mp4', ext: 'mp4', height: 2160, protocol: 'https' }, { format_id: 'b', url: 'https://a.test/b.mp4', ext: 'mp4', height: 1080, protocol: 'https' }] }).options, '1080').height === 1080);
  // ---- the joiner's codec rule: one table in TS (canJoinCodecs) and Kotlin (StreamMuxer.canJoinCodecs)
  const join = [
    ['avc1.640028', 'mp4a.40.2', true], ['hvc1.1.6.L93', 'mp4a.40.2', true], ['vp09.00.40.08', 'mp4a.40.2', true], ['vp9', 'mp4a.40.2', true],
    ['av01.0.08M.08', 'mp4a.40.5', true], ['vp09.01.40.08', 'mp4a.40.2', false], ['vp09.02.40.10', 'mp4a.40.2', false], ['vp09.03.40.08', 'mp4a.40.2', false],
    ['vp9.2', 'mp4a.40.2', false], ['vp8', 'mp4a.40.2', false], ['dvh1.05.06', 'mp4a.40.2', false], ['avc1.640028', 'opus', false],
    ['avc1.640028', 'vorbis', false], ['avc1.640028', 'ac-3', false], ['avc1.640028', 'none', false], ['none', 'mp4a.40.2', false], [null, 'mp4a.40.2', false],
    ['mp4a.40.2', 'mp4a.40.2', false],
  ];
  for (const [v, a, want] of join) check(`join rule: ${v} + ${a} is ${want ? 'joined' : 'refused'}`, V.canJoinCodecs(v, a) === want);
  const kJoin = read('modules/maglev-engine/android/src/main/java/com/maglev/engine/storage/StreamMuxer.kt');
  check('join rule: Kotlin has the same four pictures, AAC only, and the VP9 profile 0 rule', /JOINABLE_VIDEO = setOf\(MIME_H264, MIME_H265, MIME_VP9, MIME_AV1\)/.test(kJoin) && /OPUS_IN_MP4 = false/.test(kJoin) && /return profile == 0/.test(kJoin));
  const kInfo = read('modules/maglev-engine/android/src/main/java/com/maglev/engine/videosites/VideoSiteInfo.kt');
  check('join rule: the Kotlin list uses StreamMuxer.canJoinCodecs and the same HDR guard', /StreamMuxer\.canJoinCodecs\(vcodec, JOIN_SOUND\)/.test(kInfo) && /parts\[3\] == "08"/.test(kInfo) && /dynamic_range/.test(kInfo));
  const ytf = (id, v, h, tbr, extra) => ({ format_id: id, url: `https://a.test/${id}`, ext: 'mp4', vcodec: v, acodec: 'none', height: h, width: Math.round(h * 16 / 9), tbr, filesize: tbr * 1000, protocol: 'https', ...extra });
  const m4a = { format_id: '140', url: 'https://a.test/140.m4a', ext: 'm4a', vcodec: 'none', acodec: 'mp4a.40.2', abr: 129, tbr: 129, filesize: 129000, protocol: 'https' };
  const opusOnly = { format_id: '251', url: 'https://a.test/251.webm', ext: 'webm', vcodec: 'none', acodec: 'opus', abr: 130, tbr: 130, filesize: 130000, protocol: 'https' };
  const both = V.buildVideoSiteInfo({ formats: [m4a, opusOnly, ytf('a', 'avc1.640028', 1080, 3000), ytf('v', 'vp09.00.41.08', 1080, 2000), ytf('c', 'av01.0.09M.08', 1080, 1500)] });
  check('H.264 wins a height that also has VP9 and AV1, even at a lower bitrate', both.options[0].id === 'a+140', both.options[0].id);
  const onlyVp9 = V.buildVideoSiteInfo({ formats: [m4a, ytf('a', 'avc1.640028', 1080, 3000), ytf('v', 'vp09.00.50.08', 1440, 6000), ytf('c', 'av01.0.12M.08', 1440, 4000)] });
  check('a height only VP9 or AV1 reach takes the best of them', onlyVp9.options[0].id === 'v+140' && onlyVp9.options[0].height === 1440, onlyVp9.options.map((o) => o.id));
  const hdrInfo = V.buildVideoSiteInfo({ title: 'Sky', formats: [m4a, ytf('s', 'vp09.00.51.08', 2160, 9000), ytf('h', 'vp09.02.51.10', 2160, 12000, { dynamic_range: 'HDR10' }), ytf('t', 'av01.0.13M.10', 2160, 9500), ytf('d', 'avc1.640028', 1080, 3000, { dynamic_range: 'HDR10' }), ytf('p', 'avc1.640028', 720, 1500), ytf('u', 'vp9.2', 1080, 6000, { dynamic_range: 'HDR10', ext: 'webm' }), ytf('lo', 'vp9.2', 720, 3000, { dynamic_range: 'HDR10', ext: 'webm' })] });
  const hdrRows = hdrInfo.options.filter((o) => !o.audioOnly);
  check('HDR: an HDR10 VP9 picture is its own row under the SDR row of its height; 10-bit AV1 the site does not call HDR, HDR H.264 and HDR below 1080p are not offered', hdrRows.map((o) => o.id).join() === 's+140,h+140,u+140,p+140', hdrRows.map((o) => o.id));
  check('HDR: rows say "2160p HDR" and carry the flag; SDR rows do not', hdrRows.map((o) => `${o.label.split(' · ')[0]}:${o.hdr === true}`).join() === '2160p:false,2160p HDR:true,1080p HDR:true,720p:false', hdrRows.map((o) => o.label));
  check('HDR: an HDR row is a joined mp4 with the SDR sound', hdrRows[1].ext === 'mp4' && hdrRows[1].audio !== null && hdrRows[1].height === 2160);
  check('HDR: the Video quality setting never starts on an HDR row', ['2160', '1080', '720', 'ask'].every((q) => !defaultVideoOption(hdrInfo.options, q).hdr));
  check('HDR: the HDR row has its own key, name and "You\'ll get" line', DO.optionKey(hdrRows[0]) !== DO.optionKey(hdrRows[1]) && V.suggestedBaseName(hdrInfo, hdrRows[1]) === 'Sky 2160p HDR' && V.suggestedBaseName(hdrInfo, hdrRows[0]) === 'Sky 2160p' && DO.youllGet({ mode: 'video', picked: hdrRows[1], soundLanguage: null, soundQuality: null, subtitleCount: 0 }).startsWith('2160p HDR video'));
  check('HDR: a sound quality change keeps the HDR label', V.applySoundQuality(hdrInfo, 'normal').filter((o) => o.hdr).every((o) => o.label.startsWith(`${o.height}p HDR`)));
  const hdrHlg = V.buildVideoSiteInfo({ formats: [m4a, ytf('s', 'avc1.640028', 1080, 3000), ytf('g', 'vp09.02.40.10.01.09.18.09.00', 1080, 4000, { dynamic_range: 'HLG' }), ytf('x', 'vp09.02.40.10', 1080, 5000, { dynamic_range: 'HDR10+' }), ytf('v', 'dvh1.08.06', 1080, 6000, { dynamic_range: 'DV' }), ytf('e', 'hvc1.2.4.L120', 1080, 7000, { dynamic_range: 'HDR10' })] });
  check('HDR: HLG is offered; HDR10+, Dolby Vision and HEVC HDR are not', hdrHlg.options.filter((o) => !o.audioOnly).map((o) => o.id).join() === 's+140,g+140', hdrHlg.options.map((o) => o.id));
  const hdrAv1 = V.buildVideoSiteInfo({ formats: [m4a, ytf('s', 'avc1.640028', 1080, 3000), ytf('a', 'av01.0.09M.10.0.110.09.16.09.0', 1080, 4000, { dynamic_range: 'HDR10' })] });
  check('HDR: 10-bit AV1 is offered when the video has no HDR VP9 at that height, and VP9 wins when it has', hdrAv1.options.some((o) => o.id === 'a+140' && o.hdr) && hdrInfo.options.every((o) => o.id !== 't+140'));
  const hdrNoSound = V.buildVideoSiteInfo({ formats: [ytf('h', 'vp09.02.51.10', 2160, 12000, { dynamic_range: 'HDR10' })] });
  check('HDR: a picture with no sound to join lists nothing', hdrNoSound.options.length === 0);
  check('HDR: the same rule is in Kotlin: only profile 0 8-bit and profile 2 10-bit VP9 are joined', /fun vp9Joinable\(profile: Int, bitDepth: Int\): Boolean =\s+\(profile == 0 && bitDepth == 8\) \|\| \(profile == 2 && bitDepth == 10\)/.test(kJoin) && /COLOR_TRANSFER_ST2084/.test(kJoin));
  check('HDR: the Kotlin Quick-card list stays SDR-only (it never offers an HDR row)', /Option\(\s*"\$\{str\(video\.f, "format_id"\)/.test(kInfo) && /if \(range\.isNotEmpty\(\) && range != "SDR"\) return false/.test(kInfo));
  check('Add a link starts on the Video quality setting, not on the tallest row', /defaultVideoOption\(info\.options, streamQualityRef\.current\)/.test(fs.readFileSync(path.join(__dirname, '..', 'app', 'add-download.tsx'), 'utf8')));
  check('the quality setting still caps the pick when 2160p is listed', defaultVideoOption(yt.options, '1080').height === 1080 && defaultVideoOption(yt.options, '2160').height === 2160);
  check('a picture only joins with AAC: a video with only Opus sound lists no joined rows', V.buildVideoSiteInfo({ formats: [opusOnly, ytf('a', 'avc1.640028', 1080, 3000)] }).options.every((o) => !o.audio));
  const subs = V.buildVideoSiteInfo({ ...dubbed, subtitles: { en: ['vtt'], fr: ['vtt'] }, automatic_captions: { es: ['vtt'] } });
  check('subtitles: own tracks first, automatic ones never picked by default', subs.subtitles.map((s) => `${s.language}:${s.auto}`).join() === 'en:false,fr:false,es:true' && V.defaultSubtitlePicks(subs, ['es', 'fr']).join() === 'en,fr');
  check('a post with several videos says how many', V.buildVideoSiteInfo({ playlist_count: 3, formats: [] }).postVideos === 3);

  // ---- odd input
  const empty = V.buildVideoSiteInfo({});
  check('empty page gives no options and no throw', empty.options.length === 0 && empty.title === '');
  check('junk input gives no options', V.buildVideoSiteInfo(null).options.length === 0 && V.buildVideoSiteInfo('x').options.length === 0);
  const noAudio = V.buildVideoSiteInfo({ formats: fixture('youtube').formats.filter((f) => f.vcodec !== 'none') });
  check('video-only formats with no audio partner give nothing', noAudio.options.length === 0);
  const http = V.buildVideoSiteInfo({ formats: [{ format_id: 'a', url: 'http://a.test/a.mp4', ext: 'mp4', protocol: 'https', height: 360 }] });
  check('a plain http address is not offered', http.options.length === 0);

  // ---- names, headers, `parts` options
  check('base name has the height', V.suggestedBaseName(yt, top) === `${yt.title} 1080p`);
  check('base name without a height is the title', V.suggestedBaseName(yt, aud) === yt.title);
  check('base name falls back to the site and id, then Video', V.suggestedBaseName({ ...ig, title: '', id: 'abc' }, ig.options[0]) === 'Instagram abc' && V.suggestedBaseName({ ...ig, title: '', id: '', site: '' }, ig.options[0]) === 'Video');
  const hdr = V.engineHeaders({ url: 'https://a.test', size: null, headers: { 'user-agent': 'UA', Referer: 'https://r.test', Accept: 'x', 'Sec-Fetch-Mode': 'navigate' } });
  check('only the headers the engine understands are sent', JSON.stringify(hdr) === JSON.stringify({ 'User-Agent': 'UA', Referer: 'https://r.test' }), hdr);
  const parts = V.partsOption(top);
  check('parts: video and audio links with exact sizes', parts && parts.video.url === top.video.url && parts.audio.url === top.audio.url && parts.video.size === 257619653 && parts.audio.size === 10271496);
  check('parts: a single file has none', V.partsOption(x.options[0]) === null && V.partsOption(aud) === null);
  const noSize = V.partsOption({ ...top, video: { ...top.video, size: null }, audio: { ...top.audio, size: null } });
  check('parts: no size key when the size is unknown', noSize && !('size' in noSize.video) && !('size' in noSize.audio));

  // ---- error copy
  const M = V.VIDEO_SITE_MESSAGES;
  check('login error says who shows it and answers on Download options (Open), not the browser', /signed in/.test(M.SITE_NEEDS_LOGIN) && !V.errorOffersBrowser('SITE_NEEDS_LOGIN') && V.videoSiteErrorAction('SITE_NEEDS_LOGIN').primary === 'open');
  check('unsupported site offers the browser', V.errorOffersBrowser('SITE_NOT_SUPPORTED') && /Open it in Maglev's browser/.test(M.SITE_NOT_SUPPORTED));
  check('a failed read offers Try again, not the browser', !V.errorOffersBrowser('SITE_FAILED') && M.SITE_FAILED === "Couldn't read this video. Try again.");
  check('the words come from the code, never from a message; an unknown code falls back', V.videoSiteErrorMessage('SITE_FAILED', { message: 'Custom' }) === M.SITE_FAILED && V.videoSiteErrorMessage('SITE_NEEDS_LOGIN', {}) === M.SITE_NEEDS_LOGIN && V.videoSiteErrorMessage('???') === M.SITE_FAILED && V.videoSiteErrorMessage(undefined) === M.SITE_FAILED && V.videoSiteErrorMessage('SIGN_IN_MISSING', { site: 'x.com', source: 'file' }) === 'The cookies file you imported has nothing for x.com.');
  check('the site is named where the code needs one', V.videoSiteErrorMessage('SITE_NEEDS_LOGIN', { site: 'youtube.com' }) === 'youtube.com only shows this video to people who are signed in.' && V.videoSiteErrorMessage('SITE_SIGN_IN_REFUSED', { site: 'vimeo.com' }) === "Your vimeo.com account can't watch this video. It may be for members only or private.");
  check('every sign-in code has copy and a Close or Open step', V.SIGN_IN_ERROR_CODES.every((c) => typeof M[c] === 'string' && ['open', 'close'].includes(V.videoSiteErrorAction(c).primary)));
  check('no jargon in any message', Object.values(M).every((m) => !/yt-dlp|python|codec|format|extractor|ffmpeg/i.test(m)));

  // ---- wiring (source checks)
  const kt = read('modules/maglev-engine/android/src/main/java/com/maglev/engine/videosites/VideoSites.kt');
  const ktAll = ktUnder('modules/maglev-engine/android/src/main/java/com/maglev/engine/videosites');
  const quickText = read('modules/maglev-engine/android/src/main/java/com/maglev/engine/share/QuickShareText.kt');
  // SITE_NO_FORMAT comes from TS; READ_TIMEOUT from the card and its job, which kill a read at the hard limit.
  // The sign-in codes live in videosites/signin/ (SignInCodes) and VideoSites.classify, so the whole folder is searched.
  for (const code of Object.keys(M).filter((c) => c !== 'SITE_NO_FORMAT' && c !== 'READ_TIMEOUT')) check(`kotlin has ${code}`, ktAll.includes(`"${code}"`) || ktAll.includes(`= "${code}"`));
  for (const code of ['SITE_NOT_SUPPORTED', 'SITE_NO_VIDEO', 'SITE_FAILED', 'VIDEO_SITES_UNAVAILABLE', 'SITE_STREAM_ONLY', 'SITE_PROTECTED', 'SITE_UNAVAILABLE', 'SITE_UPCOMING', 'STREAM_LIVE', 'PLAYLIST_EMPTY', 'SITE_SNAPCHAT_DOWN', 'SITE_SNAPCHAT_STORY']) {
    check(`kotlin message for ${code} matches the app copy`, kt.includes(JSON.stringify(M[code]).slice(1, -1)));
  }
  // The card's and the notification's body is QuickShareText.errorBody. Every code's TS body is in it (a code that names the
  // site holds the words after the site), and its titles are quickShareCopy.video.errorTitles.
  for (const code of Object.keys(M).filter((c) => c !== 'SITE_NO_FORMAT' && c !== 'SITE_FAILED')) {
    // The tail of the sentence is the part Kotlin holds as plain text (it builds the site's name in front of it).
    const tail = M[code].slice(-40).replace(/"/g, '\\"');
    // A body that says "post" for a post link holds the noun as `${if (post) "post" else "video"}`; read it as the video wording.
    const videoText = quickText.split('${if (post) "post" else "video"}').join('video');
    check(`QuickShareText has the body of ${code}`, quickText.includes(`"${code}"`) && videoText.includes(tail), M[code]);
  }
  // A post link says "post" on the card and in the notification too: Kotlin's post hosts are exactly the post sites' hosts in the shared list.
  {
    const hostsKt = read('modules/maglev-engine/android/src/main/java/com/maglev/engine/videosites/VideoHosts.kt');
    const hosts = JSON.parse(read('constants/videoHosts.json')).hosts.map((x) => x.host);
    const postHosts = hosts.filter((h) => V.isPostLink(`https://${h}/x`));
    check('Kotlin names every post site host', postHosts.length > 0 && postHosts.every((h) => hostsKt.includes(`"${h}"`)), postHosts.join(' '));
    check('QuickShareText says post for a post link', quickText.includes('fun errorTitle(code: String?, source: String? = null, post: Boolean = false)') && quickText.includes('Couldn\'t read this post. Try again.') && quickText.includes('if (post) "Couldn\'t read this post" else "Couldn\'t read this video"'));
  }
  const Q = await import('../constants/copy.ts');
  const titles = Q.quickShareCopy.video.errorTitles;
  for (const [code, title] of Object.entries(titles)) check(`QuickShareText has the card title of ${code}`, quickText.includes(`\"${title}\"`) || quickText.includes(`"${title}"`), title);
  check('every sign-in code has a card title', V.SIGN_IN_ERROR_CODES.every((c) => typeof titles[c] === 'string'));
  check('the card title of a missing cookies file is its own', titles.SIGN_IN_MISSING_FILE === Q.signInCopy.notInCookiesFile && titles.SITE_NEEDS_LOGIN === Q.signInCopy.needsTitleShort);
  // Kotlin's main step for each code is the app's (a code that no branch names is a failed read: Try again).
  const stepsKt = quickText.slice(quickText.indexOf('object VideoErrorSteps')).replace(/\/\/[^\n]*/g, '');
  const ktStep = {};
  for (const m of stepsKt.matchAll(/((?:"[A-Z_]+",?\s*)+)->\s*ErrorStep\.(\w+)/g)) for (const c of m[1].matchAll(/"([A-Z_]+)"/g)) ktStep[c[1]] = m[2];
  const appStep = { browser: 'BROWSER', retry: 'RETRY', close: 'CLOSE', update: 'UPDATE', open: 'OPEN' };
  for (const code of Object.keys(M).filter((c) => c !== 'SITE_FAILED')) {
    check(`the app's main step for ${code} is Kotlin's`, (ktStep[code] ?? 'RETRY') === appStep[V.videoSiteErrorAction(code).primary], ktStep[code]);
  }
  // A background job's one step per code: Kotlin's table (its own branches, else the card's main or second step) is the app's.
  {
    const jobKt = stepsKt.slice(stepsKt.indexOf('fun jobAction'));
    const own = {};
    for (const m of jobKt.slice(0, jobKt.indexOf('else ->')).matchAll(/((?:"[A-Z_]+",?\s*)+)->\s*"(\w+)"/g)) for (const c of m[1].matchAll(/"([A-Z_]+)"/g)) own[c[1]] = m[2];
    const ktJob = (code) => {
      if (own[code]) return own[code];
      const s = V.videoSiteErrorAction(code);
      const step = s.primary !== 'close' ? s.primary : s.secondary ?? 'close';
      return { browser: 'open_browser', retry: 'try_again', update: 'update', open: 'open', close: 'show' }[step];
    };
    const codes = [...Object.keys(M), 'PERMISSION', 'DISK_FULL', 'SOMETHING_NEW'];
    for (const code of codes) check(`a job's step for ${code} is Kotlin's`, V.videoJobAction(code) === ktJob(code), `${V.videoJobAction(code)} vs ${ktJob(code)}`);
    check('every job error has a step, never Close', codes.every((c) => ['open_browser', 'try_again', 'update', 'open', 'show', 'storage'].includes(V.videoJobAction(c))));
    check('a job that may be out by now offers Try again; a lost folder opens Storage settings',
      V.videoJobAction('SITE_UPCOMING') === 'try_again' && V.videoJobAction('SITE_NO_VIDEO') === 'open_browser' && V.videoJobAction('DISK_FULL') === 'storage' && V.videoJobAction('SITE_RATE_LIMITED') === 'show');
    const jobs = read('modules/maglev-engine/android/src/main/java/com/maglev/engine/videosites/VideoJobs.kt');
    check('a job on a sound-only read saves sound whatever Save as says', /fun kindFor\(/.test(jobs) && /!pictures -> true/.test(jobs) && /kindFor\(info, quality/.test(jobs));
    check('a job refused by the download folder opens Storage settings, and the card may carry that route',
      /"storage" -> QuickShareText\.OPEN_STORAGE to "settings\/storage"/.test(jobs) &&
        read('modules/maglev-engine/android/src/main/java/com/maglev/engine/share/ShareHandoff.kt').includes('settings/(updates|storage)'));
  }
  // A share with no card, Undo and Cancel: each one step under the job lock, as the Quick card model has them.
  {
    const jobs = read('modules/maglev-engine/android/src/main/java/com/maglev/engine/videosites/VideoJobs.kt');
    const direct = jobs.slice(jobs.indexOf('fun createDirect('), jobs.indexOf('const val RECENT_ADD_MS'));
    check('a direct share checks for a live job of the link and writes its own in one lock step',
      /synchronized\(VideoWork\.lock\) \{[\s\S]*?pageLinkMatches[\s\S]*?if \(!live\) VideoWork\.save\(c, j\)[\s\S]*?\}/.test(direct) && !/"fresh"/.test(direct));
    const cancel = jobs.slice(jobs.indexOf('fun cancel('), jobs.indexOf('/** Runs every job on disk'));
    const lockEnd = cancel.indexOf('// A killed read');
    check('cancel deletes the file or takes the recent add under the lock, then kills and removes outside it',
      lockEnd > 0 && /VideoWork\.delete\(c, id\)/.test(cancel.slice(0, lockEnd)) && /recentAdds\.remove\(id\)/.test(cancel.slice(0, lockEnd)) &&
        /VideoSites\.cancel\(holderOf\(id\)\)/.test(cancel.slice(lockEnd)) && /EngineHost\.removeDownload\(dl, deleteFiles = true\)/.test(cancel.slice(lockEnd)));
    check('an add remembers its download for Undo, and a video already in Transfers by page link is not added again',
      /remember\(id, it\)/.test(jobs) && /if \(inTransfers\(url, audio != null\)\) \{ alreadyIn\(c, id, audio != null\)/.test(jobs) && /private fun alreadyIn[\s\S]{0,400}VideoWork\.delete\(c, id\)/.test(jobs));
    check('the duplicate check runs again inside the lock right before the add, and Undo measures its window from the tap, not from getting the lock',
      /state"\) != "adding"\) return false[\s\S]{0,400}inTransfers\(url, audio != null\)[\s\S]{0,200}AudioAdd\.add/.test(jobs) && /val tapped = System\.currentTimeMillis\(\)[\s\S]{0,200}synchronized\(VideoWork\.lock\)[\s\S]{0,900}tapped - it\.at < RECENT_ADD_MS/.test(jobs));
    check('a remembered add is kept past the Undo window, so another job\'s add cannot drop it while Undo waits for the lock', /recentAdds\.entries\.removeIf \{ now - it\.value\.at > RECENT_ADD_MS \* 4 \}/.test(jobs));
    check('a waiting job starts its read only while fewer reads than Active downloads run',
      /awaitReadSlot\(c, id\) \|\| !startRead\(c, id\)/.test(jobs) && /max_active_downloads/.test(jobs));
    const mod = read('modules/maglev-engine/android/src/main/java/com/maglev/engine/MaglevEngineModule.kt');
    check('videoWorkCancel reaches VideoJobs.cancel through the module, the bridge and the mock',
      /AsyncFunction\("videoWorkCancel"\)[\s\S]{0,120}VideoJobs\.cancel\(it, id\)/.test(mod) &&
        read('modules/maglev-engine/src/MaglevNativeBridge.ts').includes("callNative('videoWorkCancel', id)") &&
        read('modules/maglev-engine/src/MaglevMockEngine.ts').includes('videoWorkCancel(') &&
        read('handbook/engine-boundary.md').includes('`videoWorkCancel(id)`'));
    check('Undo of a shared post stops its photo list and removes what it added, even when the tap lands while the list is written',
      /rememberQueue\(id, queue\)/.test(jobs) && /addedQueue\?\.let[\s\S]{0,120}PlaylistQueue\.takeBack\(c, q\)/.test(jobs) &&
        /if \(cancelled && queue != null\) PlaylistQueue\.takeBack\(c, queue\)/.test(jobs) &&
        /fun takeBack\(c: Context, id: String\)[\s\S]{0,400}VideoWork\.delete\(c, id\)[\s\S]{0,600}removeDownload\(d, BatchRules\.downloadFilesOurs/.test(read('modules/maglev-engine/android/src/main/java/com/maglev/engine/videosites/PlaylistQueue.kt')));
    check('a live job row offers Cancel', /label: C\.cancelJob[\s\S]{0,80}work\.cancel\(j\.id\)/.test(read('components/transfers/WorkRows.tsx')));
  }
  check('kotlin runs yt-dlp with --dump-single-json and --no-playlist', kt.includes('--dump-single-json') && kt.includes('--no-playlist'));
  check('kotlin validates URL before running yt-dlp', /Regex\("\^https\?:\/\/"/.test(kt) && kt.includes('isWhitespace()') && kt.includes('host.isNullOrBlank()') && !kt.includes('addOption("--")'));
  check('kotlin picks first carousel entry with formats', /for \(i in 0 until entries\.length\(\)\)[\s\S]{0,200}optJSONArray\("formats"\)/.test(kt));
  const mod = read('modules/maglev-engine/android/src/main/java/com/maglev/engine/MaglevEngineModule.kt');
  check('module exposes videoSitesResolve and videoSitesVersion', mod.includes('AsyncFunction("videoSitesResolve")') && mod.includes('AsyncFunction("videoSitesVersion")'));
  check('module resolves off the main thread', /private fun videoSitesLookup[\s\S]*?EngineHost\.ioScope\.launch/.test(mod) && /AsyncFunction\("videoSitesResolve"\)[\s\S]{0,300}videoSitesLookup/.test(mod));
  check('module can kill a read and list a playlist', mod.includes('AsyncFunction("videoSitesCancel")') && mod.includes('AsyncFunction("videoSitesResolvePlaylist")'));
  {
    const cv = read('app/choose-videos.tsx');
    check('Choose videos gives every playlist read an id and later pages keep the first page account mode',
      cv.includes('videoSitesResolvePlaylist(url, 1, readId, mode)') && cv.includes('videoSitesResolvePlaylist(url, nextStart.current, readId, modeRef.current)'));
    check('Choose videos cancels its read when it is left or starts another', cv.includes('videoSitesCancel(id)') && /return \(\) => \{\s*token\.current\+\+;\s*stopRead\(\);/.test(cv));
  }
  check('kotlin kills a read by its process id until execute returns', /YoutubeDL\.execute\(request, read\.processId, null\)/.test(kt) && /while \(read\.done\.count > 0\)[\s\S]{0,200}destroyProcessById\(read\.processId\)/.test(kt));
  check('the host list is generated from constants/videoHosts.json', read('constants/videoHosts.generated.ts') === require('./gen-video-hosts.js').render());
  {
    // Instagram photos: the trimmed read keeps each photo's sizes; both builders pick the largest, by place in the post.
    const ig = (u, w, h) => ({ url: `https://scontent.cdninstagram.com/v/${u}?stp=x&oe=1`, width: w, height: h });
    const carousel = {
      title: 'Post by someone', id: 'C1', extractor_key: 'Instagram', playlist_count: 1,
      formats: [{ format_id: '1', url: 'https://scontent.cdninstagram.com/v/a.mp4', ext: 'mp4', vcodec: 'avc1', acodec: 'mp4a.40.2', width: 720, height: 1280, protocol: 'https' }],
      images: [
        { position: 2, candidates: [ig('s150.jpg', 150, 150), ig('p640.webp', 640, 800), ig('p1080.webp', 1080, 1350), ig('p1080.jpg', 1080, 1350)] },
        { position: 3, candidates: [ig('n1.jpg'), ig('n2.heic')] },
      ],
      video_items: [{ position: 1, thumbnail: 'https://scontent.cdninstagram.com/v/v1.jpg', duration: 9 }],
    };
    const info = V.buildVideoSiteInfo(carousel);
    check('photos: one per place, in order', info.photos.map((p) => p.position).join() === '2,3', info.photos);
    check('photos: the largest size wins, and a jpg wins a tie', info.photos[0].url.includes('p1080.jpg') && info.photos[0].width === 1080 && info.photos[0].height === 1350 && info.photos[0].ext === 'jpg', info.photos[0]);
    check('photos: with no sizes, the last link (yt-dlp ranks it best), its own file type', info.photos[1].url.includes('n2.heic') && info.photos[1].ext === 'heic' && info.photos[1].width === null);
    check('photos: a row preview is the smallest size at least 150 wide', info.photos[0].preview.includes('s150.jpg'));
    check('photos: a video with no images has none', V.buildVideoSiteInfo(fixture('youtube')).photos.length === 0);
    const DO = await import('../utils/downloadOptions.ts');
    const mixed = DO.modeChoices(info.options, info.photos.length, info.videoItems.length);
    check('photo switch: a carousel of photos and a video offers All, Video, Audio and Photo', DO.modeOptions(mixed).join() === 'all,video,audio,photo', DO.modeOptions(mixed));
    check('photo switch: it opens on All whatever Save as says, and keeps what you then tap', DO.activeModeOf('video', mixed, false) === 'all' && DO.activeModeOf('audio', mixed, false) === 'all' && DO.activeModeOf('video', mixed, true) === 'video' && DO.activeModeOf('audio', mixed, true) === 'audio' && DO.activeModeOf('photo', mixed, true) === 'photo' && DO.activeModeOf('all', mixed, true) === 'all');
    check('photo switch: the videos of a mixed post are read by place', info.videoItems.length === 1 && info.videoItems[0].position === 1 && info.videoItems[0].durationSec === 9 && V.videoItemsOf({ video_items: [{ position: 0 }, { position: 2, thumbnail: 'http://a.test/x.jpg' }, { position: 2 }] }).map((v) => `${v.position}:${v.thumbnail}`).join() === '2:null');
    // A video (a reel, a video tweet): Video and Audio, never Photo or All, even with a cover picture.
    const reel = V.buildVideoSiteInfo({ ...carousel, images: undefined, video_items: undefined, thumbnail: 'https://scontent.cdninstagram.com/v/cover.jpg' });
    const reelC = DO.modeChoices(reel.options, reel.photos.length, reel.videoItems.length);
    check('photo switch: a video only is Video and Audio, never Photo (its cover is not a photo)', reel.photos.length === 0 && DO.modeOptions(reelC).join() === 'video,audio' && DO.activeModeOf('photo', reelC) === 'video' && DO.activeModeOf('all', reelC) === 'video', DO.modeOptions(reelC));
    const tweet = V.buildVideoSiteInfo(fixture('x'));
    check('photo switch: a video tweet has no Photo', tweet.photos.length === 0 && !DO.modeOptions(DO.modeChoices(tweet.options, tweet.photos.length, tweet.videoItems.length)).includes('photo'));
    // A post with photos and a video but no places for its videos (an older read): no All, the video and the photos apart.
    const oldMixed = DO.modeChoices(info.options, info.photos.length, 0);
    check('photo switch: no places for the videos, no All', DO.modeOptions(oldMixed).join() === 'video,audio,photo' && DO.activeModeOf('video', oldMixed, false) === 'video');
    // A sound only (SoundCloud, JioSaavn): Audio alone, no switch, whatever Save as says.
    const sc = V.buildVideoSiteInfo(fixture('soundcloud'));
    const scC = DO.modeChoices(sc.options, sc.photos.length, sc.videoItems.length);
    check('photo switch: a sound only is Audio alone', DO.modeOptions(scC).join() === 'audio' && DO.activeModeOf('video', scC, false) === 'audio' && DO.activeModeOf('photo', scC) === 'audio', DO.modeOptions(scC));
    check('all: the videos use the Video quality setting the queue knows, else best', DO.allQueueQuality('1080') === '1080p' && DO.allQueueQuality('720') === '720p' && DO.allQueueQuality('2160') === 'best' && DO.allQueueQuality('ask') === 'best');
    const only = V.buildVideoSiteInfo({ title: 'Post', extractor_key: 'Instagram', formats: [], images: [{ position: 1, candidates: [ig('x.jpg', 1080, 1080)] }] });
    const onlyC = DO.modeChoices(only.options, only.photos.length);
    check('photo switch: a post of photos only is Photo with no switch, whatever the setting', DO.activeModeOf('video', onlyC) === 'photo' && DO.activeModeOf('audio', onlyC) === 'photo' && DO.activeModeOf('all', onlyC, false) === 'photo' && DO.modeOptions(onlyC).join() === 'photo');
    check('photo switch: no photos, no Photo (a saved Photo pick falls back to Video)', DO.modeOptions(DO.modeChoices(yt.options, 0)).join() === 'video,audio' && DO.activeModeOf('photo', DO.modeChoices(yt.options, 0)) === 'video');
    check('photo names: the post title, else the site', V.photoBaseName(only) === 'Post' && V.photoBaseName({ title: '', site: 'Instagram' }) === 'Instagram');
    // A photo's page link carries its place in the post, so the queue and a later fresh link find it by place.
    const post = 'https://www.instagram.com/p/C1abc/';
    check('photo links: img_index is the place; the post link drops it; one photo alone keeps the plain post', V.photoPosition(`${post}?img_index=3`) === 3 && V.photoPosition(post) === null && V.postLink(`${post}?img_index=3`) === post && V.postLink(`${post}?a=1&img_index=3&b=2`) === `${post}?a=1&b=2` && V.photoLink(post, 4) === `${post}?img_index=4` && V.photoLink(`${post}?img_index=2`, 5) === `${post}?img_index=5` && V.photoPage(post, 1, 1) === post && V.photoPage(post, 1, 3) === `${post}?img_index=1`);
    // Other photo sites: X keeps an item's place in its path (where yt-dlp reads it), the rest in img_index.
    const xp = 'https://x.com/a/status/123';
    check('photo links on X: the place is /photo/N (or /video/N), the post link drops it', V.photoPosition(`${xp}/photo/3`) === 3 && V.photoPosition(`${xp}/video/2?s=20`) === 2 && V.postLink(`${xp}/video/2?s=20`) === `${xp}?s=20` && V.photoLink(`${xp}/photo/1?s=20`, 4) === `${xp}/photo/4?s=20` && V.photoPage(xp, 1, 2) === `${xp}/photo/1` && V.photoPosition(xp) === null);
    check('photo type from a Bluesky original\'s fragment', V.photoExtOf('https://pds.example/xrpc/com.atproto.sync.getBlob?did=d&cid=c#format=png') === 'png' && V.photoExtOf('https://pds.example/xrpc/com.atproto.sync.getBlob?did=d&cid=c') === 'jpg');
    {
      const KTR = 'modules/maglev-engine/android/src/main/java/com/maglev/engine/videosites/';
      const pr = read(`${KTR}PhotoReader.kt`);
      const vs2 = read(`${KTR}VideoSites.kt`);
      check('photo sites: pin.it is Pinterest, a Tumblr video page gives no photos, a Bluesky original is offered only when it answers', /h == "pin\.it"/.test(read(`${KTR}VideoHosts.kt`)) && /if \(isVideoPage\(html\)\) return null/.test(pr) && /usable = original\?\.takeIf \{ reachable\(/.test(pr) && /Size\(usable \?: img\.optString\("fullsize"\), w, h\)/.test(pr) && /try \{ pdsOf\(did\) \} catch/.test(pr));
      check('photo sites: a Bluesky server on the local network, by name or by where its name points, is refused, and a redirect from it counts as not reachable', /isLanHost\(host\) && !resolvesLocally\(host\)/.test(pr) && /getAllByName\(host\)/.test(pr) && /instanceFollowRedirects = false/.test(pr));
      check('photo sites: the photo fallback wraps the read with your account too', /viaAccount\(context, read, site, need\) \{ acct -> photosOr\(context, read\) \{ videoOnce\(context, read, acct\) \} \}/.test(read(`${KTR}VideoSites.kt`)));
      check('photo sites: the lookup is checked for a Stop after it returns, found or not', (vs2.match(/PhotoReader\.read\(VideoHosts\.postLink\(read\.url\), read\.photoStop\)\n\s*(?:\/\/[^\n]*\n\s*)?if \(read\.killing\)/g) || []).length === 2 && /read\.photoStop\.stop\(\)/.test(vs2) && /holdsForPhotos\(read\.url\)/.test(vs2));
    }
    check('photo type from X\'s query', V.photoExtOf('https://pbs.twimg.com/media/A?format=png&name=orig') === 'png' && V.photoExtOf('https://cdn.bsky.app/img/feed_fullsize/plain/did/cid@jpeg') === 'jpg');
    check('photo sites are on the host list', V.videoSiteName('https://www.pinterest.com/pin/123/') === 'Pinterest' && V.videoSiteName('https://bsky.app/profile/a.bsky.social/post/3abc') === 'Bluesky' && V.videoSiteName('https://www.flickr.com/photos/me/123/') === 'Flickr' && V.isVideoLink('https://pin.it/abc12') && !V.isVideoLink('https://www.pinterest.com/me/boards/'));
    {
      const KT2 = 'modules/maglev-engine/android/src/main/java/com/maglev/engine/';
      const vs2 = read(`${KT2}videosites/VideoSites.kt`);
      const pr = read(`${KT2}videosites/PhotoReader.kt`);
      check('kotlin: a photo site is read by yt-dlp first; its photo reader only after "no video", so a video\'s cover is never a photo', /plain = \{ photosOr\(context, read\) \{ videoOnce\(context, read, null\) \} \}/.test(vs2) && /val answer = try \{\s*ytdlp\(\)\s*\} catch \(e: VideoSitesException\) \{\s*if \(e\.code !in PHOTO_FALLBACK/.test(vs2));
      check('kotlin: only a tweet mixes its photos into a video read, and not when one item is picked', /if \(!PhotoReader\.mixes\(read\.url\) \|\| VideoHosts\.photoPosition\(read\.url\) != null\) return answer/.test(vs2) && /fun mixes\(url: String\): Boolean = siteOf\(url\) == "X"/.test(pr));
      check('kotlin: Pinterest gives its photo pins\' sizes through yt-dlp', /startsWith\("Pinterest", ignoreCase = true\)/.test(vs2) && /VideoHosts\.isInstagram\(url\) \|\| VideoHosts\.isPinterest\(url\)/.test(vs2));
      check('kotlin photo reader: no keys, no cookies kept, public addresses only', !/api_key|client_id|Authorization/.test(pr) && /cdn\.syndication\.twimg\.com\/tweet-result/.test(pr) && /public\.api\.bsky\.app\/xrpc/.test(pr) && /com\.atproto\.sync\.getBlob/.test(pr));
    }
    const RF = await import('../utils/videoSiteRefresh.ts');
    check('photo refresh: matched by place, never by size (places 2 and 3 share nothing but are told apart)', RF.pickSamePhoto(info, `${post}?img_index=3`)?.position === 3 && RF.pickSamePhoto(info, `${post}?img_index=2`)?.position === 2 && RF.pickSamePhoto(info, `${post}?img_index=9`) === null && RF.pickSamePhoto(only, post)?.position === 1);
    check('photo refresh: a photo name is told from a video or a sound', RF.isPhotoName('Post 2.jpg') && RF.isPhotoName('a.HEIC') && !RF.isPhotoName('a 1080p.mp4') && !RF.isPhotoName('a.m4a'));
    const hook = read('components/transfers/useVideoSiteRefresh.ts');
    check('photo refresh: a photo is read from its post link, so a mixed post with videos does not refuse its place', /isPhotoName\(d\.name\) && !d\.stream \? postLink\(pageUrl\) : pageUrl[\s\S]{0,120}videoSitesResolve\(readUrl/.test(hook));
    check('photo refresh: the hook gives a photo download the photo at its place', /isPhotoName\(d\.name\)[\s\S]{0,200}pickSamePhoto\(info, pageUrl\)/.test(hook));
    // Kotlin: the read, the trim, the queue and the card.
    const KT = 'modules/maglev-engine/android/src/main/java/com/maglev/engine/';
    const vs = read(`${KT}videosites/VideoSites.kt`);
    check('kotlin: an Instagram read ignores "no video" so a photo post answers, and a post with neither ends on no video', /keepsPhotos\(read\.url\)\) it\.addOption\("--ignore-no-formats-error"\)/.test(vs) && /!trimmed\.has\("images"\) && keepsPhotos\(read\.url\)[\s\S]{0,200}NO_VIDEO/.test(vs));
    check('kotlin: trim keeps the photos of Instagram posts only, and counts a carousel\'s videos without its photos', /fun imagesOf[\s\S]{0,300}startsWith\("Instagram"/.test(vs) && /if \(images != null\) videos else entries\.length\(\)/.test(vs));
    check('kotlin: a video with a length is never a photo, even when its formats did not come', /fun imagesOf[\s\S]{0,900}optDouble\("duration", 0\.0\) > 0\) return/.test(vs));
    check('kotlin: a mixed post says where its videos are, and an img_index read gives the video at that place, and fails when that video is gone instead of giving the first one', /out\.put\("video_items", videos\)/.test(vs) && /val position = if \(VideoHosts\.isInstagram\(read\.url\)\) VideoHosts\.photoPosition\(read\.url\) else null[\s\S]{0,400}requestedVideoMissing\(raw, position\)\) throw[\s\S]{0,300}trim\(raw, position[,)]/.test(vs) && /fun requestedVideoMissing/.test(vs) && /fun trim\(raw: JSONObject, position: Int\? = null[,)]/.test(vs));
    const pq = read(`${KT}videosites/PlaylistQueue.kt`);
    check('kotlin queue: photo entries read the post without the place, then add the photo at the entry\'s place as a plain file', pq.includes('"photo")') && /isPhoto\(q, e\)\) VideoHosts\.postLink\(url\)/.test(pq) && /fun isPhoto\(q: JSONObject, e: JSONObject\): Boolean = q\.optString\("quality"\) == "photo" \|\| e\.optString\("kind"\) == "photo"/.test(pq) && /\(e\["kind"\] as\? String\)\?\.takeIf \{ it == "photo" \|\| it == "video" \}\?\.let \{ entry\.put\("kind", it\) \}/.test(pq) && /fun addPhoto[\s\S]{0,600}photoPosition\(url\) \?: 1[\s\S]{0,300}it\.position == position/.test(pq) && /synchronized\(VideoWork\.lock\)[\s\S]{0,200}"running"\) return[\s\S]{0,200}EngineHost\.addDownload\(photo\.url/.test(pq));
    check('kotlin queue: a restored queue is saved paused, its adds read the flag under the lock, and Start all clears it then resumes the added downloads', /spec\["paused"\] == true\) q\.put\("paused", true\)/.test(pq) && /private fun holdOf\(q: JSONObject\)[^\n]*optBoolean\("paused", false\)/.test(pq) && /holdOf\(fresh\)/.test(pq) && /fun startAll[\s\S]{0,500}q\.remove\("paused"\)[\s\S]{0,400}EngineHost\.resumeDownload\(d\)/.test(pq) && /videoQueueStartAll[\s\S]{0,200}PlaylistQueue\.startAll/.test(read('modules/maglev-engine/android/src/main/java/com/maglev/engine/MaglevEngineModule.kt')));
    const flow = read(`${KT}share/QuickVideoFlow.kt`);
    check('kotlin card: the switch is only what the post has (All with photos and videos, Photo only with photos)', /Kind\.ALL\.takeIf \{ isMixed\(\) \}, Kind\.VIDEO\.takeIf \{ hasVideo\(\) \}, Kind\.AUDIO\.takeIf \{ hasAudio\(\) \}, Kind\.PHOTO\.takeIf \{ hasPhoto\(\) \}/.test(flow) && /private fun hasPhoto\(\): Boolean = video\?\.info\?\.photos\?\.isNotEmpty\(\) == true/.test(flow));
    check('kotlin card: photos only open on Photo, photos and videos on All, a sound only on Audio', /!hasVideo\(\) && !hasAudio\(\) && hasPhoto\(\) -> setKind\(Kind\.PHOTO\)\s*isMixed\(\) -> setKind\(Kind\.ALL\)/.test(flow) && /if \(!hasVideo\(\)\) audio = true else if \(!hasAudio\(\)\) audio = false/.test(flow));
    check('kotlin card: Photo and All go to the queue, All with the videos and each photo marked', /if \(photo \|\| all\) \{ downloadItems\(all\); return \}/.test(flow) && /if \(withVideos\) e \+ \("kind" to \(if \(isPhoto\) "photo" else "video"\)\)/.test(flow) && /PlaylistQueue\.start\(app, granted\)/.test(flow));
    const qt = read(`${KT}share/QuickShareText.kt`);
    const C = (await import('../constants/copy.ts')).photoCopy;
    check('kotlin card: the All words are the app\'s', qt.includes(`ALL = "${C.allLabel}"`) && qt.includes(`"${C.allOneByOne('best')}"`) && qt.includes(`"${C.allOneByOne('720p').replace('720p', '$quality')}"`) && C.youllGetItems(3, 2) === "You'll get 3 photos and 2 videos" && C.youllGetItems(1, 1) === "You'll get 1 photo and 1 video" && C.youllGetItems(0, 2) === "You'll get 2 videos");
    check('kotlin card: the photo words are the app\'s', qt.includes(`PHOTO = "${C.label}"`) && qt.includes(`"${C.youllGetOne(1080, 1350).replace('1080 × 1350', '$width × $height')}"`) && qt.includes(`"${C.cardAll(5).replace('5', '$n')}"`) && qt.includes(`"${C.oneByOne}"`));
    check('kotlin info: both builders pick photos the same way', read(`${KT}videosites/VideoSiteInfo.kt`).includes('fun photosOf') && read(`${KT}videosites/VideoSiteInfo.kt`).includes('photosOf(r),'));
    const opts = read('app/download-options.tsx');
    check('options: Photo saves one photo as a file and a carousel through the queue, each with its place', /photos\.length === 1[\s\S]{0,300}startDownload\(p\.url, \{ pageUrl: photoPage\(url, p\.position, photos\.length\)/.test(opts) && /videoQueueStart\(\{[\s\S]{0,200}quality: all \? allQueueQuality\(videoPrefs\.streamQuality\) : 'photo'/.test(opts));
    check('options: All lists every photo and video to pick, and marks each photo in the queue', /\.\.\.\(all \? \{ kind: it\.photo \? \('photo' as const\) : \('video' as const\) \} : \{\}\)/.test(opts) && /activeModeOf\(mode, choices, modeTouched\)/.test(opts) && /modeChoices\(displayed, photos\.length, videoItems\.length\)/.test(opts));
    check('queue grant: a read that used your account sends its site and the yes with the All and Photo queues, from the screen and from the card', /\.\.\.\(accountSite && accountOn \? \{ usedSite: accountSite, useAccount: true \} : \{\}\)/.test(opts) && /spec \+ mapOf\("usedSite" to askSite, "useAccount" to true\)/.test(flow) && /PlaylistQueue\.start\(app, granted\)/.test(flow));
    check('queue names: an All video is saved under the entry title, a playlist video under the site title', /e\.optString\("kind"\) == "video"\) e\.optString\("title"\)\.ifEmpty \{ null \} else null/.test(pq) && /addOptions\(info, row, url, folder, (?:batch|tag), named = named(?:, noSite = hidden)?\)/.test(pq) && /cleanTitle\(named \?: info\.title\)/.test(read(`${KT}videosites/VideoSiteInfo.kt`)));
    check('queue retry: each entry keeps its kind from the engine to the retry request, so a retried photo stays a photo', /"kind" to \(if \(e\.has\("kind"\)\) e\.optString\("kind"\) else null\)/.test(pq) && /kind\?: 'photo' \| 'video' \| null/.test(read('modules/maglev-engine/src/MaglevEngine.types.ts')) && /url: e\.url, \.\.\.\(e\.kind === 'photo' \|\| e\.kind === 'video' \? \{ kind: e\.kind \} : \{\}\)/.test(read('app/choose-videos.tsx')));
    check('a read of a pasted link with a place that holds a photo opens the post; only a queue read fails when its video is gone', /read\.queueId != null && requestedVideoMissing\(raw, position\)/.test(vs));
    check('queue guide: the boundary guide names the photo quality and the entry kinds', read('handbook/engine-boundary.md').includes("`quality` is `photo` for a queue of one post's photos") && read('modules/maglev-engine/src/MaglevEngine.types.ts').includes("kind?: 'photo' | 'video'"));
    check('account choices: the Photo and All screen shows the same account controls as the video form, and the card asks its next-time question on Photo and All', (opts.match(/\{accountControls\}/g) || []).length === 2 && /question = nextTimeQuestion\(v\)/.test(flow) && (flow.match(/nextTimeQuestion\(v\)/g) || []).length === 2);
    check('single photo: switching from All to Photo saves the one photo even when it was unticked there', /photos\.length === 1 && activeMode === 'photo' \? photos : photos\.filter/.test(opts));
    // JioSaavn: a song is one page; an album, playlist, featured list or artist opens Choose videos, in the app and on the card.
    check('jiosaavn: a song link is read at once', V.isVideoLink('https://www.jiosaavn.com/song/leja-re/OQsEfQFVUXk') && V.isVideoLink('https://www.saavn.com/s/song/hindi/Saathiya/O-Humdum-Suniyo-Re/KAMiazoCblU') && V.videoSiteName('https://www.jiosaavn.com/song/a/b') === 'JioSaavn' && !V.isVideoLink('https://www.jiosaavn.com/'));
    const PLs = await import('../utils/videoPlaylist.ts');
    const lists = ['https://www.jiosaavn.com/album/96/buIOjYZDrNA_', 'https://www.jiosaavn.com/s/playlist/2279fbe391defa793ad7076929a2f5c9/mood-english/LlJ8ZWT1ibN5084vKHRj2Q__', 'https://www.jiosaavn.com/featured/taaza-tunes/Me5RridRfDk_', 'https://www.jiosaavn.com/artist/krsna-songs/rYLBEve2z3U_'];
    check('jiosaavn: albums, playlists, featured lists and artists are playlists', lists.every((u) => PLs.isPlaylistUrl(u) && V.isVideoLink(u)), lists.filter((u) => !PLs.isPlaylistUrl(u)));
    // The music links: each row is [link, isVideoLink, isMusicLink, isSongListUrl, isPlaylistUrl]. VideoSitesTest.kt runs the same table.
    {
      const table = [
        ['https://soundcloud.com/ethmusic/lostin-powers-she-so-heavy', true, true, false, false],
        ['https://soundcloud.com/ethmusic/sets/summer-mix', true, true, true, true],
        ['https://soundcloud.com/ethmusic/sets/summer-mix/s-AbC123', true, true, true, true],
        ['https://soundcloud.com/ethmusic/lostin-powers-she-so-heavy/s-AbC123', true, true, false, false],
        ['https://on.soundcloud.com/AbCd123', true, true, false, false],
        ['https://soundcloud.com/ethmusic/likes', false, true, false, false],
        ['https://soundcloud.com/ethmusic/likes/s-AbC123', false, true, false, false],
        ['https://soundcloud.com/ethmusic/tracks', false, true, false, false],
        ['https://soundcloud.com/ethmusic/info', false, true, false, false],
        ['https://soundcloud.com/ethmusic', false, true, false, false],
        ['https://music.youtube.com/watch?v=MgNrAu2pzNs&si=x', true, true, false, false],
        ['https://music.youtube.com/browse/MPREb_gTAcphH99wE', true, true, true, true],
        ['https://music.youtube.com/playlist?list=OLAK5uy_kAbC123', true, true, false, true],
        ['https://music.youtube.com/playlist?list=RDCLAK5uy_kAbC123', true, true, false, true],
        ['https://music.youtube.com/playlist?list=RDabc123', true, true, false, false],
      ];
      const wrong = table.filter(([u, video, music, songs, playlist]) =>
        V.isVideoLink(u) !== video || V.isMusicLink(u) !== music || V.isSongListUrl(u) !== songs || PLs.isPlaylistUrl(u) !== playlist);
      check('music links: SoundCloud tracks, sets and private links, YouTube Music songs, albums and curated lists read as they should; a profile tab is not a track', wrong.length === 0, wrong.map((r) => r[0]));
      check('a curated YouTube Music list is a playlist, an automatic mix is not', PLs.extractYouTubePlaylistUrl('https://music.youtube.com/watch?v=x&list=RDCLAK5uy_kAbC123') === 'https://www.youtube.com/playlist?list=RDCLAK5uy_kAbC123' && PLs.extractYouTubePlaylistUrl('https://www.youtube.com/watch?v=x&list=RDabc') === null);
    }
    check('jiosaavn: a song, another host and a YouTube watch link are not', !PLs.isPlaylistUrl('https://www.jiosaavn.com/song/leja-re/OQsEfQFVUXk') && !PLs.isPlaylistUrl('https://evil.test/album/a/b') && !PLs.isPlaylistUrl('https://www.youtube.com/watch?v=abc&list=PL1') && PLs.isPlaylistUrl('https://www.youtube.com/playlist?list=PL1'));
    check('jiosaavn: a list starts on Audio whatever the Video setting', PLs.defaultPlaylistQuality('1080', 'video', lists[0]) === 'audio' && PLs.defaultPlaylistQuality('1080', 'video', 'https://www.youtube.com/playlist?list=PL1') === 'best');
    const song = V.buildVideoSiteInfo({ title: 'Leja Re', id: 'OQsEfQFVUXk', extractor_key: 'JioSaavnSong', duration: 224, formats: [128, 320].map((k) => ({ format_id: String(k), url: `https://aac.saavncdn.com/${k}.mp4`, ext: 'm4a', abr: k, vcodec: 'none', protocol: 'https' })) });
    check('jiosaavn: a song is Audio only, from the 320 kbps file', song.options.length > 0 && song.options.every((o) => o.audioOnly) && song.audioSources.some((x) => x.kbps === 320 && x.codec === 'aac'), song.options.map((o) => o.id));
    const ktHosts = read('modules/maglev-engine/android/src/main/java/com/maglev/engine/videosites/VideoHosts.kt');
    check('jiosaavn: the card, its background job and both screens ask the same playlist question', /isPlaylistLink get\(\) = VideoHosts\.isPlaylist\(app, url\)/.test(read(`modules/maglev-engine/android/src/main/java/com/maglev/engine/share/QuickVideoFlow.kt`)) && read(`modules/maglev-engine/android/src/main/java/com/maglev/engine/videosites/VideoJobs.kt`).includes('VideoHosts.isPlaylist(c, url)') && ktHosts.includes('fun isSongList') && read('app/add-download.tsx').includes('isPlaylistUrl(input)') && read('app/download-options.tsx').includes('isPlaylistUrl(url)'));
    check('jiosaavn: a queue entry with only sound saves as Audio, and list links lose yt-dlp\'s own fragment', /soundOnly[\s\S]{0,120}if \(soundOnly\) "audio"/.test(read(`modules/maglev-engine/android/src/main/java/com/maglev/engine/videosites/PlaylistQueue.kt`)) && kt.includes('#__youtubedl_smuggle=') && kt.includes('plainEntryUrl(rawUrl)'));
    // Snapchat: Spotlight and short links are read; stories and profiles end on their own message; a broken reader says so.
    check('snapchat: Spotlight, short links, stories and profiles are on the list; the home page is not', ['https://www.snapchat.com/spotlight/W7_abc', 'https://www.snapchat.com/@someone/spotlight/W7_abc', 'https://snapchat.com/t/AbCd1234', 'https://story.snapchat.com/p/x', 'https://www.snapchat.com/add/someone', 'https://www.snapchat.com/@someone'].every((u) => V.isVideoLink(u) && V.videoSiteName(u) === 'Snapchat') && !V.isVideoLink('https://www.snapchat.com/'));
    check('snapchat: both codes end on Close with their own words', ['SITE_SNAPCHAT_DOWN', 'SITE_SNAPCHAT_STORY'].every((c) => V.videoSiteErrorAction(c).primary === 'close' && V.videoSiteErrorAction(c).secondary === null) && M.SITE_SNAPCHAT_DOWN === "Snapchat isn't working right now. Maglev updates its video reader on its own, so try again later." && M.SITE_SNAPCHAT_STORY === "Snapchat stories and profiles can't be saved.");
    check('snapchat: kotlin follows a short link, sorts stories out before the read and maps a broken reader', /if \(VideoHosts\.isSnapchat\(read\.url\)\) read\.target = snapchatTarget\(read\)/.test(kt) && kt.includes('read.error = if (VideoHosts.isSnapchat(read.url)) snapchatError(e) else e') && /YoutubeDLRequest\(read\.target \?: read\.url\)/.test(kt) && /instanceFollowRedirects = false[\s\S]{0,400}isLanHost|isLanHost[\s\S]{0,400}instanceFollowRedirects = false/.test(kt));
  }
  check('the plugin copies the host list into the APK for Kotlin', read('plugins/withShareIntents.js').includes("'videoHosts.json'"));
  check('vk: one video page, also opened over a feed or wall by ?z=, not a feed, profile or video list; the browser and refresher only take one video there', ['https://vk.com/video-1_2', 'https://vk.com/clip-1_2', 'https://vk.com/video_ext.php?oid=-1&id=2', 'https://vk.com/feed?z=video-1_2%2Fpl_cat', 'https://vk.com/wall-1_2?z=clip-1_2', 'https://vkvideo.ru/video-1_2'].every((u) => V.isVideoLink(u)) && ['https://vk.com/feed', 'https://vk.com/id123', 'https://vk.com/videos-123', 'https://vk.com/video/@club', 'https://vk.com/feed?z=photo1_2'].every((u) => !V.isVideoLink(u) && !V.isReadableSiteUrl(u)) && V.isReadableSiteUrl('https://vk.com/video-1_2') && V.isReadableSiteUrl('https://www.youtube.com/@channel'));
  check('vk: a video opened over a feed or wall reads as its own page (clip stays a clip), any other link is left alone; kotlin reads the same', V.vkVideoLink('https://vk.com/feed?z=video-22822305_456239018') === 'https://vk.com/video-22822305_456239018' && V.vkVideoLink('https://m.vk.com/feed?w=x&z=video-1_2%2Fabc') === 'https://vk.com/video-1_2' && V.vkVideoLink('https://vk.com/wall-1_5?z=clip-1_2') === 'https://vk.com/clip-1_2' && V.vkVideoLink('https://vk.com/video-1_2_abc') === 'https://vk.com/video-1_2' && V.vkVideoLink('https://vk.com/feed') === 'https://vk.com/feed' && V.vkVideoLink('https://example.com/feed?z=video-1_2') === 'https://example.com/feed?z=video-1_2' && /return VideoHosts\.vkVideoLink\(clean\)/.test(read('modules/maglev-engine/android/src/main/java/com/maglev/engine/videosites/VideoSites.kt')));
  check('new hosts: one video page, not a channel', V.isVideoLink('https://clips.twitch.tv/Abc') && !V.isVideoLink('https://www.twitch.tv/somechannel') && V.isVideoLink('https://fb.watch/abc/') && !V.isVideoLink('https://www.linkedin.com/feed/') && V.videoSiteName('https://www.bilibili.com/video/BV1xx411c7mD') === 'Bilibili');
  const gradle = read('modules/maglev-engine/android/build.gradle');
  check('library module only: no ffmpeg, no aria2c', /youtubedl-android:library:\d/.test(gradle) && !/youtubedl-android:(ffmpeg|aria2c)/.test(gradle));
  const rsOpts = readRustModule('native/maglev-core/src/http_dl/driver.rs');
  check('rust: parts option, mutually exclusive with stream', /pub parts: Option<PartsSpec>/.test(rsOpts) && /opts\.stream\.is_some\(\)/.test(rsOpts));
  const rsStream = read('native/maglev-core/src/http_dl/stream/mod.rs');
  check('rust: parts become a video track and an audio track (mux_needed)', /pub fn parts_resolved/.test(rsStream) && /TrackRole::Video/.test(rsStream) && /fn parts_options_parse/.test(rsStream));
  const bridge = read('modules/maglev-engine/src/MaglevNativeBridge.ts');
  check('bridge: both calls, none through the engine restart rule', /public videoSitesResolve/.test(bridge) && /public async videoSitesVersion/.test(bridge) && !/this\.route\('videoSites/.test(bridge));
  const mock = read('modules/maglev-engine/src/MaglevMockEngine.ts');
  check('mock engine never invents video qualities', /videoSitesResolve[\s\S]{0,200}VIDEO_SITES_UNAVAILABLE/.test(mock));
  const screen = read('app/add-download.tsx');
  check('screen reads video pages and shows the reading state', screen.includes('videoSitesResolve') && screen.includes('Reading the video…') && screen.includes('isVideoLink'));
  check('screen exposes Sound chips and forwards extractAudio', screen.includes('label="Sound"') && screen.includes('extractAudio: true') && screen.includes('applySoundQuality'));
  check('screen: Open in browser for login and unsupported errors', screen.includes('errorOffersBrowser') && screen.includes("label: 'Open in browser'"));
  check('screen: never says yt-dlp', !/yt-dlp|ytdlp/i.test(screen));
  const mh = await import('../utils/browser/mediaHit.ts');
  const ytHit = { kind: 'video', url: null, unusable: 'blob', videoClass: 'blob', poster: null, linkHref: null, alt: '', pageUrl: 'https://m.youtube.com/watch?v=jNQXAC9IVRw' };
  const ytMenu = mh.buildMediaMenu(ytHit);
  check('long-press on a YouTube video offers Download this video for the page, no dead-end note', ytMenu.note === null && ytMenu.items[0]?.id === 'download-page-video' && ytMenu.items[0]?.url === ytHit.pageUrl);
  const otherMenu = mh.buildMediaMenu({ ...ytHit, pageUrl: 'https://example.com/v' });
  check('other blob videos keep the files-found note', otherMenu.note === mh.mediaMenuCopy.videoBlob && !otherMenu.items.some((i) => i.id === 'download-page-video'));
  check('browser sends the page to the add sheet', /onDownloadPage=\{\(u\) => router\.push\(\{ pathname: '\/add-download', params: \{ url: u, \.\.\.privateParam\(\) \} \}\)\}/.test(read('app/browser.tsx')));
  const share = read('modules/maglev-engine/android/src/main/java/com/maglev/engine/share/QuickShareActivity.kt');
  // 1.3: a shared video page gets the Quick card at once; its More options opens Download options with the link and the read it holds.
  check('shared video-site page opens the Quick card', /WEB_PAGE && VideoHosts\.videoPage\(applicationContext, cls\.source\) != null\)[\s\S]{0,600}startVideo\(link, viaPage = false, fromPage = fromBrowser, viaAlias = aliasLink != null\)/.test(share));
  check('the Quick card\'s More options opens Download options and hands its read over', /maglev:\/\/download-options\?url=/.test(read('modules/maglev-engine/android/src/main/java/com/maglev/engine/share/QuickVideoFlow.kt')));
  check('the share card reads the shared host list, not a copy', !/VIDEO_SITE_HOSTS = listOf/.test(share) && read('modules/maglev-engine/android/src/main/java/com/maglev/engine/videosites/VideoHosts.kt').includes('"videoHosts.json"'));
  // On a phone, R8 stripped commons-compress's reflectively registered zip classes and
  // init failed with "class X is not a concrete class" ("Video sites aren't available in this build").
  const rules = read('modules/maglev-engine/android/consumer-rules.pro');
  check('R8 keeps the yt-dlp library and the commons-compress zip classes it registers by reflection',
    rules.includes('-keep class com.yausername.** { *; }') && rules.includes('-keep class org.apache.commons.compress.archivers.zip.** { *; }'));

  // ---- fresh links for a refused download (yt-dlp update, same quality again)
  const R = await import('../utils/videoSiteRefresh.ts');
  check('quality: "Title 1080p.mp4" is 1080', JSON.stringify(R.qualityOfName('Big Buck Bunny 1080p.mp4')) === JSON.stringify({ height: 1080, audioOnly: false, hdr: false }));
  check('quality: deduplicated "Title 1080p (2).mp4" is 1080', JSON.stringify(R.qualityOfName('Title 1080p (2).mp4')) === JSON.stringify({ height: 1080, audioOnly: false, hdr: false }));
  check('quality: a name with no height has none', R.qualityOfName('Clip.mp4').height === null && !R.qualityOfName('Clip.mp4').audioOnly);
  check('quality: .m4a is audio only', R.qualityOfName('Song.m4a').audioOnly === true && R.qualityOfName('Song.m4a').height === null);
  check('quality: a .webm with no height is the site\'s own sound, one with a height is a video', R.qualityOfName('Song.webm').audioOnly === true && R.qualityOfName('Clip 720p.webm').audioOnly === false && R.qualityOfName('Clip 720p.webm').height === 720);
  check('quality: a 4-digit height in the title is not taken from the middle', R.qualityOfName('Top 720p Moments 480p.mp4').height === 480);
  check('quality: "Title 2160p HDR.mp4" is 2160 and HDR; a plain name is not', R.qualityOfName('Sky 2160p HDR.mp4').hdr === true && R.qualityOfName('Sky 2160p HDR.mp4').height === 2160 && R.qualityOfName('Sky 2160p.mp4').hdr === false && R.qualityOfName('Sky 2160p HDR (2).mp4').hdr === true);
  {
    const hdrFmt = (id, v, h, extra) => ({ format_id: id, url: `https://a.test/${id}`, ext: 'mp4', vcodec: v, acodec: 'none', height: h, width: Math.round(h * 16 / 9), tbr: 9000, filesize: 9000000, protocol: 'https', ...extra });
    const aud = { format_id: '140', url: 'https://a.test/140.m4a', ext: 'm4a', vcodec: 'none', acodec: 'mp4a.40.2', abr: 129, tbr: 129, filesize: 129000, protocol: 'https' };
    const both = V.buildVideoSiteInfo({ title: 'Sky', formats: [aud, hdrFmt('s', 'avc1.640028', 1080), hdrFmt('h', 'vp9.2', 1080, { dynamic_range: 'HDR10', ext: 'webm' })] });
    check('refresh: an HDR download is refreshed to its HDR row, an SDR one to the SDR row', R.pickSameOption(both, 'Sky 1080p HDR.mp4').id === 'h+140' && R.pickSameOption(both, 'Sky 1080p.mp4').id === 's+140');
    const sdrOnly = V.buildVideoSiteInfo({ title: 'Sky', formats: [aud, hdrFmt('s', 'avc1.640028', 1080)] });
    check('refresh: an HDR download is never silently swapped for the SDR picture', R.pickSameOption(sdrOnly, 'Sky 1080p HDR.mp4') === null);
  }
  check('pick: same height from a fresh page', R.pickSameOption(yt, `${yt.title} 720p.mp4`)?.height === 720);
  check('pick: audio only gets the audio option', R.pickSameOption(yt, `${yt.title}.m4a`)?.id === 'audio-140');
  check('pick: a height the page no longer has gives null', R.pickSameOption(yt, 'X 4320p.mp4') === null);
  check('pick: no height (Instagram) takes the only plain video', R.pickSameOption(ig, 'Reel.mp4')?.id === '2');
  check('pick: .m4a on combined site picks its audio extraction option', R.pickSameOption(x, 'Post.m4a')?.extractAudio === true && R.pickSameOption(ig, 'Reel.m4a')?.extractAudio === true);
  check('pick: no height on a page of many qualities gives null', R.pickSameOption(yt, 'Clip.mp4') === null);
  const dl = (o) => ({ id: 'd1', state: 'needs_link', name: 'A 1080p.mp4', pageUrl: 'https://www.youtube.com/watch?v=1', error: { code: 'LINK_REFUSED' }, ...o });
  const t0 = 1_000_000_000;
  check('refresh: a refused YouTube download with no try yet', R.shouldRefresh(dl({}), undefined, t0));
  check('refresh: an expired link too', R.shouldRefresh(dl({ error: { code: 'LINK_EXPIRED' } }), undefined, t0));
  check('refresh: not within the hour', !R.shouldRefresh(dl({}), t0 - 30 * 60_000, t0) && R.shouldRefresh(dl({}), t0 - 61 * 60_000, t0));
  check('refresh: not for sign-in, other states, other sites or no page', !R.shouldRefresh(dl({ error: { code: 'AUTH_REQUIRED' } }), undefined, t0)
    && !R.shouldRefresh(dl({ state: 'error' }), undefined, t0) && !R.shouldRefresh(dl({ pageUrl: 'https://example.com/a' }), undefined, t0) && !R.shouldRefresh(dl({ pageUrl: null }), undefined, t0));
  // A download started from a read refreshes on any site; one the browser found refreshes only on a listed host.
  const off = 'https://www.mixcloud.com/a/b/';
  check('refresh: a marked download on an unlisted site refreshes', R.shouldRefresh(dl({ pageUrl: off, fromRead: true }), undefined, t0));
  check('refresh: an unmarked download on an unlisted site does not (a browser-found one, or one from before the mark)', !R.shouldRefresh(dl({ pageUrl: off }), undefined, t0) && !R.shouldRefresh(dl({ pageUrl: off, fromRead: false }), undefined, t0));
  check('refresh: a listed host refreshes marked or not', R.shouldRefresh(dl({ fromRead: true }), undefined, t0) && R.shouldRefresh(dl({ fromRead: false }), undefined, t0) && R.shouldRefresh(dl({}), undefined, t0));
  check('refresh: a mark with no page has nothing to read', !R.shouldRefresh(dl({ pageUrl: null, fromRead: true }), undefined, t0));
  check('refresh: a marked download still obeys the state, the code and the hour', !R.shouldRefresh(dl({ pageUrl: off, fromRead: true, state: 'error' }), undefined, t0)
    && !R.shouldRefresh(dl({ pageUrl: off, fromRead: true, error: { code: 'AUTH_REQUIRED' } }), undefined, t0) && !R.shouldRefresh(dl({ pageUrl: off, fromRead: true }), t0 - 1000, t0));
  const gone = dl({ id: 'gone', pageUrl: off, fromRead: true });
  check('refresh: the card offers Update for a marked unlisted download, then Paste new link once a try failed', R.offersFreshLink(gone) && (R.noteRefreshFailed(gone), !R.offersFreshLink(gone)) && (R.noteRefreshWorked('gone'), R.offersFreshLink(gone)));
  const ytGone = dl({ id: 'ytgone' });
  check('refresh: a failed try on a listed host keeps Update (a yt-dlp update can fix it)', (R.noteRefreshFailed(ytGone), R.offersFreshLink(ytGone)));
  const hookSrc = read('components/transfers/useVideoSiteRefresh.ts');
  check('refresh: the page is read with the default sign-in mode (never forced on or off) and a playlist on an unlisted page is not guessed at', hookSrc.includes('videoSitesResolve(readUrl, undefined, true)') && !/videoSitesResolve\([^)]*'(on|off)'/.test(hookSrc) && /!listed && \(raw\?\._type === 'playlist'/.test(hookSrc));
  const ENGINE_KT2 = 'modules/maglev-engine/android/src/main/java/com/maglev/engine/';
  check('mark: Kotlin addOptions (job, queue, streams) and both screens set fromRead; the browser adds do not', read(ENGINE_KT2 + 'videosites/VideoSiteInfo.kt').includes('opts["fromRead"] = true')
    && read('app/add-download.tsx').includes('fromRead: true') && read('app/download-options.tsx').includes('fromRead: true')
    && !read('components/browser/startFound.ts').includes('fromRead') && !read('components/browser/StreamSheet.tsx').includes('fromRead'));
  // A refresh marks its link fromRead only so Kotlin adds that read's cookies; the engine never changes the mark after the add.
  const actionsRs = read('native/maglev-core/src/http_dl/driver/actions.rs');
  const refreshRs = actionsRs.slice(actionsRs.indexOf('pub async fn refresh_url('), actionsRs.indexOf('pub(super) fn start_over('));
  const driverRs = read('native/maglev-core/src/http_dl/driver.rs');
  const bindRs = driverRs.slice(driverRs.indexOf('impl NewLinkBind'), driverRs.indexOf('fn paused_link_fit('));
  check('mark: a refresh sends it for the read\'s cookies only; the engine never changes the mark on a new link', /fromRead: true/.test(hookSrc)
    && refreshRs.length > 0 && bindRs.length > 0 && !/from_read/.test(refreshRs) && !/from_read/.test(bindRs));
  const DC = await import('../utils/downloadCopy.ts');
  check('card: says Video sites need an update for a refused video-site download', DC.downloadStatus(dl({})).lead === 'Video sites need an update');
  check('card: the button is Update, then Paste new link', DC.downloadActions(dl({})).map((a) => a.label).join() === 'Update,Paste new link');
  check('card: other sites keep Paste new link', DC.downloadActions(dl({ pageUrl: 'https://example.com/a' })).map((a) => a.label).join() === 'Paste new link');

  // ---- TikTok (issue 689): links signed for the read's cookies, a restart, and a pasted page
  // TikTok signs each video link for the `tt_chain_token` cookie its page set; fetched without it, the link gets 403.
  // yt-dlp lists those cookies per format; Kotlin keeps them in memory and hands them to Rust, never to the app.
  const tiktok = V.buildVideoSiteInfo(fixture('tiktok'));
  check('tiktok: the read lists its qualities with the page as Referer and never a cookie', tiktok.options.length >= 3
    && tiktok.options.every((o) => V.engineHeaders(o.video).Referer === 'https://www.tiktok.com/@tiktok/video/7366196093748546821' && !V.engineHeaders(o.video).Cookie)
    && !JSON.stringify(fixture('tiktok')).includes('"cookies"'));
  const readCookies = read(ENGINE_KT2 + 'videosites/ReadCookies.kt');
  const engineHostSrc = read(ENGINE_KT2 + 'EngineHost.kt');
  const addBody = engineHostSrc.slice(engineHostSrc.indexOf('fun addDownload('), engineHostSrc.indexOf('fun pauseDownload('));
  const refreshBody = engineHostSrc.slice(engineHostSrc.indexOf('fun refreshDownloadUrl('), engineHostSrc.indexOf('fun refreshDownloadUrl(') + 700);
  check('tiktok: every add and every new link gets the cookies the read set for that link, before Rust sees the options',
    /ReadCookies\.addTo\(opts, url\)\s*\n\s*val res = call \{ NativeCore\.nativeAddDownload\(url, Json\.toJson\(opts\)\)/.test(addBody)
    && /ReadCookies\.addTo\(opts, url\)\s*\n\s*return call \{ NativeCore\.nativeRefreshDownloadUrl\(id, url, Json\.toJson\(opts\)\)/.test(refreshBody));
  check('tiktok: the read notes each kept format\'s cookies by its link; the answer never carries them', /trim\(raw, position, cookies\)/.test(kt) && /val keepsCookies = ReadCookies\.noteRead\(cookies\)/.test(kt) && /!keepsCookies\) store\(context, read\.url, text\)/.test(kt)
    && !/"cookies"/.test(kt.slice(kt.indexOf('private val FORMAT_KEYS'), kt.indexOf('fun requestedVideoMissing'))));
  check('tiktok: the cookies stay in memory (no file, no preferences) and go to Rust as per-host Cookies',
    !/File\(|openFileOutput|SharedPreferences|getSharedPreferences/.test(readCookies) && readCookies.includes('headers["Cookies"] = merged'));
  // A restart loses the signed link and the cookies: the download waits as an expired link the app refreshes, never "Needs sign-in".
  const lost = dl({ pageUrl: 'https://www.tiktok.com/@tiktok/video/7366196093748546821', fromRead: true, error: { code: 'LINK_EXPIRED', message: 'This link expired. It needs a fresh one to continue.' } });
  check('tiktok: a link lost on restart refreshes by itself and the card says Link expired · Update', R.shouldRefresh(lost, undefined, t0)
    && DC.downloadStatus(lost).lead === 'Link expired · Update' && DC.linkProblem(lost).body === 'This link expired. It needs a fresh one to continue.');
  // Paste new link: what the TikTok app shares is the video's page. It is read like the first add, never probed as a file.
  const ttDl = { pageUrl: 'https://www.tiktok.com/@tiktok/video/7366196093748546821', fromRead: true };
  check('paste: a video-site page link on a read download is read as a page', R.pastedLinkUse(ttDl, 'https://www.tiktok.com/@tiktok/video/7366196093748546821?_r=1') === 'read');
  check('paste: a file link goes to the engine as it is, and so does any link on a download no read made', R.pastedLinkUse(ttDl, 'https://cdn.example/v.mp4') === 'file'
    && R.pastedLinkUse({ pageUrl: 'https://example.com/a', fromRead: false }, 'https://www.tiktok.com/@a/video/1') === 'file');
  check('paste: a pasted link the engine calls a page is read as one; a refused media link reads the download\'s own page; a read download only', R.pasteNeedsRead(ttDl, 'NOT_A_FILE') && R.pasteNeedsRead(ttDl, 'LINK_REFUSED')
    && !R.pasteNeedsRead(ttDl, 'FILE_CHANGED') && !R.pasteNeedsRead({ pageUrl: 'https://example.com/a', fromRead: false }, 'NOT_A_FILE')
    && R.pageToRead(ttDl, 'NOT_A_FILE', 'https://example.com/p') === 'https://example.com/p' && R.pageToRead(ttDl, 'LINK_REFUSED', 'https://cdn.example/v.mp4') === ttDl.pageUrl);
  const detail = read('app/download/[id].tsx');
  check('paste: the download page reads a pasted page with that link and shows the engine\'s answer to the read\'s link', detail.includes('refreshVideoSiteDownload(d, actions.newLink, false, text)') && detail.includes('pageToRead(d, res.code, text)')
    && detail.includes('url: res.link?.url ?? text, options: res.link?.options') && detail.includes('{ ...choice.options, restart: true }')
    && /const pageUrl = page \?\? d\.pageUrl/.test(read('components/transfers/useVideoSiteRefresh.ts')));

  // ---- yt-dlp stays current
  // The library's updater trusted a saved tag, deleted the copy in use before the new one was in place and never
  // checked a checksum. Maglev now fetches yt-dlp's stable release files itself and checks them against SHA2-256SUMS.
  const rel = read('modules/maglev-engine/android/src/main/java/com/maglev/engine/videosites/YtDlpRelease.kt');
  check('kotlin updates yt-dlp from the stable release files, checked against SHA2-256SUMS, never through the library',
    rel.includes('https://github.com/yt-dlp/yt-dlp/releases/latest/download/SHA2-256SUMS') && /got != latest\.sha256/.test(kt) && !kt.includes('updateYoutubeDL'));
  const resolveBody = kt.slice(kt.indexOf('fun resolve'), kt.indexOf('fun classify'));
  check('kotlin: resolve never updates or waits on an update', !/update|autoUpdate/i.test(resolveBody.replace(/\/\/.*$/gm, '')) && !kt.includes('shouldAutoUpdate'));
  check('kotlin: one update at a time', /synchronized\(updateLock\)/.test(kt) && kt.includes('"checkedAt"'));
  const upd = read('modules/maglev-engine/android/src/main/java/com/maglev/engine/videosites/VideoSitesUpdater.kt');
  check('kotlin: daily unique periodic work, unmetered unless mobile data is allowed, cancelled when off',
    /PeriodicWorkRequest\.Builder\(VideoSitesUpdateWorker::class\.java, 1, TimeUnit\.DAYS\)/.test(upd) && upd.includes('ExistingPeriodicWorkPolicy.KEEP') && /if \(mobileData\) NetworkType\.CONNECTED else NetworkType\.UNMETERED/.test(upd) && upd.includes('cancelUniqueWork(UNIQUE_PERIODIC)'));
  check('module exposes videoSitesStatus and videoSitesConfigure', mod.includes('AsyncFunction("videoSitesStatus")') && mod.includes('AsyncFunction("videoSitesConfigure")') && /public async videoSitesConfigure/.test(bridge));
  check('module exposes videoSitesUpdate off the main thread', /AsyncFunction\("videoSitesUpdate"\)[\s\S]*?EngineHost\.ioScope\.launch/.test(mod) && mod.includes('VideoSites.versionLabel'));
  check('bridge and mock expose videoSitesUpdate', /public async videoSitesUpdate/.test(bridge) && /videoSitesUpdate\(\)[\s\S]{0,200}status: 'current'/.test(mock) && read('modules/maglev-engine/src/MaglevEngine.types.ts').includes('videoSitesUpdate()'));
  check('refreshDownloadUrl passes options through', /refreshDownloadUrl = useCallback\(\(id: string, url: string, options: DownloadOptions = \{\}\) => maglevEngine\.refreshDownloadUrl\(id, url, options\)/.test(read('context/EngineContext.tsx')));
  const hook = read('components/transfers/useVideoSiteRefresh.ts');
  check('hook: read the page, same quality, new links with parts; update only when asked', hook.includes('if (updateFirst) await maglevEngine.videoSitesUpdate()') && hook.includes('pickSameOption') && hook.includes('partsOption(option)') && hook.includes('offer(refreshDownloadUrl, d.id'));
  {
    const partsDl = { stream: { kind: 'parts', segmentsDone: 0, segmentsTotal: 2 } };
    const hlsDl = { stream: { kind: 'hls', segmentsDone: 1, segmentsTotal: 10 } };
    const dashDl = { stream: { kind: 'dash', segmentsDone: 1, segmentsTotal: 10 } };
    const fileDlNull = { stream: null };
    const fileDlUndef = {};
    const partsOpt = { audio: { url: 'https://a.test/audio.m4a', headers: {} } };
    const hlsOpt = { audio: null, stream: 'hls' };
    const dashOpt = { audio: null, stream: 'dash' };
    const fileOpt = { audio: null };
    const ytJoined = R.pickSameOption(yt, `${yt.title} 1080p.mp4`) ?? R.pickSameOption(yt, `${yt.title} 720p.mp4`);
    check('refresh kind: parts, playlist and file downloads accept only matching option kinds',
      R.optionMatchesDownloadKind(partsDl, partsOpt)
      && Boolean(ytJoined?.audio) && R.optionMatchesDownloadKind(partsDl, ytJoined)
      && R.optionMatchesDownloadKind(hlsDl, hlsOpt)
      && R.optionMatchesDownloadKind(dashDl, dashOpt)
      && R.optionMatchesDownloadKind(hlsDl, dashOpt)
      && R.optionMatchesDownloadKind(fileDlNull, fileOpt)
      && R.optionMatchesDownloadKind(fileDlUndef, fileOpt));
    check('refresh kind: cross-kind pairs (parts/file, parts/playlist, file/playlist) are rejected',
      !R.optionMatchesDownloadKind(partsDl, fileOpt)
      && !R.optionMatchesDownloadKind(partsDl, hlsOpt)
      && !R.optionMatchesDownloadKind(hlsDl, partsOpt)
      && !R.optionMatchesDownloadKind(hlsDl, fileOpt)
      && !R.optionMatchesDownloadKind(fileDlNull, partsOpt)
      && !R.optionMatchesDownloadKind(fileDlUndef, partsOpt)
      && !R.optionMatchesDownloadKind(fileDlNull, hlsOpt)
      && !R.optionMatchesDownloadKind(fileDlUndef, dashOpt));
    check('refresh kind: hook uses three-way matcher and passes playlist-only stream flag to pickSameOption',
      hook.includes("pickSameOption(info, d.name, d.size, Boolean(d.stream && d.stream.kind !== 'parts'))")
      && hook.includes('!optionMatchesDownloadKind(d, option)'));
  }
  check('hook is mounted once, in the root layout', read('app/_layout.tsx').includes('useVideoSiteRefresh()') && !read('app/(tabs)/_layout.tsx').includes('useVideoSiteRefresh'));
  const dset = read('app/settings/downloads.tsx');
  const uset = read('app/settings/updates.tsx');
  const vset = read('app/settings/video-sites.tsx') + read('components/settings/VideoSiteUpdates.tsx');
  const idx = read('utils/settingsIndex.ts');
  check('settings: the video site update rows live on the Video sites page, not on Updates or Downloads', !dset.includes('Video sites') && !dset.includes('VideoSitesRow')
    && !uset.includes('Keep video sites working') && !uset.includes('VideoSitesSection') && vset.includes('<VideoSiteUpdates />') && vset.includes('title="Video site helper"') && vset.includes('Keep video sites working') && vset.includes('Update on mobile data') && vset.includes('videoSitesUpdate()'));
  check('settings: prefs default on / off and reach native', /videoSitesAuto: true, videoSitesMobile: false/.test(read('utils/prefs/update.ts')) && hook.includes('videoSitesConfigure(videoSitesAuto, videoSitesMobile)'));
  check('settings rows are searchable', ['video-sites-keep-working', 'video-sites-update-mobile', 'video-sites-helper'].every((id) => idx.includes(`"${id}"`)));

  // ---- A site that only streams (SoundCloud): no plain m4a, so the best AAC playlist is the Audio only row
  const sc = V.buildVideoSiteInfo(fixture('soundcloud'));
  check('soundcloud: one row, Audio only, from the 160 kbps AAC playlist', sc.options.length === 1 && sc.options[0].id === 'audio-hls_aac_160k' && sc.options[0].audioOnly, sc.options.map((o) => o.id));
  check('soundcloud: the row is a playlist for the stream path, with its Referer and User-Agent', sc.options[0].stream === 'hls' && sc.options[0].video.url.endsWith('aac160.m3u8') && V.engineHeaders(sc.options[0].video).Referer === 'https://soundcloud.com/' && V.engineHeaders(sc.options[0].video)['User-Agent'] === 'Mozilla/5.0');
  check('soundcloud: size is the bitrate times the length, shown as an estimate', sc.options[0].estBytes === 4_800_000 && sc.options[0].sizeExact === false && sc.options[0].label === 'Audio only · ~4.6 MB', sc.options[0].label);
  check('soundcloud: Opus playlists and the plain mp3 are not the pick', !sc.options.some((o) => /opus|mp3/.test(o.id)));
  const mp3Hls = V.buildVideoSiteInfo({ title: 'x', formats: [{ format_id: 'm', url: 'https://s.test/m.m3u8', ext: 'mp3', vcodec: 'none', acodec: 'mp3', abr: 128, protocol: 'm3u8_native' }] });
  check('stream rows: an MP3 playlist is not a row (only AAC is copied into an .m4a)', mp3Hls.options.length === 0, mp3Hls.options.map((o) => o.id));
  check('soundcloud: no sound tiers or tracks (the stream path takes the one rendition)', sc.audioOptions.length === 0 && sc.audioTracks.length === 0);
  const scNoRate = V.buildVideoSiteInfo({ title: 'x', formats: [{ format_id: 'a', url: 'https://s.test/a.m3u8', ext: 'm4a', vcodec: 'none', acodec: 'mp4a.40.2', protocol: 'm3u8_native' }] });
  check('stream with no bitrate or length: the size stays unknown', scNoRate.options[0].estBytes === null && scNoRate.options[0].label === 'Audio only · —', scNoRate.options[0].label);
  // A locked playlist, a picture-only playlist and a DASH read with no manifest address are never offered.
  const unusable = V.buildVideoSiteInfo({
    title: 'x',
    formats: [
      { format_id: 'drm', url: 'https://s.test/d.m3u8', ext: 'm4a', vcodec: 'none', acodec: 'mp4a.40.2', abr: 96, protocol: 'm3u8_native', has_drm: true },
      { format_id: 'vo', url: 'https://s.test/v.m3u8', ext: 'mp4', vcodec: 'avc1.4D401F', acodec: 'none', height: 720, tbr: 1500, protocol: 'm3u8_native' },
      { format_id: 'dash', url: 'https://s.test/frag/', ext: 'm4a', vcodec: 'none', acodec: 'mp4a.40.2', abr: 96, protocol: 'http_dash_segments' },
    ],
  });
  check('stream rows: locked, picture-only and manifest-less formats give no row', unusable.options.length === 0, unusable.options.map((o) => o.id));
  const dash = V.buildVideoSiteInfo({
    title: 'x', duration: 100,
    formats: [{ format_id: 'dash', url: 'https://s.test/frag/', manifest_url: 'https://s.test/m.mpd', ext: 'm4a', vcodec: 'none', acodec: 'mp4a.40.2', abr: 128, protocol: 'http_dash_segments' }],
  });
  check('dash: the row points at the manifest, not the fragment base', dash.options[0].stream === 'dash' && dash.options[0].video.url === 'https://s.test/m.mpd', dash.options[0]);
  // A site with muxed HLS only (some Twitch videos): one row per height, tallest first, plus its audio-only playlist.
  const hlsOnly = V.buildVideoSiteInfo({
    title: 'vod', duration: 600,
    formats: [
      { format_id: 'audio_only', url: 'https://s.test/a.m3u8', ext: 'mp4', vcodec: 'none', acodec: 'mp4a.40.2', tbr: 160, protocol: 'm3u8_native' },
      { format_id: '480p', url: 'https://s.test/480.m3u8', ext: 'mp4', vcodec: 'avc1.4D401F', acodec: 'mp4a.40.2', height: 480, width: 852, tbr: 1000, protocol: 'm3u8_native' },
      { format_id: '720p', url: 'https://s.test/720.m3u8', ext: 'mp4', vcodec: 'avc1.4D401F', acodec: 'mp4a.40.2', height: 720, width: 1280, tbr: 2500, protocol: 'm3u8_native' },
    ],
  });
  check('hls only: pictures tallest first, then Audio only, all playlists', hlsOnly.options.map((o) => `${o.height}:${o.id}:${o.stream}`).join() === '720:720p:hls,480:480p:hls,null:audio-audio_only:hls', hlsOnly.options.map((o) => o.id));
  check('hls only: the size is the bitrate times the length, an estimate', hlsOnly.options[0].estBytes === 187_500_000 && hlsOnly.options[0].label === '720p · ~179 MB', hlsOnly.options[0].label);
  // A plain file for a kind always wins: this list has a plain m4a and a plain mp4 next to playlists.
  const mixed = V.buildVideoSiteInfo({
    title: 'mixed', duration: 100,
    formats: [
      { format_id: 'hls-a', url: 'https://s.test/a.m3u8', ext: 'm4a', vcodec: 'none', acodec: 'mp4a.40.2', abr: 256, tbr: 256, protocol: 'm3u8_native' },
      { format_id: 'a', url: 'https://s.test/a.m4a', ext: 'm4a', vcodec: 'none', acodec: 'mp4a.40.2', abr: 128, tbr: 128, filesize: 1_600_000, protocol: 'https' },
      { format_id: 'hls-720', url: 'https://s.test/720.m3u8', ext: 'mp4', vcodec: 'avc1.4D401F', acodec: 'mp4a.40.2', height: 720, tbr: 3000, protocol: 'm3u8_native' },
      { format_id: 'p360', url: 'https://s.test/360.mp4', ext: 'mp4', vcodec: 'avc1.4D401E', acodec: 'mp4a.40.2', height: 360, tbr: 500, filesize: 6_000_000, protocol: 'https' },
    ],
  });
  check('mixed: plain files win for both kinds and no playlist is listed', mixed.options.map((o) => o.id).join() === 'p360,audio-a' && mixed.options.every((o) => !o.stream), mixed.options.map((o) => o.id));
  check('plain-only reads (YouTube, X) have no playlist rows', [yt, x].every((i) => i.options.every((o) => !o.stream)));
  // A plain picture with sound can give Audio only by extraction, so a playlist sound is not added next to it.
  const plainPicture = V.buildVideoSiteInfo({
    title: 'half', duration: 100,
    formats: [
      { format_id: 'p360', url: 'https://s.test/360.mp4', ext: 'mp4', vcodec: 'avc1.4D401E', acodec: 'mp4a.40.2', height: 360, tbr: 500, filesize: 6_000_000, protocol: 'https' },
      { format_id: 'hls-a', url: 'https://s.test/a.m3u8', ext: 'm4a', vcodec: 'none', acodec: 'mp4a.40.2', abr: 128, protocol: 'm3u8_native' },
    ],
  });
  check('plain picture: Audio only stays the plain extraction, not a playlist', plainPicture.options.map((o) => `${o.id}:${o.stream ?? 'file'}`).join() === 'p360:file,audio-extract-p360:file', plainPicture.options.map((o) => o.id));

  // ---- The stream start path: which variant of a probe a row takes
  const S = await import('../utils/videoSiteStream.ts');
  const master = {
    kind: 'hls', title: null, durationSec: 100, audioTracks: [{ id: 'a0', lang: 'en', name: null, bandwidth: null }],
    variants: [
      { id: 'v1', height: 1080, width: 1920, bandwidth: 3000000, codecs: 'avc1.640028,mp4a.40.2', estBytes: null, audio: 'separate' },
      { id: 'v2', height: 720, width: 1280, bandwidth: 1500000, codecs: 'avc1.64001f,mp4a.40.2', estBytes: null, audio: 'muxed' },
      { id: 'v3', height: null, width: null, bandwidth: 128000, codecs: 'mp4a.40.2', estBytes: null, audio: 'muxed' },
    ],
  };
  check('stream start: 720p takes the 720p variant', S.chooseStreamSelection(master, { height: 720, audioOnly: false }).variantId === 'v2');
  check('stream start: the tallest at or below the height; when all are taller, the shortest', S.chooseStreamSelection(master, { height: 1440, audioOnly: false }).variantId === 'v1' && S.chooseStreamSelection(master, { height: 480, audioOnly: false }).variantId === 'v2');
  check('stream start: Audio only takes the variant with no picture', S.chooseStreamSelection(master, { height: null, audioOnly: true }).variantId === 'v3');
  check('stream start: a separate sound takes the first track', S.chooseStreamSelection(master, { height: 1080, audioOnly: false }).audioId === 'a0');
  const media = { kind: 'hls', title: null, durationSec: 100, audioTracks: [], variants: [{ id: 'v0', height: null, width: null, bandwidth: 0, codecs: null, estBytes: null, audio: 'muxed' }] };
  check('stream start: a media playlist has the one variant, for a picture or for sound', S.chooseStreamSelection(media, { height: null, audioOnly: true }).variantId === 'v0' && S.chooseStreamSelection(media, { height: 720, audioOnly: false }).variantId === 'v0');
  const calls = [];
  const deps = {
    probeStream: async (u, o) => { calls.push(['probe', u, o.headers]); return { ok: true, ...media }; },
    startDownload: async (u, o) => { calls.push(['add', u, o.stream, o.name, o]); return { ok: true, id: 'd1' }; },
  };
  const started = await S.startVideoSiteStream(deps, sc.options[0], { name: 'Flickermood.m4a', pageUrl: 'https://soundcloud.com/forss/flickermood' });
  check('stream start: reads the playlist, then adds with the stream selection and the row\'s headers', started.ok && calls[0][0] === 'probe' && calls[1][2].variantId === 'v0' && calls[1][2].kind === 'hls' && calls[1][1] === sc.options[0].video.url, calls);
  check('stream start: Audio only asks the engine to take the sound out, so the file is an .m4a', calls[1][4].extractAudio === true);
  const mp3Start = await S.startVideoSiteStream(deps, sc.options[0], { name: 'Flickermood.mp3', audioFormat: 'mp3', mp3Bitrate: 0, audioTitle: 'Flickermood' });
  check('stream start: the MP3 choice goes along with the stream and the sound request', mp3Start.ok && calls[3][4].audioFormat === 'mp3' && calls[3][4].extractAudio === true && calls[3][4].stream.kind === 'hls' && calls[3][3] === 'Flickermood.mp3', calls[3]);
  const picRow = V.buildVideoSiteInfo({ title: 'x', duration: 60, formats: [{ format_id: 'h', url: 'https://s.test/h.m3u8', ext: 'mp4', vcodec: 'avc1.4D401F', acodec: 'mp4a.40.2', height: 720, tbr: 1500, protocol: 'm3u8_native' }] }).options.find((o) => !o.audioOnly);
  await S.startVideoSiteStream(deps, picRow, { name: 'x.mp4' });
  check('stream start: a picture row sends no extractAudio', calls[calls.length - 1][4].extractAudio === undefined, calls[calls.length - 1]);
  const refused = await S.startVideoSiteStream({ ...deps, probeStream: async () => ({ ok: false, code: 'STREAM_PROTECTED', message: 'locked' }) }, sc.options[0], {});
  check('stream start: a playlist the engine refuses comes back as its own error, with nothing added', refused.ok === false && refused.code === 'STREAM_PROTECTED');

  // ---- Wiring: every add path sends a playlist row to the stream path
  const addScreen = read('app/add-download.tsx');
  const optsScreen = read('app/download-options.tsx');
  check('screens: both start a playlist row through startVideoSiteStream', addScreen.includes('startVideoSiteStream(') && optsScreen.includes('startVideoSiteStream('));
  check('screens: a playlist row has the same M4A/MP3 choice as a file row, and its MP3 options reach the stream start', !/asMp3 = [^;]*picked\.stream/.test(optsScreen) && !optsScreen.includes('streamRow') && /startVideoSiteStream\([^)]*withMp3/.test(optsScreen));
  check('kotlin: a sound row from a playlist asks the engine to extract the audio', read(`${'modules/maglev-engine/android/src/main/java/com/maglev/engine/'}videosites/VideoStreams.kt`).includes('"extractAudio" to true'));
  check('screens: stream-only reads on an unlisted page keep their own message instead of ending as a page link', /PAGE_READ_KEEPS[^;]*SITE_STREAM_ONLY/.test(addScreen));
  const ktDir = 'modules/maglev-engine/android/src/main/java/com/maglev/engine/';
  check('kotlin: the background job and the playlist queue add a playlist row through VideoStreams', read(`${ktDir}videosites/VideoJobs.kt`).includes('VideoStreams.add(') && read(`${ktDir}videosites/PlaylistQueue.kt`).includes('VideoStreams.add('));
  check('kotlin: the trimmed read keeps manifest_url for DASH', read(`${ktDir}videosites/VideoSites.kt`).includes('"manifest_url"'));
  // ---- Edge cases (1.4) ----
  const queueSrc = read(`${ktDir}videosites/PlaylistQueue.kt`);
  const jobsSrc = read(`${ktDir}videosites/VideoJobs.kt`);
  const copySrc = read('constants/copy.ts');
  const chooseSrc = read('app/choose-videos.tsx');
  check('queue: one add takes at most 500 videos, in Kotlin and on the Choose videos screen, and the screen says so', queueSrc.includes('MAX_ENTRIES = 500') && queueSrc.includes('.take(MAX_ENTRIES)') && copySrc.includes('addLimit: 500') && chooseSrc.includes('.slice(0, C.addLimit)') && chooseSrc.includes('C.capNote('));
  check('queue: the runner looks again after it lets go, so a queue saved as it left is not left waiting', /drained = loop\(c\)/.test(queueSrc) && /if \(drained && nextRunning\(c\) != null\) kick\(c\)/.test(queueSrc) && /return true/.test(queueSrc));
  check('job: the runner looks again after it lets go, so a Try again as it left is not left waiting', /if \(clean && .*in BUSY.*kick\(c, id\)/.test(jobsSrc));
  check('queue: every result after a Stop is written only while the queue runs (Stop wins over a read that finishes late)', /private fun update\([\s\S]*?\): Boolean = synchronized\(VideoWork\.lock\) \{[^}]*optString\("state"\) !in states\) return false/s.test(queueSrc) && /val RUNNING = setOf\("running"\)/.test(queueSrc) && /private fun commit\([\s\S]*?synchronized\(VideoWork\.lock\) \{[\s\S]*?optString\("state"\) != "running"\) return@synchronized null/.test(queueSrc) && /private fun claim\([\s\S]*?optString\("state"\) != "running"\) return false/.test(queueSrc));
  const mp3Src = read(`${ktDir}storage/Mp3Route.kt`);
  check('mp3: the final name is claimed with an exclusive create just before the rename, so another file is never overwritten', mp3Src.includes('output.createNewFile()') && mp3Src.indexOf('output.createNewFile()') < mp3Src.indexOf('tmp.renameTo(output)'));
  const storeSrc = read(`${ktDir}videosites/signin/SignInStore.kt`);
  check('cookies import: both files are staged whole, then moved, and a half pair is settled on the next read', storeSrc.includes('private fun settleImport') && storeSrc.includes('ENC + STAGED') && storeSrc.includes('INFO + STAGED') && /fun readFileCookies[\s\S]*?settleImport\(c\)/.test(storeSrc) && !/writeAtomic\(encFile\(c\), packed\)/.test(storeSrc));
  const viewSrc = read(`${ktDir}browser/MaglevBrowserView.kt`);
  check('private browsing: a profile whose setProfile threw is handed back by name, so it is deleted', viewSrc.includes('PrivateProfiles.viewClosed(name)') && viewSrc.includes('PrivateProfiles.viewClosed(kept)') && !/PrivateProfiles\.viewClosed\(\)/.test(viewSrc));
  const engineSrc = read(`${ktDir}EngineHost.kt`);
  check('leftover temp files: Kotlin sweeps its own day-old .tmp files at start, and Rust does the same in its session folder', engineSrc.includes('SignInStore.sweepTmp(c)') && engineSrc.includes('VideoWork.sweepTmp(c)') && read(`${ktDir}util/StaleTmp.kt`).includes('DAY_MS') && readRustModule('native/maglev-core/src/engine.rs').includes('sweep_stale_tmp(&session_dir'));
  const refreshSrc = read('components/transfers/useVideoSiteRefresh.ts');
  check('refresh: a playlist row refreshes a stream download with the new playlist, never a file one', refreshSrc.includes('!optionMatchesDownloadKind(d, option)') && /if \(option\.stream\) \{[^}]*offer\(refreshDownloadUrl, d\.id, option\.video\.url/.test(refreshSrc));
  const SC = V.buildVideoSiteInfo(fixture('soundcloud'));
  check('refresh: a stream-only audio download picks the Audio only playlist row again, whether saved as m4a or mp3', R.pickSameOption(SC, 'Song.m4a')?.stream !== undefined && R.pickSameOption(SC, 'Song.mp3')?.id === R.pickSameOption(SC, 'Song.m4a')?.id);

  check('kotlin: a subtitle language is a plain code before it reaches a file name, and a queue gives every entry its own id', read(`${ktDir}videosites/VideoSites.kt`).includes('SUBTITLE_LANG.matches(lang)') && read(`${ktDir}videosites/VideoSites.kt`).includes('SUBTITLE_LANG.matches(l)') && read(`${ktDir}videosites/PlaylistQueue.kt`).includes('usedIds.add(eid)'));
  check('kotlin: work ids from the bridge never reach a path unless they are ours', read(`${ktDir}videosites/VideoWork.kt`).includes('safeId(id)'));
  check('kotlin: a Quick card that closed while its add ran does not queue more work on its stopped worker', /out\.duplicate -> \{[\s\S]*?if \(isDestroyed\) return[\s\S]*?worker\.execute/.test(read(`${ktDir}share/QuickShareActivity.kt`)));
  check('rust: the downloads list is saved one writer at a time through a temp file of its own', readRustModule('native/maglev-core/src/http_dl/driver.rs').includes('SAVE_LOCK.lock()') && read('native/maglev-core/src/meta.rs').includes('COUNTER.fetch_add'));

  // ---- the queue screen's Try again keeps the picks, the quality and the account choice
  const PL = await import('../utils/videoPlaylist.ts');
  const stopped = { state: 'done', listStoppedBy: 'SIGN_IN_MISSING', stoppedWhy: 'account', entries: [{ id: 'a', result: 'failed', code: 'SIGN_IN_MISSING' }, ...[2, 3, 4].map((n) => ({ id: `e${n}`, result: 'listStopped' })), { id: 'ok', result: 'added' }] };
  check('queue retry: a list that stopped itself retries its stopped entries too, not only the failed one', PL.retryableEntries(stopped.entries).length === 4);
  check('queue retry: Try these with my account shows for a list stopped for a missing account, not for another stop', PL.canTryWithAccount(stopped) && !PL.canTryWithAccount({ ...stopped, stoppedWhy: 'other' }) && !PL.canTryWithAccount({ ...stopped, state: 'running' }));
  // Own names: the edge-case block above already holds the Kotlin queue and the whole screen.
  const chooseScreen = read('app/choose-videos.tsx');
  const queueView = chooseScreen.slice(chooseScreen.indexOf('function QueueView'));
  check('queue retry: the plain retry starts with the queue\'s own quality, folder, sign-in mode and site', /quality: queue\.quality \?\?/.test(queueView) && queueView.includes('queue.folder') && queueView.includes("queue.signIn ?? 'auto'") && queueView.includes('usedSite: queue.usedSite'));
  check('queue retry: the queue screen offers Try these with my account and Stop using my account through the bridge', queueView.includes('videoQueueRetryWithAccount(id)') && queueView.includes('videoQueueStopAccount(id)') && queueView.includes('signInCopy.queueTryWithAccount') && queueView.includes('listStoppedLine(queue)'));
  check('queue retry: the queue list sends quality, signIn and folder', /"quality" to q\.optString\("quality"/.test(read(`${ktDir}videosites/PlaylistQueue.kt`)) && /"folder" to/.test(read(`${ktDir}videosites/PlaylistQueue.kt`)));
  check('queue screen: a failed read is asked again before the list is called gone', /if \(!res\.ok\) \{[\s\S]*?READ_RETRIES[\s\S]*?setTimeout/.test(queueView));
  check('launch: /choose-videos waits for the engine like the other launch targets', /ENGINE_FIRST_ROUTE = [^\n]*choose-videos/.test(read('app/_layout.tsx')));

  // ---- the sound ladder: sources, rungs, formats, what each pick saves
  {
  const AL = await import('../utils/audioLadder.ts');
  const fmtA = (id, extra) => ({ format_id: id, url: `https://a.test/${id}`, vcodec: 'none', protocol: 'https', ...extra });
  const srcOf = (formats, duration = 100) => V.buildVideoSiteInfo({ title: 'T', id: 'x', duration, extractor_key: 'Youtube', uploader: 'Chan', formats }).audioSources;
  const ids = (list) => list.map((x) => x.id).join();
  const accepted = srcOf([
    fmtA('o', { ext: 'webm', acodec: 'opus', abr: 160 }), fmtA('a', { ext: 'm4a', acodec: 'mp4a.40.2', abr: 128 }), fmtA('m', { ext: 'mp3', acodec: 'mp3', abr: 192 }),
    fmtA('f', { ext: 'flac', acodec: 'flac', abr: 900 }), fmtA('w', { ext: 'wav', acodec: 'pcm_s16le' }),
    fmtA('v', { ext: 'webm', acodec: 'vorbis', abr: 100 }), fmtA('e', { ext: 'mp4', acodec: 'ec-3', abr: 100 }), fmtA('d-drc', { ext: 'webm', acodec: 'opus', abr: 90 }),
    fmtA('l', { ext: 'm4a', acodec: 'mp4a.40.2', abr: 90, has_drm: true }), fmtA('u', { ext: 'ogg', acodec: 'ac-3', abr: 90 }),
  ]);
  check('sources: opus, aac, mp3, flac and wav are accepted; vorbis, ec-3, -drc, DRM and unknown codecs are not', accepted.map((x) => x.codec).sort().join() === 'aac,flac,mp3,opus,wav' && !accepted.some((x) => /^(v|e|l|u|d-drc)$/.test(x.id)), accepted.map((x) => x.id));
  const oSrc = accepted.find((x) => x.id === 'o');
  check('sources: kbps rounds abr, the extension stays the file\'s own, a size is estimated from the bitrate and the length', oSrc.kbps === 160 && oSrc.ext === 'webm' && oSrc.estBytes === 2000000 && oSrc.sizeExact === false, oSrc);
  check('sources: a stated size is exact', srcOf([fmtA('o', { ext: 'webm', acodec: 'opus', abr: 160, filesize: 123 })])[0].sizeExact === true);

  const SRC = (id, codec, kbps, extra) => ({ id, codec, kbps, ext: codec === 'opus' ? 'webm' : codec === 'aac' ? 'm4a' : codec, estBytes: kbps ? kbps * 1000 : null, sizeExact: false, part: { url: `https://a.test/${id}`, headers: {}, size: null }, ...extra });
  const one = AL.audioLadder([SRC('o', 'opus', 128), SRC('a', 'aac', 128)], 'original');
  check('ladder: Opus 128 and AAC 128 are one rung, Opus first', one.length === 1 && one[0].sources.map((x) => x.id).join() === 'o,a' && !one[0].best && !one[0].smallest, one);
  const yt4 = AL.audioLadder([SRC('o160', 'opus', 160), SRC('a128', 'aac', 128), SRC('o70', 'opus', 70), SRC('o50', 'opus', 50)], 'original');
  check('ladder: 160, 128, 70, 50 are four rungs, Best on top and Smallest at the bottom', yt4.map((r) => r.kbps).join() === '160,128,70,50' && yt4[0].best && !yt4[0].smallest && yt4[3].smallest && !yt4[1].best && !yt4[1].smallest);
  check('ladder: a rung joins a file within 10% (or 8 kbps)', AL.audioLadder([SRC('a', 'aac', 130), SRC('b', 'aac', 120)], 'm4a').length === 1 && AL.audioLadder([SRC('a', 'aac', 130), SRC('b', 'aac', 100)], 'm4a').length === 2);
  check('ladder: the format cuts the sources (opus keeps Opus, m4a keeps AAC, mp3 keeps all)', AL.audioLadder([SRC('o', 'opus', 128), SRC('a', 'aac', 64)], 'opus').length === 1 && AL.audioLadder([SRC('o', 'opus', 128), SRC('a', 'aac', 64)], 'm4a')[0].sources[0].id === 'a' && AL.audioLadder([SRC('o', 'opus', 128), SRC('a', 'aac', 64)], 'mp3').length === 2);
  const withLossless = AL.audioLadder([SRC('f', 'flac', 900), SRC('a', 'aac', 128), SRC('o', 'opus', 64)], 'original');
  check('ladder: lossless is one rung on top', withLossless[0].lossless && withLossless[0].kbps === 900 && withLossless.length === 3 && withLossless[0].best && withLossless[2].smallest);
  check('ladder: no bitrate shares one rung at the end', (() => { const l = AL.audioLadder([SRC('a', 'aac', 128), SRC('b', 'aac', null), SRC('c', 'opus', null)], 'original'); return l.length === 2 && l[1].kbps === null && l[1].sources.length === 2; })());
  check('ladder: a playlist ranks after a plain file in a rung', AL.audioLadder([SRC('s', 'aac', 128, { stream: 'hls' }), SRC('p', 'aac', 128)], 'm4a')[0].sources[0].id === 'p');
  check('ladder: no sources, no rungs', AL.audioLadder([], 'original').length === 0 && AL.pickRung([], 'best') === null);
  check('pickRung: Best, Smallest and caps', AL.pickRung(yt4, 'best').kbps === 160 && AL.pickRung(yt4, 'smallest').kbps === 50 && AL.pickRung(yt4, '160').kbps === 160 && AL.pickRung(yt4, '128').kbps === 128 && AL.pickRung(yt4, '96').kbps === 70 && AL.pickRung(yt4, '64').kbps === 50);
  check('pickRung: a cap under every rung takes the last one; a cap never takes lossless', AL.pickRung(yt4, '64').kbps === 50 && AL.pickRung(AL.audioLadder([SRC('f', 'flac', 900), SRC('a', 'aac', 128)], 'original'), '160').kbps === 128 && AL.pickRung(AL.audioLadder([SRC('a', 'aac', 300)], 'm4a'), '64').kbps === 300);

  check('formatsOffered: nothing with no sources; Best quality, Original and MP3 always, Opus and M4A when the codec is there', AL.formatsOffered([]).length === 0 && AL.formatsOffered([SRC('o', 'opus', 1)]).join() === 'best,original,opus,mp3' && AL.formatsOffered([SRC('a', 'aac', 1)]).join() === 'best,original,m4a,mp3' && AL.formatsOffered([SRC('o', 'opus', 1), SRC('a', 'aac', 1)]).join() === 'best,original,opus,m4a,mp3');
  check('effectiveFormat: Opus falls to M4A, else Original; M4A falls to MP3; no sources keeps M4A (or MP3)', AL.effectiveFormat('opus', [SRC('a', 'aac', 1)]) === 'm4a' && AL.effectiveFormat('opus', [SRC('m', 'mp3', 1)]) === 'original' && AL.effectiveFormat('m4a', [SRC('o', 'opus', 1)]) === 'mp3' && AL.effectiveFormat('opus', [SRC('o', 'opus', 1)]) === 'opus' && AL.effectiveFormat('opus', []) === 'm4a' && AL.effectiveFormat('mp3', []) === 'mp3' && AL.effectiveFormat('original', []) === 'm4a');
  check('fallbackNote: names the pair, nothing when the setting is used', AL.fallbackNote('opus', 'm4a') === 'No Opus sound here, so M4A is picked.' && AL.fallbackNote('opus', 'original') === 'No Opus sound here, so Original is picked.' && AL.fallbackNote('m4a', 'mp3') === 'No M4A sound here, so MP3 is picked.' && AL.fallbackNote('opus', 'opus') === null && AL.fallbackNote('mp3', 'mp3') === null);

  const o160 = SRC('o', 'opus', 160);
  const a128 = SRC('a', 'aac', 128);
  const sv = (src, f, m = 'variable') => JSON.stringify(AL.audioSaveOf(src, f, m));
  check('audioSaveOf: Original keeps the file\'s extension, a playlist becomes an extract', AL.audioSaveOf(o160, 'original', 'variable').ext === 'webm' && !AL.audioSaveOf(o160, 'original', 'variable').audioFormat && AL.audioSaveOf(SRC('s', 'aac', 128, { stream: 'hls' }), 'original', 'variable').extractAudio === true && AL.audioSaveOf(SRC('s', 'aac', 128, { stream: 'hls' }), 'original', 'variable').ext === 'm4a');
  check('audioSaveOf: M4A is a plain download that gets its tags, or an extract for a playlist', sv(a128, 'm4a') === '{"ext":"m4a","extractAudio":false,"audioFormat":"m4a","mp3Bitrate":null}' && AL.audioSaveOf(SRC('s', 'aac', 128, { stream: 'dash' }), 'm4a', 'variable').extractAudio === true && AL.audioSaveOf(SRC('s', 'aac', 128, { stream: 'dash' }), 'm4a', 'variable').audioFormat === 'm4a');
  check('audioSaveOf: Opus asks for the Opus rewrap, MP3 for the conversion with its bitrate (0 is variable)', sv(o160, 'opus') === '{"ext":"opus","extractAudio":false,"audioFormat":"opus","mp3Bitrate":null}' && AL.audioSaveOf(o160, 'mp3', 'variable').mp3Bitrate === 0 && AL.audioSaveOf(a128, 'mp3', '320').mp3Bitrate === 320 && AL.audioSaveOf(a128, 'mp3', '96').audioFormat === 'mp3' && AL.mp3Kbps('variable') === 0 && AL.mp3Kbps('192') === 192);

  const withSize = (src, bytes, exact) => ({ ...src, estBytes: bytes, sizeExact: exact });
  const r1 = (src) => AL.audioLadder([src], 'original')[0];
  check('rungLabel: kbps, size (exact plain, estimate "~")', AL.rungLabel(r1(withSize(o160, 4300000, true)), 'original', 'variable', 100) === '160 kbps · 4.1 MB' && AL.rungLabel(r1(withSize(o160, 4300000, false)), 'original', 'variable', 100) === '160 kbps · ~4.1 MB');
  check('rungLabel: Best and Smallest only on two or more rungs', AL.rungLabel(yt4[0], 'original', 'variable', 100).includes('160 kbps · Best · ') && AL.rungLabel(yt4[3], 'original', 'variable', 100).includes('50 kbps · Smallest · ') && !/Best|Smallest/.test(AL.rungLabel(yt4[1], 'original', 'variable', 100)) && !/Best|Smallest/.test(AL.rungLabel(one[0], 'original', 'variable', 100)));
  check('rungLabel: lossless, no bitrate and an unknown size', AL.rungLabel(AL.audioLadder([withSize(SRC('f', 'flac', null), 32505856, true)], 'original')[0], 'original', 'variable', 100) === 'Lossless (FLAC) · 31.0 MB' && AL.rungLabel(AL.audioLadder([withSize(SRC('w', 'wav', null), 1, true)], 'original')[0], 'original', 'variable', 100).startsWith('Lossless (WAV)') && AL.rungLabel(r1(withSize(SRC('a', 'aac', null), 3145728, true)), 'original', 'variable', null) === 'Audio · 3.0 MB' && AL.rungLabel(r1(withSize(o160, null, false)), 'original', 'variable', null) === '160 kbps · —');
  check('rungEstimate: an MP3 is always an estimate: constant bitrate times length, variable at most 190 or the source', JSON.stringify(AL.rungEstimate(r1(o160), 'mp3', '192', 100)) === '{"bytes":2400000,"exact":false}' && AL.rungEstimate(r1(o160), 'mp3', 'variable', 100).bytes === 2000000 && AL.rungEstimate(r1(SRC('h', 'aac', 320)), 'mp3', 'variable', 100).bytes === 2375000 && AL.rungEstimate(r1(o160), 'mp3', '192', null).bytes === null);
  // A rung with no source (the sound taken out of a combined video has no ladder) must size an MP3, never throw.
  const bare = (kbps = null) => ({ kbps, lossless: false, sources: [], best: true, smallest: true });
  let bareOk = true;
  try {
    bareOk = AL.rungEstimate(bare(), 'mp3', 'variable', 100).bytes === 2375000 && AL.rungEstimate(bare(96), 'mp3', 'variable', 100).bytes === 1200000 && AL.rungEstimate(bare(), 'mp3', '192', 100).bytes === 2400000 && AL.rungEstimate(bare(), 'mp3', 'variable', null).bytes === null && AL.rungEstimate(bare(), 'm4a', 'variable', 100).bytes === null && AL.rungEstimate(bare(), 'm4a', 'variable', 100).exact === false && AL.sourceFor(bare()) === undefined && AL.rungLabel(bare(), 'mp3', 'variable', 100).includes('Audio');
  } catch (e) { bareOk = false; }
  check('rungEstimate: a rung with no source sizes an MP3 (variable at most 190 or its own kbps, fixed as chosen) and gives no size for other formats', bareOk);
  let xOk = false;
  try {
    // The Download options path for X: no sound-only sources, so the MP3 is sized from a rung built without any.
    const xi = V.buildVideoSiteInfo(fixture('x'));
    const dur = xi.durationSec ?? 100;
    xOk = xi.audioSources.length === 0 && ['variable', '128', '320'].every((m) => { const b = AL.rungEstimate(bare(), 'mp3', m, dur).bytes; return b === null || Number.isFinite(b); });
  } catch (e) { xOk = false; }
  check('the X fixture with MP3 Variable gives a number or null without throwing', xOk);
  check('mp3AboveSource: the source kbps when a fixed bitrate is higher, else null', AL.mp3AboveSource(r1(o160), '320') === 160 && AL.mp3AboveSource(r1(o160), '128') === null && AL.mp3AboveSource(r1(o160), 'variable') === null && AL.mp3AboveSource(AL.audioLadder([SRC('f', 'flac', 900)], 'original')[0], '320') === null && AL.mp3AboveSource(r1(SRC('n', 'aac', null)), '320') === null);
  check('notes: the Opus note is plain English', AL.OPUS_NOTE === "Some car stereos and older players can't play Opus." && AL.mp3AboveSourceNote(160) === 'Higher than the source (160 kbps): bigger, not better');

  // A YouTube-like read: Opus and AAC at several rates, a -drc copy, surround, and two languages; nothing else changes.
  const ytLike = fixture('youtube');
  const ytSrc = yt.audioSources;
  check('youtube sources: the opus and aac files, never the -drc copies', ytSrc.map((x) => x.id).sort().join() === '139,140,249,250,251', ytSrc.map((x) => x.id));
  check('youtube sources: kbps and extension per file', ytSrc.find((x) => x.id === '251').kbps === 129 && ytSrc.find((x) => x.id === '251').ext === 'webm' && ytSrc.find((x) => x.id === '251').sizeExact === true && ytSrc.find((x) => x.id === '140').codec === 'aac');
  const ytLadder = AL.audioLadder(ytSrc, 'original');
  check('youtube ladder: Opus 129 and AAC 129 are one row, Opus first', ytLadder[0].kbps === 129 && ytLadder[0].sources.map((x) => x.id).join() === '251,140', ytLadder.map((r) => [r.kbps, ids(r.sources)]));
  check('youtube ladder: M4A keeps only AAC, Opus only Opus', AL.audioLadder(ytSrc, 'm4a').every((r) => r.sources.every((x) => x.codec === 'aac')) && AL.audioLadder(ytSrc, 'opus').every((r) => r.sources.every((x) => x.codec === 'opus')));
  const ytPlan = AL.pickRung(AL.audioLadder(ytSrc, 'opus'), 'best');
  const ytOpt = AL.audioOptionFor(yt, AL.sourceFor(ytPlan), AL.audioSaveOf(AL.sourceFor(ytPlan), 'opus', 'variable'), 'x');
  check('youtube: the Opus pick is an Audio only row on the .webm file, saved as .opus', ytOpt.audioOnly && ytOpt.ext === 'opus' && ytOpt.estBytes === 10202210 && ytOpt.sizeExact === true && !ytOpt.stream && ytOpt.audio === null, ytOpt);
  // Best quality: the top rung of every codec, saved in its natural form.
  const bestOf = (sources, quality = 'best') => { const rung = AL.pickRung(AL.audioLadder(sources, 'best'), quality); const src = AL.sourceFor(rung); return { rung, src, save: AL.audioSaveOf(src, 'best', 'variable') }; };
  const ytBest = bestOf(ytSrc);
  check('best quality, YouTube: the top rung takes Opus 251 over the AAC at the same rate, saved as an .opus through the rewrap', ytBest.src.id === '251' && ytBest.save.ext === 'opus' && ytBest.save.audioFormat === 'opus' && ytBest.save.extractAudio === false, ytBest.save);
  check('best quality: a cap still applies (Up to 96 takes the 70 kbps Opus as .opus), and the AAC-only ladder below Opus stays AAC', bestOf(ytSrc, '96').src.codec === 'opus' && bestOf(ytSrc, '96').rung.kbps < 96 && bestOf(ytSrc.filter((x) => x.codec === 'aac')).save.ext === 'm4a');
  const aacOnly = srcOf([fmtA('a1', { ext: 'm4a', acodec: 'mp4a.40.2', abr: 128 }), fmtA('a2', { ext: 'm4a', acodec: 'mp4a.40.5', abr: 48 })]);
  const aacBest = bestOf(aacOnly);
  check('best quality, an AAC-only site: the top AAC as an .m4a, a plain download that only gets its tags', aacBest.src.id === 'a1' && aacBest.save.ext === 'm4a' && aacBest.save.audioFormat === 'm4a' && !aacBest.save.extractAudio, aacBest.save);
  check('best quality, an AAC playlist: copied out as a tagged .m4a', JSON.stringify(AL.audioSaveOf(SRC('s', 'aac', 160, { stream: 'hls' }), 'best', 'variable')) === '{"ext":"m4a","extractAudio":true,"audioFormat":"m4a","mp3Bitrate":null}');
  check('Original on an AAC file stays the site\'s file, untagged', !AL.audioSaveOf(a128, 'original', 'variable').audioFormat);
  const song = V.buildVideoSiteInfo({ title: 'Leja Re', id: 'x', extractor_key: 'JioSaavnSong', album: 'Leja Re', artists: ['Sandesh Shandilya', 'Dhvani Bhanushali', 'Sandesh Shandilya'], track_number: 3, formats: [] });
  check('song tags: the artists joined once each, the album and the track number', song.artist === 'Sandesh Shandilya, Dhvani Bhanushali' && song.album === 'Leja Re' && song.trackNumber === 3, song);
  const plainVideo = V.buildVideoSiteInfo({ title: 'T', id: 'x', extractor_key: 'Youtube', uploader: 'Chan', artist: '  ', track_number: 0, formats: [] });
  check('song tags: none on a plain video (the uploader stays the artist the app falls back to)', plainVideo.artist === null && plainVideo.album === null && plainVideo.trackNumber === null && plainVideo.uploader === 'Chan');
  const flacSite = srcOf([fmtA('f', { ext: 'flac', acodec: 'flac', abr: 900 }), fmtA('a', { ext: 'm4a', acodec: 'mp4a.40.2', abr: 128 })]);
  const flacBest = bestOf(flacSite);
  check('best quality, a FLAC site: the FLAC is kept as it is, with no conversion', flacBest.rung.lossless && flacBest.save.ext === 'flac' && !flacBest.save.audioFormat && !flacBest.save.extractAudio, flacBest.save);
  check('best quality: lossless only when the quality is Best (a cap takes the AAC), and an MP3 or WAV source is kept as it is', bestOf(flacSite, '160').src.codec === 'aac' && bestOf(flacSite, '128').save.ext === 'm4a' && AL.audioSaveOf(SRC('m', 'mp3', 192), 'best', 'variable').ext === 'mp3' && !AL.audioSaveOf(SRC('m', 'mp3', 192), 'best', 'variable').audioFormat && AL.audioSaveOf(SRC('w', 'wav', null), 'best', 'variable').ext === 'wav');
  check('best quality: always offered, and is itself with sources; with none the Audio only row is M4A', AL.effectiveFormat('best', ytSrc) === 'best' && AL.effectiveFormat('best', []) === 'm4a' && AL.formatsOffered(ytSrc)[0] === 'best' && AL.resolvedFormat(ytBest.src, 'best') === 'opus' && AL.resolvedFormat(aacBest.src, 'best') === 'm4a' && AL.resolvedFormat(flacBest.src, 'best') === 'original' && AL.resolvedFormat(ytBest.src, 'mp3') === 'mp3');
  const PB = await import('../utils/prefs/browser.ts');
  check('share setting: the card by default and for a backup without it; Download right away stays; an unknown value reads as the card',
    PB.defaultBrowserPrefs().shareAction === 'card' && PB.normalizeBrowserPrefs({}).shareAction === 'card' &&
      PB.normalizeBrowserPrefs({ shareAction: 'download' }).shareAction === 'download' && PB.normalizeBrowserPrefs({ shareAction: 'now' }).shareAction === 'card');
  {
    const ctx = read('context/SettingsContext.tsx');
    const bridge = read('modules/maglev-engine/src/MaglevNativeBridge.ts');
    const prefsKt = read('modules/maglev-engine/android/src/main/java/com/maglev/engine/share/QuickSharePrefs.kt');
    check('share setting reaches Kotlin: the push, the bridge and QuickSharePrefs (share_action, card unless download)',
      /shareAction: p\.shareAction/.test(ctx) && /shareAction: audio\.shareAction === 'download' \? 'download' : 'card'/.test(bridge) &&
        /KEY_SHARE_ACTION = "share_action"/.test(prefsKt) && /rules\["shareAction"\][\s\S]{0,80}SHARE_ACTIONS/.test(prefsKt) && /getString\(KEY_SHARE_ACTION, "card"\) == "download"/.test(prefsKt));
    const page = read('app/settings/video-sites.tsx');
    check('share setting is the first card on Video sites, and asks for notifications when Download right away is picked',
      page.indexOf('videoSitesCopy.shareAction.label') > 0 && page.indexOf('videoSitesCopy.shareAction.label') < page.indexOf('label="Save as"') && /requestNotifications\(\)/.test(page));
    {
      const VS = V;
      const C = (await import('../constants/copy.ts')).videoSitesCopy.shareAction;
      check('share caption names why the card still opens', VS.shareActionCaption('card', true, false) === C.captionCard && VS.shareActionCaption('download', false, true) === C.captionDownload &&
        VS.shareActionCaption('download', true, true) === C.captionAsk && VS.shareActionCaption('download', true, false) === C.captionNoNotifications);
    }
    {
      const jobs = read('modules/maglev-engine/android/src/main/java/com/maglev/engine/videosites/VideoJobs.kt');
      const perms = read('modules/maglev-engine/android/src/main/java/com/maglev/engine/permissions/PermissionHelper.kt');
      check('a Cancel between the saved read and its reservation stops the read: the job check and the reserve are one step under the lock',
        /synchronized\(VideoWork\.lock\) \{\s*val here = VideoWork\.load\(c, id\) != null\s*if \(here\) VideoSites\.reserve\(holder\)/.test(jobs));
      check('a failure is posted under the lock Cancel deletes under, so a cancelled job gets no alert back',
        /VideoWork\.save\(c, j\)\s*notify\(c, j, code, extra\)/.test(jobs) && /VideoWork\.save\(c, fresh\)\s*\/\/[^\n]*\n\s*notify\(c, fresh, ended, null\)/.test(jobs));
      check('the duplicate check tells sound from video by the saved kind, not the extension (an original .webm sound is not a video)',
        /download\["sound"\] as\? Boolean \?: \(ext in AUDIO_EXTS\)/.test(jobs) && /if \(o\.audioOnly \|\| o\.extractAudio\) opts\["sound"\] = true/.test(read('modules/maglev-engine/android/src/main/java/com/maglev/engine/videosites/VideoSiteInfo.kt')));
      const mod = read('modules/maglev-engine/android/src/main/java/com/maglev/engine/MaglevEngineModule.kt');
      const gate = read('modules/maglev-engine/android/src/main/java/com/maglev/engine/service/NoticeGate.kt');
      check('Video sites settings counts a blocked Needs you channel as notifications off and opens that channel (or the app page while all are off)',
        /"videoAlerts" to/.test(perms) && /videoAlerts === 'denied'/.test(page) && /openNotificationSettings\('problems'\)/.test(page) &&
          /areNotificationsEnabled\(\)\) Notifications\.openAppSettings\(c\)\s*else Notifications\.openChannelSettings\(c, Notifications\.CH_NEEDS_YOU\)/.test(mod));
      check('a block on the old Problems channel is not kept as a switch nobody can reach: it only queues the one-time note',
        !/problemsMuted|problems_muted/.test(gate) && /KEY_MOVED_NOTE, true/.test(gate));
    }
    check('settings search finds the share setting', /"video-sites-share-action",\s*"When you share a link"/.test(read('utils/settingsIndex.ts')));
  }
  check('audio format setting: the default is Best quality; a saved M4A, Opus, Original or MP3 stays; an unknown value reads as Best quality', PB.defaultBrowserPrefs().audioFormat === 'best' && PB.normalizeBrowserPrefs({}).audioFormat === 'best' && ['m4a', 'opus', 'original', 'mp3', 'best'].every((f) => PB.normalizeBrowserPrefs({ audioFormat: f }).audioFormat === f) && PB.normalizeBrowserPrefs({ audioFormat: 'wma' }).audioFormat === 'best');
  const qsp = read('modules/maglev-engine/android/src/main/java/com/maglev/engine/share/QuickSharePrefs.kt');
  const alk = read('modules/maglev-engine/android/src/main/java/com/maglev/engine/videosites/AudioLadder.kt');
  check('kotlin: Best quality is the default and a saved m4a still reads, and it resolves like the screen (Opus to opus, AAC to m4a, the rest original)', /DEFAULT_AUDIO_FORMAT = "best"/.test(qsp) && /AUDIO_FORMATS = setOf\("best", "original", "opus", "m4a", "mp3"\)/.test(qsp) && /fun resolvedFormat/.test(alk) && /"opus" -> "opus"\s+"aac" -> "m4a"\s+else -> "original"/.test(alk) && /add\("best"\)/.test(alk) && /audioFormat\?: 'best' \| 'original' \| 'opus' \| 'm4a' \| 'mp3'/.test(read('modules/maglev-engine/src/MaglevEngine.types.ts')));
  check('video rows and tiers are unchanged by the sources', yt.options.length === 9 && aud.id === 'audio-140' && aud.ext === 'm4a' && yt.audioOptions.map((t) => t.tier).join() === 'small,normal');

  // A track that only exists as Opus still has sources; dubs choose by the same track rules as the video rows.
  const dub = (id, lang, rank, codec, abr, ext = codec === 'opus' ? 'webm' : 'm4a') => fmtA(id, { ext, acodec: codec === 'opus' ? 'opus' : 'mp4a.40.2', abr, language: lang, language_preference: rank });
  const dubbed = V.buildVideoSiteInfo({ title: 'T', id: 'x', duration: 100, extractor_key: 'Youtube', formats: [
    dub('en-a', 'en', 10, 'aac', 128), dub('en-o', 'en', 10, 'opus', 130), dub('de-a', 'de', -1, 'aac', 128), dub('de-o', 'de', -1, 'opus', 130),
  ] });
  check('dubbed: sources are the original language\'s files, in both codecs', ids(dubbed.audioSources.slice().sort((a, b) => a.id.localeCompare(b.id))) === 'en-a,en-o' && dubbed.trackKey === 'en');
  const picked = V.buildVideoSiteInfo({ title: 'T', id: 'x', duration: 100, extractor_key: 'Youtube', formats: [
    dub('en-a', 'en', 10, 'aac', 128), dub('en-o', 'en', 10, 'opus', 130), dub('de-a', 'de', -1, 'aac', 128), dub('de-o', 'de', -1, 'opus', 130),
  ] }, { track: 'de' });
  check('dubbed: a language picked by hand gives that language\'s files', ids(picked.audioSources.slice().sort((a, b) => a.id.localeCompare(b.id))) === 'de-a,de-o');
  const opusOnly = V.buildVideoSiteInfo({ title: 'T', id: 'x', duration: 100, extractor_key: 'Youtube', formats: [
    dub('en-o', 'en', 10, 'opus', 130), dub('de-o', 'de', -1, 'opus', 128), dub('de-a', 'de', -1, 'aac', 128),
  ] });
  check('when the original is only Opus the sources follow the video rows\' track (the AAC one), not a track the rows can\'t use', ids(opusOnly.audioSources.slice().sort((a, b) => a.id.localeCompare(b.id))) === 'de-a,de-o' && opusOnly.trackKey === 'de');
  const opusOriginal = V.buildVideoSiteInfo({ title: 'T', id: 'x', duration: 100, extractor_key: 'Youtube', formats: [dub('en-o', 'en', 10, 'opus', 130), dub('de-o', 'de', -1, 'opus', 128)] });
  check('a ranked read with no AAC at all: the original track\'s Opus is found', ids(opusOriginal.audioSources) === 'en-o' && opusOriginal.trackKey === null);
  const noAac = V.buildVideoSiteInfo({ title: 'T', id: 'x', duration: 100, extractor_key: 'Youtube', formats: [fmtA('o', { ext: 'webm', acodec: 'opus', abr: 130 }), fmtA('o2', { ext: 'webm', acodec: 'opus', abr: 60 })] });
  check('opus only, no AAC at all: sources exist, trackKey is null, no Audio only row from the old rule', noAac.audioSources.length === 2 && noAac.trackKey === null && !noAac.options.some((o) => o.audioOnly));
  const surround = V.buildVideoSiteInfo({ title: 'T', id: 'x', duration: 100, extractor_key: 'Youtube', formats: [
    fmtA('st', { ext: 'm4a', acodec: 'mp4a.40.2', abr: 128, audio_channels: 2 }), fmtA('51', { ext: 'm4a', acodec: 'mp4a.40.2', abr: 384, audio_channels: 6 }),
  ] });
  check('stereo is preferred in the sources too', ids(surround.audioSources) === 'st');

  // A site that only streams keeps its AAC playlist; plain sound files hide the playlists; an X video has none.
  const sc2 = V.buildVideoSiteInfo(fixture('soundcloud'));
  check('stream-only site: sources are the plain files when there are any (SoundCloud\'s MP3), never the playlists next to them', sc2.audioSources.length === 1 && sc2.audioSources[0].codec === 'mp3' && !sc2.audioSources[0].stream);
  const hlsOnly = V.buildVideoSiteInfo({ title: 'T', id: 'x', duration: 100, extractor_key: 'Soundcloud', formats: [fmtA('h', { url: 'https://a.test/h.m3u8', protocol: 'm3u8_native', ext: 'm4a', acodec: 'mp4a.40.2', abr: 160 })] });
  check('stream-only site: with no plain sound file the AAC playlist is the source, marked as a stream', hlsOnly.audioSources.length === 1 && hlsOnly.audioSources[0].stream === 'hls' && hlsOnly.audioSources[0].ext === 'm4a');
  check('extract-only sites (X, Instagram) have no sources, so they keep the extract row', V.buildVideoSiteInfo(fixture('x')).audioSources.length === 0 && V.buildVideoSiteInfo(fixture('instagram')).audioSources.length === 0);

  // The refresh finds the row for a download saved from the ladder.
  const RR = await import('../utils/videoSiteRefresh.ts');
  const opusName = RR.pickSameOption(yt, 'T.opus');
  check('refresh: an .opus name picks the Opus source', opusName && opusName.ext === 'opus' && opusName.estBytes === 10202210, opusName);
  check('refresh: a .webm name picks the Opus file as it is; a .m4a name still picks the AAC row', RR.pickSameOption(yt, 'T.webm').ext === 'webm' && RR.pickSameOption(yt, 'T.m4a').id === 'audio-140' && RR.pickSameOption(yt, 'T.mp3')?.ext === 'mp3');
  check('refresh: the size picks between sources of one codec', RR.pickSameOption(yt, 'T.opus', 5186043).estBytes === 5186043 && RR.pickSameOption(yt, 'T.m4a', 3871021).estBytes === 3871021);
  check('refresh: flac and wav names pick their source, and an extension no source fits falls back to the old row', RR.pickSameOption(V.buildVideoSiteInfo({ title: 'T', id: 'x', duration: 100, extractor_key: 'Youtube', formats: [fmtA('f', { ext: 'flac', acodec: 'flac', abr: 900 })] }), 'T.flac').ext === 'flac' && RR.pickSameOption(sc2, 'T.opus')?.id === 'audio-hls_aac_160k');

  }
  // ---- MP3 progress covers the whole conversion; Download options waits for its re-check
  const DCP = await import('../utils/downloadCopy.ts');
  const mp3Row = (muxProgress) => ({ id: 'a', name: 'S.mp3', state: 'verifying', audioConvert: { format: 'mp3', kbps: 0, title: '', artist: '', coverPath: '' }, muxProgress, size: 4100000, downloaded: 4100000, downBps: 0, eta: -1, folder: '/x' });
  const mp3Lead = (m) => DCP.downloadStatus(mp3Row(m), null, undefined, {}).lead;
  check('mp3 row: says Making MP3 before the conversion has reported, with no number', mp3Lead(null) === 'Making MP3…' && mp3Lead(-1) === 'Making MP3…' && DCP.audioConvertFraction(mp3Row(null)) === null);
  check('mp3 row: a percent shows all the way through, including the copy at 900 to 990', DCP.audioConvertFraction(mp3Row(500)) === 0.5 && DCP.audioConvertFraction(mp3Row(950)) === 0.95 && mp3Lead(990) === 'Making MP3…' && DCP.downloadStatus(mp3Row(995), null, undefined, {}).pct === '99%');
  check('mp3 row: only 1000 (file in place) says Finishing, and a plain join still does', mp3Lead(1000) === 'Finishing' && DCP.downloadStatus({ ...mp3Row(null), audioConvert: null }, null, undefined, {}).lead === 'Finishing');
  const opusRow = (muxProgress) => ({ ...mp3Row(muxProgress), name: 'S.opus', audioConvert: { format: 'opus', kbps: 0, title: '', artist: '', coverPath: '' } });
  const opusLead = (p) => DCP.downloadStatus(opusRow(p), null, undefined, {}).lead;
  check('opus row: says Making the Opus file, never Making MP3, through the copy and until the file is in place', opusLead(null) === 'Making the Opus file…' && opusLead(500) === 'Making the Opus file…' && opusLead(990) === 'Making the Opus file…' && opusLead(1000) === 'Finishing' && DCP.audioConvertFraction(opusRow(950)) === 0.95);
  check('opus route: the copy out of app storage reports its share (the MP3 route\'s own copy), after a rewrap that stops at the decode cap', /Mp3Route\.copyDurably\(work, tmp, isCancelled, onProgress\)/.test(read('modules/maglev-engine/android/src/main/java/com/maglev/engine/storage/OpusRoute.kt')) && /PERMILLE_CAP = Mp3Converter\.DECODE_PERMILLE_CAP/.test(read('modules/maglev-engine/android/src/main/java/com/maglev/engine/storage/OpusRoute.kt')));
  const convKt = read('modules/maglev-engine/android/src/main/java/com/maglev/engine/storage/Mp3Converter.kt');
  const routeKt = read('modules/maglev-engine/android/src/main/java/com/maglev/engine/storage/Mp3Route.kt');
  check('kotlin: decode fills 0 to 900 and the copy out of app storage reports the rest, one chunk at a time', convKt.includes('const val DECODE_PERMILLE_CAP = 900') && /copyDurably\(work, tmp, isCancelled, onProgress\)/.test(routeKt) && routeKt.includes('SYNC_PERMILLE') && routeKt.includes('onProgress(1000)'));
  check('rust: an event that leaves a download in Verifying keeps its conversion percent', /if before != State::Verifying \{\s*rec\.mux_progress = None;/.test(readRustModule('native/maglev-core/src/http_dl/driver.rs')));
  check('download options: a tap during the re-check waits and then starts, and the old two-tap banner is gone', /refreshingRef\.current\) \{[^}]*startAfterReadRef\.current = true/.test(optsScreen) && optsScreen.includes('startAfterReadRef') && !optsScreen.includes("'updated'") && !/refresh === 'checking';\s*return/.test(optsScreen));
  check('download options: the stale timer and a quiet re-check never start under a running add', /!refreshingRef\.current && !addingRef\.current\) void startRead/.test(optsScreen) && /quiet && addingRef\.current\) return/.test(optsScreen));

  if (failed) {
    console.error(`\n${failed} check(s) failed`);
    process.exit(1);
  }
  console.log('\nvideo sites: all checks passed');
})();
