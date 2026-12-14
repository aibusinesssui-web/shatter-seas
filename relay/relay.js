// shatter-seas-relay: a Cloudflare Worker + Durable Object that relays online matches over WebSockets, so players
// on any network (mobile data, strict routers) can meet without a direct WebRTC link.
// One Durable Object per room code. It behaves like the old PeerJS star: one host per room, guests join an existing
// host, and every presence message is passed on to everyone else in the room. It stores nothing.
// Free-plan friendly: WebSocket hibernation API, no storage, incoming messages billed at 20:1.
import { DurableObject } from 'cloudflare:workers';

const ALLOWED = [
  /^https:\/\/shatter-seas\.pages\.dev$/,
  /^https:\/\/[a-z0-9-]+\.shatter-seas\.pages\.dev$/,   // preview deployments
  /^https:\/\/aibusinesssui-web\.github\.io$/,
  /^http:\/\/localhost(:\d+)?$/,
];
const MAX_PEERS = 8, MAX_MSG = 16000;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const m = url.pathname.match(/^\/room\/([a-z0-9]{4})$/);
    if (!m) return new Response('shatter-seas relay', { status: 404 });
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('expected a websocket', { status: 426 });
    if (!ALLOWED.some((re) => re.test(request.headers.get('Origin') || ''))) return new Response('origin', { status: 403 });
    return env.ROOMS.get(env.ROOMS.idFromName(m[1])).fetch(request);
  },
};

const info = (ws) => ws.deserializeAttachment() || {};

export class Room extends DurableObject {
  async fetch(request) {
    const q = new URL(request.url).searchParams, host = q.get('role') === 'host', key = q.get('k') || '';
    // a client that sends its secret key gets the same id every time it connects, so a dropped player can come back
    // as themselves. The id is a hash of the key: others see the id, never the key, so nobody can take a seat that is not theirs.
    let peer = null;
    if (/^[0-9a-f]{32}$/.test(key)) peer = 'r' + [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('ss-relay:' + key)))].map((x) => x.toString(16).padStart(2, '0')).join('').slice(0, 11);
    if (peer) for (const ws of this.ctx.getWebSockets()) {   // the same player again: the old socket (usually already dead) gives way, without a 'bye'
      const o = info(ws); if (o.peer === peer && !o.gone) { ws.serializeAttachment({ ...o, gone: true }); try { ws.close(4000, 'replaced'); } catch (e) { /* closed */ } }
    }
    const live = this.ctx.getWebSockets().filter((ws) => info(ws).peer && !info(ws).gone);
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    // refusals are sent as close codes the game understands: 4001 code taken, 4004 no such room, 4003 room full
    const err = host && live.some((ws) => info(ws).host) ? [4001, 'taken']
      : !host && !live.some((ws) => info(ws).host) ? [4004, 'no-host']
      : live.length >= MAX_PEERS ? [4003, 'full'] : null;
    if (err) server.close(err[0], err[1]);
    else {
      if (!peer) peer = 'r' + crypto.randomUUID().replace(/-/g, '').slice(0, 11);   // ids come from the server, so nobody can pose as someone else
      server.serializeAttachment({ peer, host });
      server.send(JSON.stringify({ t: 'hello', me: peer }));
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(ws, msg) {
    if (typeof msg !== 'string' || msg.length > MAX_MSG) return;
    const me = info(ws); if (!me.peer || me.gone) return;
    if (msg.startsWith('{"t":"p"')) {   // presence: passed on untouched, tagged with the sender (no parsing: this is the hot path)
      const out = '{"peer":"' + me.peer + '",' + msg.slice(1);
      for (const o of this.ctx.getWebSockets()) if (o !== ws && info(o).peer && !info(o).gone) { try { o.send(out); } catch (e) { /* closing */ } }
      return;
    }
    let m; try { m = JSON.parse(msg); } catch (e) { return; }
    if (!m || typeof m.s !== 'number') return;
    if (m.t === 'ping' && !me.host) {   // a guest's ping goes to the host, whose pong comes back here: the round trip the guest really has
      const h = this.ctx.getWebSockets().find((o) => info(o).host && !info(o).gone);
      if (h) { try { h.send(JSON.stringify({ t: 'ping', s: m.s, from: me.peer })); } catch (e) { /* closing */ } }
    } else if (m.t === 'pong' && me.host && typeof m.to === 'string') {
      const g = this.ctx.getWebSockets().find((o) => info(o).peer === m.to && !info(o).gone);
      if (g) { try { g.send(JSON.stringify({ t: 'pong', s: m.s })); } catch (e) { /* closing */ } }
    }
  }

  webSocketClose(ws, code) {
    this.gone(ws);
    if (code !== 1006) { try { ws.close(code === 1005 ? 1000 : code, 'bye'); } catch (e) { /* already closed */ } }
  }
  webSocketError(ws) { this.gone(ws); }
  gone(ws) {
    const me = info(ws); if (!me.peer || me.gone) return;
    ws.serializeAttachment({ ...me, gone: true });
    const out = JSON.stringify({ t: 'bye', peer: me.peer });
    for (const o of this.ctx.getWebSockets()) if (o !== ws && info(o).peer && !info(o).gone) { try { o.send(out); } catch (e) { /* closing */ } }
  }
}
