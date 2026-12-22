// The game that is being edited: where it came from, saving the changes in the
// browser (and saying so above the board), and opening another game: an example, a
// file, a share link, saved work, or a project. Also going back to the original,
// and forgetting saved work.
//
// The page (main.js) passes in the editors, where work is saved (`storage`, and
// `work` and `versions` in it), and what this part needs from the page (`app`):
//   set_game(game)           -> puts a game into the editors, and shows its level
//   set_fields(game, fields) -> puts only some programs of a game into the editors
//   stop_game(), lock_rules()
//   load_level(seed), level_seed()  -> a level of a test (see strategy-test.js)
//   folders(), versions_tab()       -> game-folders.js and versions-tab.js
//   forget_grading()         -> forgets everything of the Grading tab
import { GAME_FIELDS, normalize_game } from './engine.js';
import { encode_game, decode_game, game_id, same_game } from './storage.js';
import { read_file, file_stem } from './versions.js';
import { read_zip, strip_common_dir } from './folder.js';
import { forget_folder } from './folder-link.js';

const SAVE_DELAY_MS = 500;

const $ = (id) => document.getElementById(id);

// When work was saved, shortly: 'at 19:48' today, otherwise 'on 24 Nov, 19:48'.
function short_when(iso) {
  const d = new Date(iso);
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === new Date().toDateString()) return 'at ' + time;
  return 'on ' + d.toLocaleDateString([], { day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' }) + ', ' + time;
}

// A link to a game (encoded), and to a level of the test of it.
export function link_to(code, seed = null) {
  const query = new URLSearchParams(window.location.search);
  query.delete('file');
  return window.location.origin + window.location.pathname + (query.size ? '?' + query : '') +
    '#game=' + code + (seed != null ? '&seed=' + seed : '');
}

// Let the browser download a file.
export function download_file(filename, data, type = 'application/json') {
  const blob = new Blob([data], { type });
  const elem = document.createElement('a');
  elem.href = URL.createObjectURL(blob);
  elem.download = filename;
  document.body.appendChild(elem);
  elem.click();
  document.body.removeChild(elem);
}

export function create_games({ editors, storage, work, versions, app }) {
  // Where the game being edited was loaded from: { origin, title, original }.
  // Changes are saved under `origin`.
  let current = null;
  let save_timer = null;

  // Changes are saved a moment after the last one. Before another game is opened:
  // save them now, or drop them (when the saved work is thrown away).
  function save_pending() {
    if (save_timer) save_now();
  }

  function drop_pending() {
    clearTimeout(save_timer);
    save_timer = null;
  }

  function save_now() {
    drop_pending();
    saved_since = true;
    if (current) {
      const game = editors.game();
      const kept = work.save(current.origin, game, current.original, current.title) || same_game(game, current.original);
      if (app.folders().linked()) {
        app.folders().save(game, current.title);
        show_work_notice(null);
      } else if (!kept) {
        show_work_notice('Your changes are not saved: the storage of this browser is full, or blocked. ' +
          'Download the project file (in the Versions tab) to keep them.', true);
      } else {
        const saved = work.load(current.origin);
        show_work_notice(saved ? `Your own version, saved in this browser ${short_when(saved.saved_at)}.` : null);
      }
      app.versions_tab().after_save();
    }
  }

  // The game in the editors changed.
  function changed() {
    if (!current || loading_game) return;
    clearTimeout(save_timer);
    save_timer = setTimeout(save_now, SAVE_DELAY_MS);
  }

  window.addEventListener('pagehide', save_pending);

  let loading_game = false;
  let saved_since = false;      // (whether a change was saved since the game was opened)

  // Load a game; if there is saved work for it, load that instead.
  async function open(game, origin, title) {
    save_pending();
    app.folders().opening(origin);
    game = normalize_game(game);
    current = { origin, title, original: game };
    const saved = work.load(origin);
    let shown;
    saved_since = false;
    loading_game = true;      // (only while the editors are filled: what is typed after that is saved)
    try {
      shown = app.set_game(saved ? saved.game : game);
    } finally {
      loading_game = false;
    }
    await shown;
    if (!saved_since) show_work_notice(saved ? `Your own version, saved in this browser${saved.saved_at ? ' ' + short_when(saved.saved_at) : ''}.` : null);
    app.versions_tab().opened();
  }

  function show_game_title() {
    $('game-title').textContent = current ? current.title.replace(/^the /, (m) => m[0].toUpperCase() + m.slice(1)) : '';
  }

  function show_work_notice(text, is_error = false) {
    show_game_title();
    $('work-notice').classList.toggle('error', is_error);
    if (app.folders().linked()) {
      $('work-notice-text').textContent = `Linked to the folder ${app.folders().name()}: changes are saved into its files, and changes to its files are loaded here.`;
      $('work-notice').hidden = false;
      $('work-notice').querySelector('button').hidden = true;
      return;
    }
    $('work-notice').querySelector('button').hidden = false;
    $('work-notice-text').textContent = text || '';
    $('work-notice').hidden = !text;
  }

  // Go back to the original of the game (the changes are kept as a snapshot).
  async function back_to_original() {
    await app.stop_game();
    drop_pending();
    app.versions_tab().auto_snapshot('revert');
    work.forget(current.origin);
    await open(current.original, current.origin, current.title);
  }

  async function revert_to_original() {
    if (!current) return;
    if (!window.confirm(`Throw away your changes to ${current.title}, and go back to the original?`)) return;
    await back_to_original();
  }

  // The saved work of a game was forgotten (in the list of the Versions tab).
  function forgot(origin) {
    if (current && current.origin === origin) {
      drop_pending();
      show_work_notice(null);
    }
  }

  async function forget_all() {
    if (!window.confirm('Forget all your saved work in this browser, with all snapshots? (Download a backup first to keep it. The game stays as it is on the page until you load it again.)')) return;
    drop_pending();
    work.forget_all();
    versions.forget_all();
    show_work_notice(null);
    app.versions_tab().refresh();
  }

  // A fresh start: forget everything the page keeps in this browser (all work and
  // snapshots, the options, the tutorial, the linked folder, which sections are
  // open), and load the page again, as on a first visit.
  async function reset_everything() {
    if (!window.confirm('Reset everything, for a fresh start? This forgets all your work in this browser, with all snapshots, ' +
      'your options, the tutorial and the linked folder, and loads the page again as on a first visit. ' +
      '(Download a backup first to keep your work.)')) return;
    await app.stop_game();
    drop_pending();
    app.folders().unlink(false);
    try {
      const keys = [];
      for (let i = 0; i < storage.length; i++) if (storage.key(i).startsWith('logic-game:')) keys.push(storage.key(i));
      for (const key of keys) storage.removeItem(key);
    } catch {
      // (no storage: nothing was kept)
    }
    await forget_folder();
    await app.forget_grading();
    window.location.replace(window.location.pathname);
  }

  // Put (some fields of) a game into the editors, as if the player typed it, and save it.
  async function replace(game, fields = GAME_FIELDS) {
    await app.stop_game();
    if (fields.length === GAME_FIELDS.length) {
      await app.set_game(game);
      app.lock_rules();
    } else {
      await app.set_fields(game, fields);
    }
    save_now();
  }

  // A title for a game that was saved without one (by an older version of the page).
  function title_of(origin) {
    const m = /^example:(.*)$/.exec(origin);
    if (m) {
      const option = [...$('example-games').options].find((o) => o.value === `examples/${m[1]}.json`);
      return option ? option.textContent : m[1];
    }
    if (origin.startsWith('file:')) return origin.slice(5);
    if (origin.startsWith('shared:')) return 'a shared game';
    if (origin.startsWith('tutorial:')) return 'the tutorial game';
    if (origin.startsWith('folder:')) return origin.slice(7);
    return origin;
  }

  // Open a game from the list of saved work (p: what versions_tab knows about it).
  function can_open(origin, p) {
    return origin.startsWith('example:') || Boolean(p.original);
  }

  async function open_saved(origin, p) {
    await app.stop_game();
    forget_link();
    if (origin.startsWith('example:')) await load_path(`examples/${origin.slice(8)}.json`, p.title);
    else await open(p.original, origin, p.title);
    app.lock_rules();
  }

  // Put a project (from a file) into this browser: its snapshots are added, and its
  // current version becomes the saved work (the work that was there is kept as a snapshot).
  function import_project(p) {
    save_pending();
    const about = { title: p.title, original: p.original };
    const existing = work.load(p.origin);
    if (existing && !same_game(existing.game, p.game)) {
      versions.add(p.origin, existing.game, { auto: true, reason: 'load' }, about);
    }
    if (versions.merge(p.origin, p.snapshots, about) == null && p.snapshots.length) {
      throw new Error('the snapshots could not be saved in this browser (its storage is full, or blocked)');
    }
    if (p.original) work.save(p.origin, p.game, p.original, p.title);
    else work.save(p.origin, p.game, null, p.title);
  }

  async function load_path(path, title) {
    const response = await fetch(path);
    if (!response.ok) throw new Error(`could not load ${path} (${response.status})`);
    const name = path.replace(/^.*\//, '').replace(/\.json$/, '');
    await open(await response.json(), 'example:' + name, title || name);
  }

  // Load the game in the link (#game=...), if there is one. Returns whether there was one.
  async function load_link() {
    const m = /^#game=([A-Za-z0-9_-]+)(?:&seed=(\d+))?$/.exec(window.location.hash);
    if (!m) return false;
    const game = await decode_game(m[1]);
    await open(game, 'shared:' + await game_id(game), 'the shared game');
    if (m[2]) await app.load_level(Number(m[2]));
    return true;
  }

  // The link points to an example or a file from now on, not to a shared game.
  function forget_link() {
    if (window.location.hash) history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  async function share() {
    const code = await encode_game(editors.game());
    const link = link_to(code, app.level_seed());
    $('share-box').hidden = false;
    $('share-link').value = link;
    $('share-link').select();
    try {
      await navigator.clipboard.writeText(link);
      $('share-status').textContent = 'The link is copied to the clipboard.';
    } catch {
      $('share-status').textContent = 'Copy the link above.';
    }
  }

  async function load_chosen() {
    $('load-status').innerText = 'Loading\u2026';
    await app.stop_game();
    try {
      forget_link();
      const option = $('example-games').selectedOptions[0];
      await load_path($('example-games').value, option ? option.textContent : null);
      app.lock_rules();
      $('load-status').innerText = `Done loading: ${option ? option.textContent : 'the game'}.`;
    } catch (e) {
      $('load-status').innerText = 'Loading failed: ' + e.message;
    }
  }

  async function load_file(event) {
    const file = event.target.files.item(0);
    if (!file) return;
    await app.stop_game();
    try {
      if (/\.zip$/i.test(file.name)) {
        const all = await read_zip(new Uint8Array(await file.arrayBuffer()));
        const { dir, paths } = strip_common_dir(Object.keys(all));
        const contents = Object.fromEntries(Object.keys(all).map((k, i) => [paths[i], all[k]]));
        const title = await app.folders().open_contents(contents, dir || file.name.replace(/\.zip$/i, ''));
        $('upload-status').innerText = `Done loading: ${file.name} (${title}).`;
        event.target.value = '';
        return;
      }
      const content = read_file(await file.text(), file.name);
      if (content.kind === 'backup') {
        const n = content.projects.length;
        if (!window.confirm(`This backup holds ${n} game${n > 1 ? 's' : ''}. Load ${n > 1 ? 'them' : 'it'} into this browser? (Your work on these games in this browser is kept as snapshots.)`)) {
          $('upload-status').innerText = '';
          event.target.value = '';
          return;
        }
        for (const p of content.projects) import_project(p);
        if (current) await open(current.original, current.origin, current.title);
        $('upload-status').innerText = `Done loading: ${n} game${n > 1 ? 's' : ''}. Open them from the list "Everything in this browser" below.`;
      } else {
        forget_link();
        if (content.kind === 'project') {
          const p = content.project;
          import_project(p);
          await open(p.original || p.game, p.origin, p.title);
          $('upload-status').innerText = `Done loading the project ${p.title} (${p.snapshots.length} snapshot${p.snapshots.length === 1 ? '' : 's'}).`;
        } else {
          await open(content.game, 'file:' + file.name, file.name);
          $('upload-status').innerText = `Done loading: ${file.name}.`;
        }
        app.lock_rules();
      }
    } catch (e) {
      $('upload-status').innerText = 'Loading failed: ' + e.message;
    }
    event.target.value = '';
  }

  function download() {
    const game = editors.game();
    download_file(file_stem(current ? current.title : 'game') + '.json', JSON.stringify(game, null, 2));
    if (current) {
      versions.mark_game_downloaded(current.origin, game, { title: current.title, original: current.original });
      app.versions_tab().refresh();
    }
  }

  return {
    current: () => current,
    changed, save_pending, open, replace, show_work_notice, forgot,
    back_to_original, revert_to_original, forget_all, reset_everything,
    title_of, can_open, open_saved,
    load_path, load_link, load_chosen, load_file, forget_link, share, download,
  };
}
