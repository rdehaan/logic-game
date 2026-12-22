// Tests in a real browser (see browser-helpers.mjs) of playing: levels, the lock of the game rules, pause and stop, the timeline, and testing a strategy.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  browser, open, game_output, wait_for_verdict, open_sections, set_program, value,
} from './browser-helpers.mjs';

test('the page loads a level, and the example solution wins', async (t) => {
  const page = await open(t);
  if (!page) return;
  assert.equal(await page.locator('#visual .grid-visual-cell').count(), 48);
  await page.selectOption('#speed-selector', '100');
  await page.click('#play-button');
  await wait_for_verdict(page);
  assert.match(await game_output(page), /^WIN!/);
  assert.equal(await page.isDisabled('#stop-button'), true);
  assert.equal(await page.isEnabled('#reset-button'), true);
  assert.deepEqual(page.errors, []);
  assert.deepEqual(page.external, []);
});

test('generating a level', async (t) => {
  const page = await open(t, '?editor=true&tab=5');
  if (!page) return;
  const before = await page.evaluate(() => window.logic_game.editors.value('level_state'));
  for (let i = 0; i < 5; i++) {
    await page.click('#generate-button');
    await page.waitForFunction(() => !document.getElementById('generate-button').disabled);
  }
  const after = await page.evaluate(() => window.logic_game.editors.value('level_state'));
  assert.match(after, /at\(\d+,\d+,player\)\./);
  assert.match(after, /at\(\d+,\d+,flag\)\./);
  assert.ok(before);
  assert.deepEqual(page.errors, []);
});

test('a program that does not terminate is stopped, and the page stays responsive', async (t) => {
  const page = await open(t, '?timeout=2');
  if (!page) return;
  await set_program(page, 'nature_program', 'n(0). n(X+1) :- n(X).');
  await page.click('#play-button');
  // The page responds while clingo is busy
  const t0 = Date.now();
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 100)));
  assert.ok(Date.now() - t0 < 1000);
  await wait_for_verdict(page, /STOPPED!/, 20000);
  assert.match(await game_output(page), /^STOPPED! \(Nature's moves: clingo took longer than 2 seconds and was stopped\)/);
  assert.equal(await page.isEnabled('#play-button'), true);
});

test('the Stop button stops clingo, and the next game works', async (t) => {
  const page = await open(t, '?timeout=60');
  if (!page) return;
  await set_program(page, 'nature_program', 'n(0). n(X+1) :- n(X).');
  await page.click('#play-button');
  await page.waitForTimeout(1000);
  await page.click('#stop-button');
  await page.waitForFunction(() => document.getElementById('stop-button').disabled, null, { timeout: 5000 });
  assert.equal(await page.isEnabled('#play-button'), true);
  // Back to the nature's moves program of the example (the changed one was saved)
  page.on('dialog', (dialog) => dialog.accept());
  await page.waitForSelector('#work-notice:not([hidden])');
  await page.click('button[data-action=revert_to_original]');
  await page.waitForFunction(() => !/n\(0\)/.test(window.logic_game.editors.value('nature_program')));
  await page.selectOption('#speed-selector', '100');
  await page.click('#play-button');
  await wait_for_verdict(page);
  assert.match(await game_output(page), /^WIN!/);
  assert.deepEqual(page.errors, []);
});

test('pause and resume', async (t) => {
  const page = await open(t);
  if (!page) return;
  await page.selectOption('#speed-selector', '1000');
  await page.click('#play-button');
  await page.waitForFunction(() => /STEP 1 /.test(window.logic_game.game_output()));
  await page.click('#pause-button');
  await page.waitForFunction(() => !document.getElementById('play-button').disabled, null, { timeout: 5000 });
  const paused_at = (await game_output(page)).length;
  await page.waitForTimeout(1500);
  assert.equal((await game_output(page)).length, paused_at);
  await page.selectOption('#speed-selector', '100');
  await page.click('#play-button');
  await wait_for_verdict(page);
  assert.match(await game_output(page), /^WIN!/);
});

test('the speeds As fast as possible and Instant', async (t) => {
  const page = await open(t);
  if (!page) return;
  for (const speed of ['0', '-1']) {
    await page.selectOption('#speed-selector', speed);
    await page.click('#play-button');
    await wait_for_verdict(page);
    assert.match(await game_output(page), /^WIN!/);
    // The board shows the end of the game
    assert.equal(await page.locator('#visual .grid-visual-cell').count(), 48);
    await page.waitForFunction(() => !document.getElementById('play-button').disabled);
  }
  assert.match(await game_output(page), /- Time in clingo: winning conditions \d+ ms/);
});

test('playing step by step, and looking back', async (t) => {
  const page = await open(t);
  if (!page) return;
  assert.equal(await page.isHidden('#timeline-box'), true);
  // Step starts a game and plays one step
  for (let i = 1; i <= 3; i++) {
    await page.click('#step-button');
    await page.waitForFunction(() => !document.getElementById('step-button').disabled);
    assert.equal(await page.textContent('#timeline-label'), `Time ${i} of ${i}`);
    assert.match(await page.textContent('#board-status'), new RegExp(`^Paused at time ${i}\\.`));
  }
  assert.equal(await page.isDisabled('#pause-button'), true);
  assert.equal(await page.isEnabled('#stop-button'), true);
  assert.ok(await page.locator('.grid-visual-cell.changed').count() > 0);
  // The cells that changed are not marked, unless that is turned on
  assert.equal(await page.isChecked('#mark-changes'), false);
  assert.equal(await page.locator('.grid-visual-cell.changed').first().evaluate((e) => getComputedStyle(e).boxShadow), 'none');
  await page.check('#mark-changes');
  assert.equal(await page.locator('.grid-visual-cell.changed').first().evaluate((e) => getComputedStyle(e).boxShadow !== 'none'), true);
  await page.uncheck('#mark-changes');
  // Back one time: the move the player made there
  await page.click('#timeline-prev');
  assert.match(await page.textContent('#timeline-label'), /^Time 2 of 3: the player moved do\(move\(\w+\)\)$/);
  // Play to the end, then look back with the slider and from the game output
  await page.selectOption('#speed-selector', '0');
  await page.click('#play-button');
  await wait_for_verdict(page);
  const end = await page.textContent('#timeline-label');
  assert.match(end, /^Time (\d+) of \1: WIN/);
  await page.fill('#timeline', '1');
  await page.dispatchEvent('#timeline', 'input');
  assert.match(await page.textContent('#timeline-label'), /^Time 0 of \d+: the player moved /);
  assert.equal(await page.locator('.grid-visual-cell.changed').count(), 0);
  // The Debug tab shows the step of the board, with a slider of its own
  await page.click('label[for=tab5]');
  assert.match(await page.textContent('#debug-step-label'), /^Time 0 \(as on the board\): what the player saw/);
  assert.match(await page.textContent('#debug-step'), /Player input/);
  // with the facts of each program in a locked editor, one fact per line
  const output_editors = page.locator('#debug-step .ace_editor.output-editor');
  assert.ok(await output_editors.count() >= 3);
  assert.equal(await output_editors.first().evaluate((e) => ace.edit(e).getReadOnly()), true);
  assert.match(await output_editors.first().evaluate((e) => ace.edit(e).getValue()), /^current_time\(0\)\.\n/);
  assert.ok(await page.locator('#debug-step .ace_editor .ace_keyword, #debug-step .ace_editor .ace_constant, #debug-step .ace_editor .ace_paren').count() > 0);
  assert.match(await page.textContent('#debug-messages'), /^WIN!/);
  // (next to the board, the slider under the board is used; otherwise the Debug tab has its own)
  assert.equal(await page.isHidden('.debug-timeline'), true);
  await page.click('#timeline-next');
  assert.match(await page.textContent('#timeline-label'), /^Time 1 of /);
  assert.match(await page.textContent('#debug-step-label'), /^Time 1 /);
  await page.evaluate(() => { document.getElementById('option-side-by-side').checked = false; document.getElementById('option-side-by-side').dispatchEvent(new Event('change')); });
  assert.equal(await page.isVisible('.debug-timeline'), true);
  await page.click('#debug-next');
  assert.match(await page.textContent('#timeline-label'), /^Time 2 of /);
  assert.match(await page.textContent('#debug-step-label'), /^Time 2 /);
  // Changing a program after the game: the board says so
  await set_program(page, 'player_move_program', (await value(page, 'player_move_program')) + '\n% changed');
  assert.match(await page.textContent('#board-status'), /^The board shows the last game \(WIN at time \d+\)\. Since then, you changed: Player strategy\./);
  // A new game starts a new timeline
  await page.click('#reset-button');
  assert.equal(await page.isHidden('#timeline-box'), true);
  assert.match(await page.textContent('#debug-step'), /Play a game/);
  // and clearing the level after a game removes it too
  await page.click('#play-button');
  await wait_for_verdict(page);
  assert.equal(await page.isVisible('#timeline-box'), true);
  await page.click('#clear-button');
  assert.equal(await page.isHidden('#timeline-box'), true);
  assert.equal(await page.textContent('#board-status'), 'There is no level: generate one.');
  assert.equal(await page.isDisabled('#play-button'), true);
});

test('the game rules are locked together; unlocking keeps the level until the level programs change', async (t) => {
  const page = await open(t, '?tab=3');
  if (!page) return;
  const read_only = () => page.evaluate(() => ['aux_program', 'level_gen_program', 'visibility_program', 'nature_program', 'goal_program', 'player_move_program']
    .map((k) => window.logic_game.editors.get(k).getReadOnly()));
  assert.deepEqual(await read_only(), [true, true, true, true, true, false]);
  const level = await value(page, 'level_state');
  await page.click('#unlock-button');
  assert.deepEqual(await read_only(), [false, false, false, false, false, false]);
  assert.equal(await page.textContent('#play-button'), '\u23F5\u00A0Lock rules and play');
  assert.equal(await page.textContent('#generate-button'), '\u239A\u00A0Lock rules and generate level');
  assert.match(await page.textContent('#board-status'), /The game rules are unlocked/);
  // Changing the winning conditions keeps the level
  await set_program(page, 'goal_program', (await value(page, 'goal_program')) + '\n% changed');
  await page.click('#lock-button');
  assert.equal(await value(page, 'level_state'), level);
  assert.equal(await page.textContent('#play-button'), '\u23F5\u00A0Play');
  // Changing the level generation removes the level when locking
  await page.click('#unlock-button');
  await set_program(page, 'level_gen_program', (await value(page, 'level_gen_program')) + '\n% changed');
  await page.click('#lock-button');
  assert.equal(await value(page, 'level_state'), '');
  assert.match(await page.textContent('#board-status'), /^The level was removed: it was made with another version/);
  assert.deepEqual(await read_only(), [true, true, true, true, true, false]);
  // Lock rules and generate level
  await page.click('#unlock-button');
  await page.click('#generate-button');
  await page.waitForFunction(() => window.logic_game.editors.value('level_state') !== '');
  assert.match(await page.textContent('#board-status'), /^The board shows the start of the level \(generated at /);
  // During a game, the strategy cannot be changed either
  await page.selectOption('#speed-selector', '1000');
  await page.click('#play-button');
  await page.waitForFunction(() => window.logic_game.editors.get('player_move_program').getReadOnly());
  assert.equal(await page.isDisabled('#unlock-button'), true);
  await page.click('#stop-button');
  await page.waitForFunction(() => !window.logic_game.editors.get('player_move_program').getReadOnly());
});

test('a level made with another level generation program is out of date: generate a new one, or keep it on purpose', async (t) => {
  const page = await open(t, '?tab=3');
  if (!page) return;
  const level = await value(page, 'level_state');
  const status = () => page.textContent('#board-status');
  const outdated = () => page.evaluate(() => document.getElementById('visual-container').classList.contains('outdated'));
  await page.click('#unlock-button');
  // Other rules: the level is still fine
  await set_program(page, 'goal_program', (await value(page, 'goal_program')) + '\n% changed');
  assert.equal(await outdated(), false);
  assert.equal(await page.isEnabled('#play-button'), true);
  // The level generation program: the level is out of date, and Play and Step wait for a new level
  await set_program(page, 'level_gen_program', (await value(page, 'level_gen_program')) + '\n% changed');
  assert.equal(await outdated(), true);
  assert.match(await status(), /^This level is out of date: you changed the level generation program since it was made/);
  assert.equal(await page.isDisabled('#play-button'), true);
  assert.equal(await page.isDisabled('#step-button'), true);
  assert.match(await page.getAttribute('#play-button', 'title'), /^The level is out of date/);
  assert.match(await page.getAttribute('#generate-button', 'class'), /primary-button/);
  assert.match(await page.textContent('#rules-lock-text'), /locking removes it/);
  // Keeping it is a choice of its own
  await page.click('#board-status .keep-level-button');
  assert.equal(await outdated(), false);
  assert.equal(await page.isEnabled('#play-button'), true);
  assert.doesNotMatch(await page.getAttribute('#generate-button', 'class'), /primary-button/);
  assert.match(await status(), /^You kept the level/);
  await page.click('#lock-button');
  assert.equal(await value(page, 'level_state'), level);
  // A level removed by locking can be brought back, too
  await page.click('#unlock-button');
  await set_program(page, 'level_gen_program', (await value(page, 'level_gen_program')) + '\n% changed again');
  await page.click('#lock-button');
  assert.equal(await value(page, 'level_state'), '');
  assert.equal(await page.textContent('#board-status .keep-level-button'), 'Keep the old level anyway');
  assert.match(await page.getAttribute('#generate-button', 'class'), /primary-button/);
  await page.click('#board-status .keep-level-button');
  await page.waitForFunction(() => document.querySelectorAll('#visual .grid-visual-cell').length > 0);
  assert.equal(await value(page, 'level_state'), level);
  assert.equal(await page.isEnabled('#play-button'), true);
  await page.selectOption('#speed-selector', '0');
  await page.click('#play-button');
  await wait_for_verdict(page);
  // Generating a new level is the usual way
  await page.click('#unlock-button');
  await set_program(page, 'level_gen_program', (await value(page, 'level_gen_program')) + '\n% and again');
  assert.equal(await outdated(), true);
  await page.click('#generate-button');
  await page.waitForFunction(() => /^The board shows the start of the level \(generated at /.test(document.getElementById('board-status').textContent));
  assert.equal(await outdated(), false);
  assert.equal(await page.isEnabled('#play-button'), true);
  assert.equal(await page.locator('#board-status .keep-level-button').count(), 0);
  assert.deepEqual(page.errors, []);
});

test('testing a strategy on many levels, and playing a level of the test again', async (t) => {
  const page = await open(t, '?file=flag3&tab=4');
  if (!page) return;
  // This strategy only wins when the flag is below the player in the same column
  await set_program(page, 'player_move_program', 'do(move(down)) :- observe(at(R1,C,player)), observe(at(R2,C,flag)), R1 < R2.');
  await page.fill('#test-levels', '6');
  await page.click('#test-button');
  await page.waitForFunction(() => /^Done/.test(document.getElementById('test-progress').textContent), null, { timeout: 120000 });
  const summary = await page.textContent('#test-summary');
  assert.match(summary, /^6 levels: (\d+ won, )?\d+ lost\. \(Kept with this version in the Versions tab\.\)$/);
  const items = page.locator('#test-results li');
  assert.ok(await items.count() > 0);
  const first = await items.first().textContent();
  const [, seed, steps] = /^Level (\d+): LOSE! \(lose\(timeout\)\) \(after (\d+) steps\)/.exec(first);
  // Load the level and play it: the same result
  await items.first().locator('button', { hasText: 'Load this level' }).click();
  await page.waitForSelector('#board-message:not([hidden])');
  assert.equal(await page.textContent('#board-message'), `This is level ${seed} of the test. Play plays it exactly as in the test.`);
  await page.selectOption('#speed-selector', '0');
  await page.click('#play-button');
  await wait_for_verdict(page);
  assert.match(await game_output(page), /^LOSE! \(lose\(timeout\)\)/);
  assert.equal((await game_output(page)).match(/^## STEP \d+ ##$/gm).length, Number(steps));
  // A link to the level gives the same level
  const level_state = await page.evaluate(() => window.logic_game.editors.value('level_state'));
  await page.click('label[for=tab7]');
  await open_sections(page);
  await page.click('button[data-action=share_game]');
  await page.waitForFunction(() => document.getElementById('share-link').value !== '');
  const link = await page.inputValue('#share-link');
  assert.match(link, new RegExp(`&seed=${seed}$`));
  const other = await browser.newPage();
  t.after(() => other.close());
  await other.goto(link);
  await other.waitForSelector('body[data-ready=true]');
  await other.waitForSelector('#board-message:not([hidden])');
  assert.equal(await other.evaluate(() => window.logic_game.editors.value('level_state')), level_state);
  // Any level of the test can be loaded by its number, also one that was won
  await page.click('label[for=tab4]');
  assert.equal(await page.isVisible('#test-level'), true);
  const lost = await items.evaluateAll((lis) => lis.map((li) => Number(/^Level (\d+)/.exec(li.textContent)[1])));
  const won = [1, 2, 3, 4, 5, 6].find((n) => !lost.includes(n));
  const chosen = won ?? lost[0];
  await page.fill('#test-level-number', String(chosen));
  await page.click('#test-level-load');
  await page.waitForFunction((n) => document.getElementById('board-message').textContent === `This is level ${n} of the test. Play plays it exactly as in the test.`, chosen);
  await page.click('#play-button');
  await wait_for_verdict(page);
  assert.match(await game_output(page), won != null ? /^WIN!/ : /^LOSE!/);
  // (a number outside the test)
  await page.fill('#test-level-number', '7');
  await page.click('#test-level-load');
  assert.equal(await page.textContent('#test-level-status'), 'The test played levels 1 to 6.');
});

test('after a change, Play again plays the level again and comes back to the same time', async (t) => {
  const page = await open(t, '?file=flag3-with-solutions');
  if (!page) return;
  await page.selectOption('#speed-selector', '0');
  await page.click('#play-button');
  await wait_for_verdict(page);
  assert.equal(await page.locator('.replay-button').count(), 0);
  await page.fill('#timeline', '3');
  await page.dispatchEvent('#timeline', 'input');
  assert.match(await page.textContent('#timeline-label'), /^Time 2 of /);
  await set_program(page, 'player_move_program', (await value(page, 'player_move_program')) + '\n% changed');
  assert.match(await page.textContent('#board-status'), /Since then, you changed: Player strategy\./);
  await page.click('.replay-button');
  await page.waitForFunction(() => /WIN!|LOSE!/.test(window.logic_game.game_output()) && !document.getElementById('play-button').disabled);
  assert.match(await page.textContent('#timeline-label'), /^Time 2 of /);
  assert.equal(await page.locator('.replay-button').count(), 0);
});

test('keyboard shortcuts: play, step, pause, and moving through the timeline', async (t) => {
  const page = await open(t, '?file=flag3-with-solutions');
  if (!page) return;
  await page.selectOption('#speed-selector', '0');
  await page.locator('h1').click();      // (the focus on the page, not in a field)
  // Space: one step at a time
  await page.keyboard.press('Space');
  await page.waitForFunction(() => document.getElementById('timeline-label').textContent === 'Time 1 of 1');
  await page.keyboard.press('Space');
  await page.waitForFunction(() => document.getElementById('timeline-label').textContent === 'Time 2 of 2');
  // Ctrl+Enter: play on
  await page.keyboard.press('Control+Enter');
  await wait_for_verdict(page);
  await page.waitForFunction(() => !document.getElementById('play-button').disabled);
  // The timeline: Home, End and the arrow keys
  await page.keyboard.press('Home');
  assert.match(await page.textContent('#timeline-label'), /^Time 0 of (\d+)/);
  await page.keyboard.press('ArrowRight');
  assert.match(await page.textContent('#timeline-label'), /^Time 1 of /);
  await page.keyboard.press('ArrowLeft');
  assert.match(await page.textContent('#timeline-label'), /^Time 0 of /);
  await page.keyboard.press('End');
  const end = await page.textContent('#timeline-label');
  assert.match(end, /^Time (\d+) of \1/);
  // While typing in an editor, Space and the arrows are the editor's; Ctrl+Enter plays
  await page.click('label[for=tab4]');
  const before = await value(page, 'player_move_program');
  await page.evaluate(() => { const e = window.logic_game.editors.get('player_move_program'); e.focus(); e.navigateFileEnd(); });
  await page.keyboard.press('ArrowLeft');
  assert.equal(await page.textContent('#timeline-label'), end);
  await page.keyboard.press('Control+Enter');
  await page.waitForFunction(() => /STEP 1 /.test(window.logic_game.game_output()));
  assert.equal(await value(page, 'player_move_program'), before);
});

test('a test result stays with the game that was tested; loading another game stops the test', async (t) => {
  const page = await open(t, '?file=flag3-with-solutions&tab=4');
  if (!page) return;
  await page.fill('#test-levels', '200');
  await page.click('#test-button');
  await page.waitForFunction(() => /Level \d+ of 200/.test(document.getElementById('test-progress').textContent));
  await page.click('label[for=tab1]');
  await page.click('#first-games button[data-example=flag5]');
  await page.waitForFunction(() => /^Canceled after/.test(document.getElementById('test-progress').textContent));
  assert.deepEqual(await page.evaluate(() => window.logic_game.versions.list('example:flag5')), []);
  assert.deepEqual(await page.evaluate(() => window.logic_game.versions.list('example:flag3-with-solutions')), []);
  // A test that finishes is kept with its own game
  await page.fill('#test-levels', '2');
  await page.click('#test-button');
  await page.waitForFunction(() => /^Done/.test(document.getElementById('test-progress').textContent), null, { timeout: 60000 });
  const kept = await page.evaluate(() => window.logic_game.versions.list('example:flag5'));
  assert.equal(kept.length, 1);
  assert.equal(kept[0].tests[0].levels, 2);
});

test('taking a level program from another version removes a level that does not fit any more', async (t) => {
  const page = await open(t, '?file=flag2&tab=7');
  if (!page) return;
  await open_sections(page);
  page.on('dialog', (dialog) => dialog.accept());
  await page.click('#snapshot-button');
  // A new level generation program (with a new level)
  await page.click('label[for=tab3]');
  await page.click('#unlock-button');
  await set_program(page, 'level_gen_program', (await value(page, 'level_gen_program')) + '\n% changed');
  await page.click('#generate-button');
  await page.waitForFunction(() => /generated at/.test(document.getElementById('board-status').textContent));
  // Take the old level generation program: the rules stay locked, the level goes
  await page.click('label[for=tab7]');
  await open_sections(page);
  await page.locator('#snapshot-list li[data-id]').first().getByText('Compare with current').click();
  await page.locator('.diff-program[data-field=level_gen_program]').getByRole('button').click();
  await page.waitForFunction(() => window.logic_game.editors.value('level_state') === '');
  assert.match(await page.textContent('#board-status'), /^The level was removed: it was made with another version/);
  assert.equal(await page.evaluate(() => window.logic_game.editors.get('level_gen_program').getReadOnly()), true);
});

test('after a change with an error, the board does not offer to play again', async (t) => {
  const page = await open(t);
  if (!page) return;
  await page.selectOption('#speed-selector', '-1');
  await page.click('#play-button');
  await wait_for_verdict(page);
  // (WIN! without "(win)", which says nothing more)
  assert.match(await game_output(page), /^WIN!\n/);
  // The game was played: the invitation to the tutorial goes away
  assert.equal(await page.isHidden('#tutorial-invite'), true);
  const program = await page.evaluate(() => window.logic_game.editors.value('player_move_program'));
  await set_program(page, 'player_move_program', program + '\n% changed');
  await page.waitForSelector('#board-status .replay-button');
  await set_program(page, 'player_move_program', program + '\nbroken(');
  await page.waitForFunction(() => /Fix the errors in the programs first/.test(document.getElementById('board-status').textContent));
  assert.equal(await page.locator('#board-status .replay-button').count(), 0);
  await set_program(page, 'player_move_program', program + '\n% fixed');
  await page.waitForSelector('#board-status .replay-button');
  assert.deepEqual(page.errors, []);
});

test('during a game, also a paused one, the level cannot be changed in the level editor', async (t) => {
  const page = await open(t, '?editor=true&file=flag3-with-solutions&tab=5');
  if (!page) return;
  const level = () => page.evaluate(() => ({
    read_only: window.logic_game.editors.get('level_state').getReadOnly(),
    settings_read_only: window.logic_game.editors.get('level_settings').getReadOnly(),
    show: !document.getElementById('show-level-button').disabled,
    why: document.getElementById('show-level-button').title,
  }));
  assert.deepEqual(await level(), { read_only: false, settings_read_only: false, show: true, why: '' });
  await page.selectOption('#speed-selector', '1000');
  await page.click('#play-button');
  await page.waitForFunction(() => document.getElementById('timeline-label').textContent.startsWith('Time 1'));
  await page.click('#pause-button');
  await page.waitForFunction(() => !document.getElementById('play-button').disabled);
  assert.deepEqual(await level(), { read_only: true, settings_read_only: true, show: false, why: 'Not while a game is going on (Stop ends it).' });
  // The game goes on with its level, to the end
  await page.selectOption('#speed-selector', '0');
  await page.click('#play-button');
  await wait_for_verdict(page);
  assert.match(await game_output(page), /^WIN!/);
  assert.deepEqual((await level()).read_only, false);
  // Stop also gives the level editor back
  await page.selectOption('#speed-selector', '1000');
  await page.click('#play-button');
  await page.waitForFunction(() => document.getElementById('timeline-label').textContent.startsWith('Time 1'));
  await page.click('#pause-button');
  await page.waitForFunction(() => !document.getElementById('play-button').disabled);
  await page.click('#stop-button');
  await page.waitForFunction(() => !window.logic_game.editors.get('level_state').getReadOnly());
  assert.equal((await level()).show, true);
  assert.deepEqual(page.errors, []);
});

test('an error in the page during a game ends the game, and every button works again', async (t) => {
  const page = await open(t, '?file=flag3-with-solutions&tab=5');
  if (!page) return;
  await page.selectOption('#speed-selector', '1000');
  await page.click('#play-button');
  await page.waitForFunction(() => document.getElementById('timeline-label').textContent.startsWith('Time 1'));
  await page.click('#pause-button');
  await page.waitForFunction(() => !document.getElementById('play-button').disabled);
  // Something that should not happen: clingo fails in an unexpected way
  await page.evaluate(() => {
    const solver = window.logic_game.solver;
    solver.real_solve = solver.solve;
    solver.solve = async () => { throw new Error('something unexpected'); };
  });
  page.on('console', () => {});      // (the error is also logged in the console)
  await page.click('#play-button');
  await page.waitForFunction(() => !/Playing/.test(document.getElementById('board-status').textContent));
  assert.match(await page.textContent('#board-status'), /stopped by an error in the page/);
  assert.match(await game_output(page), /stopped by an error in the page: something unexpected/);
  assert.equal(await page.isDisabled('#stop-button'), true);
  assert.equal(await page.isDisabled('#play-button'), false);
  assert.equal(await page.evaluate(() => window.logic_game.editors.get('player_move_program').getReadOnly()), false);
  // ... and a next game plays as usual
  await page.evaluate(() => { window.logic_game.solver.solve = window.logic_game.solver.real_solve; });
  await page.selectOption('#speed-selector', '0');
  await page.click('#play-button');
  await wait_for_verdict(page);
  assert.match(await game_output(page), /^WIN!/);
});

// A strategy that keeps clingo busy for much longer than the tests wait.
const ENDLESS = 'n(0). n(X+1) :- n(X).';

test('Pause and then Stop, while clingo is busy with a step: the game ends without errors', async (t) => {
  const page = await open(t, '?file=flag1-with-solutions&timeout=60');
  if (!page) return;
  await set_program(page, 'player_move_program', ENDLESS);
  await page.click('#play-button');
  await page.waitForFunction(() => document.getElementById('timeline-label').textContent.startsWith('Time 0'));
  await page.click('#pause-button');
  // The step goes on, so the game is not paused yet: it can only be stopped
  assert.equal(await page.isDisabled('#pause-button'), true);
  assert.equal(await page.isDisabled('#play-button'), true);
  assert.equal(await page.isDisabled('#step-button'), true);
  await page.click('#stop-button');
  await page.waitForFunction(() => document.getElementById('stop-button').disabled, null, { timeout: 10000 });
  await page.waitForTimeout(300);
  assert.deepEqual(page.errors, []);
  assert.equal(await page.isDisabled('#play-button'), false);
  assert.doesNotMatch(await page.textContent('#board-status'), /Playing|error/);
});

test('Pause right after Play pauses at the start of the game', async (t) => {
  const page = await open(t, '?file=flag1-with-solutions');
  if (!page) return;
  await page.evaluate(() => {
    document.getElementById('play-button').click();
    document.getElementById('pause-button').click();
  });
  await page.waitForFunction(() => /^Paused at time 0/.test(document.getElementById('board-status').textContent));
  assert.match(await page.textContent('#play-button'), /Resume/);
  await page.click('#play-button');
  await wait_for_verdict(page);
  assert.match(await game_output(page), /^WIN!/);
  assert.deepEqual(page.errors, []);
});
