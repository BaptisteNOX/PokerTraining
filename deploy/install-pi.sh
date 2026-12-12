#!/usr/bin/env bash
# Installation de Poker Training sur un Raspberry Pi (Raspberry Pi OS / Debian / Ubuntu).
# Usage : copie tout le dossier du projet sur le Raspberry, puis :
#     cd sitePoker && sudo bash deploy/install-pi.sh
# Relancer ce script met simplement l'application à jour (la base et la configuration sont conservées).
set -euo pipefail

APP_DIR=/opt/sitepoker
DATA_DIR=/var/lib/sitepoker
ENV_FILE=/etc/sitepoker.env
SVC_USER=sitepoker
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [[ $EUID -ne 0 ]]; then echo "Lance ce script avec sudo."; exit 1; fi

echo "==> Vérification de Node.js (>= 22.13 requis pour SQLite intégré)"
node_ok() { command -v node >/dev/null && node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)'; }
if ! node_ok; then
  echo "    Installation de Node.js 22 (NodeSource)…"
  apt-get update -y
  apt-get install -y curl ca-certificates rsync
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
command -v rsync >/dev/null || apt-get install -y rsync
echo "    Node $(node -v)"

echo "==> Utilisateur système et dossiers"
id "$SVC_USER" >/dev/null 2>&1 || useradd --system --home "$DATA_DIR" --shell /usr/sbin/nologin "$SVC_USER"
mkdir -p "$APP_DIR" "$DATA_DIR"

echo "==> Copie de l'application dans $APP_DIR"
rsync -a --delete --exclude node_modules --exclude data --exclude .git --exclude .claude --exclude test "$SRC_DIR"/ "$APP_DIR"/
( cd "$APP_DIR" && npm ci --omit=dev --no-audit --no-fund )
chown -R root:root "$APP_DIR"
chown -R "$SVC_USER":"$SVC_USER" "$DATA_DIR"
chmod 750 "$DATA_DIR"

echo "==> Configuration"
if [[ ! -f "$ENV_FILE" ]]; then
  cp "$SRC_DIR/deploy/sitepoker.env.example" "$ENV_FILE"
  chmod 640 "$ENV_FILE"; chown root:"$SVC_USER" "$ENV_FILE"
  echo "    $ENV_FILE créé (à adapter si besoin)."
else
  echo "    $ENV_FILE existe déjà : conservé."
fi

echo "==> Services systemd"
install -m 644 "$SRC_DIR/deploy/sitepoker.service" /etc/systemd/system/sitepoker.service
install -m 644 "$SRC_DIR/deploy/sitepoker-backup.service" /etc/systemd/system/sitepoker-backup.service
install -m 644 "$SRC_DIR/deploy/sitepoker-backup.timer" /etc/systemd/system/sitepoker-backup.timer
systemctl daemon-reload

echo "==> Base de données et compte administrateur"
( cd "$APP_DIR" && sudo -u "$SVC_USER" env DATA_DIR="$DATA_DIR" node scripts/admin-cli.js init )

systemctl enable --now sitepoker.service
systemctl enable --now sitepoker-backup.timer
sleep 2
systemctl --no-pager --lines=5 status sitepoker.service || true

IP=$(hostname -I 2>/dev/null | awk '{print $1}')
echo
echo "✔ Installation terminée."
echo "  Site            : http://${IP:-<ip-du-raspberry>}:3000"
echo "  Journaux        : journalctl -u sitepoker -f"
echo "  Redémarrer      : sudo systemctl restart sitepoker"
echo "  Sauvegardes     : $DATA_DIR/backups (tous les jours à ~04h30)"
echo "  Gérer les comptes en ligne de commande : cd $APP_DIR && sudo -u $SVC_USER env DATA_DIR=$DATA_DIR node scripts/admin-cli.js"
