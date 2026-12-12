// Robots de poker. Un bot ne voit JAMAIS les cartes des autres ni le paquet :
// decide(ctx) ne reçoit que l'information publique + ses propres cartes.
import { equity } from './equity.js';
import { rankOf, suitOf } from './cards.js';

export const LEVELS = {
  beginner: {
    label: 'Débutant', sims: 50, loose: 2.2, callMargin: -0.12, raiseAt: 0.82, betAt: 0.62,
    bluff: 0.03, cbet: 0.25, noise: 0.2, respect: 0,
  },
  intermediate: {
    label: 'Intermédiaire', sims: 140, loose: 0.3, callMargin: 0, raiseAt: 0.74, betAt: 0.55,
    bluff: 0.1, cbet: 0.55, noise: 0.1, respect: 0.3,
  },
  advanced: {
    label: 'Avancé', sims: 260, loose: -0.2, callMargin: 0.02, raiseAt: 0.7, betAt: 0.52,
    bluff: 0.17, cbet: 0.65, noise: 0.07, respect: 0.38, adapt: true,
  },
};

export const BOT_NAMES = ['Marcel', 'Léa', 'Gus', 'Nina', 'Hugo', 'Camille', 'Sacha', 'Zoé', 'Boris', 'Inès', 'Théo', 'Maëlle'];

export function randomStyle(rnd = Math.random) {
  return { loose: (rnd() * 2 - 1) * 1.2, agg: 0.7 + rnd() * 0.7 };
}

// Formule de Chen : estimation de la force d'une main de départ (≈ 0 à 20).
export function chen(hole) {
  const [a, b] = hole;
  const r1 = Math.max(rankOf(a), rankOf(b));
  const r2 = Math.min(rankOf(a), rankOf(b));
  const val = (r) => (r === 14 ? 10 : r === 13 ? 8 : r === 12 ? 7 : r === 11 ? 6 : r / 2);
  let s = val(r1);
  if (r1 === r2) return Math.ceil(Math.max(5, s * 2));
  if (suitOf(a) === suitOf(b)) s += 2;
  const gap = r1 - r2 - 1;
  s -= gap === 0 ? 0 : gap === 1 ? 1 : gap === 2 ? 2 : gap === 3 ? 4 : 5;
  if (gap <= 1 && r1 < 12) s += 1;
  return Math.ceil(s * 2) / 2;
}

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

export function decide(ctx, rnd = Math.random) {
  const L = LEVELS[ctx.level] || LEVELS.intermediate;
  const S = ctx.style || { loose: 0, agg: 1 };
  const out = ctx.phase === 'preflop' ? preflop(ctx, L, S, rnd) : postflop(ctx, L, S, rnd);
  let act = out.act;
  // Erreurs volontaires : les bots ne sont pas parfaits.
  if (rnd() < L.noise) {
    const st = out.strength;
    if (act.type === 'fold' && st > 0.3 && ctx.toCall < 0.25 * ctx.stack) act = { type: 'call' };
    else if (act.type === 'call' && ctx.toCall > 0.08 * ctx.stack && st < 0.6) act = { type: 'fold' };
    else if (act.type === 'raise' && st < 0.8) act = { type: 'call' };
    else if (act.type === 'check' && ctx.phase !== 'preflop' && ctx.canRaise && st > 0.35) {
      act = { type: 'raise', amount: ctx.currentBet + Math.max(ctx.bb, ctx.pot * 0.33) };
    }
  }
  return sanitize(ctx, act);
}

function sanitize(ctx, act) {
  if (act.type === 'raise' || act.type === 'allin') {
    if (!ctx.canRaise) return ctx.canCheck ? { type: 'check' } : { type: 'call' };
    let to = act.type === 'allin' ? ctx.maxTo : Math.round(act.amount);
    to = clamp(to, ctx.minTo, ctx.maxTo);
    // engagé dans le pot : si il reste peu derrière, autant faire tapis
    if (ctx.maxTo - to < 0.5 * (to - ctx.bet)) to = ctx.maxTo;
    return { type: 'raise', amount: to };
  }
  if (act.type === 'check') return ctx.canCheck ? act : { type: 'fold' };
  if (act.type === 'call') return ctx.canCheck ? { type: 'check' } : act;
  return act;
}

function preflop(ctx, L, S, rnd) {
  const bb = ctx.bb;
  const sc = chen(ctx.hole);
  const strength = sc / 20;
  const loose = L.loose + S.loose;
  const grp = ctx.position.group;
  const base = { early: 8, mid: 7, late: 5.5, blind: 6.5 }[grp] ?? 7;
  const openThr = base - loose;
  const stackBB = (ctx.stack + ctx.bet) / bb;
  const raisesLevel = ctx.currentBet <= bb ? 0 : ctx.currentBet <= 4 * bb ? 1 : 2;
  const limpers = ctx.actions.filter((a) => a.phase === 'preflop' && a.type === 'call').length;
  const inBB = ctx.position.name === 'BB';
  const R = (amt) => ({ type: 'raise', amount: amt });
  const done = (act) => ({ act, strength });

  if (raisesLevel === 0) {
    if (stackBB <= 12 && sc >= openThr + 1) return done({ type: 'allin' });
    const size = bb * (2.2 + rnd() * 0.9) + limpers * bb;
    if (ctx.canCheck) { // grosse blind sans relance
      if (sc >= openThr + 2) return done(R(size + bb));
      return done({ type: 'check' });
    }
    if (sc >= openThr) return done(R(size));
    // vol de blinds en position tardive
    if (grp === 'late' && sc >= openThr - 1.5 && rnd() < L.bluff * S.agg * 2) return done(R(size));
    if (L.label === 'Débutant' && sc >= openThr - 2.2) return done({ type: 'call' }); // limp
    if (ctx.toCall <= bb / 2 && sc >= openThr - 1.5) return done({ type: 'call' });
    return done({ type: 'fold' });
  }

  const rBB = ctx.currentBet / bb;
  if (raisesLevel === 1) {
    const callThr = 8.5 + Math.max(0, rBB - 3) * 0.4 - loose - (inBB ? 1.2 : 0);
    if (stackBB <= 15 && sc >= 10) return done({ type: 'allin' });
    if (sc >= 12 && ctx.canRaise && L.label !== 'Débutant') return done(R(ctx.currentBet * (2.8 + rnd() * 0.6)));
    if (sc >= 13.5 && ctx.canRaise) return done(R(ctx.currentBet * 3));
    if (ctx.canRaise && stackBB > 25 && (grp === 'late' || grp === 'blind') && sc >= 6 && sc <= 9
      && rnd() < L.bluff * S.agg * 0.6) return done(R(ctx.currentBet * 3));
    if (sc >= callThr) return done({ type: 'call' });
    if (ctx.toCall / (ctx.pot + ctx.toCall) < 0.18 && sc >= callThr - 1.5) return done({ type: 'call' });
    return done({ type: 'fold' });
  }

  // 3-bet ou plus
  if (sc >= 15 && ctx.canRaise) return done(stackBB < 40 ? { type: 'allin' } : R(ctx.currentBet * 2.3));
  const thr = L.label === 'Débutant' ? 8.5 : 11.5 - loose * 0.5;
  if (sc >= thr) return done({ type: 'call' });
  return done({ type: 'fold' });
}

function postflop(ctx, L, S, rnd) {
  const nOpp = Math.max(1, ctx.nLive - 1);
  const eq = equity(ctx.hole, ctx.board, nOpp, L.sims);
  const pot = ctx.pot;
  const toCall = ctx.toCall;
  const facing = toCall > 0;
  const agg = S.agg;
  let respect = L.respect;
  const st = ctx.aggressorStats;
  if (L.adapt && st && st.n >= 12) {
    if (st.aggr > 1.4) respect *= 0.55; // il agresse tout le temps : on le croit moins
    else if (st.aggr < 0.45) respect *= 1.4; // joueur passif qui mise : on le croit plus
  }
  const betFrac = facing ? toCall / Math.max(pot - toCall, ctx.bb) : 0;
  const adj = facing ? eq * (1 - respect * Math.min(1.2, betFrac)) : eq;
  const done = (act) => ({ act, strength: eq });
  const bet = (frac) => ({ type: 'raise', amount: ctx.currentBet + Math.max(ctx.bb, (pot + toCall) * frac) });

  if (facing) {
    const potOdds = toCall / (pot + toCall);
    const need = potOdds + L.callMargin - S.loose * 0.01;
    if (adj > L.raiseAt && ctx.canRaise && rnd() < 0.75 * Math.min(1.2, agg)) return done(bet(0.55 + rnd() * 0.45));
    if (eq > 0.15 && eq < 0.4 && ctx.canRaise && nOpp <= 2 && ctx.phase !== 'river'
      && rnd() < L.bluff * agg * 0.45) return done(bet(0.8));
    if (adj >= need) return done({ type: 'call' });
    if (toCall <= 0.04 * pot && eq > 0.2) return done({ type: 'call' });
    return done({ type: 'fold' });
  }

  const multi = 0.04 * (nOpp - 1);
  if (eq > L.betAt + multi && ctx.canRaise) {
    if (rnd() < (eq > 0.85 ? 0.75 : 0.9)) return done(bet(eq > 0.8 ? 0.65 + rnd() * 0.35 : 0.4 + rnd() * 0.35));
    return done({ type: 'check' }); // slow play
  }
  if (ctx.phase === 'flop' && ctx.iAmPreflopRaiser && nOpp <= 2 && ctx.canRaise && rnd() < L.cbet * agg * 0.9) {
    return done(bet(0.4 + rnd() * 0.2));
  }
  if (eq < 0.5 && ctx.canRaise && nOpp <= 2 && rnd() < L.bluff * agg * (eq > 0.25 ? 1.4 : 0.7)) {
    return done(bet(0.5 + rnd() * 0.2));
  }
  return done({ type: 'check' });
}
