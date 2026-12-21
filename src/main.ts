import { mount } from 'svelte';
import App from './App.svelte';
import './app.css';
import { store } from './lib/state/store.svelte';
import { electronFetch, platform } from './lib/platform';

const browserFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = input instanceof Request ? input.url : String(input);
  if (/^https?:\/\//i.test(url)) {
    const hostname = new URL(url).hostname.toLowerCase();
    if (hostname !== 'localhost' && hostname !== '127.0.0.1' && hostname !== '::1') {
      return electronFetch(input, init);
    }
  }
  return browserFetch(input, init);
};

(window as any).__open_file = (path: string) => platform.app.openExternal(path);

async function start() {
  try {
    await store.init();
    return mount(App, { target: document.getElementById('app')! });
  } catch (error) {
    console.error('Failed to initialize Canvas Critique:', error);
    window.alert(`Canvas Critique could not open its profile. No source data was deleted.\n\n${String(error)}`);
  }
}

export default start();
