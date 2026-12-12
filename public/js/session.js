// Connexion WebSocket authentifiée (cookie de session) et session de table.
export const net = {
  ws: null, handlers: {}, status: 'closed', retry: 0, wantOpen: false, onStatus: () => {},
  connect() {
    this.wantOpen = true;
    if (this.ws && (this.ws.readyState === 0 || this.ws.readyState === 1)) return;
    const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
    this._set('connecting');
    let ws;
    try { ws = new WebSocket(url); } catch { this._set('closed'); return; }
    this.ws = ws;
    ws.onopen = () => { this.retry = 0; this._set('open'); };
    ws.onmessage = (ev) => {
      let m;
      try { m = JSON.parse(ev.data); } catch { return; }
      const h = this.handlers[m.t];
      if (h) h(m);
    };
    ws.onclose = () => {
      this._set('closed');
      if (this.wantOpen && !this.noRetry) {
        const delay = Math.min(8000, 700 * 2 ** this.retry++);
        setTimeout(() => this.connect(), delay);
      }
    };
    ws.onerror = () => {};
  },
  disconnect() { this.wantOpen = false; if (this.ws) this.ws.close(); },
  send(obj) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(obj)); },
  on(t, fn) { this.handlers[t] = fn; },
  _set(s) { this.status = s; this.onStatus(s); },
};

// Une table (solo ou multijoueur) : tout passe par le serveur, qui gère l'argent.
export class NetSession {
  constructor({ owner, solo }) {
    this.kind = 'net';
    this.solo = !!solo;
    this.canManageBots = !!owner;
    this.onView = () => {};
  }
  start() {}
  action(a) { net.send({ t: 'action', a }); }
  rebuy(amount) { net.send({ t: 'rebuy', amount }); }
  sitIn() { net.send({ t: 'sitin' }); }
  addBot(level) { net.send({ t: 'addbot', level }); }
  removeBot(seat) { net.send({ t: 'rmbot', seat }); }
  leave() { net.send({ t: 'leave' }); }
}
