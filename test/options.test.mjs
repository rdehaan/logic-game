// Tests of reading and keeping the options (js/options.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_OPTIONS, load_options, store_option } from '../js/options.js';

function make_storage() {
  const items = new Map();
  return { getItem: (k) => items.get(k) ?? null, setItem: (k, v) => items.set(k, String(v)) };
}

const load = (storage, query = '') => load_options({ storage, params: new URLSearchParams(query), timeout: 10 });

test('options: the defaults, then what is kept, then the URL', () => {
  const storage = make_storage();
  assert.deepEqual(load(storage), { ...DEFAULT_OPTIONS, timeout: 10 });
  store_option(storage, 'editor', true);
  store_option(storage, 'timeout', 25);
  assert.deepEqual(load(storage), { ...DEFAULT_OPTIONS, editor: true, timeout: 25 });
  assert.deepEqual(load(storage, 'editor=false&grader&internals=1&timeout=5'),
    { ...DEFAULT_OPTIONS, editor: false, grader: true, internals: true, timeout: 5 });
  // (what the URL says is only for that visit, also when another option is changed)
  store_option(storage, 'solutions', true);
  assert.deepEqual(load(storage), { ...DEFAULT_OPTIONS, editor: true, solutions: true, timeout: 25 });
});

test('options: a time limit that is not a positive number is ignored', () => {
  for (const timeout of ['0', '-3', 'x', '']) assert.equal(load(make_storage(), `timeout=${timeout}`).timeout, 10);
});

test('options: without a storage, or with something else in it, the defaults are used', () => {
  assert.deepEqual(load(null), { ...DEFAULT_OPTIONS, timeout: 10 });
  store_option(null, 'editor', true);      // (does not fail)
  const broken = { getItem: () => '{not json', setItem: () => { throw new Error('full'); } };
  assert.deepEqual(load(broken), { ...DEFAULT_OPTIONS, timeout: 10 });
  store_option(broken, 'editor', true);
});
