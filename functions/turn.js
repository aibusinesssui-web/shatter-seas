// Cloudflare Pages Function: GET /turn
// Hands the game short-lived TURN credentials (Cloudflare Realtime TURN), so players whose network blocks a direct
// WebRTC link (mobile data, strict routers) can still play through a relay.
// Secrets (set in the Pages project settings, never in code): TURN_KEY_ID, TURN_KEY_API_TOKEN.
// There is no sign-in in this game, so the only guards are: answer only the game's own pages, and keep the
// credentials short-lived. Without the secrets it answers 503 and the game falls back to direct links only.

const ALLOWED = [
  /^https:\/\/shatter-seas\.pages\.dev$/,
  /^https:\/\/[a-z0-9-]+\.shatter-seas\.pages\.dev$/,   // preview deployments
  /^https:\/\/aibusinesssui-web\.github\.io$/,
  /^http:\/\/localhost(:\d+)?$/,
];
const TTL = 4 * 3600;   // seconds: longer than a play session, short enough that a copied credential soon dies

function cors(origin) {
  return origin ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET', 'Vary': 'Origin' } : {};
}
const reply = (body, status, origin) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...cors(origin) },
});

export async function onRequest(context) {
  const { request, env } = context;
  const origin = request.headers.get('Origin') || '';
  const okOrigin = ALLOWED.some((re) => re.test(origin)) ? origin : '';
  // same-origin GETs from shatter-seas.pages.dev may come without an Origin header: check the Referer then
  const ref = request.headers.get('Referer') || '';
  const sameSite = !origin && /^https:\/\/([a-z0-9-]+\.)?shatter-seas\.pages\.dev\//.test(ref);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(okOrigin) });
  if (request.method !== 'GET') return reply({ error: 'method' }, 405, okOrigin);
  if (!okOrigin && !sameSite) return reply({ error: 'origin' }, 403, '');
  if (!env.TURN_KEY_ID || !env.TURN_KEY_API_TOKEN) return reply({ error: 'not configured' }, 503, okOrigin);
  try {
    const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate-ice-servers`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttl: TTL }),
    });
    if (!r.ok) return reply({ error: 'upstream ' + r.status }, 502, okOrigin);
    const data = await r.json();
    return reply({ iceServers: data.iceServers || [], ttl: TTL }, 200, okOrigin);
  } catch (e) {
    return reply({ error: 'upstream' }, 502, okOrigin);
  }
}
