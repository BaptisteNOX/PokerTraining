import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, categoryOf, describeHand, CATEGORIES } from '../shared/evaluator.js';

// "As Kh" -> carte ; couleurs : s=0 h=1 d=2 c=3
const R = { 2: 0, 3: 1, 4: 2, 5: 3, 6: 4, 7: 5, 8: 6, 9: 7, T: 8, J: 9, Q: 10, K: 11, A: 12 };
const S = { s: 0, h: 1, d: 2, c: 3 };
const hand = (str) => str.split(' ').map((t) => R[t[0]] + 13 * S[t[1]]);
const ev = (str) => evaluate(hand(str));

test('les 9 catégories sont reconnues', () => {
  assert.equal(categoryOf(ev('As Kd 9c 7h 4s 3d 2c')), 0);
  assert.equal(categoryOf(ev('As Ad 9c 7h 4s 3d 2c')), 1);
  assert.equal(categoryOf(ev('As Ad 9c 9h 4s 3d 2c')), 2);
  assert.equal(categoryOf(ev('As Ad Ac 9h 4s 3d 2c')), 3);
  assert.equal(categoryOf(ev('5s 6d 7c 8h 9s 3d 2c')), 4);
  assert.equal(categoryOf(ev('As 9s 7s 4s 2s Kd Qc')), 5);
  assert.equal(categoryOf(ev('As Ad Ac 9h 9s 3d 2c')), 6);
  assert.equal(categoryOf(ev('As Ad Ac Ah 9s 3d 2c')), 7);
  assert.equal(categoryOf(ev('5s 6s 7s 8s 9s 3d 2c')), 8);
  assert.equal(CATEGORIES.length, 9);
});

test("la quinte A-2-3-4-5 (roue) est la plus petite quinte", () => {
  const wheel = ev('As 2d 3c 4h 5s Kd Qc');
  const six = ev('2d 3c 4h 5s 6s Kd Qc');
  assert.equal(categoryOf(wheel), 4);
  assert.ok(six > wheel);
  assert.equal(describeHand(wheel), 'Quinte hauteur 5');
});

test('quinte flush royale et quinte flush à la roue', () => {
  assert.equal(describeHand(ev('As Ks Qs Js Ts 2d 3c')), 'Quinte flush royale');
  assert.equal(categoryOf(ev('As 2s 3s 4s 5s Kd Qc')), 8);
  assert.ok(ev('As Ks Qs Js Ts 2d 3c') > ev('9s Ks Qs Js Ts 2d 3c'));
});

test('hiérarchie entre catégories', () => {
  const order = [
    'As Kd 9c 7h 4s 3d 2c', 'As Ad 9c 7h 4s 3d 2c', 'As Ad 9c 9h 4s 3d 2c', 'As Ad Ac 9h 4s 3d 2c',
    '5s 6d 7c 8h 9s 3d 2c', 'As 9s 7s 4s 2s Kd Qc', 'As Ad Ac 9h 9s 3d 2c', 'As Ad Ac Ah 9s 3d 2c',
    '5s 6s 7s 8s 9s 3d 2c',
  ].map(ev);
  for (let i = 1; i < order.length; i++) assert.ok(order[i] > order[i - 1], `catégorie ${i}`);
});

test('les kickers départagent', () => {
  assert.ok(ev('As Ad Kc 7h 4s 3d 2c') > ev('As Ad Qc 7h 4s 3d 2c'));
  assert.ok(ev('Ks Kd Ac 7h 4s 3d 2c') > ev('Ks Kd Qc Jh 4s 3d 2c'));
  assert.equal(ev('As Ad Kc 7h 4s 3d 2c'), ev('Ac Ah Kd 7s 4d 3c 2h'));
  // le 7e carte ne compte pas : même main de 5 cartes
  assert.equal(ev('As Ad Kc Qh Js 3d 2c'), ev('As Ad Kc Qh Js 4d 2c'));
});

test('full : le meilleur brelan et la meilleure paire sont choisis (deux brelans)', () => {
  const s = ev('Ks Kd Kc 9h 9s 9d 2c');
  assert.equal(describeHand(s), 'Full aux Rois par les 9');
});

test('double paire parmi 3 paires : garde les deux plus fortes + meilleur kicker', () => {
  const a = ev('As Ad Kc Kh 9s 9d 2c');
  const b = ev('As Ad Kc Kh 8s 4d 2c');
  assert.equal(categoryOf(a), 2);
  assert.ok(a > b);
});

test('couleur : on prend les 5 plus hautes', () => {
  const a = ev('As Ks 9s 7s 4s 2s Qc');
  const b = ev('As Ks 9s 7s 4s 3d Qc');
  assert.ok(a === b);
  assert.equal(describeHand(a), 'Couleur hauteur As');
});

test('évalue aussi 5 et 6 cartes', () => {
  assert.equal(categoryOf(evaluate(hand('As Ad Ac Kh Ks'))), 6);
  assert.equal(categoryOf(evaluate(hand('As Ad Ac Kh Ks 2d'))), 6);
});
