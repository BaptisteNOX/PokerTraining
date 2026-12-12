# ♠ Poker Training — Texas Hold'em à argent fictif

Site d'entraînement au poker **Texas Hold'em No-Limit** : joue contre des robots de trois niveaux, ou en multijoueur avec des amis (humains + robots sur la même table). **Argent 100 % fictif** : aucun paiement, aucun gain réel.

Chaque joueur a un **compte** (pseudo + mot de passe) avec un solde conservé d'une partie à l'autre, et reçoit **un bonus chaque jour** pour pouvoir toujours rejouer. Un **compte administrateur** permet de gérer les joueurs, l'argent et les tables en cours.

## Lancer le site (sur ton PC)

Prérequis : **Node.js ≥ 22.13** (SQLite est intégré, rien à compiler).

```powershell
npm install
npm run init-db
npm start
```

`npm run init-db` crée la base `data/poker.db` et le compte **admin** : son mot de passe temporaire est affiché (et, si le serveur le crée lui-même, écrit dans `data/admin-initial-password.txt`). Il est à changer à la première connexion.

Ouvre ensuite <http://localhost:3000>. Pour inviter des amis sur ton réseau local : `npm run start:lan`.

## Installer sur un Raspberry Pi

Tout est prêt dans [`deploy/`](deploy/) : script d'installation, service systemd durci, sauvegarde quotidienne, exemple HTTPS. Pas à pas : [deploy/README-RASPBERRY.md](deploy/README-RASPBERRY.md).

```bash
sudo bash deploy/install-pi.sh
```

## Comptes, argent, bonus quotidien

- **Inscription** libre (ou fermée / sur code d'invitation, voir `deploy/sitepoker.env.example`) : 10 000 jetons de départ.
- **Bonus quotidien** : +2 000 jetons crédités automatiquement une fois par jour (heure `Europe/Paris`), même si ton solde est à zéro. Réglable : `DAILY_BONUS`, `START_BALANCE`.
- **L'argent est géré par le serveur** (SQLite). Quand tu t'assois, ton buy-in est déduit du solde ; quand tu pars, tes jetons te sont rendus. Si le serveur redémarre ou plante, tout le monde est remboursé. Chaque mouvement est dans un journal.
- Même le mode **solo** passe par le serveur (table privée avec robots), pour que le solde ne puisse pas être falsifié.

## Apparence : vintage et mobile

- Thème « casino vintage » (bois, laiton, feutre vert, cartes crème, polices système, aucune ressource externe).
- **Responsive téléphone** : barre d'onglets en bas, table plein écran, barre d'actions collée en bas, Coach / Journal / Historique / Revue dans une feuille qui monte du bas (bouton 📋), formulaires tactiles, zones de sécurité (encoche), mode paysage.

## Application Android

Dossier [`android/`](android/) — un WebView qui ouvre le site (mêmes comptes) et, si le serveur est éteint, affiche **« Les serveurs ne sont pas lancés »** avec un formulaire de commentaire qui prévient le propriétaire par e-mail (`baptiste.barre.17@gmail.com`). APK prêt à installer : `android/dist/PokerTraining-debug.apk`. Détails, réglages et compilation : [android/README.md](android/README.md).

## Compte administrateur

Connecte-toi avec `admin` → onglet **Admin** (visible uniquement pour les admins) :

| Onglet | Possibilités |
|---|---|
| **Joueurs** | donner / retirer / définir le solde, bannir ou réactiver, réinitialiser un mot de passe, promouvoir/rétrograder un admin, journal d'un joueur, voir qui est en ligne ou à une table |
| **Tables en cours** | modifier le tapis d'un joueur en pleine partie, expulser (jetons rendus), pause/reprise, changer les blinds (à la main suivante), ajouter/retirer des robots, annoncer un message à la table, observer, fermer (tout le monde remboursé) |
| **Journal** | toutes les opérations d'argent (achat, gain, bonus, actions admin avec leur auteur) |
| **Annonce** | message affiché à tous les joueurs connectés |

En ligne de commande (utile si tu perds l'accès) : `npm run admin -- reset-password admin`, `give <pseudo> <montant>`, `list`, `create-admin <pseudo>`, `backup`.

## Ce que contient le jeu

| Section | Contenu |
|---|---|
| **Solo** | 1 à 8 robots, blinds de 10/20 à 500/1 000, buy-in, difficulté (Débutant / Intermédiaire / Avancé / Mixte), vitesse. |
| **Multijoueur** | Lobby, tables publiques ou privées (code à 4 lettres + lien), 2 à 9 places, robots ajoutables, spectateurs, minuteur d'action (couche/check automatique, puis « absent »), reprise du siège si tu recharges la page. |
| **Apprendre** | Règles complètes, classement des mains, glossaire, astuces, tableau des 169 mains de départ, quiz. |
| **Coach** | Force de la main, équité, outs, cote du pot, **conseil expliqué**, astuces ; **revue de main** après chaque main. |

Raccourcis à la table : `F` se coucher · `C` check/suivre · `R` relancer · `A` tapis.

## Règles implémentées

Blinds et bouton qui tourne (heads-up : le bouton est petite blind), pré-flop → showdown, mise et relance minimales, **relance incomplète d'un tapis court qui ne rouvre pas les enchères**, **pots secondaires** corrects, égalités (jeton impair à gauche du bouton), mise non payée rendue, tapis avec tirage automatique du board, joueurs éliminés, déconnexions.

## Les robots : ni imbattables, ni nuls

Ils ne voient jamais les cartes des autres ni le paquet ; chacun a un niveau et un style aléatoire. **Débutant** : joue trop de mains, paie trop (~20 % d'erreurs volontaires). **Intermédiaire** : positions + équité Monte Carlo + cote du pot. **Avancé** : ranges serrées, plus de bluffs, s'adapte à l'agressivité de l'adversaire, ~7 % d'erreurs volontaires. Calibration (`npm run simulate`, 700 mains) : ≈ −74 / +21 / +53 bb/100. Réglages dans `shared/bot.js`.

## Architecture

```
shared/        Code commun navigateur + serveur : cartes, évaluateur, moteur (game), équité, robots, salle (room)
server/        app.js (API, WebSocket, admin), db.js (SQLite), auth.js (mots de passe, sessions), server.js (démarrage)
public/        Interface (HTML/CSS/JS sans framework) : table, coach, Apprendre, admin
scripts/       admin-cli.js (base + comptes), backup.js, simulate.js
deploy/        Raspberry : install-pi.sh, service systemd, sauvegardes, Caddyfile, guide
android/       Application Android (WebView + écran serveur éteint)
docs/          REVUE-ROBUSTESSE.md : revue des risques de « casse »
test/          51 tests (node:test)
```

## Tests et revue

```powershell
npm test
```

Couvre l'évaluateur, le moteur (side pots, relances, 1 500 mains aléatoires), les robots, la conservation des jetons avec départs aléatoires, la base (solde, escrow, bonus, remboursement), les comptes (inscription, connexion, verrouillage, CSRF), le multijoueur (cartes cachées, remboursement, redémarrage/crash), l'admin (droits, argent, bannissement, tables) et la sécurité des requêtes.

➡️ La **revue des risques** (problèmes trouvés et corrigés, risques restants, ce qui n'a pas pu être vérifié) est dans [docs/REVUE-ROBUSTESSE.md](docs/REVUE-ROBUSTESSE.md).

## Idées pour la suite

Tournois (blinds croissantes), classement entre amis, chat de table, historique de mains exportable, récupération de mot de passe par e-mail, thèmes de table, statistiques de style (VPIP/PFR).

## CI/CD (GitHub Actions)

Dépôt : <https://github.com/BaptisteNOX/PokerTraining>. À chaque modification poussée sur `main` (ou chaque Pull Request) :

| Workflow | Quand | Ce qu'il fait |
|---|---|---|
| **CI** (`ci.yml`) | chaque push / PR | `npm ci` + `npm test` sur Node 22 et 24 |
| **Android APK** (`android.yml`) | modification de `android/`, à la demande, ou tag `v*` | compile l'APK avec Gradle, le publie comme *artifact* (onglet Actions) ; un tag `v1.0.0` crée une **Release** avec l'APK joint |
| **Déployer sur le Raspberry** (`deploy-pi.yml`) | push sur `main`, si `DEPLOY_PI=true` | lance les tests puis met à jour le site sur le Raspberry via un *runner* installé dessus (aucun port à ouvrir). Désactivé tant que la variable n'est pas définie — voir les instructions en tête du fichier. |

Compiler l'APK depuis GitHub : onglet **Actions → Android APK → Run workflow** (on peut y saisir l'adresse du serveur), puis télécharger l'artifact ; ou publier une Release : `git tag v1.0.0 && git push --tags`.

Réglages facultatifs de l'APK (Settings → Secrets and variables → Actions) : variable `POKER_SERVER_URL` (adresse préremplie), secrets `FEEDBACK_ENDPOINT` / `FEEDBACK_ACCESS_KEY` (envoi automatique des commentaires, voir `android/README.md`).
