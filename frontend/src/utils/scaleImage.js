// A photo for a post, made small enough to store and to load on a phone: the
// longest side at most 1600px, re-encoded as WebP (JPEG where the browser
// cannot write WebP). A 4 MB camera photo becomes about 200 KB. The photo's
// own rotation (EXIF) is applied by the browser when it decodes.

const MAX_SIDE = 1600;
const QUALITY = 0.82;

function load(file) {
  if (window.createImageBitmap) {
    return window.createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => loadElement(file));
  }
  return loadElement(file);
}

function loadElement(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('decode')); };
    img.src = url;
  });
}

function encode(canvas, type) {
  return new Promise((resolve) => canvas.toBlob(resolve, type, QUALITY));
}

// { blob, width, height, type }
export async function scaleImage(file) {
  const source = await load(file);
  const w = source.width;
  const h = source.height;
  if (!w || !h) throw new Error('decode');
  const scale = Math.min(1, MAX_SIDE / Math.max(w, h));
  const width = Math.round(w * scale);
  const height = Math.round(h * scale);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(source, 0, 0, width, height);
  if (source.close) source.close();
  let blob = await encode(canvas, 'image/webp');
  let type = 'image/webp';
  if (!blob || blob.type !== 'image/webp') {
    blob = await encode(canvas, 'image/jpeg');
    type = 'image/jpeg';
  }
  if (!blob) throw new Error('encode');
  return { blob, width, height, type };
}
