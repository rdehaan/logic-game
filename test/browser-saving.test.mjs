// Tests in a real browser (see browser-helpers.mjs) of keeping the work of players:
// what they typed is not lost when another game is loaded, and work that they
// throw away does not come back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { base, open, set_program, value, wait_saved } from './browser-helpers.mjs';

const MINE = 'do(move(down)). % mine';
const strategy = (page) => value(page, 'player_move_program');
const title = (page) => page.textContent('#game-title');

// Type something, and do the next thing at once (before it is saved after a moment).
const type_and = (page, action, arg) => page.evaluate(([text, source, a]) => {
  window.logic_game.editors.set_value('player_move_program', text);
  // (a function of this test)
  if (source === 'load') {
    document.getElementById('example-games').value = a;
    document.querySelector('button[data-action=load_game]').click();
  } else if (source === 'hash') {
    window.location.hash = a;
  } else {
    document.querySelector(`button[data-action=${source}]`).click();
  }
}, [MINE, action, arg]);

const saved = (page) => page.evaluate(() => Object.fromEntries(window.logic_game.work.origins()
  .map((o) => [o, window.logic_game.work.load(o).game.player_move_program])));

async function load_example(page, name) {
  await page.evaluate((path) => {
    document.getElementById('example-games').value = path;
    document.querySelector('button[data-action=load_game]').click();
  }, `examples/${name}.json`);
}

const game_file = (name, game) => ({ name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(game)) });
async function load_file(page, file, message = /^Done loading/) {
  await page.evaluate(() => { document.getElementById('upload-status').textContent = ''; });
  await page.setInputFiles('#file-input', file);
  await page.waitForFunction((source) => new RegExp(source).test(document.getElementById('upload-status').textContent), message.source);
}

test('saving: loading another example at once keeps what was typed last', async (t) => {
  const page = await open(t, '?file=flag3');
  if (!page) return;
  await type_and(page, 'load', 'examples/flag2.json');
  await page.waitForFunction(() => document.getElementById('game-title').textContent === 'Find the flag 2');
  assert.deepEqual(await saved(page), { 'example:flag3': MINE });
  assert.notEqual(await strategy(page), MINE);
  await load_example(page, 'flag3');
  await page.waitForFunction(() => document.getElementById('game-title').textContent === 'Find the flag 3');
  assert.equal(await strategy(page), MINE);
  assert.deepEqual(page.errors, []);
});

test('saving: opening a share link in the same window keeps what was typed last, and the shared game has its own work', async (t) => {
  const page = await open(t, '?file=flag3');
  if (!page) return;
  const code = await page.evaluate(async () => {
    const { encode_game } = await import(new URL('js/storage.js', document.baseURI));
    return encode_game({ ...window.logic_game.editors.game(), player_move_program: '% shared' });
  });
  await type_and(page, 'hash', '#game=' + code);
  await page.waitForFunction(() => document.getElementById('game-title').textContent === 'The shared game');
  assert.equal(await strategy(page), '% shared');
  assert.deepEqual(await saved(page), { 'example:flag3': MINE });
  // Changes to the shared game are saved apart, and are there when the link is opened again
  await set_program(page, 'player_move_program', '% shared, and changed');
  await wait_saved(page, '% shared, and changed');
  await page.goto('about:blank');
  await page.goto(base + '#game=' + code);
  await page.waitForSelector('body[data-ready=true]');
  assert.equal(await strategy(page), '% shared, and changed');
  assert.equal((await saved(page))['example:flag3'], MINE);
  assert.deepEqual(page.errors, []);
});

test('saving: going back to the original drops the change, but keeps it as a snapshot', async (t) => {
  const page = await open(t, '?file=flag3');
  if (!page) return;
  page.on('dialog', (dialog) => dialog.accept());
  const original = await strategy(page);
  await type_and(page, 'revert_to_original');
  await page.waitForFunction((text) => window.logic_game.editors.value('player_move_program') === text, original);
  await page.waitForTimeout(800);      // (longer than the moment after which changes are saved)
  assert.deepEqual(await saved(page), {});
  assert.deepEqual(await page.evaluate(() => window.logic_game.versions.list('example:flag3').map((s) => s.game.player_move_program)), [MINE]);
});

test('saving: work that was forgotten does not come back; saying no keeps it', async (t) => {
  const page = await open(t, '?file=flag3');
  if (!page) return;
  let accept = false;
  page.on('dialog', (dialog) => (accept ? dialog.accept() : dialog.dismiss()));
  await type_and(page, 'forget_saved_work');
  await wait_saved(page, MINE);
  accept = true;
  await type_and(page, 'forget_saved_work');
  await page.waitForTimeout(800);
  assert.deepEqual(await saved(page), {});
  // The game stays on the page, and a next change is saved again
  assert.equal(await strategy(page), MINE);
  await set_program(page, 'player_move_program', '% again');
  await wait_saved(page, '% again');
});

test('saving: files: a file that cannot be read changes nothing, and work on a file is kept under its name', async (t) => {
  const page = await open(t, '?file=flag3');
  if (!page) return;
  await set_program(page, 'player_move_program', MINE);
  await load_file(page, { name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from('{"not": "a game"') }, /^Loading failed/);
  assert.equal(await strategy(page), MINE);
  assert.equal(await title(page), 'Find the flag 3');
  const game = await page.evaluate(() => window.logic_game.editors.game());
  await load_file(page, game_file('one.json', { ...game, player_move_program: '% one' }));
  assert.equal(await strategy(page), '% one');
  await set_program(page, 'player_move_program', '% one, changed');
  await load_file(page, game_file('two.json', { ...game, player_move_program: '% two' }));
  assert.equal(await strategy(page), '% two');
  assert.deepEqual(await saved(page), { 'example:flag3': MINE, 'file:one.json': '% one, changed' });
  assert.deepEqual(page.errors, []);
});

test('saving: a project file does not overwrite the work in this browser: that is kept as a snapshot', async (t) => {
  const page = await open(t, '?file=flag3');
  if (!page) return;
  await set_program(page, 'player_move_program', '% from the project');
  await wait_saved(page, '% from the project');
  await page.click('label[for=tab7]');
  const [download] = await Promise.all([page.waitForEvent('download'),
    page.evaluate(() => document.querySelector('button[data-action=download_project]').click())]);
  await set_program(page, 'player_move_program', MINE);
  await load_file(page, await download.path());
  assert.equal(await strategy(page), '% from the project');
  assert.ok((await page.evaluate(() => window.logic_game.versions.list('example:flag3').map((s) => s.game.player_move_program))).includes(MINE));
  assert.deepEqual(page.errors, []);
});

test('saving: when the storage of the browser is full, the page says that changes are not saved', async (t) => {
  const page = await open(t, '?file=flag3');
  if (!page) return;
  await set_program(page, 'player_move_program', '% saved');
  await wait_saved(page, '% saved');
  await page.evaluate(() => {
    window.real_set = Storage.prototype.setItem;
    Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); };
  });
  await set_program(page, 'player_move_program', MINE);
  await page.waitForFunction(() => /not saved/.test(document.getElementById('work-notice-text').textContent), null, { timeout: 5000 });
  // As soon as there is space again, the next change is saved
  await page.evaluate(() => { Storage.prototype.setItem = window.real_set; });
  await set_program(page, 'player_move_program', MINE + ' 2');
  await wait_saved(page, MINE + ' 2');
  assert.match(await page.textContent('#work-notice-text'), /^Your own version, saved in this browser at /);
});

test('saving: what is typed while a game is still being loaded is saved too', async (t) => {
  const page = await open(t, '?file=flag3');
  if (!page) return;
  // (clingo is slow: the start of the level is not on the board yet)
  await page.evaluate(() => {
    const solver = window.logic_game.solver;
    const solve = solver.solve;
    solver.solve = async (...args) => {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      return solve.apply(solver, args);
    };
  });
  await load_example(page, 'flag2');
  await page.waitForFunction(() => window.logic_game.editors.value('level_gen_program') !== '' &&
    document.getElementById('load-status').textContent.startsWith('Loading'));
  await page.waitForTimeout(500);
  assert.match(await page.textContent('#load-status'), /^Loading/);
  await set_program(page, 'player_move_program', MINE);
  await wait_saved(page, MINE);
  assert.deepEqual(await saved(page), { 'example:flag2': MINE });
});
