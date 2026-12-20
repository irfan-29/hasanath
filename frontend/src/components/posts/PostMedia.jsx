import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import Avatar from '../Avatar';
import Loader from '../Loader';
import { posts as api } from '../../services/api';
import { embedUrl, isTall } from '../../services/videoLinks';
import { t } from '../../i18n';

// What a post shows besides its words: its video (YouTube, Instagram or
// Facebook, tall for reels and Shorts), its photos, and the list of who
// liked it.

const PROVIDER_NAMES = { youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook' };

export function PostVideo({ post }) {
  const video = post.video || {};
  // Saved before links were checked and not something the app can play: say
  // so, with the link, rather than an empty frame.
  if (post.videoBroken || !video.provider) {
    return (
      <div className="post-video-broken" role="note">
        <span className="material-symbols-rounded" aria-hidden="true">error</span>
        <div>
          <p>{t('This video can’t be played here.')}</p>
          {video.url && /^https?:\/\//i.test(video.url) && (
            <a href={video.url} target="_blank" rel="noopener noreferrer">
              {t('Open the link')}
              <span className="material-symbols-rounded" aria-hidden="true">open_in_new</span>
            </a>
          )}
        </div>
      </div>
    );
  }
  if (video.provider === 'instagram') return <InstagramVideo video={video} />;
  const tall = isTall(video);
  return (
    <div className={`post-video-embed${tall ? ' is-tall' : ''} is-${video.provider}`}>
      <iframe
        src={embedUrl(video)}
        title={t('{name} video', { name: PROVIDER_NAMES[video.provider] || '' })}
        loading="lazy"
        allow="autoplay; clipboard-write; encrypted-media; picture-in-picture; web-share"
        allowFullScreen
      />
    </div>
  );
}

// Instagram's player page carries its own header (the account, "View
// profile") and footer ("View more on Instagram", likes, a comment box) around
// the video. Only the video is shown: the frame is drawn at its full height
// inside a window that hides the header above and the footer below. The page
// tells its parent how tall it is (a "MEASURE" message, the one Instagram's
// own embed script listens for), so the window fits each reel's own shape.
const IG_TOP = 62;
const IG_BOTTOM = 172;

function InstagramVideo({ video }) {
  const frame = useRef(null);
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const onMessage = (event) => {
      if (!/^https:\/\/www\.instagram\.com$/.test(event.origin)) return;
      if (!frame.current || event.source !== frame.current.contentWindow) return;
      let data = event.data;
      if (typeof data === 'string') {
        try { data = JSON.parse(data); } catch { return; }
      }
      const measured = data && data.type === 'MEASURE' && data.details ? Number(data.details.height) : 0;
      if (measured > IG_TOP + IG_BOTTOM + 80) setHeight(Math.round(measured));
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);
  const shown = height ? height - IG_TOP - IG_BOTTOM : 0;
  return (
    <div className={`post-video-embed is-instagram${height ? ' is-measured' : ''}`}
         style={shown ? { height: `${shown}px`, aspectRatio: 'auto' } : undefined}>
      <iframe
        ref={frame}
        src={embedUrl(video)}
        title={t('{name} video', { name: 'Instagram' })}
        loading="lazy"
        scrolling="no"
        allow="autoplay; clipboard-write; encrypted-media; picture-in-picture; web-share"
        allowFullScreen
        style={{ height: height ? `${height}px` : undefined, marginTop: `-${IG_TOP}px` }}
      />
    </div>
  );
}

// One to four photos: one fills the width at its own shape; two sit side by
// side; three as one tall and two small; four as a square of four. A tap
// opens the photo full screen.
export function PostImages({ images }) {
  const [open, setOpen] = useState(-1);
  const list = (images || []).filter((image) => image && image.url).slice(0, 4);
  useEffect(() => {
    if (open < 0) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape') setOpen(-1);
      if (event.key === 'ArrowRight') setOpen((i) => Math.min(list.length - 1, i + 1));
      if (event.key === 'ArrowLeft') setOpen((i) => Math.max(0, i - 1));
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, list.length]);
  if (!list.length) return null;
  const single = list.length === 1 ? list[0] : null;
  const ratio = single && single.width && single.height
    ? Math.min(Math.max(single.width / single.height, 0.8), 1.9)
    : null;
  return (
    <>
      <div className={`post-images is-${list.length}`} style={ratio ? { aspectRatio: String(ratio) } : undefined}>
        {list.map((image, index) => (
          <button key={image.url} type="button" className="post-image" onClick={() => setOpen(index)}
                  aria-label={t('Open photo {n} of {total}', { n: index + 1, total: list.length })}>
            <img src={image.url} alt="" loading="lazy" decoding="async"
                 width={image.width || undefined} height={image.height || undefined} />
          </button>
        ))}
      </div>
      {open >= 0 && createPortal(
        <div className="post-photo-viewer" role="dialog" aria-modal="true" aria-label={t('Photo')}
             onClick={() => setOpen(-1)}>
          <img src={list[open].url} alt="" onClick={(event) => event.stopPropagation()} />
          <button type="button" className="post-photo-close" aria-label={t('Close')} onClick={() => setOpen(-1)}>
            <span className="material-symbols-rounded" aria-hidden="true">close</span>
          </button>
          {list.length > 1 && (
            <div className="post-photo-nav" onClick={(event) => event.stopPropagation()}>
              <button type="button" aria-label={t('Previous photo')} disabled={open === 0}
                      onClick={() => setOpen((i) => Math.max(0, i - 1))}>
                <span className="material-symbols-rounded" aria-hidden="true">chevron_left</span>
              </button>
              <span>{open + 1} / {list.length}</span>
              <button type="button" aria-label={t('Next photo')} disabled={open === list.length - 1}
                      onClick={() => setOpen((i) => Math.min(list.length - 1, i + 1))}>
                <span className="material-symbols-rounded" aria-hidden="true">chevron_right</span>
              </button>
            </div>
          )}
        </div>,
        document.body,
      )}
    </>
  );
}

// Who liked a post, friends first, in a bottom sheet.
export function LikesSheet({ postId, onClose }) {
  const [state, setState] = useState({ loading: true, likes: [], error: false });
  useEffect(() => {
    let cancelled = false;
    api.likes(postId)
      .then((data) => { if (!cancelled) setState({ loading: false, likes: data.likes || [], error: false }); })
      .catch(() => { if (!cancelled) setState({ loading: false, likes: [], error: true }); });
    return () => { cancelled = true; };
  }, [postId]);
  useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
    };
  }, [onClose]);
  return createPortal(
    <>
      <div className="sheet-scrim" aria-hidden="true" onPointerDown={onClose} />
      <div className="bottom-sheet picker-sheet post-likes-sheet" role="dialog" aria-modal="true" aria-labelledby="post-likes-title">
        <div className="sheet-grip" aria-hidden="true" />
        <div className="sheet-head">
          <div className="sheet-heading">
            <h2 className="sheet-title" id="post-likes-title">{t('Liked by')}</h2>
          </div>
          <button type="button" className="sheet-close" aria-label={t('Close')} onClick={onClose}>
            <span className="material-symbols-rounded" aria-hidden="true">close</span>
          </button>
        </div>
        <div className="post-likes-body">
          {state.loading ? <Loader variant="inline" label={t('Loading')} />
            : state.error ? <p className="post-empty">{t('Could not load the likes. Try again.')}</p>
              : !state.likes.length ? <p className="post-empty">{t('No likes yet.')}</p>
                : (
                  <ul className="post-likes-list">
                    {state.likes.map((person) => (
                      <li key={person.id}>
                        <Link to={`/u/${person.username}`} className="post-likes-row" onClick={onClose}>
                          <Avatar className="post-author-avatar" src={person.avatarUrl} name={person.displayName || person.username} />
                          <span className="post-likes-names">
                            <strong>{person.isMe ? t('You') : person.displayName || person.username}</strong>
                            <span>@{person.username}</span>
                          </span>
                          {person.isFriend && <span className="post-likes-friend">{t('Friend')}</span>}
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
        </div>
      </div>
    </>,
    document.body,
  );
}
