import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { friendChallenges, friends as friendsApi, notifications as notificationsApi } from '../services/api';
import { useSession } from '../hooks/useSession.jsx';
import { useUnreadNotifications } from '../hooks/useNotifications.jsx';
import { useToast, useErrorToast } from '../components/ToastProvider';
import Loader from '../components/Loader';
import { t, locale, tx, tn } from '../i18n';

// One centre for everything someone else did TO you: friend requests, shared
// challenge invitations, and the acceptance notices that follow. The phone
// header's bell and the sidebar item both point here.
//
// Friends themselves live on the profile's Friends tab, so this page stays a
// feed of events. Requests are still actionable here because answering them is
// the reason the bell lit up.

const ICONS = {
  friend_request: 'person_add',
  friend_accepted: 'groups',
  challenge_invite: 'emoji_events',
  challenge_accepted: 'local_fire_department',
  challenge_declined: 'close',
  new_post: 'edit_note',
  post_like: 'favorite',
  post_comment: 'chat_bubble',
  post_mention: 'account_circle',
  admin_announcement: 'campaign',
  admin_reply: 'reply',
  challenge_reminder: 'emoji_events',
  challenge_friend_reminder: 'groups',
};

function timeAgo(value) {
  if (!value) return '';
  const then = new Date(value).getTime();
  if (!Number.isFinite(then)) return '';
  const seconds = Math.max(0, Math.round((Date.now() - then) / 1000));
  if (seconds < 60) return t('Just now');
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return t('{minutes} min ago', { minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 24) return t('{hours} hr ago', { hours });
  const days = Math.round(hours / 24);
  if (days < 7) return tn(days, '{n} day ago', '{n} days ago');
  return new Date(value).toLocaleDateString(locale('en-GB'), {
    day: '2-digit', month: 'short', year: 'numeric',
  });
}

export default function NotificationsPage() {
  const { isLoggedIn, username } = useSession();
  const { refresh: refreshBadge } = useUnreadNotifications();
  const toast = useToast();

  // `saved` is true when the list is what this device kept from last time
  // (no connection): it can be read, but nothing on it can be answered.
  const [feed, setFeed] = useState({ loading: true, items: [], unread: 0, saved: false });
  const [busy, setBusy] = useState('');
  // A list that could not be loaded is said in the page. An answer that
  // could not be sent is a popup: the request may be far down the list.
  const [loadError, setLoadError] = useState('');
  const setError = useErrorToast();

  const load = useCallback(async () => {
    setLoadError('');
    try {
      const data = await notificationsApi.list();
      setFeed({
        loading: false,
        items: data.items || [],
        unread: Number(data.unread) || 0,
        saved: Boolean(data.fromKeptAnswer),
      });
    } catch (err) {
      setFeed((current) => ({ ...current, loading: false }));
      setLoadError(t('Could not load your notifications.'));
    }
  }, []);

  useEffect(() => {
    if (isLoggedIn) load();
  }, [isLoggedIn, load]);

  // Runs one action, then reloads the feed and the badge together, so an
  // accepted request cannot leave the bell disagreeing with the list.
  async function run(key, action, success) {
    if (busy) return false;
    setBusy(key);
    setError('');
    try {
      await action();
      await load();
      await refreshBadge();
      if (success) toast(success);
      return true;
    } catch (err) {
      if (err && err.status === 404) {
        // Already answered somewhere else, withdrawn, or deleted. Reading
        // the list again takes the row away (the server clears what can no
        // longer be answered), so say so once instead of leaving it there
        // with buttons that only fail.
        await load();
        await refreshBadge();
        toast(t('That request is no longer available.'));
      } else {
        setError(t('That action could not be completed.'));
      }
      return false;
    } finally {
      setBusy('');
    }
  }

  const acceptFriend = (friendshipId) => run(
    `accept-${friendshipId}`,
    () => friendsApi.accept(friendshipId),
    t('Friend request accepted')
  );

  const declineFriend = (friendshipId) => run(
    `decline-${friendshipId}`,
    () => friendsApi.decline(friendshipId),
    t('Friend request declined')
  );

  const respondChallenge = (challengeId, action) => run(
    `${action}-${challengeId}`,
    () => friendChallenges.respond(challengeId, action),
    action === 'accept' ? t('Challenge joined') : t('Invitation declined')
  );

  const markAllRead = () => run('read-all', () => notificationsApi.readAll());

  async function openItem(item) {
    if (!item.read) {
      try {
        await notificationsApi.read(item.id);
        setFeed((current) => ({
          ...current,
          unread: Math.max(0, current.unread - 1),
          items: current.items.map((entry) => (entry.id === item.id ? { ...entry, read: true } : entry)),
        }));
        refreshBadge();
      } catch (err) {
        // Opening the destination matters more than the read receipt.
      }
    }
  }

  // Session unknown: wait rather than flash the sign-in gate at a signed-in
  // reader. The gate below must come BEFORE the feed's loading branch, because
  // a guest never starts a feed request.
  if (isLoggedIn === null) {
    return (
      <>
        <div className="page-header">
          <h1>{t('Notifications')}</h1>
          <p>{t('Friend requests and challenge invitations')}</p>
        </div>
        <Loader variant="inline" label={t('Loading notifications')} />
      </>
    );
  }

  if (isLoggedIn === false) {
    return (
      <>
        <div className="page-header">
          <h1>{t('Notifications')}</h1>
          <p>{t('Friend requests and challenge invitations')}</p>
        </div>
        <div className="gate-notice">
          <span className="gate-icon material-symbols-rounded" aria-hidden="true">lock</span>
          <div className="gate-body">
            <h2 className="gate-title">{t('Sign in to see your notifications')}</h2>
            <p className="gate-text">
              {t('Friend requests and shared challenge updates live on your account, so this tab needs one.')}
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

  if (feed.loading) {
    return (
      <>
        <div className="page-header">
          <h1>{t('Notifications')}</h1>
          <p>{t('Friend requests and challenge invitations')}</p>
        </div>
        <Loader variant="inline" label={t('Loading notifications')} />
      </>
    );
  }

  return (
    <>
      <div className="page-header page-header-with-action">
        <div>
          <h1>{t('Notifications')}</h1>
          <p>{t('Friend requests, challenge invitations, and recent activity')}</p>
        </div>
        <div className="notif-toolbar">
          {feed.unread > 0 && (
            <span className="notif-count-pill">{tx('{unread} unread', {
  unread: feed.unread,
})}</span>
          )}
          <button
            type="button"
            className="btn btn-outline"
            onClick={markAllRead}
            disabled={busy === 'read-all' || feed.unread === 0}
          >
            <span className="material-symbols-rounded" aria-hidden="true">task_alt</span>
            {t('Mark all read')}
          </button>
        </div>
      </div>

      {loadError && (
        <div className="auth-alert" role="alert">
          <span className="material-symbols-rounded">error</span>
          {loadError}
        </div>
      )}

      {feed.items.length === 0 ? (
        <div className="notif-empty">
          <span className="notif-empty-icon material-symbols-rounded" aria-hidden="true">notifications</span>
          <strong>{t('Nothing here yet.')}</strong>
          <p>
            {tx('Requests and challenge invitations will show up here. {link}.', {
  link: <Link className="notif-link" to={username ? `/u/${username}` : '/account'}>
              {t('Find friends on your profile')}
            </Link>,
})}
          </p>
        </div>
      ) : (
        <div className="notif-list">
          {feed.items.map((item) => {
            const isFriendRequest = item.type === 'friend_request' && item.data.friendshipId;
            const isChallengeInvite = item.type === 'challenge_invite' && item.data.challengeId;
            return (
              <article className={`notif-item${item.read ? '' : ' is-unread'}`} key={item.id}>
                <span className="notif-icon material-symbols-rounded" aria-hidden="true">
                  {ICONS[item.type] || 'notifications'}
                </span>

                <div className="notif-body">
                  <div className="notif-title">
                    {item.title}
                    {!item.read && <span className="notif-dot" aria-label={t('Unread')} />}
                  </div>
                  <p className="notif-text">{item.body}</p>

                  <div className="notif-meta">
                    <span>{timeAgo(item.createdAt)}</span>
                    {item.link && (
                      <Link
                        className="notif-link"
                        to={item.link}
                        onClick={() => openItem(item)}
                      >
                        {t('View')}
                      </Link>
                    )}
                  </div>

                  {(isFriendRequest || isChallengeInvite) && !feed.saved && (
                    <div className="notif-actions">
                      {isFriendRequest ? (
                        <>
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={busy === `accept-${item.data.friendshipId}`}
                            onClick={() => acceptFriend(item.data.friendshipId)}
                          >
                            <span className="material-symbols-rounded" aria-hidden="true">check</span>
                            {t('Accept')}
                          </button>
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            disabled={busy === `decline-${item.data.friendshipId}`}
                            onClick={() => declineFriend(item.data.friendshipId)}
                          >
                            <span className="material-symbols-rounded" aria-hidden="true">close</span>
                            {t('Decline')}
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={busy === `accept-${item.data.challengeId}`}
                            onClick={() => respondChallenge(item.data.challengeId, 'accept')}
                          >
                            <span className="material-symbols-rounded" aria-hidden="true">check</span>
                            {t('Accept challenge')}
                          </button>
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            disabled={busy === `decline-${item.data.challengeId}`}
                            onClick={() => respondChallenge(item.data.challengeId, 'decline')}
                          >
                            <span className="material-symbols-rounded" aria-hidden="true">close</span>
                            {t('Decline')}
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </>
  );
}
