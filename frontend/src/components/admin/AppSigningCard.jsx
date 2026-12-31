import { useState } from 'react';
import { admin } from '../../services/api';
import { useToast } from '../ToastProvider';
import { useConfirm } from '../ConfirmProvider';
import { copyText } from '../../utils/clipboard';

// The Android app's signing key, on the Overview.
//
// Hasanath links open in the app only while the site lists the key the app is
// signed with. Google Play holds that key and can come to use a new one, and
// then links quietly open in the browser. Each copy of the app says which key
// it carries (api/services/signingKeys.js); this card shows what has been
// reported.
//
// A key the site does not list turns the card into a warning, and the
// Overview moves it to the top of the page. A report is a hint, not proof: a
// changed copy of the app reports its maker's key. So the card never offers
// to add a key. It says where to compare it (Play Console), and lets a key
// that is not ours be ignored.

// Keys that need an admin: reported, not on the site's list, not ignored.
export function missingKeys(data) {
  return data && Array.isArray(data.keys) ? data.keys.filter((item) => !item.listed && !item.ignored) : [];
}

function when(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

// "87:2A:6E:4D…E4:AC:91": enough to tell keys apart and to match against
// Play Console; the whole key is the element's title.
function short(key) {
  const pairs = String(key).split(':');
  return pairs.length === 32 ? `${pairs.slice(0, 4).join(':')}…${pairs.slice(-3).join(':')}` : String(key);
}

// The whole key, allowed to wrap only after a colon, so a pair is never
// split across two lines.
function WholeKey({ value }) {
  const pairs = String(value).split(':');
  return (
    <span className="app-key-print">
      {pairs.map((pair, index) => (
        <span key={index}>{pair}{index < pairs.length - 1 ? ':' : ''}<wbr /></span>
      ))}
    </span>
  );
}

// One line of facts about a key. Each fact stays in one piece, and the dot
// between two facts stays with the first of them, so a line that wraps ends
// at a fact and never starts with a dot or a stray number.
function facts(item, { first = false } = {}) {
  const parts = [];
  if (first && when(item.firstSeenAt)) parts.push(`First reported ${when(item.firstSeenAt)}`);
  if (when(item.lastSeenAt)) parts.push(`${first ? 'last' : 'Last reported'} ${when(item.lastSeenAt)}`);
  if (item.versionName) parts.push(`version ${item.versionName}`);
  const count = Number(item.reports || 0);
  parts.push(`${count.toLocaleString()} report${count === 1 ? '' : 's'}`);
  return parts.map((part) => part.replace(/ /g, '\u00a0')).join('\u00a0· ');
}

export default function AppSigningCard({ data, failed, onChange }) {
  const toast = useToast();
  const ask = useConfirm();
  const [busy, setBusy] = useState(false);

  const keys = data && Array.isArray(data.keys) ? data.keys : [];
  const missing = missingKeys(data);
  const listed = keys.filter((item) => item.listed);
  const ignored = keys.filter((item) => item.ignored);

  async function setIgnored(item, value) {
    setBusy(true);
    try {
      onChange(await admin.setSigningKeyIgnored(item.key, value));
      toast(value ? 'Key ignored' : 'Watching that key again');
    } catch {
      toast('Could not save that. Try again.', { kind: 'error' });
    } finally {
      setBusy(false);
    }
  }

  async function ignore(item) {
    const ok = await ask({
      title: 'Ignore this key?',
      message: 'Ignore it only if it is different from the key Play Console shows. No warning will be shown or emailed for it again. You can undo this on the same card.',
      confirmLabel: 'Ignore',
    });
    if (ok) setIgnored(item, true);
  }

  async function copy(key) {
    try {
      await copyText(key);
      toast('Key copied');
    } catch {
      toast('Could not copy the key', { kind: 'error' });
    }
  }

  let title = 'Android app signing key';
  let hint = 'No copy of the app has reported its key yet. The app reports it from version 1.2.3.';
  if (failed) {
    hint = 'Could not load what the app has reported. Open this page again to retry.';
  } else if (missing.length) {
    title = missing.length === 1
      ? 'The Android app reports a signing key the site does not list'
      : 'The Android app reports signing keys the site does not list';
    hint = 'If Google Play now signs the app with a key shown here, Hasanath links open in the browser instead of the app until that key is added to the site’s list.';
  } else if (listed.length) {
    hint = 'Every key the app reports is on the site’s list, so Hasanath links open in the app.';
  }

  return (
    <section className={`account-card app-key-card${missing.length ? ' is-missing' : ' admin-section'}`}>
      <h3 className="moderation-title">
        <span className="material-symbols-rounded" aria-hidden="true">{missing.length ? 'warning' : 'key'}</span>
        {title}
      </h3>
      <p className="account-hint">{hint}</p>

      {missing.length > 0 && (
        <>
          <ul className="app-key-list">
            {missing.map((item) => (
              <li className="app-key-item is-missing" key={item.key}>
                <WholeKey value={item.key} />
                <span className="app-key-meta">{facts(item, { first: true })}</span>
                <div className="app-key-actions">
                  <button type="button" className="admin-role-btn" onClick={() => copy(item.key)}>
                    <span className="material-symbols-rounded" aria-hidden="true">content_copy</span>
                    Copy
                  </button>
                  <button type="button" className="admin-role-btn" disabled={busy} onClick={() => ignore(item)}>
                    <span className="material-symbols-rounded" aria-hidden="true">block</span>
                    Ignore
                  </button>
                </div>
              </li>
            ))}
          </ul>
          <p className="account-hint app-key-steps">
            Compare it with the key in Play Console, under Protected with Play &gt; Play app signing.
            If it is the same key, add it to the site’s two
            lists: <span className="app-key-path">public/.well-known/assetlinks.json</span> and{' '}
            <span className="app-key-path">ANDROID_APP_LINKS</span> in{' '}
            <span className="app-key-path">api/app.js</span>. If it is a different key, a changed
            copy of the app reported it: ignore it.
          </p>
        </>
      )}

      {(listed.length > 0 || ignored.length > 0) && (
        <ul className="app-key-list">
          {listed.map((item) => (
            <li className="app-key-item" key={item.key}>
              <div className="app-key-head">
                <span className="app-key-print" title={item.key}>{short(item.key)}</span>
                <span className="admin-status is-live">Listed</span>
              </div>
              <span className="app-key-meta">{facts(item)}</span>
            </li>
          ))}
          {ignored.map((item) => (
            <li className="app-key-item" key={item.key}>
              <div className="app-key-head">
                <span className="app-key-print" title={item.key}>{short(item.key)}</span>
                <span className="admin-status">Ignored</span>
              </div>
              <span className="app-key-meta">{facts(item)}</span>
              <div className="app-key-actions">
                <button type="button" className="admin-role-btn" disabled={busy} onClick={() => setIgnored(item, false)}>
                  <span className="material-symbols-rounded" aria-hidden="true">undo</span>
                  Watch again
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
