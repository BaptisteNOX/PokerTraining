// Outil en ligne de commande : préparer la base, gérer les comptes sans passer par le site.
//   node scripts/admin-cli.js init                      crée la base + le compte « admin » s'il n'existe pas
//   node scripts/admin-cli.js create-admin <pseudo>     crée (ou promeut et réinitialise) un administrateur
//   node scripts/admin-cli.js reset-password <pseudo>   génère un nouveau mot de passe temporaire
//   node scripts/admin-cli.js give <pseudo> <montant>   crédite (montant négatif = retire)
//   node scripts/admin-cli.js list                      liste les comptes
//   node scripts/admin-cli.js backup [fichier]          sauvegarde la base
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Db } from '../server/db.js';
import { hashPassword, randomPassword, USERNAME_RE } from '../server/auth.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = process.env.DATA_DIR || path.join(root, 'data');
const db = new Db(path.join(dataDir, 'poker.db'));
const [cmd, a, b] = process.argv.slice(2);
const die = (m) => { console.error(m); process.exit(1); };

async function makeAdmin(name) {
  if (!USERNAME_RE.test(name || '')) die('Pseudo invalide (3 à 16 caractères : lettres, chiffres, _ ou -).');
  const pw = process.env.ADMIN_PASSWORD || randomPassword(16);
  const hash = await hashPassword(pw);
  const u = db.userByName(name);
  if (u) db.run("UPDATE users SET role = 'admin', pass_hash = ?, must_change_pw = 1, banned = 0 WHERE id = ?", hash, u.id);
  else db.createUser({ username: name, passHash: hash, balance: 100000, role: 'admin', mustChange: 1 });
  console.log(`Administrateur « ${name} » prêt.`);
  console.log(`Mot de passe temporaire : ${pw}`);
  console.log('Il devra être changé à la première connexion.');
}

switch (cmd) {
  case 'init': {
    console.log(`Base de données : ${db.file}`);
    if (db.countAdmins() === 0) await makeAdmin('admin');
    else console.log('Un compte administrateur existe déjà.');
    break;
  }
  case 'create-admin': await makeAdmin(a); break;
  case 'reset-password': {
    const u = db.userByName(a || '');
    if (!u) die('Compte introuvable.');
    const pw = randomPassword(14);
    db.run('UPDATE users SET pass_hash = ?, must_change_pw = 1 WHERE id = ?', await hashPassword(pw), u.id);
    db.deleteUserSessions(u.id);
    console.log(`Nouveau mot de passe temporaire pour ${u.username} : ${pw}`);
    break;
  }
  case 'give': {
    const u = db.userByName(a || '');
    const n = Number(b);
    if (!u || !Number.isSafeInteger(n)) die('Usage : give <pseudo> <montant entier>');
    try { console.log(`Nouveau solde de ${u.username} : ${db.adjust(u.id, n, n >= 0 ? 'admin_give' : 'admin_take', 'Ligne de commande')}`); }
    catch (e) { die(`Impossible : ${e.message}`); }
    break;
  }
  case 'list':
    for (const u of db.listUsers()) console.log(`${String(u.id).padStart(3)}  ${u.username.padEnd(16)} ${String(u.balance).padStart(12)}  ${u.role}${u.banned ? '  BANNI' : ''}`);
    break;
  case 'backup': {
    const file = a || path.join(dataDir, 'backups', `poker-${new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16)}.db`);
    db.backupTo(path.resolve(file));
    console.log(`Sauvegarde : ${path.resolve(file)}`);
    break;
  }
  default:
    console.log('Commandes : init | create-admin <pseudo> | reset-password <pseudo> | give <pseudo> <montant> | list | backup [fichier]');
}
db.close();
