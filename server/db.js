// Base de données SQLite (module intégré à Node : node:sqlite, rien à compiler sur Raspberry).
// L'argent est toujours en entiers. Les mouvements passent par des transactions et sont journalisés.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export const MAX_BALANCE = 1e12;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    pass_hash TEXT NOT NULL,
    balance INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0),
    role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin')),
    banned INTEGER NOT NULL DEFAULT 0,
    ban_reason TEXT,
    must_change_pw INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    last_login INTEGER,
    last_daily TEXT,
    hands INTEGER NOT NULL DEFAULT 0,
    wins INTEGER NOT NULL DEFAULT 0,
    net INTEGER NOT NULL DEFAULT 0,
    biggest_pot INTEGER NOT NULL DEFAULT 0,
    best_hand TEXT,
    best_score INTEGER NOT NULL DEFAULT -1,
    sessions INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    ip TEXT
  )`,
  // jetons d'un joueur actuellement assis à une table (rendus au départ ou au redémarrage du serveur)
  `CREATE TABLE IF NOT EXISTS escrow (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    room_code TEXT,
    amount INTEGER NOT NULL CHECK (amount >= 0)
  )`,
  `CREATE TABLE IF NOT EXISTS ledger (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    delta INTEGER NOT NULL,
    balance_after INTEGER,
    type TEXT NOT NULL,
    note TEXT,
    actor_id INTEGER,
    ts INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS ledger_user ON ledger(user_id, ts)`,
  `CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id)`,
];

export class Db {
  constructor(file) {
    if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
    this.file = file;
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;');
    this.cache = new Map();
    this._tx = 0;
    for (const sql of SCHEMA) this.db.exec(sql);
    this.db.exec('PRAGMA user_version = 1');
  }

  _s(sql) {
    let s = this.cache.get(sql);
    if (!s) { s = this.db.prepare(sql); this.cache.set(sql, s); }
    return s;
  }
  run(sql, ...p) { return this._s(sql).run(...p); }
  get(sql, ...p) { return this._s(sql).get(...p); }
  all(sql, ...p) { return this._s(sql).all(...p); }

  // Transaction (imbriquable : seule la plus externe valide/annule).
  tx(fn) {
    if (this._tx > 0) return fn();
    this.db.exec('BEGIN IMMEDIATE');
    this._tx = 1;
    try {
      const r = fn();
      this.db.exec('COMMIT');
      return r;
    } catch (e) {
      try { this.db.exec('ROLLBACK'); } catch { /* déjà annulée */ }
      throw e;
    } finally { this._tx = 0; }
  }

  close() { try { this.db.close(); } catch { /* déjà fermée */ } }

  // ---------- utilisateurs ----------
  user(id) { return this.get('SELECT * FROM users WHERE id = ?', id); }
  userByName(name) { return this.get('SELECT * FROM users WHERE username = ?', name); }
  countAdmins() { return this.get("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").n; }

  createUser({ username, passHash, balance = 0, role = 'user', mustChange = 0 }) {
    return this.tx(() => {
      const r = this.run('INSERT INTO users (username, pass_hash, balance, role, created_at, must_change_pw) VALUES (?,?,?,?,?,?)',
        username, passHash, 0, role, Date.now(), mustChange);
      const id = Number(r.lastInsertRowid);
      if (balance > 0) this.adjust(id, balance, 'signup', 'Bonus de bienvenue');
      return id;
    });
  }

  ledgerAdd(userId, delta, balanceAfter, type, note = null, actorId = null) {
    this.run('INSERT INTO ledger (user_id, delta, balance_after, type, note, actor_id, ts) VALUES (?,?,?,?,?,?,?)',
      userId, delta, balanceAfter, type, note ? String(note).slice(0, 200) : null, actorId, Date.now());
  }

  // Modifie le solde (refuse de passer sous 0 ou au-dessus du plafond). Renvoie le nouveau solde.
  adjust(userId, delta, type, note = null, actorId = null) {
    if (!Number.isSafeInteger(delta)) throw new Error('BAD_AMOUNT');
    return this.tx(() => {
      const u = this.user(userId);
      if (!u) throw new Error('NO_USER');
      const nb = u.balance + delta;
      if (nb < 0) throw new Error('INSUFFICIENT');
      if (nb > MAX_BALANCE) throw new Error('TOO_BIG');
      this.run('UPDATE users SET balance = ? WHERE id = ?', nb, userId);
      this.ledgerAdd(userId, delta, nb, type, note, actorId);
      return nb;
    });
  }

  setBalance(userId, value, actorId, note) {
    if (!Number.isSafeInteger(value) || value < 0 || value > MAX_BALANCE) throw new Error('BAD_AMOUNT');
    return this.tx(() => {
      const u = this.user(userId);
      if (!u) throw new Error('NO_USER');
      return this.adjust(userId, value - u.balance, 'admin_set', note, actorId);
    });
  }

  // Bonus quotidien : une fois par jour calendaire (date au format AAAA-MM-JJ dans le fuseau configuré).
  grantDaily(userId, today, amount) {
    return this.tx(() => {
      const u = this.user(userId);
      if (!u || u.banned || u.last_daily === today || amount <= 0) return null;
      this.run('UPDATE users SET last_daily = ? WHERE id = ?', today, userId);
      return this.adjust(userId, amount, 'daily', `Bonus quotidien ${today}`);
    });
  }

  touchLogin(userId) { this.run('UPDATE users SET last_login = ? WHERE id = ?', Date.now(), userId); }

  recordHand(userId, { delta, won, pot, handName, score }) {
    this.run(
      `UPDATE users SET hands = hands + 1, wins = wins + ?, net = net + ?, biggest_pot = MAX(biggest_pot, ?),
        best_hand = CASE WHEN ? > best_score THEN ? ELSE best_hand END, best_score = MAX(best_score, ?) WHERE id = ?`,
      won ? 1 : 0, delta, won ? pot : 0, won && handName ? score : -2, handName, won && handName ? score : -1, userId);
  }
  bumpSessions(userId) { this.run('UPDATE users SET sessions = sessions + 1 WHERE id = ?', userId); }

  listUsers() {
    return this.all(`SELECT u.id, u.username, u.balance, u.role, u.banned, u.ban_reason, u.created_at, u.last_login,
        u.hands, u.net, e.amount AS on_table, e.room_code
      FROM users u LEFT JOIN escrow e ON e.user_id = u.id ORDER BY u.username COLLATE NOCASE`);
  }

  ledger(userId, limit = 100) {
    const n = Math.max(1, Math.min(500, Math.floor(limit) || 100));
    if (userId) {
      return this.all(`SELECT l.*, u.username FROM ledger l LEFT JOIN users u ON u.id = l.user_id WHERE l.user_id = ? ORDER BY l.id DESC LIMIT ${n}`, userId);
    }
    return this.all(`SELECT l.*, u.username FROM ledger l LEFT JOIN users u ON u.id = l.user_id ORDER BY l.id DESC LIMIT ${n}`);
  }

  // ---------- sessions web ----------
  createSession(userId, tokenHash, ttlMs, ip) {
    const now = Date.now();
    this.run('INSERT INTO sessions (token_hash, user_id, created_at, expires_at, ip) VALUES (?,?,?,?,?)', tokenHash, userId, now, now + ttlMs, ip || null);
  }
  sessionUser(tokenHash) {
    return this.get(`SELECT u.*, s.expires_at AS s_exp FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.expires_at > ?`, tokenHash, Date.now());
  }
  deleteSession(tokenHash) { this.run('DELETE FROM sessions WHERE token_hash = ?', tokenHash); }
  deleteUserSessions(userId) { this.run('DELETE FROM sessions WHERE user_id = ?', userId); }
  purgeSessions() { this.run('DELETE FROM sessions WHERE expires_at <= ?', Date.now()); }

  // ---------- argent « à la table » (escrow) ----------
  seatOf(userId) { return this.get('SELECT * FROM escrow WHERE user_id = ?', userId); }

  openSeat(userId, roomCode, amount) {
    if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('BAD_AMOUNT');
    return this.tx(() => {
      if (this.seatOf(userId)) throw new Error('ALREADY_SEATED');
      const bal = this.adjust(userId, -amount, 'buyin', `Table ${roomCode}`);
      this.run('INSERT INTO escrow (user_id, room_code, amount) VALUES (?,?,?)', userId, roomCode, amount);
      return bal;
    });
  }
  rebuySeat(userId, amount) {
    if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('BAD_AMOUNT');
    return this.tx(() => {
      const e = this.seatOf(userId);
      if (!e) throw new Error('NOT_SEATED');
      const bal = this.adjust(userId, -amount, 'rebuy', `Table ${e.room_code}`);
      this.run('UPDATE escrow SET amount = amount + ? WHERE user_id = ?', amount, userId);
      return bal;
    });
  }
  syncSeat(userId, amount) {
    this.run('UPDATE escrow SET amount = ? WHERE user_id = ?', Math.max(0, Math.floor(amount)), userId);
  }
  // Rend les jetons de la table au solde. Renvoie le nouveau solde (ou null si rien à rendre).
  closeSeat(userId, stack, note = 'Départ de la table') {
    return this.tx(() => {
      const e = this.seatOf(userId);
      if (!e) return null;
      this.run('DELETE FROM escrow WHERE user_id = ?', userId);
      const amount = Number.isSafeInteger(stack) && stack >= 0 ? stack : e.amount;
      return this.adjust(userId, amount, 'cashout', `${note} (${e.room_code})`);
    });
  }
  // Au démarrage / à l'arrêt : toutes les tables sont perdues, on rend les jetons sur la base de la dernière main terminée.
  refundAllSeats() {
    return this.tx(() => {
      const rows = this.all('SELECT * FROM escrow');
      for (const e of rows) this.closeSeat(e.user_id, e.amount, 'Remboursement (redémarrage)');
      return rows.length;
    });
  }

  // Sauvegarde cohérente à chaud.
  backupTo(file) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (fs.existsSync(file)) fs.unlinkSync(file);
    this.db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  }
}
