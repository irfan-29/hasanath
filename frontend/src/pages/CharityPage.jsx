import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { charity as api, ApiError } from '../services/api';
import { useConfirm } from '../components/ConfirmProvider';
import { useToast, useErrorToast } from '../components/ToastProvider';
import { useSession } from '../hooks/useSession.jsx';
import Loader from '../components/Loader';
import DateField from '../components/DateField';
import FormSelect from '../components/FormSelect';
import { localDateKey } from '../utils/date';
import { t, dirIcon, tx, tn, locale } from '../i18n';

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

// Kept in step with remainingPeriods() in api/services/userData.js: how many
// day / week / month windows are left in the year, counting the current one.
// The server works this out again before saving; this is only the preview.
function periodsLeftInYear(period, today = new Date()) {
  if (period === 'yearly') return 1;
  if (period === 'monthly') return Math.max(12 - today.getMonth(), 1);
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const yearEnd = new Date(today.getFullYear(), 11, 31);
  if (period === 'weekly') {
    const weekday = (today.getDay() + 6) % 7;
    const weekStart = new Date(startOfToday);
    weekStart.setDate(weekStart.getDate() - weekday);
    const days = Math.round((yearEnd - weekStart) / 86400000) + 1;
    return Math.max(Math.ceil(days / 7), 1);
  }
  const days = Math.round((yearEnd - startOfToday) / 86400000) + 1;
  return Math.max(days, 1);
}

const PERIOD_NOUNS = { daily: ['day', 'days'], weekly: ['week', 'weeks'], monthly: ['month', 'months'], yearly: ['year', 'years'] };
const periodNoun = (period, count = 1) => (PERIOD_NOUNS[period] || ['period', 'periods'])[count === 1 ? 0 : 1];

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
          {t('Add')}
        </button>
      </div>
      {rows.length > 0 && (
        <div className="charity-zakat-rows">
          {rows.map((row, index) => (
            <div className="charity-zakat-row" key={`${kind}-${index}`}>
              <input
                className="form-control"
                value={row.label}
                placeholder={kind === 'assets' ? t('Cash, gold, investments…') : t('Debts, bills due…')}
                aria-label={t('{title} item {index} name', { title, index: index + 1 })}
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
                aria-label={t('{title} item {index} amount', { title, index: index + 1 })}
                onChange={(e) => onRowChange(kind, index, { amount: e.target.value })}
              />
              <button
                type="button"
                className="fav-btn is-danger"
                aria-label={t('Remove {title} item {index}', { title, index: index + 1 })}
                title={t('Remove')}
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
        <h3>{t('Zakat calculator')}</h3>
      </div>
      <p className="charity-zakat-intro">
        {t('Zakat is 2.5% of the wealth you have held for a lunar year, once it is above the nisab. Enter what you own and what you owe. These figures stay private.')}
      </p>

      <ZakatLines
        title={t('What you own')}
        hint={t('Cash and bank balances, gold and silver, investments, business stock, money owed to you.')}
        kind="assets"
        rows={draft.assets}
        onRowChange={onRowChange}
        onAddRow={onAddRow}
        onRemoveRow={onRemoveRow}
      />

      <ZakatLines
        title={t('What you owe')}
        hint={t('Debts and bills that are due now. Do not include a full mortgage or rent for years ahead.')}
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
          <label>{t('Nisab (optional)')}</label>
        </div>
        <p className="charity-zakat-hint">
          {t('The nisab is the value of 85 g of gold or 595 g of silver at today’s price. Leave it blank to calculate on the net amount.')}
        </p>
      </div>

      <div className="charity-zakat-summary">
        <div className="charity-zakat-stat">
          <span>{t('Assets')}</span>
          <strong>{money2(totals.totalAssets)}</strong>
        </div>
        <div className="charity-zakat-stat">
          <span>{t('Debts')}</span>
          <strong>{money2(totals.totalLiabilities)}</strong>
        </div>
        <div className="charity-zakat-stat">
          <span>{t('Net wealth')}</span>
          <strong>{money2(totals.net)}</strong>
        </div>
        <div className="charity-zakat-stat is-due">
          <span>{t('Zakat due (2.5%)')}</span>
          <strong>{money2(totals.due)}</strong>
        </div>
      </div>

      {totals.belowNisab && (
        <p className="charity-zakat-callout">
          {t('Your net wealth is below the nisab, so no zakat is due.')}
        </p>
      )}

      <div className="new-task charity-editor-actions">
        <button
          type="button"
          className="btn btn-primary"
          onClick={onSave}
          disabled={saving || totals.totalAssets <= 0 || totals.due <= 0}
        >
          <span className="material-symbols-rounded" aria-hidden="true">check</span>
          {saving ? t('Saving…') : hasExisting ? t('Update Zakat charity') : t('Add as charity')}
        </button>
        <button type="button" className="btn btn-outline" onClick={onCancel}>{t('Cancel')}</button>
      </div>
      {hasExisting && (
        <p className="charity-zakat-hint">
          {t('Your existing Zakat charity keeps its donations and takes the new target.')}
        </p>
      )}
    </div>
  );
}

function ZakatSplitPanel({ charity, period, periods, onChange, onSave, onCancel, onStop, saving }) {
  const zakat = charity.zakat || {};
  const remaining = Number(zakat.remaining) || 0;
  const given = Number(zakat.givenThisYear) || 0;
  const due = Number(zakat.due) || 0;
  const hasSplit = Boolean(zakat.split);
  const periodsLeft = periodsLeftInYear(period);
  const perPeriod = periodsLeft > 0 ? round2(remaining / periodsLeft) : 0;

  return (
    <div className="charity-split-panel">
      <p className="charity-split-intro">
        {given > 0
          ? t('{money2} of {money22} is already given this year.', { money2: money2(given), money22: money2(due) })
          : t('Nothing has been given towards this year’s {money2} yet.', { money2: money2(due) })}
        {remaining > 0
          ? ` ${t('The remaining {amount} can be spread over what is left of the year.', { amount: money2(remaining) })}`
          : ` ${t('Nothing is left to split — this year’s Zakat is complete.')}`}
      </p>

      {remaining > 0 && given <= 0 && (
        <p className="charity-split-hint">
          {t('Already paid part of it? Record that with Add donation first — what you have given is taken off the amount before it is split.')}
        </p>
      )}

      {remaining > 0 && (
        <>
          <div className="salah-form-grid">
            <FormSelect
              id={`zakat-split-period_${charity.id}`}
              label={t('Give the rest')}
              value={period}
              onChange={onChange}
              options={periods.map((p) => ({ value: p.id, label: p.label }))}
            />
          </div>
          <div className="charity-split-summary">
            <div className="charity-split-stat">
              <span>{t('Remaining')}</span>
              <strong>{money2(remaining)}</strong>
            </div>
            <div className="charity-split-stat">
              <span>{tx('{periodNoun} left', {
  periodNoun: periodNoun(period, 2),
})}</span>
              <strong>{periodsLeft}</strong>
            </div>
            <div className="charity-split-stat is-due">
              <span>{tx('Per {periodNoun}', {
  periodNoun: periodNoun(period),
})}</span>
              <strong>{money2(perPeriod)}</strong>
            </div>
          </div>
        </>
      )}

      <div className="new-task charity-editor-actions">
        {remaining > 0 && (
          <button type="button" className="btn btn-primary" onClick={onSave} disabled={saving}>
            <span className="material-symbols-rounded" aria-hidden="true">call_split</span>
            {saving ? t('Saving…') : hasSplit ? t('Update split') : t('Split remaining')}
          </button>
        )}
        <button type="button" className="btn btn-outline" onClick={onCancel}>{t('Cancel')}</button>
        {hasSplit && (
          <button type="button" className="btn btn-outline" onClick={onStop} disabled={saving}>
            <span className="material-symbols-rounded" aria-hidden="true">close</span>
            {t('Stop splitting')}
          </button>
        )}
      </div>
    </div>
  );
}

function MoveDonationsPanel({ charity, targets, target, onChange, onSave, onCancel, saving }) {
  const count = charity.lifeTime.donations;
  return (
    <div className="charity-move-panel">
      <p className="charity-move-intro">
        {tn(count, 'Move all {n} donation ({money}) to another charity. This target stays; only its giving history moves.', 'Move all {n} donations ({money}) to another charity. This target stays; only its giving history moves.', { money: money(charity.lifeTime.given) })}
      </p>
      <div className="salah-form-grid">
        <FormSelect
          id={`charity-move_${charity.id}`}
          label={t('Move to')}
          value={target}
          onChange={onChange}
          options={targets.map((item) => ({ value: item.id, label: item.name }))}
          placeholder={t('Choose a charity')}
        />
      </div>
      <div className="new-task charity-editor-actions">
        <button type="button" className="btn btn-primary" onClick={onSave} disabled={saving || !target}>
          <span className="material-symbols-rounded" aria-hidden="true">{dirIcon('arrow_forward')}</span>
          {saving ? t('Moving…') : t('Move donations')}
        </button>
        <button type="button" className="btn btn-outline" onClick={onCancel} disabled={saving}>
          {t('Cancel')}
        </button>
      </div>
    </div>
  );
}

function DeleteCharityDialog({ charity, targets, choice, onChange, onConfirm, onCancel, saving }) {
  const moving = choice.startsWith('move:');
  const confirmLabel = moving ? t('Move & delete') : choice === 'delete' ? t('Delete everything') : t('Delete charity');

  // The same Escape behaviour as the app's confirm dialog. The select itself
  // keeps keyboard focus; this only makes the dialog safe to dismiss.
  useEffect(() => {
    const onKey = (event) => {
      if (event.key === 'Escape' && !saving) onCancel();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onCancel, saving]);

  return (
    <div
      className="confirm-overlay"
      role="presentation"
      onClick={() => { if (!saving) onCancel(); }}
    >
      <div
        className="confirm-card charity-delete-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`delete-charity-title_${charity.id}`}
        onClick={(event) => event.stopPropagation()}
      >
        <h3 className="confirm-title" id={`delete-charity-title_${charity.id}`}>
          {tx('Delete “{name}”?', {
  name: charity.name,
})}
        </h3>
        <p className="confirm-message">
          {tn(charity.lifeTime.donations, 'This charity has {n} donation ({money}). Choose what happens to them before it is deleted.', 'This charity has {n} donations ({money}). Choose what happens to them before it is deleted.', { money: money(charity.lifeTime.given) })}
        </p>
        <div className="charity-delete-choice">
          <FormSelect
            id={`delete-charity-move_${charity.id}`}
            label={t('Donations')}
            value={choice}
            onChange={onChange}
            options={[
              ...targets.map((item) => ({ value: `move:${item.id}`, label: t('Move to {name}', { name: item.name }) })),
              { value: 'delete', label: t('Delete them with this charity') }
            ]}
            placeholder={t('Choose what to do')}
          />
        </div>
        <p className="charity-delete-note">{t('This cannot be undone.')}</p>
        <div className="confirm-actions">
          <button type="button" className="btn btn-outline" onClick={onCancel} disabled={saving} autoFocus>
            {t('Cancel')}
          </button>
          <button
            type="button"
            className="btn btn-danger"
            onClick={onConfirm}
            disabled={saving || !choice}
          >
            <span className="material-symbols-rounded" aria-hidden="true">delete</span>
            {saving ? t('Deleting…') : confirmLabel}
          </button>
        </div>
      </div>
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

function CharityCard({ charity, onDonate, onEdit, onDelete, onRecalculate, splitOpen, splitPeriod, periods, onSplitOpen, onSplitPeriodChange, onSplitSave, onSplitCancel, onSplitStop, splitSaving, moveOpen, moveTarget, moveTargets, onMoveOpen, onMoveTargetChange, onMoveSave, onMoveCancel, moveSaving, donationOpen, donation, date, onDonationChange, onDonationSave, saving, canDelete, donationIndex, onDonationEdit, onDonationDelete, onDonationClose }) {
  const reached = charity.progress.percent >= 100;
  const isZakat = charity.kind === 'zakat';
  const zakatPlan = isZakat && charity.zakat ? charity.zakat.split : null;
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
              ? t('Zakat · {period} target · {money}', { period: charity.period, money: money(charity.targetAmount) })
              : t('{reference} target · {money}', { reference: charity.progress.reference || charity.period, money: money(charity.targetAmount) })}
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
            title={t('More options')}
            aria-label={t('More options for {name}', { name: charity.name })}
            onClick={() => setMenuOpen((open) => !open)}
          >
            <span className="material-symbols-rounded" aria-hidden="true">more_vert</span>
          </button>
          {menuOpen && (
            <div className="charity-more-menu" id={menuId} role="menu" aria-label={t('Options for {name}', { name: charity.name })}>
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
                  {t('Recalculate Zakat')}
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
                  {t('Edit charity')}
                </button>
              )}
              {charity.donations.length > 0 && moveTargets.length > 0 && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    onMoveOpen(charity);
                  }}
                >
                  <span className="material-symbols-rounded" aria-hidden="true">{dirIcon('arrow_forward')}</span>
                  {t('Move donations')}
                </button>
              )}
              {canDelete && (
                <button
                  type="button"
                  role="menuitem"
                  className="is-danger"
                  onClick={() => {
                    setMenuOpen(false);
                    onDelete(charity);
                  }}
                >
                  <span className="material-symbols-rounded" aria-hidden="true">delete</span>
                  {t('Delete charity')}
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
              <span>{t('Given')}</span>
              <strong>{money(charity.progress.donated)}</strong>
            </div>
            <div className="charity-stat">
              <span>{t('Remaining')}</span>
              <strong>{money(charity.progress.remaining)}</strong>
            </div>
            <div className="charity-stat">
              <span>{t('Lifetime')}</span>
              <strong>{money(charity.lifeTime.given)}</strong>
            </div>
          </div>
          <div className="charity-card-summary-actions">
            {reached && <span className="charity-target-badge">{t('Target hit')}</span>}
            <button
              type="button"
              className="btn btn-outline charity-donate-btn"
              onClick={() => onDonate(charity.id)}
            >
              <span className="material-symbols-rounded" aria-hidden="true">add</span>
              {t('Add donation')}
            </button>
          </div>
        </div>
        <CharityProgress value={charity} />
        {isZakat && charity.zakat && (
          <p className="charity-zakat-meta">
            {tx('{money2} net wealth · {rate}%{calculatedAt}', {
              money2: money2(charity.zakat.net),
              rate: charity.zakat.rate || 2.5,
              calculatedAt: charity.zakat.calculatedAt && ` · calculated ${new Date(charity.zakat.calculatedAt).toLocaleDateString(locale([]), { dateStyle: 'medium' })}`,
            })}
          </p>
        )}
        {isZakat && charity.zakat && (
          <div className="charity-zakat-plan">
            <div className="charity-zakat-plan-copy">
              <span className="charity-zakat-plan-title">
                {tx('{money2} of {money22} given this year', {
                  money2: money2(charity.zakat.givenThisYear || 0),
                  money22: money2(charity.zakat.due || 0),
                })}
                {charity.zakat.remaining > 0 && (
                  <> · <strong>{money2(charity.zakat.remaining)} left</strong></>
                )}
              </span>
              <span className="charity-zakat-plan-sub">
                {charity.zakat.remaining <= 0
                  ? t('This year’s Zakat is complete.')
                  : zakatPlan
                    ? `${money2(zakatPlan.perPeriod)} a ${periodNoun(zakatPlan.period)}`
                    : t('Spread the rest over what is left of the year.')}
              </span>
            </div>
            {charity.zakat.remaining > 0 && (
              <button
                type="button"
                className="btn btn-outline charity-zakat-plan-btn"
                onClick={() => onSplitOpen(charity)}
              >
                <span className="material-symbols-rounded" aria-hidden="true">call_split</span>
                {zakatPlan ? t('Change split') : t('Split remaining')}
              </button>
            )}
          </div>
        )}
      </div>

      {splitOpen === charity.id && (
        <ZakatSplitPanel
          charity={charity}
          period={splitPeriod}
          periods={periods}
          onChange={onSplitPeriodChange}
          onSave={onSplitSave}
          onCancel={onSplitCancel}
          onStop={onSplitStop}
          saving={splitSaving}
        />
      )}

      {moveOpen === charity.id && (
        <MoveDonationsPanel
          charity={charity}
          targets={moveTargets}
          target={moveTarget}
          onChange={onMoveTargetChange}
          onSave={onMoveSave}
          onCancel={onMoveCancel}
          saving={moveSaving}
        />
      )}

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
              <label>{t('Amount')}</label>
            </div>
            <DateField id={`donate-date_${charity.id}`} label={t('Date')} value={donation.date} onChange={(next) => onDonationChange({ date: next })} />
            <div className="form-floating">
              <input
                className="form-control"
                value={donation.note}
                placeholder={t('After Jumu\'ah')}
                onChange={(e) => onDonationChange({ note: e.target.value })}
              />
              <label>{t('Note (optional)')}</label>
            </div>
          </div>
          <div className="new-task">
            <button type="button" className="btn btn-primary" onClick={() => onDonationSave(charity.id)} disabled={saving}>
              <span className="material-symbols-rounded" aria-hidden="true">check</span>
              {donationIndex != null ? (saving ? t('Saving…') : t('Save changes')) : (saving ? t('Saving…') : t('Save donation'))}
            </button>
            <button type="button" className="btn btn-outline" onClick={onDonationClose}>
              {t('Cancel')}
            </button>
          </div>
        </div>
      )}

      {charity.donations.length > 0 && (
        <div className="charity-donations">
          <div className="charity-donations-head">
            <span className="charity-donations-title">{t('Recent donations')}</span>
            <span className="charity-donations-total">{tx('Lifetime {money}', {
  money: money(charity.lifeTime.given),
})}</span>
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
                    aria-label={t('Edit donation of {money} on {date}', { money: money(entry.amount), date: entry.date })}
                    title={t('Edit donation')}
                    onClick={() => onDonationEdit(charity.id, entry.idx, entry)}
                  >
                    <span className="material-symbols-rounded">edit</span>
                  </button>
                  <button
                    type="button"
                    className="fav-btn is-danger"
                    aria-label={t('Delete donation of {money} on {date}', { money: money(entry.amount), date: entry.date })}
                    title={t('Delete donation')}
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
  // Targets that could not be loaded are said in the page. Anything a form
  // or a button could not do is a popup: the strip it used to be sat at the
  // top of the page, out of sight from a card further down.
  const [loadError, setLoadError] = useState('');
  const setError = useErrorToast();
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
  // The Zakat split panel: which card is open, and the period being previewed.
  const [splitOpen, setSplitOpen] = useState(null);
  const [splitPeriod, setSplitPeriod] = useState('monthly');
  const [splitSaving, setSplitSaving] = useState(false);
  // Moving a giving history to another charity, and the "delete this charity"
  // dialog that asks what to do with its donations first.
  const [moveOpen, setMoveOpen] = useState(null);
  const [moveTarget, setMoveTarget] = useState('');
  const [moveSaving, setMoveSaving] = useState(false);
  const [deleteDialog, setDeleteDialog] = useState(null);
  const [deleteChoice, setDeleteChoice] = useState('');
  const [deleteSaving, setDeleteSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const payload = await api.list();
      setData(payload);
      setLoadError('');
    } catch (err) {
      setLoadError(t('Could not load your charity targets.'));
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
    setSplitOpen(null);
    setMoveOpen(null);
    setDeleteDialog(null);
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
      toast(editing === '__new__' ? t('Charity added') : t('Charity updated'));
    } catch (err) {
      if (err instanceof ApiError && err.body?.error === 'duplicate') {
        setError(t('You already have a charity with that name.'));
      } else {
        setError(t('Could not save that charity target.'));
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
      toast(donationIndex != null ? t('Donation updated') : t('Donation added'));
    } catch (err) {
      setError(t('Could not save that donation.'));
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
      title: t('Delete this donation?'),
      message: t('It is removed from the charity totals.'),
      confirmLabel: t('Delete'),
      danger: true
    });
    if (!ok) return;
    try {
      await api.removeDonation(charityId, index);
      if (donationOpen === charityId && donationIndex === index) closeDonation();
      await load();
      toast(t('Donation deleted'), { kind: 'delete' });
    } catch (err) {
      setError(t('Could not delete that donation.'));
    }
  }

  async function deleteCharity(charity) {
    const others = charities.filter((item) => item.id !== charity.id);

    // Nothing to preserve: a plain confirm is enough. If there are donations
    // and somewhere to put them, the dialog below asks before removing them.
    if (charity.lifeTime.donations === 0 || others.length === 0) {
      const ok = await ask({
        title: t('Delete “{name}”?', { name: charity.name }),
        message: charity.lifeTime.donations > 0
          ? t('Its donation history goes with it. This cannot be undone.')
          : t('This cannot be undone.'),
        confirmLabel: t('Delete'),
        danger: true
      });
      if (!ok) return;
      await performDelete(charity.id, null);
      return;
    }

    setDeleteDialog(charity);
    setDeleteChoice('');
    setMoveOpen(null);
    setSplitOpen(null);
    setZakatOpen(false);
    setDonationOpen(null);
    setDonationIndex(null);
    setError('');
  }

  async function performDelete(charityId, moveToId) {
    setDeleteSaving(true);
    setError('');
    try {
      const result = await api.remove(charityId, moveToId);
      setDeleteDialog(null);
      setDeleteChoice('');
      setMoveOpen(null);
      setSplitOpen(null);
      setDonationOpen(null);
      setDonationIndex(null);
      await load();
      toast(
        result?.moved
          ? tn(result.moved, 'Charity deleted · {n} donation moved', 'Charity deleted · {n} donations moved')
          : t('Charity deleted'),
        { kind: 'delete' }
      );
    } catch (err) {
      setError(t('Could not delete that charity.'));
    } finally {
      setDeleteSaving(false);
    }
  }

  function confirmDelete() {
    if (!deleteDialog || !deleteChoice) return;
    const moveToId = deleteChoice.startsWith('move:') ? deleteChoice.slice(5) : null;
    performDelete(deleteDialog.id, moveToId);
  }

  function cancelDelete() {
    if (deleteSaving) return;
    setDeleteDialog(null);
    setDeleteChoice('');
  }

  // "Move donations" on a charity that is staying. The target list is every
  // other charity on the account, including the Zakat one.
  function openMove(charity) {
    setMoveOpen(charity.id);
    setMoveTarget('');
    setEditing(null);
    setZakatOpen(false);
    setSplitOpen(null);
    setDonationOpen(null);
    setDonationIndex(null);
    setDeleteDialog(null);
    setError('');
  }

  function closeMove() {
    setMoveOpen(null);
    setMoveTarget('');
  }

  async function saveMove() {
    if (!moveOpen || !moveTarget) return;
    setMoveSaving(true);
    setError('');
    try {
      const result = await api.moveDonations(moveOpen, moveTarget);
      closeMove();
      await load();
      toast(
        tn(result.moved, '{n} donation moved to {toName}', '{n} donations moved to {toName}', { toName: result.toName })
      );
    } catch (err) {
      setError(t('Could not move those donations.'));
    } finally {
      setMoveSaving(false);
    }
  }

  // "Split remaining" on the Zakat card. The already-given amount is taken
  // from the donations on the server; the panel only previews the division.
  function openSplit(charity) {
    setSplitOpen(charity.id);
    setSplitPeriod(charity.zakat?.split?.period || 'monthly');
    setEditing(null);
    setZakatOpen(false);
    setMoveOpen(null);
    setDeleteDialog(null);
    setDonationOpen(null);
    setDonationIndex(null);
    setError('');
  }

  function closeSplit() {
    setSplitOpen(null);
  }

  async function saveSplit() {
    setSplitSaving(true);
    setError('');
    try {
      await api.splitZakat(splitPeriod);
      closeSplit();
      await load();
      const label = periods.find((p) => p.id === splitPeriod)?.label?.toLowerCase() || splitPeriod;
      toast(t('Zakat split into {label} targets', { label }));
    } catch (err) {
      if (err instanceof ApiError && err.body?.error === 'fully-given') {
        setError(t('Nothing is left to split — this year’s Zakat is already given.'));
        closeSplit();
        await load();
      } else if (err instanceof ApiError && err.body?.error === 'no-zakat') {
        setError(t('Save your Zakat calculation before splitting it.'));
      } else {
        setError(t('Could not split the Zakat amount.'));
      }
    } finally {
      setSplitSaving(false);
    }
  }

  async function stopSplit() {
    setSplitSaving(true);
    setError('');
    try {
      await api.clearZakatSplit();
      closeSplit();
      await load();
      toast(t('Zakat set back to one yearly target'));
    } catch (err) {
      setError(t('Could not stop the split.'));
    } finally {
      setSplitSaving(false);
    }
  }

  // Opens on the saved Zakat entries when there are any, so recalculating
  // after a purchase starts from what was counted last time.
  function openZakat(zakatCharity) {
    setZakatDraft(zakatDraftFrom(zakatCharity));
    setZakatOpen(true);
    setEditing(null);
    setSplitOpen(null);
    setMoveOpen(null);
    setDeleteDialog(null);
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
      setError(t('Add at least one amount under what you own.'));
      return;
    }
    if (totals.due <= 0) {
      setError(totals.belowNisab
        ? t('Your net wealth is below the nisab, so no zakat is due.')
        : t('There is no zakat to save yet.'));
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
      toast(result?.created ? t('Zakat added as a charity') : t('Zakat charity updated'));
    } catch (err) {
      if (err instanceof ApiError && err.body?.error === 'limit-reached') {
        setError(err.body.max === 0
          ? t('New charity targets are closed.')
          : t('You can keep {max} charities. Delete one before adding Zakat.', { max: err.body.max }));
      } else if (err instanceof ApiError && err.body?.error === 'no-zakat') {
        setError(err.body.belowNisab
          ? t('Your net wealth is below the nisab, so no zakat is due.')
          : t('There is no zakat to save yet.'));
      } else {
        setError(t('Could not save the Zakat calculation.'));
      }
    } finally {
      setZakatSaving(false);
    }
  }

  if (isLoggedIn === null) {
    return (
      <>
        <div className="page-header"><h1>{t('Charity')}</h1><p>{t('Set goals and track your giving')}</p></div>
        <Loader variant="page" label={t('Loading charity')} />
      </>
    );
  }

  if (!isLoggedIn) {
    return (
      <>
        <div className="page-header"><h1>{t('Charity')}</h1><p>{t('Set goals and track your giving')}</p></div>
        <div className="gate-notice">
          <span className="gate-icon material-symbols-rounded" aria-hidden="true">lock</span>
          <div className="gate-body">
            <h2 className="gate-title">{t('Sign in to track charity')}</h2>
            <p className="gate-text">
              {t('Charity targets and giving history are private, so they need an account. Everything else stays open.')}
            </p>
            <div className="gate-actions">
              <a href="/login" className="btn btn-primary">
                <span className="material-symbols-rounded" aria-hidden="true">login</span>
                {t('Sign in to continue')}
              </a>
              <a href="/register" className="btn btn-outline">
                <span className="material-symbols-rounded" aria-hidden="true">person_add</span>
                {t('Create account')}
              </a>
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
  // Every other target, for the "Move donations" and delete dialogs. A charity
  // never appears in its own list.
  const targetsExcept = (id) => charities
    .filter((item) => item.id !== id)
    .map((item) => ({ id: item.id, name: item.name }));
  const periods = data?.periods || [
    { id: 'daily', label: t('Daily') }, { id: 'weekly', label: t('Weekly') },
    { id: 'monthly', label: t('Monthly') }, { id: 'yearly', label: t('Yearly') }
  ];

  return (
    <>
      <div className="page-header charity-page-header page-header-with-action">
        <div>
          <h1>{t('Charity')}</h1>
          <p>{t('Set recurring targets, work out your Zakat and record every donation')}</p>
        </div>
        <div className="charity-header-actions">
          <Link className="btn btn-outline" to="/stats">
            <span className="material-symbols-rounded" aria-hidden="true" data-icon="bar_chart">bar_chart</span>
            {t('View stats')}
          </Link>
          <button type="button" className="btn btn-outline" onClick={() => openZakat(zakatCharity)}>
            <span className="material-symbols-rounded" aria-hidden="true">calculate</span>
            {t('Zakat calculator')}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => openEditor(null)}
            disabled={atLimit}
            title={atLimit
              ? (maxCharities === 0 ? t('New charity targets are closed.') : t('You can track up to {maxCharities} charities. Delete one first.', { maxCharities }))
              : undefined}
          >
            <span className="material-symbols-rounded" aria-hidden="true">add</span>
            {t('Add charity')}
          </button>
        </div>
      </div>

      {maxCharities !== null && (
        <p className="charity-cap-note">
          {maxCharities === 0
            ? t('New charity targets are closed.')
            : (t('{count} of {max} charity targets used.', { count: charities.length, max: maxCharities }) + (atLimit ? ` ${t('Delete one before adding another.')}` : ''))}
        </p>
      )}

      {loadError && <div className="auth-alert" role="alert"><span className="material-symbols-rounded">error</span>{loadError}</div>}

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
            <h3>{editing === '__new__' ? t('New charity') : t('Edit charity target')}</h3>
          </div>
          <div className="salah-form-grid">
            <div className="form-floating">
              <input
                className="form-control"
                value={draft.name}
                placeholder={t('Zakat al-Fitr')}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              />
              <label>{t('Charity name')}</label>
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
              <label>{t('Target amount')}</label>
            </div>
            <FormSelect
              id="charity-period"
              label={t('Target period')}
              value={draft.period}
              onChange={(value) => setDraft({ ...draft, period: value })}
              options={periods.map((p) => ({ value: p.id, label: p.label }))}
            />
          </div>
          <div className="new-task charity-editor-actions">
            <button type="button" className="btn btn-primary" onClick={submitEditor} disabled={saving}>
              <span className="material-symbols-rounded" aria-hidden="true">check</span>
              {editing === '__new__' ? t('Add charity') : t('Save target')}
            </button>
            <button type="button" className="btn btn-outline" onClick={closeEditor}>{t('Cancel')}</button>
          </div>
        </div>
      )}

      {loading ? (
        <Loader variant="inline" label={t('Loading charity')} />
      ) : charities.length === 0 ? (
        <div className="container1 charity-empty">
          <span className="material-symbols-rounded" aria-hidden="true">volunteer_activism</span>
          <h2>{t('No charity targets yet')}</h2>
          <p>{t('Create one above, or work out what you owe with the Zakat calculator. You can choose whether a target resets daily, weekly, monthly or yearly, then keep a running total.')}</p>
        </div>
      ) : (
        <div className="charity-list">
          {charities.map((charity) => (
            <CharityCard
              key={charity.id}
              charity={charity}
              moveOpen={moveOpen}
              moveTarget={moveTarget}
              moveTargets={targetsExcept(charity.id)}
              moveSaving={moveSaving}
              onMoveOpen={openMove}
              onMoveTargetChange={setMoveTarget}
              onMoveSave={saveMove}
              onMoveCancel={closeMove}
              canDelete
              donationOpen={donationOpen}
              donation={donation}
              saving={saving}
              onDonate={(id) => {
                setSplitOpen(null);
                setMoveOpen(null);
                setDeleteDialog(null);
                if (id === donationOpen && donationIndex == null) closeDonation();
                else {
                  setDonationOpen(id);
                  setDonationIndex(null);
                  setDonation({ amount: '', date: localDateKey(), note: '' });
                }
              }}
              splitOpen={splitOpen}
              splitPeriod={splitPeriod}
              periods={periods}
              onSplitOpen={openSplit}
              onSplitPeriodChange={setSplitPeriod}
              onSplitSave={saveSplit}
              onSplitCancel={closeSplit}
              onSplitStop={stopSplit}
              splitSaving={splitSaving}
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

      {deleteDialog && (
        <DeleteCharityDialog
          charity={deleteDialog}
          targets={targetsExcept(deleteDialog.id)}
          choice={deleteChoice}
          onChange={setDeleteChoice}
          onConfirm={confirmDelete}
          onCancel={cancelDelete}
          saving={deleteSaving}
        />
      )}
    </>
  );
}
