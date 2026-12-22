// The options. They are set in Settings (the gear at the top; kept in this
// browser), or in the URL, e.g.
// ?side_by_side=true&mark_changes=true&solutions=true&editor=true&internals=true&timeout=30
// (then only for this visit). Every checkbox option can be set in the URL.
// What they do is in main.js (apply_options).

const OPTIONS_KEY = 'logic-game:options';

export const DEFAULT_OPTIONS = {
  side_by_side: true, only_changes: false, mark_changes: false, solutions: false, editor: false, internals: false,
  grader: false, full_view: false,
};

function stored_options(storage) {
  try {
    return JSON.parse(storage.getItem(OPTIONS_KEY)) || {};
  } catch {
    return {};
  }
}

// Keep an option in this browser (only this one: what the URL sets is not kept).
export function store_option(storage, key, value) {
  try {
    storage.setItem(OPTIONS_KEY, JSON.stringify({ ...stored_options(storage), [key]: value }));
  } catch {
    // (only for this visit)
  }
}

// The options for this visit: the defaults, what is kept in this browser, and what
// the URL sets. `timeout` (in seconds) is the default time limit for clingo.
export function load_options({ storage, params, timeout }) {
  const options = { ...DEFAULT_OPTIONS, timeout, ...stored_options(storage) };
  for (const key of Object.keys(DEFAULT_OPTIONS)) {
    if (params.has(key)) options[key] = ['true', '1', 'yes', ''].includes(params.get(key));
  }
  if (Number(params.get('timeout')) > 0) options.timeout = Number(params.get('timeout'));
  return options;
}

// Connect the options to their inputs on the page (data-option; mark_changes also
// has a checkbox under the board). on_change is called after an option was changed.
export function connect_options({ options, storage, on_change }) {
  const inputs = document.querySelectorAll('[data-option]');
  const mark_changes = document.getElementById('mark-changes');

  function show() {
    mark_changes.checked = options.mark_changes;
    for (const input of inputs) {
      if (input.type === 'checkbox') input.checked = Boolean(options[input.dataset.option]);
      else if (document.activeElement !== input) input.value = String(options[input.dataset.option]);
    }
  }

  function set(key, value) {
    options[key] = value;
    store_option(storage, key, value);
    show();
    on_change();
  }

  for (const input of inputs) {
    input.addEventListener('change', () => {
      const key = input.dataset.option;
      if (input.type === 'checkbox') set(key, input.checked);
      else if (Number(input.value) > 0) set(key, Number(input.value));
    });
  }
  mark_changes.addEventListener('change', () => set('mark_changes', mark_changes.checked));
  show();
}
