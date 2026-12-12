// Salle de jeu : pilote un Game (timers, robots, délais, vues par joueur).
// Utilisée côté serveur (multijoueur) et dans le navigateur (solo).
import { Game, makePlayer } from './game.js';
import { decide, randomStyle, BOT_NAMES } from './bot.js';
import { randInt } from './cards.js';

export class Room {
  constructor({
    code = '', name = 'Table', sb = 10, bb = 20, maxSeats = 6, actionTime = 0,
    handDelay = 4500, speed = 1, botStack = 2000,
    onUpdate = () => {}, onLeave = () => {}, onEmpty = () => {}, onHandEnd = () => {},
  } = {}) {
    this.code = code; this.name = name;
    this.game = new Game({ sb, bb, maxSeats });
    this.actionTime = actionTime;
    this.handDelay = handDelay;
    this.speed = speed;
    this.botStack = botStack;
    this.onUpdate = onUpdate; this.onLeave = onLeave; this.onEmpty = onEmpty; this.onHandEnd = onHandEnd;
    this.paused = false;
    this.pendingBlinds = null;
    this.watchers = new Set();
    this.stats = {};
    this.history = [];
    this.timer = null;
    this.deadline = 0;
    this._recorded = 0;
    this.destroyed = false;
    this.createdAt = Date.now();
  }

  // ---------- sièges ----------
  seatOf(id) { return this.game.seats.findIndex((p) => p && p.id === id); }
  humans() { return this.game.seats.filter((p) => p && !p.isBot); }
  bots() { return this.game.seats.filter((p) => p && p.isBot); }
  humanIds() { return [...this.humans().map((p) => p.id), ...this.watchers]; }
  freeSeats() { return this.game.seats.filter((p) => !p).length; }

  join({ id, name, stack, isBot = false, level = null, style = null }) {
    if (this.seatOf(id) >= 0) return { ok: false, error: 'Déjà assis à cette table.' };
    const free = [];
    this.game.seats.forEach((p, i) => { if (!p) free.push(i); });
    if (!free.length) return { ok: false, error: 'La table est pleine.' };
    const seat = free[randInt(free.length)];
    this.game.addPlayer(seat, makePlayer({ id, name, stack, isBot, level, style }));
    this.watchers.delete(id);
    this._ensureRunning();
    this._emit();
    return { ok: true, seat };
  }

  addBot(level = 'intermediate') {
    const used = new Set(this.game.seats.filter(Boolean).map((p) => p.name));
    const names = BOT_NAMES.filter((n) => !used.has(n));
    const name = names.length ? names[randInt(names.length)] : 'Bot' + randInt(99);
    const lv = level === 'mixed' ? ['beginner', 'intermediate', 'advanced'][randInt(3)] : level;
    return this.join({
      id: 'bot-' + Math.random().toString(36).slice(2, 8), name, stack: this.botStack,
      isBot: true, level: lv, style: randomStyle(),
    });
  }

  removeBot(seat) {
    const p = this.game.seats[seat];
    if (p && p.isBot) this.leave(p.id);
  }

  watch(id) { this.watchers.add(id); this._emit(); }
  unwatch(id) { this.watchers.delete(id); this._checkEmpty(); }

  leave(id) {
    const seat = this.seatOf(id);
    if (seat < 0) { this.unwatch(id); return; }
    const g = this.game;
    const p = g.seats[seat];
    // Un joueur à tapis qui part garde sa main : on encaisse (avec ses éventuels gains) à la fin de la main,
    // sinon ses jetons seraient perdus et l'adversaire gagnerait par forfait.
    if (p.inHand && !p.folded && p.allIn && g.isBettingPhase() && !p.isBot) {
      p.pendingLeave = true;
      this._emit();
      return;
    }
    // les jetons restants sont rendus tout de suite au joueur (sa mise déjà engagée est perdue)
    this._cash(p);
    if (p.inHand && !p.folded && g.isBettingPhase()) {
      p.pendingLeave = true;
      g.forceFold(seat);
      this._afterStep();
    } else if (p.inHand && (g.isBettingPhase() || g.phase === 'handover')) {
      // Siège déjà couché (ou main terminée) : on le garde jusqu'à la prochaine main. Le supprimer maintenant
      // ferait disparaître les jetons qu'il a déjà misés dans le pot.
      p.pendingLeave = true;
      this._emit();
    } else {
      g.removeSeat(seat);
      this._emit();
    }
    this._checkEmpty();
  }

  // Rend les jetons d'un humain (une seule fois).
  // abort = true : la main en cours est annulée, la mise déjà engagée est rendue.
  _cash(p, abort = false) {
    if (p.isBot || p.cashed) return;
    p.cashed = true;
    const inPot = abort && p.inHand && this.game.isBettingPhase() ? p.total : 0;
    this.onLeave(p.id, this.chipsOf(p) + inPot);
  }

  // Encaisse les joueurs partis pendant leur tapis, une fois la main terminée.
  _cashLeavers() {
    for (const p of this.game.seats) if (p && p.pendingLeave) this._cash(p);
  }

  _checkEmpty() {
    if (this.humans().filter((p) => !p.cashed).length === 0 && this.watchers.size === 0) this.onEmpty(this);
  }

  destroy() {
    this.destroyed = true;
    clearTimeout(this.timer);
    this.timer = null;
  }

  sitIn(id) {
    const p = this.game.seats[this.seatOf(id)];
    if (!p) return;
    p.sittingOut = false; p.missed = 0;
    this._ensureRunning();
    this._emit();
  }

  rebuy(id, amount) {
    const p = this.game.seats[this.seatOf(id)];
    amount = Math.floor(Number(amount));
    if (!p || !(amount > 0)) return { ok: false, error: 'Montant invalide.' };
    if (p.inHand && !p.folded && this.game.isBettingPhase()) p.pendingChips = (p.pendingChips || 0) + amount;
    else p.stack += amount;
    p.sittingOut = false; p.missed = 0;
    this._ensureRunning();
    this._emit();
    return { ok: true };
  }

  // Jetons d'un joueur, y compris ceux en attente (recave / modification admin) : pour le remboursement.
  chipsOf(p) {
    return (p.pendingSet != null ? p.pendingSet : p.stack) + (p.pendingChips || 0);
  }

  // ---------- commandes d'administration ----------
  setPaused(v) {
    this.paused = !!v;
    if (!this.paused) this._ensureRunning();
    this._emit();
  }

  // Impose le tapis d'un joueur (appliqué tout de suite hors main, sinon à la prochaine main).
  setStack(id, amount) {
    const p = this.game.seats[this.seatOf(id)];
    amount = Math.floor(Number(amount));
    if (!p || !(amount >= 0)) return { ok: false, error: 'Joueur ou montant invalide.' };
    if (p.inHand && !p.folded && this.game.isBettingPhase()) { p.pendingSet = amount; p.pendingChips = 0; }
    else { p.stack = amount; p.pendingSet = null; p.pendingChips = 0; }
    p.sittingOut = false; p.missed = 0;
    this._ensureRunning();
    this._emit();
    return { ok: true };
  }

  // Les nouvelles blinds s'appliquent à la prochaine main.
  setBlinds(sb, bb) {
    sb = Math.floor(sb); bb = Math.floor(bb);
    if (!(sb >= 1 && bb >= 2 && sb < bb)) return { ok: false, error: 'Blinds invalides.' };
    this.pendingBlinds = { sb, bb };
    return { ok: true };
  }

  // Ferme la table : tous les humains sont remboursés.
  closeAll() {
    for (const p of this.game.seats.filter((q) => q && !q.isBot)) this._cash(p, true);
    this.destroy();
  }

  // ---------- déroulement ----------
  start() { this._ensureRunning(); this._emit(); }

  _eligible() {
    // s'il y a des humains à la table mais qu'aucun ne peut jouer (sans jetons / absents), on met en pause
    const humans = this.humans().filter((p) => !p.pendingLeave);
    if (humans.length && !humans.some((p) => p.stack > 0 && !p.sittingOut)) return 0;
    return this.game.seats.filter((p) => p && (p.stack > 0 || p.isBot) && !p.sittingOut && !p.pendingLeave).length;
  }

  _ensureRunning() {
    if (this.destroyed || this.timer) return;
    const g = this.game;
    if ((g.phase === 'idle') && this._eligible() >= 2) {
      this.timer = setTimeout(() => this._startHand(), 1000 * this.speed);
    }
  }

  _startHand() {
    this.timer = null;
    if (this.destroyed) return;
    const g = this.game;
    // nettoyage entre deux mains
    g.seats.forEach((p, i) => {
      if (!p) return;
      if (p.pendingLeave) { this._cash(p); g.removeSeat(i); return; }
      if (p.pendingSet != null) { p.stack = p.pendingSet; p.pendingSet = null; }
      if (p.pendingChips) { p.stack += p.pendingChips; p.pendingChips = 0; }
      if (p.isBot && p.stack < g.bb) { p.stack = this.botStack; }
    });
    if (this.pendingBlinds) { g.sb = this.pendingBlinds.sb; g.bb = this.pendingBlinds.bb; this.pendingBlinds = null; }
    if (this.paused) { g.phase = 'idle'; this._emit(); return; }
    g.phase = g.phase === 'handover' ? 'idle' : g.phase;
    const ok = this._eligible() >= 2 && g.startHand();
    if (!ok) { this._emit(); this._checkEmpty(); return; }
    this._afterStep();
  }

  handleAction(id, action) {
    const g = this.game;
    const seat = this.seatOf(id);
    if (seat < 0) return { ok: false, error: 'Tu ne fais pas partie de cette table.' };
    if (!action || typeof action.type !== 'string') return { ok: false, error: 'Action invalide.' };
    if (!['fold', 'check', 'call', 'raise', 'bet', 'allin'].includes(action.type)) return { ok: false, error: 'Action inconnue.' };
    const res = this._apply(seat, { type: action.type, amount: action.amount });
    if (res.ok) { g.seats[seat].missed = 0; this._afterStep(); }
    return res;
  }

  _apply(seat, action) {
    const g = this.game;
    const p = g.seats[seat];
    const res = g.act(seat, action);
    if (res.ok) {
      const last = g.actions[g.actions.length - 1];
      const st = (this.stats[p.id] ||= { raises: 0, calls: 0, n: 0 });
      if (last && last.seat === seat) {
        if (last.type === 'raise') { st.raises++; st.n++; }
        else if (last.type === 'call') { st.calls++; st.n++; }
      }
    }
    return res;
  }

  _afterStep() {
    if (this.destroyed) return;
    clearTimeout(this.timer);
    this.timer = null;
    this.deadline = 0;
    const g = this.game;
    if (g.phase === 'handover') {
      this._record();
      this._cashLeavers();
      this._emit();
      this._checkEmpty();
      this.timer = setTimeout(() => this._startHand(), this.handDelay * this.speed);
      return;
    }
    if (g.autoAdvance) {
      this._emit();
      const wait = (g.reveal ? 1500 : 800) * this.speed;
      this.timer = setTimeout(() => { g.advance(); this._afterStep(); }, wait);
      return;
    }
    const seat = g.toAct;
    if (seat < 0) { this._emit(); return; }
    const p = g.seats[seat];
    if (p.isBot) {
      this._emit();
      const delay = (800 + Math.random() * 1800) * this.speed;
      this.timer = setTimeout(() => this._botAct(seat), delay);
    } else if (this.actionTime > 0) {
      this.deadline = Date.now() + this.actionTime * 1000;
      this._emit();
      this.timer = setTimeout(() => this._timeout(seat), this.actionTime * 1000);
    } else {
      this._emit();
    }
  }

  _botCtx(seat) {
    const g = this.game;
    const p = g.seats[seat];
    const L = g.legal(seat);
    let aggressorStats = null;
    for (let i = g.actions.length - 1; i >= 0; i--) {
      const a = g.actions[i];
      if (a.type === 'raise' && a.seat !== seat) {
        const op = g.seats[a.seat];
        const st = op && this.stats[op.id];
        if (st) aggressorStats = { n: st.n, aggr: st.raises / (st.calls + 1) };
        break;
      }
    }
    return {
      hole: p.hole, board: g.board, phase: g.phase, pot: g.potTotal(),
      toCall: L.toCall, canCheck: L.canCheck, canRaise: L.canRaise, minTo: L.minTo, maxTo: L.maxTo,
      bb: g.bb, stack: p.stack, bet: p.bet, currentBet: g.currentBet,
      nLive: g.seats.filter((q) => q && q.inHand && !q.folded).length,
      position: g.positionInfo(seat), level: p.level, style: p.style,
      iAmPreflopRaiser: g.preflopRaiser === seat,
      actions: g.actions.map((a) => ({ ...a })), aggressorStats,
    };
  }

  _botAct(seat) {
    this.timer = null;
    const g = this.game;
    if (this.destroyed || g.toAct !== seat) return;
    const L = g.legal(seat);
    let act;
    try { act = decide(this._botCtx(seat)); } catch (e) { act = { type: L.canCheck ? 'check' : 'fold' }; }
    let res = this._apply(seat, act);
    if (!res.ok) res = this._apply(seat, L.canCheck ? { type: 'check' } : { type: 'fold' });
    this._afterStep();
  }

  _timeout(seat) {
    this.timer = null;
    const g = this.game;
    if (this.destroyed || g.toAct !== seat) return;
    const p = g.seats[seat];
    const L = g.legal(seat);
    p.missed = (p.missed || 0) + 1;
    this._apply(seat, L.canCheck ? { type: 'check' } : { type: 'fold' });
    g.log.push(`${p.name} a dépassé le temps imparti`);
    if (p.missed >= 2) { p.sittingOut = true; g.log.push(`${p.name} est mis en pause (absent)`); }
    this._afterStep();
  }

  _record() {
    const g = this.game;
    if (this._recorded === g.handNo || !g.result) return;
    this._recorded = g.handNo;
    const deltas = {};
    for (const p of g.seats) if (p && p.inHand) deltas[p.pid] = p.stack - p.startStack;
    this.history.push({
      no: g.handNo,
      board: g.board.slice(),
      pots: g.result.pots.map((pt) => ({ amount: pt.amount, winners: pt.winners.map((w) => g.seats[w].name), name: pt.name })),
      showdown: g.result.showdown,
      deltas,
    });
    if (this.history.length > 30) this.history.shift();
    try { this.onHandEnd(this); } catch (e) { console.error('onHandEnd', e); }
  }

  // ---------- vues ----------
  _emit() {
    if (this.destroyed) return;
    try { this.onUpdate(this); } catch (e) { console.error('onUpdate', e); }
  }

  summary() {
    const g = this.game;
    return {
      code: this.code, name: this.name, sb: g.sb, bb: g.bb, maxSeats: g.maxSeats,
      players: g.seats.filter((p) => p && !p.isBot).length,
      bots: g.seats.filter((p) => p && p.isBot).length,
      seated: g.seats.filter(Boolean).length,
      phase: g.phase,
    };
  }

  view(id) {
    const g = this.game;
    const me = this.seatOf(id);
    const showdown = g.phase === 'handover' && g.result && g.result.showdown;
    const revealing = showdown || (g.reveal && g.isBettingPhase());
    const seats = g.seats.map((p, i) => {
      if (!p) return null;
      let cards = null;
      if (p.inHand && !p.folded) {
        cards = (i === me || revealing) ? p.hole.slice() : [-1, -1];
      }
      const hand = g.result && g.result.hands[i];
      return {
        seat: i, pid: p.pid, name: p.name, stack: p.stack, bet: p.bet, total: p.total,
        folded: p.folded, allIn: p.allIn, isBot: p.isBot, level: p.level,
        sittingOut: p.sittingOut, inHand: p.inHand, cards,
        isDealer: i === g.dealer, pos: p.inHand ? g.positionInfo(i).name : '',
        delta: g.phase === 'handover' && p.inHand ? p.stack - p.startStack : null,
        win: !!(g.result && g.result.winners.includes(i)),
        handName: hand ? hand.name : null,
        pendingLeave: !!p.pendingLeave,
      };
    });
    const mine = me >= 0 ? g.seats[me] : null;
    return {
      code: this.code, name: this.name, sb: g.sb, bb: g.bb, maxSeats: g.maxSeats,
      phase: g.phase, handNo: g.handNo, board: g.board.slice(), pot: g.potTotal(),
      currentBet: g.currentBet, toAct: g.toAct, dealer: g.dealer, me, myPid: mine ? mine.pid : null,
      seats, spectator: me < 0,
      legal: me >= 0 && g.toAct === me && g.isBettingPhase() ? g.legal(me) : null,
      myPosition: mine && mine.inHand ? g.positionInfo(me) : null,
      nLive: g.seats.filter((p) => p && p.inHand && !p.folded).length,
      timeLeft: this.deadline ? Math.max(0, this.deadline - Date.now()) : 0,
      actionTime: this.actionTime,
      log: g.log.slice(-40),
      result: g.phase === 'handover' && g.result ? {
        showdown: g.result.showdown,
        pots: g.result.pots.map((pt) => ({ amount: pt.amount, winners: pt.winners, name: pt.name, main: pt.main })),
      } : null,
      history: this.history.slice(-12),
      event: g.event, autoAdvance: g.autoAdvance,
      waiting: g.phase === 'idle', paused: this.paused,
    };
  }
}
