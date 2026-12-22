// Tests in a real browser (see browser-helpers.mjs) of saved work, share links, files, the Versions tab and game folders.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {
  browser, base, skip, collect_errors, open_settings, close_settings, open, wait_for_verdict,
  open_sections, set_program, value, wait_saved,
} from './browser-helpers.mjs';

test('uploading a game file', async (t) => {
  const page = await open(t);
  if (!page) return;
  const game = {
    aux_program: '% uploaded',
    level_gen_program: 'setting(grid_width(2)). setting(grid_height(1)). at(1,1,player).',
    level_state: 'at(1,1,player).',
    level_settings: 'setting(grid_width(2)).\nsetting(grid_height(1)).',
    visibility_program: 'observe(at(R,C,O)) :- at(R,C,O).',
  };
  await page.setInputFiles('#file-input', { name: 'game.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(game)) });
  await page.waitForFunction(() => /Done loading/.test(document.getElementById('upload-status').textContent));
  assert.equal(await page.evaluate(() => window.logic_game.editors.value('aux_program')), '% uploaded');
  assert.equal(await page.evaluate(() => window.logic_game.editors.value('goal_program')), '');
  await page.waitForFunction(() => document.querySelectorAll('#visual .grid-visual-cell').length === 2);
});

test('changes are saved in the browser, and come back after a reload', async (t) => {
  const page = await open(t, '?file=flag3&tab=4');
  if (!page) return;
  page.on('dialog', (dialog) => dialog.accept());
  assert.equal(await page.isHidden('#work-notice'), true);
  await set_program(page, 'player_move_program', 'do(move(down)).');
  await page.waitForFunction(() => window.logic_game.work.origins().length === 1);
  // As soon as there are changes, there is a way back
  await page.waitForSelector('#work-notice:not([hidden])');
  await page.reload();
  await page.waitForSelector('body[data-ready=true]');
  assert.equal(await page.evaluate(() => window.logic_game.editors.value('player_move_program')), 'do(move(down)).');
  assert.match(await page.textContent('#work-notice'), /^\s*Your own version, saved in this browser at \d+:\d+.*\.\s*Back to the original\s*$/);
  assert.equal(await page.textContent('#game-title'), 'Find the flag 3');
  // Other games are not affected
  await page.click('label[for=tab1]');
  await page.selectOption('#example-games', 'examples/flag2.json');
  await page.click('button[data-action=load_game]');
  await page.waitForFunction(() => /Done loading/.test(document.getElementById('load-status').textContent));
  assert.notEqual(await page.evaluate(() => window.logic_game.editors.value('player_move_program')), 'do(move(down)).');
  assert.equal(await page.isHidden('#work-notice'), true);
  // Back to flag 3: the changes are loaded, until going back to the original
  await page.selectOption('#example-games', 'examples/flag3.json');
  await page.click('button[data-action=load_game]');
  await page.waitForSelector('#work-notice:not([hidden])');
  assert.match(await page.textContent('#work-notice'), /Your own version, saved in this browser at /);
  await page.click('button[data-action=revert_to_original]');
  await page.waitForSelector('#work-notice', { state: 'hidden' });
  assert.equal(await page.evaluate(() => window.logic_game.editors.value('player_move_program')), '');
  assert.deepEqual(await page.evaluate(() => window.logic_game.work.origins()), []);
});

test('share links', async (t) => {
  const page = await open(t, '?tab=4');
  if (!page) return;
  await set_program(page, 'player_move_program', '% shared strategy\ndo(move(down)).');
  await page.click('label[for=tab7]');
  await open_sections(page);
  await page.click('button[data-action=share_game]');
  await page.waitForSelector('#share-box:not([hidden])');
  const link = await page.inputValue('#share-link');
  assert.match(link, /\?tab=4#game=[A-Za-z0-9_-]+$/);
  assert.ok(link.length < 2500, `${link.length} characters`);
  // Someone else opens the link
  const other = await browser.newPage();
  t.after(() => other.close());
  await other.goto(link);
  await other.waitForSelector('body[data-ready=true]');
  assert.equal(await other.evaluate(() => window.logic_game.editors.value('player_move_program')), '% shared strategy\ndo(move(down)).');
  assert.equal(await other.evaluate(() => window.logic_game.editors.value('level_state')),
    await page.evaluate(() => window.logic_game.editors.value('level_state')));
  // and plays it
  await other.selectOption('#speed-selector', '100');
  await other.click('#play-button');
  await wait_for_verdict(other);
  // A link that is broken
  const broken = await browser.newPage();
  t.after(() => broken.close());
  await broken.goto(base + '#game=AAAA');
  await broken.waitForSelector('body[data-ready=true]');
  assert.match(await broken.textContent('#engine-status'), /The link could not be read/);
  assert.match(await broken.evaluate(() => window.logic_game.editors.value('level_gen_program')), /grid/);
});

test('forgetting all saved work', async (t) => {
  const page = await open(t, '?tab=4');
  if (!page) return;
  page.on('dialog', (dialog) => dialog.accept());
  await set_program(page, 'player_move_program', 'do(move(up)).');
  await page.waitForFunction(() => window.logic_game.work.origins().length === 1);
  await page.click('label[for=tab7]');
  await open_sections(page);
  assert.equal(await page.textContent('#saved-work-status'), 'There is saved work for 1 game.');
  await page.click('#forget-button');
  assert.equal(await page.textContent('#saved-work-status'), 'There is no saved work.');
  await page.reload();
  await page.waitForSelector('body[data-ready=true]');
  assert.notEqual(await page.evaluate(() => window.logic_game.editors.value('player_move_program')), 'do(move(up)).');
});

const snapshot_names = (page) => page.locator('#snapshot-list li[data-id] .snapshot-name').allTextContents();

test('the Versions tab: the game file to hand in first, the rest in sections that stay open', async (t) => {
  const page = await open(t, '?file=flag3&tab=7');
  if (!page) return;
  // At first, only the main things are shown
  assert.equal(await page.isVisible('button[data-action=download_game]'), true);
  assert.equal(await page.isVisible('#file-input + label, label[for=file-input]'), true);
  assert.equal(await page.locator('#section-versions details[open]').count(), 0);
  assert.equal(await page.isVisible('#snapshot-button'), false);
  assert.equal(await page.textContent('#game-reminder'), '');
  // A change: not downloaded yet
  // (the Versions tab is updated when the work is saved, shortly after a change)
  const reminder = (pattern) => page.waitForFunction((source) => new RegExp(source).test(document.getElementById('game-reminder').textContent), pattern.source);
  await set_program(page, 'player_move_program', 'do(move(down)).');
  await reminder(/^You have not downloaded the game file of Find the flag 3 yet\.$/);
  // Downloaded: the game file is the current version
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('button[data-action=download_game]')]);
  assert.equal(download.suggestedFilename(), 'find-the-flag-3.json');
  assert.match(await page.textContent('#game-reminder'), /^You downloaded the game file on .*: that is your current version\.$/);
  // Changed after the download: download it again
  await set_program(page, 'player_move_program', 'do(move(up)).');
  await reminder(/^You changed Find the flag 3 since you downloaded the game file on .*: download it again/);
  assert.equal(await page.locator('#game-reminder.attention').count(), 1);
  // The snapshots: their number in the heading; an opened section stays open
  await page.click('summary:has-text("Snapshots of")');
  await page.fill('#snapshot-name', 'up');
  await page.click('#snapshot-button');
  assert.equal(await page.textContent('#snapshot-count'), '(1)');
  await page.reload();
  await page.waitForSelector('body[data-ready=true]');
  assert.equal(await page.isVisible('#snapshot-button'), true);
  assert.equal(await page.isVisible('button[data-action=share_game]'), false);
  // Comparing opens the section of the comparison
  await page.click('summary:has-text("Snapshots of")');
  assert.equal(await page.isVisible('#snapshot-button'), false);
  await page.evaluate(() => window.logic_game.versions_tab.compare('original'));
  assert.equal(await page.isVisible('#diff-output'), true);
});

test('snapshots: keep, compare, take one program, restore', async (t) => {
  const page = await open(t, '?file=flag3&tab=7');
  if (!page) return;
  await open_sections(page);
  page.on('dialog', (dialog) => dialog.accept());
  await set_program(page, 'player_move_program', 'do(move(down)).');
  await set_program(page, 'goal_program', 'win :- at(R,C,player), at(R,C,flag).');
  await wait_saved(page, 'do(move(down)).');
  await page.fill('#snapshot-name', 'goes down');
  await page.fill('#snapshot-note', 'only down');
  await page.click('#snapshot-button');
  assert.deepEqual(await snapshot_names(page), ['goes down']);
  assert.equal(await page.textContent('#snapshot-list li[data-id] .snapshot-note'), 'only down');
  // A name is not HTML
  await set_program(page, 'player_move_program', 'do(move(up)).\n% now up');
  await set_program(page, 'goal_program', 'win :- at(R,C,player).');
  await wait_saved(page, 'do(move(up)).\n% now up');
  await page.fill('#snapshot-name', '<img src=x onerror=alert(1)>');
  await page.click('#snapshot-button');
  assert.deepEqual(await snapshot_names(page), ['<img src=x onerror=alert(1)>', 'goes down']);
  // Change it again, and compare with "goes down"
  await set_program(page, 'player_move_program', 'do(move(left)).');
  await wait_saved(page, 'do(move(left)).');
  await page.locator('#snapshot-list li[data-id]').nth(1).getByText('Compare with current').click();
  const strategy = page.locator('.diff-program[data-field=player_move_program]');
  assert.deepEqual(await strategy.locator('.diff-del').allTextContents(), ['1− do(move(down)).']);
  assert.deepEqual(await strategy.locator('.diff-add').allTextContents(), ['1+ do(move(left)).']);
  assert.match(await page.textContent('.diff-unchanged'), /No changes: Auxiliary program, .*Nature's moves\./);
  // Take only the winning conditions of "goes down"
  await page.locator('.diff-program[data-field=goal_program]').getByText('Use the Winning conditions of "goes down"').click();
  assert.equal(await value(page, 'goal_program'), 'win :- at(R,C,player), at(R,C,flag).');
  assert.equal(await value(page, 'player_move_program'), 'do(move(left)).');
  // (the version before was kept)
  assert.match((await snapshot_names(page))[0], /^Automatic snapshot before taking a program/);
  // Restore all of "goes down"
  await page.locator('#snapshot-list li[data-id]', { hasText: 'only down' }).getByText('Restore').click();
  await page.waitForFunction(() => window.logic_game.editors.value('player_move_program') === 'do(move(down)).');
  await page.waitForSelector('#snapshot-list li.current:has-text("The same as the snapshot \\"goes down\\"")');
  // Automatic snapshots can be hidden, and named to keep them
  await page.uncheck('#show-auto');
  assert.deepEqual(await snapshot_names(page), ['<img src=x onerror=alert(1)>', 'goes down']);
  await page.check('#show-auto');
  const auto = page.locator('#snapshot-list li.auto').first();
  await auto.getByText('Name and keep').click();
  await auto.locator('input[type=text]').fill('left');
  await auto.getByText('Save').click();
  assert.equal(await page.locator('#snapshot-list li.auto').count(), 1);
  // After a reload, everything is still there
  await page.reload();
  await page.waitForSelector('body[data-ready=true]');
  assert.equal((await snapshot_names(page)).length, 4);
  assert.deepEqual(page.errors, []);
});

test('test results are kept with the version, and going back to the original keeps a snapshot', async (t) => {
  const page = await open(t, '?file=flag1-with-solutions&tab=4');
  if (!page) return;
  page.on('dialog', (dialog) => dialog.accept());
  await page.fill('#test-levels', '3');
  await page.click('#test-button');
  await page.waitForFunction(() => /Done/.test(document.getElementById('test-progress').textContent), null, { timeout: 60000 });
  assert.match(await page.textContent('#test-summary'), /3 levels: 3 won\. \(Kept with this version in the Versions tab\.\)/);
  await page.click('#test-summary a.tab-link');
  assert.equal(await page.isChecked('#tab7'), true);
  assert.equal(await page.textContent('#snapshot-list .snapshot-badge.tested'), 'Test: 3 of 3 won');
  // Back to the original: the changed version is kept
  await set_program(page, 'player_move_program', 'do(wait).');
  await wait_saved(page, 'do(wait).');
  await page.click('button[data-action=revert_to_original]');
  await page.waitForSelector('#work-notice', { state: 'hidden' });
  const list = await page.evaluate(() => window.logic_game.versions.list('example:flag1-with-solutions'));
  assert.deepEqual(list.map((s) => [s.reason, s.game.player_move_program === 'do(wait).']), [['tested', false], ['revert', true]]);
});

test('project files: download, and continue in another browser', async (t) => {
  const page = await open(t, '?file=flag2&tab=7');
  if (!page) return;
  await open_sections(page);
  await set_program(page, 'player_move_program', '% my work\ndo(move(down)).');
  await wait_saved(page, '% my work\ndo(move(down)).');
  await page.fill('#snapshot-name', 'first');
  await page.click('#snapshot-button');
  await set_program(page, 'player_move_program', '% my work\ndo(move(up)).');
  await wait_saved(page, '% my work\ndo(move(up)).');
  assert.match(await page.textContent('#download-reminder'), /not downloaded the project file of Find the flag 2 yet/);
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('button[data-action=download_project]')]);
  assert.match(download.suggestedFilename(), /^find-the-flag-2-project-\d{4}-\d\d-\d\d\.json$/);
  const file = fs.readFileSync(await download.path());
  assert.match(await page.textContent('#download-reminder'), /nothing has changed since then/);
  // Another browser, with work of its own on the same game
  const context = await browser.newContext({ serviceWorkers: 'block' });
  t.after(() => context.close());
  const other = await context.newPage();
  other.on('dialog', (dialog) => dialog.accept());
  await other.goto(base + '?file=flag2&tab=7');
  await other.waitForSelector('body[data-ready=true]');
  await open_sections(other);
  await set_program(other, 'player_move_program', 'other work.');
  await wait_saved(other, 'other work.');
  await other.setInputFiles('#file-input', { name: 'p.json', mimeType: 'application/json', buffer: file });
  await other.waitForFunction(() => /Done loading the project Find the flag 2 \(1 snapshot\)/.test(document.getElementById('upload-status').textContent));
  assert.equal(await value(other, 'player_move_program'), '% my work\ndo(move(up)).');
  assert.deepEqual((await snapshot_names(other)).sort(), ['Automatic snapshot before loading a file', 'first']);
  assert.match(await other.textContent('#work-notice'), /Your own version, saved in this browser/);
  assert.equal(await other.textContent('#game-title'), 'Find the flag 2');
  // A plain game file still loads as before; a file that is not a game is refused
  await other.setInputFiles('#file-input', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"a": 1}') });
  await other.waitForFunction(() => /Loading failed: this is not a game or project file/.test(document.getElementById('upload-status').textContent));
});

test('everything in this browser: the list, a backup, and opening a game from the list', async (t) => {
  const page = await open(t, '?file=flag1&tab=7');
  if (!page) return;
  await open_sections(page);
  page.on('dialog', (dialog) => dialog.accept());
  await set_program(page, 'player_move_program', 'one.');
  await wait_saved(page, 'one.');
  const game = { aux_program: '% uploaded', level_gen_program: 'setting(grid_width(2)). setting(grid_height(1)). at(1,1,player).' };
  await page.setInputFiles('#file-input', { name: 'mine.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(game)) });
  await page.waitForFunction(() => /Done loading/.test(document.getElementById('upload-status').textContent));
  await set_program(page, 'player_move_program', 'two.');
  await wait_saved(page, 'two.');
  const rows = page.locator('#saved-games tbody tr');
  assert.equal(await rows.count(), 2);
  assert.match(await rows.nth(1).textContent(), /mine\.json \(open now\)/);
  // Open the other game from the list
  await rows.nth(0).getByText('Open').click();
  await page.waitForFunction(() => window.logic_game.editors.value('player_move_program') === 'one.');
  // A backup, loaded into another browser
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#backup-button')]);
  const context = await browser.newContext({ serviceWorkers: 'block' });
  t.after(() => context.close());
  const other = await context.newPage();
  other.on('dialog', (dialog) => dialog.accept());
  await other.goto(base + '?tab=7');
  await other.waitForSelector('body[data-ready=true]');
  await open_sections(other);
  await other.setInputFiles('#file-input', { name: 'backup.json', mimeType: 'application/json', buffer: fs.readFileSync(await download.path()) });
  await other.waitForFunction(() => /Done loading: 2 games/.test(document.getElementById('upload-status').textContent));
  await other.locator('#saved-games tbody tr', { hasText: 'mine.json' }).getByText('Open').click();
  await other.waitForFunction(() => window.logic_game.editors.value('player_move_program') === 'two.');
  assert.equal(await value(other, 'aux_program'), '% uploaded');
  // Forget one game
  await other.locator('#saved-games tbody tr', { hasText: 'Find the flag 1' }).getByText('Forget').click();
  assert.equal(await other.locator('#saved-games tbody tr').count(), 1);
});

test('reset everything: a fresh start, as on a first visit', async (t) => {
  const page = await open(t, '?tab=4&mark_changes=true');
  if (!page) return;
  page.on('dialog', (dialog) => dialog.accept());
  await page.click('#tutorial-invite button[data-action=dismiss_tutorial]');
  await open_settings(page);
  await page.check('#option-solutions');
  await close_settings(page);
  await set_program(page, 'player_move_program', 'do(move(up)).');
  await page.waitForFunction(() => window.logic_game.work.origins().length === 1);
  await page.click('label[for=tab7]');
  await open_sections(page);
  await page.fill('#snapshot-name', 'kept');
  await page.click('#snapshot-button');
  await page.evaluate(() => localStorage.setItem('someone-else', 'stays'));
  await Promise.all([page.waitForNavigation(), page.click('#reset-everything-button')]);
  await page.waitForSelector('body[data-ready=true]');
  assert.equal(new URL(page.url()).search, '');
  assert.deepEqual(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('logic-game:'))), []);
  assert.equal(await page.evaluate(() => localStorage.getItem('someone-else')), 'stays');
  assert.notEqual(await page.evaluate(() => window.logic_game.editors.value('player_move_program')), 'do(move(up)).');
  assert.equal(await page.isChecked('#tab1'), true);
  assert.equal(await page.isChecked('#option-solutions'), false);
  assert.equal(await page.isVisible('#tutorial-invite'), true);
  assert.deepEqual(page.errors, []);
});

test('game folders: download as a .zip, and load a folder or a .zip', async (t) => {
  const page = await open(t, '?file=flag2&tab=7');
  if (!page) return;
  await open_sections(page);
  await set_program(page, 'player_move_program', '% from a folder\ndo(move(down)).');
  await wait_saved(page, '% from a folder\ndo(move(down)).');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('button[data-action=download_folder]')]);
  assert.equal(download.suggestedFilename(), 'find-the-flag-2.zip');
  const { read_zip } = await import('../js/folder.js');
  const zipped = fs.readFileSync(await download.path());
  const files = await read_zip(new Uint8Array(zipped));
  assert.equal(files['find-the-flag-2/strategy.lp'], '% from a folder\ndo(move(down)).\n');
  assert.equal(JSON.parse(files['find-the-flag-2/game.json']).title, 'Find the flag 2');
  // Another browser loads the .zip
  const context = await browser.newContext({ serviceWorkers: 'block' });
  t.after(() => context.close());
  const other = await context.newPage();
  await other.goto(base + '?tab=7');
  await other.waitForSelector('body[data-ready=true]');
  await open_sections(other);
  await other.setInputFiles('#file-input', { name: 'find-the-flag-2.zip', mimeType: 'application/zip', buffer: zipped });
  await other.waitForFunction(() => /Done loading: find-the-flag-2\.zip \(Find the flag 2\)/.test(document.getElementById('upload-status').textContent));
  assert.equal(await value(other, 'player_move_program'), '% from a folder\ndo(move(down)).');
  assert.equal(await other.textContent('#game-title'), 'Find the flag 2');
  // and a folder (as the command-line version makes it)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'logic-game-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const folder = path.join(dir, 'my-game');
  fs.mkdirSync(path.join(folder, 'level'), { recursive: true });
  for (const [p, text] of Object.entries(files)) fs.writeFileSync(path.join(folder, p.replace(/^find-the-flag-2\//, '')), text);
  fs.writeFileSync(path.join(folder, 'strategy.lp'), 'do(move(right)).\n');
  fs.mkdirSync(path.join(folder, '.git'));
  fs.writeFileSync(path.join(folder, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  await other.setInputFiles('#folder-input', folder);
  await other.waitForFunction(() => /Done loading: the folder my-game/.test(document.getElementById('upload-status').textContent));
  assert.equal(await value(other, 'player_move_program'), 'do(move(right)).');
  // (game.json can name files with other extensions)
  const manifest = JSON.parse(fs.readFileSync(path.join(folder, 'game.json'), 'utf8'));
  manifest.files.player_move_program = 'src/player.asp';
  fs.writeFileSync(path.join(folder, 'game.json'), JSON.stringify(manifest));
  fs.mkdirSync(path.join(folder, 'src'));
  fs.writeFileSync(path.join(folder, 'src', 'player.asp'), 'do(move(up)).\n');
  await other.setInputFiles('#folder-input', folder);
  await other.waitForFunction(() => window.logic_game.editors.value('player_move_program') === 'do(move(up)).');
});

// A folder in the browser's own file system stands in for a folder that the player picks.
async function with_test_folder(page) {
  await page.addInitScript(() => {
    window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('linked', { create: true });
  });
}

async function folder_file(page, p) {
  return page.evaluate(async (name) => {
    let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('linked');
    const parts = name.split('/');
    for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
    try {
      return await (await (await dir.getFileHandle(parts.at(-1))).getFile()).text();
    } catch {
      return null;
    }
  }, p);
}

async function wait_folder_file(page, p, text) {
  for (let i = 0; i < 100 && await folder_file(page, p) !== text; i++) await page.waitForTimeout(100);
  assert.equal(await folder_file(page, p), text);
}

async function write_folder_file(page, p, text) {
  await page.evaluate(async ([name, contents]) => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('linked');
    const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
    await w.write(contents);
    await w.close();
  }, [p, text]);
}

test('game folders: a linked folder gets every change, and changes to its files are loaded', async (t) => {
  if (skip) {
    t.skip(skip);
    return;
  }
  const context = await browser.newContext({ serviceWorkers: 'block' });
  t.after(() => context.close());
  const page = await context.newPage();
  page.errors = [];
  collect_errors(page, page.errors);
  page.on('dialog', (dialog) => dialog.accept());
  await with_test_folder(page);
  await page.goto(base + '?file=flag3&tab=7');
  await page.waitForSelector('body[data-ready=true]');
  await open_sections(page);
  assert.equal(await page.isVisible('#folder-supported'), true);
  await set_program(page, 'player_move_program', 'do(move(down)).');
  await wait_saved(page, 'do(move(down)).');
  // An empty folder gets the current game
  await page.click('#open-folder-button');
  await page.waitForFunction(() => /Linked to the folder linked/.test(document.getElementById('folder-status').textContent));
  assert.equal(await folder_file(page, 'strategy.lp'), 'do(move(down)).\n');
  assert.match(await folder_file(page, 'level-generation.lp'), /RANDINT/);
  assert.ok(await folder_file(page, 'level/state.lp'));
  assert.equal(JSON.parse(await folder_file(page, 'game.json')).title, 'linked');
  assert.match(await page.textContent('#work-notice'), /^\s*Linked to the folder linked: changes are saved into its files/);
  assert.equal(await page.textContent('#game-title'), 'linked');
  // Changes in the page go into the files
  await set_program(page, 'player_move_program', 'do(move(up)).');
  await wait_folder_file(page, 'strategy.lp', 'do(move(up)).\n');
  // and changes to the files (e.g. by git) come into the page, after a snapshot of the page's version
  await write_folder_file(page, 'strategy.lp', '% changed outside\ndo(move(left)).\n');
  await page.waitForFunction(() => window.logic_game.editors.value('player_move_program') === '% changed outside\ndo(move(left)).', null, { timeout: 10000 });
  assert.match(await page.textContent('#folder-status'), /Loaded the changes to Player strategy from the folder linked/);
  const snapshots = await page.evaluate(() => window.logic_game.versions.list('folder:linked'));
  assert.equal(snapshots.at(-1).reason, 'folder');
  assert.equal(snapshots.at(-1).game.player_move_program, 'do(move(up)).');
  // A change to a file (e.g. git checkout) at the same time as a change in the page:
  // the file is not overwritten, and the page's version is kept as a snapshot
  await write_folder_file(page, 'strategy.lp', '% checked out\ndo(move(left)).\n');
  await set_program(page, 'player_move_program', 'typed at the same time.');
  await page.waitForFunction(() => window.logic_game.editors.value('player_move_program') === '% checked out\ndo(move(left)).', null, { timeout: 10000 });
  assert.equal(await folder_file(page, 'strategy.lp'), '% checked out\ndo(move(left)).\n');
  assert.equal((await page.evaluate(() => window.logic_game.versions.list('folder:linked'))).at(-1).game.player_move_program, 'typed at the same time.');
  await write_folder_file(page, 'strategy.lp', '% changed outside\ndo(move(left)).\n');
  await page.waitForFunction(() => window.logic_game.editors.value('player_move_program') === '% changed outside\ndo(move(left)).', null, { timeout: 10000 });
  // Clearing the level removes the level files (and generating one writes them again)
  await page.click('#clear-button');
  await wait_folder_file(page, 'level/state.lp', null);
  await page.click('#generate-button');
  await page.waitForFunction(() => window.logic_game.editors.value('level_state') !== '');
  await page.waitForFunction(() => /generated at/.test(document.getElementById('board-status').textContent));
  for (let i = 0; i < 50 && !(await folder_file(page, 'level/state.lp')); i++) await page.waitForTimeout(100);
  assert.ok(await folder_file(page, 'level/state.lp'));
  // After a reload, the page offers to link the folder again
  await page.reload();
  await page.waitForSelector('body[data-ready=true]');
  await page.waitForSelector('#folder-notice:not([hidden])');
  assert.match(await page.textContent('#folder-notice'), /linked to your game folder linked/);
  await page.click('#folder-notice button[data-action=relink_folder]');
  await page.waitForFunction(() => /Linked to the folder linked/.test(document.getElementById('folder-status').textContent));
  assert.equal(await value(page, 'player_move_program'), '% changed outside\ndo(move(left)).');
  // Unlinking: the files are not changed any more
  await page.click('#unlink-folder-button');
  await set_program(page, 'player_move_program', 'do(wait).');
  await wait_saved(page, 'do(wait).');
  await page.waitForTimeout(500);
  assert.equal(await folder_file(page, 'strategy.lp'), '% changed outside\ndo(move(left)).\n');
  assert.deepEqual(page.errors, []);
});
