// Tests in a real browser (see browser-helpers.mjs) of the page itself: options, offline use, security, accessibility, colors and screen sizes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { ROOT } from './helpers.mjs';
import {
  devices, browser, base, skip, collect_errors, open_settings, close_settings, open, game_output,
  wait_for_verdict, set_program,
} from './browser-helpers.mjs';

test('the fonts are loaded from the site itself', async (t) => {
  const page = await open(t);
  if (!page) return;
  await page.evaluate(() => document.fonts.ready);
  const loaded = await page.evaluate(async () => {
    await document.fonts.load('16px FontAwesome', '\uf024');
    await document.fonts.load('600 14px "Open Sans"', 'A');
    return [document.fonts.check('16px FontAwesome', '\uf024'), document.fonts.check('600 14px "Open Sans"', 'A'),
      [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replace(/"/g, ''))];
  });
  assert.equal(loaded[0], true);
  assert.equal(loaded[1], true);
  assert.ok(loaded[2].includes('FontAwesome') && loaded[2].includes('Open Sans'), loaded[2].join(', '));
  assert.deepEqual(page.external, []);
});

test('the URL options select a tab and a file', async (t) => {
  const page = await open(t, '?file=flag3-with-solutions&tab=3&internals=true&solutions=true');
  if (!page) return;
  assert.equal(await page.isChecked('#tab3'), true);
  assert.equal(await page.isVisible('label[for=tab6]'), true);
  assert.equal(await page.locator('#example-games optgroup[label=Solutions]').count(), 1);
  assert.match(await page.evaluate(() => window.logic_game.editors.value('level_gen_program')), /8x6 grid/);
});

test('a game cannot inject HTML or scripts into the page through the board', async (t) => {
  const page = await open(t, '?editor=true&tab=5');
  if (!page) return;
  await page.evaluate(() => { window.injected = false; });
  await set_program(page, 'level_settings', 'setting(grid_width(2)).\nsetting(grid_height(1)).\n' +
    'decorate(label,player,"<img src=x onerror=window.injected=true>").\n' +
    'decorate(color,player,"red\\" onmouseover=\\"window.injected=true").\n' +
    'decorate(bgcolor,1,2,"red; background-image: url(https://example.com/x.png)").');
  await set_program(page, 'level_state', 'at(1,1,player).');
  await page.click('button[data-action=update_interface]');
  await page.waitForFunction(() => document.querySelectorAll('#visual .grid-visual-cell').length === 2);
  await page.waitForTimeout(300);
  assert.equal(await page.locator('#visual img').count(), 0);
  assert.equal(await page.textContent('#visual .grid-visual-cell span'), '<img src=x onerror=window.injected=true>');
  await page.hover('#visual .grid-visual-cell span');
  assert.equal(await page.evaluate(() => window.injected), false);
  assert.deepEqual(page.external, []);
});

test('options in Settings are kept, and can be set in the URL', async (t) => {
  const page = await open(t);
  if (!page) return;
  assert.equal(await page.isHidden('label[for=tab6]'), true);
  assert.equal(await page.locator('#example-games optgroup[label=Solutions]').count(), 0);
  // (the Control tab says where they are)
  await page.click('#section-control button[data-open=dialog-settings]');
  await page.waitForSelector('#dialog-settings[open]');
  await page.check('#option-internals');
  await page.check('#option-solutions');
  await page.check('#option-editor');
  await page.fill('#option-timeout', '25');
  await page.dispatchEvent('#option-timeout', 'change');
  assert.equal(await page.isChecked('#option-mark-changes'), false);
  await page.check('#option-mark-changes');
  await close_settings(page);
  assert.equal(await page.isVisible('label[for=tab6]'), true);
  assert.equal(await page.locator('#example-games optgroup[label=Solutions]').count(), 1);
  assert.equal(await page.evaluate(() => window.logic_game.solver.timeout_ms), 25000);
  await page.reload();
  await page.waitForSelector('body[data-ready=true]');
  assert.equal(await page.isVisible('label[for=tab6]'), true);
  assert.equal(await page.isChecked('#option-editor'), true);
  assert.equal(await page.isChecked('#mark-changes'), true);
  assert.equal(await page.evaluate(() => window.logic_game.solver.timeout_ms), 25000);
  // A link can turn them off (only for that visit)
  await page.goto(base + '?internals=false&mark_changes=false&solutions=false&editor=false&timeout=5');
  await page.waitForSelector('body[data-ready=true]');
  assert.equal(await page.isHidden('label[for=tab6]'), true);
  assert.equal(await page.isChecked('#option-mark-changes'), false);
  assert.equal(await page.isChecked('#mark-changes'), false);
  assert.equal(await page.isChecked('#option-solutions'), false);
  assert.equal(await page.locator('#example-games optgroup[label=Solutions]').count(), 0);
  assert.equal(await page.isChecked('#option-editor'), false);
  assert.equal(await page.evaluate(() => window.logic_game.solver.timeout_ms), 5000);
  await page.goto(base);
  await page.waitForSelector('body[data-ready=true]');
  assert.equal(await page.isVisible('label[for=tab6]'), true);
  assert.equal(await page.isChecked('#option-mark-changes'), true);
  // Turning off the Internals tab while it is open goes to the Control tab
  await page.click('label[for=tab6]');
  await open_settings(page);
  await page.uncheck('#option-internals');
  await close_settings(page);
  assert.equal(await page.isHidden('label[for=tab6]'), true);
  assert.equal(await page.isChecked('#tab1'), true);
});

test('the page works offline after the first visit', async (t) => {
  if (skip) {
    t.skip(skip);
    return;
  }
  const context = await browser.newContext();
  t.after(() => context.close());
  const page = await context.newPage();
  const errors = [];
  collect_errors(page, errors);
  await page.goto(base);
  await page.waitForSelector('body[data-ready=true]');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null || location.reload());
  await page.waitForSelector('body[data-ready=true]');
  // Offline: the page, clingo, the fonts and the examples still load
  await context.setOffline(true);
  await page.goto(base + '?file=flag2-with-solutions&tab=4');
  await page.waitForSelector('body[data-ready=true]');
  assert.match(await page.evaluate(() => window.logic_game.editors.value('player_move_program')), /do\(move/);
  await page.selectOption('#speed-selector', '0');
  await page.click('#play-button');
  await wait_for_verdict(page);
  assert.match(await game_output(page), /^WIN!/);
  assert.equal(await page.evaluate(() => document.fonts.check('16px FontAwesome', '\uf024')), true);
  assert.deepEqual(errors, []);
});

test('files that are no longer part of the site are removed from the offline copy', async (t) => {
  if (skip) {
    t.skip(skip);
    return;
  }
  const context = await browser.newContext();
  t.after(() => context.close());
  const page = await context.newPage();
  // What an earlier version of the site could have left: a file it no longer has, and another cache
  await page.goto(base + 'favicon.svg');
  await page.evaluate(async () => {
    await (await caches.open('logic-game')).put('js/renamed-since.js', new Response('// old'));
    await (await caches.open('logic-game-old')).put('index.html', new Response('old'));
  });
  await page.goto(base);
  await page.waitForSelector('body[data-ready=true]');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null || location.reload());
  await page.waitForSelector('body[data-ready=true]');
  const state = await page.evaluate(async () => {
    const cache = await caches.open('logic-game');
    return {
      names: await caches.keys(),
      old: Boolean(await cache.match('js/renamed-since.js')),
      page: Boolean(await cache.match('./')),
      clingo: Boolean(await cache.match('vendor/clingo-wasm/clingo.wasm')),
    };
  });
  assert.deepEqual(state, { names: ['logic-game'], old: false, page: true, clingo: true });
});

test('the offline copy holds every file that the page loads', async (t) => {
  const page = await open(t, '?editor=true&internals=true&solutions=true');
  if (!page) return;
  const loaded = new Set();
  const record = (url) => {
    if (url.startsWith(base)) loaded.add(url.slice(base.length).replace(/\?.*$/, '') || './');
  };
  page.on('request', (r) => record(r.url()));
  page.on('worker', (w) => record(w.url()));
  await page.reload();
  await page.waitForSelector('body[data-ready=true]');
  await page.evaluate(() => document.fonts.ready);
  await page.selectOption('#speed-selector', '0');
  await page.click('#play-button');
  await wait_for_verdict(page);
  for (const tab of [2, 3, 4, 5, 6, 7]) await page.click(`label[for=tab${tab}]`);
  await page.waitForTimeout(300);
  const source = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  const precache = new Set(eval(/const PRECACHE = (\[[\s\S]*?\n\]);/.exec(source)[1]));
  const missing = [...loaded].filter((f) => f !== 'sw.js' && f !== 'favicon.ico' && !precache.has(f));
  assert.deepEqual(missing, [], 'add these files to PRECACHE in sw.js');
  // and every file in the list exists
  for (const f of precache) if (f !== './') assert.ok(fs.existsSync(path.join(ROOT, f)), f);
});

test('the page fits on a phone', async (t) => {
  if (skip) {
    t.skip(skip);
    return;
  }
  const context = await browser.newContext({ ...devices['iPhone 13'], serviceWorkers: 'block' });
  t.after(() => context.close());
  const page = await context.newPage();
  await page.goto(base);
  await page.waitForSelector('body[data-ready=true]');
  for (const tab of [1, 2, 3, 4, 5, 7]) {
    await page.click(`label[for=tab${tab}]`);
    const [scroll, width] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
    assert.ok(scroll <= width, `tab ${tab}: the page is ${scroll} pixels wide on a ${width} pixel screen`);
  }
  // All tabs on one row (which scrolls sideways if they do not fit), each with its icon and name
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('label[for=tab2]')).fontSize), '11px');
  const tops = await page.evaluate(() => [...document.querySelectorAll('.tab-label')]
    .filter((l) => l.offsetParent).map((l) => Math.round(l.getBoundingClientRect().top)));
  assert.ok(Math.max(...tops) - Math.min(...tops) <= 4, JSON.stringify(tops));
  // Long lines in the editors are wrapped
  assert.equal(await page.evaluate(() => window.logic_game.editors.get('player_move_program').session.getUseWrapMode()), true);
  // and the board fits
  const board = await page.locator('#visual').boundingBox();
  assert.ok(board.x >= 0 && board.x + board.width <= 390, JSON.stringify(board));
});

test('the texts of the tabs and the info pop-ups are loaded', async (t) => {
  const page = await open(t, '?internals=true');
  if (!page) return;
  await page.click('label[for=tab2]');
  assert.match(await page.textContent('#section-instructions'), /observe/);
  // example code in the texts is shown in (read-only) editors
  assert.ok(await page.locator('#section-instructions .ace_editor').count() > 0);
  await page.click('label[for=tab6]');
  assert.match(await page.textContent('#section-internals'), /current-state rules/);
  // an (i) button opens its pop-up (a dialog, with the focus in it), Escape closes it,
  // and the focus goes back to the button
  await page.click('label[for=tab3]');
  const info = page.locator('#section-game-rules button.modal-link').first();
  await info.focus();
  await page.keyboard.press('Enter');
  await page.waitForSelector('dialog.modal[open]');
  assert.equal(await page.evaluate(() => document.activeElement.closest('dialog[open]') !== null), true);
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Close');
  assert.equal(await page.evaluate(() => {
    const dialog = document.querySelector('dialog[open]');
    return document.getElementById(dialog.getAttribute('aria-labelledby')).textContent;
  }), 'Auxiliary, level generation & visibility programs');
  // (Tab stays in the dialog)
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.closest('dialog[open]') !== null || document.activeElement === document.body), true);
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog.modal[open]', { state: 'detached' });
  assert.equal(await info.evaluate((e) => e === document.activeElement), true);
  // the close button, and a click next to the pop-up, close it too
  await info.click();
  await page.click('dialog[open] [data-close]');
  assert.equal(await page.locator('dialog[open]').count(), 0);
  await info.click();
  await page.mouse.click(5, 5);
  assert.equal(await page.locator('dialog[open]').count(), 0);
  // (no javascript: links: the page has a Content-Security-Policy)
  assert.equal(await page.locator('a[href^="javascript:"]').count(), 0);
  assert.deepEqual(page.errors, []);
});

test('the Content-Security-Policy of the page blocks scripts that are not files of the site', async (t) => {
  const page = await open(t);
  if (!page) return;
  // (e.g. a script in a text from a student that ends up in the page by mistake)
  const blocked = await page.evaluate(() => new Promise((resolve) => {
    document.addEventListener('securitypolicyviolation', (e) => resolve(e.effectiveDirective), { once: true });
    const script = document.createElement('script');
    script.textContent = 'window.inline_script_ran = true;';
    document.body.append(script);
    const img = document.createElement('img');
    img.setAttribute('onerror', 'window.inline_script_ran = true;');
    img.src = 'data:,';
    document.body.append(img);
  }));
  assert.match(blocked, /^script-src/);
  await page.waitForTimeout(100);
  assert.equal(await page.evaluate(() => window.inline_script_ran), undefined);
  assert.ok(page.errors.length && page.errors.every((e) => /Content Security Policy/.test(e)));
});

test('accessibility: the tabs and the cells of the board can be used with the keyboard', async (t) => {
  const page = await open(t, '?file=flag3-with-solutions');
  if (!page) return;
  // The tabs: reachable, and the arrow keys go from tab to tab
  assert.equal(await page.getAttribute('label[for=tab4]', 'title'), 'Strategy');
  await page.focus('#tab1');
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.isChecked('#tab2'), true);
  assert.equal(await page.isVisible('#section-instructions'), true);
  // The board: every cell says what it holds
  const label = (i) => page.locator('#visual .grid-visual-cell').nth(i).getAttribute('aria-label');
  assert.equal(await label(0), 'Row 1, column 1: empty');
  const player = await page.evaluate(() => [...document.querySelectorAll('#visual .grid-visual-cell')].findIndex((c) => /: player$/.test(c.getAttribute('aria-label'))));
  assert.ok(player >= 0);
  // One cell can be reached with Tab; the arrow keys move from cell to cell
  assert.equal(await page.locator('#visual [tabindex="0"]').count(), 1);
  await page.focus('#visual [tabindex="0"]');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Row 2, column 2: empty');
  await page.keyboard.press('End');
  assert.match(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), /^Row 2, column 8: /);
  // The focused cell has an outline; its facts are only highlighted in the Debug tab (as when hovering)
  assert.equal(await page.evaluate(() => document.activeElement.matches(':focus-visible')), true);
  assert.equal(await page.locator('.grid-visual-cell.linked').count(), 0);
  await page.click('label[for=tab5]');
  await page.focus('#visual [tabindex="0"]');
  assert.equal(await page.locator('.grid-visual-cell.linked').count(), 1);
  // After a game, the focus stays on its cell while going through time
  await page.selectOption('#speed-selector', '0');
  await page.click('#play-button');
  await wait_for_verdict(page);
  await page.focus('#visual [tabindex="0"]');
  const where = await page.evaluate(() => document.activeElement.getAttribute('aria-label').split(':')[0]);
  await page.click('#timeline-prev');
  await page.focus('#visual [tabindex="0"]');
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label').split(':')[0]), where);
});

test('a slow download of clingo shows its progress, and clingo is downloaded once', async (t) => {
  if (skip) {
    t.skip(skip);
    return;
  }
  const page = await browser.newPage({ serviceWorkers: 'block' });
  t.after(() => page.close());
  let downloads = 0;
  await page.route('**/clingo.wasm', async (route) => {
    downloads++;
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.continue();
  });
  await page.goto(base + '?file=flag3');
  await page.waitForSelector('#loading:not([hidden])');
  assert.match(await page.textContent('#loading-text'), /^Loading clingo, the solver that runs the programs/);
  await page.waitForSelector('body[data-ready=true]', { timeout: 30000 });
  assert.equal(await page.isHidden('#loading'), true);
  assert.ok(await page.locator('#visual .grid-visual-cell').count() > 0);
  assert.equal(downloads, 1);
});

test('boards of all sizes fit, with square cells, on a large screen and on a phone', async (t) => {
  if (skip) {
    t.skip(skip);
    return;
  }
  // (1280: the board next to the tabs; 1920 also, and smaller after resizing; 390: a phone)
  for (const viewport of [{ width: 1280, height: 800 }, { width: 1920, height: 1080, resize: true }, { width: 390, height: 844, resize: true }]) {
    const page = await browser.newPage({ serviceWorkers: 'block', viewport });
    t.after(() => page.close());
    await page.goto(base);
    await page.waitForSelector('body[data-ready=true]');
    for (const [w, h] of [[1, 1], [3, 2], [8, 6], [4, 20], [30, 4], [40, 30]]) {
      const r = await page.evaluate(async ([w, h]) => {
        const { show_grid } = await import('./js/grid-visual.js');
        show_grid(`setting(grid_width(${w})). setting(grid_height(${h})). observe(at(1,1,player)). observe(at(1,1,flag)). observe(at(${h},${w},flag)).`);
        const v = document.getElementById('visual');
        const board = v.getBoundingClientRect();
        const cell = v.children[0].getBoundingClientRect();
        return {
          board_right: board.right, board_height: board.height, cell_w: cell.width, cell_h: cell.height,
          page_width: document.documentElement.scrollWidth, overflow: [...v.children].some((c) => c.scrollWidth > c.clientWidth + 1),
        };
      }, [w, h]);
      const what = `${w}x${h} on ${viewport.width}x${viewport.height}`;
      assert.ok(Math.abs(r.cell_w - r.cell_h) < 0.5, `${what}: cells are not square (${r.cell_w} x ${r.cell_h})`);
      assert.ok(r.board_right <= viewport.width, `${what}: the board is wider than the screen`);
      assert.ok(r.board_height <= viewport.height * (viewport.width >= 1100 ? 0.55 : 0.7) + 4, `${what}: the board is too high for the screen`);
      assert.ok(r.page_width <= viewport.width, `${what}: the page is wider than the screen`);
      assert.equal(r.overflow, false, `${what}: items do not fit in a cell`);
      assert.ok(r.cell_w >= 6, what);
    }
    // The board follows the size of the window
    if (!viewport.resize) continue;
    await page.evaluate(async () => (await import('./js/grid-visual.js')).show_grid('setting(grid_width(8)). setting(grid_height(6)).'));
    const before = await page.locator('#visual').boundingBox();
    await page.setViewportSize({ width: Math.round(viewport.width * 0.7), height: viewport.height });
    await page.waitForFunction((w) => document.getElementById('visual').getBoundingClientRect().width < w, before.width);
  }
});

test('the board next to the tabs on wide screens (an option), and above them otherwise', async (t) => {
  if (skip) {
    t.skip(skip);
    return;
  }
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } });
  t.after(() => page.close());
  await page.goto(base + '?tab=3&internals=true');
  await page.waitForSelector('body[data-ready=true]');
  const layout = () => page.evaluate(() => {
    const board = document.getElementById('board-pane').getBoundingClientRect();
    const tabs = document.getElementById('tabs-pane').getBoundingClientRect();
    const labels = [...document.querySelectorAll('.tab-label')].filter((l) => l.offsetParent);
    return {
      side_by_side: board.right <= tabs.left && board.top < tabs.bottom,
      // (the selected tab is a pixel higher)
      one_row: Math.max(...labels.map((l) => l.getBoundingClientRect().top)) - Math.min(...labels.map((l) => l.getBoundingClientRect().top)) < 10,
      board_top: board.top, page_width: document.documentElement.scrollWidth,
    };
  });
  let r = await layout();
  assert.equal(r.side_by_side, true);
  assert.equal(r.one_row, true);
  // The board stays in view while the tabs scroll
  await page.evaluate(() => window.scrollTo(0, 400));
  await page.waitForFunction(() => window.scrollY > 300);
  r = await layout();
  assert.ok(r.board_top >= -1 && r.board_top < 50, `the board is not in view (${r.board_top})`);
  // The tabs stay on one row in a narrower window, also when a tab is marked
  await set_program(page, 'player_move_program', 'foo :- bar(X).');
  for (const width of [1100, 1180, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(500);
    r = await layout();
    assert.equal(r.side_by_side, true, `${width}`);
    assert.equal(r.one_row, true, `${width}: the tabs are on more than one row`);
    assert.ok(r.page_width <= width, `${width}: the page is wider than the screen`);
  }
  // Below 1100 pixels (and when the option is off), the board is above the tabs
  await page.setViewportSize({ width: 1000, height: 900 });
  assert.equal((await layout()).side_by_side, false);
  await page.setViewportSize({ width: 1440, height: 900 });
  await open_settings(page);
  await page.uncheck('#option-side-by-side');
  await close_settings(page);
  assert.equal((await layout()).side_by_side, false);
  await page.goto(base + '?side_by_side=true');
  await page.waitForSelector('body[data-ready=true]');
  assert.equal((await layout()).side_by_side, true);
});

test('the file pickers can be used with the keyboard, and show the focus', async (t) => {
  const page = await open(t, '?tab=7&grader=true');
  if (!page) return;
  // (a listener from the start: Playwright only takes over file dialogs once one is there,
  // and with only waitForEvent below, the key could come first, and the dialog be missed)
  page.on('filechooser', () => {});
  await page.waitForTimeout(100);
  for (const [id, tab] of [['file-input', 7], ['folder-input', 7], ['grading-input', 8], ['grading-import', 8]]) {
    await page.click(`label[for=tab${tab}]`);
    // (from the element before it, with Tab: as someone with a keyboard would)
    await page.locator(`#${id}`).evaluate((input) => {
      const all = [...document.querySelectorAll('button, input, select, summary')].filter((e) => e === input || e.offsetParent);
      all[all.indexOf(input) - 1].focus();
    });
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.id), id);
    const outline = await page.locator(`label[for=${id}]`).evaluate((l) => getComputedStyle(l).outlineStyle);
    assert.equal(outline, 'solid', `the label of #${id} shows the focus`);
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Enter')]);
    assert.equal(await chooser.element().evaluate((e) => e.id), id);
    // (close it, with nothing chosen: while one is open, the browser opens no other; the
    // folder picker needs a folder, an empty one)
    const folder = await chooser.element().evaluate((e) => e.webkitdirectory);
    await chooser.setFiles(folder ? fs.mkdtempSync(path.join(os.tmpdir(), 'lg-empty-')) : []);
  }
  assert.deepEqual(page.errors, []);
});

test('dark mode: dark colors and editors, but the board stays white', async (t) => {
  if (skip) {
    t.skip(skip);
    return;
  }
  const page = await browser.newPage({ serviceWorkers: 'block', colorScheme: 'dark' });
  t.after(() => page.close());
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base + '?tab=4');
  await page.waitForSelector('body[data-ready=true]');
  const colors = () => page.evaluate(() => {
    const style = (sel) => getComputedStyle(document.querySelector(sel));
    return {
      page: style('main').backgroundColor,
      board: style('#visual').backgroundColor,
      cell_text: style('#visual .grid-visual-cell').color,
    };
  });
  await page.waitForFunction(() => document.querySelector('#player_move_program').classList.contains('ace_dark'));
  let c = await colors();
  assert.notEqual(c.page, 'rgb(255, 255, 255)');
  assert.equal(c.board, 'rgb(255, 255, 255)');
  assert.equal(c.cell_text, 'rgb(85, 85, 85)');
  // A change of the setting changes the page and the editors at once
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForFunction(() => !document.querySelector('#player_move_program').classList.contains('ace_dark'));
  c = await colors();
  assert.equal(c.page, 'rgb(255, 255, 255)');
  assert.equal(c.board, 'rgb(255, 255, 255)');
  // Printed, the page is light
  await page.emulateMedia({ colorScheme: 'dark', media: 'print' });
  assert.equal((await colors()).page, 'rgb(255, 255, 255)');
  assert.deepEqual(errors, []);
});

test('the theme button at the top goes from Auto to Light to Dark, and the choice is kept', async (t) => {
  if (skip) {
    t.skip(skip);
    return;
  }
  const context = await browser.newContext({ serviceWorkers: 'block', colorScheme: 'dark' });
  t.after(() => context.close());
  const page = await context.newPage();
  const errors = [];
  collect_errors(page, errors);
  await page.goto(base + '?tab=4');
  await page.waitForSelector('body[data-ready=true]');
  const state = () => page.evaluate(() => ({
    theme: document.documentElement.dataset.theme,
    button: document.getElementById('theme-button').textContent,
    label: document.getElementById('theme-button').getAttribute('aria-label'),
    page: getComputedStyle(document.querySelector('main')).backgroundColor,
    board: getComputedStyle(document.querySelector('#visual')).backgroundColor,
    stored: localStorage.getItem('logic-game:theme'),
  }));
  const until = (theme) => page.waitForFunction((t) => document.documentElement.dataset.theme === t &&
    document.querySelector('#player_move_program').classList.contains('ace_dark') === (t === 'dark'), theme);
  // Auto, with a dark system: dark
  await until('dark');
  let s = await state();
  assert.equal(s.button, '◐ Auto');
  assert.match(s.label, /^Color theme: Auto/);
  assert.equal(s.board, 'rgb(255, 255, 255)');
  assert.equal(s.stored, null);
  // Light, although the system is dark
  await page.click('#theme-button');
  await until('light');
  s = await state();
  assert.deepEqual([s.button, s.page, s.stored], ['☀ Light', 'rgb(255, 255, 255)', 'light']);
  // ... also after a reload (set before the page is shown: no dark page first)
  await page.reload();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
  await page.waitForSelector('body[data-ready=true]');
  await until('light');
  assert.equal((await state()).button, '☀ Light');
  // Dark, with a light system; the board stays white
  await page.emulateMedia({ colorScheme: 'light' });
  await page.click('#theme-button');
  await until('dark');
  s = await state();
  assert.deepEqual([s.button, s.board, s.stored], ['☾ Dark', 'rgb(255, 255, 255)', 'dark']);
  assert.notEqual(s.page, 'rgb(255, 255, 255)');
  // The same button in Settings, with the keyboard: back to Auto, which follows the system again
  await open_settings(page);
  const in_settings = page.locator('#dialog-settings [data-theme-toggle]');
  assert.equal(await in_settings.textContent(), '☾ Dark');
  await in_settings.focus();
  await page.keyboard.press('Enter');
  await until('light');
  assert.equal(await in_settings.textContent(), '◐ Auto');
  await close_settings(page);
  s = await state();
  assert.deepEqual([s.button, s.stored], ['◐ Auto', null]);
  await page.emulateMedia({ colorScheme: 'dark' });
  await until('dark');
  // A choice made in another tab of the site counts here too
  const other = await context.newPage();
  await other.goto(base);
  await other.waitForSelector('body[data-ready=true]');
  await other.click('#theme-button');
  await until('light');
  assert.equal((await state()).button, '☀ Light');
  assert.deepEqual(errors, []);
});

test('Settings and the keyboard shortcuts: the gear, and ? when not typing', async (t) => {
  const page = await open(t, '?tab=4');
  if (!page) return;
  // The gear opens Settings, with the options; Escape closes it, and the focus goes back
  await page.click('#settings-button');
  await page.waitForSelector('#dialog-settings[open]');
  assert.equal(await page.isVisible('#option-grader'), true);
  assert.equal(await page.isVisible('#option-timeout'), true);
  await page.keyboard.press('Escape');
  await page.waitForSelector('#dialog-settings:not([open])', { state: 'attached' });
  assert.equal(await page.evaluate(() => document.activeElement.id), 'settings-button');
  // The Control tab no longer has the options themselves
  assert.equal(await page.locator('#section-control input[data-option]').count(), 0);
  // ? (when not typing) opens the shortcuts
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('?');
  await page.waitForSelector('#dialog-keys[open]');
  assert.match(await page.textContent('#dialog-keys'), /Ctrl\+Enter[\s\S]*Space[\s\S]*this list/);
  // ... where ? does nothing more (no second dialog), and Escape closes it
  await page.keyboard.press('?');
  await page.keyboard.press('Escape');
  await page.waitForSelector('#dialog-keys:not([open])', { state: 'attached' });
  assert.equal(await page.locator('dialog[open]').count(), 0);
  // ... also from Settings
  await open_settings(page);
  await page.click('#dialog-settings button[data-open=dialog-keys]');
  await page.waitForSelector('#dialog-keys[open]');
  await page.keyboard.press('Escape');
  await page.waitForSelector('#dialog-keys:not([open])', { state: 'attached' });
  assert.equal(await page.isVisible('#dialog-settings'), true);
  await close_settings(page);
  // While typing (in an editor, or a number field), ? is just a character
  await page.click('#player_move_program .ace_content');
  await page.keyboard.press('End');
  await page.keyboard.type('%?');
  assert.equal(await page.locator('dialog[open]').count(), 0);
  assert.match(await page.evaluate(() => window.logic_game.editors.value('player_move_program')), /%\?/);
  await page.focus('#test-levels');
  await page.keyboard.press('?');
  assert.equal(await page.locator('dialog[open]').count(), 0);
  // With the focus on a button, ? opens the shortcuts
  await page.focus('#theme-button');
  await page.keyboard.press('?');
  await page.waitForSelector('#dialog-keys[open]');
  assert.deepEqual(page.errors, []);
});

test('on a phone, all eight tabs have a name, in a row that scrolls (not the page)', async (t) => {
  if (skip) {
    t.skip(skip);
    return;
  }
  const context = await browser.newContext({ ...devices['iPhone 13'], serviceWorkers: 'block' });
  t.after(() => context.close());
  const page = await context.newPage();
  await page.goto(base + '?grader=true&internals=true');
  await page.waitForSelector('body[data-ready=true]');
  const labels = await page.evaluate(() => [...document.querySelectorAll('.tab-label')].map((l) => {
    const r = l.getBoundingClientRect();
    return { text: l.textContent, size: getComputedStyle(l).fontSize, top: Math.round(r.top) };
  }));
  assert.equal(labels.length, 8);
  for (const l of labels) assert.ok(l.text && l.size !== '0px', JSON.stringify(l));
  assert.equal(new Set(labels.map((l) => l.top)).size, 1, JSON.stringify(labels));
  for (const tab of [8, 6, 1]) {
    await page.click(`label[for=tab${tab}]`);
    const [scroll, width] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
    assert.ok(scroll <= width, `tab ${tab}: the page is ${scroll} pixels wide on a ${width} pixel screen`);
    // (the open tab is scrolled into the row)
    const box = await page.locator(`label[for=tab${tab}]`).boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= width + 1, `tab ${tab}: ${JSON.stringify(box)}`);
  }
});
