// The Debug tab: the reports of the steps of the last game. It shows one step at a
// time (the step of the board that is shown): the facts that went into and came
// out of each program, in a locked editor each, and the messages about the game.
//
// The page (main.js) passes in what this tab needs from it (`app`):
//   timeline()            -> { snapshots, shown, verdict }: the boards of the game, the
//                            index of the one that is shown, and how the game ended (or null)
//   show_snapshot(index)  -> shows another one
//   only_changes()        -> whether to show only what changed since the step before
import { make_output_editor } from './editors.js';
import { facts_to_answer_set, answer_set_to_fact_lines } from './asp.js';
import { cell_of_atom, board_size, highlight_cells, on_cell_hover } from './grid-visual.js';

const $ = (id) => document.getElementById(id);

// The parts of the report of a step: [{ label, facts }] for the facts that
// went into or came out of a program ('- Player input:' and the facts on the
// next line), and [{ text }] for the other lines (problems, times).
function report_parts(report) {
  const parts = [];
  let current = null;
  for (const line of report.replace(/^## STEP \d+ ##\n/, '').split('\n')) {
    const label = /^- ([^:]+):$/.exec(line);
    if (label) {
      current = { label: label[1], facts: '' };
      parts.push(current);
    } else if (line.startsWith('- ')) {
      current = { text: line.slice(2) };
      parts.push(current);
    } else if (current && current.text != null && line.trim()) {
      current.text += '\n' + line;
    } else if (current && current.facts != null && line.trim()) {
      current.facts += line + ' ';
    }
  }
  return parts;
}

// Keep the height of `elem` while its contents are made again, until the new
// editors in it have been drawn (they get their height when they are drawn, in
// a next frame): else the page is shorter for a moment, and the browser scrolls
// up (e.g. at every step). Returns the function to call with those editors.
function keep_height(elem) {
  elem.style.minHeight = elem.offsetHeight + 'px';
  const n = (elem.keep_height_count = (elem.keep_height_count || 0) + 1);
  const release = () => {
    if (elem.keep_height_count === n) elem.style.minHeight = '';
  };
  return (editors) => {
    let waiting = editors.length;
    setTimeout(release, 2000);      // (in case one is never drawn)
    if (!waiting) requestAnimationFrame(release);
    for (const editor of editors) {
      const drawn = () => {
        editor.renderer.off('afterRender', drawn);
        if (--waiting === 0) requestAnimationFrame(release);
      };
      editor.renderer.on('afterRender', drawn);
    }
  };
}

export function create_debug_tab(app) {
  let step_reports = new Map();     // step -> report
  let output_messages = [];         // the other messages (verdicts, problems), newest first

  function clear() {
    step_reports = new Map();
    output_messages = [];
    update();
  }

  function add(text, step = null) {
    if (step == null) output_messages.unshift(text);
    else step_reports.set(step, text);
    update();
  }

  // The whole game output as text, newest first (for the tests, and the console).
  function text() {
    const steps = [...step_reports.entries()].sort((a, b) => b[0] - a[0]).map(([, text]) => text + '\n');
    return [...output_messages.map((m) => m + '\n'), ...steps].join('');
  }

  const AceRange = ace.require('ace/range').Range;
  let debug_editors = [];      // the editors that the Debug tab shows now
  let debug_shown = null;      // the report (or text) that the Debug tab shows

  // The editors for the facts are made once, and used again for every step (with
  // other text): making an editor takes much longer (it measures itself, which
  // makes the browser lay out the page).
  const debug_editor_pool = [];

  function debug_editor(k) {
    if (!debug_editor_pool[k]) {
      const editor = make_output_editor(document.createElement('div'), '');
      editor.fact_atoms = [];
      editor.linked_markers = [];
      editor.step_markers = [];
      editor.step_gutter_rows = [];
      link_facts_to_board(editor);
      debug_editor_pool[k] = editor;
    }
    return debug_editor_pool[k];
  }

  // Put facts into an editor of the pool; `is_new(atom)` says which ones to mark as new.
  function show_facts(editor, atoms, is_new) {
    const session = editor.session;
    for (const id of [...editor.step_markers, ...editor.linked_markers]) session.removeMarker(id);
    for (const row of editor.step_gutter_rows) session.removeGutterDecoration(row, 'fact-new-gutter');
    editor.step_markers = [];
    editor.step_gutter_rows = [];
    editor.linked_markers = [];
    editor.fact_atoms = atoms;
    session.setValue(answer_set_to_fact_lines(atoms));      // (also forgets the undo history)
    if (!is_new) return;
    atoms.forEach((atom, row) => {
      if (!is_new(atom)) return;
      editor.step_markers.push(session.addMarker(new AceRange(row, 0, row, 1), 'fact-new', 'fullLine'));
      session.addGutterDecoration(row, 'fact-new-gutter');
      editor.step_gutter_rows.push(row);
    });
  }

  // Facts and the board: hovering over a fact in the Debug tab highlights its
  // cell on the board, and hovering over a cell highlights the facts about it
  // (only while the Debug tab is open: elsewhere the highlights would only confuse).
  function link_facts_to_board(editor) {
    const cell_at = (row) => {
      const size = board_size();
      const atom = editor.fact_atoms[row];
      return size && atom ? cell_of_atom(atom, size.width, size.height) : null;
    };
    editor.container.addEventListener('mousemove', (e) => {
      const { row } = editor.renderer.screenToTextCoordinates(e.clientX, e.clientY);
      link_cell(cell_at(row));
    });
    editor.container.addEventListener('mouseleave', () => link_cell(null));
  }

  // Highlight a cell (an index, or null for none) and the facts about it.
  let linked_cell = null;
  function link_cell(cell) {
    if (cell === linked_cell) {
      highlight_cells(cell == null ? [] : [cell]);      // (the board may have been drawn again)
      return;
    }
    linked_cell = cell;
    const size = board_size();
    for (const editor of debug_editors) {
      for (const id of editor.linked_markers) editor.session.removeMarker(id);
      editor.linked_markers = [];
      if (cell == null || !size) continue;
      editor.fact_atoms.forEach((atom, row) => {
        if (cell_of_atom(atom, size.width, size.height) === cell) {
          editor.linked_markers.push(editor.session.addMarker(new AceRange(row, 0, row, 1), 'fact-linked', 'fullLine'));
        }
      });
    }
    highlight_cells(cell == null ? [] : [cell]);
  }

  // The board was drawn again: mark the cell again.
  function highlight() {
    if (linked_cell != null) highlight_cells([linked_cell]);
  }

  // (the editors do not notice by themselves that they changed width)
  function resize() {
    for (const editor of debug_editors) editor.resize();
  }

  on_cell_hover((cell) => link_cell($('tab5').checked ? cell : null));

  // Show a report in the Debug tab: a locked editor for each program's facts
  // (one fact per line), and the other lines as text. With the report of the
  // step before (`previous`), the facts that are new are marked, and the ones
  // that are gone are listed under the editor.
  function show_debug_step(report, text = '', previous = null) {
    const only = Boolean(previous && app.only_changes());
    const key = report != null ? (only ? '\u0001' : '') + report : '\0' + text;
    if (key === debug_shown) return;
    debug_shown = key;
    debug_editors = [];
    linked_cell = null;
    const elem = $('debug-step');
    const drawn = keep_height(elem);
    elem.replaceChildren();
    if (report == null) {
      const p = document.createElement('p');
      p.className = 'debug-text';
      p.textContent = text;
      elem.append(p);
      drawn([]);
      return;
    }
    const before = new Map();
    if (previous) {
      for (const part of report_parts(previous)) if (part.facts != null) before.set(part.label, facts_to_answer_set(part.facts));
      const legend = document.createElement('p');
      legend.className = 'debug-legend';
      legend.innerHTML = only
        ? 'Only what changed since the step before: <span class="fact-new-sample">new facts</span>, and facts that are gone (listed under each part).'
        : 'Compared with the step before: <span class="fact-new-sample">new facts</span> are marked, and facts that are gone are listed under each part.';
      elem.append(legend);
    }
    for (const part of report_parts(report)) {
      if (part.text != null) {
        const p = document.createElement('p');
        p.className = 'debug-text';
        p.textContent = part.text;
        elem.append(p);
        continue;
      }
      const h = document.createElement('h3');
      h.className = 'debug-program';
      h.textContent = part.label;
      elem.append(h);
      const all = facts_to_answer_set(part.facts);
      const old = before.get(part.label);
      // (only what changed: the new facts, and how many did not change)
      const was_all = new Set(old || []);
      const atoms = only ? all.filter((atom) => !was_all.has(atom)) : all;
      const unchanged = all.length - atoms.length;
      if (!atoms.length) {
        const p = document.createElement('p');
        p.className = 'debug-empty';
        p.textContent = !all.length ? '(nothing)' : `(no changes: ${unchanged} fact${unchanged > 1 ? 's' : ''} as in the step before)`;
        elem.append(p);
      } else {
        const editor = debug_editor(debug_editors.length);
        debug_editors.push(editor);
        show_facts(editor, atoms, old ? (atom) => !was_all.has(atom) : null);
        elem.append(editor.container);
        if (only && unchanged) {
          const p = document.createElement('p');
          p.className = 'debug-unchanged';
          p.textContent = `\u22EF ${unchanged} unchanged fact${unchanged > 1 ? 's' : ''} not shown`;
          elem.append(p);
        }
      }
      if (old) {
        const now = new Set(all);
        const gone = old.filter((atom) => !now.has(atom));
        if (gone.length) {
          const p = document.createElement('p');
          p.className = 'debug-gone';
          p.append('Gone since the step before: ');
          gone.forEach((atom, i) => {
            if (i) p.append(' ');
            const del = document.createElement('del');
            del.textContent = atom + '.';
            p.append(del);
          });
          elem.append(p);
        }
      }
    }
    // (a new editor does not know its size yet; the others are as wide as before)
    for (const editor of debug_editors) {
      if (!editor.sized) editor.resize();
      editor.sized = true;
    }
    drawn(debug_editors);
  }

  // The Debug tab: the messages, and the report of the step of the board that is shown.
  function update() {
    // (only while the Debug tab is open: it is brought up to date when it is opened)
    if (!$('tab5').checked) return;
    const { snapshots, shown, verdict } = app.timeline();
    $('debug-messages').textContent = output_messages.join('\n').trim();
    $('debug-messages').hidden = output_messages.length === 0;
    const snap = snapshots[shown];
    const report = snap ? step_reports.get(snap.time + 1) : null;
    if (!snapshots.length) {
      $('debug-step-label').textContent = '';
      show_debug_step(null, output_messages.length ? '' : 'Play a game (or use Step) to see here what happens in each step.');
    } else if (!snap) {
      $('debug-step-label').textContent = '';
      show_debug_step(null, 'The game is being played…');
    } else if (report) {
      // (the times are those of the board: the step at time t starts from the board of time t)
      const end = shown === snapshots.length - 1 && verdict;
      $('debug-step-label').textContent = end
        ? `Time ${snap.time} (as on the board): what the player saw, and the end of the game (${verdict.toUpperCase()}).`
        : `Time ${snap.time} (as on the board): what the player saw, and the move it decided on (which leads to time ${snap.time + 1}).`;
      show_debug_step(report, '', step_reports.get(snap.time) || null);
    } else {
      $('debug-step-label').textContent = `Time ${snap.time}: the end of the game.`;
      show_debug_step(null, shown === snapshots.length - 1 && verdict ? (output_messages[0] || '') : 'This step has not been played yet.');
    }
    // The slider of the Debug tab follows the one under the board
    const slider = $('debug-timeline');
    slider.max = $('timeline').max;
    slider.value = $('timeline').value;
    slider.disabled = $('timeline').disabled;
    $('debug-prev').disabled = $('timeline-prev').disabled;
    $('debug-next').disabled = $('timeline-next').disabled;
    $('debug-steps').classList.toggle('empty', snapshots.length === 0);
  }

  $('debug-timeline').addEventListener('input', () => app.show_snapshot(Number($('debug-timeline').value) - 1));
  $('debug-prev').addEventListener('click', () => app.show_snapshot(app.timeline().shown - 1));
  $('debug-next').addEventListener('click', () => app.show_snapshot(app.timeline().shown + 1));

  return { clear, add, text, update, link_cell, highlight, resize };
}
