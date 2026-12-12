// Application : comptes, navigation, menu, solo, lobby multijoueur, statistiques.
import { $, $$, el, fmt, toast, confirmBox, modal } from './ui.js';
import { store } from './store.js';
import { NetSession, net } from './session.js';
import { TableView } from './table.js';
import { renderLearn } from './learn.js';
import { renderAdmin } from './admin.js';

// Dans l'application Android, la fenêtre gère déjà les zones système : on neutralise les marges de sécurité CSS.
if (/PokerTrainingApp/.test(navigator.userAgent)) document.documentElement.classList.add('in-app');

const views = ['auth', 'home', 'solo', 'lobby', 'table', 'learn', 'stats', 'admin'];
let user = null; // profil renvoyé par le serveur (solde, stats…)
let session = null;
let table = null;
let lobbyTables = [];
let lastNetView = null;
let tableCfg = { buyin: 0 };

const closeModal = () => $('#modal').classList.add('hidden');
const BLINDS = [[10, 20], [25, 50], [50, 100], [100, 200], [500, 1000]];
const LEVELS = [['beginner', '🙂 Débutant — fait des erreurs, se couche peu'], ['intermediate', '🤔 Intermédiaire — joue correctement'], ['advanced', '😎 Avancé — solide mais battable'], ['mixed', '🎲 Mixte — niveaux variés']];

// ---------------------------------------------------------------- API
export async function api(path, method = 'GET', body) {
  try {
    const r = await fetch(path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined, credentials: 'same-origin' });
    let data = null;
    try { data = await r.json(); } catch { /* pas de JSON */ }
    return { ok: r.ok, status: r.status, data: data || {} };
  } catch { return { ok: false, status: 0, data: { error: 'Serveur injoignable.' } }; }
}

// ---------------------------------------------------------------- navigation
function show(name) {
  document.body.classList.toggle('in-table', name === 'table');
  for (const v of views) $(`#view-${v}`).classList.toggle('hidden', v !== name);
  $$('nav a').forEach((a) => a.classList.toggle('on', a.getAttribute('href').startsWith(`#/${name}`)));
  window.scrollTo(0, 0);
}

async function route() {
  if (!user) { show('auth'); return; }
  const hash = location.hash || '#/';
  const m = hash.match(/^#join=([A-Za-z]{4})$/);
  if (m) { history.replaceState(null, '', '#/lobby'); showLobby(); setTimeout(() => askJoinByCode(m[1].toUpperCase()), 400); return; }
  const [, page = '', sub] = hash.match(/^#\/([a-z]*)\/?([a-z]*)/) || [];
  if (session && page !== 'table') {
    const ok = await confirmBox('Quitter la table ? Tes jetons restants te seront rendus.', 'Quitter', 'Rester');
    if (!ok) { location.hash = '#/table'; return; }
    leaveTable(true);
  }
  switch (page) {
    case 'solo': show('solo'); renderSolo(); break;
    case 'lobby': showLobby(); break;
    case 'learn': show('learn'); renderLearn($('#view-learn'), sub || 'regles'); break;
    case 'stats': show('stats'); await refreshUser(); renderStats(); break;
    case 'admin':
      if (user.role !== 'admin') { location.hash = '#/'; break; }
      show('admin'); renderAdmin($('#view-admin'), { api, me: user }); break;
    case 'table': if (session) show('table'); else location.hash = '#/'; break;
    default: show('home'); renderHome();
  }
}

// ---------------------------------------------------------------- compte / en-tête
function setUser(u) {
  user = u;
  updateHeader();
}
async function refreshUser() {
  const r = await api('/api/me');
  if (r.ok) setUser(r.data.user);
}
function updateHeader() {
  const logged = !!user;
  $('#nav-main').hidden = !logged;
  $('#bank-box').hidden = !logged;
  if (!logged) return;
  $('#bankroll').textContent = fmt(user.balance);
  $('#bank-amt').title = user.onTable ? `Solde disponible. ${fmt(user.onTable)} jetons sont à ta table.` : 'Solde disponible (argent fictif)';
  $('#user-name').textContent = user.username;
  $('#nav-admin').hidden = user.role !== 'admin';
  $('#btn-sound').textContent = store.sound ? '🔊' : '🔇';
}

function renderAuth(mode = 'login') {
  const root = $('#view-auth');
  const isReg = mode === 'register';
  const err = el('div', { class: 'form-err', role: 'alert' });
  const form = el('form', { class: 'card-form auth-form', onsubmit: async (e) => {
    e.preventDefault();
    err.textContent = '';
    const body = { username: $('#au-name').value.trim(), password: $('#au-pw').value };
    if (isReg) {
      if (body.password !== $('#au-pw2').value) { err.textContent = 'Les mots de passe ne correspondent pas.'; return; }
      const code = $('#au-code') && $('#au-code').value.trim();
      if (code) body.code = code;
    }
    const btn = $('button[type=submit]', form);
    btn.disabled = true;
    const r = await api(isReg ? '/api/register' : '/api/login', 'POST', body);
    btn.disabled = false;
    if (!r.ok) { err.textContent = r.data.error || 'Erreur.'; return; }
    await enter(r.data.user, isReg);
  } },
  field('Pseudo', el('input', { id: 'au-name', maxlength: 16, autocomplete: 'username', required: true, placeholder: '3 à 16 caractères' })),
  field('Mot de passe', el('input', { id: 'au-pw', type: 'password', autocomplete: isReg ? 'new-password' : 'current-password', required: true, minlength: 8, maxlength: 128 })),
  isReg ? field('Confirme le mot de passe', el('input', { id: 'au-pw2', type: 'password', autocomplete: 'new-password', required: true })) : '',
  isReg ? field('Code d’invitation (si demandé)', el('input', { id: 'au-code', maxlength: 64, autocomplete: 'off' })) : '',
  err,
  el('button', { class: 'btn primary big', type: 'submit', text: isReg ? 'Créer mon compte' : 'Se connecter' }),
  isReg ? el('p', { class: 'muted small', text: 'À l’inscription tu reçois 10 000 jetons fictifs, puis un bonus chaque jour pour pouvoir toujours rejouer.' }) : '');
  root.replaceChildren(
    el('div', { class: 'hero' }, el('div', { class: 'suits', 'aria-hidden': 'true' }, el('i', { class: 'suit spade' }), el('i', { class: 'suit heart' }), el('i', { class: 'suit diamond' }), el('i', { class: 'suit club' })), el('h1', {}, 'Poker', el('span', { class: 'accent', text: ' Training' })), el('p', { text: 'Connecte-toi pour jouer. Ton argent fictif est conservé d’une partie à l’autre.' })),
    el('div', { class: 'subtabs center-tabs' },
      el('a', { href: '#', class: isReg ? '' : 'on', text: 'Connexion', onclick: (e) => { e.preventDefault(); renderAuth('login'); } }),
      el('a', { href: '#', class: isReg ? 'on' : '', text: 'Inscription', onclick: (e) => { e.preventDefault(); renderAuth('register'); } })),
    el('div', { class: 'auth-wrap' }, form));
  $('#au-name').focus();
}

// Appelé après connexion / inscription réussie
async function enter(u, justRegistered = false) {
  setUser(u);
  net.noRetry = false;
  net.connect();
  history.replaceState(null, '', location.hash && location.hash !== '#' ? location.hash : '#/');
  if (u.mustChange) { await forcePasswordChange(); }
  if (justRegistered) toast(`Bienvenue ! Tu as ${fmt(u.balance)} jetons.`, 'ok');
  route();
}

function forcePasswordChange() {
  return new Promise((resolve) => {
    const err = el('div', { class: 'form-err' });
    const old = el('input', { type: 'password', autocomplete: 'current-password', placeholder: 'Mot de passe actuel' });
    const n1 = el('input', { type: 'password', autocomplete: 'new-password', placeholder: 'Nouveau mot de passe (8 caractères min.)' });
    const n2 = el('input', { type: 'password', autocomplete: 'new-password', placeholder: 'Confirme le nouveau mot de passe' });
    modal([el('h3', { text: 'Change ton mot de passe' }), el('p', { class: 'muted', text: 'Ton mot de passe est temporaire : choisis-en un nouveau pour continuer.' }),
      old, n1, n2, err,
      el('button', { class: 'btn primary', text: 'Enregistrer', onclick: async () => {
        if (n1.value !== n2.value) { err.textContent = 'Les mots de passe ne correspondent pas.'; return; }
        const r = await api('/api/password', 'POST', { old: old.value, new: n1.value });
        if (!r.ok) { err.textContent = r.data.error || 'Erreur.'; return; }
        setUser(r.data.user); closeModal(); toast('Mot de passe modifié.', 'ok'); resolve();
      } })]);
  });
}

function changePasswordDialog() {
  const err = el('div', { class: 'form-err' });
  const old = el('input', { type: 'password', autocomplete: 'current-password', placeholder: 'Mot de passe actuel' });
  const n1 = el('input', { type: 'password', autocomplete: 'new-password', placeholder: 'Nouveau mot de passe' });
  modal([el('h3', { text: 'Changer de mot de passe' }), old, n1, err,
    el('div', { class: 'row end' }, el('button', { class: 'btn ghost', text: 'Annuler', onclick: closeModal }),
      el('button', { class: 'btn primary', text: 'Enregistrer', onclick: async () => {
        const r = await api('/api/password', 'POST', { old: old.value, new: n1.value });
        if (!r.ok) { err.textContent = r.data.error || 'Erreur.'; return; }
        setUser(r.data.user); closeModal(); toast('Mot de passe modifié.', 'ok');
      } }))]);
}

async function logout() {
  if (session) { const ok = await confirmBox('Quitter la table et te déconnecter ?', 'Se déconnecter', 'Rester'); if (!ok) return; leaveTable(true); }
  net.noRetry = true; net.disconnect();
  await api('/api/logout', 'POST', {});
  user = null; lobbyTables = [];
  updateHeader();
  history.replaceState(null, '', '#/');
  renderAuth('login'); show('auth');
}

// ---------------------------------------------------------------- accueil
function renderHome() {
  const card = (href, icon, title, text) => el('a', { class: 'home-card', href }, el('div', { class: 'hc-i', text: icon }), el('h3', { text: title }), el('p', { text }));
  const bonus = user.daily.claimedToday ? `Bonus du jour reçu. Prochain bonus demain : +${fmt(user.daily.amount)}.` : `Bonus quotidien : +${fmt(user.daily.amount)} chaque jour.`;
  $('#view-home').replaceChildren(
    el('div', { class: 'hero' },
      el('div', { class: 'suits', 'aria-hidden': 'true' }, el('i', { class: 'suit spade' }), el('i', { class: 'suit heart' }), el('i', { class: 'suit diamond' }), el('i', { class: 'suit club' })),
      el('h1', {}, 'Salut ', el('span', { class: 'accent', text: user.username }), ' !'),
      el('p', { text: 'Texas Hold’em No-Limit avec de l’argent fictif. Affronte des robots de différents niveaux, joue avec des amis, et progresse grâce au coach intégré.' }),
      el('p', { class: 'bonus', text: `💰 ${bonus}` })),
    el('div', { class: 'home-grid' },
      card('#/solo', '🤖', 'Jouer contre des robots', 'Choisis ta table, tes blinds et la difficulté. Idéal pour s’entraîner.'),
      card('#/lobby', '👥', 'Multijoueur', 'Crée une table, invite tes amis avec un lien, complète avec des robots.'),
      card('#/learn/regles', '📖', 'Apprendre', 'Règles complètes, classement des mains, astuces, mains de départ et quiz.'),
      card('#/stats', '📊', 'Mon compte', 'Solde, mains jouées, gains, plus gros pot.')),
    el('p', { class: 'muted center', text: 'Argent fictif uniquement — aucun gain réel, aucun paiement.' }),
  );
}

// ---------------------------------------------------------------- formulaires
function field(label, control, hint) {
  return el('label', { class: 'field' }, el('span', { text: label }), control, hint ? el('small', { class: 'muted', text: hint }) : '');
}
const select = (id, opts, def) => el('select', { id }, ...opts.map(([v, t]) => el('option', { value: v, text: t, selected: String(v) === String(def) })));

function buyinOptions(bb) {
  const opts = [50, 100, 200].map((k) => k * bb).filter((x) => x <= user.balance);
  if (!opts.length && user.balance >= bb * 20) opts.push(Math.floor(user.balance / bb) * bb);
  return opts;
}
function fillBuyin(sel, bb) {
  const opts = buyinOptions(bb);
  sel.replaceChildren(...(opts.length
    ? opts.map((x) => el('option', { value: x, text: `${x / bb} BB — ${fmt(x)} jetons`, selected: x === bb * 100 || (opts.length === 1) }))
    : [el('option', { value: '', text: 'Solde insuffisant', disabled: true })]));
  if (opts.includes(bb * 100)) sel.value = String(bb * 100);
}

// ---------------------------------------------------------------- solo (table privée sur le serveur)
function renderSolo() {
  const root = $('#view-solo');
  const bbOpts = BLINDS.map(([s, b]) => [b, `${fmt(s)} / ${fmt(b)}`]);
  const buyinSel = el('select', { id: 'so-buyin' });
  root.replaceChildren(
    el('h1', { text: 'Jouer contre des robots' }),
    el('form', { class: 'card-form', onsubmit: (e) => { e.preventDefault(); startSolo(); } },
      field('Nombre de robots', select('so-bots', [1, 2, 3, 4, 5, 6, 7, 8].map((n) => [n, `${n} robot${n > 1 ? 's' : ''} (table de ${n + 1})`]), 5)),
      field('Blinds (petite / grosse)', select('so-bb', bbOpts, 20)),
      field('Ton tapis de départ (buy-in)', buyinSel, 'Déduit de ton solde et rendu quand tu quittes la table.'),
      field('Difficulté des robots', select('so-level', LEVELS, 'intermediate')),
      field('Vitesse de jeu', select('so-speed', [[1, 'Normale'], [0.5, 'Rapide'], [0.2, 'Très rapide']], 1)),
      el('div', { class: 'row' }, el('button', { class: 'btn primary big', type: 'submit', text: 'Démarrer la partie ▶' }),
        el('span', { class: 'muted', id: 'so-bal', text: `Solde : ${fmt(user.balance)}` }))),
  );
  const refresh = () => fillBuyin(buyinSel, Number($('#so-bb').value));
  $('#so-bb').addEventListener('change', refresh);
  refresh();
}

function startSolo() {
  if (session) return;
  const bb = Number($('#so-bb').value);
  const buyin = Number($('#so-buyin').value);
  if (!buyin) { toast('Solde insuffisant pour cette table. Choisis des blinds plus petites ou reviens demain pour ton bonus.', 'err'); return; }
  tableCfg = { buyin };
  net.send({ t: 'create', solo: true, bots: Number($('#so-bots').value), botLevel: $('#so-level').value, bb, buyin, speed: Number($('#so-speed').value) });
}

// ---------------------------------------------------------------- table (commun)
function openTable(s) {
  session = s;
  const root = $('#view-table');
  root.replaceChildren();
  table = new TableView(root, s, { onLeave: () => leaveTable(), onNeedRebuy: () => offerRebuy() });
  s.onView = (v) => table.render(v);
  show('table');
  location.hash = '#/table';
  if (lastNetView) s.onView(lastNetView);
}

async function leaveTable(silent = false) {
  if (!session) return;
  if (!silent) {
    const ok = await confirmBox('Quitter la table ? Tes jetons restants te seront rendus.', 'Quitter', 'Rester');
    if (!ok) return;
  }
  const s = session;
  s.onView = () => {};
  s.leave();
  endTable();
  if (!silent) location.hash = '#/';
}

function endTable() {
  if (table) table.destroy();
  table = null; session = null; lastNetView = null;
  refreshUser();
}

function offerRebuy() {
  if (!session || !table || !table.view) return;
  const v = table.view;
  const me = v.me >= 0 ? v.seats[v.me] : null;
  if (!me || me.stack > 0) return;
  const bb = v.bb;
  const std = tableCfg.buyin || bb * 100;
  const can = Math.min(std, Math.floor(user.balance / bb) * bb);
  const nodes = [el('h3', { text: 'Tu n’as plus de jetons !' }), el('p', { text: `Solde disponible : ${fmt(user.balance)}.` })];
  const row = el('div', { class: 'col' });
  if (can >= bb * 20) {
    row.append(el('button', { class: 'btn primary', text: `Recaver pour ${fmt(can)}`, onclick: () => { session.rebuy(can); closeModal(); } }));
  } else nodes.push(el('p', { text: `Ton solde est trop bas pour recaver. Tu recevras +${fmt(user.daily.amount)} demain.` }));
  row.append(el('button', { class: 'btn ghost', text: 'Rester spectateur', onclick: closeModal }), el('button', { class: 'btn danger', text: 'Quitter la table', onclick: () => { closeModal(); leaveTable(true); location.hash = '#/'; } }));
  modal([...nodes, row]);
}

// ---------------------------------------------------------------- multijoueur : lobby
function showLobby() {
  show('lobby');
  net.connect();
  renderLobby();
  net.send({ t: 'lobby' });
}

const connText = (s) => (s === 'open' ? '● Connecté au serveur' : s === 'connecting' ? '● Connexion…' : '● Connexion perdue, nouvelle tentative…');

function renderLobby() {
  const root = $('#view-lobby');
  const bbOpts = BLINDS.map(([s, b]) => [b, `${fmt(s)} / ${fmt(b)}`]);
  const buyinSel = el('select', { id: 'lb-buyin' });
  root.replaceChildren(
    el('h1', { text: 'Multijoueur' }),
    el('div', { class: `conn ${net.status}`, id: 'conn', text: connText(net.status) }),
    el('div', { class: 'lobby-grid' },
      el('section', { class: 'panel-box' },
        el('h2', { text: 'Tables ouvertes' }),
        el('div', { id: 'lb-list', class: 'tlist' }),
        el('div', { class: 'row' },
          el('input', { id: 'lb-code', maxlength: 4, placeholder: 'CODE', class: 'code-in', style: 'text-transform:uppercase' }),
          el('button', { class: 'btn', text: 'Rejoindre par code', onclick: () => { const c = $('#lb-code').value.trim().toUpperCase(); if (c.length === 4) askJoinByCode(c); else toast('Le code comporte 4 lettres.', 'err'); } }))),
      el('section', { class: 'panel-box' },
        el('h2', { text: 'Créer une table' }),
        el('form', { class: 'card-form', onsubmit: (e) => { e.preventDefault(); createTable(); } },
          field('Nom de la table', el('input', { id: 'lb-tname', maxlength: 24, placeholder: `Table de ${user.username}` })),
          field('Blinds', select('lb-bb', bbOpts, 20)),
          field('Buy-in', buyinSel),
          field('Places', select('lb-seats', [2, 3, 4, 5, 6, 7, 8, 9].map((n) => [n, `${n} joueurs`]), 6)),
          field('Robots au départ', select('lb-bots', [0, 1, 2, 3, 4, 5].map((n) => [n, String(n)]), 2)),
          field('Niveau des robots', select('lb-level', LEVELS, 'intermediate')),
          field('Temps par décision', select('lb-time', [[15, '15 s'], [25, '25 s'], [40, '40 s'], [60, '60 s']], 25)),
          el('label', { class: 'check' }, el('input', { type: 'checkbox', id: 'lb-priv' }), ' Table privée (non listée, sur invitation)'),
          el('button', { class: 'btn primary big', type: 'submit', text: 'Créer et s’asseoir ▶' })))),
  );
  const refresh = () => fillBuyin(buyinSel, Number($('#lb-bb').value));
  $('#lb-bb').addEventListener('change', refresh);
  refresh();
  renderTables();
}

function renderTables() {
  const box = $('#lb-list');
  if (!box) return;
  if (!lobbyTables.length) { box.replaceChildren(el('p', { class: 'muted', text: 'Aucune table publique pour le moment. Crée la tienne !' })); return; }
  box.replaceChildren(...lobbyTables.map((t) => el('div', { class: 'trow' },
    el('div', {}, el('b', { text: t.name }), el('div', { class: 'muted small', text: `Code ${t.code} · blinds ${fmt(t.sb)}/${fmt(t.bb)} · ${t.players} joueur${t.players > 1 ? 's' : ''} + ${t.bots} 🤖 / ${t.maxSeats}` })),
    el('div', { class: 'row' },
      el('button', { class: 'btn small', text: 'Rejoindre', disabled: t.seated >= t.maxSeats, onclick: () => buyinModal(t) }),
      el('button', { class: 'btn small ghost', text: 'Regarder', onclick: () => net.send({ t: 'spectate', code: t.code }) })))));
}

function askJoinByCode(code) {
  net.connect();
  const t0 = Date.now();
  const tryInfo = () => {
    if (net.status === 'open') net.send({ t: 'info', code });
    else if (Date.now() - t0 < 5000) setTimeout(tryInfo, 300);
    else toast('Impossible de joindre le serveur.', 'err');
  };
  tryInfo();
}

function buyinModal(t) {
  const bb = t.bb;
  const opts = [20, 50, 100, 200, 500].map((k) => k * bb).filter((x) => x <= user.balance);
  const nodes = [el('h3', { text: `Rejoindre « ${t.name || t.code} »` }), el('p', { class: 'muted', text: `Blinds ${fmt(t.sb)}/${fmt(t.bb)} · Solde : ${fmt(user.balance)}` })];
  if (!opts.length) {
    nodes.push(el('p', { text: `Il te faut au moins ${fmt(bb * 20)} jetons (20 BB). Ton bonus quotidien arrive chaque jour.` }), el('button', { class: 'btn ghost', text: 'Fermer', onclick: closeModal }));
    modal(nodes);
    return;
  }
  const sel = el('select', { id: 'bi-sel' }, ...opts.map((x) => el('option', { value: x, text: `${fmt(x)} (${x / bb} BB)`, selected: x === bb * 100 })));
  modal([...nodes, field('Buy-in', sel), el('div', { class: 'row end' },
    el('button', { class: 'btn ghost', text: 'Annuler', onclick: closeModal }),
    el('button', { class: 'btn primary', text: 'S’asseoir', onclick: () => {
      const buyin = Number(sel.value);
      closeModal();
      tableCfg = { buyin };
      net.send({ t: 'join', code: t.code, buyin });
    } }))]);
}

function createTable() {
  if (session) return;
  const buyin = Number($('#lb-buyin').value);
  if (!buyin) { toast('Solde insuffisant pour ces blinds.', 'err'); return; }
  tableCfg = { buyin };
  net.send({
    t: 'create', name: $('#lb-tname').value.trim(), bb: Number($('#lb-bb').value), buyin, maxSeats: Number($('#lb-seats').value),
    bots: Number($('#lb-bots').value), botLevel: $('#lb-level').value, actionTime: Number($('#lb-time').value), priv: $('#lb-priv').checked,
  });
}

function wireNet() {
  net.onStatus = (s) => {
    const c = $('#conn');
    if (c) { c.className = `conn ${s}`; c.textContent = connText(s); }
  };
  net.on('welcome', (m) => { if (m.user) setUser(m.user); });
  net.on('balance', (m) => { if (user) { user.balance = m.balance; user.onTable = m.onTable; updateHeader(); const b = $('#so-bal'); if (b) b.textContent = `Solde : ${fmt(m.balance)}`; } });
  net.on('daily', (m) => { if (user) { user.balance = m.balance; user.daily.claimedToday = true; updateHeader(); } toast(`🎁 Bonus quotidien : +${fmt(m.amount)} jetons !`, 'ok'); });
  net.on('announce', (m) => toast(`📢 ${m.msg}`, 'ok'));
  net.on('kicked', (m) => {
    if (m.close) net.noRetry = true; // le serveur ferme la connexion : inutile de boucler en reconnexion
    toast(m.reason || 'Déconnecté.', 'err');
    if (session) { endTable(); location.hash = '#/'; }
  });
  net.on('lobby', (m) => { lobbyTables = m.tables; renderTables(); });
  net.on('info', (m) => { if (!m.table) { toast('Table introuvable.', 'err'); return; } buyinModal(m.table); });
  net.on('joined', (m) => {
    if (session) return;
    const s = new NetSession({ owner: m.owner, solo: m.solo });
    openTable(s);
  });
  net.on('state', (m) => {
    lastNetView = m.view;
    if (session) session.onView(m.view);
  });
  net.on('left', () => { if (session) endTable(); if (location.hash === '#/table') location.hash = '#/lobby'; });
  net.on('error', (m) => toast(m.msg, 'err'));
}

// ---------------------------------------------------------------- compte / stats
function renderStats() {
  const s = user.stats;
  const winRate = s.hands ? Math.round((s.wins / s.hands) * 100) : 0;
  const box = (label, value, cls = '') => el('div', { class: `stat ${cls}` }, el('div', { class: 'sv', text: value }), el('div', { class: 'sl', text: label }));
  $('#view-stats').replaceChildren(
    el('h1', { text: `Compte de ${user.username}` }),
    el('div', { class: 'stat-grid' },
      box('Solde disponible', fmt(user.balance)),
      box('Sur une table', fmt(user.onTable)),
      box('Mains jouées', fmt(s.hands)),
      box('Mains gagnées', `${fmt(s.wins)} (${winRate} %)`),
      box('Bénéfice net en jeu', `${s.net >= 0 ? '+' : '−'}${fmt(Math.abs(s.net))}`, s.net >= 0 ? 'pos' : 'neg'),
      box('Plus gros pot gagné', fmt(s.biggestPot)),
      box('Meilleure main gagnée', s.bestHand || '—'),
      box('Tables rejointes', fmt(s.sessions))),
    el('p', { class: 'bonus', text: user.daily.claimedToday ? `🎁 Bonus du jour déjà reçu (+${fmt(user.daily.amount)}). Rendez-vous demain !` : `🎁 Ton bonus quotidien de +${fmt(user.daily.amount)} arrive automatiquement.` }),
    el('div', { class: 'row' },
      el('button', { class: 'btn', text: 'Changer de mot de passe', onclick: changePasswordDialog }),
      el('button', { class: 'btn danger ghost', text: 'Se déconnecter', onclick: logout })),
    el('p', { class: 'muted', text: 'Chaque jour un bonus est ajouté à ton solde, même à zéro : tu peux toujours rejouer. Argent fictif, aucune valeur réelle.' }),
  );
}

// ---------------------------------------------------------------- démarrage
async function init() {
  $('#btn-sound').addEventListener('click', () => { store.sound = !store.sound; updateHeader(); });
  $('#btn-logout').addEventListener('click', logout);
  $('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });
  wireNet();
  window.addEventListener('hashchange', route);
  window.addEventListener('beforeunload', () => { /* le serveur garde le siège 60 s : rechargement sans perte */ });

  const r = await api('/api/me');
  if (r.ok) {
    setUser(r.data.user);
    net.connect();
    if (user.mustChange) await forcePasswordChange();
    route();
  } else {
    updateHeader();
    renderAuth('login');
    show('auth');
  }
}
init();
