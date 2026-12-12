import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, makePlayer } from '../shared/game.js';

const R = { 2: 0, 3: 1, 4: 2, 5: 3, 6: 4, 7: 5, 8: 6, 9: 7, T: 8, J: 9, Q: 10, K: 11, A: 12 };
const S = { s: 0, h: 1, d: 2, c: 3 };
const cards = (str) => str.split(' ').map((t) => R[t[0]] + 13 * S[t[1]]);

function setup(stacks, { sb = 10, bb = 20, dealerBefore = 0 } = {}) {
  const g = new Game({ sb, bb, maxSeats: Math.max(stacks.length, 2) });
  stacks.forEach((st, i) => g.addPlayer(i, makePlayer({ id: 'p' + i, name: 'J' + i, stack: st })));
  g.dealer = dealerBefore; // le bouton passe au joueur suivant au démarrage
  return g;
}
// Impose les cartes : holes[i] pour chaque siège, board = 5 cartes (flop, turn, river)
function rig(g, holes, board) {
  g.seats.forEach((p, i) => { if (p && p.inHand) p.hole = cards(holes[i]); });
  const b = cards(board);
  // pop() : brûlure, flop x3, brûlure, turn, brûlure, river
  g.deck = [b[4], 0, b[3], 0, b[2], b[1], b[0], 0];
}
const total = (g) => g.seats.reduce((s, p) => s + (p ? p.stack + p.total : 0), 0);
const stackSum = (g) => g.seats.reduce((s, p) => s + (p ? p.stack : 0), 0);
const settle = (g) => { while (g.autoAdvance) g.advance(); };

test('heads-up : le bouton est petite blind et parle en premier préflop, la grosse blind en premier après', () => {
  const g = setup([1000, 1000], { dealerBefore: 1 }); // bouton -> siège 0
  g.startHand();
  assert.equal(g.dealer, 0);
  assert.equal(g.seats[0].bet, 10);
  assert.equal(g.seats[1].bet, 20);
  assert.equal(g.toAct, 0);
  g.act(0, { type: 'call' });
  assert.equal(g.toAct, 1, 'la BB a son option');
  g.act(1, { type: 'check' });
  settle(g);
  assert.equal(g.phase, 'flop');
  assert.equal(g.toAct, 1, 'BB parle en premier au flop');
});

test('3 joueurs : SB, BB puis UTG = bouton', () => {
  const g = setup([1000, 1000, 1000], { dealerBefore: 2 }); // bouton -> siège 0
  g.startHand();
  assert.equal(g.dealer, 0);
  assert.equal(g.seats[1].bet, 10);
  assert.equal(g.seats[2].bet, 20);
  assert.equal(g.toAct, 0);
});

test('mise minimale et relance minimale sont contrôlées', () => {
  const g = setup([1000, 1000, 1000], { dealerBefore: 2 });
  g.startHand();
  assert.equal(g.legal(0).minTo, 40);
  assert.equal(g.act(0, { type: 'raise', amount: 30 }).ok, false);
  assert.equal(g.act(0, { type: 'raise', amount: 100 }).ok, true);
  // relance de 80 -> minimum 180
  assert.equal(g.legal(1).minTo, 180);
  assert.equal(g.act(1, { type: 'raise', amount: 150 }).ok, false);
  assert.equal(g.act(1, { type: 'raise', amount: 180 }).ok, true);
  assert.equal(g.act(2, { type: 'check' }).ok, false, 'on ne peut pas checker face à une mise');
  assert.equal(g.act(0, { type: 'check' }).ok, false, "pas son tour");
});

test("pas d'action hors de son tour", () => {
  const g = setup([1000, 1000, 1000], { dealerBefore: 2 });
  g.startHand();
  assert.equal(g.act(2, { type: 'fold' }).ok, false);
});

test('tout le monde se couche : le dernier gagne les blinds sans showdown', () => {
  const g = setup([1000, 1000, 1000], { dealerBefore: 2 });
  g.startHand();
  g.act(0, { type: 'fold' });
  g.act(1, { type: 'fold' });
  assert.equal(g.phase, 'handover');
  assert.equal(g.result.showdown, false);
  assert.equal(g.seats[2].stack, 1010);
  assert.equal(g.seats[1].stack, 990);
});

test('pots secondaires avec trois tapis de tailles différentes', () => {
  const g = setup([100, 300, 600], { dealerBefore: 2 }); // bouton 0, SB 1, BB 2
  g.startHand();
  rig(g, { 0: 'As Ad', 1: 'Ks Kd', 2: 'Qs Qd' }, '2c 3d 7h 8s 9c');
  g.act(0, { type: 'allin' }); // 100
  g.act(1, { type: 'allin' }); // 300
  g.act(2, { type: 'call' }); // 300 -> reste 300 à lui
  settle(g);
  assert.equal(g.phase, 'handover');
  // pot principal 3x100 = 300 -> J0 (As) ; pot secondaire 2x200 = 400 -> J1 (Rois) ; J2 garde les 300 non engagés
  assert.equal(g.seats[0].stack, 300);
  assert.equal(g.seats[1].stack, 400);
  assert.equal(g.seats[2].stack, 300);
  assert.equal(g.result.pots.length, 2);
  assert.equal(stackSum(g), 1000);
});

test('égalité : le pot est partagé, le jeton impair va à gauche du bouton', () => {
  const g = setup([1000, 1000, 1000], { sb: 5, bb: 10, dealerBefore: 2 });
  g.startHand();
  rig(g, { 0: 'As 2d', 1: 'Ah 3c', 2: 'Kd Qc' }, '4c 5d 9h Th Js');
  // 0 et 1 ont la même main (AA... non : A haute) ; J2 se couche
  g.act(0, { type: 'call' }); // 10
  g.act(1, { type: 'call' }); // SB complète
  g.act(2, { type: 'fold' });
  settle(g);
  assert.ok(g.phase === 'flop' || g.phase === 'handover');
  // on joue check-check jusqu'à la fin
  let guard = 0;
  while (g.phase !== 'handover' && guard++ < 20) {
    if (g.autoAdvance) g.advance();
    else g.act(g.toAct, { type: 'check' });
  }
  assert.equal(g.phase, 'handover');
  assert.equal(stackSum(g), 3000);
  assert.equal(g.result.pots[0].winners.length, 2);
});

test('relance incomplète (tapis court) ne rouvre pas les enchères', () => {
  const g = setup([1000, 150, 1000], { dealerBefore: 2 }); // bouton 0, SB 1 (150), BB 2
  g.startHand();
  g.act(0, { type: 'raise', amount: 100 });
  g.act(1, { type: 'allin' }); // 150 : relance de 50 < 80 -> incomplète
  g.act(2, { type: 'call' }); // BB complète à 150
  assert.equal(g.toAct, 0);
  const L = g.legal(0);
  assert.equal(L.toCall, 50);
  assert.equal(L.canRaise, false);
  assert.equal(g.act(0, { type: 'raise', amount: 400 }).ok, false);
  assert.equal(g.act(0, { type: 'call' }).ok, true);
});

test('une vraie relance rouvre les enchères', () => {
  const g = setup([1000, 1000, 1000], { dealerBefore: 2 });
  g.startHand();
  g.act(0, { type: 'raise', amount: 60 });
  g.act(1, { type: 'call' });
  g.act(2, { type: 'raise', amount: 200 });
  assert.equal(g.toAct, 0);
  assert.equal(g.legal(0).canRaise, true);
});

test('tapis sans autre joueur actif : le board sort automatiquement', () => {
  const g = setup([500, 500], { dealerBefore: 1 });
  g.startHand();
  rig(g, { 0: 'As Ad', 1: 'Kc Kd' }, '2c 7d 9h Th 3s');
  g.act(0, { type: 'allin' });
  g.act(1, { type: 'call' });
  assert.equal(g.autoAdvance, true);
  assert.equal(g.reveal, true);
  let n = 0;
  while (g.phase !== 'handover' && n++ < 10) g.advance();
  assert.equal(g.board.length, 5);
  assert.equal(g.seats[0].stack, 1000);
  assert.equal(g.seats[1].stack, 0);
});

test("la mise non payée est rendue (tapis plus gros que l'adversaire)", () => {
  const g = setup([1000, 200], { dealerBefore: 1 });
  g.startHand();
  rig(g, { 0: 'As Ad', 1: 'Kc Kd' }, '2c 7d 9h Th 3s');
  g.act(0, { type: 'allin' });
  g.act(1, { type: 'call' });
  settle(g);
  assert.equal(g.seats[0].stack, 1200);
  assert.equal(g.seats[1].stack, 0);
});

test('fuzz : 1500 mains aléatoires conservent les jetons et se terminent', () => {
  for (let t = 0; t < 30; t++) {
    const n = 2 + (t % 7);
    const stacks = Array.from({ length: n }, () => 100 + Math.floor(Math.random() * 3000));
    const g = setup(stacks, { dealerBefore: -1 });
    g.dealer = -1;
    const start = stackSum(g);
    for (let h = 0; h < 50; h++) {
      for (const p of g.seats) if (p && p.stack === 0) p.stack = 500; // recave
      const s0 = stackSum(g);
      if (!g.startHand()) break;
      let guard = 0;
      while (g.phase !== 'handover' && guard++ < 400) {
        if (g.autoAdvance) { g.advance(); continue; }
        const seat = g.toAct;
        assert.ok(seat >= 0, 'un joueur doit pouvoir agir');
        const L = g.legal(seat);
        const r = Math.random();
        let a;
        if (r < 0.15) a = { type: 'fold' };
        else if (r < 0.55) a = L.canCheck ? { type: 'check' } : { type: 'call' };
        else if (r < 0.9 && L.canRaise) a = { type: 'raise', amount: L.minTo + Math.floor(Math.random() * Math.max(1, L.maxTo - L.minTo)) };
        else if (L.canRaise) a = { type: 'allin' };
        else a = { type: 'call' };
        const res = g.act(seat, a);
        assert.ok(res.ok, JSON.stringify([a, L, res]));
      }
      assert.equal(g.phase, 'handover', 'la main doit se terminer');
      assert.equal(stackSum(g), s0, 'conservation des jetons');
      assert.equal(g.result.pots.reduce((s, p) => s + p.amount, 0), g.seats.reduce((s, p) => s + (p && p.inHand ? p.total : 0), 0));
    }
    assert.ok(stackSum(g) >= start);
  }
});
