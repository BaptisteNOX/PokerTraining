// Estimation d'équité par simulation Monte Carlo (contre des mains adverses aléatoires).
import { evaluate } from './evaluator.js';

export function equity(hole, board, nOpp, sims = 200) {
  nOpp = Math.max(1, nOpp);
  const used = new Set([...hole, ...board]);
  const deck = [];
  for (let c = 0; c < 52; c++) if (!used.has(c)) deck.push(c);
  const need = 5 - board.length;
  const m = need + 2 * nOpp;
  let score = 0;
  for (let s = 0; s < sims; s++) {
    for (let i = 0; i < m; i++) {
      const j = i + Math.floor(Math.random() * (deck.length - i));
      const t = deck[i]; deck[i] = deck[j]; deck[j] = t;
    }
    const full = board.concat(deck.slice(0, need));
    const me = evaluate(hole.concat(full));
    let lost = false;
    let ties = 0;
    for (let o = 0; o < nOpp && !lost; o++) {
      const a = deck[need + 2 * o];
      const b = deck[need + 2 * o + 1];
      const sc = evaluate([a, b, ...full]);
      if (sc > me) lost = true;
      else if (sc === me) ties++;
    }
    if (!lost) score += 1 / (1 + ties);
  }
  return score / sims;
}

// Outs : cartes (parmi celles non vues) qui améliorent la catégorie de la main au flop/turn.
export function countOuts(hole, board) {
  if (board.length < 3 || board.length > 4) return { count: 0, cards: [] };
  const used = new Set([...hole, ...board]);
  const now = evaluate(hole.concat(board)) >> 20;
  const cards = [];
  let strong = 0; // outs qui complètent un vrai tirage (quinte, couleur, full…)
  for (let c = 0; c < 52; c++) {
    if (used.has(c)) continue;
    const after = evaluate(hole.concat(board, [c])) >> 20;
    // une carte est un "out" si elle fait monter la catégorie de la main (paire -> brelan, tirage -> couleur…)
    if (after > now) {
      cards.push(c);
      if (after >= 4 && now < 4) strong++;
    }
  }
  return { count: cards.length, cards, strong };
}
