# Application Android — Poker Training

Application légère (aucune dépendance externe, ~35 Ko) qui affiche le site de poker dans un `WebView` plein écran : **mêmes comptes, même solde, mêmes tables que sur le site** (la session est gardée dans les cookies).

## Comportement
1. **Premier lancement** : l'application demande l'adresse du serveur (ex. `192.168.1.50:3000` pour le Raspberry sur ton réseau, ou `https://poker.example.com`). Elle est mémorisée ; on peut la changer depuis l'écran « serveur éteint ».
2. **Serveur allumé** (`/api/health` répond) : le site s'ouvre. Écran gardé allumé pendant la partie, bouton retour = page précédente.
3. **Serveur éteint / injoignable** (au lancement, ou pendant une partie : 2 tests ratés de suite) : écran **« Les serveurs ne sont pas lancés »** avec un formulaire *pseudo/contact + commentaire*. Un nouvel essai automatique a lieu toutes les 15 s ; dès que le serveur revient, le site s'ouvre tout seul.
4. **Commentaire « je souhaite jouer »** → e-mail à `baptiste.barre.17@gmail.com` (objet : *Poker Training : quelqu'un souhaite jouer*, avec le commentaire, le pseudo/contact, la date et l'adresse testée).
   - **Par défaut** : l'application e-mail du téléphone s'ouvre avec le message **déjà rédigé** ; la personne doit appuyer sur *Envoyer* (rien ne part sans son geste, et aucun service tiers n'est utilisé).
   - **Envoi 100 % automatique (facultatif)** : renseigne `feedbackEndpoint` (+ `feedbackAccessKey`) dans `gradle.properties` avec un service de formulaire (Web3Forms, Formspree…) configuré pour te transférer les messages ; l'app poste alors le commentaire en JSON, et retombe sur l'application e-mail en cas d'échec. Ce service reçoit le texte saisi : à utiliser en connaissance de cause.

## Installer l'APK
- Un APK de débogage prêt à l'emploi : `android/dist/PokerTraining-debug.apk` (Android 8.0+).
- Sur le téléphone : copie le fichier, ouvre-le, autorise « sources inconnues » pour ton gestionnaire de fichiers. Ou en USB : `adb install -r android/dist/PokerTraining-debug.apk`.

## Réglages (`android/gradle.properties`)
| Clé | Rôle |
|---|---|
| `pokerServerUrl` | adresse préremplie (vide = l'app la demande) |
| `feedbackEmail` | destinataire des commentaires (`baptiste.barre.17@gmail.com`) |
| `feedbackEndpoint` / `feedbackAccessKey` | envoi automatique optionnel (voir plus haut) |

Après modification : recompile.

## Compiler
- **Android Studio** (recommandé) : ouvre le dossier `android/`, laisse la synchronisation Gradle se faire, puis *Run* ou *Build > Build APK(s)*. Configuration : AGP 9.1.0 + Gradle 9.3.1 (comme tes autres projets), compileSdk 35, minSdk 26.
- **Sans Gradle** : `bash android/tools/build-apk.sh` compile l'APK avec les seuls outils du SDK (aapt2, javac, d8, apksigner) et le signe avec la clé de débogage.
- Pour un APK « release » (publication), il faut créer ta propre clé de signature.

## Sécurité
- Le HTTP simple est autorisé (`res/xml/network_security_config.xml`) car le serveur est souvent sur le réseau local. **Sur Internet, utilise HTTPS** (voir `deploy/README-RASPBERRY.md`), sinon mots de passe et cookie circulent en clair.
- Le WebView n'accède pas aux fichiers, refuse le contenu mixte et n'ouvre que le site configuré ; les autres liens partent dans le navigateur.
