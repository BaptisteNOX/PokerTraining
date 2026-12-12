# Revue : comment le site pourrait « casser »

Méthode : relecture du code serveur/moteur, puis **tests d'abus automatisés** (`npm test`, 51 tests) et essais dans le navigateur. Ce qui suit distingue ce qui a été **trouvé et corrigé**, ce qui est **couvert par un test**, et les **risques restants** (avec la parade).

## 1. Problèmes réels trouvés et corrigés

| # | Risque | Gravité | Correction | Test |
|---|---|---|---|---|
| 1 | **Argent côté navigateur** : la bankroll était dans `localStorage`, donc modifiable par n'importe qui | Critique | Tout l'argent est dans SQLite, côté serveur. Le solo tourne maintenant aussi sur le serveur (table privée avec robots). Le navigateur ne fait plus que demander des actions. | `server.test.js` |
| 2 | **Double dépense** : s'asseoir à deux tables avec le même solde | Critique | Table `escrow` à clé unique par joueur + transaction SQLite : une seule place à la fois, solde jamais négatif (`CHECK balance >= 0`). | `db.test.js`, `server.test.js` |
| 3 | **Jetons perdus si un joueur à tapis quitte** : il était encaissé tout de suite (à 0) et ses gains ensuite perdus, ou sa main était forcée à « coucher » | Haute | Un joueur à tapis qui part garde sa main ; il est encaissé **à la fin de la main** avec le résultat réel. La table n'est pas détruite avant. | `room.test.js` |
| 4 | **Jetons perdus si une table est fermée en pleine main** (arrêt du serveur, fermeture par l'admin) | Haute | La main est annulée : chaque joueur récupère sa mise engagée. | `room.test.js` (trouvé par le test de conservation aléatoire) |
| 5 | **Crash / coupure de courant** pendant que des joueurs sont assis | Haute | Les jetons de chaque joueur sont synchronisés en base à chaque fin de main ; au redémarrage tout le monde est remboursé (état de la dernière main terminée). Arrêt propre (`SIGTERM`) : remboursement immédiat. | `server.test.js` (2 scénarios) |
| 6 | **Annulation de recave** détruisait tous les jetons du siège | Moyenne | Corrigé (remboursement du seul montant de la recave). | revue de code |
| 7 | **Deux onglets ouverts** qui se « battent » en se reconnectant indéfiniment | Moyenne | L'ancien onglet reçoit un message explicite et ne se reconnecte plus ; la table est reprise sur le nouvel onglet. | `server.test.js` |
| 8 | **Requête trop grosse** : la connexion était coupée sans réponse | Faible | Réponse `413` propre, puis fermeture. | `server.test.js` |
| 9 | **Connexions mortes** (box, proxy) laissant des sièges fantômes | Moyenne | Battement de cœur WebSocket (ping/pong 30 s) + délai de grâce de 60 s avant de quitter la table. | — |
| 10 | **Mot de passe réinitialisé / compte banni** mais connexion déjà ouverte | Moyenne | La connexion est coupée, le joueur quitte la table (jetons rendus), les sessions sont supprimées. | `server.test.js` |
| 11 | **Base lisible par les autres utilisateurs** de la machine | Faible | `UMask=0077` dans le service, dossier de données en `750`. | — |
| 13 | **Joueur déjà couché qui quitte la table en pleine main** : son siège était supprimé et les blinds qu'il avait misées disparaissaient du pot | Haute | Le siège est conservé jusqu'à la prochaine main ; ses jetons déjà misés restent dans le pot. | `room.test.js` (trouvé par le test de conservation aléatoire) |
| 12 | **Une exception imprévue** laisse le serveur dans un état douteux | Moyenne | Journalisation puis arrêt ; `systemd` relance ; le remboursement du point 5 s'applique. | — |

## 2. Attaques et abus déjà couverts (avec test)

- **Accès sans compte** : API → 401, WebSocket → 401. Les routes `/api/admin/*` renvoient 403 pour un joueur normal.
- **Mots de passe** : hachés avec scrypt (sel aléatoire, comparaison à temps constant, même durée de calcul si le pseudo n'existe pas). Jamais renvoyés au client.
- **Force brute** : 8 essais / 10 min par pseudo, 30 / 10 min par IP, puis verrouillage (même le bon mot de passe est refusé pendant le verrou).
- **Inscriptions en masse** : 6 / heure / IP (réglable), code d'invitation ou fermeture possibles ; pseudos réservés (`admin`, `root`…) ; pseudos limités à `[A-Za-z0-9_-]`.
- **CSRF / détournement de WebSocket** : cookie `HttpOnly` + `SameSite=Strict`, contrôle de l'en-tête `Origin` (API et WebSocket), JSON obligatoire.
- **XSS** : tout texte venant d'un joueur est affiché avec `textContent` ; CSP stricte (`script-src 'self'`).
- **Traversée de répertoire** : refusée (`..%2f`) ; la base n'est jamais servie.
- **Entrées absurdes** : montants non entiers, négatifs, `NaN`, infinis, énormes ; messages WebSocket > 4 Ko (coupés par la librairie), JSON invalide ignoré, limite de débit par connexion.
- **Triche en jeu** : le serveur est autoritaire (il mélange, distribue, valide chaque action) ; les cartes adverses ne sont jamais envoyées avant le showdown (test automatique de fuite) ; aucun identifiant privé dans les vues.
- **Argent** : conservation vérifiée sur des parties aléatoires avec départs à tout moment ; plafond de solde (10¹²) ; toute opération passe par le journal (`ledger`) avec l'auteur (admin) pour l'audit.
- **Admin** : impossible de retirer le dernier admin ou de se bannir ; mot de passe temporaire à changer avant d'accéder aux routes admin ; chaque action admin est journalisée en base et dans les logs.

## 3. Risques restants (à connaître)

| Risque | Pourquoi | Parade conseillée |
|---|---|---|
| **HTTP en clair sur Internet** | Mots de passe et cookie lisibles | Reste sur ton réseau local, ou mets HTTPS (Caddy / tunnel Cloudflare / Tailscale), voir `deploy/README-RASPBERRY.md`. |
| **Multi-comptes** | Une personne peut créer plusieurs comptes pour toucher plusieurs bonus quotidiens ou se passer des jetons (chip dumping) | Inscription fermée ou sur code d'invitation ; l'admin voit le journal de chaque compte. |
| **Charge CPU des robots** | Les robots « Avancé » simulent des milliers de mains par décision ; sur un Pi 3 beaucoup de tables simultanées ralentiront | `MAX_ROOMS` (40 par défaut ; vise 10–15 sur un Pi 3), un seul processus Node. |
| **Limites de débit en mémoire** | Remises à zéro au redémarrage | Acceptable pour un usage entre amis. |
| **Pas de récupération de mot de passe par e-mail** | Aucun envoi de mail | Réinitialisation par l'admin (site) ou en ligne de commande. |
| **Carte SD** | Écritures SQLite (peu fréquentes, mode WAL) | Un SSD USB est plus durable ; les sauvegardes (`/var/lib/sitepoker/backups`) sont à recopier **hors du Raspberry** de temps en temps. |
| **Horloge** | Le bonus « du jour » suit l'heure du serveur (`BONUS_TZ`) | Activer la synchro NTP (activée par défaut sur Raspberry Pi OS). |
| **Fermeture d'une table en pleine main** | Les mises déjà posées par un joueur *déjà parti* ne lui sont pas rendues | Cas extrêmement rare, sans enjeu réel (argent fictif). |
| **Équilibrage des robots** | Calibrage mesuré entre robots seulement | Ajuster `LEVELS` dans `shared/bot.js` selon ton ressenti. |

## 4. Ce qui n'a pas pu être vérifié ici

- L'installation sur un **vrai Raspberry** : le script `deploy/install-pi.sh` n'a été vérifié que syntaxiquement, et le service systemd n'a pas été lancé (poste Windows). Le code n'utilise aucune dépendance native (SQLite intégré à Node ≥ 22.13), ce qui limite les mauvaises surprises.
- Les accès **depuis Internet** (HTTPS, reverse proxy).
- Les performances avec beaucoup de joueurs simultanés.
