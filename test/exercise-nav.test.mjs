import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { exerciseInView, neighbour, startingPoint } from '../public/exercise-nav.mjs';

const HEIGHT = 1000;
const page = scrolled => [['a', 500, 900], ['b', 2000, 2300], ['c', 2400, 2900]]
  .map(([name, top, bottom]) => ({ name, top: top - scrolled, bottom: bottom - scrolled }));

describe('exerciseInView', () => {
  it('prefers the one last used while it is in view', () => {
    assert.equal(exerciseInView(page(1700), 'c', HEIGHT), 'c');
    assert.equal(exerciseInView(page(1700), 'a', HEIGHT), 'b');
    assert.equal(exerciseInView([], 'a', HEIGHT), undefined);
  });
});

describe('neighbour', () => {
  it('goes through the exercises in order', () => {
    assert.equal(neighbour(page(2000), 'b', 1, HEIGHT), 'c');
    assert.equal(neighbour(page(2000), 'b', -1, HEIGHT), 'a');
    assert.equal(neighbour(page(2000), 'c', 1, HEIGHT), undefined);
  });

  it('goes on from the scroll position after scrolling away', () => {
    assert.equal(neighbour(page(0), null, 1, HEIGHT), 'a');
    assert.equal(neighbour(page(1000), 'a', 1, HEIGHT), 'b');
    assert.equal(neighbour(page(1200), 'c', -1, HEIGHT), 'a');
    assert.equal(neighbour(page(0), null, -1, HEIGHT), undefined);
  });
});

describe('startingPoint', () => {
  it('is the first unfinished part, or the start', () => {
    assert.deepEqual(startingPoint(['Done.', 'Lemma x.\n(* FILL IN HERE *) Admitted.']), { part: 1, offset: 9 });
    assert.deepEqual(startingPoint(['Definition f\n  (* REPLACE THIS LINE WITH ... *). Admitted.']), { part: 0, offset: 15 });
    assert.deepEqual(startingPoint(['Done.', 'Done.']), { part: 0, offset: 0 });
  });
});
