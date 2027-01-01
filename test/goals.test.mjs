import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { describeGoals, renderResult } from '../public/goals.mjs';

const goal = { hypotheses: [{ name: 'n', type: 'nat' }], conclusion: 'n < 1' };
const state = (focused, unfocused = 0, shelved = 0, admitted = 0) => ({ focused, unfocused, shelved, admitted });

describe('describeGoals', () => {
  it('says what is left', () => {
    assert.equal(describeGoals(state([goal])), '');
    assert.match(describeGoals(state([])), /All goals are proved/);
    assert.match(describeGoals(state([], 2)), /^This part is done. 2 goals left/);
    assert.match(describeGoals(state([goal], 1)), /^1 goal more/);
    assert.match(describeGoals(state([], 0, 1)), /^1 goal on the shelf: bring it back/);
    assert.match(describeGoals(state([], 0, 0, 1)), /end with Admitted/);
  });
});

describe('renderResult', () => {
  it('tells a finished proof from no proof', () => {
    assert.match(renderResult({ goals: null }), /No proof in progress/);
    assert.match(renderResult({ goals: state([]) }), /All goals are proved/);
  });

  it('escapes what Rocq prints', () => {
    const html = renderResult({ error: '<b>', messages: ['a < b'], goals: state([goal]) });
    assert.match(html, /&lt;b&gt;.*a &lt; b.*Goal 1 of 1/s);
  });
});
