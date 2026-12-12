// Simulation de tables 100 % robots pour calibrer la difficulté.
// Usage : node scripts/simulate.js [mains=600] [niveauA=beginner] [niveauB=advanced]
import { Room } from '../shared/room.js';

const hands = Number(process.argv[2]) || 600;
const levels = [process.argv[3] || 'beginner', process.argv[4] || 'intermediate', process.argv[5] || 'advanced'];

const profit = Object.fromEntries(levels.map((l) => [l, 0]));
const count = Object.fromEntries(levels.map((l) => [l, 0]));
let done = 0;

const room = new Room({
  sb: 10, bb: 20, maxSeats: 6, speed: 0.0004, botStack: 2000,
  onUpdate: (r) => {
    if (r.game.phase === 'handover' && r._lastCounted !== r.game.handNo) {
      r._lastCounted = r.game.handNo;
      const h = r.history[r.history.length - 1];
      for (const p of r.game.seats) {
        if (p && h.deltas[p.pid] !== undefined) { profit[p.level] += h.deltas[p.pid]; }
      }
      done++;
      if (done >= hands) {
        r.destroy();
        const bb = 20;
        for (const l of levels) {
          const n = (hands * 2); // 2 joueurs par niveau
          console.log(`${l.padEnd(13)} ${(profit[l] / bb / (hands / 100) / 2).toFixed(1).padStart(8)} bb/100 par joueur`);
        }
        process.exit(0);
      }
    }
  },
});
for (const l of levels) { room.addBot(l); room.addBot(l); }
room.start();
