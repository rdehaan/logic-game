// The board and the timeline under it: the board at every time of the last game (to
// look back), why the player made no move, and problems with the level. Drawing
// the board itself is in grid-visual.js.
//
// The page (main.js) passes in what this part needs from it (`app`):
//   running()           -> a game is going on, and not paused: then one cannot look back
//   show_all()          -> show everything, also what the player does not see (for the grader)
//   game()              -> the game (all programs) that was played last, or null
//   strategy_changed()  -> whether the strategy changed since then
//   go_to_line(line)    -> shows a line of the strategy
//   drawn(), updated()  -> called after the board was drawn, and after the timeline changed
import { show_grid, clear_grid, display_win, display_lose } from './grid-visual.js';
import { full_view } from './grading.js';
import { move_hint } from './hints.js';

const $ = (id) => document.getElementById(id);

// 'do(move(up)). do(move(left)).' in a sentence.
const moves_text = (moves) => `the player moved ${moves.replace(/\.$/, '').replace(/\. /g, ', ')}`;

export function create_board(app) {
  // The board at every time of the game: [{ time, view, full, moves }], where moves
  // are the moves the player made when it saw this board (in step time+1).
  let snapshots = [];
  let shown = -1;            // (the index of the one on the board, or -1)
  let verdict = null;        // how the game ended ('win', 'lose', ...), or null
  let start = null;          // the start of the level, when no game was played: { view, full }
  let drawn_facts = null;    // the facts of the board as it is drawn now

  // What the player sees, or everything (for the grader).
  const facts_of = (views) => (views ? (app.show_all() ? views.full : views.view) : null);
  const views_of = (session) => ({ view: session.view(), full: full_view(session.view(), session.game_state) });

  function draw(facts, previous = null) {
    drawn_facts = facts;
    show_grid(facts, previous);
  }

  // Draw the board again (after "Show everything on the board" was switched).
  function redraw() {
    if (snapshots[shown]) show(shown);
    else if (start && !snapshots.length) draw(facts_of(start));
  }

  // Show the start of a level (a session that has not played a step), or an empty
  // board (null).
  function show_start(session) {
    start = session ? views_of(session) : null;
    if (start) {
      draw(facts_of(start));
    } else {
      drawn_facts = null;
      clear_grid();
    }
  }

  // Problems with the level, shown under the board.
  function show_messages(messages) {
    const elem = $('board-message');
    elem.textContent = messages.join('\n');
    elem.hidden = messages.length === 0;
  }

  // ---- The game: its boards are added while it is played ----

  function clear() {
    snapshots = [];
    shown = -1;
    verdict = null;
    update();
  }

  function record(time, session) {
    snapshots.push({ time, ...views_of(session), moves: null });
  }

  // What the player did when it saw the last board (step: the result of GameSession.step).
  function record_step(step) {
    const snap = snapshots.at(-1);
    snap.moves = step.verdict ? null : (step.moves || '');
    snap.player_problem = (step.problems || []).find((p) => p && p.program === 'Player strategy') || null;
  }

  function record_verdict(value) {
    verdict = value;
  }

  // ---- Looking back ----

  // Show the board as it was at a step (an index into snapshots).
  function show(index) {
    if (index < 0 || index >= snapshots.length) return;
    shown = index;
    draw(facts_of(snapshots[index]), index > 0 ? facts_of(snapshots[index - 1]) : null);
    app.drawn();
    if (index === snapshots.length - 1 && verdict) {
      if (verdict === 'win') display_win(); else display_lose();
    }
    update();
  }

  const show_last = () => show(snapshots.length - 1);

  // Show the board of a time (or the last one, if the game did not get that far).
  function show_time(time) {
    const index = time == null ? -1 : snapshots.findIndex((x) => x.time === time);
    show(index >= 0 ? index : snapshots.length - 1);
  }

  // No step is shown (at the speed 'Instant', the board is only drawn at the end).
  function show_none() {
    shown = -1;
  }

  // The timeline under the board: usable while the game is paused, and after it ended.
  function update() {
    const box = $('timeline-box');
    box.hidden = snapshots.length === 0;
    const busy = app.running();
    const slider = $('timeline');
    slider.max = String(Math.max(1, snapshots.length));
    slider.value = String(shown + 1);
    slider.disabled = busy || snapshots.length < 2;
    $('timeline-prev').disabled = busy || shown <= 0;
    $('timeline-next').disabled = busy || shown >= snapshots.length - 1;
    const snap = snapshots[shown];
    if (snap) {
      const last = shown === snapshots.length - 1;
      let what = '';
      if (snap.moves != null) what = snap.moves ? moves_text(snap.moves) : 'the player made no move';
      else if (last && verdict) what = verdict.toUpperCase();
      $('timeline-label').textContent = `Time ${snap.time} of ${snapshots.at(-1).time}` + (what ? `: ${what}` : '');
    } else {
      $('timeline-label').textContent = '';
    }
    show_move_note(snap);
    app.updated();
  }

  // Under the timeline: why the player made no move (or several) at the time shown,
  // with links to the lines of the strategy to look at.
  function show_move_note(snap) {
    const game = app.game();
    const note = $('move-note');
    const hint = snap && snap.moves != null && game ? move_hint(game.player_move_program, snap.moves, snap.player_problem) : null;
    note.hidden = !hint;
    if (!hint) {
      note.replaceChildren();
      return;
    }
    const parts = [document.createTextNode(hint.text)];
    if (hint.lines.length) {
      parts.push(document.createTextNode(` See line${hint.lines.length > 1 ? 's' : ''} `));
      hint.lines.forEach((line, i) => {
        if (i) parts.push(document.createTextNode(i === hint.lines.length - 1 ? ' and ' : ', '));
        const link = document.createElement('button');
        link.className = 'link-button';
        link.textContent = String(line);
        link.title = 'Show this line of your strategy';
        link.addEventListener('click', () => app.go_to_line(line));
        parts.push(link);
      });
      parts.push(document.createTextNode(' of your strategy.'));
    }
    if (app.strategy_changed()) {
      parts.push(document.createTextNode(' (You changed your strategy since this game: play again to see what it does now.)'));
    }
    note.replaceChildren(...parts);
  }

  // What the board shows, for a picture of it (level: the number of the level in a test, or null).
  function caption(level) {
    const full = app.show_all() ? ' (everything shown, also what the player does not see)' : '';
    const snap = snapshots[shown];
    if (snap) {
      let what = '';
      if (snap.moves) what = `: ${moves_text(snap.moves)}`;
      else if (shown === snapshots.length - 1 && verdict) what = `: ${verdict.toUpperCase()}`;
      return `Time ${snap.time} of ${snapshots.at(-1).time}${what}` + (level != null ? `, level ${level} of the test` : '') + full;
    }
    return (level != null ? `Level ${level} of the test` : 'The start of the level') + full;
  }

  $('timeline').addEventListener('input', () => show(Number($('timeline').value) - 1));
  $('timeline-prev').addEventListener('click', () => show(shown - 1));
  $('timeline-next').addEventListener('click', () => show(shown + 1));

  return {
    redraw, show_start, show_messages,
    clear, record, record_step, record_verdict,
    show, show_last, show_time, show_none, update, caption,
    facts: () => drawn_facts,
    timeline: () => ({ snapshots, shown, verdict }),
    // The number of boards of the last game (0: no game was played)
    get length() { return snapshots.length; },
    get shown() { return shown; },
    // The time that is shown (or null), and the time of the last board
    get shown_time() { return snapshots[shown] ? snapshots[shown].time : null; },
    get last_time() { return snapshots.length ? snapshots.at(-1).time : 0; },
    get verdict() { return verdict; },
  };
}
