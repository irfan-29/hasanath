// Scale a picked picture down in the browser before it is uploaded.
//
// A phone photo is several megabytes and thousands of pixels wide; an
// announcement popup shows it at a few hundred. Shrinking it here keeps the
// upload under the server's request limit, the popup quick to open, and the
// storage small. The shape is kept: nothing is cropped.

// Types that may be see-through, and so must not be flattened to a JPEG.
const KEEPS_ALPHA = ['image/png', 'image/webp'];

function load(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('unreadable')); };
    image.src = url;
  });
}

function toBlob(canvas, type, quality) {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

// Returns { blob, width, height }. `maxSide` bounds the longer side; a picture
// already inside it is re-encoded at its own size. A photo comes back as a
// JPEG; a PNG or WebP (which may be see-through) keeps its transparency.
export async function resizeImage(file, { maxSide = 1400, quality = 0.85 } = {}) {
  if (!file) throw new Error('invalid-type');
  // Whether it is a picture is decided by whether the browser can read it,
  // not by the type the file claims: a file picked inside the Android app
  // often arrives with no type at all. (A format the browser cannot read,
  // such as HEIC, fails here.)
  const image = await load(file).catch(() => { throw new Error('invalid-type'); });
  if (!image.naturalWidth || !image.naturalHeight) throw new Error('invalid-type');
  const scale = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight));
  const width = Math.max(1, Math.round(image.naturalWidth * scale));
  const height = Math.max(1, Math.round(image.naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d').drawImage(image, 0, 0, width, height);

  let blob = null;
  if (!KEEPS_ALPHA.includes(file.type) && !/\.(png|webp)$/i.test(file.name || '')) {
    blob = await toBlob(canvas, 'image/jpeg', quality);
  } else {
    // WebP where the browser can write it (much smaller), PNG where it cannot.
    blob = await toBlob(canvas, 'image/webp', quality);
    if (!blob || blob.type !== 'image/webp') blob = await toBlob(canvas, 'image/png');
  }
  if (!blob) throw new Error('unreadable');
  return { blob, width, height };
}
