// Application serveur : API HTTP (comptes, admin), fichiers statiques, WebSocket authentifié.
// L'argent est géré uniquement ici (base SQLite) ; le navigateur ne peut rien créditer lui-même.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Room } from '../shared/room.js';
import { Db, MAX_BALANCE } from './db.js';
import {
  hashPassword, verifyPassword, fakeVerify, USERNAME_RE, validPassword, randomPassword,
  COOKIE, SESSION_TTL, sha256, newToken, parseCookies, sessionCookie, RateLimiter,
} from './auth.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');
const SHARED = path.join(ROOT, 'shared');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.txt': 'text/plain',
};
const RESERVED = new Set(['admin', 'administrateur', 'administrator', 'root', 'system', 'moderator', 'modo']);
const LEVELS = ['beginner', 'intermediate', 'advanced', 'mixed'];

const clean = (s, max = 16) => String(s ?? '').replace(/[\u0000-\u001f<>&"'`]/g, '').trim().slice(0, max);
const int = (v, lo, hi, def) => {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : def;
};

export async function createApp(opts = {}) {
  const env = process.env;
  const cfg = {
    port: opts.port ?? Number(env.PORT ?? 3000),
    host: opts.host ?? env.HOST ?? '127.0.0.1',
    dataDir: opts.dataDir ?? env.DATA_DIR ?? path.join(ROOT, 'data'),
    startBalance: opts.startBalance ?? Number(env.START_BALANCE ?? 10000),
    dailyBonus: opts.dailyBonus ?? Number(env.DAILY_BONUS ?? 2000),
    tz: opts.tz ?? env.BONUS_TZ ?? 'Europe/Paris',
    trustProxy: opts.trustProxy ?? env.TRUST_PROXY === '1',
    cookieSecure: opts.cookieSecure ?? env.COOKIE_SECURE === '1',
    registrationCode: opts.registrationCode ?? env.REGISTRATION_CODE ?? '',
    regLimit: opts.regLimit ?? Number(env.REG_LIMIT ?? 6),
    registrationClosed: opts.registrationClosed ?? env.REGISTRATION === 'closed',
    allowedOrigins: (opts.allowedOrigins ?? env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    maxRooms: opts.maxRooms ?? Number(env.MAX_ROOMS ?? 40),
    adminPassword: opts.adminPassword ?? env.ADMIN_PASSWORD ?? '',
    quiet: !!opts.quiet,
  };
  const log = (...a) => { if (!cfg.quiet) console.log(...a); };

  const db = new Db(opts.dbFile ?? path.join(cfg.dataDir, 'poker.db'));
  const refunded = db.refundAllSeats();
  if (refunded) log(`↺ ${refunded} joueur(s) remboursé(s) après redémarrage.`);
  db.purgeSessions();

  const limiter = new RateLimiter();
  const clients = new Map(); // userId -> client
  const rooms = new Map(); // code -> entry

  // ---------- utilitaires ----------
  const today = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: cfg.tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  const ipOf = (req) => {
    if (cfg.trustProxy) {
      const x = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
      if (x) return x;
    }
    return req.socket.remoteAddress || '?';
  };
  const send = (c, msg) => { if (c && c.ws && c.ws.readyState === 1) c.ws.send(JSON.stringify(msg)); };

  function userPayload(u) {
    const seat = db.seatOf(u.id);
    return {
      id: u.id, username: u.username, role: u.role, balance: u.balance, onTable: seat ? seat.amount : 0,
      mustChange: !!u.must_change_pw,
      stats: { hands: u.hands, wins: u.wins, net: u.net, biggestPot: u.biggest_pot, bestHand: u.best_hand || '', sessions: u.sessions },
      daily: { amount: cfg.dailyBonus, claimedToday: u.last_daily === today() },
      createdAt: u.created_at,
    };
  }
  const pushBalance = (userId) => {
    const c = clients.get(userId);
    if (!c) return;
    const u = db.user(userId);
    const seat = db.seatOf(userId);
    if (u) send(c, { t: 'balance', balance: u.balance, onTable: seat ? seat.amount : 0 });
  };

  function grantDaily(userId) {
    if (!cfg.dailyBonus) return null;
    const bal = db.grantDaily(userId, today(), cfg.dailyBonus);
    if (bal !== null) {
      const c = clients.get(userId);
      if (c) send(c, { t: 'daily', amount: cfg.dailyBonus, balance: bal });
    }
    return bal;
  }

  function authUser(req) {
    const tok = parseCookies(req.headers.cookie)[COOKIE];
    if (!tok || tok.length > 100) return null;
    const u = db.sessionUser(sha256(tok));
    return u && !u.banned ? u : null;
  }

  const originOk = (req) => {
    const o = req.headers.origin;
    if (!o) return true;
    try {
      const host = new URL(o).host;
      return host === req.headers.host || cfg.allowedOrigins.includes(o) || cfg.allowedOrigins.includes(host);
    } catch { return false; }
  };

  // ---------- HTTP : fichiers statiques ----------
  const SEC_HEADERS = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws: wss:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  };

  function serveStatic(req, res) {
    let urlPath;
    try { urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400).end(); return; }
    if (urlPath.includes('\0')) { res.writeHead(400).end(); return; }
    let base = PUBLIC;
    let rel = urlPath;
    if (urlPath.startsWith('/shared/')) { base = SHARED; rel = urlPath.slice('/shared'.length); }
    if (rel === '/' || rel === '') rel = '/index.html';
    const file = path.normalize(path.join(base, rel));
    if (!file.startsWith(base + path.sep) || path.basename(file).startsWith('.')) { res.writeHead(403).end('Interdit'); return; }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Introuvable'); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', ...SEC_HEADERS });
      res.end(req.method === 'HEAD' ? undefined : data);
    });
  }

  // ---------- HTTP : API ----------
  function json(res, status, body, headers = {}) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SEC_HEADERS, ...headers });
    res.end(JSON.stringify(body));
  }
  const fail = (res, status, error) => json(res, status, { error });

  function readJson(req) {
    return new Promise((resolve, reject) => {
      if (!String(req.headers['content-type'] || '').includes('application/json')) return reject(Object.assign(new Error('type'), { status: 415 }));
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > 4096) {
          req.removeAllListeners('data'); req.resume(); // on jette le reste ; la connexion sera fermée après la réponse
          reject(Object.assign(new Error('taille'), { status: 413 }));
          return;
        }
        chunks.push(c);
      });
      req.on('end', () => {
        try { const o = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); resolve(o && typeof o === 'object' ? o : {}); }
        catch { reject(Object.assign(new Error('json'), { status: 400 })); }
      });
      req.on('error', reject);
    });
  }

  async function startSession(res, user, req, status = 200) {
    const token = newToken();
    db.createSession(user.id, sha256(token), SESSION_TTL, ipOf(req));
    db.touchLogin(user.id);
    grantDaily(user.id);
    const fresh = db.user(user.id);
    json(res, status, { user: userPayload(fresh) }, { 'Set-Cookie': sessionCookie(token, { secure: cfg.cookieSecure }) });
  }

  async function handleApi(req, res, url) {
    const route = `${req.method} ${url.pathname}`;
    if (route === 'GET /api/health') return json(res, 200, { ok: true });
    if (req.method === 'POST' && !originOk(req)) return fail(res, 403, 'Origine refusée.');
    const ip = ipOf(req);
    if (!limiter.hit(`api:${ip}`, 240, 60000)) return fail(res, 429, 'Trop de requêtes, patiente un instant.');

    // --- sans session ---
    if (route === 'POST /api/register') {
      if (cfg.registrationClosed) return fail(res, 403, 'Les inscriptions sont fermées.');
      if (!limiter.hit(`reg:${ip}`, cfg.regLimit, 3600000)) return fail(res, 429, 'Trop d’inscriptions depuis cette adresse, réessaie plus tard.');
      const b = await readJson(req);
      const username = String(b.username ?? '').trim();
      if (cfg.registrationCode && String(b.code ?? '') !== cfg.registrationCode) return fail(res, 403, 'Code d’invitation invalide.');
      if (!USERNAME_RE.test(username)) return fail(res, 400, 'Pseudo : 3 à 16 caractères (lettres, chiffres, _ ou -).');
      if (RESERVED.has(username.toLowerCase())) return fail(res, 400, 'Ce pseudo est réservé.');
      if (!validPassword(b.password)) return fail(res, 400, 'Mot de passe : 8 à 128 caractères.');
      if (db.userByName(username)) return fail(res, 409, 'Ce pseudo est déjà pris.');
      const passHash = await hashPassword(b.password);
      let id;
      try { id = db.createUser({ username, passHash, balance: cfg.startBalance }); }
      catch { return fail(res, 409, 'Ce pseudo est déjà pris.'); }
      // le bonus du premier jour est inclus dans le solde de départ
      db.run('UPDATE users SET last_daily = ? WHERE id = ?', today(), id);
      log(`+ compte créé : ${username}`);
      return startSession(res, db.user(id), req, 201);
    }

    if (route === 'POST /api/login') {
      const b = await readJson(req);
      const username = String(b.username ?? '').trim().slice(0, 32);
      const pw = String(b.password ?? '').slice(0, 200);
      const keyU = `login:u:${username.toLowerCase()}`;
      if (!limiter.hit(`login:ip:${ip}`, 30, 600000) || !limiter.hit(keyU, 8, 600000)) {
        return fail(res, 429, `Trop de tentatives. Réessaie dans ${Math.max(1, Math.ceil(limiter.remaining(keyU) / 60))} min.`);
      }
      const u = USERNAME_RE.test(username) ? db.userByName(username) : null;
      const ok = u ? await verifyPassword(pw, u.pass_hash) : (await fakeVerify(pw), false);
      if (!ok) return fail(res, 401, 'Identifiants incorrects.');
      if (u.banned) return fail(res, 403, `Compte suspendu${u.ban_reason ? ' : ' + u.ban_reason : '.'}`);
      limiter.reset(keyU);
      return startSession(res, u, req);
    }

    // --- avec session ---
    const user = authUser(req);
    if (!user) return fail(res, 401, 'Non connecté.');

    if (route === 'GET /api/me') {
      grantDaily(user.id);
      return json(res, 200, { user: userPayload(db.user(user.id)) });
    }
    if (route === 'POST /api/logout') {
      const tok = parseCookies(req.headers.cookie)[COOKIE];
      if (tok) db.deleteSession(sha256(tok));
      return json(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('', { secure: cfg.cookieSecure, maxAge: 0 }) });
    }
    if (route === 'POST /api/password') {
      if (!limiter.hit(`pw:${user.id}`, 10, 600000)) return fail(res, 429, 'Trop de tentatives.');
      const b = await readJson(req);
      if (!(await verifyPassword(String(b.old ?? '').slice(0, 200), user.pass_hash))) return fail(res, 403, 'Ancien mot de passe incorrect.');
      if (!validPassword(b.new)) return fail(res, 400, 'Nouveau mot de passe : 8 à 128 caractères.');
      const h = await hashPassword(b.new);
      db.run('UPDATE users SET pass_hash = ?, must_change_pw = 0 WHERE id = ?', h, user.id);
      db.deleteUserSessions(user.id);
      return startSession(res, db.user(user.id), req);
    }

    // --- administration ---
    if (url.pathname.startsWith('/api/admin/')) {
      if (user.role !== 'admin') return fail(res, 403, 'Réservé aux administrateurs.');
      if (user.must_change_pw) return fail(res, 403, 'Change d’abord ton mot de passe.');
      return handleAdmin(req, res, url, user);
    }
    return fail(res, 404, 'Introuvable.');
  }

  // ---------- administration ----------
  const roomSummaryAdmin = (e) => {
    const g = e.room.game;
    return {
      code: e.room.code, name: e.room.name, owner: e.ownerName, solo: !!e.solo, priv: !!e.priv,
      sb: g.sb, bb: g.bb, maxSeats: g.maxSeats, phase: g.phase, handNo: g.handNo, paused: e.room.paused, pendingBlinds: e.room.pendingBlinds,
      watchers: e.room.watchers.size,
      seats: g.seats.map((p, i) => (p ? {
        seat: i, name: p.name, isBot: p.isBot, level: p.level, stack: e.room.chipsOf(p), userId: p.isBot ? null : Number(p.id),
        sittingOut: p.sittingOut, inHand: p.inHand, folded: p.folded,
      } : null)),
    };
  };

  async function handleAdmin(req, res, url, admin) {
    const route = `${req.method} ${url.pathname}`;
    if (!limiter.hit(`admin:${admin.id}`, 120, 60000)) return fail(res, 429, 'Trop de requêtes.');
    const audit = (what) => log(`★ admin ${admin.username} : ${what}`);

    if (route === 'GET /api/admin/users') {
      const online = new Set([...clients.keys()]);
      return json(res, 200, { users: db.listUsers().map((u) => ({ ...u, online: online.has(u.id) })) });
    }
    if (route === 'GET /api/admin/ledger') {
      const uid = int(url.searchParams.get('userId'), 0, 1e9, 0);
      return json(res, 200, { entries: db.ledger(uid || null, 150) });
    }
    if (route === 'GET /api/admin/tables') {
      return json(res, 200, { tables: [...rooms.values()].map(roomSummaryAdmin) });
    }

    const b = await readJson(req);
    const target = () => {
      const t = db.user(int(b.userId, 1, 1e9, 0));
      return t || null;
    };

    if (route === 'POST /api/admin/balance') {
      const t = target();
      if (!t) return fail(res, 404, 'Joueur introuvable.');
      const amount = Number(b.amount);
      if (!Number.isSafeInteger(amount) || amount < 0 || amount > MAX_BALANCE) return fail(res, 400, 'Montant invalide.');
      const note = clean(b.note, 120) || 'Action administrateur';
      try {
        if (b.mode === 'give') db.adjust(t.id, amount, 'admin_give', note, admin.id);
        else if (b.mode === 'take') db.adjust(t.id, -Math.min(amount, t.balance), 'admin_take', note, admin.id);
        else if (b.mode === 'set') db.setBalance(t.id, amount, admin.id, note);
        else return fail(res, 400, 'Mode invalide.');
      } catch (e) { return fail(res, 400, e.message === 'TOO_BIG' ? 'Solde trop élevé.' : 'Opération impossible.'); }
      audit(`${b.mode} ${amount} → ${t.username}`);
      pushBalance(t.id);
      return json(res, 200, { balance: db.user(t.id).balance });
    }
    if (route === 'POST /api/admin/ban') {
      const t = target();
      if (!t) return fail(res, 404, 'Joueur introuvable.');
      if (t.id === admin.id) return fail(res, 400, 'Tu ne peux pas te bannir toi-même.');
      const banned = b.banned ? 1 : 0;
      db.run('UPDATE users SET banned = ?, ban_reason = ? WHERE id = ?', banned, banned ? clean(b.reason, 100) || null : null, t.id);
      if (banned) {
        db.deleteUserSessions(t.id);
        const c = clients.get(t.id);
        if (c) { leaveCurrent(c); send(c, { t: 'kicked', reason: 'Compte suspendu.', close: true }); try { c.ws.close(); } catch { /* fermé */ } }
      }
      audit(`${banned ? 'ban' : 'unban'} ${t.username}`);
      return json(res, 200, { ok: true });
    }
    if (route === 'POST /api/admin/password') {
      const t = target();
      if (!t) return fail(res, 404, 'Joueur introuvable.');
      const pw = randomPassword();
      db.run('UPDATE users SET pass_hash = ?, must_change_pw = 1 WHERE id = ?', await hashPassword(pw), t.id);
      db.deleteUserSessions(t.id);
      const live = clients.get(t.id); // coupe aussi la connexion en cours (l'ancienne session n'est plus valable)
      if (live) { leaveCurrent(live); send(live, { t: 'kicked', reason: 'Ton mot de passe a été réinitialisé.', close: true }); try { live.ws.close(); } catch { /* fermé */ } }
      audit(`mot de passe réinitialisé pour ${t.username}`);
      return json(res, 200, { password: pw });
    }
    if (route === 'POST /api/admin/role') {
      const t = target();
      if (!t) return fail(res, 404, 'Joueur introuvable.');
      const role = b.role === 'admin' ? 'admin' : 'user';
      if (t.role === 'admin' && role === 'user' && db.countAdmins() <= 1) return fail(res, 400, 'Il doit rester au moins un administrateur.');
      db.run('UPDATE users SET role = ? WHERE id = ?', role, t.id);
      audit(`rôle ${role} pour ${t.username}`);
      return json(res, 200, { ok: true });
    }
    if (route === 'POST /api/admin/announce') {
      const msg = clean(b.msg, 200);
      if (!msg) return fail(res, 400, 'Message vide.');
      for (const c of clients.values()) send(c, { t: 'announce', msg });
      audit(`annonce « ${msg} »`);
      return json(res, 200, { ok: true });
    }
    if (route === 'POST /api/admin/table') {
      const e = rooms.get(clean(b.code, 4).toUpperCase());
      if (!e) return fail(res, 404, 'Table introuvable.');
      const room = e.room;
      const op = String(b.op);
      switch (op) {
        case 'pause': room.setPaused(true); break;
        case 'resume': room.setPaused(false); break;
        case 'blinds': {
          const bb = int(b.bb, 2, 1e7, 0);
          const sb = int(b.sb, 1, 1e7, Math.floor(bb / 2));
          const r = room.setBlinds(sb, bb);
          if (!r.ok) return fail(res, 400, r.error);
          break;
        }
        case 'addbot': { const r = room.addBot(LEVELS.includes(b.level) ? b.level : 'intermediate'); if (!r.ok) return fail(res, 400, r.error); break; }
        case 'rmbot': room.removeBot(int(b.seat, 0, 8, -1)); break;
        case 'kick': {
          const uid = int(b.userId, 1, 1e9, 0);
          const c = clients.get(uid);
          if (c && c.code === room.code) { leaveCurrent(c); send(c, { t: 'kicked', reason: 'Tu as été retiré de la table par un administrateur.' }); send(c, { t: 'left' }); }
          else room.leave(String(uid));
          break;
        }
        case 'setstack': {
          const uid = int(b.userId, 1, 1e9, 0);
          const amount = Number(b.amount);
          if (!Number.isSafeInteger(amount) || amount < 0 || amount > 1e9) return fail(res, 400, 'Montant invalide.');
          const seat = db.seatOf(uid);
          if (!seat || seat.room_code !== room.code) return fail(res, 404, 'Ce joueur n’est pas assis à cette table.');
          const r = room.setStack(String(uid), amount);
          if (!r.ok) return fail(res, 400, r.error);
          db.ledgerAdd(uid, amount - seat.amount, db.user(uid).balance, 'admin_stack', `Tapis modifié à la table ${room.code}`, admin.id);
          db.syncSeat(uid, amount);
          pushBalance(uid);
          break;
        }
        case 'announce': {
          const msg = clean(b.msg, 200);
          if (!msg) return fail(res, 400, 'Message vide.');
          for (const id of room.humanIds()) send(clients.get(Number(id)), { t: 'announce', msg });
          break;
        }
        case 'close': closeRoom(e, 'Table fermée par un administrateur.'); break;
        default: return fail(res, 400, 'Opération inconnue.');
      }
      audit(`table ${room.code} : ${op}`);
      scheduleLobby();
      return json(res, 200, { table: rooms.has(room.code) ? roomSummaryAdmin(e) : null });
    }
    return fail(res, 404, 'Introuvable.');
  }

  // ---------- tables ----------
  function closeRoom(entry, reason) {
    const room = entry.room;
    const ids = room.humanIds();
    room.closeAll(); // rembourse tous les humains via onLeave
    rooms.delete(room.code);
    for (const id of ids) {
      const c = clients.get(Number(id));
      if (c && c.code === room.code) { c.code = null; send(c, { t: 'kicked', reason }); send(c, { t: 'left' }); }
    }
    scheduleLobby();
  }

  let lobbyTimer = null;
  function scheduleLobby() {
    if (lobbyTimer) return;
    lobbyTimer = setTimeout(() => {
      lobbyTimer = null;
      const tables = [...rooms.values()].filter((r) => !r.priv && !r.solo).map((r) => ({ ...r.room.summary(), owner: r.ownerName }));
      for (const c of clients.values()) if (!c.code) send(c, { t: 'lobby', tables });
    }, 250);
  }

  function pushState(room) {
    for (const id of room.humanIds()) {
      const c = clients.get(Number(id));
      if (c && c.code === room.code) send(c, { t: 'state', view: room.view(id) });
    }
    scheduleLobby();
  }

  function newCode() {
    const letters = 'ABCDEFGHJKMNPQRSTUVWXYZ';
    for (;;) {
      let code = '';
      for (let i = 0; i < 4; i++) code += letters[Math.floor(Math.random() * letters.length)];
      if (!rooms.has(code)) return code;
    }
  }

  function onHandEnd(room) {
    const g = room.game;
    const res = g.result;
    if (!res) return;
    g.seats.forEach((p, i) => {
      if (!p || p.isBot || !p.inHand) return;
      const uid = Number(p.id);
      const hand = res.hands[i];
      let pot = 0;
      if (res.winners.includes(i)) for (const pt of res.pots) if (pt.winners.includes(i)) pot += pt.amount;
      try {
        db.recordHand(uid, { delta: p.stack - p.startStack, won: res.winners.includes(i), pot, handName: hand ? hand.name : null, score: hand ? hand.score : -1 });
        if (!p.cashed) db.syncSeat(uid, room.chipsOf(p));
      } catch (e) { console.error('onHandEnd', e); }
    });
  }

  function createRoom(client, o, solo) {
    const bb = int(o.bb, 2, 100000, 20);
    const sb = Math.max(1, Math.floor(bb / 2));
    const maxSeats = int(o.maxSeats, 2, 9, 6);
    const code = newCode();
    const speed = solo ? Math.max(0.2, Math.min(1, Number(o.speed) || 1)) : 1;
    const room = new Room({
      code, name: solo ? 'Table solo' : (clean(o.name, 24) || `Table de ${client.name}`), sb, bb, maxSeats, speed,
      actionTime: solo ? 0 : ([15, 25, 40, 60].includes(Number(o.actionTime)) ? Number(o.actionTime) : 25),
      handDelay: solo ? 4000 : 5000, botStack: int(o.buyin, bb * 20, bb * 1000, bb * 100),
      onUpdate: pushState,
      onHandEnd,
      onLeave: (id, stack) => {
        const uid = Number(id);
        try { db.closeSeat(uid, stack); } catch (e) { console.error('closeSeat', e); }
        pushBalance(uid);
      },
      onEmpty: (r) => {
        const entry = rooms.get(r.code);
        if (!entry) return;
        clearTimeout(entry.cleanup);
        const kill = () => {
          if (r.humans().filter((p) => !p.cashed).length === 0 && r.watchers.size === 0) { r.destroy(); rooms.delete(r.code); scheduleLobby(); }
        };
        if (entry.solo) kill(); else entry.cleanup = setTimeout(kill, 30000);
      },
    });
    const entry = { room, owner: client.id, ownerName: client.name, priv: solo || !!o.priv, solo, cleanup: null };
    rooms.set(code, entry);
    return entry;
  }

  function leaveCurrent(client) {
    if (!client.code) return;
    const entry = rooms.get(client.code);
    client.code = null;
    if (entry) entry.room.leave(String(client.id));
    scheduleLobby();
  }

  const dbMsg = (e) => ({
    INSUFFICIENT: 'Solde insuffisant.', ALREADY_SEATED: 'Tu es déjà assis à une table.', BAD_AMOUNT: 'Montant invalide.',
    NOT_SEATED: 'Tu n’es assis à aucune table.', TOO_BIG: 'Solde trop élevé.',
  }[e && e.message] || 'Erreur interne.');

  // Ouvre un siège : débite le solde et enregistre les jetons « à la table ». Renvoie null ou un message d'erreur.
  function takeSeat(client, entry, buyin) {
    const bb = entry.room.game.bb;
    if (buyin < bb * 20) return `Le buy-in minimum est ${bb * 20}.`;
    if (buyin > bb * 1000) return `Le buy-in maximum est ${bb * 1000}.`;
    try { db.openSeat(client.id, entry.room.code, buyin); } catch (e) { return dbMsg(e); }
    const res = entry.room.join({ id: String(client.id), name: client.name, stack: buyin });
    if (!res.ok) { db.closeSeat(client.id, buyin, 'Annulation'); pushBalance(client.id); return res.error; }
    db.bumpSessions(client.id);
    client.code = entry.room.code;
    pushBalance(client.id);
    return null;
  }

  function handle(client, m) {
    const e = (msg) => send(client, { t: 'error', msg });
    switch (m.t) {
      case 'lobby': scheduleLobby(); return;
      case 'info': {
        const r = rooms.get(clean(m.code, 4).toUpperCase());
        send(client, { t: 'info', table: r ? r.room.summary() : null });
        return;
      }
      case 'create': {
        if (client.code) return e('Quitte d’abord ta table actuelle.');
        if (rooms.size >= cfg.maxRooms) return e('Le serveur est plein, réessaie plus tard.');
        if (!limiter.hit(`create:${client.id}`, 8, 60000)) return e('Trop de créations de tables.');
        const solo = !!m.solo;
        const maxSeats = solo ? int(m.bots, 1, 8, 5) + 1 : int(m.maxSeats, 2, 9, 6);
        const nb = solo ? maxSeats - 1 : int(m.bots, 0, maxSeats - 1, 0);
        const entry = createRoom(client, { ...m, maxSeats }, solo);
        const err = takeSeat(client, entry, int(m.buyin, 1, 1e12, 0));
        if (err) { entry.room.destroy(); rooms.delete(entry.room.code); return e(err); }
        send(client, { t: 'joined', code: entry.room.code, owner: true, solo });
        const lv = LEVELS.includes(m.botLevel) ? m.botLevel : 'intermediate';
        for (let i = 0; i < nb; i++) entry.room.addBot(lv);
        entry.room.start();
        scheduleLobby();
        return;
      }
      case 'join': case 'spectate': {
        if (client.code) return e('Quitte d’abord ta table actuelle.');
        const entry = rooms.get(clean(m.code, 4).toUpperCase());
        if (!entry || (entry.solo && entry.owner !== client.id && client.role !== 'admin')) return e('Table introuvable.');
        if (m.t === 'join') {
          const err = takeSeat(client, entry, int(m.buyin, 1, 1e12, 0));
          if (err) return e(err);
          send(client, { t: 'joined', code: entry.room.code, owner: entry.owner === client.id });
        } else {
          client.code = entry.room.code;
          entry.room.watch(String(client.id));
          send(client, { t: 'joined', code: entry.room.code, spectator: true, owner: false });
        }
        pushState(entry.room);
        return;
      }
      case 'leave': leaveCurrent(client); send(client, { t: 'left' }); return;
      case 'action': {
        const entry = rooms.get(client.code);
        if (!entry || !m.a || typeof m.a !== 'object') return;
        const res = entry.room.handleAction(String(client.id), { type: clean(m.a.type, 10), amount: Number(m.a.amount) });
        if (!res.ok) e(res.error);
        return;
      }
      case 'rebuy': {
        const entry = rooms.get(client.code);
        if (!entry) return;
        const room = entry.room;
        const seat = room.game.seats[room.seatOf(String(client.id))];
        if (!seat) return e('Tu n’es pas assis.');
        const bb = room.game.bb;
        const amount = int(m.amount, 1, bb * 1000, 0);
        if (amount <= 0) return e('Montant invalide.');
        if (room.chipsOf(seat) + amount > bb * 1000) return e(`Tapis maximum : ${bb * 1000}.`);
        try { db.rebuySeat(client.id, amount); } catch (er) { return e(dbMsg(er)); }
        const r = room.rebuy(String(client.id), amount);
        if (!r.ok) { // annule la recave : on rend le montant et on resynchronise l'escrow
          db.adjust(client.id, amount, 'refund', 'Recave annulée');
          db.syncSeat(client.id, room.chipsOf(seat));
          pushBalance(client.id);
          return e(r.error);
        }
        pushBalance(client.id);
        return;
      }
      case 'sitin': { const en = rooms.get(client.code); if (en) en.room.sitIn(String(client.id)); return; }
      case 'addbot': {
        const en = rooms.get(client.code);
        if (!en || (en.owner !== client.id && client.role !== 'admin')) return e('Seul le créateur de la table peut ajouter des robots.');
        const r = en.room.addBot(LEVELS.includes(m.level) ? m.level : 'intermediate');
        if (!r.ok) e(r.error);
        return;
      }
      case 'rmbot': {
        const en = rooms.get(client.code);
        if (!en || (en.owner !== client.id && client.role !== 'admin')) return;
        en.room.removeBot(int(m.seat, 0, 8, -1));
        return;
      }
      default:
    }
  }

  // ---------- serveur HTTP + WebSocket ----------
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname.startsWith('/api/')) {
      handleApi(req, res, url).catch((err) => {
        const status = err.status || 500;
        if (status === 500) console.error('API', err);
        if (status === 413) res.setHeader('Connection', 'close');
        if (!res.headersSent) fail(res, status, status === 500 ? 'Erreur interne.' : status === 413 ? 'Requête trop grande.' : status === 415 ? 'Type de contenu invalide.' : 'Requête invalide.');
      });
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
    serveStatic(req, res);
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;

  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  const perIp = new Map();

  server.on('upgrade', (req, socket, head) => {
    const reject = (code, text) => { socket.write(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\n\r\n`); socket.destroy(); };
    if (new URL(req.url, 'http://x').pathname !== '/ws') return reject(404, 'Not Found');
    if (!originOk(req)) return reject(403, 'Forbidden');
    const user = authUser(req);
    if (!user) return reject(401, 'Unauthorized');
    const ip = ipOf(req);
    if ((perIp.get(ip) || 0) >= 20) return reject(429, 'Too Many Requests');
    wss.handleUpgrade(req, socket, head, (ws) => onConnection(ws, req, user, ip));
  });

  function onConnection(ws, req, user, ip) {
    perIp.set(ip, (perIp.get(ip) || 0) + 1);
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
    let client = clients.get(user.id);
    if (client) {
      clearTimeout(client.graceTimer);
      const old = client.ws;
      client.ws = ws;
      if (old && old !== ws) { try { old.send(JSON.stringify({ t: 'kicked', reason: 'Session ouverte dans un autre onglet : recharge cette page pour reprendre ici.', close: true })); old.close(); } catch { /* fermé */ } }
    } else {
      client = { id: user.id, name: user.username, role: user.role, ws, code: null, graceTimer: null };
      clients.set(user.id, client);
    }
    client.name = user.username; client.role = user.role;
    let tokens = 25;
    let last = Date.now();

    const resumed = !!(client.code && rooms.has(client.code));
    grantDaily(user.id);
    send(client, { t: 'welcome', resumed, user: userPayload(db.user(user.id)) });
    if (resumed) {
      const en = rooms.get(client.code);
      send(client, { t: 'joined', code: client.code, owner: en.owner === client.id, solo: en.solo, resumed: true });
      send(client, { t: 'state', view: en.room.view(String(client.id)) });
      en.room.sitIn(String(client.id));
    } else { client.code = null; scheduleLobby(); }

    ws.on('message', (raw) => {
      const now = Date.now();
      tokens = Math.min(25, tokens + ((now - last) / 1000) * 12);
      last = now;
      if (--tokens < 0) return;
      if (client.ws !== ws) return;
      let m;
      try { m = JSON.parse(raw.toString()); } catch { return; }
      if (!m || typeof m !== 'object' || typeof m.t !== 'string') return;
      try { handle(client, m); } catch (err) { console.error('WS', err); send(client, { t: 'error', msg: 'Erreur interne.' }); }
    });
    ws.on('close', () => {
      perIp.set(ip, Math.max(0, (perIp.get(ip) || 1) - 1));
      if (client.ws !== ws) return;
      // délai de grâce pour recharger la page / reconnecter ; le minuteur d'action couche le joueur entre-temps
      client.graceTimer = setTimeout(() => { leaveCurrent(client); clients.delete(client.id); }, 60000);
    });
    ws.on('error', () => {});
  }

  // ---------- tâches périodiques ----------
  const timers = [];
  timers.push(setInterval(() => { for (const id of clients.keys()) grantDaily(id); }, 60000));
  // Battement de cœur : détecte les connexions mortes (box, proxy) pour ne pas garder des sièges fantômes
  timers.push(setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.isAlive === false) { ws.terminate(); continue; }
      ws.isAlive = false;
      try { ws.ping(); } catch { /* fermé */ }
    }
  }, 30000));
  timers.push(setInterval(() => { db.purgeSessions(); limiter.sweep(); }, 3600000));
  for (const t of timers) t.unref();

  // ---------- compte administrateur ----------
  let adminInfo = null;
  async function ensureAdmin() {
    if (db.countAdmins() > 0) return;
    const pw = cfg.adminPassword || randomPassword(16);
    const hash = await hashPassword(pw);
    const existing = db.userByName('admin');
    if (existing) db.run("UPDATE users SET role='admin', pass_hash=?, must_change_pw=1 WHERE id=?", hash, existing.id);
    else db.createUser({ username: 'admin', passHash: hash, balance: 100000, role: 'admin', mustChange: 1 });
    adminInfo = { username: 'admin', password: pw, generated: !cfg.adminPassword };
    log('\n  ★ Compte administrateur créé');
    log('    identifiant : admin');
    if (adminInfo.generated) {
      log(`    mot de passe : ${pw}   (à changer à la première connexion)`);
      try {
        fs.mkdirSync(cfg.dataDir, { recursive: true });
        fs.writeFileSync(path.join(cfg.dataDir, 'admin-initial-password.txt'), `admin / ${pw}\n(à changer à la première connexion ; supprime ce fichier ensuite)\n`, { mode: 0o600 });
      } catch { /* non bloquant */ }
    } else log('    mot de passe : celui de ADMIN_PASSWORD (à changer à la première connexion)');
  }
  await ensureAdmin();

  // ---------- arrêt propre ----------
  async function close() {
    for (const t of timers) clearInterval(t);
    for (const e of [...rooms.values()]) { try { e.room.closeAll(); } catch (err) { console.error(err); } }
    rooms.clear();
    for (const c of clients.values()) { clearTimeout(c.graceTimer); try { c.ws.terminate(); } catch { /* fermé */ } }
    clients.clear();
    await new Promise((r) => { server.close(() => r()); server.closeAllConnections?.(); });
    db.refundAllSeats();
    db.close();
  }

  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(cfg.port, cfg.host, resolve); });
  const port = server.address().port;
  return { server, db, cfg, port, close, adminInfo, clients, rooms, today };
}
