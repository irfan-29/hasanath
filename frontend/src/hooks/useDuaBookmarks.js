import { useCallback, useEffect, useRef, useState } from 'react';
import { duas } from '../services/api';

// Dua bookmarks mirror the hadith hook: one owner for the saved ids, so the
// bookmark beside a dua and the Bookmarks tab can never disagree. Only ids are
// stored on the account; the texts come from whichever translation is open.
export function useDuaBookmarks() {
  const [ids, setIds] = useState([]);
  const [loaded, setLoaded] = useState(false);
  // True once the server has answered 401 - the Bookmarks tab shows the
  // sign-in gate instead of a wrongly-empty list.
  const [signedOut, setSignedOut] = useState(false);
  const keysRef = useRef(new Set());

  const reload = useCallback(async () => {
    try {
      const data = await duas.bookmarks();
      const next = (data.ids || []).map(Number).filter(Number.isInteger);
      keysRef.current = new Set(next);
      setIds(next);
      setSignedOut(false);
      setLoaded(true);
      return next;
    } catch (err) {
      if (err.status === 401) {
        keysRef.current = new Set();
        setIds([]);
        setSignedOut(true);
        setLoaded(true);
        return [];
      }
      return [];
    }
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  const isBookmarked = useCallback((id) => keysRef.current.has(Number(id)), []);

  const toggleBookmark = useCallback(async (id) => {
    const value = Number(id);
    const wasOn = keysRef.current.has(value);

    // Optimistic, so the bookmark answers the tap. Rolled back below if the
    // server disagrees.
    if (wasOn) keysRef.current.delete(value); else keysRef.current.add(value);
    setIds((current) => (wasOn ? current.filter((entry) => entry !== value) : [value, ...current]));

    try {
      const result = await duas.toggleBookmark(value);
      await reload();
      return result.bookmarked;
    } catch {
      await reload();
      return wasOn;
    }
  }, [reload]);

  return { ids, loaded, signedOut, isBookmarked, toggleBookmark, reload };
}
