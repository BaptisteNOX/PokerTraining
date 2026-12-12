// Évaluateur de mains (5 à 7 cartes). Score entier : plus grand = meilleure main.
// score = catégorie << 20 | k1 << 16 | k2 << 12 | k3 << 8 | k4 << 4 | k5
import { rankOf, suitOf } from './cards.js';

export const CATEGORIES = [
  'Carte haute', 'Paire', 'Double paire', 'Brelan', 'Quinte', 'Couleur', 'Full', 'Carré', 'Quinte flush',
];

function pack(cat, ranks) {
  let s = cat << 20;
  for (let i = 0; i < 5; i++) s |= (ranks[i] || 0) << (16 - 4 * i);
  return s;
}

function straightHigh(present) {
  for (let h = 14; h >= 5; h--) {
    let ok = true;
    for (let i = 0; i < 5; i++) {
      let r = h - i;
      if (r === 1) r = 14;
      if (!present[r]) { ok = false; break; }
    }
    if (ok) return h;
  }
  return 0;
}

export function evaluate(cards) {
  const rc = new Array(15).fill(0);
  const bySuit = [[], [], [], []];
  for (const c of cards) {
    const r = rankOf(c);
    rc[r]++;
    bySuit[suitOf(c)].push(r);
  }
  // Couleur / quinte flush
  let flush = null;
  for (const s of bySuit) if (s.length >= 5) flush = s.slice().sort((a, b) => b - a);
  if (flush) {
    const present = new Array(15).fill(false);
    for (const r of flush) present[r] = true;
    const sh = straightHigh(present);
    if (sh) return pack(8, [sh]);
  }
  const quads = [], trips = [], pairs = [], singles = [];
  for (let r = 14; r >= 2; r--) {
    if (rc[r] === 4) quads.push(r);
    else if (rc[r] === 3) trips.push(r);
    else if (rc[r] === 2) pairs.push(r);
    else if (rc[r] === 1) singles.push(r);
  }
  const allRanks = [];
  for (let r = 14; r >= 2; r--) if (rc[r] > 0) allRanks.push(r);
  if (quads.length) {
    const q = quads[0];
    const kick = allRanks.find((r) => r !== q) || 0;
    return pack(7, [q, kick]);
  }
  if (trips.length && (trips.length > 1 || pairs.length)) {
    const t = trips[0];
    const p = Math.max(trips[1] || 0, pairs[0] || 0);
    return pack(6, [t, p]);
  }
  if (flush) return pack(5, flush.slice(0, 5));
  const present = rc.map((n) => n > 0);
  const sh = straightHigh(present);
  if (sh) return pack(4, [sh]);
  if (trips.length) {
    const t = trips[0];
    return pack(3, [t, ...allRanks.filter((r) => r !== t).slice(0, 2)]);
  }
  if (pairs.length >= 2) {
    const [a, b] = pairs;
    const kick = allRanks.find((r) => r !== a && r !== b) || 0;
    return pack(2, [a, b, kick]);
  }
  if (pairs.length === 1) {
    const p = pairs[0];
    return pack(1, [p, ...allRanks.filter((r) => r !== p).slice(0, 3)]);
  }
  return pack(0, allRanks.slice(0, 5));
}

export const categoryOf = (score) => score >> 20;
const nib = (score, i) => (score >> (16 - 4 * i)) & 15;

const SING = { 11: 'Valet', 12: 'Dame', 13: 'Roi', 14: 'As' };
const PLUR = { 11: 'Valets', 12: 'Dames', 13: 'Rois', 14: 'As' };
const sing = (r) => SING[r] || String(r);
const plur = (r) => PLUR[r] || String(r);

export function describeHand(score) {
  const cat = categoryOf(score);
  const k = (i) => nib(score, i);
  switch (cat) {
    case 0: return `Carte haute ${sing(k(0))}`;
    case 1: return `Paire de ${plur(k(0))}`;
    case 2: return `Double paire ${plur(k(0))} et ${plur(k(1))}`;
    case 3: return `Brelan de ${plur(k(0))}`;
    case 4: return `Quinte hauteur ${sing(k(0))}`;
    case 5: return `Couleur hauteur ${sing(k(0))}`;
    case 6: return `Full aux ${plur(k(0))} par les ${plur(k(1))}`;
    case 7: return `Carré de ${plur(k(0))}`;
    default: return k(0) === 14 ? 'Quinte flush royale' : `Quinte flush hauteur ${sing(k(0))}`;
  }
}

// Meilleure combinaison de 5 cartes (pour la mettre en évidence) — facultatif, utilisé par l'UI.
export function bestFive(cards) {
  if (cards.length <= 5) return cards.slice();
  const target = evaluate(cards);
  const n = cards.length;
  for (let a = 0; a < n; a++) {
    for (let b = a + 1; b < n; b++) {
      const rest = cards.filter((_, i) => i !== a && i !== b);
      if (rest.length === 5 && evaluate(rest) === target) return rest;
    }
  }
  return cards.slice(0, 5);
}
