# Installer Poker Training sur un Raspberry Pi

Testé pour : Raspberry Pi 3/4/5 (ARM 64 ou 32 bits), Raspberry Pi OS ou Debian/Ubuntu. Le site est léger (Node.js + SQLite intégré, **aucune dépendance native à compiler**).

## 1. Préparer le Raspberry
1. Installe Raspberry Pi OS (Lite suffit) avec l'outil *Raspberry Pi Imager* ; active SSH et donne un nom d'hôte (ex. `poker`).
2. Branche-le en Ethernet si possible, mets-le à jour : `sudo apt update && sudo apt full-upgrade -y`.
3. Conseil : donne-lui une **IP fixe** (réservation DHCP dans ta box).

## 2. Copier le projet et installer
Depuis ton PC (PowerShell) — sans `node_modules` ni `data` :
```powershell
scp -r "C:\Users\T r i x i e\Documents\sitePoker" pi@poker.local:~/sitePoker
```
Sur le Raspberry :
```bash
cd ~/sitePoker
sudo bash deploy/install-pi.sh
```
Le script : installe Node 22 si besoin, crée un utilisateur système `sitepoker`, copie l'application dans `/opt/sitepoker`, crée la base `/var/lib/sitepoker/poker.db`, **crée le compte admin et affiche son mot de passe temporaire (une seule fois)**, installe et démarre le service et la sauvegarde quotidienne.

➡️ Ouvre `http://IP-DU-RASPBERRY:3000`, connecte-toi avec `admin` + le mot de passe affiché ; il te demande d'en choisir un nouveau.

## 3. Commandes utiles
| Action | Commande |
|---|---|
| Voir les journaux | `journalctl -u sitepoker -f` |
| Redémarrer / arrêter | `sudo systemctl restart sitepoker` / `stop` |
| Mettre à jour le site | recopier le dossier puis `sudo bash deploy/install-pi.sh` (base et config conservées) |
| Sauvegarde manuelle | `sudo systemctl start sitepoker-backup` (fichiers dans `/var/lib/sitepoker/backups`) |
| Oublié le mot de passe admin | `cd /opt/sitepoker && sudo -u sitepoker env DATA_DIR=/var/lib/sitepoker node scripts/admin-cli.js reset-password admin` |
| Donner de l'argent en ligne de commande | `… admin-cli.js give pseudo 5000` |
| Lister les comptes | `… admin-cli.js list` |

Configuration : `/etc/sitepoker.env` (bonus quotidien, solde de départ, inscriptions, etc.), puis `sudo systemctl restart sitepoker`. Voir les commentaires du fichier.

## 4. Restaurer une sauvegarde
```bash
sudo systemctl stop sitepoker
sudo cp /var/lib/sitepoker/backups/poker-AAAA-MM-JJ-HH-MM.db /var/lib/sitepoker/poker.db
sudo rm -f /var/lib/sitepoker/poker.db-wal /var/lib/sitepoker/poker.db-shm
sudo chown sitepoker:sitepoker /var/lib/sitepoker/poker.db
sudo systemctl start sitepoker
```

## 5. Jouer avec des amis hors de chez toi (facultatif, plus risqué)
- **Le plus simple et le plus sûr** : un tunnel (Cloudflare Tunnel ou Tailscale) — aucun port ouvert sur ta box.
- Sinon : un nom de domaine + redirection du port 443 de ta box vers le Raspberry + **Caddy** (HTTPS automatique), voir `Caddyfile.example`. Dans `/etc/sitepoker.env` mets alors `HOST=127.0.0.1`, `TRUST_PROXY=1`, `COOKIE_SECURE=1`, `ALLOWED_ORIGINS=https://ton-domaine`, et idéalement `REGISTRATION_CODE=…` pour que seuls tes amis puissent s'inscrire.
- N'expose **jamais** le port 3000 en HTTP simple sur Internet : les mots de passe passeraient en clair.

## 6. Ressources
Mémoire : ~60–120 Mo au repos. Les robots « Avancé » sont les plus gourmands en CPU ; `MAX_ROOMS` (40 par défaut) limite la charge. Sur un Pi 3, vise ≤ 10 tables actives.
