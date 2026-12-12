# Prompt à donner à Claude Code

> Copie tout ce qui est sous la ligne dans une nouvelle session Claude Code ouverte dans ce dossier.

---

Dans ce dossier, construis un site web de **poker Texas Hold'em No-Limit** pour m'entraîner, avec de l'**argent fictif** uniquement (aucun vrai paiement, aucune notion d'argent réel). Je veux pouvoir jouer **contre des robots** et **contre d'autres joueurs humains** en ligne. Le site doit aussi m'apprendre : règles complètes et astuces.

## Stack
- Front : HTML/CSS/JavaScript (ou TypeScript) sans framework lourd, ou Vite + vanilla. Interface en **français**, responsive (PC + mobile).
- Back : Node.js + Express + WebSocket (`ws` ou Socket.IO) pour le multijoueur en temps réel.
- Le serveur est **autoritaire** : il mélange, distribue, valide les actions et ne révèle à chaque client que ses propres cartes (anti-triche).
- Un `README.md` avec les commandes pour installer et lancer (`npm install`, `npm start`) et l'URL locale.
- Pas de dépendances inutiles. Code propre, découpé en modules (moteur de jeu séparé de l'UI et du réseau).

## Moteur de jeu (module pur, testé)
- Paquet de 52 cartes, mélange Fisher-Yates avec `crypto.randomInt`.
- Déroulé complet : blinds (small/big), bouton qui tourne, préflop / flop / turn / river / showdown.
- Actions : fold, check, call, bet, raise, all-in. Validation stricte (mise minimale = dernière relance, relance incomplète d'un all-in, etc.).
- **Side pots** corrects en cas de plusieurs all-in, égalités (split pot, jetons impairs), joueur éliminé.
- Évaluateur de mains fiable (quinte flush royale → carte haute, kickers, quinte A-2-3-4-5).
- Tests unitaires (Vitest/Jest ou `node:test`) : évaluateur, comparaison de mains, side pots, tours d'enchères. Les tests doivent passer.

## Argent fictif
- Chaque joueur démarre avec une bankroll fictive (ex. 10 000 jetons), sauvegardée (localStorage pour le solo, serveur/fichier JSON ou SQLite pour le multijoueur).
- Bouton « recharger » si on est à zéro. Historique des gains/pertes et statistiques simples (mains jouées, % gagnées, plus gros pot).
- Mention claire sur le site : « Argent fictif, aucun gain réel ».

## Modes de jeu
1. **Solo contre robots** : choix de la table (2 à 9 joueurs), des blinds, du stack de départ, de la difficulté.
2. **Multijoueur** : création de tables avec code/lien d'invitation, pseudo, lobby listant les tables ouvertes, spectateurs optionnels, possibilité de **mélanger humains et robots** sur la même table. Gérer déconnexion/reconnexion (timer d'action avec fold/check automatique, joueur « sit-out »).
3. **Mode entraînement** : voir ci-dessous.

## Robots (IA) : ni imbattables ni nuls
Trois niveaux sélectionnables, **jamais de triche** (les bots ne voient pas les cartes des autres ni le paquet) :
- **Débutant** : joue trop de mains, call trop souvent, relance rarement, se couche mal face aux grosses mises, bluff presque jamais.
- **Intermédiaire** : ranges de départ raisonnables selon la position, calcule sa force de main (Monte Carlo rapide sur quelques centaines de simulations) et les **pot odds**, mise pour la valeur, bluffe à fréquence modérée, continuation bet.
- **Avancé** : ranges serrées-agressives selon la position, tient compte du nombre d'adversaires, de la taille du pot, du stack effectif (SPR), mélange bluffs/value, sizing variable, tendance à adapter son jeu aux adversaires (agressivité observée). Il reste **battable** : introduire volontairement un peu d'aléatoire (erreurs de sizing, mauvais folds/calls occasionnels, ~5-10 %).
- Chaque bot a un **style** (serré/lâche, passif/agressif) et un prénom, pour des tables variées.
- Délai de réflexion aléatoire (0,8 à 3 s) pour que ça paraisse naturel.
- Le bot est un module isolé avec une interface simple `decide(gameStateVisible) → action`, avec des tests (ex. ne jamais faire une action illégale, ne jamais se coucher avec la nuts quand il peut checker).

## Interface de table
- Table ovale avec sièges, cartes animées, jetons, pot, cartes communes, bouton dealer, blinds visibles, timer d'action.
- Barre d'actions : Fold / Check / Call (montant) / Raise avec slider + boutons rapides (½ pot, ¾ pot, pot, all-in).
- Journal des actions de la main, historique des mains précédentes, révélation au showdown avec nom de la combinaison gagnante.
- Sons optionnels (coupables via un bouton), thème sombre agréable, accessibilité clavier basique.

## Apprentissage : règles et astuces
Une section **« Apprendre »** accessible depuis le menu, en français clair :
- **Règles complètes** : but du jeu, déroulé d'une main, rôle du bouton/blinds, tours d'enchères, actions, side pots, égalités, **classement des mains** avec exemples visuels en cartes.
- **Glossaire** (outs, pot odds, position, range, c-bet, tilt, bankroll, etc.).
- **Astuces stratégiques** par niveau : sélection des mains de départ (tableau des mains par position), importance de la position, pot odds et équité (règle du 2 et du 4), quand bluffer, gérer sa bankroll, lire les adversaires, erreurs classiques des débutants.
- **Mode coach** activable en partie : affiche en direct la force de ma main, mes outs, mon équité estimée, les pot odds, et une suggestion (« Call correct : pot odds 3:1, équité 35 % ») avec la raison. Option pour le désactiver.
- **Revue de main** après chaque main : « tu aurais pu relancer ici », erreurs principales signalées.
- Mini-quiz (reconnaître la meilleure main, calculer des outs).

## Qualité
- Gérer tous les cas limites (heads-up : le bouton est small blind ; joueur all-in qui ne peut pas relancer ; main interrompue par déconnexion).
- Aucune clé/secret en dur, validation de toutes les entrées côté serveur, limite de débit basique sur les WebSockets.
- Avance par étapes : 1) moteur + tests, 2) solo contre bots avec UI, 3) section Apprendre + coach, 4) multijoueur, 5) polish. À la fin de chaque étape, lance les tests, vérifie dans le navigateur que ça marche, puis résume ce qui est fait avant de passer à la suivante.
- Termine en me donnant les commandes pour lancer le site et une courte liste d'idées d'amélioration (tournois, classement, comptes).
