// Cartes : entiers 0..51. rang = (c % 13) + 2 (2..14, 14 = As), couleur = floor(c / 13).
// \uFE0E : force l'affichage « texte » (sinon Android affiche des emoji sombres)
export const SUIT_CHARS = ['♠\uFE0E', '♥\uFE0E', '♦\uFE0E', '♣\uFE0E'];
export const RANK_CHARS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];

export const rankOf = (c) => (c % 13) + 2;
export const suitOf = (c) => Math.floor(c / 13);
export const isRed = (c) => suitOf(c) === 1 || suitOf(c) === 2;
export const cardName = (c) => RANK_CHARS[c % 13] + SUIT_CHARS[suitOf(c)];

export function newDeck() {
  return Array.from({ length: 52 }, (_, i) => i);
}

// Entier aléatoire dans [0, n) — cryptographique (rejection sampling), repli sur Math.random.
export function randInt(n) {
  const c = globalThis.crypto;
  if (!c || !c.getRandomValues) return Math.floor(Math.random() * n);
  const buf = new Uint32Array(1);
  const limit = Math.floor(0x100000000 / n) * n;
  let x;
  do {
    c.getRandomValues(buf);
    x = buf[0];
  } while (x >= limit);
  return x % n;
}

// Mélange Fisher-Yates (en place).
export function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = randInt(i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
