import React, { useCallback, useState } from 'react';
import { Platform } from 'react-native';
import { Stack, useFocusEffect, useRouter } from 'expo-router';
import { maglevEngine } from 'maglev-engine';
import { audioCopy, signInCopy, videoSitesCopy } from '../../constants/copy';
import { useMaglevEngine } from '../../context/EngineContext';
import { ListRow, Toggle } from '../../components/ui';
import { Card, ChipGroup, SettingsPage } from '../../components/settings/SettingsParts';
import { VideoSiteUpdates } from '../../components/settings/VideoSiteUpdates';
import { signInRowCaption } from '../../utils/signInSettings';
import { shareActionCaption } from '../../utils/videoSites';
import { AUDIO_FORMATS, AUDIO_QUALITIES, MP3_BITRATES } from '../../utils/audioLadder';
import { useBrowserPrefs, type ShareAction, type SoundLanguage, type StreamQuality, type VideoType } from '../../utils/prefs/browser';

const SHARE = videoSitesCopy.shareAction;
const SHARE_ACTIONS: readonly { value: ShareAction; label: string }[] = [
  { value: 'card', label: SHARE.card },
  { value: 'download', label: SHARE.download },
];


const TYPES: readonly { value: VideoType; label: string }[] = [
  { value: 'video', label: 'Video' },
  { value: 'audio', label: 'Audio' },
];

// Best available is the default; fixed resolutions remain available when you want to cap quality.
const QUALITIES: readonly { value: StreamQuality; label: string }[] = [
  { value: 'best', label: 'Best available' },
  { value: '2160', label: '2160p' },
  { value: '1440', label: '1440p' },
  { value: '1080', label: '1080p' },
  { value: '720', label: '720p' },
  { value: '480', label: '480p' },
  { value: '360', label: '360p' },
  { value: 'ask', label: 'Ask each time' },
];

const LANGUAGES: readonly { value: SoundLanguage; label: string }[] = [
  { value: 'original', label: 'Original' },
  { value: 'phone', label: "Phone's language" },
];

const AUDIO_QUALITY_OPTIONS = AUDIO_QUALITIES.map((value) => ({ value, label: audioCopy.qualities[value] }));
const AUDIO_FORMAT_OPTIONS = AUDIO_FORMATS.map((value) => ({ value, label: audioCopy.formats[value] }));
const MP3_RATE_OPTIONS = MP3_BITRATES.map((value) => ({ value, label: audioCopy.mp3Rates[value] }));

/**
 * The defaults for video links. They reach the Quick card, its background job and the playlist queue through the
 * governance push in SettingsContext, and Download options reads them as its starting values. "Put subtitles, cover and
 * chapters in the video" reaches Kotlin the same way, which reads it when a video is added and when it is joined.
 */
export default function VideoSitesSettings() {
  const [prefs, setPrefs] = useBrowserPrefs();
  const router = useRouter();
  const [signedSites, setSignedSites] = useState<string[]>([]);
  const { permissionStatus, refreshPermissions } = useMaglevEngine();
  // Unknown until the first read: treated as on, so the caption doesn't flash a warning.
  // A blocked Needs you channel counts as off too: a failure after the bar would have nowhere to show, so every share
  // opens the card.
  const permissionGranted = permissionStatus ? permissionStatus.notifications === 'granted' : true;
  const alertsBlocked = permissionStatus?.videoAlerts === 'denied';
  const notificationsOn = permissionGranted && !alertsBlocked;
  const askForVideo = prefs.streamQuality === 'ask' && prefs.videoType === 'video';

  const chooseShareAction = useCallback(
    async (shareAction: ShareAction) => {
      setPrefs({ shareAction });
      // Choosing Download right away asks for notifications right there: a share that fails later has nowhere else to
      // say so. A no still saves the choice; the caption then says the card keeps opening.
      if (shareAction === 'download' && Platform.OS === 'android' && permissionStatus?.notifications !== 'granted') {
        try {
          await maglevEngine.requestNotifications();
        } finally {
          void refreshPermissions();
        }
      }
    },
    [setPrefs, permissionStatus, refreshPermissions],
  );
  // The list changes on its own page and in the sign-in tab, so the caption is read again on every return; so is the
  // notification permission, which changes in Android's settings.
  useFocusEffect(
    useCallback(() => {
      void refreshPermissions();
      maglevEngine
        .signInSites()
        .then((r) => {
          if (r.ok) setSignedSites(r.sites.map((x) => x.site));
        })
        .catch(() => {});
    }, [refreshPermissions]),
  );

  return (
    <SettingsPage title="Video sites">
      <Stack.Screen options={{ headerShown: false }} />
      <Card>
        <ChipGroup
          label={videoSitesCopy.shareAction.label}
          caption={shareActionCaption(prefs.shareAction, askForVideo, notificationsOn)}
          options={SHARE_ACTIONS}
          value={prefs.shareAction}
          onChange={(a) => void chooseShareAction(a)}
        />
        {prefs.shareAction === 'download' && !notificationsOn ? (
          <ListRow
            title={videoSitesCopy.shareAction.turnOnNotifications}
            // Kotlin opens Maglev's own notification page while they are off as a whole, else the Needs you channel;
            // coming back re-reads both, so the caption and the share card follow at once.
            onPress={() => void maglevEngine.openNotificationSettings('problems')}
            accessibilityHint="Opens Android settings"
          />
        ) : null}
      </Card>
      <Card>
        <ChipGroup
          label="Save as"
          caption="Used for video links. Audio uses the audio settings below. Links from music sites always start on Audio."
          options={TYPES}
          value={prefs.videoType}
          onChange={(videoType) => setPrefs({ videoType })}
        />
      </Card>
      <Card>
        <ChipGroup
          label="Video quality"
          caption="Maglev takes this height, or the closest one below it. HDR versions are their own choices on the download screen and are never picked for you."
          options={QUALITIES}
          value={prefs.streamQuality}
          onChange={(streamQuality) => setPrefs({ streamQuality })}
        />
      </Card>
      <Card>
        <ChipGroup
          label="Sound language"
          caption="Used when a video has more than one. If it has none in your language, you get the original."
          options={LANGUAGES}
          value={prefs.soundLanguage}
          onChange={(soundLanguage) => setPrefs({ soundLanguage })}
        />
      </Card>
      <Card>
        <ChipGroup
          label={audioCopy.qualityLabel}
          caption={audioCopy.qualityCaption}
          options={AUDIO_QUALITY_OPTIONS}
          value={prefs.audioQuality}
          onChange={(audioQuality) => setPrefs({ audioQuality })}
        />
      </Card>
      <Card>
        <ChipGroup
          label={audioCopy.formatLabel}
          caption={audioCopy.formatCaption}
          options={AUDIO_FORMAT_OPTIONS}
          value={prefs.audioFormat}
          onChange={(audioFormat) => setPrefs({ audioFormat })}
        />
      </Card>
      {prefs.audioFormat === 'mp3' ? (
        <Card>
          <ChipGroup
            label={audioCopy.mp3Label}
            caption={audioCopy.mp3Caption}
            options={MP3_RATE_OPTIONS}
            value={prefs.mp3Bitrate}
            onChange={(mp3Bitrate) => setPrefs({ mp3Bitrate })}
          />
        </Card>
      ) : null}
      <Card>
        <ListRow
          title={audioCopy.lyricsLabel}
          subtitle={`${audioCopy.lyricsCaption}\n${audioCopy.lyricsSent}`}
          accessory={<Toggle value={prefs.lyrics} onValueChange={(lyrics) => setPrefs({ lyrics })} accessibilityLabel={audioCopy.lyricsLabel} />}
        />
        <ListRow
          title={videoSitesCopy.embedInVideo.title}
          subtitle={videoSitesCopy.embedInVideo.caption}
          accessory={
            <Toggle
              value={prefs.embedInVideo}
              onValueChange={(embedInVideo) => setPrefs({ embedInVideo })}
              accessibilityLabel={videoSitesCopy.embedInVideo.title}
            />
          }
        />
        <ListRow
          title={videoSitesCopy.playlist.folders}
          subtitle={videoSitesCopy.playlist.foldersSubtitle}
          accessory={<Toggle value={prefs.playlistFolders} onValueChange={(playlistFolders) => setPrefs({ playlistFolders })} accessibilityLabel={videoSitesCopy.playlist.folders} />}
        />
        <ListRow
          title={videoSitesCopy.playlist.numbering}
          subtitle={videoSitesCopy.playlist.numberingSubtitle}
          accessory={<Toggle value={prefs.playlistNumbering} onValueChange={(playlistNumbering) => setPrefs({ playlistNumbering })} accessibilityLabel={videoSitesCopy.playlist.numbering} />}
        />
      </Card>
      <Card>
        <ListRow
          title={signInCopy.settingsRow}
          subtitle={signInRowCaption(signedSites)}
          onPress={() => router.push('/settings/video-sites-sign-in' as never)}
        />
      </Card>
      <VideoSiteUpdates />
    </SettingsPage>
  );
}
