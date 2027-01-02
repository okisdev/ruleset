import assert from 'node:assert/strict';
import test from 'node:test';
import { coveredBy, FOLDS, type Foot, mostOf } from '../src/page/foot.ts';

const room = (innerWidth: number, innerHeight: number) => ({ innerWidth, innerHeight });
const desk = room(1440, 900);
const phone = room(390, 844);
const open: Foot = { folded: false, held: false };

test('the card takes its share of the window and grows with it', () => {
  assert.equal(mostOf({}, desk), 316);
  assert.ok(mostOf({}, room(1200, 1393)) > mostOf({}, desk));
  assert.ok(mostOf({}, phone) > mostOf({}, room(1440, 844)));
  assert.equal(mostOf({}, room(1440, 600)), 280);
});

test('a height that the reader chose holds as far as the window allows', () => {
  assert.equal(mostOf({ most: 500 }, desk), 500);
  assert.equal(mostOf({ most: 5000 }, desk), 742);
  assert.equal(mostOf({ most: -40 }, desk), FOLDS);
  assert.equal(mostOf({ most: 500 }, room(1440, 300)), 142);
});

test('the map keeps clear of what the panel covers', () => {
  const covered = (foot: Partial<Foot>) => coveredBy({ ...open, ...foot }, desk);
  assert.equal(covered({}) - covered({ folded: true }), mostOf({}, desk) - 58);
  assert.equal(covered({ most: 500 }) - covered({}), 500 - mostOf({}, desk));
  assert.equal(covered({ folded: true, most: 500 }), covered({ folded: true }));
});
