// Panneau d'administration : joueurs (argent, bannissement, mots de passe), tables en cours, journal, annonces.
import { $, el, fmt, toast, modal, confirmBox } from './ui.js';
import { net } from './session.js';

let timer = null;
const closeModal = () => $('#modal').classList.add('hidden');
const when = (ts) => (ts ? new Date(ts).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '—');

function ask(title, { label = 'Montant', value = '', type = 'number', note = false } = {}) {
  return new Promise((resolve) => {
    const input = el('input', { type, value: String(value), min: 0, step: 1, 'aria-label': label });
    const noteIn = note ? el('input', { type: 'text', placeholder: 'Motif (facultatif)', maxlength: 120 }) : null;
    const done = (v) => { closeModal(); resolve(v); };
    modal([el('h3', { text: title }), el('label', { class: 'field' }, el('span', { text: label }), input), noteIn || '',
      el('div', { class: 'row end' },
        el('button', { class: 'btn ghost', text: 'Annuler', onclick: () => done(null) }),
        el('button', { class: 'btn primary', text: 'Valider', onclick: () => done({ value: input.value, note: noteIn ? noteIn.value : '' }) }))]);
    input.focus();
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') done({ value: input.value, note: noteIn ? noteIn.value : '' }); });
  });
}

// Ajoute data-label aux cellules : sur téléphone chaque ligne devient une carte « libellé : valeur ».
function labelRows(tbody, headers) {
  for (const tr of tbody.children) [...tr.children].forEach((td, i) => { td.dataset.label = headers[i] || ''; });
}
const USER_HEADERS = ['Pseudo', 'Solde', 'À table', 'Mains', 'Net', 'Dernière connexion', 'Actions'];
const LEDGER_HEADERS = ['Date', 'Joueur', 'Type', 'Variation', 'Solde après', 'Note'];

export function renderAdmin(root, { api, me }) {
  clearInterval(timer);
  let tab = (location.hash.match(/#\/admin\/(\w+)/) || [])[1] || 'users';
  const body = el('div', { class: 'adm-body' });
  const tabs = el('div', { class: 'subtabs' });
  root.replaceChildren(el('h1', { text: 'Administration' }), el('p', { class: 'muted', text: `Connecté en tant que ${me.username}. Toutes les actions sont tracées dans le journal.` }), tabs, body);

  const act = async (path, payload, okMsg) => {
    const r = await api(path, 'POST', payload);
    if (!r.ok) { toast(r.data.error || 'Erreur', 'err'); return null; }
    if (okMsg) toast(okMsg, 'ok');
    return r.data;
  };

  const setTab = (t) => {
    tab = t;
    clearInterval(timer);
    tabs.replaceChildren(...[['users', 'Joueurs'], ['tables', 'Tables en cours'], ['ledger', 'Journal'], ['announce', 'Annonce']].map(([id, label]) =>
      el('a', { href: `#/admin/${id}`, class: id === tab ? 'on' : '', text: label, onclick: (e) => { e.preventDefault(); history.replaceState(null, '', `#/admin/${id}`); setTab(id); } })));
    ({ users: renderUsers, tables: renderTables, ledger: renderLedger, announce: renderAnnounce }[tab] || renderUsers)();
  };

  // ---------- joueurs ----------
  async function renderUsers() {
    const r = await api('/api/admin/users');
    if (!r.ok) { body.replaceChildren(el('p', { class: 'form-err', text: r.data.error || 'Erreur' })); return; }
    const filter = el('input', { type: 'search', placeholder: 'Filtrer par pseudo…', class: 'wide', 'aria-label': 'Filtrer' });
    const tbody = el('tbody');
    const draw = () => {
      const q = filter.value.trim().toLowerCase();
      tbody.replaceChildren(...r.data.users.filter((u) => !q || u.username.toLowerCase().includes(q)).map((u) => {
        const btn = (text, fn, cls = 'ghost') => el('button', { class: `btn small ${cls}`, text, onclick: fn });
        const money = async (mode, title) => {
          const a = await ask(`${title} — ${u.username}`, { note: true });
          if (!a) return;
          const d = await act('/api/admin/balance', { userId: u.id, mode, amount: Number(a.value), note: a.note }, 'Solde mis à jour.');
          if (d) renderUsers();
        };
        return el('tr', { class: u.banned ? 'banned' : '' },
          el('td', {}, el('b', { text: u.username }), u.role === 'admin' ? el('span', { class: 'tag', text: 'admin' }) : '', u.online ? el('span', { class: 'tag on', text: 'en ligne' }) : '', u.banned ? el('span', { class: 'tag off', text: 'banni' }) : ''),
          el('td', { class: 'num', text: fmt(u.balance) }),
          el('td', { class: 'num', text: u.on_table ? `${fmt(u.on_table)} (${u.room_code})` : '—' }),
          el('td', { class: 'num', text: fmt(u.hands) }),
          el('td', { class: `num ${u.net >= 0 ? 'pos' : 'neg'}`, text: `${u.net >= 0 ? '+' : '−'}${fmt(Math.abs(u.net))}` }),
          el('td', { text: when(u.last_login) }),
          el('td', { class: 'acts' },
            btn('+ Donner', () => money('give', 'Donner de l’argent'), 'primary'),
            btn('− Retirer', () => money('take', 'Retirer de l’argent')),
            btn('= Définir', () => money('set', 'Définir le solde')),
            btn(u.banned ? 'Débannir' : 'Bannir', async () => {
              let reason = '';
              if (!u.banned) { const a = await ask(`Bannir ${u.username}`, { label: 'Motif', type: 'text', note: false }); if (!a) return; reason = a.value; }
              if (await act('/api/admin/ban', { userId: u.id, banned: !u.banned, reason }, u.banned ? 'Compte réactivé.' : 'Compte suspendu.')) renderUsers();
            }, u.banned ? '' : 'danger'),
            btn('Mdp', async () => {
              if (!(await confirmBox(`Réinitialiser le mot de passe de ${u.username} ? Il sera déconnecté.`, 'Réinitialiser'))) return;
              const d = await act('/api/admin/password', { userId: u.id });
              if (d) modal([el('h3', { text: `Nouveau mot de passe de ${u.username}` }), el('p', { class: 'muted', text: 'Transmets-le-lui : il devra le changer à sa prochaine connexion. Il ne sera plus affiché.' }), el('input', { class: 'wide mono', readonly: true, value: d.password }), el('button', { class: 'btn primary', text: 'Fermer', onclick: closeModal })]);
            }),
            btn(u.role === 'admin' ? 'Retirer admin' : 'Rendre admin', async () => {
              if (!(await confirmBox(u.role === 'admin' ? `Retirer les droits admin à ${u.username} ?` : `Donner les droits admin à ${u.username} ?`))) return;
              if (await act('/api/admin/role', { userId: u.id, role: u.role === 'admin' ? 'user' : 'admin' }, 'Rôle modifié.')) renderUsers();
            }),
            btn('Journal', () => { renderLedger(u.id, u.username); })));
      }));
      labelRows(tbody, USER_HEADERS);
    };
    filter.addEventListener('input', draw);
    draw();
    body.replaceChildren(filter, el('div', { class: 'tscroll' }, el('table', { class: 'adm-table' },
      el('thead', {}, el('tr', {}, ...['Pseudo', 'Solde', 'À table', 'Mains', 'Net', 'Dernière connexion', 'Actions'].map((h) => el('th', { text: h })))), tbody)),
    el('p', { class: 'muted small', text: `${r.data.users.length} compte(s).` }));
  }

  // ---------- tables ----------
  async function renderTables() {
    const load = async () => {
      const r = await api('/api/admin/tables');
      if (!r.ok) return;
      const tables = r.data.tables;
      if (!tables.length) { body.replaceChildren(el('p', { class: 'muted', text: 'Aucune table en cours.' })); return; }
      body.replaceChildren(...tables.map((t) => {
        const op = async (payload, msg) => { if (await act('/api/admin/table', { code: t.code, ...payload }, msg)) load(); };
        const seats = t.seats.filter(Boolean).map((s) => el('div', { class: 'seat-row' },
          el('span', {}, s.isBot ? '🤖 ' : '👤 ', el('b', { text: s.name }), el('span', { class: 'muted', text: s.isBot ? ` (${s.level})` : '' }), s.sittingOut ? el('span', { class: 'tag off', text: 'absent' }) : '', s.folded ? el('span', { class: 'tag', text: 'couché' }) : ''),
          el('span', { class: 'num', text: fmt(s.stack) }),
          s.isBot
            ? el('button', { class: 'btn small ghost', text: 'Retirer', onclick: () => op({ op: 'rmbot', seat: s.seat }) })
            : el('span', { class: 'row' },
              el('button', { class: 'btn small', text: 'Tapis…', onclick: async () => { const a = await ask(`Tapis de ${s.name}`, { label: 'Nouveau tapis', value: s.stack }); if (a) op({ op: 'setstack', userId: s.userId, amount: Number(a.value) }, 'Tapis modifié.'); } }),
              el('button', { class: 'btn small danger', text: 'Expulser', onclick: async () => { if (await confirmBox(`Expulser ${s.name} ? Ses jetons lui sont rendus.`, 'Expulser')) op({ op: 'kick', userId: s.userId }, 'Joueur expulsé.'); } }))));
        return el('section', { class: 'panel-box adm-table-box' },
          el('div', { class: 'row between' },
            el('h2', { text: `${t.name} · ${t.code}` }),
            el('span', { class: 'muted small', text: `${t.solo ? 'solo · ' : t.priv ? 'privée · ' : ''}blinds ${fmt(t.sb)}/${fmt(t.bb)}${t.pendingBlinds ? ` → ${fmt(t.pendingBlinds.sb)}/${fmt(t.pendingBlinds.bb)}` : ''} · main n°${t.handNo} · ${t.phase}${t.paused ? ' · EN PAUSE' : ''}` })),
          ...seats,
          el('div', { class: 'row', style: 'margin-top:10px' },
            el('button', { class: 'btn small', text: t.paused ? '▶ Reprendre' : '⏸ Pause', onclick: () => op({ op: t.paused ? 'resume' : 'pause' }) }),
            el('button', { class: 'btn small', text: 'Blinds…', onclick: async () => { const a = await ask('Nouvelle grosse blind (prochaine main)', { label: 'Grosse blind', value: t.bb }); if (a) op({ op: 'blinds', bb: Number(a.value), sb: Math.floor(Number(a.value) / 2) }, 'Blinds programmées.'); } }),
            el('button', { class: 'btn small', text: '+ Robot', onclick: () => op({ op: 'addbot', level: 'intermediate' }) }),
            el('button', { class: 'btn small', text: 'Annoncer…', onclick: async () => { const a = await ask('Message à la table', { label: 'Message', type: 'text' }); if (a && a.value) op({ op: 'announce', msg: a.value }, 'Annonce envoyée.'); } }),
            el('button', { class: 'btn small', text: '👁 Observer', onclick: () => { net.send({ t: 'spectate', code: t.code }); } }),
            el('button', { class: 'btn small danger', text: 'Fermer la table', onclick: async () => { if (await confirmBox(`Fermer la table ${t.code} ? Tous les joueurs sont remboursés.`, 'Fermer')) op({ op: 'close' }, 'Table fermée.'); } })));
      }));
    };
    await load();
    timer = setInterval(() => { if ($('#view-admin').classList.contains('hidden') || !$('#modal').classList.contains('hidden')) return; load(); }, 4000);
  }

  // ---------- journal ----------
  async function renderLedger(userId, username) {
    tab = 'ledger';
    const r = await api(`/api/admin/ledger${userId ? `?userId=${userId}` : ''}`);
    if (!r.ok) return;
    body.replaceChildren(
      el('p', { class: 'muted', text: userId ? `Dernières opérations de ${username}` : 'Dernières opérations (tous joueurs)' }),
      el('div', { class: 'tscroll' }, el('table', { class: 'adm-table' },
        el('thead', {}, el('tr', {}, ...LEDGER_HEADERS.map((h) => el('th', { text: h })))),
        el('tbody', { id: 'ledger-body' }, ...r.data.entries.map((e) => el('tr', {},
          el('td', { text: when(e.ts) }), el('td', { text: e.username || '—' }), el('td', { text: e.type }),
          el('td', { class: `num ${e.delta >= 0 ? 'pos' : 'neg'}`, text: `${e.delta >= 0 ? '+' : '−'}${fmt(Math.abs(e.delta))}` }),
          el('td', { class: 'num', text: e.balance_after == null ? '—' : fmt(e.balance_after) }), el('td', { text: e.note || '' })))))));
    labelRows(document.getElementById('ledger-body'), LEDGER_HEADERS);
  }

  // ---------- annonce ----------
  function renderAnnounce() {
    const msg = el('input', { class: 'wide', maxlength: 200, placeholder: 'Message affiché à tous les joueurs connectés' });
    body.replaceChildren(el('div', { class: 'card-form' }, el('label', { class: 'field' }, el('span', { text: 'Annonce globale' }), msg),
      el('button', { class: 'btn primary', text: 'Envoyer à tout le monde', onclick: async () => { if (msg.value.trim() && await act('/api/admin/announce', { msg: msg.value }, 'Annonce envoyée.')) msg.value = ''; } })));
  }

  setTab(['users', 'tables', 'ledger', 'announce'].includes(tab) ? tab : 'users');
}
