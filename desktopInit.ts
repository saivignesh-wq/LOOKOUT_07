declare global {
  interface Window {
    __TAURI_INTERNALS__?: {
      invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
      transformCallback?: <T = unknown>(callback: (payload: T) => void, once?: boolean) => number;
    };
  }
}

if (
  typeof window !== 'undefined' &&
  window.__TAURI_INTERNALS__ &&
  new URLSearchParams(window.location.search).get('autostart') !== '1'
) {
  document.documentElement.setAttribute('data-desktop-intro', 'true');
}

export {};
