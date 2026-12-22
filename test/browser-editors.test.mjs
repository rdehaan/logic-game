// Tests in a real browser (see browser-helpers.mjs) of the editors, the errors and warnings, and the Debug tab.
import test from 'node:test';
import assert from 'node:assert/strict';
import { base, open, game_output, wait_for_verdict, set_program } from './browser-helpers.mjs';

test('syntax errors are shown in the editor while typing', async (t) => {
  const page = await open(t, '?tab=4');
  if (!page) return;
  await set_program(page, 'player_move_program', 'do(move(down)).\ndo(move(up)) :- observe(at(R,C,player).');
  await page.waitForSelector('#player_move_program-problems li');
  assert.deepEqual(await page.locator('#player_move_program-problems li').allTextContents(),
    ['Error (line 2): syntax error, unexpected ., expecting ) or ;']);
  assert.equal(await page.locator('#player_move_program .ace_gutter-cell.ace_error').count(), 1);
  assert.match(await page.getAttribute('label[for=tab4]', 'class'), /has-errors/);
  // Fixing the error removes the marks
  await set_program(page, 'player_move_program', 'do(move(down)).');
  await page.waitForSelector('#player_move_program-problems li', { state: 'detached' });
  assert.doesNotMatch(await page.getAttribute('label[for=tab4]', 'class') || '', /has-errors/);
});

test('unsafe variables are shown in the editor', async (t) => {
  const page = await open(t, '?tab=3');
  if (!page) return;
  await set_program(page, 'goal_program', 'win :- at(R,C,player), at(R,C,flag).\n\nlose(X) :- current_time(T), T > 10.');
  await page.waitForSelector('#goal_program-problems li');
  const [text] = await page.locator('#goal_program-problems li').allTextContents();
  assert.match(text, /^Error \(line 3\): unsafe variables in: .*'X' is unsafe/);
});

test('errors during a game are reported with the program and line', async (t) => {
  const page = await open(t, '?tab=5');
  if (!page) return;
  await set_program(page, 'player_move_program', '% oops\ndo(move(down)) :- observe(at(R,C,player).');
  await page.selectOption('#speed-selector', '100');
  await page.click('#play-button');
  await wait_for_verdict(page);
  assert.match(await game_output(page), /Player strategy: error:\n {4}Player strategy, line 2, column 41: syntax error/);
});

test('hints about special predicates are shown in the editor and in the Debug tab', async (t) => {
  const page = await open(t, '?tab=4');
  if (!page) return;
  await set_program(page, 'player_move_program', 'do(move(down)) :- at(R,C,player).\nremeber(x).');
  await page.waitForSelector('#player_move_program-problems li.severity-warning');
  const items = await page.locator('#player_move_program-problems li').allTextContents();
  assert.match(items[0], /^Warning \(line 1\): at\/3 never holds here: the player does not see the state/);
  assert.match(items[1], /^Warning \(line 2\): remeber\/1 is derived but never used.*Did you mean remember\/1\?/);
  assert.match(await page.getAttribute('label[for=tab4]', 'class'), /has-warnings/);
  assert.equal(await page.textContent('#problems-notice'), '\u26A0 2 warnings in the programs');
  assert.match(await page.textContent('#player_move_program-problems + *, p.editor-interface') || '', /Gets: /);
  // The notice opens the Debug tab with the list; clicking an item goes to the program
  await page.click('#problems-notice');
  assert.equal(await page.isChecked('#tab5'), true);
  assert.equal(await page.locator('#problems-summary li').count(), 2);
  await page.locator('#problems-summary li').first().click();
  assert.equal(await page.isChecked('#tab4'), true);
  // Fixing the program removes the hints
  await set_program(page, 'player_move_program', 'do(move(down)) :- observe(at(R,C,player)).');
  await page.waitForSelector('#player_move_program-problems li', { state: 'detached' });
  assert.equal(await page.isHidden('#problems-notice'), true);
});

test('a violated constraint is marked in the editor, and a lost game points to the warnings', async (t) => {
  const page = await open(t, '?tab=3');
  if (!page) return;
  await set_program(page, 'goal_program', 'win :- at(R,C,player), at(R,C,flag).\nlose(timeout) :- current_time(T), T >= 3.\n:- current_time(2).');
  await page.selectOption('#speed-selector', '100');
  await page.click('#play-button');
  await wait_for_verdict(page);
  const output = await game_output(page);
  assert.match(output, /- Winning conditions: no answer set, because this constraint is violated:\n {4}Winning conditions, line 3: :- current_time\(2\)\./);
  assert.match(output, /^LOSE! \(lose\(timeout\)\)\n\(There is 1 error or warning in the programs that may explain this/);
  const items = await page.locator('#goal_program-problems li').allTextContents();
  assert.deepEqual(items, ['Warning (line 3): This constraint was violated during the game, so the winning conditions program had no answer set (see the game output).']);
});

test('problems with the board are shown under it', async (t) => {
  const page = await open(t, '?editor=true&tab=5');
  if (!page) return;
  await set_program(page, 'level_settings', 'setting(grid_width(8)).');
  await page.click('button[data-action=update_interface]');
  await page.waitForSelector('#board-message:not([hidden])');
  assert.equal(await page.textContent('#board-message'), 'The board cannot be drawn: the level settings have no setting(grid_height(H)).');
});

// Hover (with a mouse event) over row/column of an editor; returns the help shown, or null.
async function hover_help(page, key, row, column) {
  return page.evaluate(async ([key, row, column]) => {
    const editor = window.logic_game.editors.get(key);
    editor.container.scrollIntoView({ block: 'center' });
    const c = editor.renderer.textToScreenCoordinates(row, column);
    const y = c.pageY + editor.renderer.lineHeight / 2;
    editor.container.dispatchEvent(new MouseEvent('mousemove', { clientX: c.pageX + 2, clientY: y, bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 300));
    const tip = document.querySelector('.predicate-help');
    return tip && !tip.hidden ? tip.textContent : null;
  }, [key, row, column]);
}

test('below the board: why the player made no move, with a link to the rule', async (t) => {
  const page = await open(t, '?file=flag3');
  if (!page) return;
  // (the flag is not below the player: the rule never applies)
  await set_program(page, 'player_move_program', '% go down to the flag\ndo(move(down)) :- observe(at(R1,C,player)), observe(at(R2,C,flag)), R1 < R2.');
  await page.selectOption('#speed-selector', '0');
  await page.click('#play-button');
  await wait_for_verdict(page);
  await page.fill('#timeline', '1');
  await page.dispatchEvent('#timeline', 'input');
  assert.match(await page.textContent('#timeline-label'), /the player made no move$/);
  assert.match(await page.textContent('#move-note'), /^None of your rules for do\(\.\.\.\) applied in this step.* See line 2 of your strategy\.$/);
  // (below the buttons)
  const buttons = await page.locator('.game-controls').boundingBox();
  assert.ok((await page.locator('#move-note').boundingBox()).y > buttons.y + buttons.height - 1);
  // The line number goes to the rule
  await page.locator('#move-note button', { hasText: '2' }).click();
  assert.equal(await page.isChecked('#tab4'), true);
  assert.equal(await page.evaluate(() => window.logic_game.editors.get('player_move_program').getCursorPosition().row), 1);
  // After a change, the note says that it is about the game that was played
  await set_program(page, 'player_move_program', 'do(move(left)).');
  await page.click('#timeline-next');
  await page.click('#timeline-prev');
  assert.match(await page.textContent('#move-note'), /You changed your strategy since this game/);
  // No note for a step with one move
  await page.click('#play-button');
  await wait_for_verdict(page);
  await page.fill('#timeline', '1');
  await page.dispatchEvent('#timeline', 'input');
  assert.equal(await page.isHidden('#move-note'), true);
});

test('the Debug tab marks what changed since the step before, or shows only that', async (t) => {
  const page = await open(t, '?file=flag3-with-solutions&tab=5');
  if (!page) return;
  await page.selectOption('#speed-selector', '0');
  await page.click('#play-button');
  await wait_for_verdict(page);
  await page.fill('#timeline', '2');
  await page.dispatchEvent('#timeline', 'input');
  // (step 2: the player moved, so its place and the time are new)
  const value = (i) => page.locator('#debug-step .output-editor').nth(i).evaluate((e) => ace.edit(e).getValue());
  assert.match(await page.textContent('.debug-legend'), /^Compared with the step before/);
  assert.match(await value(0), /^current_time\(1\)\.\n.*setting\(grid_width/s);
  assert.ok(await page.locator('#debug-step .output-editor').first().locator('.fact-new').count() >= 2);
  assert.match(await page.locator('.debug-gone').first().textContent(), /^Gone since the step before: current_time\(0\)\. .*observe\(at\(\d+,\d+,player\)\)\.$/);
  // Only what changed
  await page.check('#option-only-changes');
  assert.match(await value(0), /^current_time\(1\)\.\nobserve\(at\(\d+,\d+,player\)\)\.$/);
  assert.match(await page.locator('.debug-unchanged').first().textContent(), /^⋯ \d+ unchanged facts not shown$/);
  assert.match(await page.locator('.debug-gone').first().textContent(), /^Gone since the step before: current_time\(0\)\. observe\(at\(\d+,\d+,player\)\)\.$/);
  // The first step has nothing to compare with
  await page.fill('#timeline', '1');
  await page.dispatchEvent('#timeline', 'input');
  assert.equal(await page.locator('.debug-legend').count(), 0);
  assert.match(await value(0), /setting\(grid_width/);
  // (an option, also in a link)
  await page.goto(base + '?only_changes=false&tab=5');
  await page.waitForSelector('body[data-ready=true]');
  assert.equal(await page.isChecked('#option-only-changes'), false);
});

test('the Debug tab shows the same after going through the steps as when going to a step at once', async (t) => {
  // (its editors are used again from step to step: nothing of an earlier step may stay behind)
  const debug_view = (page) => page.evaluate(() => [...document.querySelectorAll('#debug-step .output-editor')].map((elem) => {
    const editor = ace.edit(elem);
    const markers = Object.values(editor.session.getMarkers()).filter((m) => m.clazz === 'fact-new').map((m) => m.range.start.row).sort((a, b) => a - b);
    return { text: editor.getValue(), markers, height: elem.offsetHeight, undo: editor.session.getUndoManager().hasUndo() };
  }));
  const play = async (page) => {
    await page.selectOption('#speed-selector', '-1');
    await page.click('#play-button');
    await wait_for_verdict(page);
    await page.evaluate(() => document.activeElement.blur());
  };
  const settled = (page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const stepping = await open(t, '?file=flag3-with-solutions&tab=5');
  if (!stepping) return;
  await play(stepping);
  await stepping.keyboard.press('Home');
  for (let i = 0; i < 5; i++) await stepping.keyboard.press('ArrowRight');
  await stepping.keyboard.press('ArrowLeft');
  await stepping.keyboard.press('ArrowRight');
  await settled(stepping);
  const at_once = await open(t, '?file=flag3-with-solutions&tab=5');
  await play(at_once);
  await at_once.fill('#timeline', '6');
  await at_once.dispatchEvent('#timeline', 'input');
  await settled(at_once);
  const [a, b] = [await debug_view(stepping), await debug_view(at_once)];
  assert.ok(a.length > 0);
  assert.ok(a.some((e) => e.markers.length > 0));
  assert.deepEqual(a, b);
  assert.ok(a.every((e) => e.height > 0 && !e.undo));
});

test('facts and the board: hovering over a fact shows its cell, and over a cell its facts', async (t) => {
  const page = await open(t, '?file=flag3-with-solutions&tab=5');
  if (!page) return;
  await page.selectOption('#speed-selector', '0');
  await page.click('#play-button');
  await wait_for_verdict(page);
  await page.fill('#timeline', '1');
  await page.dispatchEvent('#timeline', 'input');
  // Over the fact of the player in the player input: its cell on the board
  const point = await page.evaluate(() => {
    const editor = ace.edit(document.querySelector('#debug-step .output-editor'));
    editor.container.scrollIntoView({ block: 'center' });
    const lines = editor.getValue().split('\n');
    const row = lines.findIndex((l) => /^observe\(at\(\d+,\d+,player\)\)\.$/.test(l));
    const c = editor.renderer.textToScreenCoordinates(row, 3);
    const [, r, col] = /at\((\d+),(\d+)/.exec(lines[row]);
    return { x: c.pageX + 2, y: c.pageY + editor.renderer.lineHeight / 2, index: (Number(r) - 1) * 8 + Number(col) };
  });
  await page.mouse.move(point.x, point.y);
  await page.waitForFunction(() => document.querySelectorAll('.grid-visual-cell.linked').length === 1);
  assert.equal(await page.evaluate(() => [...document.getElementById('visual').children].findIndex((c) => c.classList.contains('linked')) + 1), point.index);
  // (and the facts about that cell)
  assert.ok(await page.locator('#debug-step .fact-linked').count() >= 1);
  // Away from the editors: no highlights
  await page.mouse.move(1, 1);
  await page.waitForFunction(() => !document.querySelector('.grid-visual-cell.linked'));
  // Over a cell: the facts about it
  await page.locator('.grid-visual-cell').nth(point.index - 1).hover();
  await page.waitForFunction(() => document.querySelectorAll('#debug-step .fact-linked').length >= 1);
  await page.mouse.move(1, 1);
  await page.waitForFunction(() => document.querySelectorAll('#debug-step .fact-linked').length === 0);
  // In the other tabs, a cell is not highlighted when hovering over it
  await page.click('label[for=tab4]');
  await page.locator('.grid-visual-cell').nth(point.index - 1).hover();
  await page.waitForTimeout(200);
  assert.equal(await page.locator('.grid-visual-cell.linked').count(), 0);
  // (and leaving the Debug tab while hovering takes the highlight away)
  await page.click('label[for=tab5]');
  await page.locator('.grid-visual-cell').nth(point.index - 1).hover();
  await page.waitForFunction(() => document.querySelectorAll('.grid-visual-cell.linked').length === 1);
  await page.evaluate(() => { document.getElementById('tab4').checked = true; document.getElementById('tab4').dispatchEvent(new Event('change')); });
  assert.equal(await page.locator('.grid-visual-cell.linked').count(), 0);
});

test('moving through the steps keeps the page where it was scrolled to', async (t) => {
  const page = await open(t, '?file=flag11-with-solutions-a&tab=5');
  if (!page) return;
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.selectOption('#speed-selector', '-1');
  await page.click('#play-button');
  await wait_for_verdict(page);
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('Home');
  for (let i = 0; i < 5; i++) {
    await page.evaluate(() => window.scrollTo(0, 500));
    await page.keyboard.press('ArrowRight');
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const y = await page.evaluate(() => window.scrollY);
    assert.ok(Math.abs(y - 500) < 30, `scrolled to ${y} after step ${i + 2}`);
  }
});

test('help about special predicates in the editors', async (t) => {
  const page = await open(t, '?tab=4');
  if (!page) return;
  await set_program(page, 'player_move_program', 'do(move(down)) :- observe(at(R1,C,player)), at(R2,C,flag).\nfoo :- bar.');
  assert.equal(await hover_help(page, 'player_move_program', 0, 1),
    "do/1do(X): a move of the player, such as do(move(up)). This program passes it on to the nature's moves program.");
  assert.match(await hover_help(page, 'player_move_program', 0, 20), /^observe\/1observe\(X\): what the player observes.*This program gets it from the game\.$/);
  assert.match(await hover_help(page, 'player_move_program', 0, 45), /^at\/3at\(R,C,O\).*The player strategy does not get it \(it is used by level generation/);
  assert.equal(await hover_help(page, 'player_move_program', 1, 1), null);       // not special
  // Autocompletion while typing
  await page.evaluate(() => {
    const editor = window.logic_game.editors.get('player_move_program');
    editor.focus();
    editor.navigateFileEnd();
  });
  await page.keyboard.type('\nreme');
  await page.waitForSelector('.ace_autocomplete', { state: 'visible', timeout: 5000 });
  assert.match(await page.textContent('.ace_autocomplete'), /remember\/1/);
  await page.waitForTimeout(300);      // (until the list is updated for all typed letters)
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => window.logic_game.editors.value('player_move_program').split('\n').pop()), 'remember(');
  // No suggestions while typing a variable
  await page.keyboard.type('X');
  await page.waitForTimeout(400);
  assert.equal(await page.locator('.ace_autocomplete').isVisible(), false);
});

test('the errors under an editor can be used with the keyboard', async (t) => {
  const page = await open(t, '?tab=4');
  if (!page) return;
  await set_program(page, 'player_move_program', 'do(move(down)).\ndo(move(up)) :- observe(at(R,C,player).');
  const item = page.locator('#player_move_program-problems li button');
  await item.first().waitFor();
  await item.first().focus();
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => window.logic_game.editors.get('player_move_program').getCursorPosition().row), 1);
  assert.equal(await page.evaluate(() => document.activeElement.closest('#player_move_program') !== null), true);
  assert.deepEqual(page.errors, []);
});
