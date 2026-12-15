/*
  Hasanath service worker.

  Its job is to make the app installable (Chrome and PWABuilder require a
  service worker with a fetch handler) and to keep the shell usable on a flaky
  connection. It deliberately does NOT cache anything personal:

  - /api/* is never touched. Salah logs, sessions and posts always come from the
    network, so a reader never sees someone else's (or a stale) record. (The
    page keeps its own copy of what it last read, filed under the signed-in
    account, for when there is no network: frontend/src/services/offline/
    answers.js. That is not this file's business and must not become it.)
  - Pages are network-first. A fresh deploy is picked up on the next load; the
    cached shell is only a fallback when the network is unreachable.
  - Vite's hashed /assets/* files never change, so they are cache-first.
  - Fonts, images, icons and the vendored Bootstrap stylesheet are
    stale-while-revalidate.

  Offline, the shell must be whole: the page, the script and styles it names,
  and Bootstrap (/vendor/). Bootstrap used to be left out, so with no network
  the page came up without it and controls that lean on it, like the ayah
  slider, lost their look. The files the page names are now stored the moment
  a page is fetched, not only when the browser happens to ask for them.

  A network that is connected but not answering must not hold the app on a
  blank screen: when a stored page exists, the network gets a few seconds and
  then the stored page is shown.

  The cache names are unchanged on purpose: readers keep what they already
  have stored. Bump VERSION only if stored files must be thrown away.
*/
const VERSION = 'v1';
const SHELL_CACHE = `hasanath-shell-${VERSION}`;
const ASSET_CACHE = `hasanath-assets-${VERSION}`;
const SHELL_URL = '/';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then((cache) => cache.addAll([SHELL_URL, '/manifest.webmanifest', '/icons/icon-192.png']))
      .then(() => caches.match(SHELL_URL))
      // storePageFiles never rejects: a missed extra must not fail the install.
      .then((page) => (page ? storePageFiles(page) : null))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key.startsWith('hasanath-') && key !== SHELL_CACHE && key !== ASSET_CACHE)
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  // Audio seeking sends Range requests; the cache cannot answer those correctly.
  if (request.headers.has('range')) return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;
  if (url.pathname.startsWith('/.well-known/')) return;

  if (request.mode === 'navigate') {
    event.respondWith(networkFirstPage(request));
    return;
  }

  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(cacheFirst(request));
    return;
  }

  // /i18n/ holds the language files (see frontend/src/i18n): kept for an
  // offline start, refreshed whenever there is a connection.
  if (/^\/(fonts|images|icons|css|vendor|i18n)\//.test(url.pathname)) {
    event.respondWith(staleWhileRevalidate(request));
  }
});

// Files every page needs that the page's HTML does not let us guess.
const ALWAYS = ['/vendor/bootstrap.min.css', '/fonts/material-symbols-rounded-v11.woff2'];
const NETWORK_WAIT_MS = 4500;

// Store the script and stylesheets a page names, so the next offline start
// has all of them and not only the ones a browser happened to request.
async function storePageFiles(page) {
  try {
    const html = await page.clone().text();
    const wanted = new Set(ALWAYS);
    for (const match of html.matchAll(/(?:src|href)="(\/(?:assets|vendor)\/[^"]+)"/g)) wanted.add(match[1]);
    const cache = await caches.open(ASSET_CACHE);
    await Promise.all([...wanted].map(async (path) => {
      if (await cache.match(path)) return;
      const response = await fetch(path);
      if (response.ok) await cache.put(path, response);
    }));
  } catch (err) {
    // Storing is a bonus; the page itself is unaffected.
  }
}

async function networkFirstPage(request) {
  const cached = await caches.match(SHELL_URL);
  const network = fetch(request).then((response) => {
    // A redirected response cannot answer a later navigation, so only a
    // direct, successful page is kept.
    if (response.ok && !response.redirected) {
      const copy = response.clone();
      const files = response.clone();
      caches.open(SHELL_CACHE).then((cache) => cache.put(SHELL_URL, copy));
      storePageFiles(files);
    }
    return response;
  });

  if (cached) {
    // The stored page is the fallback for a failed network and for a slow one.
    const slow = new Promise((resolve) => setTimeout(() => resolve(null), NETWORK_WAIT_MS));
    try {
      const first = await Promise.race([network, slow]);
      if (first) return first;
    } catch (err) {
      return cached;
    }
    network.catch(() => null);
    return cached;
  }

  try {
    return await network;
  } catch (err) {
    return new Response(
      '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<title>Hasanath</title><body style="font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#f8fafc;color:#334155;text-align:center">' +
      '<div><h1 style="color:#0d9488;font-size:1.25rem">You are offline</h1>' +
      '<p>Connect to the internet and reopen Hasanath.</p></div></body>',
      { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    );
  }
}

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) {
    const cache = await caches.open(ASSET_CACHE);
    cache.put(request, response.clone());
  }
  return response;
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(ASSET_CACHE);
  const cached = await cache.match(request);
  const network = fetch(request)
    .then((response) => {
      if (response.ok) cache.put(request, response.clone());
      return response;
    })
    .catch(() => cached);
  return cached || network;
}
