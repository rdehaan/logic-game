// Tests in a real browser (see browser-helpers.mjs) of publishing a new version of
// the site: a page never gets files of two versions (sw.js, tools/stamp-site.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from '../tools/serve.mjs';
import { stamp_site } from '../tools/stamp-site.mjs';
import { ROOT } from './helpers.mjs';
import { browser, collect_errors, skip } from './browser-helpers.mjs';

// A copy of the site, as published. js/asp.js and index.html say which version it
// is, and js/main.js only runs with the js/asp.js of its own version.
function publish(dir, name, { stamp = true } = {}) {
  const site = path.join(dir, name);
  for (const f of ['index.html', 'favicon.svg', 'sw.js', 'css', 'js', 'docs', 'examples', 'vendor']) {
    fs.cpSync(path.join(ROOT, f), path.join(site, f), { recursive: true });
  }
  const edit = (f, change) => fs.writeFileSync(path.join(site, f), change(fs.readFileSync(path.join(site, f), 'utf8')));
  edit('index.html', (s) => s.replace('<html lang="en">', `<html lang="en" data-html="${name}">`));
  edit('js/asp.js', (s) => s + `\nexport const VERSION_${name} = '${name}';\n`);
  edit('js/main.js', (s) => s + `\nimport { VERSION_${name} } from './asp.js';\ndocument.documentElement.dataset.js = VERSION_${name};\n`);
  if (stamp) stamp_site(site);
  return site;
}

// A server that lets the browser keep files for 10 minutes, as GitHub Pages does.
async function serve_site(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'logic-game-site-'));
  const site = { folder: null, requests: [], override: null, dir };
  const server = createServer({ folder: () => site.folder, cache_control: 'max-age=600' });
  const [handler] = server.listeners('request');
  server.removeAllListeners('request');
  server.on('request', (req, res) => {
    const file = req.url.slice(1).replace(/\?.*$/, '');
    site.requests.push(file);
    const now = site.folder;
    if (site.override && site.override[file]) site.folder = site.override[file];
    handler(req, res);
    site.folder = now;
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  site.base = `http://127.0.0.1:${server.address().port}/`;
  const context = await browser.newContext();
  t.after(async () => {
    await context.close();
    server.closeAllConnections();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { site, context };
}

async function visit(context, base, errors) {
  const page = await context.newPage();
  collect_errors(page, errors);
  await page.goto(base);
  await page.waitForSelector('body[data-ready=true]');
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  return page;
}

async function reload(page) {
  await page.reload();
  await page.waitForSelector('body[data-ready=true]');
}

const version = (page) => page.evaluate(() => [document.documentElement.dataset.html, document.documentElement.dataset.js]);
const cache_names = (page) => page.evaluate(() => caches.keys());

test('a new version of the site: the page keeps its own version, until the new one is loaded as a whole', async (t) => {
  if (skip) {
    t.skip(skip);
    return;
  }
  const { site, context } = await serve_site(t);
  const errors = [];
  site.folder = publish(site.dir, 'one');
  const page = await visit(context, site.base, errors);
  const other = await visit(context, site.base, errors);
  await reload(page);
  assert.deepEqual(await version(page), ['one', 'one']);
  assert.equal(await page.isVisible('#update-notice'), false);

  site.folder = publish(site.dir, 'two');
  site.requests = [];
  await reload(page);
  assert.deepEqual(await version(page), ['one', 'one']);
  await page.waitForSelector('#update-notice:not([hidden])');
  // Only the files that changed were downloaded (clingo, the largest file, was not)
  assert.equal(site.requests.includes('js/asp.js'), true);
  assert.equal(site.requests.includes('vendor/clingo-wasm/clingo.wasm'), false);

  // Loading it keeps the work, also what was typed just before
  await page.evaluate(() => window.logic_game.editors.set_value('player_move_program', '% my work'));
  await page.click('#update-button');
  await page.waitForSelector('html[data-js=two] body[data-ready=true]');
  assert.deepEqual(await version(page), ['two', 'two']);
  assert.equal(await page.evaluate(() => window.logic_game.editors.value('player_move_program')), '% my work');
  assert.equal(await page.isVisible('#update-notice'), false);
  assert.equal((await cache_names(page)).length, 1);
  // The page in the other window is still the old version, and says so
  assert.deepEqual(await version(other), ['one', 'one']);
  await other.click('#update-button');
  await other.waitForSelector('html[data-js=two] body[data-ready=true]');
  assert.deepEqual(errors, []);
});

test('a new version after a single visit, without loading the page again in between', async (t) => {
  if (skip) {
    t.skip(skip);
    return;
  }
  const { site, context } = await serve_site(t);
  const errors = [];
  site.folder = publish(site.dir, 'one');
  // (all files of this page came from the server, which lets the browser keep them)
  const page = await visit(context, site.base, errors);
  site.folder = publish(site.dir, 'two');
  await page.evaluate(async () => { await (await navigator.serviceWorker.ready).update(); });
  await page.click('#update-button');
  await page.waitForSelector('html[data-js=two] body[data-ready=true]');
  assert.deepEqual(await version(page), ['two', 'two']);
  assert.deepEqual(errors, []);
});

test('a new version is not used while the server still gives some old files', async (t) => {
  if (skip) {
    t.skip(skip);
    return;
  }
  const { site, context } = await serve_site(t);
  const errors = [];
  const one = site.folder = publish(site.dir, 'one');
  const page = await visit(context, site.base, errors);
  const names = await cache_names(page);
  site.folder = publish(site.dir, 'two');
  site.override = { 'js/asp.js': one };
  const update = () => page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    await registration.update().catch(() => {});
    const worker = registration.installing;
    if (worker) await new Promise((resolve) => worker.addEventListener('statechange', resolve, { once: true }));
    return Boolean(registration.waiting);
  });
  assert.equal(await update(), false);
  await reload(page);
  assert.deepEqual(await version(page), ['one', 'one']);
  assert.deepEqual(await cache_names(page), names);
  // Later, the server has all new files
  site.override = null;
  assert.equal(await update(), true);
  await page.click('#update-button');
  await page.waitForSelector('html[data-js=two] body[data-ready=true]');
  assert.deepEqual(await version(page), ['two', 'two']);
  assert.deepEqual(errors, []);
});

test('from a site without a stamp to one with a stamp; and offline', async (t) => {
  if (skip) {
    t.skip(skip);
    return;
  }
  const { site, context } = await serve_site(t);
  site.folder = publish(site.dir, 'one', { stamp: false });
  const page = await visit(context, site.base, []);
  assert.deepEqual(await cache_names(page), ['logic-game']);
  site.folder = publish(site.dir, 'two');
  // (the first time, the page is still loaded in the old way)
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    await registration.update();
    const worker = registration.installing || registration.waiting || registration.active;
    while (worker.state !== 'activated') await new Promise((resolve) => setTimeout(resolve, 50));
  });
  assert.equal((await cache_names(page)).includes('logic-game'), false);
  await reload(page);
  assert.deepEqual(await version(page), ['two', 'two']);
  assert.equal(await page.isVisible('#update-notice'), false);
  const errors = [];
  collect_errors(page, errors);
  await context.setOffline(true);
  await page.goto(site.base + '?file=flag2-with-solutions');
  await page.waitForSelector('body[data-ready=true]');
  assert.deepEqual(await version(page), ['two', 'two']);
  assert.match(await page.evaluate(() => window.logic_game.editors.value('player_move_program')), /do\(move/);
  assert.deepEqual(errors, []);
});
