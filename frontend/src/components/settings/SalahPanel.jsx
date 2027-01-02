import { useEffect, useRef, useState } from 'react';
import { api } from '../../services/api';
import { useToast, useErrorToast } from '../ToastProvider';
import { useConfirm } from '../ConfirmProvider';
import { useSession } from '../../hooks/useSession.jsx';
import { t, tx } from '../../i18n';

// Settings > Salah: the prayers a person tracks and the values they log.
//
// The five fard prayers and the standard values are fixed in
// api/services/salah.js and cannot be edited here; they are shown with a lock
// so the list is complete rather than looking as if things are missing. They
// can, however, be moved: a person who prays Tahajjud thinks of it as the start
// of the day, not as an extra after Isha.
//
// Each row is one line on every screen: icon, name, what it means, options.
// The name is the only part that gives way, ending in "…" when a phone cannot
// fit it, because the meaning and the actions have to stay readable.
//
// Reordering is a mode, opened from the corner of the section. In it each row
// is just its name and a handle, so the whole width is available to drag;
// pressing Save sends the new order once. Moving a prayer rewrites the stored
// days (the log is positional), moving a value rewrites nothing.
//
// A custom value carries one choice, whether it counts as on time. That choice
// lives in the edit form only - the row states the result, so the list stays a
// list and not a wall of switches.

const MAX_NAME = 24;

// Two notes only, because there are only two considerations: a value either
// feeds the on-time rate or it does not. "Not on time" says that about the
// rate alone - a missed prayer is still counted, as missed.
const LOCKED_VALUE_NOTES = {
  'In Jamath': t('On time'),
  'On Time': t('On time'),
  Late: t('Not on time'),
  // Made up after its time.
  Qaza: t('Not on time'),
  'Not Prayed': t('Not on time'),
  // Not owed, so no rate takes it in either way.
  Excused: t('Not counted'),
};

// "Excused" is for the days a woman does not pray: it is among the values
// for a person who said she is a sister, below.
const EXCUSED = 'Excused';
const GENDERS = [
  { value: 'male', label: t('Brother') },
  { value: 'female', label: t('Sister') },
];

const ERROR_TEXT = {
  'account-required': t('Sign in again to change these.'),
  'too-many-prayers': t('You have reached the limit for custom salah.'),
  'duplicate-prayer': t('That salah is already in your list.'),
  'bad-prayer': t('Use a name of {mAX_NAME} characters or fewer.', { mAX_NAME: MAX_NAME }),
  'too-many-options': t('You have reached the limit for custom values.'),
  'duplicate-option': t('That value already exists.'),
  'reserved-option': t('That name belongs to a standard value.'),
  'bad-option': t('Use a name of {mAX_NAME} characters or fewer.', { mAX_NAME: MAX_NAME }),
  'bad-order': t('Could not save that order. Reload the page and try again.'),
  'not-found': t('That row no longer exists. Reload the page.'),
};

function errorText(err) {
  return ERROR_TEXT[err?.body?.error] || t('Could not save that change.');
}

function limitOf(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

// The day is stored as values joined by ":", so a colon in a name would read
// back as two slots. The server refuses it; saying why here is friendlier than
// a generic "could not save".
function nameProblem(name) {
  if (name.includes(':')) return 'A name cannot contain a colon.';
  return '';
}

// One row's options, opened by the three dots at its end. Only one is open at
// a time: the parent holds which one, so a second tap closes the first.
function OptionsMenu({ label, open, onToggle, disabled, children }) {
  const wrapRef = useRef(null);
  const buttonRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const closeOutside = (event) => {
      if (!wrapRef.current?.contains(event.target)) onToggle(false);
    };
    const onKey = (event) => {
      if (event.key === 'Escape') {
        onToggle(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onToggle]);

  return (
    <div className="salah-settings-more" ref={wrapRef}>
      <button
        ref={buttonRef}
        type="button"
        className={`salah-settings-more-btn${open ? ' is-open' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t('Options for {label}', { label })}
        title={t('More options')}
        disabled={disabled}
        onClick={() => onToggle(!open)}
      >
        <span className="material-symbols-rounded" aria-hidden="true">more_vert</span>
      </button>
      {open && (
        <div className="salah-settings-more-menu" role="menu" aria-label={t('Options for {label}', { label })}>
          {children}
        </div>
      )}
    </div>
  );
}

export default function SalahPanel({ salah, isLoggedIn, onChange }) {
  const toast = useToast();
  const { gender, setGender } = useSession();
  const [savingGender, setSavingGender] = useState(false);
  const ask = useConfirm();
  const [busy, setBusy] = useState('');
  // A prayer or a value that could not be added, renamed or moved is a
  // popup. It used to be a strip at the top of the panel, above both lists.
  const setError = useErrorToast();
  const [prayerDraft, setPrayerDraft] = useState('');
  const [optionDraft, setOptionDraft] = useState({ label: '', counts: true });
  // The row whose options are open ("prayer:1", "value:0"), and the row being
  // edited. Both hold a position in the custom list.
  const [menuFor, setMenuFor] = useState('');
  const [editingPrayer, setEditingPrayer] = useState(null);
  const [editingOption, setEditingOption] = useState(null);
  // Which list is being reordered ("prayers" / "values"), the order being
  // built, and the row currently held under the finger.
  const [reordering, setReordering] = useState('');
  const [draftOrder, setDraftOrder] = useState([]);
  const [dragging, setDragging] = useState(null);
  const [announcement, setAnnouncement] = useState('');
  const draggingRef = useRef(null);
  const reorderRef = useRef(null);
  // The order being dragged also lives in a ref: pointermove fires faster than
  // React re-renders, and each move has to start from the last one, not from
  // the order of the previous render.
  const draftRef = useRef([]);

  function setOrder(next) {
    draftRef.current = next;
    setDraftOrder(next);
  }

  useEffect(() => {
    if (dragging === null) return undefined;
    const onMove = (event) => dragMove(event);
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
  }, [dragging !== null]);

  const data = salah || {};
  const prayers = data.prayers || [];
  const options = (data.options || []).filter((option) => option.value !== EXCUSED || gender === 'female');

  // Brother or sister: kept with the other settings, and the tracker follows
  // at once. Pressing the one already chosen takes the answer back.
  async function chooseGender(value) {
    if (savingGender) return;
    const next = gender === value ? '' : value;
    setSavingGender(true);
    try {
      await api.post('/settings', { gender: next });
      setGender(next);
      toast(t('Saved'));
    } catch (err) {
      setError(t('Could not save that change.'));
    } finally {
      setSavingGender(false);
    }
  }
  const limits = data.limits || {};

  const customPrayers = prayers.filter((prayer) => !prayer.core);
  const customValues = options.filter((option) => !option.locked);
  const prayerLimit = limitOf(limits.prayers);
  const valueLimit = limitOf(limits.options);
  const prayerFull = prayerLimit !== null && customPrayers.length >= prayerLimit;
  const valueFull = valueLimit !== null && customValues.length >= valueLimit;
  const closed = Boolean(editingPrayer) || Boolean(editingOption) || Boolean(busy);
  const reorderingPrayers = reordering === 'prayers';
  const reorderingValues = reordering === 'values';

  // Every call returns the whole customisation, so the page never has to guess
  // what the list looks like after a rename or a removal.
  async function send(path, body, after) {
    setBusy(`${path}:${body.action}:${body.index ?? ''}`);
    setError('');
    try {
      const result = await api.post(path, body);
      onChange({
        prayers: result.prayers || prayers,
        options: result.options || options,
        limits: result.limits || limits,
      });
      if (after) after();
      toast(t('Salah settings updated'));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy('');
    }
  }

  function addPrayer(event) {
    event.preventDefault();
    const name = prayerDraft.trim();
    if (!name) return;
    const problem = nameProblem(name);
    if (problem) { setError(problem); return; }
    send('/salah/prayers', { action: 'add', name }, () => setPrayerDraft(''));
  }

  // A rename keeps the prayer's place, so the days already logged for it stay
  // with it; nothing in the history is rewritten.
  function savePrayer(event) {
    event.preventDefault();
    if (!editingPrayer) return;
    const name = editingPrayer.name.trim();
    if (!name) return;
    const problem = nameProblem(name);
    if (problem) { setError(problem); return; }
    send('/salah/prayers', {
      action: 'update',
      index: editingPrayer.index,
      name,
    }, () => setEditingPrayer(null));
  }

  function removePrayer(index) {
    const prayer = customPrayers[index];
    ask({
      title: (prayer ? t('Remove {name}?', { name: prayer.name }) : t('Remove this salah?')),
      message: t('Every day that has it logged loses that entry. Your five fard prayers and their history are not touched.'),
      confirmLabel: t('Remove'),
      danger: true,
    }).then((ok) => {
      if (ok) send('/salah/prayers', { action: 'remove', index });
    });
  }

  function addOption(event) {
    event.preventDefault();
    const label = optionDraft.label.trim();
    if (!label) return;
    const problem = nameProblem(label);
    if (problem) { setError(problem); return; }
    send('/salah/options', {
      action: 'add',
      label,
      counts: optionDraft.counts,
    }, () => setOptionDraft({ label: '', counts: true }));
  }

  function saveOption(event) {
    event.preventDefault();
    if (!editingOption) return;
    const label = editingOption.label.trim();
    if (!label) return;
    const problem = nameProblem(label);
    if (problem) { setError(problem); return; }
    send('/salah/options', {
      action: 'update',
      index: editingOption.index,
      label,
      counts: editingOption.counts,
    }, () => setEditingOption(null));
  }

  function removeOption(index) {
    const option = customValues[index];
    ask({
      title: (option ? t('Remove {name}?', { name: option.label }) : t('Remove this value?')),
      message: t('The prayers logged with it stay logged, but they lose this value everywhere in your history.'),
      confirmLabel: t('Remove'),
      danger: true,
    }).then((ok) => {
      if (ok) send('/salah/options', { action: 'remove', index });
    });
  }

  // ---- Reordering ---------------------------------------------------------
  //
  // The order lives in this component while the mode is open, so a drag never
  // waits for the network and a wrong move costs nothing. Save sends the whole
  // list once; the server checks it is the same names, rearranged.

  function startReorder(kind) {
    setMenuFor('');
    setError('');
    setAnnouncement('');
    setOrder(kind === 'prayers'
      ? prayers.map((prayer) => prayer.name)
      : options.map((option) => option.label));
    setReordering(kind);
  }

  function saveOrder() {
    const order = draftRef.current;
    if (reordering === 'prayers') {
      send('/salah/prayers', { action: 'reorder', order }, () => {
        setReordering('');
        setOrder([]);
      });
    } else if (reordering === 'values') {
      send('/salah/options', { action: 'reorder', order }, () => {
        setReordering('');
        setOrder([]);
      });
    }
  }

  function moveItem(from, to) {
    const current = draftRef.current;
    if (from === to || to < 0 || to >= current.length) return;
    const next = [...current];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    setOrder(next);
    setAnnouncement(t('{moved} moved to position {to} of {count}.', { moved, to: to + 1, count: next.length }));
  }

  // The handle owns the pointer while it is held, so the drag keeps working
  // when the finger leaves the row or the row moves under it. The listeners
  // live on the window: a synthetic pointer (and a browser that declines to
  // capture) still delivers the same events there.
  function beginDrag(event, index) {
    if (event.button !== 0) return;
    event.preventDefault();
    draggingRef.current = { index };
    setDragging(index);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch (err) {
      // Capture is an optimisation; the window listeners do the work.
    }
  }

  function dragMove(event) {
    const held = draggingRef.current;
    const container = reorderRef.current;
    if (!held || !container) return;
    const rows = Array.from(container.querySelectorAll('[data-order-row]'));
    if (!rows.length) return;

    const y = event.clientY;
    let target = rows.length - 1;
    for (let i = 0; i < rows.length; i += 1) {
      const rect = rows[i].getBoundingClientRect();
      if (y < rect.top + rect.height / 2) { target = i; break; }
    }

    if (target !== held.index) {
      const moved = rows[held.index]?.getAttribute('data-order-row');
      const next = [...draftRef.current];
      const [item] = next.splice(held.index, 1);
      next.splice(target, 0, item);
      draggingRef.current = { index: target };
      setDragging(target);
      setOrder(next);
      if (moved) setAnnouncement(t('{moved} moved to position {target} of {count}.', { moved, target: target + 1, count: next.length }));
    }

    // A drag that reaches the edge of the screen should still be able to
    // travel: nudge the page instead of stopping at the last visible row.
    const edge = 76;
    if (y < edge) {
      window.scrollBy(0, -Math.min(18, Math.ceil((edge - y) / 4)));
    } else if (y > window.innerHeight - edge) {
      window.scrollBy(0, Math.min(18, Math.ceil((y - (window.innerHeight - edge)) / 4)));
    }
  }

  // A handle is a button, so the same move is possible without a pointer.
  function gripKeys(event, index) {
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      moveItem(index, index - 1);
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      moveItem(index, index + 1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      moveItem(index, 0);
    } else if (event.key === 'End') {
      event.preventDefault();
      moveItem(index, draftRef.current.length - 1);
    }
  }

  function reorderButton(kind, title) {
    const active = reordering === kind;
    return (
      <button
        type="button"
        className={`salah-settings-reorder${active ? ' is-save' : ''}`}
        onClick={() => (active ? saveOrder() : startReorder(kind))}
        disabled={Boolean(busy) || Boolean(editingPrayer) || Boolean(editingOption)
          || (reordering !== '' && !active)}
        aria-label={active ? t('Save the new order of {title}', { title }) : t('Reorder {title}', { title })}
      >
        {active ? t('Save') : t('Reorder')}
      </button>
    );
  }

  function grip(name, index) {
    return (
      <button
        type="button"
        className="salah-settings-grip"
        aria-label={t('Move {name}', { name })}
        title={t('Drag, or use the arrow keys')}
        onPointerDown={(event) => beginDrag(event, index)}
        onKeyDown={(event) => gripKeys(event, index)}
      >
        <span className="material-symbols-rounded" aria-hidden="true">drag_indicator</span>
      </button>
    );
  }

  return (
    <div className="salah-settings">

      <p className="sr-only" role="status">{announcement}</p>

      <section>
        <div className="salah-settings-head">
          <div className="form-section-title">{t('Salah you track')}</div>
          {reorderButton('prayers', 'salah')}
        </div>
        <p className="form-section-hint">
          {reorderingPrayers
            ? t('Drag a salah by its handle, or focus the handle and use the arrow keys. Save when the order is right.')
            : t('The five fard prayers are always tracked. Add your own, such as Tahajjud or Witr, and they join every day’s list.')}
        </p>

        {reorderingPrayers ? (
          <div className="salah-settings-list salah-settings-list-reorder" ref={reorderRef}>
            {draftOrder.map((name, index) => (
              <div
                className={`salah-settings-row salah-settings-row-reorder${dragging === index ? ' is-dragging' : ''}`}
                key={name}
                data-order-row={name}
              >
                <span className="salah-settings-name">{name}</span>
                {grip(name, index)}
              </div>
            ))}
          </div>
        ) : (
          <div className="salah-settings-list">
            {prayers.map((prayer) => {
              // The fard prayers keep a lock; the account's own keep the menu.
              // The list follows the saved order, so a custom prayer can sit
              // above Fajr and the rows do not jump back when the page reloads.
              const index = prayer.core
                ? -1
                : customPrayers.findIndex((entry) => entry.name === prayer.name);

              if (editingPrayer && editingPrayer.index === index) {
                return (
                  <form className="salah-settings-row salah-settings-row-edit" key={`edit-${index}`} onSubmit={savePrayer}>
                    <input
                      className="form-control"
                      type="text"
                      value={editingPrayer.name}
                      maxLength={MAX_NAME}
                      aria-label={t('Salah name')}
                      onChange={(event) => setEditingPrayer({ ...editingPrayer, name: event.target.value })}
                      autoFocus
                    />
                    <span className="salah-settings-actions">
                      <button type="submit" className="btn btn-primary btn-sm" disabled={Boolean(busy) || !editingPrayer.name.trim()}>
                        {t('Save')}
                      </button>
                      <button type="button" className="btn btn-outline btn-sm" disabled={Boolean(busy)} onClick={() => setEditingPrayer(null)}>
                        {t('Cancel')}
                      </button>
                    </span>
                  </form>
                );
              }

              if (prayer.core) {
                return (
                  <div className="salah-settings-row" key={prayer.name}>
                    <span className="salah-settings-icon material-symbols-rounded" aria-hidden="true">lock</span>
                    <span className="salah-settings-name">{t(prayer.name)}</span>
                    <span className="salah-settings-tail">
                      <span className="salah-settings-note">{t('Standard')}</span>
                      {/* Keeps the notes of the standard rows in the same column
                          as the notes beside a three-dot menu, instead of
                          running to the edge. Empty of content, not of space. */}
                      <span className="salah-settings-end" aria-hidden="true" />
                    </span>
                  </div>
                );
              }

              return (
                <div className="salah-settings-row" key={prayer.name}>
                  <span className="salah-settings-icon material-symbols-rounded" aria-hidden="true">checklist_rtl</span>
                  <span className="salah-settings-name">{t(prayer.name)}</span>
                  <span className="salah-settings-tail">
                    <span className="salah-settings-note">{t('Added')}</span>
                    <OptionsMenu
                      label={prayer.name}
                      open={menuFor === `prayer:${index}`}
                      onToggle={(next) => setMenuFor(next ? `prayer:${index}` : '')}
                      disabled={closed}
                    >
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMenuFor('');
                          setEditingPrayer({ index, name: prayer.name });
                        }}
                      >
                        <span className="material-symbols-rounded" aria-hidden="true">edit</span>
                        {t('Edit')}
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="is-danger"
                        onClick={() => {
                          setMenuFor('');
                          removePrayer(index);
                        }}
                      >
                        <span className="material-symbols-rounded" aria-hidden="true">delete</span>
                        {t('Remove')}
                      </button>
                    </OptionsMenu>
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {!reorderingPrayers && (
          <>
            {prayerLimit === 0 ? (
              <p className="salah-settings-limit">
                {t('Custom salah are turned off for now.')}
              </p>
            ) : prayerFull ? (
              <p className="salah-settings-limit">
                {tx('You have reached the limit of {prayerLimit} added salah. Remove one to add another.', {
  prayerLimit: prayerLimit,
})}
              </p>
            ) : null}

            {prayerLimit !== 0 && (
            <form className="salah-settings-add" onSubmit={addPrayer}>
              <input
                className="form-control"
                type="text"
                value={prayerDraft}
                maxLength={MAX_NAME}
                placeholder={t('e.g. Tahajjud')}
                aria-label={t('Name of a salah to add')}
                onChange={(event) => setPrayerDraft(event.target.value)}
                disabled={closed || prayerFull}
              />
              <button
                type="submit"
                className="btn btn-primary btn-sm"
                disabled={closed || prayerFull || !prayerDraft.trim()}
              >
                <span className="material-symbols-rounded" aria-hidden="true">add</span>
                {t('Add')}
              </button>
            </form>
            )}
          </>
        )}
      </section>

      <section>
        <div className="salah-settings-head">
          <div className="form-section-title">{t('Logging values')}</div>
          {reorderButton('values', 'values')}
        </div>
        <p className="form-section-hint">
          {reorderingValues
            ? t('Drag a value by its handle, or focus the handle and use the arrow keys. Save when the order is right.')
            : t('The standard values keep their meaning, and every prayer you log is counted in your stats. The note says only whether a value counts as on time.')}
        </p>

        {reorderingValues ? (
          <div className="salah-settings-list salah-settings-list-reorder" ref={reorderRef}>
            {draftOrder.map((label, index) => (
              <div
                className={`salah-settings-row salah-settings-row-reorder${dragging === index ? ' is-dragging' : ''}`}
                key={label}
                data-order-row={label}
              >
                <span className="salah-settings-name">{label}</span>
                {grip(label, index)}
              </div>
            ))}
          </div>
        ) : (
          <div className="salah-settings-list">
            {options.map((option) => {
              // Same as the prayers: the saved order decides the rows, so a
              // moved standard value keeps its new place after a reload.
              const index = option.locked
                ? -1
                : customValues.findIndex((entry) => entry.value === option.value);

              if (editingOption && editingOption.index === index) {
                return (
                  <form className="salah-settings-row salah-settings-row-edit" key={`edit-${index}`} onSubmit={saveOption}>
                    <input
                      className="form-control"
                      type="text"
                      value={editingOption.label}
                      maxLength={MAX_NAME}
                      aria-label={t('Value name')}
                      onChange={(event) => setEditingOption({ ...editingOption, label: event.target.value })}
                      autoFocus
                    />
                    <label className="salah-settings-check">
                      <input
                        type="checkbox"
                        checked={editingOption.counts}
                        onChange={(event) => setEditingOption({ ...editingOption, counts: event.target.checked })}
                      />
                      {t('Counts as on time')}
                    </label>
                    <span className="salah-settings-actions">
                      <button type="submit" className="btn btn-primary btn-sm" disabled={Boolean(busy) || !editingOption.label.trim()}>
                        {t('Save')}
                      </button>
                      <button type="button" className="btn btn-outline btn-sm" disabled={Boolean(busy)} onClick={() => setEditingOption(null)}>
                        {t('Cancel')}
                      </button>
                    </span>
                  </form>
                );
              }

              if (option.locked) {
                return (
                  <div className="salah-settings-row" key={option.value}>
                    <span className="salah-settings-icon material-symbols-rounded" aria-hidden="true">lock</span>
                    <span className="salah-settings-name">{t(option.label)}</span>
                    <span className="salah-settings-tail">
                      <span className="salah-settings-note">{LOCKED_VALUE_NOTES[option.value] || t('Standard')}</span>
                      <span className="salah-settings-end" aria-hidden="true" />
                    </span>
                  </div>
                );
              }

              return (
                <div className="salah-settings-row" key={option.value}>
                  <span className="salah-settings-icon material-symbols-rounded" aria-hidden="true">edit_note</span>
                  <span className="salah-settings-name">{t(option.label)}</span>
                  <span className="salah-settings-tail">
                    <span className="salah-settings-note">
                      {option.counts === false ? t('Not on time') : t('On time')}
                    </span>
                    <OptionsMenu
                      label={option.label}
                      open={menuFor === `value:${index}`}
                      onToggle={(next) => setMenuFor(next ? `value:${index}` : '')}
                      disabled={closed}
                    >
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMenuFor('');
                          setEditingOption({ index, label: option.label, counts: option.counts !== false });
                        }}
                      >
                        <span className="material-symbols-rounded" aria-hidden="true">edit</span>
                        {t('Edit')}
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="is-danger"
                        onClick={() => {
                          setMenuFor('');
                          removeOption(index);
                        }}
                      >
                        <span className="material-symbols-rounded" aria-hidden="true">delete</span>
                        {t('Remove')}
                      </button>
                    </OptionsMenu>
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {!reorderingValues && (
          <>
            {valueLimit === 0 ? (
              <p className="salah-settings-limit">
                {t('Only the standard values are available right now.')}
              </p>
            ) : valueFull ? (
              <p className="salah-settings-limit">
                {tx('You have reached the limit of {valueLimit} custom values. Remove one to add another.', {
  valueLimit: valueLimit,
})}
              </p>
            ) : null}

            {valueLimit !== 0 && (
            <form className="salah-settings-add" onSubmit={addOption}>
              <input
                className="form-control"
                type="text"
                value={optionDraft.label}
                maxLength={MAX_NAME}
                placeholder={t('e.g. Prayed alone')}
                aria-label={t('Name of a logging value to add')}
                onChange={(event) => setOptionDraft({ ...optionDraft, label: event.target.value })}
                disabled={closed || valueFull}
              />
              <label className="salah-settings-check">
                <input
                  type="checkbox"
                  checked={optionDraft.counts}
                  onChange={(event) => setOptionDraft({ ...optionDraft, counts: event.target.checked })}
                  disabled={closed || valueFull}
                />
                {t('Counts as on time')}
              </label>
              <button
                type="submit"
                className="btn btn-primary btn-sm"
                disabled={closed || valueFull || !optionDraft.label.trim()}
              >
                <span className="material-symbols-rounded" aria-hidden="true">add</span>
                {t('Add')}
              </button>
            </form>
            )}
          </>
        )}
      </section>

      {/* Brother or sister. It decides one thing, whether "Excused" is among
          the values, so it sits with them; it is asked once in the setup. */}
      <section>
        <div className="salah-settings-head">
          <div className="form-section-title" id="salah-gender-title">{t('Excused days')}</div>
        </div>
        <p className="form-section-hint">
          {t('Sisters have “Excused” among the values, for the days they do not pray. An excused prayer is not counted, and it does not break a streak.')}
        </p>
        <div className="mark-chips" role="radiogroup" aria-labelledby="salah-gender-title">
          {GENDERS.map((entry) => (
            <button
              key={entry.value}
              type="button"
              role="radio"
              aria-checked={gender === entry.value}
              className={`mark-chip${gender === entry.value ? ' is-on' : ''}`}
              disabled={savingGender}
              onClick={() => chooseGender(entry.value)}
            >
              {entry.label}
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
