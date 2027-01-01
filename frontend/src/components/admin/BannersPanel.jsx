import { useCallback, useEffect, useRef, useState } from 'react';
import { admin } from '../../services/api';
import { resizeImage } from '../../services/imageResize';
import { useToast, useErrorToast } from '../ToastProvider';
import { useConfirm } from '../ConfirmProvider';
import { previewUserPlaceholder } from '../../utils/personalization';
import FormSelect from '../FormSelect';
import Loader from '../Loader';

// One-time popups and sticky bars.
//
// An OTB is acknowledged per account, so its row shows how many people have
// actually closed it. A sticky bar has no per-user read state; activating a new
// one switches the old one off so two bars cannot stack.

const EMPTY = {
  id: null,
  kind: 'otb',
  title: '',
  body: '',
  ctaLabel: '',
  ctaUrl: '',
  position: 'top',
  active: false,
  // Popups only. `images` are the ones already saved ({ id, url });
  // `added` are picked but not uploaded yet ({ blob, width, height, preview });
  // `removed` are the ids of saved ones to delete on save.
  images: [],
  added: [],
  removed: [],
};

const MAX_IMAGES = 5;

// Can several pictures be chosen in one go? In a browser, yes. In the Android
// app only from the build that hands them all over; before that, choosing
// several returned none at all, so there the field takes one at a time.
function canPickMany() {
  const app = typeof window !== 'undefined' ? window.HasanathAndroid : null;
  if (!app) return true;
  try {
    return typeof app.canPickMany === 'function' && String(app.canPickMany()) === 'true';
  } catch (err) {
    return false;
  }
}

function when(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(undefined, { dateStyle: 'medium' });
}

export default function BannersPanel() {
  const toast = useToast();
  const ask = useConfirm();
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState('');
  // The strip stays where it is, and a popup says it too: the strip is at the
  // top of the panel, out of sight from a row further down the list.
  const [error, showError] = useState('');
  const fail = useErrorToast();
  const setError = useCallback((message) => { showError(message); fail(message); }, [fail]);
  const [state, setState] = useState({ loading: true, items: [], totalUsers: 0 });

  const load = useCallback(async () => {
    setState((current) => ({ ...current, loading: true }));
    try {
      const data = await admin.banners();
      setState({
        loading: false,
        items: data.items || [],
        totalUsers: Number(data.totalUsers) || 0,
      });
    } catch (err) {
      setState((current) => ({ ...current, loading: false, items: [] }));
      setError('Could not load the banners.');
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function update(field, value) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  // Previews of pictures that were picked are held by the browser until let go.
  function release(added) {
    (added || []).forEach((image) => URL.revokeObjectURL(image.preview));
  }

  function reset() {
    release(form.added);
    setForm(EMPTY);
    setError('');
  }

  const fileInput = useRef(null);
  // What went wrong with a picked picture, shown beside the field itself.
  const [imageNote, setImageNote] = useState('');
  const many = canPickMany();
  const shownImages = form.images.filter((image) => !form.removed.includes(image.id));
  const imageCount = shownImages.length + form.added.length;

  async function pick(event) {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    if (!files.length) {
      // The picker closed with nothing. Say so: on a phone the form's own
      // message area is far above this field.
      setImageNote('No picture was chosen.');
      return;
    }
    const room = MAX_IMAGES - imageCount;
    let note = files.length > room ? `A popup can have up to ${MAX_IMAGES} images.` : '';
    setBusy('images');
    const ready = [];
    for (const file of files.slice(0, Math.max(room, 0))) {
      try {
        const image = await resizeImage(file);
        ready.push({ ...image, preview: URL.createObjectURL(image.blob) });
      } catch (err) {
        note = `“${file.name || 'That file'}” could not be read as a picture. Use a JPG, PNG or WebP.`;
      }
    }
    setForm((current) => ({ ...current, added: [...current.added, ...ready] }));
    setImageNote(note);
    setBusy('');
  }

  function dropSaved(id) {
    setForm((current) => ({ ...current, removed: [...current.removed, id] }));
  }

  function dropAdded(preview) {
    URL.revokeObjectURL(preview);
    setForm((current) => ({ ...current, added: current.added.filter((image) => image.preview !== preview) }));
  }

  function edit(item) {
    setForm({
      id: item.id,
      kind: item.kind,
      title: item.title || '',
      body: item.body || '',
      ctaLabel: item.ctaLabel || '',
      ctaUrl: item.ctaUrl || '',
      position: item.position || 'top',
      active: Boolean(item.active),
      images: item.images || [],
      added: [],
      removed: [],
    });
    release(form.added);
    setError('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function submit(event) {
    event.preventDefault();
    if (busy) return;

    // Only one campaign of each kind can be live. Ask before silently knocking
    // the other one off - the server enforces the same rule, but a write that
    // turns something else off should never be a surprise.
    if (form.active) {
      const conflict = state.items.find(
        (item) => item.kind === form.kind && item.active && item.id !== form.id
      );
      if (conflict) {
        const ok = await ask({
          title: form.kind === 'otb' ? 'Only one popup can be live' : 'Only one sticky bar can be live',
          message: `“${conflict.title || 'Another one'}” is live right now. Saving this will turn it off. Continue?`,
          confirmLabel: 'Save and switch',
        });
        if (!ok) return;
      }
    }

    const payload = {
      kind: form.kind,
      title: form.title,
      body: form.body,
      ctaLabel: form.ctaLabel,
      ctaUrl: form.ctaUrl,
      position: form.position,
    };

    // The text is saved first, then the pictures, and only then is it switched
    // on (or off): a popup whose only content is a picture has nothing to show
    // until that picture is stored, and the server refuses to turn on an
    // empty one.
    setBusy('save');
    setError('');
    let id = form.id;
    try {
      const wasLive = Boolean(form.id) && state.items.some((item) => item.id === form.id && item.active);
      if (id) {
        // Taking it off air comes first, so emptying it afterwards is allowed.
        await admin.updateBanner(id, wasLive && !form.active ? { ...payload, active: false } : payload);
      } else {
        const created = await admin.createBanner({ ...payload, active: false });
        id = created.banner.id;
      }
      if (form.kind === 'otb') {
        for (const image of form.added) await admin.addBannerImage(id, image);
        for (const imageId of form.removed) await admin.removeBannerImage(id, imageId);
      }
      if (form.active && !wasLive) await admin.updateBanner(id, { active: true });
      toast(form.id ? 'Banner updated' : 'Banner created');
      release(form.added);
      setForm(EMPTY);
      await load();
    } catch (err) {
      setError((err.body && err.body.error) || 'Could not save that banner.');
      // What was saved before the failure is kept: show the banner as it now
      // stands, so saving again does not create a second copy.
      if (id && !form.id) {
        try {
          const data = await admin.banners();
          const saved = (data.items || []).find((item) => item.id === id);
          setState({ loading: false, items: data.items || [], totalUsers: Number(data.totalUsers) || 0 });
          if (saved) setForm((current) => ({ ...current, id, images: saved.images || [], added: current.added.slice((saved.images || []).length), removed: [] }));
        } catch (reloadError) { /* the list reloads on the next visit */ }
      }
    } finally {
      setBusy('');
    }
  }

  async function toggle(item) {
    if (!item.active) {
      const conflict = state.items.find(
        (other) => other.kind === item.kind && other.active && other.id !== item.id
      );
      if (conflict) {
        const ok = await ask({
          title: item.kind === 'otb' ? 'Only one popup can be live' : 'Only one sticky bar can be live',
          message: `“${conflict.title}” is live right now. Turning this on will turn it off. Continue?`,
          confirmLabel: 'Turn on',
        });
        if (!ok) return;
      }
    }

    setBusy(`${item.id}:active`);
    setError('');
    try {
      await admin.updateBanner(item.id, { active: !item.active });
      toast(item.active ? 'Banner turned off' : 'Banner is live');
      await load();
    } catch (err) {
      setError('Could not change that banner.');
    } finally {
      setBusy('');
    }
  }

  // Re-show a live campaign to people who have already dismissed it. Popups
  // reset their acknowledgements on the server; sticky bars change the key the
  // browser stored when the reader closed them.
  async function retrigger(item) {
    const ok = await ask({
      title: item.kind === 'otb' ? 'Show this popup again?' : 'Show this sticky bar again?',
      message: item.kind === 'otb'
        ? 'Every account that already closed it will see it once more. This also resets its closed count.'
        : 'People who dismissed this bar will see it again. Anyone who has not dismissed it already sees it.',
      confirmLabel: 'Retrigger',
    });
    if (!ok) return;

    setBusy(`${item.id}:retrigger`);
    setError('');
    try {
      await admin.retriggerBanner(item.id);
      toast(item.kind === 'otb' ? 'Popup will be shown again' : 'Sticky bar will be shown again');
      await load();
    } catch (err) {
      setError('Could not retrigger that banner.');
    } finally {
      setBusy('');
    }
  }

  async function remove(item) {
    const ok = await ask({
      title: 'Delete this banner?',
      message: item.kind === 'otb'
        ? 'The popup and its view history will be removed. Anyone who has not seen it will not see it again.'
        : 'The sticky bar will disappear from the app immediately.',
      confirmLabel: 'Delete',
      danger: true,
    });
    if (!ok) return;

    setBusy(`${item.id}:delete`);
    setError('');
    try {
      await admin.removeBanner(item.id);
      toast('Banner deleted', { kind: 'delete' });
      if (form.id === item.id) setForm(EMPTY);
      await load();
    } catch (err) {
      setError('Could not delete that banner.');
    } finally {
      setBusy('');
    }
  }

  return (
    <>
      <section className="account-card">
        <h3 className="moderation-title">
          <span className="material-symbols-rounded" aria-hidden="true">web_asset</span>
          {form.id ? 'Edit banner' : 'New banner'}
        </h3>
        <p className="account-hint">
          A one-time banner is a popup shown once per signed-in account until it
          is closed. A sticky bar stays on screen at the top or bottom. Only one
          popup and one sticky bar can be live at a time; turning another one on
          switches the previous one off. Use Retrigger to show a live campaign
          again to people who already closed it. Write <code>{'${user}'}</code>{' '}
          in the title or message to address each person by their display name.
        </p>

        {error && (
          <div className="auth-alert" role="alert">
            <span className="material-symbols-rounded">error</span>
            {error}
          </div>
        )}

        <form className="admin-form" onSubmit={submit}>
          <div className="admin-form-row">
            <FormSelect
              id="banner-kind"
              label="Type"
              value={form.kind}
              options={[
                { value: 'otb', label: 'One-time popup' },
                { value: 'sticky', label: 'Sticky bar' },
              ]}
              onChange={(value) => update('kind', value)}
              disabled={Boolean(form.id)}
            />

            {form.kind === 'sticky' && (
              <FormSelect
                id="banner-position"
                label="Position"
                value={form.position}
                options={[
                  { value: 'top', label: 'Top of the screen' },
                  { value: 'bottom', label: 'Bottom of the screen' },
                ]}
                onChange={(value) => update('position', value)}
              />
            )}
          </div>

          <label className="admin-field">
            <span className="account-label">{form.kind === 'otb' ? 'Title (optional)' : 'Title'}</span>
            <input
              className="form-control"
              type="text"
              maxLength={120}
              placeholder={form.kind === 'otb' ? 'New feature: Quran bookmarks' : 'Get the Android app'}
              value={form.title}
              onChange={(event) => update('title', event.target.value)}
              required={form.kind === 'sticky'}
            />
            {form.title.includes('${user}') && (
              <p className="admin-preview" aria-label="Title preview">
                {previewUserPlaceholder(form.title)}
              </p>
            )}
          </label>

          <label className="admin-field">
            <span className="account-label">{form.kind === 'otb' ? 'Message (optional)' : 'Message'}</span>
            <textarea
              className="form-control admin-textarea"
              rows={4}
              maxLength={600}
              placeholder="A short sentence people can read at a glance."
              value={form.body}
              onChange={(event) => update('body', event.target.value)}
            />
            <span className="account-hint admin-counter">{form.body.length}/600</span>
            {form.body.includes('${user}') && (
              <p className="admin-preview" aria-label="Message preview">
                {previewUserPlaceholder(form.body)}
              </p>
            )}
          </label>

          <div className="admin-form-row">
            <label className="admin-field">
              <span className="account-label">Button label (optional)</span>
              <input
                className="form-control"
                type="text"
                maxLength={40}
                placeholder="Download"
                value={form.ctaLabel}
                onChange={(event) => update('ctaLabel', event.target.value)}
              />
            </label>

            <label className="admin-field">
              <span className="account-label">Button link (optional)</span>
              <input
                className="form-control"
                type="text"
                maxLength={500}
                placeholder="/quran or https://example.com"
                value={form.ctaUrl}
                onChange={(event) => update('ctaUrl', event.target.value)}
              />
            </label>
          </div>

          {form.kind === 'otb' && (
            <div className="admin-field">
              <span className="account-label">Images (optional, up to {MAX_IMAGES})</span>
              <p className="account-hint">
                Shown across the top of the popup, whole and in this order. With more than one, people swipe between them.
              </p>
              {imageCount > 0 && (
                <ul className="admin-images">
                  {shownImages.map((image) => (
                    <li key={image.id} className="admin-image">
                      <img src={image.url} alt="" />
                      <button type="button" className="admin-image-remove" aria-label="Remove this image" onClick={() => dropSaved(image.id)}>
                        <span className="material-symbols-rounded" aria-hidden="true">close</span>
                      </button>
                    </li>
                  ))}
                  {form.added.map((image) => (
                    <li key={image.preview} className="admin-image is-new">
                      <img src={image.preview} alt="" />
                      <button type="button" className="admin-image-remove" aria-label="Remove this image" onClick={() => dropAdded(image.preview)}>
                        <span className="material-symbols-rounded" aria-hidden="true">close</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <input ref={fileInput} type="file" accept="image/*" multiple={many} hidden onChange={pick} />
              <button
                type="button"
                className="btn btn-outline btn-sm admin-image-add"
                disabled={imageCount >= MAX_IMAGES || busy === 'images' || busy === 'save'}
                onClick={() => fileInput.current && fileInput.current.click()}
              >
                <span className="material-symbols-rounded" aria-hidden="true">add</span>
                {busy === 'images' ? 'Preparing…' : many ? 'Add images' : 'Add an image'}
              </button>
              {imageNote && <p className="admin-image-note" role="alert">{imageNote}</p>}
            </div>
          )}

          <label className="admin-check">
            <input
              type="checkbox"
              checked={form.active}
              onChange={(event) => update('active', event.target.checked)}
            />
            <span>Make it live as soon as I save</span>
          </label>

          <div className="moderation-actions">
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy === 'save' || busy === 'images' || (form.kind === 'sticky' ? !form.title.trim() : (form.active && !form.title.trim() && !form.body.trim() && imageCount === 0))}>
              <span className="material-symbols-rounded" aria-hidden="true">check</span>
              {busy === 'save' ? 'Saving…' : form.id ? 'Save changes' : 'Create banner'}
            </button>
            {form.id && (
              <button type="button" className="btn btn-outline btn-sm" onClick={reset}>
                <span className="material-symbols-rounded" aria-hidden="true">undo</span>
                Cancel edit
              </button>
            )}
          </div>
        </form>
      </section>

      <section className="account-card admin-section">
        <h3 className="moderation-title">
          <span className="material-symbols-rounded" aria-hidden="true">list</span>
          All banners
          <span className="moderation-count">{state.items.length}</span>
        </h3>

        {state.loading ? (
          <Loader variant="inline" label="Loading banners" />
        ) : state.items.length === 0 ? (
          <p className="post-empty">No banners yet.</p>
        ) : (
          state.items.map((item) => (
            <article className="moderation-item" key={item.id}>
              <div className="moderation-meta">
                <span className="moderation-reason">
                  {item.kind === 'otb' ? 'One-time popup' : `Sticky ${item.position}`}
                </span>
                <span className={`admin-status${item.active ? ' is-live' : ''}`}>
                  {item.active ? 'Live' : 'Off'}
                </span>
                <span>created {when(item.createdAt)}</span>
                {item.kind === 'otb' && (
                  <span>
                    {Number(item.seenCount || 0).toLocaleString()}
                    /{Number(state.totalUsers || 0).toLocaleString()} closed it
                  </span>
                )}
              </div>
              <p className="moderation-author">{item.title || (item.images && item.images.length ? 'Image only' : 'No title')}</p>
              {item.body && <p className="admin-banner-body">{item.body}</p>}
              {item.images && item.images.length > 0 && (
                <ul className="admin-images admin-images--list">
                  {item.images.map((image) => (
                    <li key={image.id} className="admin-image"><img src={image.url} alt="" loading="lazy" /></li>
                  ))}
                </ul>
              )}
              {item.ctaLabel && (
                <p className="admin-banner-link">
                  {item.ctaLabel}{item.ctaUrl ? ` → ${item.ctaUrl}` : ''}
                </p>
              )}
              <div className="moderation-actions">
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  disabled={busy === `${item.id}:active` || busy === `${item.id}:delete` || busy === `${item.id}:retrigger`}
                  onClick={() => edit(item)}
                >
                  <span className="material-symbols-rounded" aria-hidden="true">edit</span>
                  Edit
                </button>
                <button
                  type="button"
                  className={`btn ${item.active ? 'btn-outline' : 'btn-primary'} btn-sm`}
                  disabled={busy === `${item.id}:active` || busy === `${item.id}:delete` || busy === `${item.id}:retrigger`}
                  onClick={() => toggle(item)}
                >
                  <span className="material-symbols-rounded" aria-hidden="true">
                    {item.active ? 'pause' : 'play_arrow'}
                  </span>
                  {item.active ? 'Turn off' : 'Turn on'}
                </button>
                {item.active && (
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    disabled={busy === `${item.id}:active` || busy === `${item.id}:delete` || busy === `${item.id}:retrigger`}
                    onClick={() => retrigger(item)}
                  >
                    <span className="material-symbols-rounded" aria-hidden="true">campaign</span>
                    {busy === `${item.id}:retrigger` ? 'Retriggering…' : 'Retrigger'}
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-danger-outline btn-sm"
                  disabled={busy === `${item.id}:active` || busy === `${item.id}:delete` || busy === `${item.id}:retrigger`}
                  onClick={() => remove(item)}
                >
                  <span className="material-symbols-rounded" aria-hidden="true">delete</span>
                  Delete
                </button>
              </div>
            </article>
          ))
        )}
      </section>
    </>
  );
}
