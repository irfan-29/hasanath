// Sending something out of the app: through the Android app's own share
// sheet when running inside it, the browser's share sheet where there is one,
// and otherwise the clipboard (text) or a download (a picture).

import { copyText } from '../utils/clipboard';

function app() {
  return typeof window !== 'undefined' ? window.HasanathAndroid : null;
}

// Can a picture be shared from here? Everywhere in a browser (at worst it is
// downloaded). In the Android app only from 1.2.2, which added shareImage.
export function canShareImages() {
  const bridge = app();
  if (!bridge) return true;
  return typeof bridge.shareImage === 'function';
}

// Resolves to 'shared', 'copied' or 'cancelled'; throws when nothing worked.
export async function shareText({ title, text }) {
  const bridge = app();
  if (bridge && typeof bridge.share === 'function') {
    bridge.share(title || 'Hasanath', text);
    return 'shared';
  }
  if (navigator.share) {
    try {
      await navigator.share({ title, text });
      return 'shared';
    } catch (err) {
      if (err && err.name === 'AbortError') return 'cancelled';
      // Fall through to the clipboard.
    }
  }
  await copyText(text);
  return 'copied';
}

function toBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

// Resolves to 'shared', 'saved' (downloaded, with the text copied) or
// 'cancelled'.
export async function shareImage({ blob, fileName, title, text }) {
  const bridge = app();
  if (bridge && typeof bridge.shareImage === 'function') {
    bridge.shareImage(await toBase64(blob), fileName, title || 'Hasanath', text || '');
    return 'shared';
  }
  const file = new File([blob], fileName, { type: blob.type || 'image/png' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title, text });
      return 'shared';
    } catch (err) {
      if (err && err.name === 'AbortError') return 'cancelled';
    }
  }
  // No way to hand a file to another app: save it, and put the words and the
  // link on the clipboard to paste beside it.
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  if (text) await copyText(text).catch(() => {});
  return 'saved';
}
