/* Service Worker for エルゼン王国 星灯りの育成物語
 * - Strictly scoped to this game's directory (GitHub Pages subdirectory-safe)
 * - Uses game-specific cache prefix so sibling games on the same origin are never touched
 * - Atomic versioned core precache + hash-tracked media cache
 * - Safe update flow: waits until client signals SKIP_WAITING at a safe boundary (never interrupts gameplay)
 * - Never touches localStorage / save data
 */
'use strict';

// __PWA_MANIFEST_START__
const PWA_MANIFEST = {
  "appId": "elsen-starlight-raising",
  "cachePrefix": "elsen-starlight-cache-",
  "version": "v1-pending",
  "core": {},
  "media": {},
  "warmMedia": []
};
// __PWA_MANIFEST_END__

const SCOPE_URL = new URL('./', self.location.href);
const CACHE_PREFIX = PWA_MANIFEST.cachePrefix || 'elsen-starlight-cache-';
const CORE_CACHE_NAME = `${CACHE_PREFIX}core-${PWA_MANIFEST.version}`;
const MEDIA_CACHE_NAME = `${CACHE_PREFIX}media-v1`;
const MEDIA_INDEX_URL = new URL('./__elsen_media_index__.json', SCOPE_URL).href;

let mediaIndexPromise = null;
let warmInFlight = false;

function toCanonicalRelKey(requestUrl) {
  let url;
  try {
    url = new URL(requestUrl, SCOPE_URL);
  } catch {
    return null;
  }
  if (url.origin !== SCOPE_URL.origin) return null;
  if (!url.pathname.startsWith(SCOPE_URL.pathname)) return null;
  const subPath = url.pathname.slice(SCOPE_URL.pathname.length);
  if (!subPath || subPath === '/' || subPath.endsWith('/')) {
    return './index.html';
  }
  return './' + subPath.replace(/^\/+/, '');
}

function toCanonicalHref(relKey) {
  return new URL(relKey, SCOPE_URL).href;
}

function toVersionedFetchUrl(relKey, hash) {
  const url = new URL(relKey, SCOPE_URL);
  if (hash) url.searchParams.set('pwa_rev', hash);
  return url.href;
}

async function readMediaIndex(mediaCache) {
  try {
    const res = await mediaCache.match(MEDIA_INDEX_URL);
    if (!res) return {};
    const parsed = await res.json();
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

async function writeMediaIndex(mediaCache, indexObj) {
  try {
    const res = new Response(JSON.stringify(indexObj), {
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
    await mediaCache.put(MEDIA_INDEX_URL, res);
  } catch {
    // Quota or storage write failure must not break playback
  }
}

async function getMediaIndex() {
  if (!mediaIndexPromise) {
    mediaIndexPromise = caches.open(MEDIA_CACHE_NAME).then((cache) => readMediaIndex(cache));
  }
  return mediaIndexPromise;
}

async function buildRangeResponse(fullResponse, rangeHeader) {
  try {
    const match = /^bytes=(\d*)-(\d*)$/i.exec((rangeHeader || '').trim());
    if (!match) return fullResponse;
    const buf = await fullResponse.arrayBuffer();
    const total = buf.byteLength;
    let start = match[1] === '' ? 0 : Number(match[1]);
    let end = match[2] === '' ? total - 1 : Number(match[2]);
    if (match[1] === '' && match[2] !== '') {
      // Suffix byte range: bytes=-500
      const suffix = Number(match[2]);
      start = Math.max(0, total - suffix);
      end = total - 1;
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= total) {
      return new Response(null, {
        status: 416,
        headers: { 'Content-Range': `bytes */${total}` },
      });
    }
    end = Math.min(end, total - 1);
    const sliced = buf.slice(start, end + 1);
    const headers = new Headers(fullResponse.headers);
    headers.set('Content-Range', `bytes ${start}-${end}/${total}`);
    headers.set('Content-Length', String(sliced.byteLength));
    headers.set('Accept-Ranges', 'bytes');
    return new Response(sliced, {
      status: 206,
      statusText: 'Partial Content',
      headers,
    });
  } catch {
    return fullResponse;
  }
}

async function respondWithOptionalRange(cachedResponse, request) {
  const rangeHeader = request.headers && request.headers.get('range');
  if (rangeHeader && cachedResponse.status === 200) {
    return buildRangeResponse(cachedResponse.clone(), rangeHeader);
  }
  return cachedResponse;
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const coreEntries = Object.entries(PWA_MANIFEST.core || {});
    const coreCache = await caches.open(CORE_CACHE_NAME);

    // Fetch and verify all core assets atomically before install completes.
    // If any required core file fails, throw so the previous SW stays active.
    const concurrency = 6;
    let cursor = 0;

    async function worker() {
      while (cursor < coreEntries.length) {
        const idx = cursor++;
        const [relKey, hash] = coreEntries[idx];
        const canonicalHref = toCanonicalHref(relKey);
        const fetchUrl = toVersionedFetchUrl(relKey, hash);
        const res = await fetch(new Request(fetchUrl, { cache: 'no-cache' }));
        if (!res || !res.ok || res.status !== 200) {
          throw new Error(`Core precache failed for ${relKey} (status ${res ? res.status : 'network'})`);
        }
        await coreCache.put(canonicalHref, res.clone());
      }
    }

    const workers = [];
    for (let i = 0; i < Math.min(concurrency, coreEntries.length); i++) {
      workers.push(worker());
    }
    await Promise.all(workers);
    // Intentionally do NOT call self.skipWaiting() unconditionally here:
    // returning users will apply the update safely on the Title screen via SKIP_WAITING.
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const allCacheNames = await caches.keys();
    // Delete ONLY obsolete caches belonging to this game; never touch sibling games' caches
    const obsolete = allCacheNames.filter(
      (name) =>
        name.startsWith(CACHE_PREFIX) &&
        name !== CORE_CACHE_NAME &&
        name !== MEDIA_CACHE_NAME
    );
    await Promise.all(obsolete.map((name) => caches.delete(name)));

    // Prune stale or removed entries inside this game's media cache based on content hash
    try {
      const mediaCache = await caches.open(MEDIA_CACHE_NAME);
      const storedIndex = await readMediaIndex(mediaCache);
      const currentMedia = PWA_MANIFEST.media || {};
      const nextIndex = {};
      const cachedRequests = await mediaCache.keys();

      for (const req of cachedRequests) {
        if (req.url === MEDIA_INDEX_URL) continue;
        const relKey = toCanonicalRelKey(req.url);
        const expectedHash = relKey ? currentMedia[relKey] : null;
        const storedHash = relKey ? storedIndex[relKey] : null;
        if (!expectedHash || (storedHash && storedHash !== expectedHash)) {
          await mediaCache.delete(req);
        } else {
          nextIndex[relKey] = expectedHash;
        }
      }
      await writeMediaIndex(mediaCache, nextIndex);
      mediaIndexPromise = Promise.resolve(nextIndex);
    } catch {
      // Never block activation if media cleanup encounters storage constraints
    }

    await self.clients.claim();
  })());
});

async function handleCoreRequest(request, relKey) {
  const canonicalHref = toCanonicalHref(relKey);
  const coreCache = await caches.open(CORE_CACHE_NAME);
  const cached = await coreCache.match(canonicalHref);
  if (cached) {
    return respondWithOptionalRange(cached, request);
  }

  try {
    const hash = PWA_MANIFEST.core[relKey];
    const networkRes = await fetch(new Request(toVersionedFetchUrl(relKey, hash), { cache: 'no-cache' }));
    if (networkRes && networkRes.ok && networkRes.status === 200) {
      await coreCache.put(canonicalHref, networkRes.clone());
      return respondWithOptionalRange(networkRes, request);
    }
    return networkRes;
  } catch {
    if (request.mode === 'navigate') {
      const fallback = await coreCache.match(toCanonicalHref('./index.html'));
      if (fallback) return fallback;
    }
    return new Response('Offline', { status: 503, statusText: 'Offline' });
  }
}

async function handleMediaRequest(request, relKey) {
  const canonicalHref = toCanonicalHref(relKey);
  const expectedHash = PWA_MANIFEST.media[relKey];
  const mediaCache = await caches.open(MEDIA_CACHE_NAME);
  const index = await getMediaIndex();

  const cached = await mediaCache.match(canonicalHref);
  if (cached && (!index[relKey] || index[relKey] === expectedHash)) {
    return respondWithOptionalRange(cached, request);
  }

  try {
    const fetchUrl = toVersionedFetchUrl(relKey, expectedHash);
    const networkRes = await fetch(new Request(fetchUrl, { cache: 'no-cache' }));
    if (networkRes && networkRes.ok && networkRes.status === 200) {
      try {
        await mediaCache.put(canonicalHref, networkRes.clone());
        index[relKey] = expectedHash;
        await writeMediaIndex(mediaCache, index);
      } catch {
        // Storage quota reached — still return the network response cleanly
      }
      return respondWithOptionalRange(networkRes, request);
    }
    if (cached) return respondWithOptionalRange(cached, request);
    return networkRes;
  } catch {
    if (cached) return respondWithOptionalRange(cached, request);
    return new Response('Offline media unavailable', { status: 503, statusText: 'Offline' });
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (!request || request.method !== 'GET') return;

  const relKey = toCanonicalRelKey(request.url);
  if (!relKey) return;

  // Never intercept sw.js itself so browser SW update checks always hit the network cleanly
  if (relKey === './sw.js') return;

  // Version check endpoint: always prefer network so updates are never blocked by stale cache
  if (relKey === './pwa-version.json') {
    event.respondWith((async () => {
      try {
        return await fetch(new Request(request.url, { cache: 'no-store' }));
      } catch {
        return new Response(JSON.stringify(PWA_MANIFEST), {
          status: 200,
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        });
      }
    })());
    return;
  }

  if (Object.prototype.hasOwnProperty.call(PWA_MANIFEST.core || {}, relKey)) {
    event.respondWith(handleCoreRequest(request, relKey));
    return;
  }

  if (Object.prototype.hasOwnProperty.call(PWA_MANIFEST.media || {}, relKey)) {
    event.respondWith(handleMediaRequest(request, relKey));
    return;
  }

  // Fallback for any other in-scope GET request (network first, then offline fallback for navigations)
  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        return await fetch(request);
      } catch {
        const coreCache = await caches.open(CORE_CACHE_NAME);
        const fallback = await coreCache.match(toCanonicalHref('./index.html'));
        return fallback || new Response('Offline', { status: 503, statusText: 'Offline' });
      }
    })());
  }
});

async function broadcast(message) {
  try {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: false });
    for (const client of clients) {
      client.postMessage(message);
    }
  } catch {
    // Ignore broadcast failures
  }
}

async function hasStorageHeadroom(minFreeBytes) {
  try {
    if (!self.navigator || !self.navigator.storage || typeof self.navigator.storage.estimate !== 'function') {
      return true;
    }
    const { quota, usage } = await self.navigator.storage.estimate();
    if (!quota || typeof usage !== 'number') return true;
    return quota - usage >= minFreeBytes;
  } catch {
    return true;
  }
}

async function warmOfflineMedia(includeHeavy) {
  if (warmInFlight) return;
  warmInFlight = true;
  try {
    const warmList = Array.isArray(PWA_MANIFEST.warmMedia) ? PWA_MANIFEST.warmMedia.slice() : [];
    const targets = includeHeavy
      ? Object.keys(PWA_MANIFEST.media || {})
      : warmList;

    const mediaCache = await caches.open(MEDIA_CACHE_NAME);
    const index = await getMediaIndex();
    let cachedCount = 0;
    let skippedQuota = false;

    for (const relKey of targets) {
      const canonicalHref = toCanonicalHref(relKey);
      const expectedHash = PWA_MANIFEST.media[relKey];
      const existing = await mediaCache.match(canonicalHref);
      if (existing && index[relKey] === expectedHash) {
        cachedCount++;
        continue;
      }

      // Leave generous storage headroom (80MB) so we never destabilize mobile browsers
      const okSpace = await hasStorageHeadroom(80 * 1024 * 1024);
      if (!okSpace) {
        skippedQuota = true;
        break;
      }

      try {
        const res = await fetch(new Request(toVersionedFetchUrl(relKey, expectedHash), { cache: 'no-cache' }));
        if (res && res.ok && res.status === 200) {
          await mediaCache.put(canonicalHref, res.clone());
          index[relKey] = expectedHash;
          cachedCount++;
        }
      } catch {
        // Offline or transient failure: stop warming quietly without errors
        break;
      }
    }

    await writeMediaIndex(mediaCache, index);
    await broadcast({
      type: 'WARM_PROGRESS',
      version: PWA_MANIFEST.version,
      cached: cachedCount,
      total: targets.length,
      done: cachedCount >= targets.length,
      skippedQuota,
    });
  } finally {
    warmInFlight = false;
  }
}

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;

  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  } else if (data.type === 'GET_VERSION') {
    const reply = {
      type: 'VERSION_INFO',
      version: PWA_MANIFEST.version,
      appId: PWA_MANIFEST.appId,
      cachePrefix: PWA_MANIFEST.cachePrefix,
    };
    if (event.ports && event.ports[0]) {
      event.ports[0].postMessage(reply);
    } else if (event.source && typeof event.source.postMessage === 'function') {
      event.source.postMessage(reply);
    }
  } else if (data.type === 'WARM_OFFLINE_CACHE') {
    event.waitUntil(warmOfflineMedia(Boolean(data.includeHeavy)));
  }
});
