import { useEffect, useRef, useState } from 'react';
import { TabBarItems } from '../TabBar';
import { FOOTER_MODULES, FOOTER_SLOTS, isDefaultOrder, orderedModules } from '../../services/footerModules';
import { t } from '../../i18n';

// Settings > Preferences > Footer.
//
// Every module in one list, in the order the reader likes: the first four sit
// in the phone footer (the third as the big centre button) and the rest open
// from More. A module moves by dragging its handle, or with its up and down
// buttons. The footer drawn above the list follows every move, and the real
// footer follows too; the order is saved to the account a moment after the
// last move, so it is the same on every phone.

const SAVE_DELAY = 600;

export default function FooterOrderPanel({ order, onChange, onSave }) {
  const [list, setList] = useState(() => orderedModules(order).map((m) => m.id));
  const [dragging, setDragging] = useState('');
  const listRef = useRef(null);
  const saveTimer = useRef(null);
  const latest = useRef(list);
  latest.current = list;

  // A change from elsewhere (another device's order arriving) is taken in.
  useEffect(() => {
    setList(orderedModules(order).map((m) => m.id));
  }, [order]);

  useEffect(() => () => window.clearTimeout(saveTimer.current), []);

  const commit = (next) => {
    setList(next);
    onChange(next);
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => onSave(latest.current), SAVE_DELAY);
  };

  const move = (from, to) => {
    if (to < 0 || to >= list.length || from === to) return;
    const next = [...list];
    const [id] = next.splice(from, 1);
    next.splice(to, 0, id);
    commit(next);
  };

  // Dragging by the handle: the row follows the finger, taking the place of
  // the row it is over.
  const startDrag = (event, id) => {
    if (event.button !== undefined && event.button !== 0) return;
    event.preventDefault();
    // Followed on the window: the row's element moves within the list as it
    // passes others, and a moved element loses a pointer capture.
    setDragging(id);
    let current = latest.current;
    const onMove = (e) => {
      const rows = [...listRef.current.querySelectorAll('[data-module]')];
      const y = e.clientY;
      // Near the top or above the footer, the page scrolls with the drag.
      if (y < 90) window.scrollBy(0, -14);
      else if (y > window.innerHeight - 150) window.scrollBy(0, 14);
      let target = rows.length - 1;
      for (let i = 0; i < rows.length; i += 1) {
        const r = rows[i].getBoundingClientRect();
        if (y < r.top + r.height / 2) { target = i; break; }
      }
      const from = current.indexOf(id);
      if (target !== from) {
        const next = [...current];
        next.splice(from, 1);
        next.splice(target, 0, id);
        current = next;
        setList(next);
        onChange(next);
      }
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      setDragging('');
      commit(current);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const modules = list.map((id) => FOOTER_MODULES.find((m) => m.id === id)).filter(Boolean);

  const row = (m, index) => (
    <div
      key={m.id}
      data-module={m.id}
      className={`footer-order-row${dragging === m.id ? ' is-dragging' : ''}`}
    >
      <span className="footer-order-handle material-symbols-rounded" aria-hidden="true"
            onPointerDown={(event) => startDrag(event, m.id)}>drag_indicator</span>
      <span className="footer-order-icon material-symbols-rounded" aria-hidden="true" data-icon={m.icon}>{m.icon}</span>
      <span className="footer-order-name">{m.label()}</span>
      <span className="footer-order-moves">
        <button type="button" className="footer-order-move" disabled={index === 0}
                aria-label={t('Move {module} up', { module: m.label() })}
                onClick={() => move(index, index - 1)}>
          <span className="material-symbols-rounded" aria-hidden="true">expand_less</span>
        </button>
        <button type="button" className="footer-order-move" disabled={index === modules.length - 1}
                aria-label={t('Move {module} down', { module: m.label() })}
                onClick={() => move(index, index + 1)}>
          <span className="material-symbols-rounded" aria-hidden="true">expand_more</span>
        </button>
      </span>
    </div>
  );

  return (
    <>
      <div className="form-section-title">{t('Footer')}</div>
      <p className="form-section-hint">
        {t('Put the modules in the order you like. The first four sit in the footer, the third in the middle; the rest open from More.')}
      </p>

      <div className="footer-preview" aria-hidden="true">
        <nav className="tabbar is-preview">
          <TabBarItems modules={modules} preview />
        </nav>
      </div>

      <div className="footer-order" ref={listRef}>
        <p className="footer-order-heading">{t('In the footer')}</p>
        {modules.slice(0, FOOTER_SLOTS).map((m, i) => row(m, i))}
        <p className="footer-order-heading">{t('Under More')}</p>
        {modules.slice(FOOTER_SLOTS).map((m, i) => row(m, i + FOOTER_SLOTS))}
      </div>

      {!isDefaultOrder(list) && (
        <button type="button" className="btn btn-outline-secondary footer-order-reset"
                onClick={() => commit(FOOTER_MODULES.map((m) => m.id))}>
          <span className="material-symbols-rounded" aria-hidden="true">history</span>
          {t('Back to the usual order')}
        </button>
      )}
    </>
  );
}
