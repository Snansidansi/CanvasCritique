import { platform } from '../platform';
import { store } from '../state/store.svelte';

export function isWindowsPlatform(): boolean {
  return typeof navigator !== 'undefined' && /Windows|Win/i.test(navigator.userAgent);
}

let saveTimeoutId: ReturnType<typeof setTimeout> | undefined;

async function saveWindowState() {
  if (!store.settings.rememberWindowState) return;
  try {
    const state = await platform.window.state();
    localStorage.setItem('window_state', JSON.stringify(state));
  } catch (err) {
    console.error('Failed to save window state:', err);
  }
}

function debouncedSave() {
  if (saveTimeoutId) clearTimeout(saveTimeoutId);
  saveTimeoutId = setTimeout(() => void saveWindowState(), 300);
}

async function saveWindowStateImmediately() {
  if (saveTimeoutId) clearTimeout(saveTimeoutId);
  saveTimeoutId = undefined;
  await saveWindowState();
}

export async function restoreWindowState() {
  if (!store.settings.rememberWindowState) return;
  try {
    const rawState = localStorage.getItem('window_state');
    if (!rawState) return;
    const state = JSON.parse(rawState);
    const displays = await platform.window.availableDisplays();
    const { x, y } = state;
    if (Number.isFinite(x) && Number.isFinite(y)) {
      const onDisplay = displays.some(({ position, size }) =>
        x >= position.x && x < position.x + size.width && y >= position.y && y < position.y + size.height
      );
      if (!onDisplay) {
        delete state.x;
        delete state.y;
      }
    }
    await platform.window.restore(state);
  } catch (err) {
    console.error('Failed to restore window state:', err);
  }
}

export async function setupWindowStateListeners(): Promise<() => void> {
  await platform.window.subscribeState();
  const unlistenWindow = platform.window.onStateChanged(debouncedSave);
  window.addEventListener('resize', debouncedSave);

  return () => {
    unlistenWindow();
    void platform.window.unsubscribeState();
    window.removeEventListener('resize', debouncedSave);
    if (saveTimeoutId) clearTimeout(saveTimeoutId);
  };
}

export { saveWindowStateImmediately };
