import { useEffect, useRef, useState } from 'react';
import { api } from '../../services/api';
import { useToast } from '../ToastProvider';
import { useConfirm } from '../ConfirmProvider';

// Settings > Salah: the prayers a person tracks and the values they log.
//
// The five fard prayers and the four standard values are fixed in
// api/services/salah.js and cannot be edited here; they are shown with a lock
// so the list is complete rather than looking as if things are missing.
//
// Each row is one line on every screen: icon, name, what it means, options.
// The name is the only part that gives way, ending in "…" when a phone cannot
// fit it, because the meaning and the actions have to stay readable.
//
// A custom value carries one choice, whether it counts as on time. That choice
// lives in the edit form only - the row states the result, so the list stays a
// list and not a wall of switches.

const MAX_NAME = 24;

// Two notes only, because there are only two considerations: a value either
// feeds the on-time rate or it does not. "Not on time" says that about the
// rate alone - a missed prayer is still counted, as missed.
const LOCKED_VALUE_NOTES = {
  'In Jamath': 'On time',
  'On Time': 'On time',
  Late: 'Not on time',
  'Not Prayed': 'Not on time',
};

const ERROR_TEXT = {
  'account-required': 'Sign in again to change these.',
  'too-many-prayers': 'You have reached the limit for custom salah.',
  'duplicate-prayer': 'That salah is already in your list.',
  'bad-prayer': `Use a name of ${MAX_NAME} characters or fewer.`,
  'too-many-options': 'You have reached the limit for custom values.',
  'duplicate-option': 'That value already exists.',
  'reserved-option': 'That name belongs to a standard value.',
  'bad-option': `Use a name of ${MAX_NAME} characters or fewer.`,
  'not-found': 'That row no longer exists. Reload the page.',
};

function errorText(err) {
  return ERROR_TEXT[err?.body?.error] || 'Could not save that change.';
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
        aria-label={`Options for ${label}`}
        title="More options"
        disabled={disabled}
        onClick={() => onToggle(!open)}
      >
        <span className="material-symbols-rounded" aria-hidden="true">more_vert</span>
      </button>
      {open && (
        <div className="salah-settings-more-menu" role="menu" aria-label={`Options for ${label}`}>
          {children}
        </div>
      )}
    </div>
  );
}

export default function SalahPanel({ salah, isLoggedIn, onChange }) {
  const toast = useToast();
  const ask = useConfirm();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [prayerDraft, setPrayerDraft] = useState('');
  const [optionDraft, setOptionDraft] = useState({ label: '', counts: true });
  // The row whose options are open ("prayer:1", "value:0"), and the row being
  // edited. Both hold a position in the custom list.
  const [menuFor, setMenuFor] = useState('');
  const [editingPrayer, setEditingPrayer] = useState(null);
  const [editingOption, setEditingOption] = useState(null);

  if (!isLoggedIn) {
    return (
      <div className="tg-locked-note">
        <span className="material-symbols-rounded">lock</span>
        <a href="/login">Sign in</a> to choose the prayers you track and the values you log.
      </div>
    );
  }

  const data = salah || {};
  const prayers = data.prayers || [];
  const options = data.options || [];
  const limits = data.limits || {};

  const standardPrayers = prayers.filter((prayer) => prayer.core);
  const customPrayers = prayers.filter((prayer) => !prayer.core);
  const lockedValues = options.filter((option) => option.locked);
  const customValues = options.filter((option) => !option.locked);
  const prayerLimit = limitOf(limits.prayers);
  const valueLimit = limitOf(limits.options);
  const prayerFull = prayerLimit !== null && customPrayers.length >= prayerLimit;
  const valueFull = valueLimit !== null && customValues.length >= valueLimit;
  const closed = Boolean(editingPrayer) || Boolean(editingOption) || Boolean(busy);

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
      toast('Salah settings updated');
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
      title: `Remove ${prayer ? prayer.name : 'this salah'}?`,
      message: 'Every day that has it logged loses that entry. Your five fard prayers and their history are not touched.',
      confirmLabel: 'Remove',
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
      title: `Remove ${option ? option.label : 'this value'}?`,
      message: 'The prayers logged with it stay logged, but they lose this value everywhere in your history.',
      confirmLabel: 'Remove',
      danger: true,
    }).then((ok) => {
      if (ok) send('/salah/options', { action: 'remove', index });
    });
  }

  return (
    <div className="salah-settings">
      {error && (
        <div className="auth-alert" role="alert">
          <span className="material-symbols-rounded">error</span>
          {error}
        </div>
      )}

      <section>
        <div className="form-section-title">Salah you track</div>
        <p className="form-section-hint">
          The five fard prayers are always tracked. Add your own, such as Tahajjud
          or Witr, and they join every day’s list.
        </p>

        <div className="salah-settings-list">
          {standardPrayers.map((prayer) => (
            <div className="salah-settings-row" key={prayer.name}>
              <span className="salah-settings-icon material-symbols-rounded" aria-hidden="true">lock</span>
              <span className="salah-settings-name">{prayer.name}</span>
              <span className="salah-settings-tail">
                <span className="salah-settings-note">Standard</span>
                {/* Keeps the notes of the standard rows in the same column as
                    the notes beside a three-dot menu, instead of running to
                    the edge. Empty of content, not of space. */}
                <span className="salah-settings-end" aria-hidden="true" />
              </span>
            </div>
          ))}

          {customPrayers.map((prayer, index) => (
            editingPrayer && editingPrayer.index === index ? (
              <form className="salah-settings-row salah-settings-row-edit" key={`edit-${index}`} onSubmit={savePrayer}>
                <input
                  className="form-control"
                  type="text"
                  value={editingPrayer.name}
                  maxLength={MAX_NAME}
                  aria-label="Salah name"
                  onChange={(event) => setEditingPrayer({ ...editingPrayer, name: event.target.value })}
                  autoFocus
                />
                <span className="salah-settings-actions">
                  <button type="submit" className="btn btn-primary btn-sm" disabled={Boolean(busy) || !editingPrayer.name.trim()}>
                    Save
                  </button>
                  <button type="button" className="btn btn-outline btn-sm" disabled={Boolean(busy)} onClick={() => setEditingPrayer(null)}>
                    Cancel
                  </button>
                </span>
              </form>
            ) : (
              <div className="salah-settings-row" key={prayer.name}>
                <span className="salah-settings-icon material-symbols-rounded" aria-hidden="true">checklist_rtl</span>
                <span className="salah-settings-name">{prayer.name}</span>
                <span className="salah-settings-tail">
                  <span className="salah-settings-note">Added</span>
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
                      Edit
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
                      Remove
                    </button>
                  </OptionsMenu>
                </span>
              </div>
            )
          ))}
        </div>

        {prayerLimit === 0 ? (
          <p className="salah-settings-limit">
            Custom salah are turned off for now.
          </p>
        ) : prayerFull ? (
          <p className="salah-settings-limit">
            You have reached the limit of {prayerLimit} added salah.
            {' '}Remove one to add another.
          </p>
        ) : null}

        {prayerLimit !== 0 && (
        <form className="salah-settings-add" onSubmit={addPrayer}>
          <input
            className="form-control"
            type="text"
            value={prayerDraft}
            maxLength={MAX_NAME}
            placeholder="e.g. Tahajjud"
            aria-label="Name of a salah to add"
            onChange={(event) => setPrayerDraft(event.target.value)}
            disabled={closed || prayerFull}
          />
          <button
            type="submit"
            className="btn btn-primary btn-sm"
            disabled={closed || prayerFull || !prayerDraft.trim()}
          >
            <span className="material-symbols-rounded" aria-hidden="true">add</span>
            Add
          </button>
        </form>
        )}
      </section>

      <section>
        <div className="form-section-title">Logging values</div>
        <p className="form-section-hint">
          The four standard values keep their meaning, and every prayer you log
          is counted in your stats. The note says only whether a value counts as
          on time.
        </p>

        <div className="salah-settings-list">
          {lockedValues.map((option) => (
            <div className="salah-settings-row" key={option.value}>
              <span className="salah-settings-icon material-symbols-rounded" aria-hidden="true">lock</span>
              <span className="salah-settings-name">{option.label}</span>
              <span className="salah-settings-tail">
                <span className="salah-settings-note">{LOCKED_VALUE_NOTES[option.value] || 'Standard'}</span>
                <span className="salah-settings-end" aria-hidden="true" />
              </span>
            </div>
          ))}

          {customValues.map((option, index) => (
            editingOption && editingOption.index === index ? (
              <form className="salah-settings-row salah-settings-row-edit" key={`edit-${index}`} onSubmit={saveOption}>
                <input
                  className="form-control"
                  type="text"
                  value={editingOption.label}
                  maxLength={MAX_NAME}
                  aria-label="Value name"
                  onChange={(event) => setEditingOption({ ...editingOption, label: event.target.value })}
                  autoFocus
                />
                <label className="salah-settings-check">
                  <input
                    type="checkbox"
                    checked={editingOption.counts}
                    onChange={(event) => setEditingOption({ ...editingOption, counts: event.target.checked })}
                  />
                  Counts as on time
                </label>
                <span className="salah-settings-actions">
                  <button type="submit" className="btn btn-primary btn-sm" disabled={Boolean(busy) || !editingOption.label.trim()}>
                    Save
                  </button>
                  <button type="button" className="btn btn-outline btn-sm" disabled={Boolean(busy)} onClick={() => setEditingOption(null)}>
                    Cancel
                  </button>
                </span>
              </form>
            ) : (
              <div className="salah-settings-row" key={option.value}>
                <span className="salah-settings-icon material-symbols-rounded" aria-hidden="true">edit_note</span>
                <span className="salah-settings-name">{option.label}</span>
                <span className="salah-settings-tail">
                  <span className="salah-settings-note">
                    {option.counts === false ? 'Not on time' : 'On time'}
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
                      Edit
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
                      Remove
                    </button>
                  </OptionsMenu>
                </span>
              </div>
            )
          ))}
        </div>

        {valueLimit === 0 ? (
          <p className="salah-settings-limit">
            Only the four standard values are available right now.
          </p>
        ) : valueFull ? (
          <p className="salah-settings-limit">
            You have reached the limit of {valueLimit} custom values.
            {' '}Remove one to add another.
          </p>
        ) : null}

        {valueLimit !== 0 && (
        <form className="salah-settings-add" onSubmit={addOption}>
          <input
            className="form-control"
            type="text"
            value={optionDraft.label}
            maxLength={MAX_NAME}
            placeholder="e.g. Prayed alone"
            aria-label="Name of a logging value to add"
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
            Counts as on time
          </label>
          <button
            type="submit"
            className="btn btn-primary btn-sm"
            disabled={closed || valueFull || !optionDraft.label.trim()}
          >
            <span className="material-symbols-rounded" aria-hidden="true">add</span>
            Add
          </button>
        </form>
        )}
      </section>
    </div>
  );
}
