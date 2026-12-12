import test from 'node:test';
import assert from 'node:assert/strict';
import { Room } from '../shared/room.js';
import { decide, chen, LEVELS } from '../shared/bot.js';

const R = { 2: 0, 3: 1, 4: 2, 5: 3, 6: 4, 7: 5, 8: 6, 9: 7, T: 8, J: 9, Q: 10, K: 11, A: 12 };
const S = { s: 0, h: 1, d: 2, c: 3 };
const cards = (str) => str.split(' ').map((t) => R[t[0]] + 13 * S[t[1]]);

test('une table de robots joue 80 mains sans erreur et conserve les jetons', async () => {
  let handsDone = 0;
  const errors = [];
  const room = await new Promise((resolve) => {
    const r = new Room({
      sb: 10, bb: 20, maxSeats: 6, speed: 0.0003, botStack: 1000,
      onUpdate: (rm) => {
        const g = rm.game;
        if (g.phase === 'handover' && rm._c !== g.handNo) {
          rm._c = g.handNo;
          handsDone++;
          const inHand = g.seats.filter((p) => p && p.inHand);
          const pots = g.result.pots.reduce((s, p) => s + p.amount, 0);
          const tot = inHand.reduce((s, p) => s + p.total, 0);
          if (pots !== tot) errors.push(`pots ${pots} != mises ${tot}`);
          const gain = inHand.reduce((s, p) => s + (p.stack - p.startStack), 0);
          if (gain !== 0) errors.push(`gain net ${gain} != 0`);
          if (handsDone >= 80) { rm.destroy(); resolve(rm); }
        }
      },
    });
    ['beginner', 'intermediate', 'advanced', 'intermediate', 'beginner', 'advanced'].forEach((l) => r.addBot(l));
    r.start();
  });
  assert.deepEqual(errors, []);
  assert.ok(room.history.length > 0);
});

test('un humain qui ne joue pas est couché automatiquement puis mis en pause', async () => {
  const room = new Room({ sb: 10, bb: 20, maxSeats: 3, speed: 0.0003, actionTime: 0.05, handDelay: 10 });
  room.join({ id: 'h1', name: 'Hum', stack: 1000 });
  room.addBot('beginner');
  let ok = false;
  await new Promise((resolve) => {
    const t0 = Date.now();
    const iv = setInterval(() => {
      const p = room.game.seats.find((p) => p && p.id === 'h1');
      if (p && p.sittingOut) { ok = true; clearInterval(iv); room.destroy(); resolve(); }
      if (Date.now() - t0 > 8000) { clearInterval(iv); room.destroy(); resolve(); }
    }, 20);
    room.start();
  });
  assert.ok(ok, 'le joueur absent doit être mis en pause');
});

test('le bot ne fait jamais une action illégale (fuzz de contextes)', () => {
  const rnd = Math.random;
  for (let i = 0; i < 400; i++) {
    const level = ['beginner', 'intermediate', 'advanced'][i % 3];
    const deck = Array.from({ length: 52 }, (_, k) => k).sort(() => rnd() - 0.5);
    const phase = ['preflop', 'flop', 'turn', 'river'][i % 4];
    const board = deck.slice(2, 2 + [0, 3, 4, 5][i % 4]);
    const stack = 50 + Math.floor(rnd() * 3000);
    const bet = Math.floor(rnd() * 40);
    const currentBet = bet + (rnd() < 0.5 ? 0 : Math.floor(rnd() * 200));
    const toCall = Math.min(currentBet - bet, stack);
    const ctx = {
      hole: deck.slice(0, 2), board, phase, pot: 100 + Math.floor(rnd() * 800),
      toCall, canCheck: toCall === 0, canRaise: rnd() < 0.8 && stack > toCall,
      minTo: Math.min(currentBet + 40, bet + stack), maxTo: bet + stack, bb: 20, stack, bet, currentBet,
      nLive: 2 + Math.floor(rnd() * 4), position: { name: 'CO', group: 'late' },
      level, style: { loose: 0, agg: 1 }, iAmPreflopRaiser: rnd() < 0.3, actions: [], aggressorStats: null,
    };
    const a = decide(ctx);
    assert.ok(['fold', 'check', 'call', 'raise'].includes(a.type), JSON.stringify(a));
    if (a.type === 'check') assert.ok(ctx.canCheck);
    if (a.type === 'raise') {
      assert.ok(ctx.canRaise);
      assert.ok(a.amount >= ctx.minTo && a.amount <= ctx.maxTo, JSON.stringify([a, ctx.minTo, ctx.maxTo]));
    }
  }
});

test('le bot ne se couche jamais quand il peut checker, et ne passe pas AA préflop', () => {
  let folds = 0;
  for (let i = 0; i < 300; i++) {
    for (const level of Object.keys(LEVELS)) {
      const ctx = {
        hole: cards('7c 2d'), board: cards('Ks 9d 4h'), phase: 'flop', pot: 100,
        toCall: 0, canCheck: true, canRaise: true, minTo: 20, maxTo: 1000, bb: 20, stack: 1000, bet: 0, currentBet: 0,
        nLive: 3, position: { name: 'BTN', group: 'late' }, level, style: { loose: 0, agg: 1 },
        iAmPreflopRaiser: false, actions: [], aggressorStats: null,
      };
      if (decide(ctx).type === 'fold') folds++;
      const aa = { ...ctx, hole: cards('As Ad'), board: [], phase: 'preflop', toCall: 60, canCheck: false, currentBet: 80, bet: 20, pot: 140 };
      assert.notEqual(decide(aa).type, 'fold');
    }
  }
  assert.equal(folds, 0);
});

test('formule de Chen : AA > AKs > 72o', () => {
  assert.ok(chen(cards('As Ad')) > chen(cards('As Ks')));
  assert.ok(chen(cards('As Ks')) > chen(cards('7c 2d')));
  assert.equal(chen(cards('As Ad')), 20);
});

// ---------- argent : aucune création ni perte de jetons, même quand les joueurs partent n'importe quand ----------
test('conservation des jetons : départs aléatoires pendant les mains (y compris tapis)', async () => {
  for (let round = 0; round < 3; round++) {
    const cashed = {};
    const room = new Room({
      sb: 10, bb: 20, maxSeats: 5, speed: 0.0003, handDelay: 5,
      onLeave: (id, stack) => { assert.equal(cashed[id], undefined, 'double encaissement de ' + id); cashed[id] = stack; },
    });
    const ids = ['a', 'b', 'c', 'd'];
    for (const id of ids) room.join({ id, name: id, stack: 1000 });
    room.start();
    const left = new Set();
    await new Promise((resolve) => {
      const t0 = Date.now();
      const iv = setInterval(() => {
        const g = room.game;
        const alive = ids.filter((i) => !left.has(i));
        if (alive.length < 2 || room.history.length >= 25 || Date.now() - t0 > 20000) { clearInterval(iv); resolve(); return; }
        if (Math.random() < 0.03) { const who = alive[Math.floor(Math.random() * alive.length)]; left.add(who); room.leave(who); return; }
        if (g.isBettingPhase() && g.toAct >= 0) {
          const p = g.seats[g.toAct];
          if (p && !p.isBot && !left.has(p.id)) {
            const L = g.legal(g.toAct);
            const r = Math.random();
            const a = r < 0.15 ? { type: 'fold' } : r < 0.35 && L.canRaise ? { type: 'allin' } : r < 0.55 && L.canRaise ? { type: 'raise', amount: L.minTo } : { type: L.canCheck ? 'check' : 'call' };
            room.handleAction(p.id, a);
          }
        }
      }, 2);
    });
    // on ferme à une frontière de main (fermer en pleine main est testé séparément)
    await new Promise((resolve) => { const iv = setInterval(() => { if (['handover', 'idle'].includes(room.game.phase)) { clearInterval(iv); resolve(); } }, 2); });
    room.closeAll();
    const total = Object.values(cashed).reduce((s, x) => s + x, 0);
    assert.equal(Object.keys(cashed).length, 4, 'tous les joueurs ont été remboursés');
    assert.equal(total, 4000, `jetons conservés (manche ${round})`);
  }
});

test('un joueur à tapis qui quitte la table est encaissé à la fin de la main, avec ses gains', async () => {
  const cashed = {};
  const room = new Room({ sb: 10, bb: 20, maxSeats: 2, speed: 1, handDelay: 600000, onLeave: (id, s) => { cashed[id] = s; } });
  room.join({ id: 'a', name: 'A', stack: 500 });
  room.join({ id: 'b', name: 'B', stack: 500 });
  room.start();
  await new Promise((r) => setTimeout(r, 1500)); // la main démarre
  const g = room.game;
  assert.ok(g.isBettingPhase());
  const first = g.seats[g.toAct].id;
  const second = first === 'a' ? 'b' : 'a';
  room.handleAction(first, { type: 'allin' });
  room.handleAction(second, { type: 'call' });
  room.leave(first); // part en plein tapis
  assert.equal(cashed[first], undefined, 'pas encaissé tant que la main n’est pas finie');
  await new Promise((resolve, reject) => { const t0 = Date.now(); const iv = setInterval(() => { if (g.phase === 'handover') { clearInterval(iv); resolve(); } else if (Date.now() - t0 > 30000) { clearInterval(iv); reject(new Error('la main ne se termine pas')); } }, 5); });
  await new Promise((r) => setTimeout(r, 20));
  const total = (cashed.a ?? 0) + (cashed.b ?? 0) + g.seats.filter(Boolean).filter((p) => !p.cashed).reduce((s, p) => s + p.stack, 0);
  assert.equal(total, 1000);
  assert.ok(cashed[first] === 0 || cashed[first] === 1000 || cashed[first] === 500, 'le joueur parti récupère son résultat réel : ' + cashed[first]);
  room.destroy();
});

test('fermer une table en pleine main rend les mises engagées (main annulée)', async () => {
  const cashed = {};
  const room = new Room({ sb: 10, bb: 20, maxSeats: 3, speed: 0.0003, handDelay: 5, onLeave: (id, s) => { cashed[id] = s; } });
  room.join({ id: 'a', name: 'A', stack: 1000 });
  room.join({ id: 'b', name: 'B', stack: 1000 });
  room.join({ id: 'c', name: 'C', stack: 1000 });
  room.start();
  await new Promise((r) => setTimeout(r, 1300));
  const g = room.game;
  assert.ok(g.isBettingPhase());
  room.handleAction(g.seats[g.toAct].id, { type: 'raise', amount: 200 });
  room.closeAll();
  assert.equal(cashed.a + cashed.b + cashed.c, 3000);
});

test('un joueur couché qui quitte la table ne fait pas disparaître ses blinds du pot', async () => {
  const cashed = {};
  const room = new Room({ sb: 10, bb: 20, maxSeats: 3, speed: 1, handDelay: 600000, onLeave: (id, s) => { cashed[id] = s; } });
  for (const id of ['a', 'b', 'c']) room.join({ id, name: id, stack: 1000 });
  room.start();
  await new Promise((r) => setTimeout(r, 1500));
  const g = room.game;
  assert.ok(g.isBettingPhase());
  const utg = g.seats[g.toAct].id;
  room.handleAction(utg, { type: 'fold' });
  const sbSeat = g.toAct;
  const sb = g.seats[sbSeat].id; // petite blind : a déjà misé 10
  assert.equal(g.seats[sbSeat].bet, 10);
  room.handleAction(sb, { type: 'fold' });
  room.leave(sb); // quitte juste après s'être couché
  assert.ok(g.seats.some((p) => p && p.id === sb), 'le siège est conservé jusqu’à la fin de la main');
  await new Promise((resolve) => { const iv = setInterval(() => { if (g.phase === 'handover') { clearInterval(iv); resolve(); } }, 5); });
  await new Promise((r) => setTimeout(r, 20));
  room.closeAll();
  assert.equal(Object.values(cashed).reduce((s, x) => s + x, 0), 3000);
  assert.equal(cashed[sb], 990, 'le joueur parti perd sa petite blind, qui va au gagnant');
});
