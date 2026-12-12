// Coach : analyse de la situation du joueur (force, outs, équité, cote) et conseil.
import { equity, countOuts } from '/shared/equity.js';
import { evaluate, describeHand, categoryOf } from '/shared/evaluator.js';
import { chen } from '/shared/bot.js';
import { RANK_CHARS, SUIT_CHARS, rankOf, suitOf } from '/shared/cards.js';
import { pct, fmt } from './ui.js';

// "AKs", "QJo", "88"
export function handCode(hole) {
  const [a, b] = hole;
  const hi = rankOf(a) >= rankOf(b) ? a : b;
  const lo = hi === a ? b : a;
  const r = (c) => (c % 13 === 8 ? 'T' : RANK_CHARS[c % 13]);
  if (rankOf(hi) === rankOf(lo)) return r(hi) + r(lo);
  return r(hi) + r(lo) + (suitOf(a) === suitOf(b) ? 's' : 'o');
}

export function strengthLabel(eq) {
  if (eq < 0.25) return 'Faible';
  if (eq < 0.45) return 'Moyenne';
  if (eq < 0.65) return 'Bonne';
  if (eq < 0.85) return 'Très forte';
  return 'Monstre';
}

const BASE_THR = { early: 8, mid: 7, late: 5.5, blind: 6.5 };
const GROUP_FR = { early: 'position précoce', mid: 'position intermédiaire', late: 'position tardive', blind: 'blinds' };

// Cache simple : l'équité est recalculée seulement si la situation change.
const cache = new Map();

export function analyze(view) {
  const me = view.me;
  if (me < 0 || view.phase === 'handover') return null;
  const seat = view.seats[me];
  if (!seat || !seat.cards || seat.cards[0] < 0 || seat.folded) return null;
  const hole = seat.cards;
  const board = view.board;
  const nOpp = Math.max(1, view.nLive - 1);
  const L = view.legal;
  const key = `${hole.join()}|${board.join()}|${nOpp}`;
  let base = cache.get(key);
  if (!base) {
    const eq = equity(hole, board, nOpp, 700);
    const outs = countOuts(hole, board);
    const score = board.length >= 3 ? evaluate(hole.concat(board)) : null;
    base = { eq, outs, score };
    cache.clear();
    cache.set(key, base);
  }
  const { eq, outs, score } = base;
  const preflop = board.length === 0;
  const pos = view.myPosition || { name: '', group: '' };

  const out = {
    preflop, eq, outs, nOpp, pos,
    handName: preflop ? (hole[0] % 13 === hole[1] % 13 ? describeHand(evaluate(hole)) : `Main de départ ${handCode(hole)}`) : describeHand(score),
    category: score != null ? categoryOf(score) : null,
    strength: strengthLabel(eq),
    code: handCode(hole),
    chen: preflop ? chen(hole) : null,
    toCall: L ? L.toCall : 0,
    potOdds: L && L.toCall > 0 ? L.toCall / (view.pot + L.toCall) : 0,
    advice: null, tips: [],
  };
  if (outs.count) {
    const m = board.length === 3 ? 4 : 2;
    out.drawPct = Math.min(0.95, outs.count * m / 100 - (outs.count > 8 && m === 4 ? 0.04 : 0));
    out.drawMult = m;
  }
  out.thr = BASE_THR[pos.group] ?? 7;
  out.advice = L ? advise(view, L, out) : null;
  out.tips = tipsFor(view, out);
  return out;
}

function advise(view, L, a) {
  const bb = view.bb;
  const stackBB = (view.seats[view.me].stack + view.seats[view.me].bet) / bb;
  if (a.preflop) {
    const sc = a.chen;
    const thr = BASE_THR[a.pos.group] ?? 7;
    const raised = L.currentBet > bb;
    const label = `${a.code} (score ${sc}, ${GROUP_FR[a.pos.group] || 'position inconnue'})`;
    if (!raised) {
      if (L.canCheck) {
        return sc >= thr + 2
          ? { action: 'raise', text: `Relance à ~3 BB`, why: `${label} : main forte, tu es à la grosse blind avec l'option.` }
          : { action: 'check', text: 'Check', why: `${label} : tu vois le flop gratuitement.` };
      }
      if (sc >= thr) return { action: 'raise', text: `Relance à ${fmt(bb * 2.5)}–${fmt(bb * 3)} (2,5 à 3 BB)`, why: `${label} : assez forte pour ouvrir depuis cette position.` };
      if (L.toCall <= bb / 2 && sc >= thr - 1.5) return { action: 'call', text: `Complète (${fmt(L.toCall)})`, why: `${label} : prix très bas depuis la petite blind.` };
      return { action: 'fold', text: 'Couche-toi', why: `${label} : trop faible pour ouvrir depuis cette position. Se coucher souvent préflop est une force.` };
    }
    if (sc >= 13) return { action: 'raise', text: `Relance (3-bet) à ~${fmt(L.currentBet * 3)}`, why: `${label} : main premium, relance pour la valeur.` };
    if (stackBB < 15 && sc >= 10) return { action: 'raise', text: 'Tapis', why: `${label} : tapis court, il faut tapis ou se coucher.` };
    const callThr = 8.5 + Math.max(0, L.currentBet / bb - 3) * 0.4 - (a.pos.name === 'BB' ? 1.2 : 0);
    if (sc >= callThr) return { action: 'call', text: `Suis (${fmt(L.toCall)})`, why: `${label} : assez solide pour payer la relance.` };
    return { action: 'fold', text: 'Couche-toi', why: `${label} : trop faible face à une relance (${(L.currentBet / bb).toFixed(1).replace('.', ',')} BB).` };
  }

  // postflop
  const betFrac = L.toCall > 0 ? L.toCall / Math.max(view.pot - L.toCall, bb) : 0;
  const adj = L.toCall > 0 ? a.eq * (1 - 0.3 * Math.min(1.2, betFrac)) : a.eq;
  a.adjEq = adj;
  if (L.toCall === 0) {
    if (a.eq > 0.62 && L.canRaise) return { action: 'raise', text: `Mise de valeur (50–70 % du pot ≈ ${fmt(view.pot * 0.6)})`, why: `Ton équité est de ${pct(a.eq)} : tu es probablement devant, fais payer les mains plus faibles.` };
    if (a.outs.strong >= 8 && a.nOpp <= 2 && L.canRaise) return { action: 'check', text: 'Check (ou semi-bluff)', why: `Tirage à ${a.outs.strong} outs vers une quinte/couleur : tu peux miser (tu gagnes si l'adversaire se couche OU si tu touches) ou checker pour voir la carte gratuitement.` };
    return { action: 'check', text: 'Check', why: `Équité ${pct(a.eq)} : main moyenne ou faible, contrôle le pot sans le gonfler.` };
  }
  const need = a.potOdds;
  if (adj > 0.72 && L.canRaise) return { action: 'raise', text: `Relance pour la valeur (≈ ${fmt(L.currentBet + (view.pot + L.toCall) * 0.7)})`, why: `Équité ajustée ${pct(adj)} : tu es très probablement devant.` };
  if (adj >= need + 0.02) return { action: 'call', text: `Suis (${fmt(L.toCall)})`, why: `Équité ${pct(a.eq)} (ajustée ${pct(adj)} à la taille de la mise) ≥ cote du pot ${pct(need)} : payer est rentable à long terme.` };
  return { action: 'fold', text: 'Couche-toi', why: `Équité ajustée ${pct(adj)} < cote du pot ${pct(need)} : payer perdrait de l'argent à long terme${a.outs.count ? ` (même avec ${a.outs.count} outs, ${pct(a.drawPct)} ne suffit pas)` : ''}.` };
}

function tipsFor(view, a) {
  const tips = [];
  if (a.preflop) {
    if (a.pos.group === 'late') tips.push('En position tardive tu parles en dernier après le flop : tu peux jouer plus de mains.');
    if (a.pos.group === 'early') tips.push('En position précoce, joue serré : beaucoup de joueurs parlent encore après toi.');
    if (a.pos.group === 'blind') tips.push('Les blinds sont déjà investies mais tu es hors de position après le flop : ne défends pas n’importe quelle main.');
  } else {
    if (a.outs.count) tips.push(`Règle du ${a.drawMult === 4 ? '4' : '2'} : ${a.outs.count} outs × ${a.drawMult} ≈ ${pct(a.drawPct)} d'améliorer ${a.drawMult === 4 ? "d'ici la river" : 'sur la prochaine carte'}.`);
    if (a.nOpp >= 3) tips.push('À plusieurs adversaires, il faut une main plus forte pour continuer : les bluffs marchent moins.');
    if (a.category === 1 && a.eq < 0.5) tips.push('Une simple paire est une main de « showdown » : ne gonfle pas le pot, surtout face à de grosses mises.');
    const board = view.board;
    if (board.length >= 3) {
      const suits = [0, 0, 0, 0];
      board.forEach((c) => suits[suitOf(c)]++);
      if (Math.max(...suits) >= 3) tips.push('Le board est « mono-couleur » : méfie-toi d’une couleur adverse.');
    }
  }
  return tips;
}

// Verdict d'une décision passée (revue de main)
export function review(d) {
  const { action, eq, potOdds, toCall, street, preflop, chenScore, thr, pos, handName } = d;
  if (preflop) {
    if (action === 'fold' && chenScore >= thr + 3 && !d.raised) return { v: 'bad', text: `Fold préflop avec ${d.code} (${chenScore}) : cette main était assez forte pour continuer.` };
    if ((action === 'raise') && chenScore < thr - 2.5) return { v: 'warn', text: `Relance préflop avec ${d.code} (${chenScore}) : main faible pour relancer depuis ${pos || 'cette position'} (c'est un bluff).` };
    if (action === 'call' && toCall > 0 && chenScore < thr - 1.5 && d.raised) return { v: 'bad', text: `Call préflop avec ${d.code} : main trop faible pour payer une relance.` };
    if (action === 'fold') return { v: 'ok', text: `Fold préflop avec ${d.code} : discipline correcte.` };
    return { v: 'ok', text: `Préflop avec ${d.code} : décision cohérente.` };
  }
  if (action === 'fold') {
    if (toCall === 0) return { v: 'warn', text: `${street} : tu t'es couché alors que tu pouvais checker gratuitement.` };
    if (eq > potOdds + 0.12) return { v: 'bad', text: `${street} : fold trop prudent — équité ${pct(eq)} contre une cote de ${pct(potOdds)}.` };
    if (eq < potOdds) return { v: 'good', text: `${street} : bon fold (équité ${pct(eq)} < cote ${pct(potOdds)}).` };
    return { v: 'ok', text: `${street} : fold limite (équité ${pct(eq)}, cote ${pct(potOdds)}).` };
  }
  if (action === 'call') {
    if (eq < potOdds - 0.08) return { v: 'bad', text: `${street} : call non rentable — équité ${pct(eq)} pour une cote de ${pct(potOdds)}. Il te fallait ${pct(potOdds)}.` };
    if (eq >= potOdds) return { v: 'good', text: `${street} : call rentable (équité ${pct(eq)} ≥ cote ${pct(potOdds)}).` };
    return { v: 'ok', text: `${street} : call limite (équité ${pct(eq)}, cote ${pct(potOdds)}).` };
  }
  if (action === 'check') {
    if (eq > 0.7 && d.nLive <= 3) return { v: 'warn', text: `${street} : avec ${handName} (équité ${pct(eq)}), tu aurais pu miser pour la valeur.` };
    return { v: 'ok', text: `${street} : check cohérent (équité ${pct(eq)}).` };
  }
  if (action === 'raise') {
    if (eq > 0.55) return { v: 'good', text: `${street} : mise/relance de valeur avec ${handName} (équité ${pct(eq)}).` };
    if (eq < 0.3) return { v: 'warn', text: `${street} : bluff (équité ${pct(eq)}). Rentable seulement si l'adversaire se couche assez souvent.` };
    return { v: 'ok', text: `${street} : mise de semi-valeur (équité ${pct(eq)}).` };
  }
  return { v: 'ok', text: '' };
}
