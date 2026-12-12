// Affichage de la table de poker + barre d'actions + panneaux (coach, journal, historique, revue).
import { $, $$, el, fmt, pct, cardEl, chipsEl, toast, sfx, modal } from './ui.js';
import { store } from './store.js';
import { analyze, review, strengthLabel } from './coach.js';

const PHASE_FR = { preflop: 'Pré-flop', flop: 'Flop', turn: 'Turn', river: 'River', handover: 'Fin de main', idle: '' };
const LEVEL_FR = { beginner: 'Débutant', intermediate: 'Intermédiaire', advanced: 'Avancé' };

export class TableView {
  constructor(root, session, hooks = {}) {
    this.root = root;
    this.session = session;
    this.hooks = hooks;
    this.seatEls = [];
    this.betEls = [];
    this.view = null;
    this.prev = null;
    this.decisions = [];
    this.decisionHand = -1;
    this.handled = 0;
    this.analysis = null;
    this.raiseTo = 0;
    this.tab = 'coach';
    this.lastReview = null;
    this.reviewBadge = false;
    this._build();
    this._keys = (e) => this._onKey(e);
    document.addEventListener('keydown', this._keys);
  }

  destroy() {
    document.removeEventListener('keydown', this._keys);
    clearTimeout(this._rebuyTimer);
    this.root.replaceChildren();
  }

  // ---------- construction du DOM ----------
  _build() {
    const r = this.root;
    r.innerHTML = `
    <div class="table-layout">
      <div class="table-main">
        <div class="table-bar">
          <div class="tb-info"><strong class="tb-name"></strong><span class="tb-blinds"></span><span class="tb-hand"></span></div>
          <div class="tb-actions">
            <button class="btn small ghost" data-act="invite" hidden>🔗 <span class="desktop-only">Inviter</span></button>
            <button class="btn small ghost mobile-only" data-act="panel" aria-label="Coach, journal, historique, revue">📋 <i class="dot-badge" hidden></i></button>
            <button class="btn small ghost" data-act="coach">🎓 Coach</button>
            <button class="btn small ghost" data-act="sound">🔇</button>
            <button class="btn small danger" data-act="leave">Quitter</button>
          </div>
        </div>
        <div class="felt-wrap"><div class="felt">
          <div class="felt-center">
            <div class="street-label"></div>
            <div class="board" aria-label="Cartes communes"></div>
            <div class="pot"></div>
            <div class="banner" role="status" aria-live="polite"></div>
          </div>
        </div></div>
        <div class="action-bar">
          <div class="ab-status"></div>
          <div class="ab-timer" hidden><i></i></div>
          <div class="ab-controls" hidden>
            <button class="btn danger" data-a="fold">Se coucher <kbd>F</kbd></button>
            <button class="btn" data-a="call">Check <kbd>C</kbd></button>
            <div class="raise-group">
              <div class="quick">
                <button class="btn small ghost" data-q="0.5">½ pot</button>
                <button class="btn small ghost" data-q="0.75">¾ pot</button>
                <button class="btn small ghost" data-q="1">Pot</button>
                <button class="btn small ghost" data-q="allin">Tapis <kbd>A</kbd></button>
              </div>
              <div class="rs">
                <input type="range" class="slider" aria-label="Montant de la relance" />
                <input type="number" class="amount" aria-label="Montant" />
                <button class="btn primary" data-a="raise">Relancer <kbd>R</kbd></button>
              </div>
            </div>
          </div>
        </div>
      </div>
      <div class="sheet-backdrop" data-sheet="close"></div>
      <aside class="side">
        <div class="sheet-head"><b>Table</b><button class="btn small ghost" data-act="panel" aria-label="Fermer">✕</button></div>
        <div class="tabs" role="tablist">
          <button role="tab" data-tab="coach">Coach</button>
          <button role="tab" data-tab="log">Journal</button>
          <button role="tab" data-tab="hist">Historique</button>
          <button role="tab" data-tab="review">Revue <i class="dot" hidden></i></button>
        </div>
        <div class="panel" data-panel="coach"></div>
        <div class="panel" data-panel="log"></div>
        <div class="panel" data-panel="hist"></div>
        <div class="panel" data-panel="review"><p class="muted">La revue apparaît à la fin de chaque main : tes décisions sont analysées (équité, cote du pot…).</p></div>
      </aside>
    </div>`;
    this.q = {
      felt: $('.felt', r), name: $('.tb-name', r), blinds: $('.tb-blinds', r), hand: $('.tb-hand', r),
      board: $('.board', r), pot: $('.pot', r), street: $('.street-label', r), banner: $('.banner', r),
      status: $('.ab-status', r), timer: $('.ab-timer', r), timerBar: $('.ab-timer i', r), controls: $('.ab-controls', r),
      call: $('[data-a=call]', r), fold: $('[data-a=fold]', r), raise: $('[data-a=raise]', r),
      slider: $('.slider', r), amount: $('.amount', r), quick: $('.quick', r), raiseGroup: $('.raise-group', r),
      dot: $('.tabs .dot', r),
    };
    r.addEventListener('click', (e) => this._onClick(e));
    this.q.slider.addEventListener('input', () => this._setRaise(Number(this.q.slider.value)));
    this.q.amount.addEventListener('input', () => this._setRaise(Number(this.q.amount.value), true));
    $$('.tabs button', r).forEach((b) => b.addEventListener('click', () => { this.tab = b.dataset.tab; if (this.tab === 'review') { this.reviewBadge = false; this.q.dot.hidden = true; } this._tabs(); }));
    if (!this.session.solo) $('[data-act=invite]', r).hidden = false;
    this._tabs();
    this._coachBtn();
    this._soundBtn();
  }

  _tabs() {
    $$('.tabs button', this.root).forEach((b) => b.classList.toggle('on', b.dataset.tab === this.tab));
    $$('.panel', this.root).forEach((p) => { p.hidden = p.dataset.panel !== this.tab; });
  }
  _coachBtn() { $('[data-act=coach]', this.root).classList.toggle('on', store.coach); }
  _soundBtn() { $('[data-act=sound]', this.root).textContent = store.sound ? '🔊' : '🔇'; }

  _onClick(e) {
    if (e.target.dataset && e.target.dataset.sheet === 'close') { this.root.classList.remove('sheet-open'); return; }
    const t = e.target.closest('button');
    if (!t) return;
    const act = t.dataset.act;
    if (act === 'panel') { this.root.classList.toggle('sheet-open'); return; }
    if (act === 'leave') { this.hooks.onLeave && this.hooks.onLeave(); return; }
    if (act === 'coach') { store.coach = !store.coach; this._coachBtn(); if (store.coach) this.tab = 'coach', this._tabs(); this._side(this.view); return; }
    if (act === 'sound') { store.sound = !store.sound; this._soundBtn(); if (store.sound) sfx.chip(); return; }
    if (act === 'invite') {
      const url = `${location.origin}/#join=${this.view.code}`;
      (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(
        () => toast('Lien d’invitation copié !', 'ok'),
        () => modal([el('p', { text: 'Copie ce lien et envoie-le à tes amis :' }), el('input', { class: 'wide', value: url, readonly: true }), el('button', { class: 'btn primary', text: 'Fermer', onclick: () => $('#modal').classList.add('hidden') })]));
      return;
    }
    if (t.dataset.a) { this._doAction(t.dataset.a); return; }
    if (t.dataset.q) { this._quick(t.dataset.q); return; }
    if (t.dataset.addbot !== undefined) { this._pickBot(); return; }
    if (t.dataset.rmbot !== undefined) { this.session.removeBot(Number(t.dataset.rmbot)); return; }
    if (t.dataset.sitin !== undefined) { this.session.sitIn(); return; }
  }

  _pickBot() {
    const close = () => $('#modal').classList.add('hidden');
    const b = (label, level) => el('button', { class: 'btn', text: label, onclick: () => { this.session.addBot(level); close(); } });
    modal([el('h3', { text: 'Ajouter un robot' }), el('div', { class: 'col' }, b('🙂 Débutant', 'beginner'), b('🤔 Intermédiaire', 'intermediate'), b('😎 Avancé', 'advanced'), b('🎲 Aléatoire', 'mixed')), el('button', { class: 'btn ghost', text: 'Annuler', onclick: close })]);
  }

  _onKey(e) {
    if ((e.target.matches && e.target.matches('input, textarea, select')) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (!this.view || !this.view.legal || !$('#modal').classList.contains('hidden')) return;
    const k = e.key.toLowerCase();
    if (k === 'f') this._doAction('fold');
    else if (k === 'c') this._doAction('call');
    else if (k === 'r') this._doAction('raise');
    else if (k === 'a') this._quick('allin', true);
  }

  // ---------- rendu principal ----------
  render(view) {
    const prev = this.view;
    this.prev = prev;
    this.view = view;
    this.busy = false;
    if (view.handNo !== this.decisionHand) { this.decisions = []; this.decisionHand = view.handNo; }
    this._header(view);
    this._seats(view);
    this._board(view);
    this._center(view);
    this._actions(view);
    this._side(view);
    this._events(view, prev);
    this._handEnd(view);
  }

  _header(v) {
    this.q.name.textContent = v.name + (v.code && v.code !== 'SOLO' ? ` · ${v.code}` : '');
    this.q.blinds.textContent = `Blinds ${fmt(v.sb)}/${fmt(v.bb)}`;
    this.q.hand.textContent = v.handNo ? `Main n°${v.handNo}` : '';
  }

  _pos(i, v) {
    const N = v.maxSeats;
    const base = v.me >= 0 ? v.me : 0;
    const th = ((90 + (((i - base) % N) + N) % N * 360 / N) * Math.PI) / 180;
    return { x: 50 + 44 * Math.cos(th), y: 50 + 43 * Math.sin(th) };
  }

  _seats(v) {
    const N = v.maxSeats;
    if (this.seatEls.length !== N) {
      this.seatEls.forEach((s) => s.remove());
      this.betEls.forEach((s) => s.remove());
      this.seatEls = []; this.betEls = [];
      for (let i = 0; i < N; i++) {
        const s = el('div', { class: 'seat' });
        s.innerHTML = '<div class="s-cards"></div><div class="s-box"><div class="s-name"></div><div class="s-stack"></div><div class="s-tag"></div><span class="s-d" title="Bouton du dealer">D</span><span class="s-delta"></span></div>';
        const b = el('div', { class: 'bet' });
        this.q.felt.append(b, s);
        this.seatEls.push(s); this.betEls.push(b);
      }
    }
    for (let i = 0; i < N; i++) {
      const s = this.seatEls[i];
      const bet = this.betEls[i];
      const p = this._pos(i, v);
      s.style.left = p.x + '%'; s.style.top = p.y + '%';
      bet.style.left = (p.x + (50 - p.x) * 0.36) + '%'; bet.style.top = (p.y + (50 - p.y) * 0.36) + '%';
      const d = v.seats[i];
      const isMe = i === v.me;
      s.classList.toggle('me', isMe);
      const q = (sel) => $(sel, s);
      if (!d) {
        s.className = `seat empty${isMe ? ' me' : ''}`;
        const cards = q('.s-cards'); cards.replaceChildren(); cards.dataset.k = '';
        q('.s-name').replaceChildren(this.session.canManageBots && v.phase !== undefined
          ? el('button', { class: 'btn small ghost', 'data-addbot': '', text: '+ Robot' }) : document.createTextNode('Libre'));
        q('.s-stack').textContent = ''; q('.s-tag').textContent = ''; q('.s-delta').textContent = '';
        bet.replaceChildren();
        continue;
      }
      s.className = `seat${isMe ? ' me' : ''}${d.folded ? ' folded' : ''}${v.toAct === i ? ' turn' : ''}${d.win ? ' win' : ''}${d.inHand ? '' : ' out'}${d.isBot ? ' bot' : ''}`;
      const nameEl = q('.s-name');
      nameEl.replaceChildren(document.createTextNode((d.isBot ? '🤖 ' : '') + d.name));
      if (d.isBot && this.session.canManageBots) nameEl.append(el('button', { class: 'x', 'data-rmbot': i, title: 'Retirer ce robot', 'aria-label': 'Retirer ce robot', text: '✕' }));
      q('.s-stack').textContent = fmt(d.stack);
      const tags = [];
      if (d.pos) tags.push(d.pos);
      if (d.isBot && d.level) tags.push(LEVEL_FR[d.level] || '');
      if (d.allIn && d.inHand && !d.folded) tags.push('TAPIS');
      if (d.folded) tags.push('couché');
      if (d.sittingOut) tags.push('absent');
      if (!d.inHand && !d.sittingOut && d.stack === 0) tags.push('sans jetons');
      if (d.handName && v.phase === 'handover') tags.push(d.handName);
      q('.s-tag').textContent = tags.join(' · ');
      q('.s-d').style.display = d.isDealer ? 'inline-flex' : 'none';
      const dl = q('.s-delta');
      if (d.delta !== null && d.delta !== undefined && v.phase === 'handover' && d.delta !== 0) {
        dl.textContent = (d.delta > 0 ? '+' : '−') + fmt(Math.abs(d.delta));
        dl.className = `s-delta ${d.delta > 0 ? 'pos' : 'neg'}`;
      } else { dl.textContent = ''; dl.className = 's-delta'; }

      // cartes
      const cardsEl = q('.s-cards');
      const key = d.cards ? `${v.handNo}:${d.cards.join()}` : '';
      if (cardsEl.dataset.k !== key) {
        cardsEl.dataset.k = key;
        cardsEl.replaceChildren(...(d.cards ? d.cards.map((c) => cardEl(c, { small: !isMe, anim: true })) : []));
      }
      if (d.sittingOut && isMe) {
        nameEl.append(el('button', { class: 'btn small primary', 'data-sitin': '', text: 'Je reviens' }));
      }
      // mise
      bet.replaceChildren();
      if (d.bet > 0) bet.append(chipsEl(d.bet, v.bb), el('span', { text: fmt(d.bet) }));
    }
  }

  _board(v) {
    const b = this.q.board;
    if (v.board.length < b.children.length) b.replaceChildren();
    for (let i = b.children.length; i < v.board.length; i++) b.append(cardEl(v.board[i], { anim: true }));
  }

  _center(v) {
    this.q.street.textContent = PHASE_FR[v.phase] || '';
    this.q.pot.replaceChildren();
    if (v.pot > 0 && v.phase !== 'handover') this.q.pot.append(chipsEl(v.pot, v.bb), el('span', { text: `Pot : ${fmt(v.pot)}` }));
    const ban = this.q.banner;
    ban.replaceChildren();
    ban.className = 'banner';
    if (v.phase === 'handover' && v.result) {
      const multi = v.result.pots.length > 1;
      let mineWin = false;
      v.result.pots.forEach((p, idx) => {
        const names = p.winners.map((w) => v.seats[w].name);
        if (p.winners.includes(v.me)) mineWin = true;
        const label = multi ? (idx === 0 ? 'Pot principal' : `Pot secondaire ${idx}`) + ' — ' : '';
        ban.append(el('div', { text: `🏆 ${label}${names.join(' et ')} remporte${names.length > 1 ? 'nt' : ''} ${fmt(p.amount)}${p.name ? ' · ' + p.name : ''}` }));
      });
      if (!v.result.showdown) ban.append(el('div', { class: 'muted', text: 'Tous les autres joueurs se sont couchés.' }));
      ban.classList.add('show');
      if (mineWin) ban.classList.add('mine');
    } else if (v.phase === 'idle') {
      const others = v.seats.filter(Boolean).length;
      ban.append(el('div', { text: others < 2 ? 'En attente d’adversaires… ajoute des robots ou invite des amis.' : 'La partie va commencer…' }));
      ban.classList.add('show');
    }
  }

  // ---------- barre d'actions ----------
  _actions(v) {
    const L = v.legal;
    const q = this.q;
    q.controls.hidden = !L;
    q.timer.hidden = !(L && v.timeLeft > 0);
    if (!L) {
      let msg = '';
      const me = v.me >= 0 ? v.seats[v.me] : null;
      if (v.spectator) msg = 'Tu regardes la table (spectateur).';
      else if (me && me.sittingOut) msg = 'Tu es absent. Clique sur « Je reviens » pour reprendre.';
      else if (me && me.stack === 0 && !me.inHand) msg = 'Tu n’as plus de jetons.';
      else if (v.toAct >= 0 && v.seats[v.toAct]) msg = `À ${v.seats[v.toAct].name} de parler…`;
      else if (me && me.folded && v.phase !== 'handover') msg = 'Tu t’es couché. Patiente jusqu’à la prochaine main.';
      else if (me && !me.inHand && v.phase !== 'idle' && v.phase !== 'handover') msg = 'Tu rejoindras la prochaine main.';
      q.status.textContent = msg;
      this.analysis = (v.me >= 0 && v.seats[v.me] && v.seats[v.me].cards) ? this._safeAnalyze(v) : null;
      return;
    }
    q.status.textContent = `À toi de jouer — ${PHASE_FR[v.phase]}${v.myPosition ? ' · position ' + v.myPosition.name : ''}`;
    this.analysis = this._safeAnalyze(v);
    const me = v.seats[v.me];
    const allInCall = L.toCall >= me.stack;
    q.call.firstChild.textContent = L.canCheck ? 'Check ' : (allInCall ? `Suivre tapis ${fmt(L.toCall)} ` : `Suivre ${fmt(L.toCall)} `);
    q.fold.classList.toggle('warn', L.canCheck);
    q.raiseGroup.hidden = !L.canRaise;
    if (L.canRaise) {
      const key = `${v.handNo}:${v.phase}:${L.currentBet}`;
      if (this._rKey !== key) { this._rKey = key; this.raiseTo = L.minTo; }
      this.raiseTo = Math.max(L.minTo, Math.min(L.maxTo, this.raiseTo));
      q.slider.min = L.minTo; q.slider.max = L.maxTo; q.slider.step = 1;
      q.amount.min = L.minTo; q.amount.max = L.maxTo;
      q.slider.disabled = q.amount.disabled = L.minTo === L.maxTo;
      this._setRaise(this.raiseTo);
    }
    if (v.timeLeft > 0 && v.actionTime > 0) {
      q.timerBar.style.transition = 'none';
      q.timerBar.style.width = `${(v.timeLeft / (v.actionTime * 1000)) * 100}%`;
      void q.timerBar.offsetWidth;
      q.timerBar.style.transition = `width ${v.timeLeft}ms linear`;
      q.timerBar.style.width = '0%';
    }
  }

  _setRaise(val, fromInput = false) {
    const L = this.view && this.view.legal;
    if (!L) return;
    let x = Math.round(Number.isFinite(val) ? val : L.minTo);
    if (!fromInput) x = Math.max(L.minTo, Math.min(L.maxTo, x));
    this.raiseTo = x;
    if (!fromInput) this.q.amount.value = x;
    this.q.slider.value = Math.max(L.minTo, Math.min(L.maxTo, x));
    const me = this.view.seats[this.view.me];
    const isAll = x >= L.maxTo;
    this.q.raise.firstChild.textContent = isAll ? `Tapis ${fmt(L.maxTo)} ` : `${L.currentBet === 0 ? 'Miser' : 'Relancer à'} ${fmt(Math.max(x, 0))} `;
    this.q.raise.disabled = !isAll && (x < L.minTo || x > L.maxTo || !me);
  }

  _quick(kind, send = false) {
    const L = this.view && this.view.legal;
    if (!L || !L.canRaise) return;
    let to;
    if (kind === 'allin') to = L.maxTo;
    else to = Math.round(L.currentBet + (L.pot + L.toCall) * Number(kind));
    this._setRaise(Math.max(L.minTo, Math.min(L.maxTo, to)));
    if (send) this._doAction('raise');
  }

  _safeAnalyze(v) {
    try { return analyze(v); } catch (e) { console.error(e); return null; }
  }

  _doAction(type) {
    const v = this.view;
    const L = v && v.legal;
    if (!L || this.busy) return;
    let a;
    if (type === 'fold') a = { type: 'fold' };
    else if (type === 'call') a = { type: L.canCheck ? 'check' : 'call' };
    else if (type === 'raise') {
      if (!L.canRaise) return;
      const x = Math.round(this.raiseTo);
      if (!(x >= L.minTo || x >= L.maxTo)) { toast(`Mise minimale : ${fmt(L.minTo)}`, 'err'); return; }
      a = { type: 'raise', amount: Math.min(x, L.maxTo) };
    } else return;
    this._recordDecision(a, v, L);
    this.busy = true;
    this.session.action(a);
  }

  _recordDecision(a, v, L) {
    const an = this.analysis;
    if (!an) return;
    this.decisions.push({
      action: a.type, eq: an.eq, potOdds: an.potOdds, toCall: L.toCall, street: PHASE_FR[v.phase],
      preflop: an.preflop, chenScore: an.chen, thr: { early: 8, mid: 7, late: 5.5, blind: 6.5 }[an.pos.group] ?? 7,
      pos: an.pos.name, code: an.code, raised: L.currentBet > v.bb, handName: an.handName, nLive: v.nLive,
    });
  }

  // ---------- panneaux latéraux ----------
  _side(v) {
    if (!v) return;
    const panel = (n) => $(`[data-panel=${n}]`, this.root);
    // coach
    const cp = panel('coach');
    if (!store.coach) cp.replaceChildren(el('p', { class: 'muted', text: 'Coach désactivé. Clique sur « 🎓 Coach » pour le réactiver : il affiche ta force de main, tes outs, ton équité, la cote du pot et un conseil.' }));
    else cp.replaceChildren(...this._coachNodes(v));
    // journal
    const lp = panel('log');
    const atBottom = lp.scrollHeight - lp.scrollTop - lp.clientHeight < 30;
    lp.replaceChildren(...v.log.map((l) => el('div', { class: `log-line${l.startsWith('—') ? ' street' : ''}`, text: l })));
    if (atBottom) lp.scrollTop = lp.scrollHeight;
    // historique
    const hp = panel('hist');
    const rows = v.history.slice().reverse().map((h) => {
      const mineDelta = v.myPid ? h.deltas[v.myPid] : undefined;
      const winners = h.pots.map((p) => `${p.winners.join(' & ')} +${fmt(p.amount)}${p.name ? ` (${p.name})` : ''}`).join(' · ');
      return el('div', { class: 'hist-row' },
        el('b', { text: `#${h.no}` }),
        el('span', { text: winners }),
        mineDelta !== undefined ? el('em', { class: mineDelta >= 0 ? 'pos' : 'neg', text: `toi : ${mineDelta >= 0 ? '+' : '−'}${fmt(Math.abs(mineDelta))}` }) : '');
    });
    hp.replaceChildren(...(rows.length ? rows : [el('p', { class: 'muted', text: 'Aucune main terminée pour le moment.' })]));
  }

  _coachNodes(v) {
    const a = this.analysis;
    if (!a) return [el('p', { class: 'muted', text: v.spectator ? 'Tu es spectateur.' : 'Pas de cartes en main pour le moment.' })];
    const nodes = [];
    nodes.push(el('div', { class: 'co-hand' },
      el('div', { class: 'co-title', text: a.handName }),
      el('div', { class: 'co-sub', text: a.preflop ? `Score de Chen : ${a.chen} · ${a.pos.name || ''}` : `Force : ${strengthLabel(a.eq)}` })));
    nodes.push(el('div', { class: 'meter' }, el('i', { style: `width:${Math.round(a.eq * 100)}%` }), el('span', { text: `Équité ${pct(a.eq)} contre ${a.nOpp} adversaire${a.nOpp > 1 ? 's' : ''}` })));
    const kv = [];
    if (!a.preflop && a.outs.count) {
      kv.push(['Outs', `${a.outs.count} cartes (≈ ${pct(a.drawPct)})`]);
    }
    if (v.legal && a.toCall > 0) kv.push(['Cote du pot', `${fmt(a.toCall)} pour gagner ${fmt(v.pot)} → il faut ${pct(a.potOdds)} d'équité`]);
    if (kv.length) nodes.push(el('dl', { class: 'kv' }, ...kv.flatMap(([k, val]) => [el('dt', { text: k }), el('dd', { text: val })])));
    if (!a.preflop && a.outs.count && a.outs.count <= 14) {
      nodes.push(el('div', { class: 'outs' }, ...a.outs.cards.slice(0, 14).map((c) => cardEl(c, { small: true }))));
    }
    if (a.advice) {
      nodes.push(el('div', { class: `advice ${a.advice.action}` },
        el('div', { class: 'ad-title', text: `💡 ${a.advice.text}` }),
        el('div', { class: 'ad-why', text: a.advice.why })));
    } else if (v.me >= 0) {
      nodes.push(el('p', { class: 'muted', text: 'Le conseil s’affiche quand c’est ton tour.' }));
    }
    for (const t of a.tips) nodes.push(el('p', { class: 'tip', text: '• ' + t }));
    nodes.push(el('p', { class: 'muted small', text: 'Équité estimée par simulation contre des mains aléatoires : c’est un repère, pas une vérité. À toi de lire le jeu.' }));
    return nodes;
  }

  // ---------- événements, sons ----------
  _events(v, prev) {
    if (prev && v.event && prev.event && v.event.seq !== prev.event.seq) {
      const t = v.event.type;
      if (t === 'deal') sfx.deal();
      else if (t === 'street') sfx.street();
      else if (t === 'bet') sfx.chip();
      else if (t === 'fold') sfx.fold();
      else if (t === 'check') sfx.check();
      else if (t === 'win' && v.me >= 0 && v.seats[v.me] && v.seats[v.me].win) sfx.win();
    }
    if (v.legal && !(prev && prev.legal)) sfx.turn();
  }

  _handEnd(v) {
    if (v.phase !== 'handover' || this.handled === v.handNo) return;
    this.handled = v.handNo;
    const me = v.me >= 0 ? v.seats[v.me] : null;
    this._buildReview(v);
    if (me && me.stack === 0 && this.hooks.onNeedRebuy && !me.sittingOut) {
      clearTimeout(this._rebuyTimer);
      this._rebuyTimer = setTimeout(() => this.hooks.onNeedRebuy(this.view), 2200);
    }
  }

  _buildReview(v) {
    const p = $('[data-panel=review]', this.root);
    const me = v.me >= 0 ? v.seats[v.me] : null;
    if (!me || !me.inHand) return;
    const nodes = [];
    const delta = me.delta || 0;
    nodes.push(el('div', { class: `rv-head ${delta >= 0 ? 'pos' : 'neg'}`, text: `Main n°${v.handNo} : ${delta >= 0 ? '+' : '−'}${fmt(Math.abs(delta))}${me.handName ? ' · ' + me.handName : ''}` }));
    if (!this.decisions.length) nodes.push(el('p', { class: 'muted', text: 'Tu n’as pris aucune décision sur cette main (blinds / tapis automatique).' }));
    const icon = { good: '✅', ok: '👌', warn: '⚠️', bad: '❌' };
    for (const d of this.decisions) {
      const r = review(d);
      nodes.push(el('div', { class: `rv-item ${r.v}` }, el('span', { text: icon[r.v] }), el('span', { text: r.text })));
    }
    if (delta < 0 && this.decisions.every((d) => review(d).v !== 'bad')) {
      nodes.push(el('p', { class: 'tip', text: 'Perdre une main n’est pas une erreur : si tes décisions étaient bonnes, c’est juste la variance.' }));
    }
    p.replaceChildren(...nodes);
    if (this.tab !== 'review') { this.reviewBadge = true; this.q.dot.hidden = false; }
  }
}
