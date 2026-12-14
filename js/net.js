// net.js: a thin layer over the artifact's `room` capability.
// Everyone in a named room publishes one presence object (~15 times a second); the game reads everyone's.
let roomP = null;
export function getRoom() {
  if (!roomP) {
    roomP = (window.claude && typeof window.claude.use === 'function')
      ? Promise.resolve(window.claude.use('room')).catch(() => null)
      : Promise.resolve(null);
  }
  return roomP;
}

export class Net {
  constructor(room) { this.room = room; this.nr = null; this.peers = []; this.me = null; this.offs = []; this.onPeers = null; this.connected = true; this.last = null; }
  async join(code) {
    this.leave();
    this.nr = await this.room.join('kp-' + code.toLowerCase());
    this.offs.push(this.nr.onPeers((ch) => {
      this.peers = ch.peers;
      const mine = ch.peers.find((p) => p.sameTab); if (mine) this.me = mine.peer;
      if (this.onPeers) this.onPeers();
    }, () => { this.connected = false; }));
    this.offs.push(this.nr.onConnection((c) => { this.connected = c; }));
  }
  others() { return this.peers.filter((p) => !p.sameTab); }
  send(obj) {
    if (!this.nr) return;
    let s = JSON.stringify(obj);
    if (s.length > 3900) {            // presence is capped at 4 KiB: shed the oldest history first
      for (const sh of obj.sh || []) { sh.o = (sh.o || []).slice(-3); sh.vo = (sh.vo || []).slice(-1); }
      s = JSON.stringify(obj);
      if (s.length > 4000) return;
    }
    this.last = obj;
    this.nr.presence(obj).catch(() => {});
  }
  leave() {
    for (const f of this.offs) { try { f(); } catch (e) { /* gone */ } }
    this.offs = [];
    if (this.nr) { this.nr.leave().catch(() => {}); this.nr = null; }
    this.peers = [];
  }
}

// ------------------------------------------------------------------ RelayNet: the same interface over a WebSocket to the
// game's own Cloudflare relay (relay/relay.js: a Worker + one Durable Object per room). Works on any network, so it is
// the first choice outside claude.ai; PeerNet below is only the fallback when the relay cannot be reached.
const RELAY_URL = 'wss://shatter-seas-relay.chill1720.workers.dev';
export class RelayNet {
  constructor() { this.ws = null; this.pres = new Map(); this.peers = []; this.me = null; this.connected = false; this.isHost = false; this.mine = {}; this.onPeers = null; this.p2p = true; this.relay = true; this.rtt = null; this.rttAt = 0; }
  get nr() { return this.ws && this.ws.readyState === 1 ? this.ws : null; }
  join(code, host) {
    this.isHost = host;
    return new Promise((res, rej) => {
      let ws;
      try { ws = new WebSocket(RELAY_URL + '/room/' + code.toLowerCase() + '?role=' + (host ? 'host' : 'guest')); } catch (e) { rej({ code: 'relay-down' }); return; }
      this.ws = ws;
      const to = setTimeout(() => { rej({ code: 'relay-timeout' }); try { ws.close(); } catch (e) { /* gone */ } }, 8000);
      ws.onmessage = (e) => {
        let m; try { m = JSON.parse(e.data); } catch (er) { return; }
        if (m && m.t === 'hello' && !this.me) { clearTimeout(to); this.me = String(m.me); this.connected = true; this.rebuild(); res(); }
        else this.onData(m);
      };
      ws.onclose = (e) => {
        clearTimeout(to);
        if (!this.me) { rej({ code: e.code === 4001 ? 'unavailable-id' : e.code === 4004 ? 'peer-unavailable' : e.code === 4003 ? 'room-full' : 'relay-down' }); return; }
        this.connected = false; this.pres.clear(); this.rebuild();
      };
    });
  }
  onData(m) {
    if (!m || typeof m !== 'object' || typeof m.t !== 'string') return;
    if (m.t === 'p' && m.p && typeof m.p === 'object' && m.peer && m.peer !== this.me) { this.pres.set(String(m.peer), m.p); this.rebuild(); }
    else if (m.t === 'bye') { this.pres.delete(String(m.peer)); this.rebuild(); }
    else if (m.t === 'ping' && this.isHost && typeof m.s === 'number') this.raw({ t: 'pong', s: m.s, to: m.from });
    else if (m.t === 'pong' && !this.isHost && typeof m.s === 'number') { const r = performance.now() - m.s; if (r >= 0 && r < 10000) { this.rtt = this.rtt == null ? r : this.rtt * 0.7 + r * 0.3; this.rttAt = performance.now(); } }
  }
  raw(obj) { if (this.nr && this.ws.bufferedAmount < 65536) { try { this.ws.send(JSON.stringify(obj)); } catch (e) { /* closing */ } } }   // a stalled link skips frames instead of piling them up
  rebuild() {
    this.peers = [{ peer: this.me, presence: this.mine, sameTab: true }].concat(Array.from(this.pres, ([peer, p]) => ({ peer, presence: p, sameTab: false })));
    if (this.onPeers) this.onPeers();
  }
  others() { return this.peers.filter((p) => !p.sameTab); }
  send(obj) { this.mine = obj; if (this.peers[0]) this.peers[0].presence = obj; this.raw({ t: 'p', p: obj }); }   // must start with {"t":"p" (the relay's fast path)
  ping() { if (!this.isHost) this.raw({ t: 'ping', s: performance.now() }); }
  leave() { try { if (this.ws) this.ws.close(1000); } catch (e) { /* gone */ } this.ws = null; this.pres.clear(); this.peers = []; this.connected = false; }
}

// ------------------------------------------------------------------ PeerNet: the same interface over WebRTC (PeerJS),
// for when the page is opened outside claude.ai. The room's creator is the hub: everyone sends their presence to
// the host, and the host passes each one on to all the others (a star), so it behaves like the room above.
const PEERJS_URL = 'https://cdn.jsdelivr.net/npm/peerjs@1.5.5/dist/peerjs.min.js';
let peerLib = null;
export function loadPeerLib() {
  if (!peerLib) peerLib = new Promise((res, rej) => {
    if (window.Peer) { res(window.Peer); return; }
    const s = document.createElement('script'); s.src = PEERJS_URL; s.async = true;
    s.onload = () => (window.Peer ? res(window.Peer) : rej(new Error('peerjs missing')));
    s.onerror = () => { peerLib = null; rej(new Error('peerjs load failed')); };
    document.head.appendChild(s);
  });
  return peerLib;
}
export const peerSupported = () => typeof RTCPeerConnection === 'function';
const hostId = (code) => 'kpvoxel-' + code.toLowerCase();
// Relay (TURN) for networks where a direct link fails (mobile data, strict routers). PeerJS's own default relays
// (eu-0/us-0.turn.peerjs.com) no longer exist, so the game asks its Cloudflare Pages function for short-lived
// Cloudflare TURN credentials. Without them it still tries direct links (STUN only).
const TURN_URL = /(^|\.)shatter-seas\.pages\.dev$/.test(location.hostname) ? '/turn' : 'https://shatter-seas.pages.dev/turn';
const STUN_ONLY = [{ urls: 'stun:stun.cloudflare.com:3478' }, { urls: 'stun:stun.l.google.com:19302' }];
let iceCache = null;   // { servers, at }
export async function iceServers() {
  if (iceCache && performance.now() - iceCache.at < 3 * 3600e3) return iceCache.servers;
  const got = await Promise.race([
    fetch(TURN_URL, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    new Promise((res) => setTimeout(() => res(null), 4000)),
  ]);
  const list = got && Array.isArray(got.iceServers) && got.iceServers.length ? got.iceServers : null;
  if (list) iceCache = { servers: list, at: performance.now() };
  return list || STUN_ONLY;
}
export const hasRelay = () => !!iceCache;

export class PeerNet {
  constructor() { this.peer = null; this.conns = new Map(); this.pres = new Map(); this.peers = []; this.me = null; this.connected = false; this.isHost = false; this.hostConn = null; this.mine = {}; this.onPeers = null; this.p2p = true; }
  get nr() { return this.peer; }
  async join(code, host) {
    const [Peer, ice] = await Promise.all([loadPeerLib(), iceServers()]);
    this.isHost = host;
    const opts = { config: { iceServers: ice } };
    const peer = host ? new Peer(hostId(code), opts) : new Peer(opts);
    this.peer = peer;
    await new Promise((res, rej) => {
      const to = setTimeout(() => rej({ code: 'timeout' }), 12000);
      peer.on('open', (id) => { clearTimeout(to); this.me = id; res(); });
      peer.on('error', (e) => { clearTimeout(to); rej({ code: e && e.type || 'error' }); });
    });
    peer.on('error', () => { /* reported through connection state */ });
    peer.on('disconnected', () => { try { peer.reconnect(); } catch (e) { /* closed */ } });
    if (host) { peer.on('connection', (c) => c.on('open', () => this.adopt(c))); this.connected = true; }
    else {
      const c = peer.connect(hostId(code), { reliable: true, serialization: 'json' });
      await new Promise((res, rej) => {
        const to = setTimeout(() => rej({ code: 'no-route' }), 20000);   // the room exists but no network path was found (a relay takes longer)
        c.on('open', () => { clearTimeout(to); res(); });
        c.on('error', () => { clearTimeout(to); rej({ code: 'peer-unavailable' }); });
        peer.on('error', (e) => { clearTimeout(to); rej({ code: e && e.type || 'error' }); });
      });
      this.hostConn = c; this.adopt(c); this.connected = true;
    }
    this.rebuild();
  }
  adopt(c) {
    this.conns.set(c.peer, c);
    c.on('data', (m) => this.onData(c, m));
    c.on('close', () => {
      this.conns.delete(c.peer);
      if (this.isHost) { this.pres.delete(c.peer); this.broadcast({ t: 'bye', peer: c.peer }); }
      else { this.connected = false; this.pres.clear(); }
      this.rebuild();
    });
  }
  onData(c, m) {
    if (!m || typeof m !== 'object' || typeof m.t !== 'string') return;
    if (m.t === 'p' && m.p && typeof m.p === 'object') {
      const from = this.isHost ? c.peer : String(m.peer || '');
      if (!from || from === this.me) return;
      this.pres.set(from, m.p);
      if (this.isHost) this.broadcast({ t: 'p', peer: from, p: m.p }, c.peer);
      this.rebuild();
    } else if (m.t === 'bye' && !this.isHost) { this.pres.delete(String(m.peer)); this.rebuild(); }
    else if (m.t === 'ping' && this.isHost) { try { c.send({ t: 'pong', s: m.s }); } catch (e) { /* closing */ } }   // answered at once, so the round trip is the network's
    else if (m.t === 'pong' && !this.isHost && typeof m.s === 'number') { const r = performance.now() - m.s; if (r >= 0 && r < 10000) { this.rtt = this.rtt == null ? r : this.rtt * 0.7 + r * 0.3; this.rttAt = performance.now(); } }
  }
  ping() { if (!this.isHost && this.hostConn && this.hostConn.open) { try { this.hostConn.send({ t: 'ping', s: performance.now() }); } catch (e) { /* closing */ } } }
  broadcast(msg, except) { for (const [id, c] of this.conns) if (id !== except && c.open) { try { c.send(msg); } catch (e) { /* closing */ } } }
  rebuild() {
    this.peers = [{ peer: this.me, presence: this.mine, sameTab: true }].concat(Array.from(this.pres, ([peer, p]) => ({ peer, presence: p, sameTab: false })));
    if (this.onPeers) this.onPeers();
  }
  others() { return this.peers.filter((p) => !p.sameTab); }
  send(obj) {
    this.mine = obj; if (this.peers[0]) this.peers[0].presence = obj;
    if (this.isHost) this.broadcast({ t: 'p', peer: this.me, p: obj });
    else if (this.hostConn && this.hostConn.open) { try { this.hostConn.send({ t: 'p', p: obj }); } catch (e) { /* closing */ } }
  }
  leave() { try { if (this.peer) this.peer.destroy(); } catch (e) { /* gone */ } this.peer = null; this.conns.clear(); this.pres.clear(); this.peers = []; this.connected = false; }
}
