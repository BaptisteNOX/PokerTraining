// Point d'entrée : configuration par variables d'environnement (voir deploy/sitepoker.env.example).
import os from 'node:os';
import { createApp } from './app.js';

const lan = process.argv.includes('--lan');
const app = await createApp({ host: lan ? '0.0.0.0' : undefined });

console.log(`\n♠ Poker (argent fictif) — http://localhost:${app.port}`);
console.log(`  Base de données : ${app.db.file}`);
if (app.cfg.host === '0.0.0.0') {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) if (i.family === 'IPv4' && !i.internal) console.log(`  Sur ton réseau local : http://${i.address}:${app.port}`);
  }
} else if (app.cfg.host === '127.0.0.1') {
  console.log('  (accès local uniquement ; HOST=0.0.0.0 ou « npm run start:lan » pour le réseau)');
}

// Une erreur imprévue ne doit pas laisser le serveur dans un état douteux : on journalise, on quitte,
// systemd relance, et les jetons des tables sont rendus au redémarrage (voir db.refundAllSeats).
process.on('uncaughtException', (e) => { console.error('uncaughtException', e); process.exit(1); });
process.on('unhandledRejection', (e) => { console.error('unhandledRejection', e); process.exit(1); });

let stopping = false;
async function stop(sig) {
  if (stopping) return;
  stopping = true;
  console.log(`\n${sig} reçu : fermeture des tables et remboursement des jetons…`);
  try { await app.close(); } catch (e) { console.error(e); }
  process.exit(0);
}
process.on('SIGINT', () => stop('SIGINT'));
process.on('SIGTERM', () => stop('SIGTERM'));
