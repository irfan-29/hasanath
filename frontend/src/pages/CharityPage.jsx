import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { charity as api, ApiError } from '../services/api';
import { useConfirm } from '../components/ConfirmProvider';
import { useToast } from '../components/ToastProvider';
import { useSession } from '../hooks/useSession.jsx';
import Loader from '../components/Loader';
import DateField from '../components/DateField';
import FormSelect from '../components/FormSelect';
import { localDateKey } from '../utils/date';

// Amounts are currency-neutral on purpose: a user tells us "what a target
// means", not which bank it clears in. 1 decimal is enough for reports without
// floating point noise.
const money = (value) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1 }).format(Number(value) || 0);

// Zakat figures keep two decimals: 2.5% of an amount rarely lands on a whole
// number, and the saved target should read back exactly as calculated.
const money2 = (value) => new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(Number(value) || 0);

// Kept in step with api/services/userData.js. The preview below uses it; the
// server works the figure out again before anything is saved.
const ZAKAT_RATE = 0.025;

const round2 = (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100;

function blankZakatDraft() {
  return {
    assets: [{ label: '', amount: '' }],
    liabilities: [{ label: '', amount: '' }],
    nisab: ''
  };
}

// Reopen the calculator with what was saved last time, so a new purchase is
// one changed line rather than a form filled from scratch.
function zakatDraftFrom(charity) {
  const stored = charity && charity.zakat;
  if (!stored) return blankZakatDraft();
  const rows = (lines) => {
    const filled = (lines || []).map((line) => ({
      label: line.label || '',
      amount: String(line.amount ?? '')
    }));
    return filled.length ? filled : [{ label: '', amount: '' }];
  };
  return {
    assets: rows(stored.assets),
    liabilities: rows(stored.liabilities),
    nisab: stored.nisab ? String(stored.nisab) : ''
  };
}

function zakatTotals(draft) {
  const sum = (rows) => round2((rows || []).reduce((total, row) => total + (Number(row.amount) || 0), 0));
  const totalAssets = sum(draft.assets);
  const totalLiabilities = sum(draft.liabilities);
  const net = round2(Math.max(totalAssets - totalLiabilities, 0));
  const nisab = Number(draft.nisab) > 0 ? round2(draft.nisab) : 0;
  const belowNisab = nisab > 0 && net < nisab;
  return {
    totalAssets,
    totalLiabilities,
    net,
    nisab,
    belowNisab,
    due: net > 0 && !belowNisab ? round2(net * ZAKAT_RATE) : 0
  };
}

function ZakatLines({ title, hint, kind, rows, onRowChange, onAddRow, onRemoveRow }) {
  return (
    <section className="charity-zakat-block" aria-labelledby={`zakat_${kind}`}>
      <div className="charity-zakat-block-head">
        <div>
          <h4 id={`zakat_${kind}`}>{title}</h4>
          <p>{hint}</p>
        </div>
        <button
          type="button"
          className="btn btn-outline charity-zakat-add"
          onClick={() => onAddRow(kind)}
        >
          <span className="material-symbols-rounded" aria-hidden="true">add</span>
          Add
        </button>
      </div>
      {rows.length > 0 && (
        <div className="charity-zakat-rows">
          {rows.map((row, index) => (
            <div className="charity-zakat-row" key={`${kind}-${index}`}>
              <input
                className="form-control"
                value={row.label}
                placeholder={kind === 'assets' ? 'Cash, gold, investments…' : 'Debts, bills due…'}
                aria-label={`${title} item ${index + 1} name`}
                onChange={(e) => onRowChange(kind, index, { label: e.target.value })}
              />
              <input
                className="form-control"
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                value={row.amount}
                placeholder="0"
                aria-label={`${title} item ${index + 1} amount`}
                onChange={(e) => onRowChange(kind, index, { amount: e.target.value })}
              />
              <button
                type="button"
                className="fav-btn is-danger"
                aria-label={`Remove ${title} item ${index + 1}`}
                title="Remove"
                onClick={() => onRemoveRow(kind, index)}
              >
                <span className="material-symbols-rounded">delete</span>
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function ZakatCalculator({
  draft,
  totals,
  onChange,
  onRowChange,
  onAddRow,
  onRemoveRow,
  onSave,
  onCancel,
  saving,
  hasExisting
}) {
  return (
    <div className="container1 charity-zakat">
      <div className="card-header">
        <h3>Zakat calculator</h3>
      </div>
      <p className="charity-zakat-intro">
        Zakat is 2.5% of the wealth you have held for a lunar year, once it is above the nisab.
        Enter what you own and what you owe. These figures stay private.
      </p>

      <ZakatLines
        title="What you own"
        hint="Cash and bank balances, gold and silver, investments, business stock, money owed to you."
        kind="assets"
        rows={draft.assets}
        onRowChange={onRowChange}
        onAddRow={onAddRow}
        onRemoveRow={onRemoveRow}
      />

      <ZakatLines
        title="What you owe"
        hint="Debts and bills that are due now. Do not include a full mortgage or rent for years ahead."
        kind="liabilities"
        rows={draft.liabilities}
        onRowChange={onRowChange}
        onAddRow={onAddRow}
        onRemoveRow={onRemoveRow}
      />

      <div className="charity-zakat-nisab">
        <div className="form-floating">
          <input
            className="form-control"
            type="number"
            min="0"
            step="0.01"
            inputMode="decimal"
            value={draft.nisab}
            placeholder="e.g. 450000"
            onChange={(e) => onChange({ nisab: e.target.value })}
          />
          <label>Nisab (optional)</label>
        </div>
        <p className="charity-zakat-hint">
          The nisab is the value of 85 g of gold or 595 g of silver at today’s price.
          Leave it blank to calculate on the net amount.
        </p>
      </div>

      <div className="charity-zakat-summary">
        <div className="charity-zakat-stat">
          <span>Assets</span>
          <strong>{money2(totals.totalAssets)}</strong>
        </div>
        <div className="charity-zakat-stat">
          <span>Debts</span>
          <strong>{money2(totals.totalLiabilities)}</strong>
        </div>
        <div className="charity-zakat-stat">
          <span>Net wealth</span>
          <strong>{money2(totals.net)}</strong>
        </div>
        <div className="charity-zakat-stat is-due">
          <span>Zakat due (2.5%)</span>
          <strong>{money2(totals.due)}</strong>
        </div>
      </div>

      {totals.belowNisab && (
        <p className="charity-zakat-callout">
          Your net wealth is below the nisab, so no zakat is due.
        </p>
      )}

      <div className="new-task charity-editor-actions">
        <button
          type="button"
          className="btn btn-primary"
          onClick={onSave}
          disabled={saving || totals.totalAssets <= 0 || totals.due <= 0}
        >
          {saving ? 'Saving…' : hasExisting ? 'Update Zakat charity' : 'Add as charity'}
        </button>
        <button type="button" className="btn btn-outline" onClick={onCancel}>Cancel</button>
      </div>
      {hasExisting && (
        <p className="charity-zakat-hint">
          Your existing Zakat charity keeps its donations and takes the new target.
        </p>
      )}
    </div>
  );
}

function CharityProgress({ value }) {
  const percent = Math.min(Number(value.progress?.percent) || 0, 100);
  const reached = percent >= 100;

  return (
    <div className="charity-progress" aria-hidden="true">
      <div className="charity-progress-track">
        <div
          className={`charity-progress-fill${reached ? ' is-complete' : ''}`}
          style={{ width: `${percent}%` }}
        />
      </div>
      <span className="charity-progress-value">{Math.round(percent)}%</span>
    </div>
  );
}

function CharityCard({ charity, onDonate, onEdit, onDelete, onRecalculate, donationOpen, donation, date, onDonationChange, onDonationSave, saving, canDelete, donationIndex, onDonationEdit, onDonationDelete, onDonationClose }) {
  const reached = charity.progress.percent >= 100;
  const isZakat = charity.kind === 'zakat';
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);
  const menuButtonRef = useRef(null);
  const menuId = `charity_more_${charity.id}`;

  // Same behaviour as a post's options menu: a tap outside or Escape closes
  // it, and Escape puts focus back on the button that opened it.
  useEffect(() => {
    if (!menuOpen) return undefined;
    const closeOutside = (event) => {
      if (!menuRef.current?.contains(event.target)) setMenuOpen(false);
    };
    const onKey = (event) => {
      if (event.key === 'Escape') {
        setMenuOpen(false);
        menuButtonRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  return (
    <article className={`container1 charity-card${reached ? ' is-complete' : ''}`} aria-labelledby={`charity_${charity.id}`}>
      <div className="charity-card-head">
        <div className="charity-card-title-block">
          <span className="charity-card-eyebrow">
            {isZakat
              ? `Zakat · yearly target · ${money(charity.targetAmount)}`
              : `${charity.progress.reference || charity.period} target · ${money(charity.targetAmount)}`}
          </span>
          <h3 id={`charity_${charity.id}`} className="charity-card-title">{charity.name}</h3>
        </div>
        <div className="charity-more" ref={menuRef}>
          <button
            ref={menuButtonRef}
            type="button"
            className={`charity-more-btn${menuOpen ? ' is-open' : ''}`}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-controls={menuOpen ? menuId : undefined}
            title="More options"
            aria-label={`More options for ${charity.name}`}
            onClick={() => setMenuOpen((open) => !open)}
          >
            <span className="material-symbols-rounded" aria-hidden="true">more_vert</span>
          </button>
          {menuOpen && (
            <div className="charity-more-menu" id={menuId} role="menu" aria-label={`Options for ${charity.name}`}>
              {isZakat ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    onRecalculate(charity);
                  }}
                >
                  <span className="material-symbols-rounded" aria-hidden="true">calculate</span>
                  Recalculate Zakat
                </button>
              ) : (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    onEdit(charity.id);
                  }}
                >
                  <span className="material-symbols-rounded" aria-hidden="true">edit</span>
                  Edit charity
                </button>
              )}
              {canDelete && (
                <button
                  type="button"
                  role="menuitem"
                  className="is-danger"
                  onClick={() => {
                    setMenuOpen(false);
                    onDelete(charity.id);
                  }}
                >
                  <span className="material-symbols-rounded" aria-hidden="true">delete</span>
                  Delete charity
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="charity-card-body">
        <div className="charity-card-summary">
          <div className="charity-stats-row">
            <div className="charity-stat">
              <span>Given</span>
              <strong>{money(charity.progress.donated)}</strong>
            </div>
            <div className="charity-stat">
              <span>Remaining</span>
              <strong>{money(charity.progress.remaining)}</strong>
            </div>
            <div className="charity-stat">
              <span>Lifetime</span>
              <strong>{money(charity.lifeTime.given)}</strong>
            </div>
          </div>
          <div className="charity-card-summary-actions">
            {reached && <span className="charity-target-badge">Target hit</span>}
            <button
              type="button"
              className="btn btn-outline charity-donate-btn"
              onClick={() => onDonate(charity.id)}
            >
              <span className="material-symbols-rounded" aria-hidden="true">add</span>
              Add donation
            </button>
          </div>
        </div>
        <CharityProgress value={charity} />
        {isZakat && charity.zakat && (
          <p className="charity-zakat-meta">
            {money2(charity.zakat.net)} net wealth · {charity.zakat.rate || 2.5}%
            {charity.zakat.calculatedAt && ` · calculated ${new Date(charity.zakat.calculatedAt).toLocaleDateString([], { dateStyle: 'medium' })}`}
          </p>
        )}
      </div>

      {donationOpen === charity.id && (
        <div className="charity-donation-panel">
          <div className="salah-form-grid">
            <div className="form-floating">
              <input
                className="form-control"
                type="number"
                min="0.01"
                step="0.01"
                value={donation.amount}
                placeholder="100"
                onChange={(e) => onDonationChange({ amount: e.target.value })}
              />
              <label>Amount</label>
            </div>
            <DateField id={`donate-date_${charity.id}`} label="Date" value={donation.date} onChange={(next) => onDonationChange({ date: next })} />
            <div className="form-floating">
              <input
                className="form-control"
                value={donation.note}
                placeholder="After Jumu'ah"
                onChange={(e) => onDonationChange({ note: e.target.value })}
              />
              <label>Note (optional)</label>
            </div>
          </div>
          <div className="new-task">
            <button type="button" className="btn btn-primary" onClick={() => onDonationSave(charity.id)} disabled={saving}>
              {donationIndex != null ? (saving ? 'Saving…' : 'Save changes') : (saving ? 'Saving…' : 'Save donation')}
            </button>
            <button type="button" className="btn btn-outline" onClick={onDonationClose}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {charity.donations.length > 0 && (
        <div className="charity-donations">
          <div className="charity-donations-head">
            <span className="charity-donations-title">Recent donations</span>
            <span className="charity-donations-total">Lifetime {money(charity.lifeTime.given)}</span>
          </div>
          <ul className="charity-donation-list">
            {/* Each row keeps its position in the stored list (entry.idx) - the
                edit / delete calls target that index. */}
            {charity.donations.map((entry, idx) => ({ ...entry, idx })).slice(-5).reverse().map((entry) => (
              <li key={`${entry.date}-${entry.idx}`}>
                <span className="charity-donation-date">{entry.date}</span>
                <span className="charity-donation-amount">{money(entry.amount)}</span>
                {entry.note && <span className="charity-donation-note">{entry.note}</span>}
                <span className="charity-donation-actions">
                  <button
                    type="button"
                    className="fav-btn"
                    aria-label={`Edit donation of ${money(entry.amount)} on ${entry.date}`}
                    title="Edit donation"
                    onClick={() => onDonationEdit(charity.id, entry.idx, entry)}
                  >
                    <span className="material-symbols-rounded">edit</span>
                  </button>
                  <button
                    type="button"
                    className="fav-btn is-danger"
                    aria-label={`Delete donation of ${money(entry.amount)} on ${entry.date}`}
                    title="Delete donation"
                    onClick={() => onDonationDelete(charity.id, entry.idx)}
                  >
                    <span className="material-symbols-rounded">delete</span>
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </article>
  );
}

export default function CharityPage() {
  const { isLoggedIn } = useSession();
  const ask = useConfirm();
  const toast = useToast();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null); // "__new__" or a charity id.
  const [draft, setDraft] = useState({ name: '', targetAmount: '', period: 'monthly' });
  const [donationOpen, setDonationOpen] = useState(null);
  const [donation, setDonation] = useState({ amount: '', date: localDateKey(), note: '' });
  // When set, the open donation panel edits that row (its index in the
  // charity's stored list) instead of adding a new one.
  const [donationIndex, setDonationIndex] = useState(null);
  const [saving, setSaving] = useState(false);
  // The Zakat calculator panel and its unsaved rows. Kept apart from the
  // ordinary charity editor so opening one closes the other cleanly.
  const [zakatOpen, setZakatOpen] = useState(false);
  const [zakatDraft, setZakatDraft] = useState(blankZakatDraft);
  const [zakatSaving, setZakatSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const payload = await api.list();
      setData(payload);
      setError('');
    } catch (err) {
      setError('Could not load your charity targets.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { if (isLoggedIn) load(); }, [isLoggedIn, load]);

  const openEditor = (charity) => {
    setDraft({
      name: charity?.name || '',
      targetAmount: charity?.targetAmount ? String(charity.targetAmount) : '',
      period: charity?.period || 'monthly'
    });
    setEditing(charity ? String(charity.id) : '__new__');
    setZakatOpen(false);
    setError('');
  };

  const closeEditor = () => {
    setEditing(null);
    setDraft({ name: '', targetAmount: '', period: 'monthly' });
  };

  async function submitEditor() {
    if (!draft.name.trim() || !Number(draft.targetAmount)) return;
    setSaving(true);
    setError('');
    try {
      const payload = {
        name: draft.name.trim(),
        targetAmount: Number(draft.targetAmount),
        period: draft.period
      };
      if (editing === '__new__') await api.create(payload);
      else await api.update(editing, payload);
      closeEditor();
      await load();
      toast(editing === '__new__' ? 'Charity added' : 'Charity updated');
    } catch (err) {
      if (err instanceof ApiError && err.body?.error === 'duplicate') {
        setError('You already have a charity with that name.');
      } else {
        setError('Could not save that charity target.');
      }
    } finally {
      setSaving(false);
    }
  }

  async function saveDonation(charityId) {
    if (!Number(donation.amount)) return;
    setSaving(true);
    setError('');
    try {
      const payload = {
        amount: Number(donation.amount),
        date: donation.date,
        note: donation.note || ''
      };
      if (donationIndex != null) await api.updateDonation(charityId, donationIndex, payload);
      else await api.donate(charityId, payload);
      closeDonation();
      await load();
      toast(donationIndex != null ? 'Donation updated' : 'Donation added');
    } catch (err) {
      setError('Could not save that donation.');
    } finally {
      setSaving(false);
    }
  }

  const closeDonation = () => {
    setDonationOpen(null);
    setDonationIndex(null);
    setDonation({ amount: '', date: localDateKey(), note: '' });
  };

  // Pencil on a donation row: open the same panel, prefilled with the row.
  function editDonationRow(charityId, index, entry) {
    setDonationOpen(charityId);
    setDonationIndex(index);
    setDonation({ amount: String(entry.amount), date: entry.date, note: entry.note || '' });
  }

  async function deleteDonationRow(charityId, index) {
    const ok = await ask({
      title: 'Delete this donation?',
      message: 'It is removed from the charity totals.',
      confirmLabel: 'Delete',
      danger: true
    });
    if (!ok) return;
    try {
      await api.removeDonation(charityId, index);
      if (donationOpen === charityId && donationIndex === index) closeDonation();
      await load();
      toast('Donation deleted', { kind: 'delete' });
    } catch (err) {
      setError('Could not delete that donation.');
    }
  }

  async function deleteCharity(charityId) {
    const ok = await ask({
      title: 'Delete this charity?',
      message: 'Its donation history goes with it. This cannot be undone.',
      confirmLabel: 'Delete',
      danger: true
    });
    if (!ok) return;
    try {
      await api.remove(charityId);
      await load();
      toast('Charity deleted', { kind: 'delete' });
    } catch (err) {
      setError('Could not delete that charity.');
    }
  }

  // Opens on the saved Zakat entries when there are any, so recalculating
  // after a purchase starts from what was counted last time.
  function openZakat(zakatCharity) {
    setZakatDraft(zakatDraftFrom(zakatCharity));
    setZakatOpen(true);
    setEditing(null);
    setDonationOpen(null);
    setDonationIndex(null);
    setError('');
  }

  function closeZakat() {
    setZakatOpen(false);
    setZakatDraft(blankZakatDraft());
  }

  function updateZakatRow(kind, index, patch) {
    setZakatDraft((current) => ({
      ...current,
      [kind]: current[kind].map((row, i) => (i === index ? { ...row, ...patch } : row))
    }));
  }

  function addZakatRow(kind) {
    setZakatDraft((current) => ({
      ...current,
      [kind]: [...current[kind], { label: '', amount: '' }]
    }));
  }

  function removeZakatRow(kind, index) {
    setZakatDraft((current) => ({
      ...current,
      [kind]: current[kind].filter((_, i) => i !== index)
    }));
  }

  async function saveZakat() {
    const totals = zakatTotals(zakatDraft);
    if (totals.totalAssets <= 0) {
      setError('Add at least one amount under what you own.');
      return;
    }
    if (totals.due <= 0) {
      setError(totals.belowNisab
        ? 'Your net wealth is below the nisab, so no zakat is due.'
        : 'There is no zakat to save yet.');
      return;
    }

    setZakatSaving(true);
    setError('');
    try {
      const lines = (rows) => rows
        .filter((row) => Number(row.amount) > 0)
        .map((row) => ({ label: row.label, amount: Number(row.amount) }));
      const result = await api.saveZakat({
        assets: lines(zakatDraft.assets),
        liabilities: lines(zakatDraft.liabilities),
        nisab: Number(zakatDraft.nisab) > 0 ? Number(zakatDraft.nisab) : 0
      });
      closeZakat();
      await load();
      toast(result?.created ? 'Zakat added as a charity' : 'Zakat charity updated');
    } catch (err) {
      if (err instanceof ApiError && err.body?.error === 'limit-reached') {
        setError(err.body.max === 0
          ? 'New charity targets are closed.'
          : `You can keep ${err.body.max} charities. Delete one before adding Zakat.`);
      } else if (err instanceof ApiError && err.body?.error === 'no-zakat') {
        setError(err.body.belowNisab
          ? 'Your net wealth is below the nisab, so no zakat is due.'
          : 'There is no zakat to save yet.');
      } else {
        setError('Could not save the Zakat calculation.');
      }
    } finally {
      setZakatSaving(false);
    }
  }

  if (isLoggedIn === null) {
    return (
      <>
        <div className="page-header"><h1>Charity</h1><p>Set goals and track your giving</p></div>
        <Loader variant="page" label="Loading charity" />
      </>
    );
  }

  if (!isLoggedIn) {
    return (
      <>
        <div className="page-header"><h1>Charity</h1><p>Set goals and track your giving</p></div>
        <div className="gate-notice">
          <span className="gate-icon material-symbols-rounded" aria-hidden="true">lock</span>
          <div className="gate-body">
            <h2 className="gate-title">Sign in to track charity</h2>
            <p className="gate-text">
              Charity targets and giving history are private, so they need an account.
              Everything else stays open.
            </p>
            <div className="gate-actions">
              <a href="/login" className="btn btn-primary">Sign in to continue</a>
              <a href="/register" className="btn btn-outline">Create account</a>
            </div>
          </div>
        </div>
      </>
    );
  }

  const charities = data?.charities || [];
  const maxCharities = data?.maxCharities ?? null;
  const atLimit = maxCharities !== null && charities.length >= maxCharities;
  const zakatCharity = charities.find((charity) => charity.kind === 'zakat');
  const zakat = zakatTotals(zakatDraft);
  const periods = data?.periods || [
    { id: 'daily', label: 'Daily' }, { id: 'weekly', label: 'Weekly' },
    { id: 'monthly', label: 'Monthly' }, { id: 'yearly', label: 'Yearly' }
  ];

  return (
    <>
      <div className="page-header charity-page-header page-header-with-action">
        <div>
          <h1>Charity</h1>
          <p>Set recurring targets, work out your Zakat and record every donation</p>
        </div>
        <div className="charity-header-actions">
          <Link className="btn btn-outline" to="/stats">View stats</Link>
          <button type="button" className="btn btn-outline" onClick={() => openZakat(zakatCharity)}>
            Zakat calculator
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => openEditor(null)}
            disabled={atLimit}
            title={atLimit
              ? (maxCharities === 0 ? 'New charity targets are closed.' : `You can track up to ${maxCharities} charities. Delete one first.`)
              : undefined}
          >
            Add charity
          </button>
        </div>
      </div>

      {maxCharities !== null && (
        <p className="charity-cap-note">
          {maxCharities === 0
            ? 'New charity targets are closed.'
            : `${charities.length} of ${maxCharities} charity targets used.${atLimit ? ' Delete one before adding another.' : ''}`}
        </p>
      )}

      {error && <div className="auth-alert"><span className="material-symbols-rounded">error</span>{error}</div>}

      {zakatOpen && (
        <ZakatCalculator
          draft={zakatDraft}
          totals={zakat}
          hasExisting={Boolean(zakatCharity)}
          saving={zakatSaving}
          onChange={(patch) => setZakatDraft((current) => ({ ...current, ...patch }))}
          onRowChange={updateZakatRow}
          onAddRow={addZakatRow}
          onRemoveRow={removeZakatRow}
          onSave={saveZakat}
          onCancel={closeZakat}
        />
      )}

      {editing && (
        <div className="container1 charity-editor">
          <div className="card-header">
            <h3>{editing === '__new__' ? 'New charity' : 'Edit charity target'}</h3>
          </div>
          <div className="salah-form-grid">
            <div className="form-floating">
              <input
                className="form-control"
                value={draft.name}
                placeholder="Zakat al-Fitr"
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
              <label>Charity name</label>
            </div>
            <div className="form-floating">
              <input
                className="form-control"
                type="number"
                min="0.01"
                step="0.01"
                value={draft.targetAmount}
                placeholder="500"
                onChange={(e) => setDraft({ ...draft, targetAmount: e.target.value })}
              />
              <label>Target amount</label>
            </div>
            <FormSelect
              id="charity-period"
              label="Target period"
              value={draft.period}
              onChange={(value) => setDraft({ ...draft, period: value })}
              options={periods.map((p) => ({ value: p.id, label: p.label }))}
            />
          </div>
          <div className="new-task charity-editor-actions">
            <button type="button" className="btn btn-primary" onClick={submitEditor} disabled={saving}>
              {editing === '__new__' ? 'Add charity' : 'Save target'}
            </button>
            <button type="button" className="btn btn-outline" onClick={closeEditor}>Cancel</button>
          </div>
        </div>
      )}

      {loading ? (
        <Loader variant="inline" label="Loading charity" />
      ) : charities.length === 0 ? (
        <div className="container1 charity-empty">
          <span className="material-symbols-rounded" aria-hidden="true">volunteer_activism</span>
          <h2>No charity targets yet</h2>
          <p>Create one above, or work out what you owe with the Zakat calculator. You can choose whether a target resets daily, weekly, monthly or yearly, then keep a running total.</p>
        </div>
      ) : (
        <div className="charity-list">
          {charities.map((charity) => (
            <CharityCard
              key={charity.id}
              charity={charity}
              canDelete
              donationOpen={donationOpen}
              donation={donation}
              saving={saving}
              onDonate={(id) => {
                if (id === donationOpen && donationIndex == null) closeDonation();
                else {
                  setDonationOpen(id);
                  setDonationIndex(null);
                  setDonation({ amount: '', date: localDateKey(), note: '' });
                }
              }}
              onEdit={() => openEditor(charities.find((item) => item.id === charity.id))}
              onRecalculate={openZakat}
              onDelete={deleteCharity}
              donationIndex={donationIndex}
              onDonationEdit={editDonationRow}
              onDonationDelete={deleteDonationRow}
              onDonationClose={closeDonation}
              onDonationChange={(patch) => setDonation((next) => ({ ...next, ...patch }))}
              onDonationSave={saveDonation}
            />
          ))}
        </div>
      )}
    </>
  );
}
