// Service worker: makes the game work offline (e.g. with bad Wi-Fi in a classroom).
//
// A published site is stamped (tools/stamp-site.mjs, run by the workflow): HASHES
// then has the hash of every file. All files of the page come from one version:
// - A version is stored only as a whole, and only when every file has the right
//   hash. (Right after a new version was published, the browser or the server
//   can still give old files: mixed with new ones, the page may not even start.)
//   Files that did not change are taken from the version stored before.
// - The page and all its files come from the stored version, also online.
// - A new version is stored next to it. It is used when the player says so (the
//   notice at the top of the page, js/updates.js), or when no page of the site is open.
//
// Without the stamp (npm run serve, or a plain copy of the repository), every
// file comes from the network as usual, so that changes are seen right away; the
// stored copy is updated, and used offline, or when the network does not answer
// within NETWORK_TIMEOUT_MS.
//
// A test (test/browser-page.test.mjs) checks that PRECACHE holds every file the page loads.

// Filled in by tools/stamp-site.mjs: { version, files: { file in PRECACHE: its SHA-256 } }
const HASHES = null;

const CACHE = HASHES ? 'logic-game-' + HASHES.version : 'logic-game';
const NETWORK_TIMEOUT_MS = 4000;

const PRECACHE = [
  './',
  'index.html',
  'favicon.svg',
  'docs/instructions.html',
  'docs/internals.html',
  'docs/modals.html',
  'css/main.css',
  'css/visual.css',
  'vendor/ace/ace.js',
  'vendor/ace/ext-language_tools.js',
  'vendor/ace/theme-textmate.js',
  'vendor/ace/theme-tomorrow_night.js',
  'js/mode-gringo.js',
  'js/analysis.js',
  'js/asp.js',
  'js/debug-tab.js',
  'js/editors.js',
  'js/editor-help.js',
  'js/engine.js',
  'js/game-state.js',
  'js/grid-visual.js',
  'js/hints.js',
  'js/main.js',
  'js/theme.js',
  'js/modal.js',
  'js/options.js',
  'js/solver.js',
  'js/storage.js',
  'js/strategy-test.js',
  'js/versions.js',
  'js/versions-tab.js',
  'js/tutorial.js',
  'js/updates.js',
  'js/grading-tutorial.js',
  'js/folder.js',
  'js/folder-link.js',
  'js/game-folders.js',
  'js/games.js',
  'js/grading.js',
  'js/grading-store.js',
  'js/grader.js',
  'js/submissions.js',
  'js/feedback.js',
  'js/pdf.js',
  'js/board.js',
  'js/board-image.js',
  'vendor/clingo-wasm/index.web.js',
  'vendor/clingo-wasm/client.js',
  'vendor/clingo-wasm/stream.js',
  'vendor/clingo-wasm/threads.js',
  'vendor/clingo-wasm/witnesses.js',
  'vendor/clingo-wasm/run.worker.js',
  'vendor/clingo-wasm/worker.js',
  'vendor/clingo-wasm/run.js',
  'vendor/clingo-wasm/clingo.js',
  'vendor/clingo-wasm/clingo.wasm',
  'vendor/fonts/fonts.css',
  'vendor/fonts/fa-solid-900.woff2',
  'vendor/fonts/fa-regular-400.woff2',
  'vendor/fonts/fa-brands-400.woff2',
  'vendor/fonts/fa-v4compatibility.woff2',
  'vendor/fonts/open-sans-latin-400-normal.woff2',
  'vendor/fonts/open-sans-latin-600-normal.woff2',
  'vendor/fonts/open-sans-latin-700-normal.woff2',
  'vendor/fonts/open-sans-latin-ext-400-normal.woff2',
  'vendor/fonts/open-sans-latin-ext-600-normal.woff2',
  'vendor/fonts/open-sans-latin-ext-700-normal.woff2',
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((n) => `examples/flag${n}.json`),
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => `examples/flag${n}-with-solutions.json`),
  'examples/flag11-with-solutions-a.json',
  'examples/flag11-with-solutions-b.json',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    if (!HASHES) {
      const cache = await caches.open(CACHE);
      await cache.addAll(PRECACHE);
      await self.skipWaiting();
      return;
    }
    const earlier = (await caches.keys()).filter((name) => name !== CACHE);
    // (all files first: a version that is not complete is not stored)
    const files = await Promise.all(PRECACHE.map(async (f) => [f, await right_file(f, earlier)]));
    const cache = await caches.open(CACHE);
    await Promise.all(files.map(([f, response]) => cache.put(f, response)));
    // Pages that are open go on with their own version (see 'message' below), unless
    // that was a site without a stamp, where the pages take their files from the network
    if (!earlier.some((name) => name.startsWith('logic-game-'))) await self.skipWaiting();
  })());
});

// A file with the right hash: from an earlier version, or from the network
// (past the browser's own cache, if that still has an old one).
async function right_file(f, earlier) {
  for (const name of earlier) {
    const stored = await (await caches.open(name)).match(f);
    const right = stored && await checked(f, stored);
    if (right) return right;
  }
  for (const cache of ['default', 'reload']) {
    const response = await fetch(f, { cache });
    const right = response.ok && await checked(f, response);
    if (right) return right;
  }
  throw new Error(`${f} is not the file of this version (yet)`);     // (the browser tries again on a next visit)
}

// The response to store for a file, or null if it does not have the right hash.
// 'no-cache', whatever the server said: the browser has to ask this service worker
// every time. (Otherwise Safari takes some files from its memory after a new
// version is in use, as long as the server allows: 10 minutes for GitHub Pages.)
async function checked(f, response) {
  const body = await response.arrayBuffer();
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', body));
  if ([...hash].map((b) => b.toString(16).padStart(2, '0')).join('') !== HASHES.files[f]) return null;
  return new Response(body, {
    headers: { 'Content-Type': response.headers.get('Content-Type') || '', 'Cache-Control': 'no-cache' },
  });
}

// The player chose to use the new version: the page that asked loads again, and
// the others (which are still the old version) are told.
self.addEventListener('message', (event) => {
  if (event.data !== 'use-new-version') return;
  event.waitUntil((async () => {
    await self.skipWaiting();
    for (const client of await self.clients.matchAll({ includeUncontrolled: true })) {
      if (client.id !== event.source.id) client.postMessage('new-version-in-use');
    }
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name !== CACHE) await caches.delete(name);
    }
    const keep = new Set(PRECACHE.map((f) => new URL(f, self.location).href));
    const cache = await caches.open(CACHE);
    for (const request of await cache.keys()) {
      if (!keep.has(request.url)) await cache.delete(request);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(HASHES ? stored_version(request) : network_first(request));
});

// The page itself is stored once, whatever its options (?file=..., ?tab=...).
// (Only the page: other pages of the site, such as docs/instructions.html
// opened on its own, are stored under their own name.)
function is_page(request) {
  const root = new URL('./', self.location).pathname;
  const path = new URL(request.url).pathname;
  return request.mode === 'navigate' && (path === root || path === root + 'index.html');
}

// The file of the stored version (files that are not part of the page, such as
// docs/CLI.md, come from the network).
async function stored_version(request) {
  const cache = await caches.open(CACHE);
  return await cache.match(is_page(request) ? new URL('./', self.location).href : request) || fetch(request);
}

async function network_first(request) {
  const cache = await caches.open(CACHE);
  const is_app = is_page(request);
  const key = is_app ? new URL('./', self.location).href : request;
  const network = fetch(request).then((response) => {
    if (response.ok && response.type === 'basic') cache.put(key, response.clone());
    return response;
  });
  const timeout = new Promise((resolve) => setTimeout(resolve, NETWORK_TIMEOUT_MS, null));
  try {
    const response = await Promise.race([network, timeout]);
    if (response) return response;
  } catch {
    // offline: use the stored copy below
  }
  const stored = await cache.match(key, { ignoreSearch: is_app });
  if (stored) return stored;
  return network;     // nothing stored: wait for the network after all
}
