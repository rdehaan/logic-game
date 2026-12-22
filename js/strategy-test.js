// Test your strategy (on the Strategy tab): plays many random levels, lists the
// ones that were not won, and opens any level of the test again.
//
// The page (main.js) passes in the state of the page (game-state.js), clingo, the
// editors, and what this part needs from the page (`app`):
//   lock_rules()
//   current()          -> { origin, title, original } of the game being edited (or null)
//   record_test(tested, game, n, counts)  -> keeps the result; returns the snapshot it is kept with
//   load_level(seed)   -> puts a level of the test into the editors
//   link_to(code, seed)  -> a link to a game, with that level
import { test_strategy } from './engine.js';
import { encode_game } from './storage.js';

const $ = (id) => document.getElementById(id);

async function copy_text(text, status_elem) {
  try {
    await navigator.clipboard.writeText(text);
    status_elem.textContent = 'The link is copied to the clipboard.';
  } catch {
    window.prompt('Copy this link:', text);
  }
}

function test_kept_note(s) {
  const a = document.createElement('a');
  a.href = '?tab=7';
  a.dataset.tab = '7';
  a.className = 'tab-link';
  a.textContent = s.name ? `(Kept with the snapshot "${s.name}" in the Versions tab.)` : '(Kept with this version in the Versions tab.)';
  return a;
}

function test_summary(counts) {
  const n = Object.values(counts).reduce((a, b) => a + b, 0);
  const names = { win: 'won', lose: 'lost', timeout: 'timed out (500 steps)', stopped: 'stopped (clingo took too long)', 'no level': 'no level generated' };
  const parts = Object.entries(names).filter(([k]) => counts[k]).map(([k, name]) => `${counts[k]} ${name}`);
  return `${n} level${n > 1 ? 's' : ''}: ${parts.join(', ')}.`;
}

export function create_strategy_test({ state, solver, editors, app }) {
  // The last test: the game as it was tested (encoded, for links), and the verdict of each level
  let last_test = null;

  async function run() {
    if (!state.idle) return;
    const levels = Math.max(1, Math.min(1000, Number($('test-levels').value) || 20));
    app.lock_rules();
    state.go('testing');
    $('test-cancel').hidden = false;
    $('test-summary').textContent = '';
    $('test-results').replaceChildren();
    $('test-level').hidden = true;
    $('test-level-status').textContent = '';
    last_test = null;
    const tested = app.current();     // (the test result is kept with this game)
    const game = editors.game();
    const code = await encode_game(game);
    const counts = {};
    const verdicts = [];
    const t0 = performance.now();
    try {
      await test_strategy(solver, game, {
        levels,
        cancelled: () => state.is('canceling'),
        on_level: (r) => {
          counts[r.verdict] = (counts[r.verdict] || 0) + 1;
          verdicts[r.seed] = r.verdict;
          $('test-progress').textContent = `Level ${r.seed} of ${levels} played..`;
          $('test-summary').textContent = test_summary(counts);
          if (r.verdict !== 'win') $('test-results').append(test_result_item(r, code));
        },
      });
    } finally {
      const canceled = state.is('canceling');
      state.go('idle');
      $('test-cancel').hidden = true;
      const n = Object.values(counts).reduce((a, b) => a + b, 0);
      $('test-progress').textContent = (canceled ? `Canceled after ${n} levels` : `Done`) +
        ` (${((performance.now() - t0) / 1000).toFixed(1)} seconds).`;
      // Any level of the test can be played again (not only the ones listed)
      if (n > 0) {
        last_test = { code, verdicts, levels: verdicts.length - 1 };
        const number = $('test-level-number');
        number.max = String(last_test.levels);
        if (!(Number(number.value) >= 1 && Number(number.value) <= last_test.levels)) number.value = '1';
        $('test-level').hidden = false;
      }
      // The result is kept with this version of the programs (see the Versions tab)
      if (!canceled && n > 0) {
        const s = app.record_test(tested, game, n, counts);
        if (s) $('test-summary').append(' ', test_kept_note(s));
      }
    }
  }

  function test_result_item(r, code) {
    const li = document.createElement('li');
    const text = document.createElement('span');
    text.textContent = `Level ${r.seed}: ${r.message}` + (r.steps ? ` (after ${r.steps} steps)` : '');
    li.append(text);
    if (r.verdict !== 'no level') {
      const load = document.createElement('button');
      load.className = 'control-button';
      load.textContent = 'Load this level';
      load.addEventListener('click', () => app.load_level(r.seed));
      const link = document.createElement('button');
      link.className = 'control-button';
      link.textContent = 'Copy link';
      link.addEventListener('click', () => copy_text(app.link_to(code, r.seed), $('test-progress')));
      li.append(' ', load, ' ', link);
    }
    return li;
  }

  // The level of the last test whose number is filled in (or null, with the reason shown).
  function chosen_test_level() {
    const status = $('test-level-status');
    status.textContent = '';
    if (!last_test) return null;
    const seed = Number($('test-level-number').value);
    if (!Number.isInteger(seed) || seed < 1 || seed > last_test.levels) {
      status.textContent = `The test played levels 1 to ${last_test.levels}.`;
      return null;
    }
    if (last_test.verdicts[seed] === 'no level') {
      status.textContent = `No level was generated for level ${seed}.`;
      return null;
    }
    return seed;
  }

  function load_chosen() {
    const seed = chosen_test_level();
    if (seed != null) app.load_level(seed);
  }

  function copy_chosen_link() {
    const seed = chosen_test_level();
    if (seed != null) copy_text(app.link_to(last_test.code, seed), $('test-level-status'));
  }

  function cancel() {
    if (!state.is('testing')) return;
    state.go('canceling');
    solver.abort();
  }

  return { run, cancel, load_chosen, copy_chosen_link };
}
