// Game folders on the player's computer (on the Versions tab): a folder with one
// file per program (see folder.js), downloaded as a .zip, loaded (as a folder or a
// .zip), or linked (folder-link.js: Chrome and Edge). The game of a folder is
// saved in the browser under the origin 'folder:<name>'.
//
// The page (main.js) passes in where work is saved (`work`, `versions`), and what
// this part needs from the page (`app`):
//   current(), game()      -> the game being edited ({ origin, title, original }), and what is in the editors
//   open_game(game, origin, title), replace(game, fields), stop_game(), lock_rules()
//   save_changes()         -> saves changes that were not saved yet
//   auto_snapshot(reason), show_work_notice(text), forget_link(), download(filename, data, type)
import { SOURCE_NAMES } from './engine.js';
import { same_game } from './storage.js';
import { file_stem } from './versions.js';
import { files_to_game, file_names, game_to_files, make_zip, strip_common_dir, MANIFEST } from './folder.js';
import {
  FolderLink, folder_links_supported, folder_is_empty, remember_folder, remembered_folder, forget_folder, permission,
} from './folder-link.js';

const $ = (id) => document.getElementById(id);

export function create_game_folders({ work, versions, app }) {
  let folder_link = null;      // (a FolderLink)
  // Whether the game being edited is the one of the linked folder.
  const linked = () => Boolean(folder_link && app.current() && app.current().origin === folder_link.origin);
  const name = () => (folder_link ? folder_link.name : null);

  // Save the game into the files of the linked folder.
  function save(game, title) {
    folder_link.save(game, title);
  }

  // Another game is opened: the folder is unlinked, unless it is the game of the folder.
  function opening(origin) {
    if (folder_link && folder_link.origin !== origin) unlink(false);
  }

  function status(text, is_error = false) {
    $('folder-status').textContent = text;
    $('folder-status').classList.toggle('error', is_error);
  }

  function update_controls() {
    $('folder-supported').hidden = !folder_links_supported();
    $('folder-unsupported').hidden = folder_links_supported();
    $('unlink-folder-button').hidden = !folder_link;
    $('open-folder-button').textContent = folder_link ? 'Link another folder\u2026' : 'Link a folder\u2026';
    if (folder_link) status(`Linked to the folder ${folder_link.name}. Changes are saved into its files.`);
    $('folder-summary').textContent = folder_link ? `(linked to ${folder_link.name})` : '';
  }

  function download() {
    const title = app.current() ? app.current().title : 'game';
    const stem = file_stem(title);
    const files = game_to_files(app.game(), { title });
    const zip = make_zip(Object.fromEntries(Object.entries(files).map(([p, text]) => [stem + '/' + p, text])));
    app.download(stem + '.zip', zip, 'application/zip');
  }

  // Open the game of a folder ({ path: text }) that was loaded (not linked).
  async function open_contents(contents, name) {
    const { game, title } = files_to_game(contents);
    app.forget_link();
    const origin = 'folder:' + name;
    // (the folder is newer than the work on it in this browser: that is kept as a snapshot)
    const saved = work.load(origin);
    if (saved && !same_game(saved.game, game)) versions.add(origin, saved.game, { auto: true, reason: 'load' }, { title: saved.title, original: saved.original });
    work.forget(origin);
    await app.open_game(game, origin, title || name);
    app.lock_rules();
    return title || name;
  }

  async function load(event) {
    const list = [...event.target.files];
    event.target.value = '';
    if (!list.length) return;
    await app.stop_game();
    try {
      const { dir, paths } = strip_common_dir(list.map((f) => f.webkitRelativePath || f.name));
      const by_path = new Map(paths.map((p, i) => [p, list[i]]));
      // Only the files that game.json names (or the default names) are read
      const contents = {};
      if (by_path.has(MANIFEST)) contents[MANIFEST] = await by_path.get(MANIFEST).text();
      for (const p of new Set(Object.values(file_names(contents[MANIFEST])))) {
        const file = by_path.get(p);
        if (file && file.size <= 2e6) contents[p] = await file.text();
      }
      const title = await open_contents(contents, dir || 'folder');
      $('upload-status').innerText = `Done loading: the folder ${dir || ''} (${title}).`;
    } catch (e) {
      $('upload-status').innerText = 'Loading failed: ' + e.message;
    }
  }

  // Link a folder that the player picks.
  async function open() {
    let dir;
    try {
      dir = await window.showDirectoryPicker({ id: 'logic-game', mode: 'readwrite' });
    } catch (e) {
      if (e.name !== 'AbortError') status('The folder could not be opened: ' + e.message, true);
      return;
    }
    await link_dir(dir);
  }

  async function link_dir(dir) {
    await app.stop_game();
    try {
      if (!(await permission(dir))) {
        status(`No permission to use the folder ${dir.name}.`, true);
        return;
      }
      const link = new FolderLink(dir, {
        on_change: changed,
        on_error: (e) => status(`The folder ${dir.name}: ${e.message}`, true),
      });
      link.origin = 'folder:' + dir.name;
      if (await folder_is_empty(dir)) {
        const title = app.current() ? app.current().title : dir.name;
        if (!window.confirm(`The folder ${dir.name} is empty. Save the current game (${title}) into it, one file per program, and link it?`)) return;
        app.save_changes();
        const game = app.game();
        await link.save(game, dir.name);
        await link.load();
        if (folder_link) unlink(false);
        folder_link = link;
        work.forget(link.origin);
        await app.open_game(game, link.origin, dir.name);
      } else {
        const { game, title } = await link.load();
        if (folder_link) unlink(false);
        folder_link = link;
        const saved = work.load(link.origin);
        if (saved && !same_game(saved.game, game)) versions.add(link.origin, saved.game, { auto: true, reason: 'load' }, { title: saved.title, original: saved.original });
        work.forget(link.origin);
        app.forget_link();
        await app.open_game(game, link.origin, title);
      }
      app.lock_rules();
      link.watch();
      remember_folder(dir);
      $('folder-notice').hidden = true;
      update_controls();
      app.show_work_notice(null);
    } catch (e) {
      status(`The folder ${dir.name} could not be linked: ${e.message}`, true);
    }
  }

  // Files of the linked folder were changed outside the page.
  async function changed(game, fields) {
    if (!linked()) return;
    await app.stop_game();
    app.auto_snapshot('folder');
    await app.replace(game, fields);
    const names = fields.map((f) => SOURCE_NAMES[f]).join(', ');
    status(`Loaded the changes to ${names} from the folder ${folder_link.name} (${new Date().toLocaleTimeString()}).`);
  }

  function unlink(forget = true) {
    if (!folder_link) return;
    folder_link.unwatch();
    const name = folder_link.name;
    folder_link = null;
    if (forget) forget_folder();
    update_controls();
    status(`Unlinked the folder ${name}. The game is still saved in this browser.`);
    app.show_work_notice(null);
  }

  // After a reload: offer to link the folder of last time again (the browser asks for permission).
  let remembered = null;
  async function offer() {
    if (!folder_links_supported()) return;
    remembered = await remembered_folder();
    if (!remembered) return;
    $('relink-folder-button').hidden = false;
    $('relink-folder-button').textContent = `Link the folder ${remembered.name} again`;
    $('folder-notice-text').textContent = `Last time, the page was linked to your game folder ${remembered.name}.`;
    $('folder-notice').hidden = false;
  }

  async function relink() {
    if (!remembered) return;
    $('folder-notice').hidden = true;
    $('relink-folder-button').hidden = true;
    await link_dir(remembered);
  }

  return { linked, name, save, opening, update_controls, download, open_contents, load, open, unlink, offer, relink };
}
