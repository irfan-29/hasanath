import { useEffect, useRef, useState } from 'react';
import { TabBarItems } from '../TabBar';
import { FOOTER_MODULES, FOOTER_SLOTS, isDefaultOrder, orderedModules } from '../../services/footerModules';
import { t } from '../../i18n';

// Settings > Preferences > Footer.
//
// The same pattern as the salah order (SalahPanel): the list shows the
// modules in their order, the first four marked as the footer and the rest as
// More. Reorder, in the corner, opens a mode where each row has a handle to
// drag (or to move with the arrow keys); the footer drawn above follows the
// draft, with More shown open, and Save stores the order and changes the
// real footer. It has its own page in Settings (/settings/footer).

export default function FooterOrderPanel({ order, onSave }) {
  const saved = orderedModules(order).map((m) => m.id);
  const [reordering, setReordering] = useState(false);
  const [draft, setDraft] = useState(saved);
  const [dragging, setDragging] = useState(null);
  const [busy, setBusy] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const draggingRef = useRef(null);
  const listRef = useRef(null);

  // Out of the mode the list shows what is saved.
  useEffect(() => {
    if (!reordering) setDraft(orderedModules(order).map((m) => m.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order, reordering]);

  const shown = (reordering ? draft : saved).map((id) => FOOTER_MODULES.find((m) => m.id === id)).filter(Boolean);
  const nameOf = (id) => {
    const m = FOOTER_MODULES.find((x) => x.id === id);
    return m ? m.label() : id;
  };

  function moveItem(from, to) {
    const current = draftRef.current;
    if (from === to || to < 0 || to >= current.length) return;
    const next = [...current];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    setDraft(next);
    setAnnouncement(t('{moved} moved to position {to} of {count}.', { moved: nameOf(moved), to: to + 1, count: next.length }));
  }

  // The listeners live on the window: a row moves within the list as it
  // passes others, and a moved element loses its pointer capture.
  useEffect(() => {
    if (dragging === null) return undefined;
    const onMove = (event) => {
      const held = draggingRef.current;
      const container = listRef.current;
      if (!held || !container) return;
      const rows = Array.from(container.querySelectorAll('[data-order-row]'));
      const y = event.clientY;
      let target = rows.length - 1;
      for (let i = 0; i < rows.length; i += 1) {
        const rect = rows[i].getBoundingClientRect();
        if (y < rect.top + rect.height / 2) { target = i; break; }
      }
      if (target !== held.index) {
        moveItem(held.index, target);
        draggingRef.current = { index: target };
        setDragging(target);
      }
      const edge = 76;
      if (y < edge) window.scrollBy(0, -Math.min(18, Math.ceil((edge - y) / 4)));
      else if (y > window.innerHeight - edge - 70) window.scrollBy(0, 14);
    };
    const onEnd = () => {
      draggingRef.current = null;
      setDragging(null);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragging !== null]);

  function beginDrag(event, index) {
    if (event.button !== 0) return;
    event.preventDefault();
    draggingRef.current = { index };
    setDragging(index);
  }

  function gripKeys(event, index) {
    const moves = { ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: draftRef.current.length - 1 };
    if (moves[event.key] === undefined) return;
    event.preventDefault();
    moveItem(index, moves[event.key]);
  }

  async function save() {
    setBusy(true);
    try {
      await onSave(draftRef.current);
      setReordering(false);
    } finally {
      setBusy(false);
    }
  }

  const rowsOf = (list, start) => list.map((m, i) => {
    const index = start + i;
    return reordering ? (
      <div
        key={m.id}
        data-order-row={m.id}
        className={`salah-settings-row salah-settings-row-reorder${dragging === index ? ' is-dragging' : ''}`}
      >
        <span className="salah-settings-icon material-symbols-rounded" aria-hidden="true" data-icon={m.icon}>{m.icon}</span>
        <span className="salah-settings-name">{m.label()}</span>
        <button
          type="button"
          className="salah-settings-grip"
          aria-label={t('Move {name}', { name: m.label() })}
          title={t('Drag, or use the arrow keys')}
          onPointerDown={(event) => beginDrag(event, index)}
          onKeyDown={(event) => gripKeys(event, index)}
        >
          <span className="material-symbols-rounded" aria-hidden="true">drag_indicator</span>
        </button>
      </div>
    ) : (
      <div key={m.id} className="salah-settings-row">
        <span className="salah-settings-icon material-symbols-rounded" aria-hidden="true" data-icon={m.icon}>{m.icon}</span>
        <span className="salah-settings-name">{m.label()}</span>
      </div>
    );
  });

  return (
    <div className="salah-settings footer-order">
      <p className="sr-only" role="status">{announcement}</p>
      <section>
        <div className="salah-settings-head">
          <div className="form-section-title">{t('Footer')}</div>
          <button
            type="button"
            className={`salah-settings-reorder${reordering ? ' is-save' : ''}`}
            disabled={busy}
            aria-label={reordering ? t('Save the new order of {title}', { title: t('Footer') }) : t('Reorder {title}', { title: t('Footer') })}
            onClick={() => (reordering ? save() : setReordering(true))}
          >
            {reordering ? t('Save') : t('Reorder')}
          </button>
        </div>
        <p className="form-section-hint">
          {reordering
            ? t('Drag a module by its handle, or focus the handle and use the arrow keys. The first four go in the footer. Save when the order is right.')
            : t('The first four modules sit in the footer, the third in the middle; the rest open from More.')}
        </p>

        {/* The footer with More open, so every module shows where it lands. */}
        <div className="footer-preview" aria-hidden="true">
          <div className="tabbar-sheet is-preview">
            <div className="tabbar-sheet-title">{t('More modules')}</div>
            <div className="tabbar-sheet-grid">
              {shown.slice(FOOTER_SLOTS).map((m) => (
                <span key={m.id} className="tabbar-sheet-item">
                  <span className="tabbar-sheet-tile">
                    <span className="material-symbols-rounded" aria-hidden="true" data-icon={m.icon}>{m.icon}</span>
                  </span>
                  <span className="tabbar-sheet-label">{m.label()}</span>
                </span>
              ))}
            </div>
          </div>
          <nav className="tabbar is-preview">
            <TabBarItems modules={shown} preview="open" />
          </nav>
        </div>

        <div className={`salah-settings-list${reordering ? ' salah-settings-list-reorder' : ''}`} ref={listRef}>
          <p className="footer-order-group">{t('In the footer')}</p>
          {rowsOf(shown.slice(0, FOOTER_SLOTS), 0)}
          <p className="footer-order-group">{t('Under More')}</p>
          {rowsOf(shown.slice(FOOTER_SLOTS), FOOTER_SLOTS)}
        </div>

        {reordering && !isDefaultOrder(draft) && (
          <button type="button" className="footer-order-reset" onClick={() => setDraft(FOOTER_MODULES.map((m) => m.id))}>
            <span className="material-symbols-rounded" aria-hidden="true">history</span>
            {t('Back to default order')}
          </button>
        )}
      </section>
    </div>
  );
}
