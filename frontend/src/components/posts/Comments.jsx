import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import Avatar from '../Avatar';
import Loader from '../Loader';
import { useConfirm } from '../ConfirmProvider';
import { useToast } from '../ToastProvider';
import { useSession } from '../../hooks/useSession';
import { friends as friendsApi, posts as api } from '../../services/api';
import { RichText } from './RichText';
import { t, locale } from '../../i18n';

// A text box where "@" offers the writer's friends to tag. Only friends can
// be tagged, so only friends are offered; the server checks again.
let FRIENDS = null;
function loadFriends() {
  if (!FRIENDS) {
    FRIENDS = friendsApi.list()
      .then((data) => (data && data.friends) || [])
      .catch(() => { FRIENDS = null; return []; });
  }
  return FRIENDS;
}

// `fieldClassName` goes on the wrapper and `children` (a floating label) come
// right after the text box, so a `.form-floating` label still sits beside it.
export function MentionTextarea({ value, onChange, inputRef, className = 'form-control', fieldClassName = '', children = null, ...props }) {
  const own = useRef(null);
  const ref = inputRef || own;
  const [query, setQuery] = useState(null);
  const [list, setList] = useState([]);
  const [active, setActive] = useState(0);

  const look = useCallback(async (text, caret) => {
    const before = text.slice(0, caret);
    const match = before.match(/(^|[\s(])@([a-z0-9._]{0,30})$/i);
    if (!match) { setQuery(null); return; }
    const q = match[2].toLowerCase();
    setQuery({ q, start: caret - q.length - 1 });
    const people = await loadFriends();
    const found = people
      .filter((p) => !q || p.username.toLowerCase().startsWith(q) || String(p.name || '').toLowerCase().split(/\s+/).some((w) => w.startsWith(q)))
      .slice(0, 5);
    setList(found);
    setActive(0);
  }, []);

  function pick(person) {
    if (!query) return;
    const text = value;
    const end = query.start + 1 + query.q.length;
    const next = `${text.slice(0, query.start)}@${person.username} ${text.slice(end)}`;
    onChange(next);
    setQuery(null);
    const caret = query.start + person.username.length + 2;
    window.setTimeout(() => {
      const el = ref.current;
      if (el) { el.focus(); el.setSelectionRange(caret, caret); }
    }, 0);
  }

  const open = query && list.length > 0;
  return (
    <div className={`mention-field${fieldClassName ? ` ${fieldClassName}` : ''}`}>
      <textarea
        ref={ref}
        className={className}
        value={value}
        onChange={(event) => { onChange(event.target.value); look(event.target.value, event.target.selectionStart); }}
        onKeyDown={(event) => {
          if (!open) return;
          if (event.key === 'ArrowDown') { event.preventDefault(); setActive((i) => (i + 1) % list.length); }
          else if (event.key === 'ArrowUp') { event.preventDefault(); setActive((i) => (i - 1 + list.length) % list.length); }
          else if (event.key === 'Enter' || event.key === 'Tab') { event.preventDefault(); pick(list[active]); }
          else if (event.key === 'Escape') setQuery(null);
        }}
        onBlur={() => window.setTimeout(() => setQuery(null), 150)}
        aria-autocomplete="list"
        aria-expanded={open || undefined}
        {...props}
      />
      {children}
      {open && (
        <ul className="mention-list" role="listbox" aria-label={t('Tag a friend')}>
          {list.map((person, index) => (
            <li key={person.id} role="option" aria-selected={index === active}>
              <button type="button" className={index === active ? 'is-active' : ''}
                      onMouseDown={(event) => { event.preventDefault(); pick(person); }}>
                <Avatar className="post-author-avatar" src={person.avatarUrl} name={person.displayName || person.username} />
                <span className="post-likes-names">
                  <strong>{person.displayName || person.username}</strong>
                  <span>@{person.username}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function when(iso) {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const minutes = Math.round((Date.now() - at.getTime()) / 60000);
  if (minutes < 1) return t('now');
  if (minutes < 60) return t('{n}m', { n: minutes });
  if (minutes < 60 * 24) return t('{n}h', { n: Math.round(minutes / 60) });
  return at.toLocaleDateString(locale([]), { day: 'numeric', month: 'short' });
}

// The comments under a post, in a bottom sheet, with a box to write one.
export function CommentsSheet({ post, onClose, onCount }) {
  const { isLoggedIn } = useSession();
  const ask = useConfirm();
  const toast = useToast();
  const navigate = useNavigate();
  const [state, setState] = useState({ loading: true, comments: [], error: false });
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const listRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    let alive = true;
    api.comments(post._id)
      .then((data) => { if (alive) setState({ loading: false, comments: data.comments || [], error: false }); })
      .catch(() => { if (alive) setState({ loading: false, comments: [], error: true }); });
    return () => { alive = false; };
  }, [post._id]);

  useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape' && !document.querySelector('.confirm-overlay')) onClose(); };
    document.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = overflow; };
  }, [onClose]);

  useEffect(() => {
    if (!state.loading && listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [state.loading, state.comments.length]);

  async function send(event) {
    event.preventDefault();
    const content = text.trim();
    if (!content || sending) return;
    setSending(true);
    setError('');
    try {
      const result = await api.addComment(post._id, content);
      setState((s) => ({ ...s, comments: [...s.comments, result.comment] }));
      setText('');
      if (onCount) onCount(result.commentCount);
    } catch (err) {
      if (err.status === 401) navigate('/login');
      else if (err.status === 429) setError(t('You are commenting too often. Wait a minute and try again.'));
      else setError(t('Could not send that comment. Try again.'));
    } finally {
      setSending(false);
    }
  }

  async function remove(comment) {
    const yes = await ask({
      title: t('Delete this comment?'),
      message: t('This cannot be undone.'),
      confirmLabel: t('Delete'),
      danger: true,
    });
    if (!yes) return;
    try {
      await api.deleteComment(comment.id);
      setState((s) => ({ ...s, comments: s.comments.filter((c) => c.id !== comment.id) }));
      if (onCount && !comment.hidden) onCount((n) => Math.max(0, n - 1));
    } catch {
      toast(t('Could not delete that comment.'), { kind: 'error' });
    }
  }

  async function report(comment) {
    const yes = await ask({
      title: t('Report this comment?'),
      message: t('Reports are anonymous. If several people report a comment, it is hidden until a moderator looks at it.'),
      confirmLabel: t('Report'),
    });
    if (!yes) return;
    try {
      const result = await api.reportComment(comment.id, 'other');
      if (result && result.hidden) {
        setState((s) => ({ ...s, comments: s.comments.filter((c) => c.id !== comment.id) }));
        if (onCount) onCount((n) => Math.max(0, n - 1));
      }
      toast(t('Report received. Thank you for flagging it.'));
    } catch {
      toast(t('Could not send that report. Please try again.'), { kind: 'error' });
    }
  }

  return createPortal(
    <>
      <div className="sheet-scrim" aria-hidden="true" onPointerDown={onClose} />
      <div className="bottom-sheet picker-sheet post-comments-sheet" role="dialog" aria-modal="true" aria-labelledby="post-comments-title">
        <div className="sheet-grip" aria-hidden="true" />
        <div className="sheet-head">
          <div className="sheet-heading">
            <h2 className="sheet-title" id="post-comments-title">{t('Comments')}</h2>
          </div>
          <button type="button" className="sheet-close" aria-label={t('Close')} onClick={onClose}>
            <span className="material-symbols-rounded" aria-hidden="true">close</span>
          </button>
        </div>

        <div className="post-comments-body" ref={listRef}>
          {state.loading ? <Loader variant="inline" label={t('Loading')} />
            : state.error ? <p className="post-empty">{t('Could not load the comments. Try again.')}</p>
              : !state.comments.length ? <p className="post-empty">{t('No comments yet. Be the first.')}</p>
                : (
                  <ul className="post-comments-list">
                    {state.comments.map((comment) => (
                      <li key={comment.id} className={`post-comment${comment.hidden ? ' is-hidden' : ''}`}>
                        {comment.author ? (
                          <Link to={`/u/${comment.author.username}`} onClick={onClose} className="post-comment-avatar">
                            <Avatar className="post-author-avatar" src={comment.author.avatarUrl} name={comment.author.name || comment.author.username} />
                          </Link>
                        ) : <span className="post-comment-avatar" />}
                        <div className="post-comment-main">
                          <div className="post-comment-head">
                            {comment.author && (
                              <Link to={`/u/${comment.author.username}`} onClick={onClose} className="post-comment-name">
                                {comment.author.name || comment.author.username}
                              </Link>
                            )}
                            <span className="post-comment-time">{when(comment.createdAt)}</span>
                          </div>
                          <RichText text={comment.content} mentionNames={comment.mentionNames} className="post-comment-text" />
                          {comment.hidden && <p className="post-comment-note">{t('Hidden while a moderator reviews it. Only you can see it.')}</p>}
                          {isLoggedIn && (
                            <div className="post-comment-actions">
                              {comment.canDelete && <button type="button" onClick={() => remove(comment)}>{t('Delete')}</button>}
                              {!comment.mine && !comment.hidden && <button type="button" onClick={() => report(comment)}>{t('Report')}</button>}
                            </div>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
        </div>

        {isLoggedIn ? (
          <form className="post-comment-form" onSubmit={send}>
            <MentionTextarea
              inputRef={inputRef}
              className="form-control post-comment-input"
              value={text}
              onChange={setText}
              rows={1}
              maxLength={1000}
              placeholder={t('Write a comment…')}
              aria-label={t('Write a comment')}
            />
            <button type="submit" className="post-comment-send" disabled={!text.trim() || sending} aria-label={t('Send')}>
              <span className="material-symbols-rounded" aria-hidden="true">send</span>
            </button>
            {error && <p className="post-error" role="alert">{error}</p>}
          </form>
        ) : (
          <p className="post-comment-signin">
            <Link to="/login" onClick={onClose}>{t('Sign in to comment')}</Link>
          </p>
        )}
      </div>
    </>,
    document.body,
  );
}
