// Section « Apprendre » : règles, classement des mains, glossaire, stratégie, mains de départ, quiz.
import { el, cardEl, pct, fmt } from './ui.js';
import { chen } from '/shared/bot.js';
import { evaluate, describeHand } from '/shared/evaluator.js';
import { shuffle, newDeck, randInt, RANK_CHARS } from '/shared/cards.js';

const R = { 2: 0, 3: 1, 4: 2, 5: 3, 6: 4, 7: 5, 8: 6, 9: 7, T: 8, J: 9, Q: 10, K: 11, A: 12 };
const S = { s: 0, h: 1, d: 2, c: 3 };
const cards = (str) => str.split(' ').map((t) => R[t[0]] + 13 * S[t[1]]);
const cardRow = (str, small = true) => el('span', { class: 'card-row' }, ...cards(str).map((c) => cardEl(c, { small })));

export const TABS = [
  ['regles', 'Règles'], ['mains', 'Classement des mains'], ['glossaire', 'Glossaire'],
  ['strategie', 'Astuces'], ['depart', 'Mains de départ'], ['quiz', 'Quiz'],
];

export function renderLearn(root, tab = 'regles') {
  const nav = el('div', { class: 'subtabs', role: 'tablist' }, ...TABS.map(([id, label]) =>
    el('a', { href: `#/learn/${id}`, class: id === tab ? 'on' : '', role: 'tab', text: label })));
  const body = el('div', { class: 'learn-body' });
  const fn = { regles, mains, glossaire, strategie, depart, quiz }[tab] || regles;
  fn(body);
  root.replaceChildren(el('h1', { text: 'Apprendre le poker' }), nav, body);
}

const h2 = (t) => el('h2', { text: t });
const h3 = (t) => el('h3', { text: t });
const p = (t) => el('p', { text: t });
const ul = (items) => el('ul', {}, ...items.map((i) => el('li', {}, ...(Array.isArray(i) ? i : [i]))));
const b = (t) => el('b', { text: t });
const callout = (title, text, kind = '') => el('div', { class: `callout ${kind}` }, el('b', { text: title }), el('span', { text }));

// ---------------------------------------------------------------- RÈGLES
function regles(root) {
  root.append(
    callout('Argent fictif', 'Ici on joue uniquement avec des jetons virtuels : aucun argent réel n’est en jeu. C’est un terrain d’entraînement.', 'info'),
    h2('But du jeu'),
    p('Le Texas Hold’em No-Limit se joue de 2 à 9 joueurs. Chacun reçoit 2 cartes privées (« cartes fermées ») et 5 cartes communes sont posées au centre. Tu fais la meilleure main de 5 cartes parmi tes 2 cartes et les 5 communes (tu peux utiliser 0, 1 ou 2 cartes de ta main). Tu gagnes le pot soit en ayant la meilleure main au showdown, soit en faisant coucher tous les autres.'),
    h2('Le matériel : bouton et blinds'),
    ul([
      [b('Le bouton (D)'), ' tourne d’un joueur vers la gauche à chaque main. Il parle en dernier après le flop : c’est la meilleure position.'],
      [b('Petite blind (SB)'), ' : le joueur à gauche du bouton mise obligatoirement une demi-mise minimale.'],
      [b('Grosse blind (BB)'), ' : le suivant mise la mise minimale. Les blinds créent un pot de départ et forcent l’action.'],
      [b('Heads-up (à 2)'), ' : le bouton est aussi petite blind et parle en premier avant le flop, en dernier après.'],
    ]),
    h2('Déroulement d’une main'),
    ul([
      [b('1. Pré-flop'), ' : chacun reçoit 2 cartes. Premier tour d’enchères : le joueur à gauche de la grosse blind parle en premier.'],
      [b('2. Flop'), ' : 3 cartes communes. Deuxième tour d’enchères, en commençant à gauche du bouton.'],
      [b('3. Turn'), ' : 1 quatrième carte commune. Troisième tour d’enchères.'],
      [b('4. River'), ' : 1 cinquième et dernière carte commune. Dernier tour d’enchères.'],
      [b('5. Showdown'), ' : les joueurs restants montrent leurs cartes ; la meilleure main remporte le pot.'],
    ]),
    h2('Tes actions'),
    ul([
      [b('Se coucher (fold)'), ' : tu abandonnes la main et ce que tu y as mis.'],
      [b('Checker'), ' : passer la parole sans miser, possible seulement si personne n’a misé avant toi dans ce tour.'],
      [b('Suivre (call)'), ' : payer la mise en cours pour rester dans la main.'],
      [b('Miser / Relancer (bet / raise)'), ' : augmenter la mise. En No-Limit tu peux miser tout ce que tu as devant toi, à tout moment.'],
      [b('Tapis (all-in)'), ' : miser tous tes jetons.'],
    ]),
    callout('Mise et relance minimales', 'Une mise ouverte vaut au moins la grosse blind. Une relance doit au moins égaler la dernière relance (ex. : mise de 100, relance de 100 de plus → minimum « à 200 »). Un tapis plus petit que la relance minimale est autorisé mais il ne rouvre pas les enchères pour ceux qui ont déjà parlé.'),
    h2('Tapis, pots secondaires et égalités'),
    p('Si un joueur est tapis pour moins que les autres, il ne peut gagner que la part du pot à laquelle il a contribué : on forme alors un pot principal et un ou plusieurs pots secondaires (side pots) auxquels seuls les joueurs ayant misé assez peuvent prétendre. Exemple : A (100), B (300) et C (600) vont tous à tapis ; C reprend 300 que personne n’a pu suivre. Le pot principal (3 × 100) revient à la meilleure main des trois ; le pot secondaire (2 × 200) à la meilleure main entre B et C.'),
    p('En cas d’égalité parfaite, le pot est partagé. Le jeton impair va au premier joueur à gauche du bouton.'),
    p('Les couleurs n’ont aucune valeur relative : deux mains avec les mêmes rangs sont à égalité, quelle que soit la couleur.'),
    h2('Les « kickers »'),
    p('Si deux joueurs ont la même combinaison (par exemple une paire de Rois), la meilleure carte restante (le kicker) les départage. As-Roi-… bat Roi-Dame-… avec une même paire d’As sur la table.'),
  );
}

// ---------------------------------------------------------------- MAINS
const HANDS = [
  ['Quinte flush royale', '10-V-D-R-As de la même couleur. Imbattable.', 'As Ks Qs Js Ts'],
  ['Quinte flush', '5 cartes qui se suivent, de la même couleur.', '9h 8h 7h 6h 5h'],
  ['Carré', '4 cartes de même valeur.', 'Qs Qh Qd Qc 4h'],
  ['Full', 'Un brelan + une paire.', 'Js Jh Jd 8c 8s'],
  ['Couleur', '5 cartes de la même couleur (pas qui se suivent).', 'Ad Td 8d 5d 2d'],
  ['Quinte', '5 cartes qui se suivent, couleurs mélangées. L’As peut compter 1 (A-2-3-4-5, la « roue ») ou 14.', '9c 8h 7d 6s 5c'],
  ['Brelan', '3 cartes de même valeur.', '7s 7h 7d Kc 2h'],
  ['Double paire', 'Deux paires différentes.', 'As Ah 9d 9c 4s'],
  ['Paire', '2 cartes de même valeur.', 'Ks Kh Td 6c 3s'],
  ['Carte haute', 'Aucune combinaison : la plus haute carte compte.', 'As Jh 8d 5c 2s'],
];

function mains(root) {
  root.append(
    p('Du plus fort (en haut) au plus faible (en bas). Une combinaison plus haute bat toujours une combinaison plus basse.'),
    ...HANDS.map(([name, desc, ex], i) => el('div', { class: 'hand-row' },
      el('div', { class: 'hr-n', text: String(i + 1) }),
      el('div', { class: 'hr-t' }, el('b', { text: name }), el('div', { class: 'muted', text: desc })),
      cardRow(ex))),
    callout('Astuce', 'Les mains les plus fréquentes sont les plus faibles. Environ 50 % des mains finales sont « au mieux une paire ». Une couleur (≈ 3 %) ou un full (≈ 2,6 %) sont rares : quand tu en as une, mise pour la valeur !'),
  );
}

// ---------------------------------------------------------------- GLOSSAIRE
const GLOSS = [
  ['Outs', 'Les cartes restantes qui améliorent ta main (ex. : 9 cartes de cœur pour compléter une couleur).'],
  ['Cote du pot (pot odds)', 'Rapport entre ce que tu dois payer et ce que tu peux gagner. Payer 50 pour gagner 150 (pot + mise) → il te faut 50 / (150 + 50) = 25 % d’équité.'],
  ['Équité', 'Ta probabilité de gagner (ou de partager) le pot si les cartes étaient distribuées jusqu’au bout.'],
  ['Position', 'Ta place par rapport au bouton. Parler en dernier (bouton) est un avantage énorme : tu vois ce que font les autres avant de décider.'],
  ['Range', 'L’ensemble des mains que peut avoir un joueur dans une situation donnée.'],
  ['C-bet (continuation bet)', 'Mise au flop de celui qui a relancé avant le flop, qu’il ait touché ou non.'],
  ['3-bet', 'Relance de la relance pré-flop (la blind = 1ère mise, l’ouverture = 2e, la relance = 3e).'],
  ['Value bet', 'Mise faite avec une main forte pour se faire payer par des mains plus faibles.'],
  ['Bluff', 'Mise faite avec une main faible pour faire coucher une meilleure main.'],
  ['Semi-bluff', 'Mise avec un tirage : tu peux gagner si l’adversaire se couche ou si tu touches ta carte.'],
  ['Slow-play', 'Jouer une main très forte passivement pour piéger.'],
  ['Tirage (draw)', 'Main incomplète à laquelle il manque une ou deux cartes (tirage couleur, quinte…).'],
  ['SPR', 'Stack-to-pot ratio : tapis effectif ÷ pot. Un SPR faible → engage-toi avec une bonne paire ; un SPR élevé → il faut des mains fortes.'],
  ['Tilt', 'État émotionnel (colère, frustration) qui fait jouer n’importe comment. À éviter absolument.'],
  ['Bankroll', 'L’argent réservé au poker. Ici : tes jetons fictifs ; la gérer c’est ne pas tout risquer sur une seule table.'],
  ['BB (big blind)', 'Unité de mesure : on exprime souvent les tapis et mises en BB (ex. : 100 BB).'],
  ['Showdown', 'Dévoilement des cartes à la fin de la main.'],
  ['Kicker', 'Carte d’appoint qui départage deux mains identiques.'],
  ['Nuts', 'La meilleure main possible sur un board donné.'],
  ['Limp', 'Compléter la grosse blind au lieu de relancer (en général peu recommandé).'],
  ['Fold equity', 'Les chances de gagner le pot simplement parce que l’adversaire se couche.'],
  ['UTG / MP / CO / BTN', 'Positions : Under The Gun (premier à parler), Middle Position, Cut-Off (juste avant le bouton), Button.'],
];
function glossaire(root) {
  root.append(el('dl', { class: 'gloss' }, ...GLOSS.flatMap(([t, d]) => [el('dt', { text: t }), el('dd', { text: d })])));
}

// ---------------------------------------------------------------- STRATÉGIE
function strategie(root) {
  root.append(
    h2('Pour débuter'),
    ul([
      [b('Joue moins de mains. '), 'La plus grosse erreur des débutants : jouer trop de mains faibles (K-7, Q-4…). Se coucher souvent avant le flop est normal : on joue environ 15–25 % des mains.'],
      [b('La position est reine. '), 'Plus tu parles tard, plus tu peux jouer large. Depuis le bouton tu peux ouvrir ~35 % des mains ; depuis les premières positions, seulement ~12–15 %.'],
      [b('Relance, ne « limpe » pas. '), 'Entrer en payant juste la blind te donne peu de pouvoir : en relançant tu peux gagner le pot tout de suite.'],
      [b('Mise de valeur. '), 'Quand tu as une main forte, mise ! Tu veux être payé par des mains plus faibles.'],
      [b('Ne paie pas tout. '), 'Une simple paire ne bat pas une grosse mise sur un board dangereux. Se coucher est gratuit, payer ne l’est pas.'],
      [b('Observe. '), 'Qui bluffe souvent ? Qui ne mise que quand il a une main ? Noter ça vaut de l’or.'],
    ]),
    h2('Cotes du pot et équité : la règle du 2 et du 4'),
    p('Pour estimer rapidement tes chances de toucher ta carte :'),
    ul([
      'Au flop (2 cartes à venir) : outs × 4 ≈ % de toucher d’ici la river.',
      'Au turn (1 carte à venir) : outs × 2 ≈ % de toucher à la river.',
      'Tirage couleur = 9 outs · tirage quinte ouvert = 8 outs · tirage quinte ventrale = 4 outs · deux cartes supérieures = 6 outs.',
    ]),
    callout('Exemple', 'Tu as un tirage couleur au flop (9 outs → ≈ 36 %). L’adversaire mise 50 dans un pot de 100 : tu dois payer 50 pour gagner 150 → il te faut 25 %. Tu es rentable de payer ! Si la mise était de 150 pour un pot de 100, tu aurais besoin de 150 / 400 = 37,5 % : limite.'),
    h2('Niveau intermédiaire'),
    ul([
      [b('Bluffs avec un plan. '), 'Un bon bluff raconte une histoire cohérente (relance avant le flop, mise au flop, mise au turn…) et cible un adversaire qui peut se coucher. Évite de bluffer des « calling stations » ou à 4 adversaires.'],
      [b('Semi-bluffe tes tirages. '), 'Avec 8–9 outs, miser ou relancer te donne deux façons de gagner.'],
      [b('Adapte tes mises. '), 'Sur un board mouillé (couleurs/quintes possibles) mise plus gros pour faire payer les tirages ; sur un board sec, plus petit.'],
      [b('Taille de mise. '), 'Valeur : ½ à ¾ du pot. Bluff : même taille que tes mises de valeur, pour ne pas être lisible.'],
      [b('Joue le tapis effectif. '), 'Avec 100 BB, une bonne paire ne se joue pas comme avec 20 BB. Pense au SPR.'],
    ]),
    h2('Niveau avancé'),
    ul([
      [b('Raisonne en ranges, pas en mains. '), 'Demande-toi : « Quelles mains mon adversaire joue-t-il ainsi ? » plutôt que « A-t-il A-K ? ».'],
      [b('Équilibre tes lignes. '), 'Mélange value bets et bluffs dans les mêmes situations pour ne pas être exploité.'],
      [b('Exploite les tendances. '), 'Contre un joueur qui se couche trop, bluffe plus ; contre un joueur qui paie trop, bluffe moins et value-bet plus fin.'],
      [b('Gère la variance. '), 'Même avec les meilleures décisions tu perdras souvent. Juge-toi sur tes décisions (la « Revue de main »), pas sur les résultats.'],
    ]),
    h2('Gérer sa bankroll'),
    ul([
      'Ne mets jamais toute ta bankroll sur une seule table : un buy-in de 100 BB représente idéalement 1 à 5 % de ton capital.',
      'Si ta bankroll baisse, descends de limites (blinds plus petites) plutôt que de « tenter de se refaire ».',
      'Fixe-toi un stop-loss (ex. : arrêter après avoir perdu 3 buy-ins) pour éviter le tilt.',
    ]),
    h2('Erreurs classiques'),
    ul([
      'Jouer trop de mains faibles, surtout hors de position.',
      'Payer « pour voir » face à de grosses mises avec une paire faible.',
      'Bluffer trop souvent contre plusieurs adversaires.',
      'Ne pas miser ses mains fortes (« slow-play » à l’excès) et laisser les tirages arriver gratuitement.',
      'Jouer sous l’effet du tilt après un mauvais coup.',
      'Ignorer la taille des mises de l’adversaire : elle raconte beaucoup.',
    ]),
  );
}

// ---------------------------------------------------------------- MAINS DE DÉPART
function depart(root) {
  const ranks = ['A', 'K', 'Q', 'J', 'T', '9', '8', '7', '6', '5', '4', '3', '2'];
  const grid = el('div', { class: 'sh-grid', role: 'table', 'aria-label': 'Tableau des mains de départ' });
  for (let i = 0; i < 13; i++) {
    for (let j = 0; j < 13; j++) {
      const hi = Math.min(i, j);
      const lo = Math.max(i, j);
      const suited = i < j;
      const pair = i === j;
      const c1 = R[ranks[hi]];
      const c2 = R[ranks[lo]] + (pair || suited ? (pair ? 13 : 0) : 13);
      const c1c = c1; // pique
      const sc = chen([c1c, pair ? c2 : suited ? c2 : c2]);
      const cls = sc >= 12 ? 'prem' : sc >= 9 ? 'strong' : sc >= 7 ? 'ok' : sc >= 5.5 ? 'late' : 'fold';
      const label = ranks[hi] + ranks[lo] + (pair ? '' : suited ? 's' : 'o');
      grid.append(el('div', { class: `sh ${cls}`, title: `${label} — score ${sc}`, text: label }));
    }
  }
  root.append(
    p('Ce tableau classe les 169 mains de départ avec la formule de Chen. Lecture : la diagonale = paires, au-dessus = mains assorties (s = suited, même couleur), en dessous = mains dépareillées (o = offsuit).'),
    el('div', { class: 'sh-legend' },
      el('span', { class: 'sh prem', text: 'Premium' }), el('span', { text: 'Relance (et 3-bet) de n’importe quelle position' }),
      el('span', { class: 'sh strong', text: 'Forte' }), el('span', { text: 'Ouvre de toute position, suis une relance' }),
      el('span', { class: 'sh ok', text: 'Jouable' }), el('span', { text: 'Ouvre depuis le milieu / la fin' }),
      el('span', { class: 'sh late', text: 'Position tardive' }), el('span', { text: 'Seulement depuis le CO / le bouton (ou vol de blinds)' }),
      el('span', { class: 'sh fold', text: 'À jeter' }), el('span', { text: 'Couche-toi sans regret' })),
    grid,
    callout('À retenir', 'Plus tu es proche du bouton, plus tu peux élargir. En position précoce (UTG), reste sur Premium + Forte. Face à une relance, rétrécis : seulement Premium et Forte.'),
  );
}

// ---------------------------------------------------------------- QUIZ
const OUTS_Q = [
  { q: 'Tu as A♥ K♥ et le flop est 7♥ 2♥ 9♣. Combien d’outs pour compléter la couleur ?', a: 9, ex: '13 cœurs − 4 déjà visibles (2 dans ta main, 2 au flop) = 9.', cards: 'Ah Kh 7h 2h 9c' },
  { q: 'Tu as 8♠ 9♦ et le flop est 6♣ 7♥ K♠ (tirage de quinte ouvert). Combien d’outs ?', a: 8, ex: 'Quatre 5 et quatre 10 complètent la quinte : 4 + 4 = 8.', cards: '8s 9d 6c 7h Ks' },
  { q: 'Tu as 8♠ 9♦ et le flop est 5♣ 7♥ K♠ (tirage de quinte ventrale). Combien d’outs ?', a: 4, ex: 'Seuls les quatre 6 complètent la quinte.', cards: '8s 9d 5c 7h Ks' },
  { q: 'Tu as A♣ K♦ et le flop est 4♠ 8♥ 10♣. Combien d’outs pour toucher une paire (As ou Roi) ?', a: 6, ex: '3 As + 3 Rois = 6 outs.', cards: 'Ac Kd 4s 8h Tc' },
  { q: 'Tu as 8♥ 9♥ et le flop est 6♥ 7♣ 2♥. Tu as un tirage couleur ET un tirage de quinte ouvert. Combien d’outs au total (sans double compter) ?', a: 15, ex: '9 cœurs + 8 cartes de quinte − 2 qui comptent dans les deux (5♥ et T♥) = 15.', cards: '8h 9h 6h 7c 2h' },
  { q: 'Tu as 7♠ 7♦ et le flop est A♣ K♥ 2♠. Combien d’outs pour toucher un brelan ?', a: 2, ex: 'Il reste deux 7 dans le paquet.', cards: '7s 7d Ac Kh 2s' },
];

function quiz(root) {
  const state = { n: 0, score: 0, cur: null };
  const box = el('div', { class: 'quiz' });
  const head = el('div', { class: 'quiz-head' });
  root.append(p('Teste-toi ! Reconnaître la meilleure main, compter ses outs et calculer la cote du pot sont les bases du poker.'), head, box);

  function next() {
    const kinds = ['winner', 'outs', 'odds', 'winner'];
    const kind = kinds[randInt(kinds.length)];
    state.cur = { winner: qWinner, outs: qOuts, odds: qOdds }[kind]();
    state.n++;
    show();
  }
  function show() {
    const q = state.cur;
    head.textContent = `Question ${state.n} · Score : ${state.score}/${state.n - (q.answered ? 0 : 1)}`;
    const fb = el('div', { class: 'quiz-fb' });
    const opts = el('div', { class: 'quiz-opts' }, ...q.options.map((o, i) => el('button', {
      class: 'btn', onclick: (e) => {
        if (q.answered) return;
        q.answered = true;
        const ok = i === q.correct;
        if (ok) state.score++;
        e.currentTarget.classList.add(ok ? 'right' : 'wrong');
        opts.children[q.correct].classList.add('right');
        fb.className = `quiz-fb ${ok ? 'ok' : 'ko'}`;
        fb.textContent = (ok ? '✅ Bravo ! ' : '❌ Pas tout à fait. ') + q.explain;
        head.textContent = `Question ${state.n} · Score : ${state.score}/${state.n}`;
        nextBtn.hidden = false;
      },
    }, ...(Array.isArray(o) ? o : [o]))));
    const nextBtn = el('button', { class: 'btn primary', text: 'Question suivante ▶', hidden: true, onclick: next });
    box.replaceChildren(el('h3', { text: q.title }), q.visual || '', opts, fb, nextBtn);
  }

  function qWinner() {
    for (;;) {
      const d = shuffle(newDeck());
      const board = d.slice(0, 5);
      const A = d.slice(5, 7);
      const B = d.slice(7, 9);
      const sa = evaluate(A.concat(board));
      const sb = evaluate(B.concat(board));
      if (sa === sb || (sa >> 20) === 0 && (sb >> 20) === 0) continue;
      const winA = sa > sb;
      const visual = el('div', { class: 'qv' },
        el('div', {}, el('span', { class: 'muted', text: 'Board : ' }), el('span', { class: 'card-row' }, ...board.map((c) => cardEl(c, { small: true })))));
      return {
        title: 'Quelle main gagne au showdown ?', visual,
        options: [
          [el('span', { class: 'muted', text: 'Joueur A ' }), el('span', { class: 'card-row' }, ...A.map((c) => cardEl(c, { small: true })))],
          [el('span', { class: 'muted', text: 'Joueur B ' }), el('span', { class: 'card-row' }, ...B.map((c) => cardEl(c, { small: true })))],
        ],
        correct: winA ? 0 : 1,
        explain: `A : ${describeHand(sa)} — B : ${describeHand(sb)}.`,
      };
    }
  }
  function qOuts() {
    const q = OUTS_Q[randInt(OUTS_Q.length)];
    const opts = [...new Set([q.a, 4, 6, 8, 9, 12, 15, 2])].filter((x) => x !== q.a);
    const wrong = shuffle(opts).slice(0, 3);
    const all = shuffle([q.a, ...wrong]);
    return { title: q.q, visual: el('div', { class: 'qv' }, cardRow(q.cards, false)), options: all.map((x) => `${x} outs`), correct: all.indexOf(q.a), explain: q.ex };
  }
  function qOdds() {
    const pot = [100, 200, 300, 400, 600][randInt(5)];
    const frac = [0.25, 0.5, 0.75, 1][randInt(4)];
    const bet = pot * frac;
    const need = bet / (pot + 2 * bet);
    const correct = Math.round(need * 100);
    const set = new Set([correct]);
    while (set.size < 4) set.add(Math.max(5, Math.min(60, correct + [-10, -7, -5, -3, 3, 5, 8, 12][randInt(8)])));
    const all = shuffle([...set]);
    return {
      title: `Le pot est de ${fmt(pot)} et ton adversaire mise ${fmt(bet)}. Quelle équité minimale te faut-il pour que suivre soit rentable ?`,
      visual: '', options: all.map((x) => `${x} %`), correct: all.indexOf(correct),
      explain: `Tu paies ${fmt(bet)} pour gagner ${fmt(pot + bet)} : il te faut ${fmt(bet)} / (${fmt(pot + bet)} + ${fmt(bet)}) = ${pct(need)}.`,
    };
  }
  next();
}
