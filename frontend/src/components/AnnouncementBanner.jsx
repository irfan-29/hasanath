import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { createPortal } from 'react-dom';
import { useSession } from '../hooks/useSession.jsx';
import { t } from '../i18n';

// The two announcement surfaces the admin portal controls.
//
//   sticky - a thin bar pinned above the chrome. Dismissal is remembered in
//            localStorage for this browser; the admin turns the banner off when
//            the message is no longer needed.
//   otb    - a one-time popup. It is delivered by /api/app/meta only while the
//            account has not acknowledged it, and closing it posts the
//            acknowledgement so it does not follow the same person around.
//
// Both are fixed overlays, so this component can live anywhere inside the shell.

const STICKY_KEY = 'salah-sticky-dismissed';

function readDismissed() {
  try {
    return localStorage.getItem(STICKY_KEY) || '';
  } catch (err) {
    return '';
  }
}

function rememberDismissed(id) {
  try {
    localStorage.setItem(STICKY_KEY, id);
  } catch (err) {
    // Private mode or disabled storage: the bar still hides for this page.
  }
}

// A banner button may point at an app route or the open web. Keeping the two
// cases explicit is what lets an internal link stay inside the SPA.
function Cta({ banner, className, onInternal }) {
  if (!banner || !banner.ctaUrl) return null;
  const label = banner.ctaLabel || 'Open';

  if (banner.ctaUrl.startsWith('/')) {
    return (
      <Link to={banner.ctaUrl} className={className} onClick={onInternal}>
        {label}
      </Link>
    );
  }

  return (
    <a
      href={banner.ctaUrl}
      className={className}
      target="_blank"
      rel="noopener noreferrer"
      onClick={onInternal}
    >
      {label}
    </a>
  );
}

// `holdPopup` keeps the one-time popup back while the app is asking the
// reader something of its own (the first-time welcome, the backup question),
// so two dialogs are never on top of each other. It is shown as soon as that
// is over; nothing is dismissed by waiting.
// The popup's pictures: each shown whole, whatever its shape. One picture is
// simply there; several sit side by side in a strip the reader swipes (or
// steps through with the dots under it), one filling the dialog's width at a
// time. Each keeps the room its own proportions need before it has loaded, so
// the dialog does not jump.
function OtbImages({ images, label }) {
  const strip = useRef(null);
  const [at, setAt] = useState(0);
  if (!images || !images.length) return null;

  const onScroll = () => {
    const el = strip.current;
    if (!el || !el.clientWidth) return;
    // Right-to-left pages scroll the other way: the distance is what counts.
    setAt(Math.min(images.length - 1, Math.round(Math.abs(el.scrollLeft) / el.clientWidth)));
  };
  const go = (index) => {
    const el = strip.current;
    if (!el || !el.children[index]) return;
    el.children[index].scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'start' });
  };

  return (
    <div className={`otb-media${images.length > 1 ? ' is-many' : ''}`}>
      <div className="otb-media-strip" ref={strip} onScroll={onScroll}>
        {images.map((image, i) => (
          <div className="otb-media-item" key={image.id || image.url}>
            <img
              src={image.url}
              alt={images.length > 1 ? t('{label}, image {n} of {total}', { label, n: i + 1, total: images.length }) : label}
              width={image.width || undefined}
              height={image.height || undefined}
              loading={i === 0 ? 'eager' : 'lazy'}
              draggable="false"
            />
          </div>
        ))}
      </div>
      {images.length > 1 && (
        <div className="otb-media-dots">
          {images.map((image, i) => (
            <button
              key={image.id || image.url}
              type="button"
              className={`otb-media-dot${i === at ? ' is-active' : ''}`}
              aria-label={t('Show image {n} of {total}', { n: i + 1, total: images.length })}
              aria-current={i === at}
              onClick={() => go(i)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export default function AnnouncementBanner({ holdPopup = false }) {
  const { banners, dismissOtb } = useSession();
  const sticky = banners && banners.sticky ? banners.sticky[0] : null;
  const otb = banners && !holdPopup ? banners.otb : null;
  const [dismissedSticky, setDismissedSticky] = useState(readDismissed);
  const [stickyExpanded, setStickyExpanded] = useState(false);
  const [stickyOverflows, setStickyOverflows] = useState(false);
  const bannerRef = useRef(null);
  const textRef = useRef(null);

  // The revision is part of the key so "Retrigger" in the admin portal can put
  // a dismissed bar back on screen without creating a second banner.
  const stickyKey = sticky ? `${sticky.id}:${sticky.revision || 0}` : '';
  const stickyVisible = Boolean(sticky && stickyKey !== dismissedSticky);

  // A new campaign - or a retriggered one - always starts collapsed.
  useEffect(() => {
    setStickyExpanded(false);
  }, [sticky?.id, sticky?.revision]);

  // The bar's height is a CSS variable because the top padding, the sidebar
  // offset and the audio dock all sit against it. A long message that wraps
  // changes that height, so measure the rendered bar instead of trusting the
  // default 3.35rem.
  useEffect(() => {
    if (!stickyVisible) return undefined;
    const el = bannerRef.current;
    if (!el) return undefined;
    const root = document.documentElement;
    const apply = () => {
      root.style.setProperty('--sticky-banner-height', `${Math.ceil(el.getBoundingClientRect().height)}px`);
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(el);
    window.addEventListener('resize', apply);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', apply);
      root.style.removeProperty('--sticky-banner-height');
    };
  }, [stickyVisible, sticky?.id, sticky?.revision]);

  // The expand control only appears when a line is actually clipped. Checked
  // while collapsed; once expanded the control stays so it can be closed again.
  useLayoutEffect(() => {
    if (!stickyVisible) {
      setStickyOverflows(false);
      return undefined;
    }
    const el = textRef.current;
    if (!el) return undefined;
    const check = () => {
      const clipped = Array.from(el.children).some(
        (node) => node.scrollWidth > node.clientWidth + 1
      );
      setStickyOverflows((current) => (current === clipped ? current : clipped));
    };
    check();
    const observer = new ResizeObserver(check);
    observer.observe(el);
    window.addEventListener('resize', check);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', check);
    };
  }, [stickyVisible, sticky?.id, sticky?.revision, stickyExpanded]);

  useEffect(() => {
    if (!otb) return undefined;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [otb]);

  useEffect(() => {
    if (!otb) return undefined;
    const onEscape = (event) => {
      if (event.key === 'Escape') dismissOtb(otb.id);
    };
    document.addEventListener('keydown', onEscape);
    return () => document.removeEventListener('keydown', onEscape);
  }, [otb, dismissOtb]);

  function hideSticky() {
    if (!sticky) return;
    rememberDismissed(stickyKey);
    setDismissedSticky(stickyKey);
  }

  return (
    <>
      {stickyVisible && (
        <div
          ref={bannerRef}
          className={`sticky-banner sticky-banner-${sticky.position}${stickyExpanded ? ' is-expanded' : ''}`}
          role="region"
          aria-label={t('Announcement')}
        >
          <span className="material-symbols-rounded sticky-banner-icon" aria-hidden="true">campaign</span>
          <div className="sticky-banner-text" ref={textRef}>
            <strong>{sticky.title}</strong>
            {sticky.body && <span>{sticky.body}</span>}
          </div>
          {(stickyOverflows || stickyExpanded) && (
            <button
              type="button"
              className="sticky-banner-toggle"
              aria-expanded={stickyExpanded}
              aria-label={stickyExpanded ? t('Collapse announcement') : t('Show the full announcement')}
              onClick={() => setStickyExpanded((current) => !current)}
            >
              <span className="material-symbols-rounded" aria-hidden="true">
                {stickyExpanded ? 'expand_less' : 'expand_more'}
              </span>
            </button>
          )}
          <Cta banner={sticky} className="btn btn-sm sticky-banner-cta" />
          <button
            type="button"
            className="sticky-banner-close"
            aria-label={t('Dismiss announcement')}
            onClick={hideSticky}
          >
            <span className="material-symbols-rounded" aria-hidden="true">close</span>
          </button>
        </div>
      )}

      {otb && createPortal(
        <div className="otb-overlay" role="presentation" onPointerDown={() => dismissOtb(otb.id)}>
          <div
            className={`otb-card${otb.images && otb.images.length ? ' has-media' : ''}`}
            role="dialog"
            aria-modal="true"
            aria-label={otb.title || t('Announcement')}
            onPointerDown={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              className="otb-close"
              aria-label={t('Close announcement')}
              onClick={() => dismissOtb(otb.id)}
            >
              <span className="material-symbols-rounded" aria-hidden="true">close</span>
            </button>

            <OtbImages images={otb.images} label={otb.title || t('Announcement')} />

            {/* The label introduces words; a picture on its own needs none. */}
            {(otb.title || otb.body) && <span className="otb-kicker">{t('What\'s new')}</span>}
            {otb.title && <h2 className="otb-title" id="otb-title">{otb.title}</h2>}
            {otb.body && <p className="otb-body">{otb.body}</p>}

            <div className="otb-actions">
              {otb.ctaUrl ? (
                <>
                  <Cta
                    banner={otb}
                    className="btn btn-primary"
                    onInternal={() => dismissOtb(otb.id)}
                  />
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={() => dismissOtb(otb.id)}
                  >
                    {t('Dismiss')}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => dismissOtb(otb.id)}
                >
                  <span className="material-symbols-rounded" aria-hidden="true">check</span>
                  {t('Got it')}
                </button>
              )}
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
