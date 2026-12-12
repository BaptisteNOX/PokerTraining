// Moteur de jeu Texas Hold'em No-Limit (module pur, sans timers ni réseau).
import { newDeck, shuffle, randInt } from './cards.js';
import { evaluate, describeHand } from './evaluator.js';

const BETTING = ['preflop', 'flop', 'turn', 'river'];

export function makePlayer({ id, name, stack, isBot = false, level = null, style = null }) {
  return {
    id, pid: Math.random().toString(36).slice(2, 8), // pid = identifiant public (l'id peut être secret)
    name, stack, isBot, level, style,
    sittingOut: false, missed: 0, pendingLeave: false,
    // état de la main
    hole: [], bet: 0, total: 0, folded: false, allIn: false, acted: false, seenLevel: -1,
    inHand: false, startStack: stack, score: 0,
  };
}

export class Game {
  constructor({ sb = 10, bb = 20, maxSeats = 6 } = {}) {
    this.sb = sb;
    this.bb = bb;
    this.maxSeats = maxSeats;
    this.seats = Array(maxSeats).fill(null);
    this.dealer = -1;
    this.phase = 'idle'; // idle | preflop | flop | turn | river | handover
    this.board = [];
    this.deck = [];
    this.handNo = 0;
    this.currentBet = 0;
    this.minRaise = bb;
    this.raiseLevel = 0;
    this.toAct = -1;
    this.autoAdvance = false;
    this.reveal = false;
    this.log = [];
    this.actions = [];
    this.order = [];
    this.result = null;
    this.preflopRaiser = -1;
    this.event = { seq: 0, type: null };
  }

  // ---------- utilitaires ----------
  _next(from, pred) {
    const n = this.maxSeats;
    for (let i = 1; i <= n; i++) {
      const s = (((from + i) % n) + n) % n;
      const p = this.seats[s];
      if (p && pred(p, s)) return s;
    }
    return -1;
  }
  _canAct = (p) => p.inHand && !p.folded && !p.allIn;
  _isLive = (p) => p.inHand && !p.folded;
  _pending = (p) => this._canAct(p) && (!p.acted || p.bet < this.currentBet);
  _live() { return this.seats.filter((p) => p && this._isLive(p)); }
  _say(text) { this.log.push(text); }
  _ev(type, extra = {}) { this.event = { seq: this.event.seq + 1, type, ...extra }; }

  potTotal() {
    let t = 0;
    for (const p of this.seats) if (p && p.inHand) t += p.total;
    return t;
  }

  isBettingPhase() { return BETTING.includes(this.phase); }

  // ---------- gestion des sièges ----------
  addPlayer(seat, player) { this.seats[seat] = player; }
  removeSeat(seat) { this.seats[seat] = null; }

  // ---------- démarrage de main ----------
  startHand() {
    if (this.isBettingPhase()) return false;
    const elig = [];
    this.seats.forEach((p, i) => { if (p && p.stack > 0 && !p.sittingOut) elig.push(i); });
    if (elig.length < 2) { this.phase = 'idle'; return false; }

    this.handNo++;
    this.board = [];
    this.result = null;
    this.log = [];
    this.actions = [];
    this.autoAdvance = false;
    this.reveal = false;
    this.preflopRaiser = -1;
    this.deck = shuffle(newDeck());
    for (const p of this.seats) {
      if (!p) continue;
      p.hole = []; p.bet = 0; p.total = 0; p.folded = false; p.allIn = false;
      p.acted = false; p.seenLevel = -1; p.inHand = false; p.score = 0;
      p.startStack = p.stack;
    }
    for (const i of elig) this.seats[i].inHand = true;

    this.dealer = this.dealer < 0
      ? elig[randInt(elig.length)]
      : this._next(this.dealer, (p) => p.inHand);

    // ordre des joueurs à partir du bouton
    this.order = [this.dealer];
    for (let s = this._next(this.dealer, (p) => p.inHand); s !== -1 && s !== this.dealer; s = this._next(s, (p) => p.inHand)) {
      this.order.push(s);
    }

    const headsUp = elig.length === 2;
    const sbSeat = headsUp ? this.dealer : this._next(this.dealer, (p) => p.inHand);
    const bbSeat = this._next(sbSeat, (p) => p.inHand);
    this._post(sbSeat, this.sb, 'petite blind');
    this._post(bbSeat, this.bb, 'grosse blind');
    this.currentBet = Math.max(this.seats[sbSeat].bet, this.seats[bbSeat].bet);
    this.minRaise = this.bb;
    this.raiseLevel = 0;

    // distribution : 2 cartes chacun en partant de la gauche du bouton
    for (let r = 0; r < 2; r++) {
      let s = this.dealer;
      for (let k = 0; k < elig.length; k++) {
        s = this._next(s, (p) => p.inHand);
        this.seats[s].hole.push(this.deck.pop());
      }
    }
    this.phase = 'preflop';
    this._say(`— Main n°${this.handNo} — le bouton est à ${this.seats[this.dealer].name}`);
    this._ev('deal');

    // premier à parler : après la grosse blind (en heads-up : le bouton = petite blind)
    // (en heads-up, le joueur suivant la grosse blind est la petite blind = le bouton)
    const first = this._next(bbSeat, (p) => this._pending(p));
    if (first === -1) this._closeStreet();
    else this.toAct = first;
    return true;
  }

  _post(seat, amount, label) {
    const p = this.seats[seat];
    const a = Math.min(p.stack, amount);
    p.stack -= a; p.bet += a; p.total += a;
    if (p.stack === 0) p.allIn = true;
    this._say(`${p.name} poste la ${label} (${a})`);
  }

  // ---------- infos pour l'UI / les bots ----------
  legal(seat) {
    const p = this.seats[seat];
    if (!p || !p.inHand) return null;
    const toCallFull = this.currentBet - p.bet;
    const toCall = Math.min(Math.max(toCallFull, 0), p.stack);
    const maxTo = p.bet + p.stack;
    const canRaise = (!p.acted || p.seenLevel < this.raiseLevel) && p.stack > toCallFull;
    const minTo = Math.min(this.currentBet + this.minRaise, maxTo);
    return { toCall, canCheck: toCallFull <= 0, canRaise, minTo, maxTo, currentBet: this.currentBet, pot: this.potTotal() };
  }

  positionInfo(seat) {
    const idx = this.order.indexOf(seat);
    const n = this.order.length;
    if (idx < 0) return { name: '', group: '' };
    if (n === 2) return idx === 0 ? { name: 'BTN/SB', group: 'late' } : { name: 'BB', group: 'blind' };
    if (idx === 0) return { name: 'BTN', group: 'late' };
    if (idx === 1) return { name: 'SB', group: 'blind' };
    if (idx === 2) return { name: 'BB', group: 'blind' };
    const k = idx - 3;
    const m = n - 3;
    if (k === m - 1) return { name: 'CO', group: 'late' };
    if (k === 0) return { name: 'UTG', group: 'early' };
    return { name: 'MP', group: k < m / 3 ? 'early' : 'mid' };
  }

  // ---------- actions ----------
  act(seat, a) {
    if (!this.isBettingPhase() || this.toAct !== seat) return { ok: false, error: "Ce n'est pas ton tour." };
    const p = this.seats[seat];
    if (!p || !a) return { ok: false, error: 'Action invalide.' };
    const L = this.legal(seat);
    let type = a.type === 'bet' ? 'raise' : a.type;

    if (type === 'allin') type = L.canRaise ? 'raise' : 'call';
    if (type === 'raise' && a.type === 'allin') a = { ...a, amount: L.maxTo };
    if (type === 'call' && L.canCheck) type = 'check';

    switch (type) {
      case 'fold': {
        p.folded = true;
        this._say(`${p.name} se couche`);
        this._ev('fold', { seat });
        this.actions.push({ seat, type: 'fold', amount: 0, phase: this.phase });
        break;
      }
      case 'check': {
        if (!L.canCheck) return { ok: false, error: 'Tu ne peux pas checker : il faut suivre ou se coucher.' };
        this._say(`${p.name} check`);
        this._ev('check', { seat });
        this.actions.push({ seat, type: 'check', amount: 0, phase: this.phase });
        break;
      }
      case 'call': {
        const c = L.toCall;
        p.stack -= c; p.bet += c; p.total += c;
        if (p.stack === 0) p.allIn = true;
        this._say(`${p.name} suit ${c}${p.allIn ? ' (tapis)' : ''}`);
        this._ev('bet', { seat });
        this.actions.push({ seat, type: 'call', amount: c, phase: this.phase });
        break;
      }
      case 'raise': {
        if (!L.canRaise) return { ok: false, error: 'Tu ne peux pas relancer maintenant.' };
        let to = Math.floor(Number(a.amount));
        if (!Number.isFinite(to)) return { ok: false, error: 'Montant invalide.' };
        if (to > L.maxTo) to = L.maxTo;
        if (to < L.minTo) return { ok: false, error: `Mise minimale : ${L.minTo}.` };
        const add = to - p.bet;
        const wasBet = this.currentBet === 0;
        const raiseBy = to - this.currentBet;
        p.stack -= add; p.bet = to; p.total += add;
        if (p.stack === 0) p.allIn = true;
        if (raiseBy >= this.minRaise) {
          this.minRaise = raiseBy;
          this.raiseLevel++;
          if (this.phase === 'preflop') this.preflopRaiser = seat;
        }
        this.currentBet = Math.max(this.currentBet, to);
        this._say(`${p.name} ${wasBet ? 'mise' : 'relance à'} ${to}${p.allIn ? ' (tapis)' : ''}`);
        this._ev('bet', { seat });
        this.actions.push({ seat, type: 'raise', amount: to, phase: this.phase });
        break;
      }
      default:
        return { ok: false, error: 'Action inconnue.' };
    }
    p.acted = true;
    p.seenLevel = this.raiseLevel;
    this._afterAction();
    return { ok: true };
  }

  // Coucher un joueur hors de son tour (départ, déconnexion).
  forceFold(seat) {
    const p = this.seats[seat];
    if (!p || !p.inHand || p.folded || !this.isBettingPhase()) return;
    if (this.toAct === seat) { this.act(seat, { type: 'fold' }); return; }
    p.folded = true;
    this._say(`${p.name} se couche`);
    this.actions.push({ seat, type: 'fold', amount: 0, phase: this.phase });
    if (this._live().length === 1) this._finish(true);
  }

  _afterAction() {
    if (this._live().length === 1) { this._finish(true); return; }
    const pend = this._next(this.toAct, (p) => this._pending(p));
    if (pend === -1) this._closeStreet();
    else this.toAct = pend;
  }

  _closeStreet() {
    for (const p of this.seats) if (p) { p.bet = 0; p.acted = false; p.seenLevel = -1; }
    this.currentBet = 0;
    this.minRaise = this.bb;
    this.raiseLevel = 0;
    this.toAct = -1;
    this.autoAdvance = true;
    if (this.seats.filter((p) => p && this._canAct(p)).length < 2 && this.phase !== 'river') this.reveal = true;
  }

  // Passe à la rue suivante (ou au showdown). Appelée par la salle après un court délai.
  advance() {
    if (!this.autoAdvance) return;
    this.autoAdvance = false;
    if (this.phase === 'river') { this._finish(false); return; }
    this.deck.pop(); // brûle une carte
    const next = { preflop: 'flop', flop: 'turn', turn: 'river' }[this.phase];
    const n = next === 'flop' ? 3 : 1;
    for (let i = 0; i < n; i++) this.board.push(this.deck.pop());
    this.phase = next;
    this._say(`— ${next === 'flop' ? 'Flop' : next === 'turn' ? 'Turn' : 'River'} —`);
    this._ev('street');
    const actors = this.seats.filter((p) => p && this._canAct(p)).length;
    if (actors < 2) {
      this.toAct = -1;
      this.autoAdvance = true;
      this.reveal = true;
    } else {
      this.toAct = this._next(this.dealer, (p) => this._canAct(p));
    }
  }

  // ---------- fin de main ----------
  buildPots() {
    const inHand = this.seats.filter((p) => p && p.inHand);
    const live = inHand.filter((p) => !p.folded);
    const levels = [...new Set(live.map((p) => p.total))].sort((a, b) => a - b);
    const pots = [];
    let prev = 0;
    for (const lvl of levels) {
      let amount = 0;
      for (const p of inHand) amount += Math.min(p.total, lvl) - Math.min(p.total, prev);
      const eligible = [];
      this.seats.forEach((p, i) => { if (p && p.inHand && !p.folded && p.total >= lvl) eligible.push(i); });
      pots.push({ amount, eligible });
      prev = lvl;
    }
    let extra = 0;
    for (const p of inHand) extra += Math.max(0, p.total - prev);
    if (extra && pots.length) pots[pots.length - 1].amount += extra;
    return pots;
  }

  _finish(uncontested) {
    this.autoAdvance = false;
    this.toAct = -1;
    const live = this.seats.map((p, i) => ({ p, i })).filter(({ p }) => p && this._isLive(p));
    const pots = this.buildPots();
    const result = { showdown: !uncontested, pots: [], hands: {}, winners: [] };
    if (!uncontested) {
      for (const { p, i } of live) {
        p.score = evaluate(p.hole.concat(this.board));
        result.hands[i] = { score: p.score, name: describeHand(p.score), cards: p.hole.slice() };
      }
    }
    const winnerSet = new Set();
    pots.forEach((pot, idx) => {
      let winners;
      if (uncontested) winners = [live[0].i];
      else {
        const best = Math.max(...pot.eligible.map((i) => this.seats[i].score));
        winners = pot.eligible.filter((i) => this.seats[i].score === best);
      }
      // l'ordre de distribution des jetons impairs : à partir de la gauche du bouton
      winners.sort((a, b) => ((a - this.dealer + this.maxSeats) % this.maxSeats) - ((b - this.dealer + this.maxSeats) % this.maxSeats));
      const share = Math.floor(pot.amount / winners.length);
      let rem = pot.amount - share * winners.length;
      for (const w of winners) {
        const gain = share + (rem > 0 ? 1 : 0);
        if (rem > 0) rem--;
        this.seats[w].stack += gain;
        winnerSet.add(w);
      }
      const name = uncontested ? null : result.hands[winners[0]].name;
      result.pots.push({ amount: pot.amount, winners, eligible: pot.eligible, name, main: idx === 0 });
      const who = winners.map((w) => this.seats[w].name).join(' et ');
      const label = pots.length > 1 ? (idx === 0 ? 'le pot principal' : `le pot secondaire ${idx}`) : 'le pot';
      this._say(`${who} remporte${winners.length > 1 ? 'nt' : ''} ${label} (${pot.amount})${name ? ' avec ' + name : ''}`);
    });
    result.winners = [...winnerSet];
    for (const p of this.seats) if (p) p.bet = 0;
    this.result = result;
    this.phase = 'handover';
    this._ev('win', { seats: result.winners });
  }
}
