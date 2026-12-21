import { store } from '../state/store.svelte';
import { t } from './i18n';
import { platform } from '../platform';
import pkg from '../../../package.json';

const GITHUB_RELEASES_URL = 'https://github.com/Snansidansi/CanvasCritique/releases/latest';

function compareVersions(v1: string, v2: string): number {
  const parts1 = v1.split('.').map(Number);
  const parts2 = v2.split('.').map(Number);
  for (let i = 0; i < Math.max(parts1.length, parts2.length); i++) {
    const num1 = parts1[i] || 0;
    const num2 = parts2[i] || 0;
    if (num1 > num2) return 1;
    if (num1 < num2) return -1;
  }
  return 0;
}

function getUpdatePlatform(): 'linux' | 'windows' | 'unsupported' {
  if (typeof navigator === 'undefined') return 'unsupported';
  if (/Linux/i.test(navigator.userAgent)) return 'linux';
  if (/Windows/i.test(navigator.userAgent)) return 'windows';
  return 'unsupported';
}

async function downloadAndInstall(tag: string): Promise<void> {
  const releaseUrl = `https://github.com/Snansidansi/CanvasCritique/releases/tag/${encodeURIComponent(tag)}`;
  store.showNotification(t('settings.update.downloadStarted') || 'Lade Update herunter...', 'info');
  let errorHandled = false;
  let stopOnDownloaded = () => {};
  const stopOnError = platform.app.onUpdateError((error) => {
    if (errorHandled) return;
    errorHandled = true;
    stopOnError();
    stopOnDownloaded();
    console.error('[Update Service] Download/install failed:', error);
    store.showNotification(t('settings.update.error') || 'Update fehlgeschlagen.', 'error');
    if (getUpdatePlatform() === 'linux') void platform.app.openReleasePage(releaseUrl);
  });
  stopOnDownloaded = platform.app.onUpdateDownloaded(() => {
    store.showNotification(t('settings.update.downloadFinished') || 'Update heruntergeladen. Die Installation wird gestartet...', 'success');
    stopOnError();
    stopOnDownloaded();
    void platform.app.installUpdate().catch((error) => {
      console.error('[Update Service] Failed to install update:', error);
      store.showNotification(t('settings.update.error') || 'Update fehlgeschlagen.', 'error');
      if (getUpdatePlatform() === 'linux') void platform.app.openReleasePage(releaseUrl);
    });
  });

  try {
    await platform.app.downloadUpdate();
  } catch (error) {
    if (errorHandled) return;
    errorHandled = true;
    stopOnError();
    stopOnDownloaded();
    console.error('[Update Service] Download failed:', error);
    store.showNotification(t('settings.update.error') || 'Update fehlgeschlagen.', 'error');
    if (getUpdatePlatform() === 'linux') await platform.app.openReleasePage(releaseUrl);
  }
}

export async function checkForUpdates(isManual = false): Promise<void> {
  try {
    const result = await platform.app.checkUpdate();
    const latestVersion = result.updateInfo?.version;
    if (!result.isUpdateAvailable || !latestVersion || compareVersions(pkg.version, latestVersion) >= 0) {
      if (isManual) store.showNotification(t('settings.update.noUpdates') || 'Du hast bereits die neueste Version.', 'success');
      return;
    }

    if (!isManual && localStorage.getItem('skipped_update_version') === latestVersion) return;

    const platformName = getUpdatePlatform();
    if (platformName === 'unsupported') {
      if (isManual) store.showNotification(t('settings.update.noInstallerFound') || 'Keine Installationsdatei gefunden.', 'error');
      return;
    }
    const releaseTag = `v${latestVersion}`;
    const updateMessage = t('settings.update.popupMsg', { version: latestVersion })
      || `Eine neue Version (${latestVersion}) ist verfügbar.`;

    store.confirm(
      t('settings.update.popupTitle') || 'Update verfügbar',
      updateMessage,
      () => downloadAndInstall(releaseTag),
      () => {},
      false,
      t('settings.update.btnYes') || 'Ja',
      t('settings.update.btnLater') || 'Später',
      isManual ? undefined : (t('settings.update.btnSkip') || 'Version überspringen'),
      isManual ? null : () => localStorage.setItem('skipped_update_version', latestVersion),
      true
    );
  } catch (error) {
    console.error('[Update Service] Error checking for updates:', error);
    if (isManual) {
      store.showNotification(t('settings.update.checkError') || 'Fehler beim Suchen nach Updates.', 'error');
      if (getUpdatePlatform() === 'linux') {
        store.confirm(
          t('settings.update.popupTitle') || 'Update-Prüfung fehlgeschlagen',
          t('settings.update.checkError') || 'Fehler beim Suchen nach Updates.',
          () => platform.app.openExternal(GITHUB_RELEASES_URL),
          () => {},
          true,
          t('settings.update.btnOpenRelease') || 'Release öffnen',
          t('settings.update.btnLater') || 'Später'
        );
      }
    }
  }
}
