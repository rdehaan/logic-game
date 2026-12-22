// Shared by the tests of the page in a real browser (test/browser-*.test.mjs; via
// Playwright, in Chromium unless TEST_BROWSER says otherwise): starts the browser and a server for each test file, and
// helpers to use the page.
//
// Needs Playwright's Chromium: run "npx playwright install chromium" once.
// To use another Chromium, set CHROMIUM_PATH to its executable.
// To test in another browser, set TEST_BROWSER to firefox or webkit (the engine of
// Safari), after "npx playwright install firefox webkit".
// The tests are skipped when no browser can be started, except on CI (where
// the environment variable CI is set): there, that is an error.
import test from 'node:test';
import { createServer } from '../tools/serve.mjs';

const NAME = process.env.TEST_BROWSER || 'chromium';
if (!['chromium', 'firefox', 'webkit'].includes(NAME)) throw new Error(`TEST_BROWSER is chromium, firefox or webkit, not ${NAME}`);

let browser_type = null;
export let devices = {};
try {
  ({ [NAME]: browser_type, devices } = await import('playwright'));
} catch {
  // playwright is not installed
}

export let browser = null;
let server = null;
export let base = '';
export let skip = false;

test.before(async () => {
  if (!browser_type) {
    skip = 'playwright is not installed (npm install)';
  } else try {
    const executablePath = NAME === 'chromium' ? process.env.CHROMIUM_PATH : null;
    browser = await browser_type.launch(executablePath ? { executablePath } : {});
  } catch (e) {
    skip = 'no browser: ' + e.message.split('\n')[0];
  }
  // On CI, the browser tests must run: a green run without them would mean nothing
  if (skip && process.env.CI) throw new Error(`the browser tests cannot run on CI: ${skip}`);
  if (skip) return;
  server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}/`;
});

test.after(async () => {
  if (browser) await browser.close();
  if (server) server.close();
});

// Collect the errors that happen in a page into a list: errors in its scripts,
// and what the Content-Security-Policy of the page blocks (which the browser
// only reports in the console; Firefox writes it as Content-Security-Policy).
export const CSP_MESSAGE = /Content[- ]Security[- ]Policy/;

export function collect_errors(page, errors) {
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (CSP_MESSAGE.test(m.text())) errors.push(m.text());
  });
}

// The options are in Settings (the gear at the top): open it, and close it again (Escape),
// so that the page behind it can be used.
export async function open_settings(page) {
  await page.click('#settings-button');
  await page.waitForSelector('#dialog-settings[open]');
}

export async function close_settings(page) {
  await page.keyboard.press('Escape');
  await page.waitForSelector('#dialog-settings:not([open])', { state: 'attached' });
}

// Open the page, and collect the errors that happen in it.
export async function open(t, query = '') {
  if (skip) {
    t.skip(skip);
    return null;
  }
  // (service workers are blocked: they would bypass page.route; see the offline test)
  const page = await browser.newPage({ serviceWorkers: 'block' });
  page.errors = [];
  page.external = [];
  collect_errors(page, page.errors);
  // The page does not need anything from other sites
  // (the browser's own files, e.g. of its PDF viewer, are not from other sites)
  await page.route((url) => !url.href.startsWith(base) && !/^(blob|chrome|chrome-extension):/.test(url.href), (route) => {
    page.external.push(route.request().url());
    route.abort();
  });
  await page.goto(base + query);
  await page.waitForSelector('body[data-ready=true]', { timeout: 30000 });
  t.after(() => page.close());
  return page;
}

// The whole game output as text, newest first.
export const game_output = (page) => page.evaluate(() => window.logic_game.game_output());

export async function wait_for_verdict(page, pattern = /WIN!|LOSE!|STOPPED!|TIMEOUT!/, timeout = 60000) {
  await page.waitForFunction((source) => new RegExp(source).test(window.logic_game.game_output()),
    pattern.source, { timeout });
}

// Open the closed sections of the Versions tab (as a player would: by clicking them).
export async function open_sections(page) {
  const closed = page.locator('#section-versions details:not([open]) > summary');
  while (await closed.count()) await closed.first().click();
}

export async function set_program(page, key, text) {
  await page.evaluate(([k, v]) => window.logic_game.editors.set_value(k, v), [key, text]);
}

export const value = (page, key) => page.evaluate((k) => window.logic_game.editors.value(k), key);

export async function wait_saved(page, text) {
  await page.waitForFunction((t) => {
    const w = window.logic_game.work.origins().map((o) => window.logic_game.work.load(o));
    return w.some((x) => x.game.player_move_program === t);
  }, text);
}
