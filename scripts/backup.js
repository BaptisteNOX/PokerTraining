// Sauvegarde quotidienne de la base (copie cohérente à chaud). Garde les 14 dernières sauvegardes.
//   node scripts/backup.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Db } from '../server/db.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = process.env.DATA_DIR || path.join(root, 'data');
const keep = Number(process.env.BACKUP_KEEP || 14);
const dir = path.join(dataDir, 'backups');

const db = new Db(path.join(dataDir, 'poker.db'));
const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16);
const file = path.join(dir, `poker-${stamp}.db`);
db.backupTo(file);
db.close();
console.log(`Sauvegarde créée : ${file}`);

const old = fs.readdirSync(dir).filter((f) => /^poker-.*\.db$/.test(f)).sort().reverse().slice(keep);
for (const f of old) { fs.unlinkSync(path.join(dir, f)); console.log(`Ancienne sauvegarde supprimée : ${f}`); }
