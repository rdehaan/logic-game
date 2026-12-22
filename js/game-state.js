// What the page is doing: nothing, generating a level, testing the strategy, or
// playing a game. It is always in exactly one of these states, which decides what
// can be done (the buttons, the keyboard, which editors are locked).
//
//   idle        nothing is going on
//   generating  a level is being generated
//   testing     the strategy is being tested on many levels
//   canceling   the test was canceled, and ends after the level it is playing
//   playing     a game is being played: its steps follow each other
//   pausing     Pause was clicked: the game pauses after the step it is playing
//   paused      the game waits (for Play, Step or Stop)
//   stopping    Stop was clicked: the game ends as soon as clingo has stopped
//
// This module does not use the DOM, so the tests can run it in Node.

// The states that can follow each state. (A game can always end by itself,
// also while it is asked to pause.)
const NEXT = {
  idle: ['generating', 'testing', 'playing'],
  generating: ['idle'],
  testing: ['canceling', 'idle'],
  canceling: ['idle'],
  playing: ['pausing', 'stopping', 'idle'],
  pausing: ['paused', 'stopping', 'idle'],
  paused: ['playing', 'idle'],
  stopping: ['idle'],
};

export class GameState {
  // on_change is called after every change of the state
  constructor(on_change = () => {}) {
    this.name = 'idle';
    this.one_step = false;      // (while playing: pause after this step)
    this.on_change = on_change;
  }

  is(...names) {
    return names.includes(this.name);
  }

  get idle() {
    return this.is('idle');
  }

  // A game is going on (possibly paused)
  get in_game() {
    return this.is('playing', 'pausing', 'paused', 'stopping');
  }

  // A game is going on, and not paused: a step may be computed at this moment
  get running() {
    return this.in_game && !this.is('paused');
  }

  // Go to another state. A step that is not in NEXT is a mistake in the page.
  go(name, { one_step = false } = {}) {
    if (!NEXT[this.name].includes(name)) throw new Error(`the page cannot go from ${this.name} to ${name}`);
    this.name = name;
    this.one_step = name === 'playing' && one_step;
    this.on_change(name);
  }
}
