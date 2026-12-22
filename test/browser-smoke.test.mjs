// The most important things that players do, as a short test for every browser
// (see browser-helpers.mjs). It runs with the other tests in Chromium, and on
// GitHub also in Firefox and WebKit (the engine of Safari):
//   TEST_BROWSER=firefox npm run test:smoke
import test from 'node:test';
import assert from 'node:assert/strict';
import { game_output, open, set_program, wait_for_verdict } from './browser-helpers.mjs';

const strategy = (page) => page.evaluate(() => window.logic_game.editors.value('player_move_program'));

test('smoke: the page loads, and a game is played and won', async (t) => {
  const page = await open(t, '?file=flag3-with-solutions');
  if (!page) return;
  await page.selectOption('#speed-selector', '0');
  await page.click('#play-button');
  await wait_for_verdict(page);
  assert.match(await game_output(page), /^WIN!/);
  assert.match(await page.textContent('#timeline-label'), /: WIN$/);
  assert.deepEqual(page.errors, []);
  assert.deepEqual(page.external, []);
});

test('smoke: generating a level, and playing one step', async (t) => {
  const page = await open(t, '?file=flag3-with-solutions');
  if (!page) return;
  await page.click('button[data-action=do_generate]');
  await page.waitForFunction(() => /generated at/.test(document.getElementById('board-status').textContent));
  await page.click('#step-button');
  await page.waitForFunction(() => /^Paused at time 1/.test(document.getElementById('board-status').textContent));
  await page.click('#stop-button');
  assert.equal(await page.isDisabled('#play-button'), false);
  assert.deepEqual(page.errors, []);
});

test('smoke: typing a strategy: errors are shown, and it is still there after a reload', async (t) => {
  const page = await open(t, '?file=flag3&tab=4');
  if (!page) return;
  await page.evaluate(() => window.logic_game.editors.get('player_move_program').focus());
  await page.keyboard.type('do(move(down)');
  await page.waitForFunction(() => window.logic_game.editors.count('error') > 0);
  await page.keyboard.press('End');
  await page.evaluate(() => window.logic_game.editors.set_value('player_move_program', ''));
  await page.keyboard.type('do(move(up)).');
  await page.waitForFunction(() => window.logic_game.editors.count('error') === 0);
  const typed = await strategy(page);
  assert.match(typed, /do\(move\(up\)\)\./);
  // (at once: what was typed last is saved when the page is left)
  await page.reload();
  await page.waitForSelector('body[data-ready=true]');
  assert.equal(await strategy(page), typed);
  assert.deepEqual(page.errors, []);
});

test('smoke: a program that does not terminate can be stopped, and the next game works', async (t) => {
  const page = await open(t, '?file=flag3-with-solutions&timeout=60');
  if (!page) return;
  const solution = await strategy(page);
  await set_program(page, 'player_move_program', 'n(0). n(X+1) :- n(X).');
  await page.click('#play-button');
  await page.waitForFunction(() => document.getElementById('timeline-label').textContent.startsWith('Time 0'));
  await page.click('#stop-button');
  await page.waitForFunction(() => document.getElementById('stop-button').disabled, null, { timeout: 15000 });
  await set_program(page, 'player_move_program', solution);
  await page.selectOption('#speed-selector', '0');
  await page.click('#play-button');
  await wait_for_verdict(page);
  assert.match(await game_output(page), /^WIN!/);
  assert.deepEqual(page.errors, []);
});

test('smoke: a share link opens the same game', async (t) => {
  const page = await open(t, '?file=flag3');
  if (!page) return;
  await set_program(page, 'player_move_program', '% shared\ndo(move(left)).');
  await page.evaluate(() => document.querySelector('button[data-action=share_game]').click());
  await page.waitForFunction(() => document.getElementById('share-link').value !== '');
  const link = await page.inputValue('#share-link');
  const other = await open(t, new URL(link).hash);
  assert.equal(await strategy(other), '% shared\ndo(move(left)).');
  assert.deepEqual([...page.errors, ...other.errors], []);
});
