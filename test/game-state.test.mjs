// Tests of the state of the page (js/game-state.js): what follows what.
import test from 'node:test';
import assert from 'node:assert/strict';
import { GameState } from '../js/game-state.js';

function after(...names) {
  const state = new GameState();
  for (const name of names) state.go(name);
  return state;
}

test('a game: playing, pausing, paused, playing, stopping', () => {
  const seen = [];
  const state = new GameState((name) => seen.push(name));
  assert.deepEqual([state.idle, state.in_game, state.running], [true, false, false]);
  for (const [name, running] of [['playing', true], ['pausing', true], ['paused', false], ['playing', true], ['stopping', true]]) {
    state.go(name);
    assert.deepEqual([state.idle, state.in_game, state.running], [false, true, running], name);
  }
  state.go('idle');
  assert.equal(state.idle, true);
  assert.deepEqual(seen, ['playing', 'pausing', 'paused', 'playing', 'stopping', 'idle']);
});

test('a game can end in every state', () => {
  for (const names of [['playing'], ['playing', 'pausing'], ['playing', 'pausing', 'paused'], ['playing', 'stopping']]) {
    const state = after(...names);
    state.go('idle');
    assert.equal(state.in_game, false);
  }
});

test('only one thing at a time: generating, testing or playing', () => {
  for (const busy of [['generating'], ['testing'], ['testing', 'canceling'], ['playing'], ['playing', 'pausing'], ['playing', 'stopping']]) {
    for (const name of ['generating', 'testing', 'playing']) {
      const state = after(...busy);
      assert.throws(() => state.go(name), /cannot go from/, `${busy.at(-1)} to ${name}`);
      assert.equal(state.name, busy.at(-1));      // (nothing changed)
    }
  }
  assert.throws(() => after('playing', 'pausing', 'paused').go('testing'), /cannot go from paused to testing/);
});

test('playing one step is forgotten when the game pauses', () => {
  const state = new GameState();
  state.go('playing', { one_step: true });
  assert.equal(state.one_step, true);
  state.go('pausing');
  assert.equal(state.one_step, false);
  state.go('paused');
  state.go('playing');
  assert.equal(state.one_step, false);
});
