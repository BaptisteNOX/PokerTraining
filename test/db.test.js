import test from 'node:test';
import assert from 'node:assert/strict';
import { Db } from '../server/db.js';
import { hashPassword, verifyPassword, validPassword, USERNAME_RE, RateLimiter } from '../server/auth.js';

const mk = () => new Db(':memory:');
const total = (db) => db.get('SELECT COALESCE(SUM(balance),0) AS b FROM users').b + db.get('SELECT COALESCE(SUM(amount),0) AS e FROM escrow').e;

test('solde : jamais négatif, entiers uniquement, journalisé', () => {
  const db = mk();
  const id = db.createUser({ username: 'Bob', passHash: 'x', balance: 1000 });
  assert.equal(db.user(id).balance, 1000);
  assert.throws(() => db.adjust(id, -1001, 'test'), /INSUFFICIENT/);
  assert.throws(() => db.adjust(id, 1.5, 'test'), /BAD_AMOUNT/);
  assert.throws(() => db.adjust(id, NaN, 'test'), /BAD_AMOUNT/);
  assert.equal(db.adjust(id, -1000, 'test'), 0);
  assert.equal(db.user(id).balance, 0);
  assert.ok(db.ledger(id).length >= 2);
});

test('pseudo unique sans tenir compte de la casse', () => {
  const db = mk();
  db.createUser({ username: 'Alice', passHash: 'x' });
  assert.throws(() => db.createUser({ username: 'alice', passHash: 'x' }));
});

test('escrow : ouvrir, recaver, encaisser — conservation des jetons', () => {
  const db = mk();
  const a = db.createUser({ username: 'a', passHash: 'x', balance: 5000 });
  const before = total(db);
  db.openSeat(a, 'ABCD', 2000);
  assert.equal(db.user(a).balance, 3000);
  assert.equal(total(db), before);
  assert.throws(() => db.openSeat(a, 'WXYZ', 100), /ALREADY_SEATED/);
  db.rebuySeat(a, 500);
  assert.equal(db.seatOf(a).amount, 2500);
  assert.throws(() => db.rebuySeat(a, 999999), /INSUFFICIENT/);
  assert.equal(db.closeSeat(a, 4000), 2500 + 4000); // il a gagné 1500 à la table
  assert.equal(db.seatOf(a), undefined);
  assert.equal(db.closeSeat(a, 10), null, 'pas de double encaissement');
});

test('un double buy-in simultané ne peut pas dépenser deux fois le solde', () => {
  const db = mk();
  const a = db.createUser({ username: 'a', passHash: 'x', balance: 1000 });
  db.openSeat(a, 'AAAA', 1000);
  assert.throws(() => db.openSeat(a, 'BBBB', 1000), /ALREADY_SEATED/);
  assert.equal(db.user(a).balance, 0);
});

test('remboursement au redémarrage', () => {
  const db = mk();
  const a = db.createUser({ username: 'a', passHash: 'x', balance: 3000 });
  db.openSeat(a, 'AAAA', 2000);
  db.syncSeat(a, 2600);
  assert.equal(db.refundAllSeats(), 1);
  assert.equal(db.user(a).balance, 1000 + 2600);
  assert.equal(db.refundAllSeats(), 0);
});

test('bonus quotidien : une seule fois par jour, de nouveau le lendemain', () => {
  const db = mk();
  const a = db.createUser({ username: 'a', passHash: 'x', balance: 0 });
  assert.equal(db.grantDaily(a, '2026-12-12', 2000), 2000);
  assert.equal(db.grantDaily(a, '2026-12-12', 2000), null);
  assert.equal(db.grantDaily(a, '2026-12-13', 2000), 4000);
  db.run('UPDATE users SET banned = 1 WHERE id = ?', a);
  assert.equal(db.grantDaily(a, '2026-12-14', 2000), null, 'pas de bonus pour un compte banni');
});

test('plafond de solde et set administrateur', () => {
  const db = mk();
  const a = db.createUser({ username: 'a', passHash: 'x', balance: 10 });
  assert.throws(() => db.adjust(a, 2e12, 'admin_give'), /TOO_BIG/);
  assert.equal(db.setBalance(a, 500, null, 'test'), 500);
  assert.throws(() => db.setBalance(a, -5, null, 'x'), /BAD_AMOUNT/);
});

test('statistiques de main', () => {
  const db = mk();
  const a = db.createUser({ username: 'a', passHash: 'x' });
  db.recordHand(a, { delta: 200, won: true, pot: 400, handName: 'Paire de Rois', score: 100 });
  db.recordHand(a, { delta: -50, won: false, pot: 0, handName: null, score: -1 });
  db.recordHand(a, { delta: 90, won: true, pot: 120, handName: 'Carte haute As', score: 50 });
  const u = db.user(a);
  assert.equal(u.hands, 3); assert.equal(u.wins, 2); assert.equal(u.net, 240);
  assert.equal(u.biggest_pot, 400); assert.equal(u.best_hand, 'Paire de Rois');
});

test('mots de passe : hachage scrypt et validation', async () => {
  const h = await hashPassword('correct horse battery');
  assert.ok(h.startsWith('scrypt$'));
  assert.ok(!h.includes('correct'));
  assert.equal(await verifyPassword('correct horse battery', h), true);
  assert.equal(await verifyPassword('wrong', h), false);
  assert.equal(await verifyPassword('x', 'garbage'), false);
  assert.equal(validPassword('short'), false);
  assert.equal(validPassword('x'.repeat(129)), false);
  assert.ok(USERNAME_RE.test('Jo_hn-1'));
  assert.ok(!USERNAME_RE.test('a b'));
  assert.ok(!USERNAME_RE.test("<script>"));
});

test('limiteur de débit', () => {
  const l = new RateLimiter();
  for (let i = 0; i < 3; i++) assert.equal(l.hit('k', 3, 1000), true);
  assert.equal(l.hit('k', 3, 1000), false);
  assert.equal(l.hit('autre', 3, 1000), true);
});
