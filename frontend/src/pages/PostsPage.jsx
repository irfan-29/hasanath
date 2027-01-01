import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { friends as friendsApi, posts as api } from '../services/api';
import { useUnreadNotifications } from '../hooks/useNotifications.jsx';
import { useConfirm } from '../components/ConfirmProvider';
import { useToast, useErrorToast } from '../components/ToastProvider';
import { useSession } from '../hooks/useSession';
import { personName, personHandle } from '../utils/personalization';
import FormSelect from '../components/FormSelect';
import Loader from '../components/Loader';
import Avatar from '../components/Avatar';
import NotFound from './NotFound';
import { t, locale, tx, tn } from '../i18n';
import { useRememberedTab } from '../hooks/useRememberedTab';
import { PostVideo, PostImages, LikesSheet } from '../components/posts/PostMedia';
import { RichText, AyahPreview, ayahLinkIn, withoutAyahLink } from '../components/posts/RichText';
import { CommentsSheet, MentionTextarea } from '../components/posts/Comments';
import { parseVideoLink } from '../services/videoLinks';
import { scaleImage } from '../utils/scaleImage';

const REPORT_REASONS = [
  { value: 'spam', label: t('Spam or advertising') },
  { value: 'harassment', label: t('Harassment or abuse') },
  { value: 'misinformation', label: t('Misleading religious content') },
  { value: 'other', label: t('Something else') },
];


// Reuses views/post-card.ejs's markup, which the shared stylesheet already
// styles. The card is factored out because the feed, a profile and a permalink
// all render it, and three copies is how they drift.
export function PostCard({ post, permalinkBase = '', canManage, onChanged, onDeleted, onBlocked, openComments = false }) {
  const { username, isLoggedIn } = useSession();
  const navigate = useNavigate();
  const ask = useConfirm();
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [removed, setRemoved] = useState(false);
  // A like, a delete or a block that did not go through is a popup. It used
  // to be a line at the top of the post, out of sight from the buttons at
  // the foot of a long one.
  const setError = useErrorToast();
  const [menuOpen, setMenuOpen] = useState(false);
  const [likesOpen, setLikesOpen] = useState(false);
  // Comments open from the button, or straight away from a notification's
  // link (/post/:id?comments=1).
  const [commentsOpen, setCommentsOpen] = useState(openComments);
  const [commentCount, setCommentCount] = useState(post.commentCount || 0);
  useEffect(() => { setCommentCount(post.commentCount || 0); }, [post.commentCount]);
  const [mentionNames, setMentionNames] = useState(post.mentionNames || []);
  useEffect(() => { setMentionNames(post.mentionNames || []); }, [post.mentionNames]);
  const taggedHere = Boolean(username && mentionNames.includes(String(username).toLowerCase()));
  const moreRef = useRef(null);
  const moreButtonRef = useRef(null);
  // Report flow: a small dialog with a reason, not a browser prompt.
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState('spam');
  const [reportNote, setReportNote] = useState('');
  const [reportBusy, setReportBusy] = useState(false);
  const [reportError, setReportError] = useState('');
  const [blocking, setBlocking] = useState(false);
  const [likeState, setLikeState] = useState({
    liked: Boolean(post.likedByMe),
    count: Number(post.likeCount) || 0,
    busy: false,
  });

  useEffect(() => {
    setLikeState({
      liked: Boolean(post.likedByMe),
      count: Number(post.likeCount) || 0,
      busy: false,
    });
  }, [post._id, post.likedByMe, post.likeCount]);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const closeOutside = (event) => {
      if (!moreRef.current?.contains(event.target)) setMenuOpen(false);
    };
    const onKey = (event) => {
      if (event.key === 'Escape') {
        setMenuOpen(false);
        moreButtonRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  // The report dialog is portalled to <body> below, so it is not trapped by the
  // post card's stacking context. While it is open the page behind it should
  // not scroll, and Escape closes it like every other dialog in the app.
  useEffect(() => {
    if (!reportOpen) return undefined;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (event) => {
      if (event.key === 'Escape' && !reportBusy) setReportOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previous;
      document.removeEventListener('keydown', onKey);
    };
  }, [reportOpen, reportBusy]);

  // Profile responses do not populate `author` (every post there belongs to the
  // profile owner), so that page passes an explicit canManage. Everywhere else
  // the post carries its populated author.
  const owned = canManage !== undefined
    ? canManage
    : Boolean(username && post.author && post.author.username === username);

  const handle = post.author && post.author.username ? post.author.username : null;
  // Instagram-style attribution: friendly display name first, unique @handle
  // second. Legacy/deleted authors fall back to the snapshot on the post.
  const authorName = post.author
    ? (post.author.name || post.author.username)
    : (post.authorName || null);
  const authorId = post.author
    ? String(post.author._id || post.author)
    : null;
  const permalink = permalinkBase + '/post/' + post._id;
  const moreMenuId = `post-more-${post._id}`;
  const reportFieldId = `post-report-${post._id}`;

  async function handleLike() {
    if (!isLoggedIn) {
      navigate('/login');
      return;
    }
    if (likeState.busy) return;

    const previous = likeState;
    const liked = !previous.liked;
    const count = Math.max(0, previous.count + (liked ? 1 : -1));
    setLikeState({ liked, count, busy: true });
    setError('');
    try {
      const result = await api.toggleLike(post._id);
      const resolved = {
        liked: Boolean(result.liked),
        count: Number(result.likeCount) || 0,
        busy: false,
      };
      setLikeState(resolved);
      if (onChanged) {
        onChanged({ ...post, likedByMe: resolved.liked, likeCount: resolved.count });
      }
    } catch (err) {
      setLikeState(previous);
      setError(err.status === 401 ? t('Sign in to like this post.') : t('Could not update your like.'));
      if (err.status === 401) navigate('/login');
    }
  }

  async function handleDelete() {
    if (deleting) return;
    const ok = await ask({
      title: t('Delete this post?'),
      message: t('This cannot be undone.'),
      confirmLabel: t('Delete'),
      danger: true
    });
    if (!ok) return;

    setDeleting(true);
    setError('');
    try {
      await api.remove(post._id);
      setRemoved(true);
      if (onDeleted) onDeleted(post);
      toast(t('Post deleted'), { kind: 'delete' });
    } catch (err) {
      setError(err.status === 401 ? t('Sign in to delete this post.') : t('Could not delete that post.'));
      setDeleting(false);
    }
  }

  async function handleBlock() {
    if (blocking) return;
    const target = handle || post.authorName || 'this account';
    const ok = await ask({
      title: t('Block {target}?', { target }),
      message: t('Their posts will be hidden from your feed and profile. If you are friends, blocking also removes the friendship. They are not told, and you can unblock them later.'),
      confirmLabel: t('Block'),
      danger: true,
    });
    if (!ok) return;

    setBlocking(true);
    setError('');
    try {
      await api.block(authorId);
      toast(t('Blocked {target}', { target }), { kind: 'delete' });
      if (onBlocked) onBlocked(authorId);
      else setRemoved(true);
    } catch (err) {
      setError(t('Could not block that account.'));
      setBlocking(false);
    }
  }

  async function submitReport(event) {
    event.preventDefault();
    if (reportBusy) return;
    setReportBusy(true);
    setReportError('');
    try {
      const result = await api.report(post._id, { reason: reportReason, note: reportNote });
      setReportOpen(false);
      setReportNote('');
      toast(
        result && result.hidden
          ? t('Report received - the post is hidden pending review.')
          : t('Report received. Thank you for flagging it.'),
      );
    } catch (err) {
      if (err.status === 401) {
        setReportOpen(false);
        navigate('/login');
      } else {
        setReportError(t('Could not send that report. Please try again.'));
      }
    } finally {
      setReportBusy(false);
    }
  }

  if (removed) return null;

  if (editing) {
    return (
      <PostForm
        post={post}
        onClose={() => setEditing(false)}
        onSaved={(updated) => {
          setEditing(false);
          if (onChanged) onChanged(updated);
        }}
      />
    );
  }

  const ayahLink = !post.isVideo && !(post.images && post.images.length) ? ayahLinkIn(post.content) : null;

  async function removeMyTag() {
    try {
      const result = await api.untag(post._id);
      setMentionNames(result.mentionNames || []);
      toast(t('Your tag was removed.'));
    } catch {
      toast(t('Could not remove your tag.'), { kind: 'error' });
    }
  }

  // Card order: author line with the More menu on its right edge, then the
  // content, a quiet timestamp, and finally the Like/Share row.
  const date = (
    <p className="post-date post-card-date">
      <Link className="post-permalink" to={`/post/${post._id}`}>{post.postedDate}</Link>
      {post.editedAt && <span className="post-edited"> · {t('edited')}</span>}
    </p>
  );

  const actions = (
    <div className="post-card-footer">
      <div className="post-card-actions">
        <span className="post-like-wrap">
        <button
          type="button"
          className={`fav-btn post-like${likeState.liked ? ' is-active' : ''}`}
          aria-pressed={likeState.liked}
          aria-busy={likeState.busy}
          disabled={likeState.busy}
          aria-label={likeState.liked
            ? (likeState.count ? t('Unlike this post, {count} likes', { count: likeState.count }) : t('Unlike this post'))
            : (likeState.count ? t('Like this post, {count} likes', { count: likeState.count }) : t('Like this post'))}
          title={likeState.liked ? t('Unlike') : t('Like')}
          onClick={handleLike}
        >
          <span className="material-symbols-rounded">
            {likeState.liked ? 'favorite' : 'favorite_border'}
          </span>
        </button>
        {/* The count opens who liked it (signed in). */}
        {likeState.count > 0 && (isLoggedIn ? (
          <button type="button" className="post-like-count post-like-count-btn" onClick={() => setLikesOpen(true)}
                  aria-label={tn(likeState.count, 'See who liked this, {n} like', 'See who liked this, {n} likes')}>
            {likeState.count}
          </button>
        ) : <span className="post-like-count">{likeState.count}</span>)}
        <button type="button" className="fav-btn post-comment-btn" onClick={() => setCommentsOpen(true)}
                aria-label={commentCount ? tn(commentCount, '{n} comment', '{n} comments') : t('Comment')}
                title={t('Comments')}>
          <span className="material-symbols-rounded" aria-hidden="true">chat_bubble</span>
          {commentCount > 0 && <span className="post-like-count">{commentCount}</span>}
        </button>
        </span>
        <div className="post-action-group">
          <button type="button" className="post-share" data-share-url={permalink}
                  title={t('Copy link to this post')} aria-label={t('Copy link to this post')}>
            <span className="material-symbols-rounded">share</span>
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className={`post-card${post.isVideo ? ' post-card-video' : ''}`}>
      <div className="post-card-head">
        {handle ? (
          <Link className="post-author" to={`/u/${handle}`}>
            <Avatar className="post-author-avatar" src={post.author && post.author.avatarUrl} name={authorName || handle} />
            <span className="post-author-name">{authorName || handle}</span>
            {authorName && authorName !== handle && (
              <span className="post-author-handle">@{handle}</span>
            )}
          </Link>
        ) : post.authorName ? (
          <span className="post-author post-author-anonymous">{post.authorName}</span>
        ) : null}

        {isLoggedIn && (
          <div className="post-more post-head-more" ref={moreRef}>
            <button
              ref={moreButtonRef}
              type="button"
              className={`post-share post-more-btn${menuOpen ? ' is-open' : ''}`}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-controls={menuOpen ? moreMenuId : undefined}
              title={t('More options')}
              aria-label={t('More options')}
              onClick={() => setMenuOpen((open) => !open)}
            >
              <span className="material-symbols-rounded">more_vert</span>
            </button>
            {menuOpen && (
              <div className="post-more-menu" id={moreMenuId} role="menu" aria-label={t('Post options')}>
                {owned ? (
                  <>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        setEditing(true);
                      }}
                    >
                      <span className="material-symbols-rounded" aria-hidden="true">edit</span>
                      {t('Edit post')}
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="is-danger"
                      disabled={deleting}
                      onClick={() => {
                        setMenuOpen(false);
                        handleDelete();
                      }}
                    >
                      <span className="material-symbols-rounded" aria-hidden="true">
                        {deleting ? 'hourglass_top' : 'delete'}
                      </span>
                      {deleting ? t('Deleting…') : t('Delete post')}
                    </button>
                  </>
                ) : (
                  <>
                    {taggedHere && (
                      <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); removeMyTag(); }}>
                        <span className="material-symbols-rounded" aria-hidden="true">person_remove</span>
                        {t('Remove my tag')}
                      </button>
                    )}
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        setReportError('');
                        setReportOpen(true);
                      }}
                    >
                      <span className="material-symbols-rounded" aria-hidden="true">flag</span>
                      {t('Report post')}
                    </button>
                    {authorId && (
                      <button
                        type="button"
                        role="menuitem"
                        className="is-danger"
                        disabled={blocking}
                        onClick={() => {
                          setMenuOpen(false);
                          handleBlock();
                        }}
                      >
                        <span className="material-symbols-rounded" aria-hidden="true">
                          {blocking ? 'hourglass_top' : 'block'}
                        </span>
                        {blocking ? t('Blocking…') : t('Block {name}', { name: handle || t('author') })}
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {post.status === 'pending' && (
        <p className="post-pending-note" role="status">
          <span className="material-symbols-rounded" aria-hidden="true">hourglass_top</span>
          {t('Hidden while a moderator reviews it. Only you can see it.')}
        </p>
      )}

      {post.isVideo ? (
        <>
          {post.content && <RichText text={post.content} mentionNames={mentionNames} />}
          <PostVideo post={post} />
          {post.reference && <p className="post-reference">{post.reference}</p>}
          {date}
          {actions}
        </>
      ) : (
        <>
          {post.content && <RichText text={ayahLink ? withoutAyahLink(post.content) : post.content} mentionNames={mentionNames} />}
          <PostImages images={post.images} />
          {ayahLink && <AyahPreview surahNo={ayahLink.surahNo} ayahNo={ayahLink.ayahNo} />}
          {post.reference && <p className="post-reference">{tx('Reference: {reference}', {
  reference: post.reference,
})}</p>}
          {date}
          {actions}
        </>
      )}

      {likesOpen && <LikesSheet postId={post._id} onClose={() => setLikesOpen(false)} />}
      {commentsOpen && <CommentsSheet post={post} onClose={() => setCommentsOpen(false)} onCount={setCommentCount} />}

      {reportOpen && createPortal(
        <div className="confirm-overlay" role="presentation" onClick={() => !reportBusy && setReportOpen(false)}>
          <form className="confirm-card post-report-card" role="dialog" aria-modal="true" aria-label={t('Report this post')}
                onSubmit={submitReport} onClick={(event) => event.stopPropagation()}>
            <h3 className="confirm-title">{t('Report this post')}</h3>
            <p className="confirm-message">
              {t('Reports are anonymous. If several people flag a post, it is hidden until a moderator looks at it.')}
            </p>

            <FormSelect
              id={reportFieldId}
              label={t('Reason')}
              value={reportReason}
              options={REPORT_REASONS}
              onChange={setReportReason}
              disabled={reportBusy}
            />

            <label className="account-label" htmlFor={`${reportFieldId}-note`}>{t('Anything else? (optional)')}</label>
            <textarea
              id={`${reportFieldId}-note`}
              className="form-control"
              rows={3}
              maxLength={500}
              value={reportNote}
              onChange={(event) => setReportNote(event.target.value)}
              disabled={reportBusy}
              placeholder={t('Add a short note for the moderator.')}
            />

            {reportError && <p className="post-error" role="alert">{reportError}</p>}

            <div className="confirm-actions">
              <button type="button" className="btn btn-outline" disabled={reportBusy}
                      onClick={() => setReportOpen(false)}>
                {t('Cancel')}
              </button>
              <button type="submit" className="btn btn-primary" disabled={reportBusy}>
                <span className="material-symbols-rounded" aria-hidden="true">flag</span>
                {reportBusy ? t('Sending…') : t('Send report')}
              </button>
            </div>
          </form>
        </div>,
        document.body,
      )}
    </div>
  );
}

// "today at 9:40 PM" / "tomorrow at 9:40 AM" / "Sat at 9:40 AM", in the
// reader's own time zone, for the moment a new account may start posting.
function whenLabel(iso) {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return 'soon';
  const startOfDay = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const days = Math.round((startOfDay(at) - startOfDay(new Date())) / 86400000);
  const time = at.toLocaleTimeString(locale([]), { hour: 'numeric', minute: '2-digit' });
  if (days <= 0) return t('today at {time}', { time });
  if (days === 1) return t('tomorrow at {time}', { time });
  return t('{day} at {time}', { day: at.toLocaleDateString(locale([]), { weekday: 'short' }), time });
}

// The end of a paged list. It loads the next page by itself when it scrolls
// near the screen, and stays a real button for keyboards, screen readers and
// any browser where the observer does not fire.
function LoadMore({ hasMore, busy, onMore }) {
  const ref = useRef(null);
  const onMoreRef = useRef(onMore);
  onMoreRef.current = onMore;

  useEffect(() => {
    const node = ref.current;
    if (!hasMore || busy || !node || typeof IntersectionObserver !== 'function') return undefined;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) onMoreRef.current();
    }, { rootMargin: '600px 0px' });
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, busy]);

  if (!hasMore) return null;
  return (
    <div className="post-load-more" ref={ref}>
      <button type="button" className="btn btn-outline btn-sm" onClick={onMore} disabled={busy}>
        <span className="material-symbols-rounded" aria-hidden="true">expand_more</span>
        {busy ? t('Loading…') : t('Load more')}
      </button>
    </div>
  );
}

// Adds a page to a list without ever showing a post twice.
function appendPosts(current, incoming) {
  const seen = new Set(current.map((post) => post._id));
  return current.concat((incoming || []).filter((post) => !seen.has(post._id)));
}

export function PostsPage() {
  const { isLoggedIn } = useSession();
  const [data, setData] = useState({ loading: true, posts: [], permalinkBase: '', hasMore: false, nextCursor: null, likedCount: 0, canPostAt: null, postingClosed: false });
  // "Post in Hasanath" from an ayah's share sheet opens the form with the
  // ayah's link (/posts?compose=<link>); the address is then tidied.
  const location = useLocation();
  const navigate = useNavigate();
  const [startText] = useState(() => new URLSearchParams(location.search).get('compose') || '');
  const [composing, setComposing] = useState(() => Boolean(startText));
  useEffect(() => {
    if (startText) navigate('/posts', { replace: true });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // All posts or only the liked ones: opens on the one last used.
  const [filter, setFilter] = useRememberedTab('posts', ['all', 'friends', 'liked'], 'all');
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  // Guards against a slow first page landing after the filter has changed.
  const requestRef = useRef(0);
  // When the list was last fetched, for the refresh on returning to the page.
  const loadedAtRef = useRef(0);

  // The first page of the feed, or of the viewer's liked posts.
  // `soft` keeps the current posts on screen while the fresh page is fetched
  // (the refresh button, and coming back to the tab), instead of swapping the
  // whole list for a loader as a first load or a filter change does.
  const load = useCallback(async (soft = false) => {
    const request = ++requestRef.current;
    if (soft) setRefreshing(true);
    else setData((d) => ({ ...d, loading: true }));
    try {
      const result = await api.list({ liked: filter === 'liked', friends: filter === 'friends' });
      if (request !== requestRef.current) return;
      setData((d) => ({
        loading: false,
        posts: result.posts || [],
        permalinkBase: result.permalinkBase || '',
        hasMore: Boolean(result.hasMore),
        nextCursor: result.nextCursor || null,
        likedCount: typeof result.likedCount === 'number' ? result.likedCount : d.likedCount,
        // Set only while a new account is inside its first day.
        canPostAt: result.canPostAt !== undefined ? result.canPostAt : d.canPostAt,
        // Posting switched off for everyone on the admin Limits page.
        postingClosed: result.postingClosed !== undefined ? Boolean(result.postingClosed) : d.postingClosed,
      }));
      loadedAtRef.current = Date.now();
    } catch (err) {
      if (request !== requestRef.current) return;
      // A failed refresh leaves what was on screen; a failed first load shows the empty state.
      if (!soft) setData((d) => ({ ...d, loading: false, posts: [], hasMore: false, nextCursor: null }));
    } finally {
      if (soft && request === requestRef.current) setRefreshing(false);
    }
  }, [filter]);

  useEffect(() => { load(); }, [load]);

  // Posts written by other people do not arrive by themselves. Coming back to
  // the page after a minute away fetches the newest ones, but only while the
  // reader is still near the top: someone who has scrolled down through older
  // posts keeps their place and can use the refresh button instead.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - loadedAtRef.current < 60 * 1000) return;
      if (window.scrollY > 400) return;
      load(true);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [load]);

  // The next page: everything older than the last post on screen.
  const loadMore = useCallback(async () => {
    if (loadingMore || !data.hasMore || !data.nextCursor) return;
    const request = requestRef.current;
    setLoadingMore(true);
    try {
      const result = await api.list({ before: data.nextCursor, liked: filter === 'liked', friends: filter === 'friends' });
      if (request !== requestRef.current) return;
      setData((d) => ({
        ...d,
        posts: appendPosts(d.posts, result.posts),
        hasMore: Boolean(result.hasMore),
        nextCursor: result.nextCursor || null,
      }));
    } catch (err) {
      // Leave the button in place so the reader can try again.
    } finally {
      setLoadingMore(false);
    }
  }, [loadingMore, data.hasMore, data.nextCursor, filter]);

  useEffect(() => {
    if (!isLoggedIn) setFilter('all');
  }, [isLoggedIn]);

  // The count comes from the server, since only one page of posts is loaded.
  const likedCount = data.likedCount;
  // A new account's first day: the button is shown but not yet usable, with the
  // time it opens, rather than an error after someone has written a post.
  const mustWait = Boolean(isLoggedIn && data.canPostAt && new Date(data.canPostAt).getTime() > Date.now());
  // Posting paused for everyone (a limit of 0 on the admin Limits page).
  const postingClosed = Boolean(isLoggedIn && data.postingClosed);
  const cannotPost = mustWait || postingClosed;
  const visiblePosts = filter === 'liked'
    ? data.posts.filter((post) => post.likedByMe)
    : data.posts;

  return (
    <>
      <div className="page-header">
        <h1>{t('Posts')}</h1>
        <p>{t('Reflections, reminders, and videos')}</p>
      </div>

      <div className="post-actions">
        {/* One entry point. Text or video is chosen inside the form, so the
            page does not carry two buttons that open the same thing. */}
        <button type="button" className="btn btn-primary" onClick={() => setComposing(true)}
                aria-label={t('Add Post')}
                disabled={cannotPost} aria-describedby={cannotPost ? 'post-wait-note' : undefined}>
          <span className="material-symbols-rounded" aria-hidden="true">add</span>
          {/* Its own element so the narrowest phones can keep the "+" and
              drop the words (see .post-add-label). */}
          <span className="post-add-label">{t('Add Post')}</span>
        </button>

        {isLoggedIn && (
          <button
            type="button"
            className={`post-filter-toggle${filter === 'friends' ? ' is-active' : ''}`}
            aria-pressed={filter === 'friends'}
            aria-label={filter === 'friends' ? t('Show all posts') : t('Show posts from friends')}
            title={filter === 'friends' ? t('Show all posts') : t('Show posts from friends')}
            onClick={() => setFilter((current) => (current === 'friends' ? 'all' : 'friends'))}
          >
            <span className="material-symbols-rounded" aria-hidden="true">groups</span>
            {t('Friends')}
          </button>
        )}

        {isLoggedIn && (
          <button
            type="button"
            className={`post-filter-toggle${filter === 'liked' ? ' is-active' : ''}`}
            aria-pressed={filter === 'liked'}
            aria-label={filter === 'liked' ? t('Show all posts') : t('Show liked posts')}
            title={filter === 'liked' ? t('Show all posts') : t('Show liked posts')}
            onClick={() => setFilter((current) => (current === 'liked' ? 'all' : 'liked'))}
          >
            <span className="material-symbols-rounded" aria-hidden="true">
              {filter === 'liked' ? 'favorite' : 'favorite_border'}
            </span>
            {tx('Liked{part}', {
  part: <span className="post-filter-count">{likedCount}</span>,
})}
          </button>
        )}

        {/* Other people's new posts do not appear by themselves; this fetches them. */}
        <button
          type="button"
          className="post-filter-toggle post-refresh"
          aria-label={t('Refresh posts')}
          title={t('Refresh posts')}
          onClick={() => load(true)}
          disabled={refreshing || data.loading}
        >
          <span className={`material-symbols-rounded${refreshing ? ' post-refresh-spin' : ''}`} aria-hidden="true">refresh</span>
        </button>
      </div>

      {cannotPost && (
        <p className="post-wait-note" id="post-wait-note" role="status">
          <span className="material-symbols-rounded" aria-hidden="true">schedule</span>
          {postingClosed
            ? t('Posting is paused for now. You can still read, like and share.')
            : t('Welcome! New accounts can share their first post after a short wait. You can post from {whenLabel}. Until then you can read, like and share.', { whenLabel: whenLabel(data.canPostAt) })}
        </p>
      )}

      {composing && (
        <PostForm
          initialContent={startText}
          onClose={() => setComposing(false)}
          onSaved={async () => { setComposing(false); await load(); }}
        />
      )}

      {data.loading ? <Loader variant="inline" label={t('Loading posts')} /> : visiblePosts.length === 0 ? (
        // Liked posts are their own list now, so an empty one is "none liked",
        // not "no posts" - unless more liked posts are still waiting to load.
        <p className="post-empty">
          {filter === 'liked'
            ? (data.hasMore ? t('Load more to see your other liked posts.') : t('You have not liked any posts yet.'))
            : filter === 'friends' ? t('No posts from your friends yet.') : t('No posts yet.')}
        </p>
      ) : (
        visiblePosts.map((post) => (
          <PostCard
            key={post._id}
            post={post}
            permalinkBase={data.permalinkBase}
            onChanged={(updated) => setData((d) => {
              const before = d.posts.find((p) => p._id === updated._id);
              const change = before ? Number(Boolean(updated.likedByMe)) - Number(Boolean(before.likedByMe)) : 0;
              return {
                ...d,
                posts: d.posts.map((p) => (p._id === updated._id ? updated : p)),
                likedCount: Math.max(0, d.likedCount + change),
              };
            })}
            onDeleted={(deleted) => setData((d) => ({
              ...d,
              posts: d.posts.filter((p) => p._id !== deleted._id),
              likedCount: Math.max(0, d.likedCount - (deleted.likedByMe ? 1 : 0)),
            }))}
            onBlocked={(authorId) => setData((d) => ({
              ...d,
              posts: d.posts.filter((p) => String(p.author?._id || p.author) !== String(authorId)),
            }))}
          />
        ))
      )}

      {!data.loading && <LoadMore hasMore={data.hasMore} busy={loadingMore} onMore={loadMore} />}
    </>
  );
}

// The camera icon for "Add photos" (drawn here: the icon font has no photo).
function AddPhotoIcon() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
      <path fill="currentColor" d="M19 7v2.99s-1.99.01-2 0V7h-3s.01-1.99 0-2h3V2h2v3h3v2h-3zm-3 4V8h-3V5H5c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2v-8h-3zM5 19l3-4 2 3 3-4 4 5H5z" />
    </svg>
  );
}

const MAX_PHOTOS = 4;
const VIDEO_SOURCES = 'YouTube, Instagram or Facebook';

// A post's words and up to four photos, or a video link (YouTube, Instagram
// or Facebook, reels and Shorts too) with an optional caption. The link is
// checked as it is typed, so a link that will not play is never posted. New
// photos are scaled down on the phone and uploaded when the post is saved.
function PostForm({ post, onClose, onSaved, initialContent = '' }) {
  const editing = Boolean(post);
  const toast = useToast();
  const [isVideo, setIsVideo] = useState(post ? Boolean(post.isVideo) : false);
  const [link, setLink] = useState(post && post.isVideo && post.video && !post.videoBroken ? post.video.url : (post && post.videoBroken && post.video ? post.video.url : ''));
  const [content, setContent] = useState(post ? (post.content || '') : initialContent);
  const [reference, setReference] = useState(post ? (post.reference || '') : '');
  // Photos already on the post ({ url }) and new ones picked here ({ file, preview }).
  const [photos, setPhotos] = useState(() => (post && post.images ? post.images.map((image) => ({ ...image })) : []));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef(null);

  useEffect(() => () => photos.forEach((photo) => photo.preview && URL.revokeObjectURL(photo.preview)), []); // eslint-disable-line react-hooks/exhaustive-deps

  const parsed = isVideo ? parseVideoLink(link) : null;
  // An ayah link in the words shows its card as it will look in the post.
  const composeAyah = !isVideo && !photos.length ? ayahLinkIn(content) : null;
  const linkProblem = isVideo && link.trim() && !parsed;
  const canSave = isVideo ? Boolean(parsed) : Boolean(content.trim() || photos.length);

  function pickPhotos(event) {
    const files = [...(event.target.files || [])].filter((file) => /^image\//.test(file.type));
    event.target.value = '';
    if (!files.length) return;
    const room = MAX_PHOTOS - photos.length;
    if (files.length > room) toast(tn(MAX_PHOTOS, 'A post can have up to {n} photo.', 'A post can have up to {n} photos.'));
    setPhotos((list) => [...list, ...files.slice(0, Math.max(0, room)).map((file) => ({ file, preview: URL.createObjectURL(file) }))]);
  }

  function removePhoto(index) {
    setPhotos((list) => {
      const gone = list[index];
      if (gone && gone.preview) URL.revokeObjectURL(gone.preview);
      return list.filter((_, i) => i !== index);
    });
  }

  async function submit() {
    setSaving(true);
    setError('');
    try {
      let images = [];
      if (!isVideo) {
        for (const photo of photos) {
          if (photo.url) { images.push({ url: photo.url, width: photo.width, height: photo.height }); continue; }
          const scaled = await scaleImage(photo.file);
          const result = await api.uploadImage(scaled);
          images.push(result.image);
        }
      }
      const payload = isVideo
        ? { isVideo: true, link: parsed.url, content: content.trim(), reference }
        : { isVideo: false, content, reference, images };
      const result = editing ? await api.update(post._id, payload) : await api.create(payload);
      await onSaved(result && result.post);
      if (editing) toast(t('Post updated'));
      else toast(t('Post shared'));
    } catch (err) {
      if (err.status === 401) setError(t('Sign in to save this post.'));
      else if (err.status === 403 && err.body?.error === 'account-too-new') {
        setError(t('New accounts wait a little before posting. You can share your first post {whenLabel}.', { whenLabel: whenLabel(err.body.allowedAt) }));
      }
      else if (err.body?.error === 'bad-video-link') setError(t('This link isn’t a video that can play here. Paste a {sources} link.', { sources: VIDEO_SOURCES }));
      else if (err.body?.error === 'storage-not-configured') setError(t('Photos can’t be added right now. Try again later, or post without them.'));
      else if (err.body?.error === 'too-large') setError(t('That photo is too large. Try another one.'));
      else if (err.message === 'decode' || err.message === 'encode' || err.message === 'canvas') setError(t('That photo could not be read. Try another one.'));
      else if (err.body?.error === 'posting-closed') setError(t('Posting is paused for now. Please try again later.'));
      else if (err.body?.error === 'posts-daily-limit') setError(t('Today’s posts are full. Please try again tomorrow.'));
      else if (err.status === 403) setError(t('You can only edit your own posts.'));
      else if (err.status === 429 && err.body?.error === 'rate-limited') {
        // Under a minute is said in seconds: "in 1 minute" for a 20-second gap reads as a long wait.
        const seconds = Math.max(1, Math.ceil(Number(err.body.retryAfter) || 0));
        const minutes = Math.ceil(seconds / 60);
        const wait = seconds < 60 ? tn(seconds, '{n} second', '{n} seconds') : tn(minutes, '{n} minute', '{n} minutes');
        setError(t('You are posting too often. Try again in {wait}.', { wait }));
      }
      else setError(editing ? t('Could not save those changes.') : t('Could not save that post.'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="container1">
      <div className="card-header">
        <h3>{editing ? (isVideo ? t('Edit Video') : t('Edit Post')) : t('New Post')}</h3>
      </div>

      {!editing && (
        <div className="post-compose-types" role="group" aria-label={t('Post type')}>
          <button type="button" className={`btn ${isVideo ? 'btn-outline' : 'btn-primary'}`}
                  onClick={() => setIsVideo(false)} aria-pressed={!isVideo}>
            <span className="material-symbols-rounded" aria-hidden="true">edit_note</span>
            {t('Post')}
          </button>
          <button type="button" className={`btn ${isVideo ? 'btn-primary' : 'btn-outline'}`}
                  onClick={() => setIsVideo(true)} aria-pressed={isVideo}>
            <span className="material-symbols-rounded" aria-hidden="true">videocam</span>
            {t('Video or reel')}
          </button>
        </div>
      )}

      {isVideo && (
        <div className="post-video-field">
          <div className="form-floating">
            <input className={`form-control${linkProblem ? ' is-invalid' : ''}`} type="url" inputMode="url" value={link}
                   onChange={(e) => setLink(e.target.value)} placeholder="https://youtu.be/..."
                   aria-invalid={linkProblem || undefined} aria-describedby="post-video-help" />
            <label>{t('Video link')}</label>
          </div>
          <p id="post-video-help" className={`post-video-help${linkProblem ? ' is-error' : parsed ? ' is-ok' : ''}`}>
            {linkProblem
              ? t('This link isn’t a video that can play here. Paste a {sources} link.', { sources: VIDEO_SOURCES })
              : parsed
                ? t('{source} {kind} – ready to post.', {
                  source: { youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook' }[parsed.provider],
                  kind: parsed.kind === 'short' ? t('Short') : parsed.kind === 'reel' ? t('reel') : t('video'),
                })
                : t('YouTube videos and Shorts, Instagram Reels and Facebook videos and Reels.')}
          </p>
        </div>
      )}

      <MentionTextarea fieldClassName="form-floating" rows={isVideo ? 2 : 4} value={content} onChange={setContent}
                placeholder={isVideo ? t('Say something about it (optional)') : t('Write something… @ to tag a friend')}>
        <label>{isVideo ? t('Caption (optional)') : t('Content')}</label>
      </MentionTextarea>
      {!isVideo && composeAyah && <AyahPreview surahNo={composeAyah.surahNo} ayahNo={composeAyah.ayahNo} />}

      {!isVideo && (
        <div className="post-photos-field">
          {photos.length > 0 && (
            <div className="post-photos-picked">
              {photos.map((photo, index) => (
                <div className="post-photo-thumb" key={photo.url || photo.preview}>
                  <img src={photo.url || photo.preview} alt="" />
                  <button type="button" aria-label={t('Remove photo {n}', { n: index + 1 })} onClick={() => removePhoto(index)} disabled={saving}>
                    <span className="material-symbols-rounded" aria-hidden="true">close</span>
                  </button>
                </div>
              ))}
            </div>
          )}
          {photos.length < MAX_PHOTOS && (
            <button type="button" className="btn btn-outline post-add-photos" onClick={() => fileRef.current && fileRef.current.click()} disabled={saving}>
              <AddPhotoIcon />
              {photos.length ? t('Add more photos') : t('Add photos')}
              <span className="post-add-photos-count">{photos.length}/{MAX_PHOTOS}</span>
            </button>
          )}
          <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" multiple hidden onChange={pickPhotos} />
        </div>
      )}

      <div className="form-floating">
        <input className="form-control" type="text" value={reference} onChange={(e) => setReference(e.target.value)}
               placeholder={t('Reference')} />
        <label>{t('Reference')}</label>
      </div>

      {error && <div className="auth-alert" role="alert"><span className="material-symbols-rounded">error</span>{error}</div>}

      <div className="new-task">
        <button type="button" className="btn btn-primary" onClick={submit} disabled={saving || !canSave}>
          <span className="material-symbols-rounded" aria-hidden="true">check</span>
          {saving ? t('Saving…') : editing ? t('Save changes') : t('Save')}
        </button>
        <button type="button" className="btn btn-outline" onClick={onClose}>{t('Cancel')}</button>
      </div>
    </div>
  );
}

export function PostPage() {
  const { id } = useParams();
  const location = useLocation();
  const openComments = new URLSearchParams(location.search).get('comments') === '1';
  const navigate = useNavigate();
  const [state, setState] = useState({ loading: true, post: null, permalinkBase: '' });

  useEffect(() => {
    let cancelled = false;
    setState({ loading: true, post: null, permalinkBase: '' });
    api.one(id)
      .then((data) => { if (!cancelled) setState({ loading: false, post: data.post, permalinkBase: data.permalinkBase || '' }); })
      .catch(() => { if (!cancelled) setState({ loading: false, post: null, permalinkBase: '' }); });
    return () => { cancelled = true; };
  }, [id]);

  if (state.loading) return <Loader variant="page" label={t('Loading post')} />;
  if (!state.post) return <NotFound />;

  const post = state.post;
  return (
    <>
      <div className="page-header">
        <h1>{t('Post')}</h1>
        <p>
          {post.author && post.author.username ? (
            <Link className="post-author" to={`/u/${post.author.username}`}>
              <Avatar className="post-author-avatar" src={post.author.avatarUrl}
                      name={post.author.name || post.author.username} />
              <span className="post-author-name">{post.author.name || post.author.username}</span>
              {post.author.name && post.author.name !== post.author.username && (
                <span className="post-author-handle">@{post.author.username}</span>
              )}
            </Link>
          ) : post.authorName ? (
            <span className="post-author post-author-anonymous">{post.authorName}</span>
          ) : null}
        </p>
      </div>

      <PostCard
        post={post}
        permalinkBase={state.permalinkBase}
        onChanged={(updated) => setState((s) => ({ ...s, post: updated }))}
        onDeleted={() => navigate('/posts')}
        onBlocked={() => navigate('/posts')}
        openComments={openComments}
      />
      <p className="post-back"><Link to="/posts">{t('← Back to all posts')}</Link></p>
    </>
  );
}

export function ProfilePage() {
  const { username } = useParams();
  const { isLoggedIn } = useSession();
  const { refresh: refreshBadge } = useUnreadNotifications();
  const toast = useToast();
  const ask = useConfirm();
  const navigate = useNavigate();
  const [state, setState] = useState({ loading: true, data: null });
  // One flag for the friendship controls; the profile is re-read after every
  // action so the badge and the button can never disagree.
  const [friendBusy, setFriendBusy] = useState(false);
  const [tab, setTab] = useState('posts');
  // Friend requests are answered from the profile now, so pending lists are
  // fetched only when the viewer is looking at their own profile.
  const [pending, setPending] = useState({ incoming: [], outgoing: [] });
  const [query, setQuery] = useState('');
  const [results, setResults] = useState(null);
  const [searching, setSearching] = useState(false);
  // "People you may know" strip at the top of the owner's friends tab.
  const [suggestions, setSuggestions] = useState([]);

  const [loadingMore, setLoadingMore] = useState(false);

  const reload = useCallback(async () => {
    try {
      const data = await api.profile(username);
      // A re-read after a friend action brings back only the newest page.
      // Keep the older posts the reader had already loaded below it.
      setState((prev) => {
        const loaded = prev.data && Array.isArray(prev.data.posts) ? prev.data.posts : [];
        const fresh = data.posts || [];
        const oldest = fresh.length ? fresh[fresh.length - 1]._id : null;
        const older = oldest ? loaded.filter((post) => post._id < oldest) : [];
        if (!older.length) return { loading: false, data };
        return {
          loading: false,
          data: { ...data, posts: fresh.concat(older), hasMore: prev.data.hasMore, nextCursor: prev.data.nextCursor },
        };
      });
      return data;
    } catch (err) {
      setState({ loading: false, data: null });
      return null;
    }
  }, [username]);

  const loadPending = useCallback(async () => {
    try {
      const data = await friendsApi.list();
      setPending({ incoming: data.incoming || [], outgoing: data.outgoing || [] });
    } catch (err) {
      // The friend list on the profile is still usable without the pending rows.
    }
  }, []);

  const loadSuggestions = useCallback(async () => {
    try {
      const data = await friendsApi.suggestions();
      setSuggestions(data.users || []);
    } catch (err) {
      // The row is an extra; the rest of the friends tab stands without it.
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    setState({ loading: true, data: null });
    api.profile(username)
      .then((data) => { if (!cancelled) setState({ loading: false, data }); })
      .catch(() => { if (!cancelled) setState({ loading: false, data: null }); });
    return () => { cancelled = true; };
  }, [username]);

  const ownsProfile = Boolean(state.data && state.data.isOwner && isLoggedIn);

  useEffect(() => {
    if (!ownsProfile) return;
    loadPending();
    loadSuggestions();
  }, [ownsProfile, loadPending, loadSuggestions]);

  async function addFriend(target) {
    if (!isLoggedIn) {
      navigate('/login');
      return;
    }
    setFriendBusy(true);
    try {
      await friendsApi.request(target);
      toast(t('Friend request sent'));
      setResults((current) => (current || []).map((entry) => (
        entry.username === target ? { ...entry, relation: 'outgoing' } : entry
      )));
      // The card has served its purpose; leaving it would offer a second Add.
      setSuggestions((current) => current.filter((entry) => entry.username !== target));
      await reload();
      if (ownsProfile) await loadPending();
      refreshBadge();
    } catch (err) {
      toast(
        err && err.status === 404 ? t('That username could not be found.') : t('Could not send that request.'),
        { kind: 'error' }
      );
    } finally {
      setFriendBusy(false);
    }
  }

  async function acceptFriend(friendshipId) {
    setFriendBusy(true);
    try {
      await friendsApi.accept(friendshipId);
      toast(t('Friend request accepted'));
      setResults((current) => (current || []).map((entry) => (
        entry.friendshipId === friendshipId ? { ...entry, relation: 'friends' } : entry
      )));
      await reload();
      if (ownsProfile) await loadPending();
      refreshBadge();
    } catch (err) {
      toast(t('Could not accept that request.'), { kind: 'error' });
    } finally {
      setFriendBusy(false);
    }
  }

  async function declineFriend(friendshipId) {
    setFriendBusy(true);
    try {
      await friendsApi.decline(friendshipId);
      toast(t('Friend request declined'), { kind: 'delete' });
      setResults((current) => (current || []).map((entry) => (
        entry.friendshipId === friendshipId ? { ...entry, relation: 'none', friendshipId: null } : entry
      )));
      await reload();
      if (ownsProfile) await loadPending();
      // Declining deletes the row, so they are suggestible again.
      if (ownsProfile) await loadSuggestions();
      refreshBadge();
    } catch (err) {
      toast(t('Could not decline that request.'), { kind: 'error' });
    } finally {
      setFriendBusy(false);
    }
  }

  async function removeFriend(target) {
    const ok = await ask({
      title: t('Remove {target}?', { target }),
      message: t('You can send a new friend request later.'),
      confirmLabel: t('Remove'),
      danger: true,
    });
    if (!ok) return;
    setFriendBusy(true);
    try {
      await friendsApi.remove(target);
      toast(t('Friend removed'), { kind: 'delete' });
      setResults((current) => (current || []).map((entry) => (
        entry.username === target ? { ...entry, relation: 'none', friendshipId: null } : entry
      )));
      await reload();
      if (ownsProfile) await loadPending();
      // A removed friend is a candidate again.
      if (ownsProfile) await loadSuggestions();
      refreshBadge();
    } catch (err) {
      toast(t('Could not remove that friend.'), { kind: 'error' });
    } finally {
      setFriendBusy(false);
    }
  }

  // Blocking is a viewer-side action, so it lives on the profile rather than
  // only on the account page. The server also deletes the friendship row; the
  // confirm text says so before the person commits, because that part cannot
  // be undone by unblocking.
  async function blockUser() {
    if (friendBusy || !state.data) return;
    const { owner, friendship: relation } = state.data;
    const target = owner.username || 'this account';
    const isFriend = relation && relation.state === 'friends';

    const ok = await ask({
      title: isFriend
        ? t('Block @{target} and remove them as a friend?', { target })
        : t('Block @{target}?', { target }),
      message: isFriend
        ? t('Blocking removes them from your friends and hides their posts and profile from you. They are not told, and unblocking will not restore the friendship.')
        : t('Their posts and profile will be hidden from you. They are not told, and you can unblock them later.'),
      confirmLabel: t('Block'),
      danger: true,
    });
    if (!ok) return;

    setFriendBusy(true);
    try {
      await api.block(owner.id);
      toast(t('Blocked @{target}', { target }), { kind: 'delete' });
      await reload();
    } catch (err) {
      toast(t('Could not block that account.'), { kind: 'error' });
    } finally {
      setFriendBusy(false);
    }
  }

  async function unblockUser() {
    if (friendBusy || !state.data) return;
    const target = state.data.owner.username || 'that account';

    setFriendBusy(true);
    try {
      await api.unblock(state.data.owner.id);
      toast(t('Unblocked @{target}', { target }));
      await reload();
    } catch (err) {
      toast(t('Could not unblock that account.'), { kind: 'error' });
    } finally {
      setFriendBusy(false);
    }
  }

  async function cancelRequest(entry) {
    const ok = await ask({
      title: t('Cancel your request to {personName}?', { personName: personName(entry) }),
      message: t('They will no longer see it.'),
      confirmLabel: t('Cancel request'),
      danger: true,
    });
    if (!ok) return;
    setFriendBusy(true);
    try {
      await friendsApi.remove(entry.username);
      toast(t('Friend request cancelled'), { kind: 'delete' });
      await reload();
      await loadPending();
      refreshBadge();
    } catch (err) {
      toast(t('Could not cancel that request.'), { kind: 'error' });
    } finally {
      setFriendBusy(false);
    }
  }

  async function search(event) {
    event.preventDefault();
    const term = query.trim();
    if (term.length < 2) {
      setResults([]);
      return;
    }
    setSearching(true);
    try {
      const data = await friendsApi.search(term);
      setResults(data.users || []);
    } catch (err) {
      setResults([]);
      toast(t('Could not search usernames.'), { kind: 'error' });
    } finally {
      setSearching(false);
    }
  }

  if (state.loading) return <Loader variant="page" label={t('Loading profile')} />;
  if (!state.data) return <NotFound />;

  const { owner, posts, permalinkBase, isOwner, blocked = false, friendship, friendCount, friends = [] } = state.data;
  // The profile's total, which is more than the posts loaded so far.
  const postCount = typeof state.data.postCount === 'number' ? state.data.postCount : posts.length;

  const loadMorePosts = async () => {
    if (loadingMore || !state.data.hasMore || !state.data.nextCursor) return;
    setLoadingMore(true);
    try {
      const page = await api.profile(username, { before: state.data.nextCursor });
      setState((s) => (s.data ? {
        ...s,
        data: { ...s.data, posts: appendPosts(s.data.posts, page.posts), hasMore: Boolean(page.hasMore), nextCursor: page.nextCursor || null },
      } : s));
    } catch (err) {
      // Leave the button in place so the reader can try again.
    } finally {
      setLoadingMore(false);
    }
  };
  const relationship = friendship ? friendship.state : 'none';
  const ownerName = owner.displayName || owner.name || owner.username;
  const shareUrl = (permalinkBase || '') + '/u/' + owner.username;

  return (
    <>
      <div className="profile-header">
        <button
          type="button"
          className="profile-share-btn"
          data-share-url={shareUrl}
          title={t('Share profile')}
          aria-label={t('Share profile')}
        >
          <span className="material-symbols-rounded" aria-hidden="true">share</span>
        </button>
        <Avatar className="profile-avatar" src={owner.avatarUrl} name={ownerName} />
        <div className="profile-meta">
          <h1 className="profile-handle">{ownerName}</h1>
          {/* Only when the friendly name is not just the handle again. */}
          {personHandle(owner) && (
            <p className="profile-handle-sub">{personHandle(owner)}</p>
          )}
          <p className="profile-stats">
            <strong>{postCount}</strong> {postCount === 1 ? 'post' : 'posts'}
            <span className="profile-stat-sep">·</span>
            <strong>{friendCount || 0}</strong> {(friendCount || 0) === 1 ? 'friend' : 'friends'}
            {isOwner && <span className="profile-badge">{t('This is you')}</span>}
            {!isOwner && blocked && <span className="profile-badge profile-badge-blocked">{t('Blocked')}</span>}
            {!isOwner && !blocked && relationship === 'friends' && <span className="profile-badge">{t('Friends')}</span>}
          </p>
        </div>
        <div className="profile-actions">
          {!isOwner && !blocked && relationship === 'none' && (
            <button type="button" className="btn btn-primary" disabled={friendBusy} onClick={() => addFriend(owner.username)}>
              <span className="material-symbols-rounded icon-inline" aria-hidden="true">person_add</span>
              {t('Add friend')}
            </button>
          )}
          {!isOwner && !blocked && relationship === 'outgoing' && (
            <span className="profile-friend-state">{t('Request sent')}</span>
          )}
          {!isOwner && !blocked && relationship === 'incoming' && friendship && (
            <div className="profile-friend-actions">
              <button type="button" className="btn btn-primary" disabled={friendBusy}
                      onClick={() => acceptFriend(friendship.friendshipId)}>
                <span className="material-symbols-rounded" aria-hidden="true">check</span>
                {t('Accept')}
              </button>
              <button type="button" className="btn btn-outline" disabled={friendBusy}
                      onClick={() => declineFriend(friendship.friendshipId)}>
                <span className="material-symbols-rounded" aria-hidden="true">close</span>
                {t('Decline')}
              </button>
            </div>
          )}
          {!isOwner && !blocked && relationship === 'friends' && (
            <button type="button" className="btn btn-outline" disabled={friendBusy} onClick={() => removeFriend(owner.username)}>
              <span className="material-symbols-rounded" aria-hidden="true">person_remove</span>
              {t('Remove friend')}
            </button>
          )}
          {!isOwner && blocked && (
            <button type="button" className="btn btn-outline" disabled={friendBusy} onClick={unblockUser}>
              <span className="material-symbols-rounded" aria-hidden="true">lock_open</span>
              {t('Unblock')}
            </button>
          )}
          {!isOwner && !blocked && isLoggedIn && (
            <button type="button" className="btn btn-danger-outline" disabled={friendBusy} onClick={blockUser}>
              <span className="material-symbols-rounded icon-inline" aria-hidden="true">block</span>
              {t('Block')}
            </button>
          )}
        </div>
      </div>

      {blocked ? (
        <div className="profile-blocked-panel">
          <span className="material-symbols-rounded" aria-hidden="true">block</span>
          <h2>{tx('You blocked {ownerName}{text}', {
  ownerName: ownerName,
  text: personHandle(owner) ? ` (${personHandle(owner)})` : '',
})}</h2>
          <p>{t('Their posts and friend list are hidden from you. Unblock them to see this profile again.')}</p>
        </div>
      ) : (
        <>
          {/* The header above is rendered once and the navigator sits under it, so
              switching sections never redraws who you are looking at. */}
          <div className="profile-tabs" role="tablist" aria-label={t('Profile sections')}>
            <button
              type="button"
              role="tab"
              id="profile-tab-posts"
              aria-selected={tab === 'posts'}
              aria-controls="profile-panel-posts"
              className={`profile-tab${tab === 'posts' ? ' is-active' : ''}`}
              onClick={() => setTab('posts')}
            >
              <span className="material-symbols-rounded" aria-hidden="true">post</span>
              {tx('Posts{part}', {
  part: <span className="profile-tab-count">{postCount}</span>,
})}
            </button>
            <button
              type="button"
              role="tab"
              id="profile-tab-friends"
              aria-selected={tab === 'friends'}
              aria-controls="profile-panel-friends"
              className={`profile-tab${tab === 'friends' ? ' is-active' : ''}`}
              onClick={() => setTab('friends')}
            >
              <span className="material-symbols-rounded" aria-hidden="true">group</span>
              {tx('Friends{part}', {
  part: <span className="profile-tab-count">{friendCount || 0}</span>,
})}
            </button>
          </div>

          {tab === 'posts' ? (
            <div className="profile-panel" role="tabpanel" id="profile-panel-posts" aria-labelledby="profile-tab-posts">
              {posts.length === 0 ? (
                <p className="post-empty">{isOwner ? t('You have not posted anything yet.') : t('This user has not posted anything yet.')}</p>
              ) : (
                posts.map((post) => (
                  <PostCard
                    key={post._id}
                    post={post}
                    permalinkBase={permalinkBase}
                    // The profile payload leaves `author` as an id, so ownership comes
                    // from the profile-level flag rather than from the post itself.
                    canManage={isOwner}
                    onChanged={(updated) => setState((s) => (s.data ? {
                      ...s,
                      data: { ...s.data, posts: s.data.posts.map((p) => (p._id === updated._id ? updated : p)) },
                    } : s))}
                    onDeleted={(deleted) => setState((s) => (s.data ? {
                      ...s,
                      data: {
                        ...s.data,
                        posts: s.data.posts.filter((p) => p._id !== deleted._id),
                        postCount: typeof s.data.postCount === 'number' ? Math.max(0, s.data.postCount - 1) : s.data.postCount,
                      },
                    } : s))}
                    onBlocked={() => setState((s) => (s.data ? {
                      ...s,
                      data: {
                        ...s.data,
                        // A block from a post card on this page is the same
                        // viewer-side state the header handles: drop the posts
                        // and friendship so the panel replaces the tabs, rather
                        // than leaving an empty profile with a live Block button.
                        blocked: true,
                        posts: [],
                        friends: [],
                        friendCount: 0,
                        friendship: { state: 'none' },
                      },
                    } : s))}
                  />
                ))
              )}
              <LoadMore hasMore={Boolean(state.data.hasMore)} busy={loadingMore} onMore={loadMorePosts} />
            </div>
          ) : (
            <div className="profile-panel profile-friends" role="tabpanel" id="profile-panel-friends" aria-labelledby="profile-tab-friends">
              {isOwner && (
                <>
                  {/* The same "people you may know" idea as Instagram: a row of
                      identity cards that scrolls sideways, each one offering the
                      single action that matters here - Add. */}
                  {suggestions.length > 0 && (
                    <section className="profile-friends-block" aria-label={t('Suggested friends')}>
                      <h3 className="profile-friends-title">{t('Suggested for you')}</h3>
                      <div className="friend-suggestions-scroll">
                        {suggestions.map((entry) => (
                          <article className="friend-suggestion" key={entry.id}>
                            <Link
                              className="friend-suggestion-avatar"
                              to={`/u/${entry.username}`}
                              aria-label={t('Open {personName}’s profile', { personName: personName(entry) })}
                            >
                              <Avatar className="avatar-fill" src={entry.avatarUrl} name={personName(entry)} />
                            </Link>
                            <Link className="friend-suggestion-handle" to={`/u/${entry.username}`}>
                              {personName(entry)}
                            </Link>
                            {personHandle(entry) && (
                              <span className="friend-suggestion-sub">{personHandle(entry)}</span>
                            )}
                            <span className="friend-suggestion-meta">
                              {entry.mutualCount > 0
                                ? tn(entry.mutualCount, '{n} mutual friend', '{n} mutual friends')
                                : t('New here')}
                            </span>
                            <button
                              type="button"
                              className="friend-suggestion-add"
                              disabled={friendBusy}
                              onClick={() => addFriend(entry.username)}
                            >
                              <span className="material-symbols-rounded" aria-hidden="true">person_add</span>
                              {t('Add')}
                            </button>
                          </article>
                        ))}
                      </div>
                    </section>
                  )}

                  <form className="friend-search" onSubmit={search}>
                    <input
                      className="form-control"
                      type="search"
                      value={query}
                      placeholder={t('Find by username')}
                      aria-label={t('Find friends by username')}
                      autoComplete="off"
                      autoCapitalize="none"
                      spellCheck="false"
                      onChange={(event) => setQuery(event.target.value)}
                    />
                    <button type="submit" className="btn btn-primary" disabled={searching || query.trim().length < 2}>
                      <span className="material-symbols-rounded" aria-hidden="true">search</span>
                      {searching ? t('Searching…') : t('Search')}
                    </button>
                  </form>

                  {results !== null && (
                    <div className="friend-result-list">
                      {results.length === 0 ? (
                        <p className="friend-empty">{t('No usernames matched.')}</p>
                      ) : (
                        results.map((entry) => (
                          <div className="friend-result" key={entry.id}>
                            <Avatar className="friend-avatar" src={entry.avatarUrl} name={personName(entry)} />
                            <div className="friend-identity">
                              <Link className="friend-handle" to={`/u/${entry.username}`}>{personName(entry)}</Link>
                              {personHandle(entry) && <span className="friend-since">{personHandle(entry)}</span>}
                            </div>
                            <div className="friend-action">
                              {entry.relation === 'friends' && <span className="friend-relation">{t('Friends')}</span>}
                              {entry.relation === 'outgoing' && <span className="friend-relation">{t('Requested')}</span>}
                              {entry.relation === 'incoming' && (
                                <button
                                  type="button"
                                  className="btn btn-primary btn-sm"
                                  disabled={friendBusy}
                                  onClick={() => acceptFriend(entry.friendshipId)}
                                >
                                  <span className="material-symbols-rounded" aria-hidden="true">check</span>
                                  {t('Accept')}
                                </button>
                              )}
                              {entry.relation === 'none' && (
                                <button
                                  type="button"
                                  className="btn btn-outline btn-sm"
                                  disabled={friendBusy}
                                  onClick={() => addFriend(entry.username)}
                                >
                                  <span className="material-symbols-rounded" aria-hidden="true">person_add</span>
                                  {t('Add friend')}
                                </button>
                              )}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  )}

                  {pending.incoming.length > 0 && (
                    <section className="profile-friends-block">
                      <h3 className="profile-friends-title">{t('Requests')}</h3>
                      <div className="friends-list">
                        {pending.incoming.map((entry) => (
                          <div className="friend-row" key={entry.friendshipId}>
                            <Avatar className="friend-avatar" src={entry.avatarUrl} name={personName(entry)} />
                            <div className="friend-identity">
                              <Link className="friend-handle" to={`/u/${entry.username}`}>{personName(entry)}</Link>
                              <span className="friend-since">{personHandle(entry) || t('Wants to be friends')}</span>
                            </div>
                            <div className="friend-action">
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                disabled={friendBusy}
                                onClick={() => acceptFriend(entry.friendshipId)}
                              >
                                <span className="material-symbols-rounded" aria-hidden="true">check</span>
                                {t('Accept')}
                              </button>
                              <button
                                type="button"
                                className="btn btn-outline btn-sm"
                                disabled={friendBusy}
                                onClick={() => declineFriend(entry.friendshipId)}
                              >
                                <span className="material-symbols-rounded" aria-hidden="true">close</span>
                                {t('Decline')}
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </section>
                  )}

                  {pending.outgoing.length > 0 && (
                    <section className="profile-friends-block">
                      <h3 className="profile-friends-title">{t('Sent requests')}</h3>
                      <div className="friends-list">
                        {pending.outgoing.map((entry) => (
                          <div className="friend-row" key={entry.friendshipId}>
                            <Avatar className="friend-avatar" src={entry.avatarUrl} name={personName(entry)} />
                            <div className="friend-identity">
                              <Link className="friend-handle" to={`/u/${entry.username}`}>{personName(entry)}</Link>
                              <span className="friend-since">{personHandle(entry) || t('Request sent')}</span>
                            </div>
                            <button
                              type="button"
                              className="friend-remove"
                              title={t('Cancel request')}
                              aria-label={t('Cancel friend request to {personName}', { personName: personName(entry) })}
                              disabled={friendBusy}
                              onClick={() => cancelRequest(entry)}
                            >
                              <span className="material-symbols-rounded" aria-hidden="true">close</span>
                            </button>
                          </div>
                        ))}
                      </div>
                    </section>
                  )}
                </>
              )}

              <section className="profile-friends-block">
                <h3 className="profile-friends-title">
                  {isOwner ? t('Your friends') : t('{ownerName}\'s friends', { ownerName })}
                </h3>
                {friends.length === 0 ? (
                  <p className="friend-empty">
                    {isOwner
                      ? `No friends yet. Share /u/${owner.username} to get requests.`
                      : t('No friends yet.')}
                  </p>
                ) : (
                  <div className="friends-list">
                    {friends.map((friend) => (
                      <div className="friend-row" key={friend.id}>
                        <Avatar className="friend-avatar" src={friend.avatarUrl} name={personName(friend)} />
                        <div className="friend-identity">
                          <Link className="friend-handle" to={`/u/${friend.username}`}>{personName(friend)}</Link>
                          <span className="friend-since">
                            {tx('{personHandle}Friends since {localeDateString}', {
                              personHandle: personHandle(friend) && `${personHandle(friend)} · `,
                              localeDateString: new Date(friend.since).toLocaleDateString(locale('en-GB'), { day: '2-digit', month: 'short', year: 'numeric' }),
                            })}
                          </span>
                        </div>
                        {isOwner && (
                          <button
                            type="button"
                            className="friend-remove"
                            aria-label={t('Remove {personName}', { personName: personName(friend) })}
                            title={t('Remove friend')}
                            disabled={friendBusy}
                            onClick={() => removeFriend(friend.username)}
                          >
                            <span className="material-symbols-rounded" aria-hidden="true">close</span>
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}
        </>
      )}
    </>
  );
}
