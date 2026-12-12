// Préférences locales uniquement (son, coach). L'argent et les statistiques sont gérés par le serveur.
const KEY = 'poker.prefs.v2';
let data = { sound: false, coach: true };
try { Object.assign(data, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch { /* préférences corrompues */ }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { /* stockage indisponible */ } };

export const store = {
  get sound() { return !!data.sound; },
  set sound(v) { data.sound = !!v; save(); },
  get coach() { return data.coach !== false; },
  set coach(v) { data.coach = !!v; save(); },
};
