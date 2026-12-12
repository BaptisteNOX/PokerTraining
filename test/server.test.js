import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { createApp } from '../server/app.js';

async function mkApp(extra = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'poker-test-'));
  const app = await createApp({ port: 0, dataDir, quiet: true, adminPassword: 'AdminPass-123', regLimit: 1000, ...extra });
  return app;
}
async function api(app, method, url, body, cookie, headers = {}) {
  const r = await fetch(`http://127.0.0.1:${app.port}${url}`, {
    method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch { /* texte */ }
  const sc = r.headers.get('set-cookie');
  return { status: r.status, json, cookie: sc ? sc.split(';')[0] : null, raw: sc, headers: r.headers };
}
async function signup(app, name, pw = 'password-123') {
  const r = await api(app, 'POST', '/api/register', { username: name, password: pw });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return { cookie: r.cookie, id: r.json.user.id, user: r.json.user };
}
async function login(app, name, pw) {
  const r = await api(app, 'POST', '/api/login', { username: name, password: pw });
  return r;
}

function wsClient(app, cookie, autoplay = true) {
  const ws = new WebSocket(`ws://127.0.0.1:${app.port}/ws`, { headers: cookie ? { Cookie: cookie } : {} });
  const c = { ws, msgs: [], view: null, joined: null, errors: [], balance: null, leaks: 0, busy: false, closed: false, left: false, kicked: null, daily: null };
  ws.on('message', (raw) => {
    const m = JSON.parse(raw.toString());
    c.msgs.push(m);
    if (m.t === 'welcome') c.welcome = m;
    if (m.t === 'balance') c.balance = m.balance;
    if (m.t === 'daily') c.daily = m;
    if (m.t === 'joined') c.joined = m;
    if (m.t === 'error') c.errors.push(m.msg);
    if (m.t === 'left') c.left = true;
    if (m.t === 'kicked') c.kicked = m.reason;
    if (m.t === 'state') {
      c.view = m.view;
      const v = m.view;
      const showdown = v.phase === 'handover' && v.result && v.result.showdown;
      v.seats.forEach((s, i) => {
        if (s && i !== v.me && s.cards && s.cards[0] >= 0 && !showdown && !s.folded && !v.autoAdvance && !s.allIn) c.leaks++;
      });
      if (autoplay && v.legal && !c.busy) {
        c.busy = true;
        setTimeout(() => {
          c.busy = false;
          const L = c.view && c.view.legal;
          if (L && ws.readyState === 1) ws.send(JSON.stringify({ t: 'action', a: { type: L.canCheck ? 'check' : 'call' } }));
        }, 10);
      }
    }
  });
  c.send = (o) => ws.send(JSON.stringify(o));
  c.open = new Promise((res, rej) => { ws.on('open', res); ws.on('unexpected-response', (_q, r) => rej(new Error('HTTP ' + r.statusCode))); ws.on('error', rej); });
  ws.on('close', () => { c.closed = true; });
  return c;
}
const until = (fn, ms = 20000, label = '') => new Promise((res, rej) => {
  const t0 = Date.now();
  const iv = setInterval(() => {
    let ok = false; try { ok = fn(); } catch { /* pas prêt */ }
    if (ok) { clearInterval(iv); res(); } else if (Date.now() - t0 > ms) { clearInterval(iv); rej(new Error('timeout ' + label + ' ' + fn)); }
  }, 15);
});
const sum = (app) => app.db.get('SELECT COALESCE(SUM(balance),0) AS b FROM users').b + app.db.get('SELECT COALESCE(SUM(amount),0) AS e FROM escrow').e;

test('inscription, connexion, session et mot de passe', async (t) => {
  const app = await mkApp(); t.after(() => app.close());
  const s = await signup(app, 'Alice');
  assert.equal(s.user.balance, 10000);
  assert.match(s.cookie, /^sp_session=/);
  const cookieHeader = (await api(app, 'POST', '/api/register', { username: 'Bob', password: 'password-123' })).raw;
  assert.match(cookieHeader, /HttpOnly/); assert.match(cookieHeader, /SameSite=Strict/);

  assert.equal((await api(app, 'POST', '/api/register', { username: 'alice', password: 'password-123' })).status, 409, 'pseudo unique (casse ignorée)');
  assert.equal((await api(app, 'POST', '/api/register', { username: 'Admin', password: 'password-123' })).status, 400, 'pseudo réservé');
  assert.equal((await api(app, 'POST', '/api/register', { username: 'x', password: 'password-123' })).status, 400);
  assert.equal((await api(app, 'POST', '/api/register', { username: '<b>hack</b>', password: 'password-123' })).status, 400);
  assert.equal((await api(app, 'POST', '/api/register', { username: 'Carl', password: 'court' })).status, 400);

  assert.equal((await api(app, 'GET', '/api/me')).status, 401);
  const me = await api(app, 'GET', '/api/me', null, s.cookie);
  assert.equal(me.json.user.username, 'Alice');
  assert.ok(!JSON.stringify(me.json).includes('pass_hash') && !JSON.stringify(me.json).includes('scrypt'));

  assert.equal((await login(app, 'Alice', 'mauvais-mdp')).status, 401);
  const ok = await login(app, 'alice', 'password-123');
  assert.equal(ok.status, 200);
  // changement de mot de passe : les anciennes sessions sont invalidées
  const ch = await api(app, 'POST', '/api/password', { old: 'password-123', new: 'nouveau-mdp-456' }, ok.cookie);
  assert.equal(ch.status, 200);
  assert.equal((await api(app, 'GET', '/api/me', null, ok.cookie)).status, 401);
  assert.equal((await login(app, 'Alice', 'password-123')).status, 401);
  assert.equal((await login(app, 'Alice', 'nouveau-mdp-456')).status, 200);
  // déconnexion
  const lo = await api(app, 'POST', '/api/logout', {}, ch.cookie);
  assert.equal(lo.status, 200);
  assert.equal((await api(app, 'GET', '/api/me', null, ch.cookie)).status, 401);
});

test('anti force brute : verrouillage après trop d’essais', async (t) => {
  const app = await mkApp(); t.after(() => app.close());
  await signup(app, 'Victime');
  let last;
  for (let i = 0; i < 9; i++) last = await login(app, 'Victime', 'faux-mdp-' + i);
  assert.equal(last.status, 429);
  // même le bon mot de passe est refusé pendant le verrouillage
  assert.equal((await login(app, 'Victime', 'password-123')).status, 429);
});

test('requêtes malformées ou hostiles', async (t) => {
  const app = await mkApp(); t.after(() => app.close());
  const base = `http://127.0.0.1:${app.port}`;
  assert.equal((await fetch(`${base}/api/login`, { method: 'POST', body: 'a=b' })).status, 415);
  assert.equal((await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{pas du json' })).status, 400);
  assert.equal((await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'x'.repeat(9000) }) })).status, 413);
  assert.equal((await api(app, 'POST', '/api/login', { username: 'a', password: 'b' }, null, { Origin: 'http://evil.example' })).status, 403, 'CSRF : origine étrangère');
  assert.equal((await fetch(`${base}/shared/..%2Fpackage.json`)).status === 200, false);
  assert.equal((await fetch(`${base}/..%2F..%2Fserver%2Fdb.js`)).status === 200, false);
  assert.equal((await fetch(`${base}/data/poker.db`)).status, 404, 'la base n’est pas servie');
  const root = await fetch(`${base}/`);
  assert.equal(root.status, 200);
  assert.ok(root.headers.get('content-security-policy'));
});

test('WebSocket : refusé sans session, origine étrangère refusée', async (t) => {
  const app = await mkApp(); t.after(() => app.close());
  await assert.rejects(wsClient(app, null).open, /401/);
  const s = await signup(app, 'Zed');
  const ws = new WebSocket(`ws://127.0.0.1:${app.port}/ws`, { headers: { Cookie: s.cookie, Origin: 'http://evil.example' } });
  await assert.rejects(new Promise((res, rej) => { ws.on('open', res); ws.on('unexpected-response', (_q, r) => rej(new Error('HTTP ' + r.statusCode))); ws.on('error', rej); }), /403/);
});

test('partie à deux joueurs : argent côté serveur, cartes cachées, conservation, remboursement', async (t) => {
  const app = await mkApp(); t.after(() => app.close());
  const a = await signup(app, 'Alice'); const b = await signup(app, 'Bob');
  const initial = sum(app);
  const ca = wsClient(app, a.cookie); const cb = wsClient(app, b.cookie);
  await Promise.all([ca.open, cb.open]);
  await until(() => ca.welcome && cb.welcome);

  ca.send({ t: 'create', name: 'Test', bb: 20, buyin: 2000, maxSeats: 3, bots: 0, actionTime: 15 });
  await until(() => ca.joined);
  assert.equal(app.db.user(a.id).balance, 8000);
  assert.equal(app.db.seatOf(a.id).amount, 2000);
  const code = ca.joined.code;

  cb.send({ t: 'join', code, buyin: 10 });
  await until(() => cb.errors.length);
  assert.match(cb.errors[0], /minimum/);
  cb.send({ t: 'join', code, buyin: 999999 });
  await until(() => cb.errors.length >= 2);
  cb.send({ t: 'join', code, buyin: 20000 }); // plus que son solde et au-dessus du max
  await until(() => cb.errors.length >= 3);
  assert.equal(app.db.user(b.id).balance, 10000, 'aucun débit sur une erreur');

  cb.send({ t: 'join', code, buyin: 2000 });
  await until(() => cb.joined);
  await until(() => ca.view && ca.view.handNo >= 3 && ca.view.phase === 'handover', 60000);
  assert.equal(ca.leaks, 0); assert.equal(cb.leaks, 0);
  assert.equal(sum(app), initial, 'conservation de l’argent pendant la partie');
  const json = JSON.stringify(ca.view);
  assert.ok(!/scrypt|pass_hash|sp_session/.test(json));
  assert.ok(app.db.user(a.id).hands >= 2, 'statistiques enregistrées');

  // impossible de s'asseoir à deux endroits / de recaver au delà du solde
  ca.send({ t: 'create', bb: 20, buyin: 400, maxSeats: 2 });
  await until(() => ca.errors.length >= 1);
  ca.send({ t: 'rebuy', amount: 5000000 });
  await until(() => ca.errors.length >= 2);

  // départ : les jetons reviennent
  ca.send({ t: 'leave' }); cb.send({ t: 'leave' });
  await until(() => ca.left && cb.left);
  await until(() => !app.db.seatOf(a.id) && !app.db.seatOf(b.id));
  assert.equal(sum(app), initial);
  assert.equal(app.db.user(a.id).balance + app.db.user(b.id).balance, 20000);
  ca.ws.close(); cb.ws.close();
});

test('solo : table privée avec robots, débit / remboursement, jamais visible par les autres', async (t) => {
  const app = await mkApp(); t.after(() => app.close());
  const a = await signup(app, 'Solo'); const b = await signup(app, 'Voleur');
  const ca = wsClient(app, a.cookie, false); const cb = wsClient(app, b.cookie, false);
  await Promise.all([ca.open, cb.open]);
  ca.send({ t: 'create', solo: true, bots: 3, botLevel: 'advanced', bb: 20, buyin: 2000, speed: 0.2 });
  await until(() => ca.joined);
  assert.equal(ca.joined.solo, true);
  await until(() => ca.view && ca.view.seats.filter((s) => s && s.isBot).length === 3);
  cb.send({ t: 'join', code: ca.joined.code, buyin: 2000 });
  await until(() => cb.errors.length);
  cb.send({ t: 'spectate', code: ca.joined.code });
  await until(() => cb.errors.length >= 2);
  ca.send({ t: 'leave' });
  await until(() => ca.left);
  assert.equal(app.db.user(a.id).balance, 10000);
  await until(() => app.rooms.size === 0, 5000, 'table solo détruite');
});

test('bonus quotidien : crédité automatiquement une fois par jour', async (t) => {
  const app = await mkApp({ dailyBonus: 2000 }); t.after(() => app.close());
  const a = await signup(app, 'Daily');
  assert.equal(app.db.user(a.id).balance, 10000, 'pas de double bonus le jour de l’inscription');
  app.db.run("UPDATE users SET last_daily = '2000-01-01' WHERE id = ?", a.id);
  const c = wsClient(app, a.cookie, false);
  await c.open;
  await until(() => c.daily);
  assert.equal(c.daily.amount, 2000);
  assert.equal(app.db.user(a.id).balance, 12000);
  const me = await api(app, 'GET', '/api/me', null, a.cookie);
  assert.equal(me.json.user.daily.claimedToday, true);
  assert.equal(me.json.user.balance, 12000, 'pas de second bonus le même jour');
  c.ws.close();
});

test('redémarrage : les jetons à la table sont rendus', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'poker-test-'));
  const mk = () => createApp({ port: 0, dataDir, quiet: true, adminPassword: 'AdminPass-123', regLimit: 1000 });
  let app = await mk();
  const a = await signup(app, 'Resto');
  const c = wsClient(app, a.cookie, false);
  await c.open;
  c.send({ t: 'create', name: 'T', bb: 20, buyin: 3000, maxSeats: 2, bots: 1 });
  await until(() => c.joined);
  assert.equal(app.db.user(a.id).balance, 7000);
  await app.close(); // arrêt propre
  app = await mk();
  t.after(() => app.close());
  assert.equal(app.db.user(a.id).balance, 10000);
  assert.equal(app.db.seatOf(a.id), undefined);
});

test('crash (sans arrêt propre) : remboursement au redémarrage', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'poker-test-'));
  let app = await createApp({ port: 0, dataDir, quiet: true, adminPassword: 'AdminPass-123', regLimit: 1000 });
  const a = await signup(app, 'Crash');
  app.db.openSeat(a.id, 'ZZZZ', 4000); // simule une table perdue
  app.db.syncSeat(a.id, 5200);
  app.db.close(); // on ferme la base sans passer par close() (crash)
  app.server.closeAllConnections?.(); await new Promise((r) => app.server.close(r));
  app = await createApp({ port: 0, dataDir, quiet: true, adminPassword: 'AdminPass-123', regLimit: 1000 });
  t.after(() => app.close());
  assert.equal(app.db.user(a.id).balance, 6000 + 5200);
});

test('administration : droits, argent, bannissement, contrôle des tables', async (t) => {
  const app = await mkApp(); t.after(() => app.close());
  const adm = await login(app, 'admin', 'AdminPass-123');
  assert.equal(adm.status, 200);
  assert.equal(adm.json.user.mustChange, true, 'mot de passe à changer à la première connexion');
  // tant que le mot de passe n'est pas changé, les routes admin sont fermées
  assert.equal((await api(app, 'GET', '/api/admin/users', null, adm.cookie)).status, 403);
  const ch = await api(app, 'POST', '/api/password', { old: 'AdminPass-123', new: 'Nouveau-Admin-456' }, adm.cookie);
  const ac = ch.cookie;
  assert.equal((await api(app, 'GET', '/api/admin/users', null, ac)).status, 200);

  const p = await signup(app, 'Joueur'); const q = await signup(app, 'Autre');
  // un joueur normal n'a aucun accès admin
  for (const [m, u, body] of [['GET', '/api/admin/users'], ['GET', '/api/admin/tables'], ['POST', '/api/admin/balance', { userId: p.id, mode: 'give', amount: 1 }], ['POST', '/api/admin/announce', { msg: 'x' }]]) {
    assert.equal((await api(app, m, u, body, p.cookie)).status, 403, u);
    assert.equal((await api(app, m, u, body, null)).status, 401, u);
  }
  // donner / retirer / définir
  assert.equal((await api(app, 'POST', '/api/admin/balance', { userId: p.id, mode: 'give', amount: 5000, note: 'cadeau' }, ac)).json.balance, 15000);
  assert.equal((await api(app, 'POST', '/api/admin/balance', { userId: p.id, mode: 'take', amount: 2000 }, ac)).json.balance, 13000);
  assert.equal((await api(app, 'POST', '/api/admin/balance', { userId: p.id, mode: 'take', amount: 999999 }, ac)).json.balance, 0, 'retirer plus que le solde vide le compte sans passer en négatif');
  assert.equal((await api(app, 'POST', '/api/admin/balance', { userId: p.id, mode: 'set', amount: 7777 }, ac)).json.balance, 7777);
  assert.equal((await api(app, 'POST', '/api/admin/balance', { userId: p.id, mode: 'give', amount: -5 }, ac)).status, 400);
  assert.equal((await api(app, 'POST', '/api/admin/balance', { userId: p.id, mode: 'give', amount: 1.5 }, ac)).status, 400);
  const led = await api(app, 'GET', `/api/admin/ledger?userId=${p.id}`, null, ac);
  assert.ok(led.json.entries.some((e) => e.type === 'admin_give' && e.note === 'cadeau'));

  // contrôle d'une table en cours
  const cp = wsClient(app, p.cookie, false); const cq = wsClient(app, q.cookie, false);
  await Promise.all([cp.open, cq.open]);
  cp.send({ t: 'create', name: 'T', bb: 20, buyin: 2000, maxSeats: 4, bots: 1 });
  await until(() => cp.joined);
  const code = cp.joined.code;
  cq.send({ t: 'join', code, buyin: 2000 });
  await until(() => cq.joined);
  const tables = await api(app, 'GET', '/api/admin/tables', null, ac);
  assert.equal(tables.json.tables.length, 1);
  const T = (body) => api(app, 'POST', '/api/admin/table', { code, ...body }, ac);
  const s1 = await T({ op: 'setstack', userId: q.id, amount: 9000 });
  assert.equal(s1.status, 200);
  assert.equal(app.db.seatOf(q.id).amount, 9000);
  assert.equal((await T({ op: 'setstack', userId: q.id, amount: -1 })).status, 400);
  assert.equal((await T({ op: 'setstack', userId: 99999, amount: 10 })).status, 404);
  assert.equal((await T({ op: 'blinds', sb: 50, bb: 100 })).status, 200);
  assert.equal((await T({ op: 'blinds', sb: 100, bb: 50 })).status, 400);
  assert.equal((await T({ op: 'pause' })).json.table.paused, true);
  assert.equal((await T({ op: 'resume' })).json.table.paused, false);
  assert.equal((await T({ op: 'addbot', level: 'beginner' })).status, 200);
  assert.equal((await T({ op: 'announce', msg: 'Salut' })).status, 200);
  await until(() => cq.msgs.some((m) => m.t === 'announce' && m.msg === 'Salut'));

  const before = app.db.user(q.id).balance;
  assert.equal((await T({ op: 'kick', userId: q.id })).status, 200);
  await until(() => cq.kicked);
  await until(() => !app.db.seatOf(q.id));
  assert.equal(app.db.user(q.id).balance, before + 9000 - 0, 'tapis modifié rendu au solde du joueur expulsé');

  // bannissement : déconnecte, invalide les sessions, rend les jetons
  assert.equal((await api(app, 'POST', '/api/admin/ban', { userId: p.id, banned: true, reason: 'test' }, ac)).status, 200);
  await until(() => cp.closed);
  assert.equal((await api(app, 'GET', '/api/me', null, p.cookie)).status, 401);
  assert.equal((await login(app, 'Joueur', 'password-123')).status, 403);
  assert.equal(app.db.seatOf(p.id), undefined);
  assert.equal((await api(app, 'POST', '/api/admin/ban', { userId: p.id, banned: false }, ac)).status, 200);
  assert.equal((await login(app, 'Joueur', 'password-123')).status, 200);

  // fermeture d'une table
  const r = await signup(app, 'Troisieme');
  const cr = wsClient(app, r.cookie, false); await cr.open;
  cr.send({ t: 'create', name: 'U', bb: 20, buyin: 1000, maxSeats: 3, bots: 1 });
  await until(() => cr.joined);
  const code2 = cr.joined.code;
  assert.equal((await api(app, 'POST', '/api/admin/table', { code: code2, op: 'close' }, ac)).status, 200);
  await until(() => cr.kicked);
  assert.equal(app.db.user(r.id).balance, 10000);
  assert.equal(app.rooms.has(code2), false);

  // protections : dernier admin, auto-ban, reset mot de passe
  const adminId = adm.json.user.id;
  assert.equal((await api(app, 'POST', '/api/admin/role', { userId: adminId, role: 'user' }, ac)).status, 400);
  assert.equal((await api(app, 'POST', '/api/admin/ban', { userId: adminId, banned: true }, ac)).status, 400);
  const rp = await api(app, 'POST', '/api/admin/password', { userId: q.id }, ac);
  assert.equal(rp.status, 200);
  assert.equal((await login(app, 'Autre', rp.json.password)).json.user.mustChange, true);
  cq.ws.close(); cr.ws.close(); cp.ws.close();
});

test('multi-comptes : une même personne ne peut pas être deux fois connectée / assise', async (t) => {
  const app = await mkApp(); t.after(() => app.close());
  const a = await signup(app, 'Dup');
  const c1 = wsClient(app, a.cookie, false); await c1.open;
  c1.send({ t: 'create', name: 'T', bb: 20, buyin: 1000, maxSeats: 3, bots: 1 });
  await until(() => c1.joined);
  const c2 = wsClient(app, a.cookie, false); await c2.open;
  await until(() => c1.kicked || c1.closed);
  await until(() => c2.msgs.some((m) => m.t === 'joined' && m.resumed), 5000, 'reprise sur le nouvel onglet');
  assert.equal(app.db.seatOf(a.id).amount, 1000);
  c2.ws.close();
});
