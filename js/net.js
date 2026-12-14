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
export const RECONNECT_T = 20;   // seconds a dropped link keeps trying to come back before giving up
const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) => x.toString(16).padStart(2, '0')).join('');
export class RelayNet {
  constructor() { this.ws = null; this.pres = new Map(); this.peers = []; this.me = null; this.connected = false; this.isHost = false; this.mine = {}; this.onPeers = null; this.onLost = null; this.p2p = true; this.relay = true; this.rtt = null; this.rttAt = 0; this.key = newKey(); this.left = false; this.reconnecting = false; this.heardAt = 0; this.wd = null; }
  get nr() { return this.ws && this.ws.readyState === 1 ? this.ws : null; }
  // the secret key makes the relay hand out the same id on every connect, so after a drop this device comes back as itself
  open() { return new WebSocket(RELAY_URL + '/room/' + this.code + '?role=' + (this.isHost ? 'host' : 'guest') + '&k=' + this.key); }
  join(code, host) {
    this.isHost = host; this.code = code.toLowerCase();
    return new Promise((res, rej) => {
      let ws;
      try { ws = this.open(); } catch (e) { rej({ code: 'relay-down' }); return; }
      this.ws = ws;
      const to = setTimeout(() => { rej({ code: 'relay-timeout' }); try { ws.close(); } catch (e) { /* gone */ } }, 8000);
      ws.onmessage = (e) => {
        let m; try { m = JSON.parse(e.data); } catch (er) { return; }
        this.heardAt = performance.now();
        if (m && m.t === 'hello' && !this.me) { clearTimeout(to); this.me = String(m.me); this.connected = true; this.rebuild(); this.watch(); res(); }
        else this.onData(m);
      };
      ws.onclose = (e) => {
        clearTimeout(to);
        if (!this.me) { rej({ code: e.code === 4001 ? 'unavailable-id' : e.code === 4004 ? 'peer-unavailable' : e.code === 4003 ? 'room-full' : 'relay-down' }); return; }
        if (ws === this.ws) this.dropped();
      };
    });
  }
  // a link that went quiet while others are in the room is treated as dropped (a phone back from the background can
  // hold a socket that looks open but is dead)
  watch() {
    clearInterval(this.wd);
    this.wd = setInterval(() => { if (this.connected && this.pres.size && performance.now() - this.heardAt > 4000) { const w = this.ws; this.dropped(); try { w.close(); } catch (e) { /* gone */ } } }, 1000);
  }
  dropped() {
    if (this.left || this.reconnecting) return;
    this.connected = false; this.reconnecting = true; this.dropAt = performance.now(); this.ws = null;
    this.rebuild(); this.retry();
  }
  retry() {
    if (this.left) return;
    if (performance.now() - this.dropAt > RECONNECT_T * 1000) { this.reconnecting = false; this.pres.clear(); this.rebuild(); if (this.onLost) this.onLost(); return; }
    let ws; try { ws = this.open(); } catch (e) { setTimeout(() => this.retry(), 1500); return; }
    this.ws = ws; let done = false;
    const fail = () => { if (done) return; done = true; if (ws === this.ws) { this.ws = null; setTimeout(() => this.retry(), 1500); } };
    const to = setTimeout(() => { fail(); try { ws.close(); } catch (e) { /* gone */ } }, 5000);
    ws.onmessage = (e) => {
      let m; try { m = JSON.parse(e.data); } catch (er) { return; }
      this.heardAt = performance.now();
      if (m && m.t === 'hello') { clearTimeout(to); done = true; this.me = String(m.me); this.connected = true; this.reconnecting = false; this.pres.clear(); this.rebuild(); }
      else this.onData(m);
    };
    ws.onclose = () => { clearTimeout(to); if (!done) fail(); else if (ws === this.ws) this.dropped(); };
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
  leave() { this.left = true; clearInterval(this.wd); try { if (this.ws) this.ws.close(1000); } catch (e) { /* gone */ } this.ws = null; this.pres.clear(); this.peers = []; this.connected = false; this.reconnecting = false; }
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
  constructor() { this.peer = null; this.conns = new Map(); this.pres = new Map(); this.peers = []; this.me = null; this.connected = false; this.isHost = false; this.hostConn = null; this.mine = {}; this.onPeers = null; this.onLost = null; this.p2p = true; this.left = false; this.reconnecting = false; }
  get nr() { return this.peer; }
  async join(code, host) {
    const [Peer, ice] = await Promise.all([loadPeerLib(), iceServers()]);
    this.isHost = host; this.code = code;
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
      else if (c === this.hostConn && !this.left) { this.connected = false; this.reconnecting = true; this.dropAt = performance.now(); this.retry(); }
      this.rebuild();
    });
  }
  // a guest whose link to the host broke dials the host again with the same peer (so the same id) for a while
  retry() {
    if (this.left || !this.peer || this.peer.destroyed) { this.reconnecting = false; return; }
    if (performance.now() - this.dropAt > RECONNECT_T * 1000) { this.reconnecting = false; this.pres.clear(); this.rebuild(); if (this.onLost) this.onLost(); return; }
    try { if (this.peer.disconnected) this.peer.reconnect(); } catch (e) { /* retried below */ }
    let c; try { c = this.peer.connect(hostId(this.code), { reliable: true, serialization: 'json' }); } catch (e) { setTimeout(() => this.retry(), 2000); return; }
    let done = false;
    const to = setTimeout(() => { if (!done) { done = true; try { c.close(); } catch (e) { /* gone */ } this.retry(); } }, 6000);
    c.on('open', () => { if (done) return; done = true; clearTimeout(to); this.hostConn = c; this.pres.clear(); this.adopt(c); this.connected = true; this.reconnecting = false; this.rebuild(); });
    c.on('error', () => { if (done) return; done = true; clearTimeout(to); setTimeout(() => this.retry(), 1500); });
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
  leave() { this.left = true; try { if (this.peer) this.peer.destroy(); } catch (e) { /* gone */ } this.peer = null; this.conns.clear(); this.pres.clear(); this.peers = []; this.connected = false; this.reconnecting = false; }
}
