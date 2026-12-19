import { useCallback, useState } from 'react';

// The sub-tab a module was last left on (Challenges: mine or with friends;
// Qur'an: audio, read or bookmarks; ...), kept on this device, so opening the
// module again lands where the reader actually works. A link that names a
// tab (a #hash, a deep link to a dua) still wins: pass it as `requested`.

const PREFIX = 'hasanath-tab:';

function stored(key) {
  try { return window.localStorage.getItem(PREFIX + key) || ''; } catch { return ''; }
}

export function useRememberedTab(key, allowed, fallback, requested = '') {
  const [tab, setTabState] = useState(() => {
    if (requested && allowed.includes(requested)) return requested;
    const last = stored(key);
    return allowed.includes(last) ? last : fallback;
  });
  const setTab = useCallback((next) => {
    setTabState((current) => {
      const value = typeof next === 'function' ? next(current) : next;
      try { window.localStorage.setItem(PREFIX + key, value); } catch { /* not kept */ }
      return value;
    });
  }, [key]);
  return [tab, setTab];
}
