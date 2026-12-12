// Helpers d'interface : DOM, cartes, jetons, notifications, sons.
import { RANK_CHARS, SUIT_CHARS, isRed } from '/shared/cards.js';
import { store } from './store.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function el(tag, props = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null) e.append(c.nodeType ? c : document.createTextNode(c));
  return e;
}

export const fmt = (n) => Math.round(n).toLocaleString('fr-FR');
export const pct = (x) => `${Math.round(x * 100)} %`;

// ---------- cartes ----------
export function cardEl(c, { small = false, anim = false, hl = false } = {}) {
  if (c < 0) return el('div', { class: `card back${small ? ' small' : ''}${anim ? ' deal' : ''}`, 'aria-label': 'carte cachée' });
  const rank = RANK_CHARS[c % 13];
  const suit = SUIT_CHARS[Math.floor(c / 13)];
  return el('div', {
    class: `card ${isRed(c) ? 'red' : 'black'}${small ? ' small' : ''}${anim ? ' deal' : ''}${hl ? ' hl' : ''}`,
    'aria-label': `${rank} de ${['pique', 'cœur', 'carreau', 'trèfle'][Math.floor(c / 13)]}`,
  }, el('span', { class: 'r', text: rank }), el('span', { class: 's', text: suit }));
}

export function chipsEl(amount, bb) {
  const n = amount < bb * 2 ? 1 : amount < bb * 10 ? 2 : amount < bb * 50 ? 3 : 4;
  const tone = amount < bb * 2 ? 0 : amount < bb * 10 ? 1 : amount < bb * 50 ? 2 : amount < bb * 200 ? 3 : 4;
  const wrap = el('span', { class: 'chips' });
  for (let i = 0; i < n; i++) wrap.append(el('i', { class: `chip t${tone}` }));
  return wrap;
}

// ---------- notifications ----------
let toastTimer;
export function toast(msg, kind = '') {
  const t = $('#toast');
  t.textContent = msg;
  t.className = `show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = ''; }, 3200);
}

export function confirmBox(message, okLabel = 'Confirmer', cancelLabel = 'Annuler') {
  return new Promise((resolve) => {
    const m = $('#modal');
    const body = $('#modal-body');
    body.replaceChildren(
      el('p', { text: message }),
      el('div', { class: 'row end' },
        el('button', { class: 'btn ghost', text: cancelLabel, onclick: () => { m.classList.add('hidden'); resolve(false); } }),
        el('button', { class: 'btn primary', text: okLabel, onclick: () => { m.classList.add('hidden'); resolve(true); } })),
    );
    m.classList.remove('hidden');
    $('.btn.primary', body).focus();
  });
}

export function modal(contentNodes) {
  const m = $('#modal');
  $('#modal-body').replaceChildren(...contentNodes);
  m.classList.remove('hidden');
  return () => m.classList.add('hidden');
}

// ---------- sons (WebAudio, désactivés par défaut) ----------
let actx;
function beep(freq, dur, type = 'sine', vol = 0.05, delay = 0) {
  if (!store.sound) return;
  try {
    actx ||= new (window.AudioContext || window.webkitAudioContext)();
    const t0 = actx.currentTime + delay;
    const o = actx.createOscillator();
    const g = actx.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(actx.destination);
    o.start(t0); o.stop(t0 + dur + 0.02);
  } catch { /* audio indisponible */ }
}
export const sfx = {
  deal: () => beep(520, 0.07, 'triangle'),
  street: () => { beep(420, 0.06, 'triangle'); beep(560, 0.08, 'triangle', 0.05, 0.07); },
  chip: () => { beep(1000, 0.04, 'square', 0.025); beep(1400, 0.05, 'square', 0.02, 0.05); },
  fold: () => beep(180, 0.12, 'sawtooth', 0.03),
  check: () => beep(650, 0.05, 'sine', 0.05),
  turn: () => beep(880, 0.1, 'sine', 0.06),
  win: () => [523, 659, 784].forEach((f, i) => beep(f, 0.16, 'sine', 0.06, i * 0.12)),
};
