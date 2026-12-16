// Behind The Line relay on Cloudflare Workers (free plan). Same protocol as the Node relay in btl-relay/:
//   wss://<worker>/?room=CODE  - every text message is forwarded to the others in the room; "?" is answered with "!"
//   wss://<worker>/hub         - friends: hi / name / who / freq / facc / inv / inv-ans
//   https://<worker>/ping      - "pong <time>"
// One Durable Object per room (and one for the hub). Nothing is stored; a room disappears when it empties.
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS' };
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
    if (url.pathname === '/ping') return new Response('pong ' + Date.now(), { headers: { ...CORS, 'Cache-Control': 'no-store', 'Content-Type': 'text/plain' } });
    if (url.pathname === '/' && req.headers.get('Upgrade') !== 'websocket') return new Response('Behind The Line relay (Cloudflare) - ok', { headers: CORS });
    let name;
    if (url.pathname === '/hub') name = 'hub';
    else { const m = /^[A-Z0-9]{3,8}$/.exec((url.searchParams.get('room') || '').toUpperCase()); if (!m) return new Response('room?', { status: 400, headers: CORS }); name = 'room:' + m[0]; }
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('websocket only', { status: 426, headers: CORS });
    return env.ROOM.get(env.ROOM.idFromName(name)).fetch(req);
  },
};
const clean = x => String(x == null ? '' : x).slice(0, 24).replace(/[\u0000-\u001f\u007f]/g, '');
const okPid = pid => /^[a-z0-9]{6,32}$/i.test(pid);
export class Room {
  constructor(state) { this.state = state; }
  async fetch(req) {
    const pair = new WebSocketPair(), [client, server] = Object.values(pair);
    const isHub = new URL(req.url).pathname === '/hub';
    this.state.acceptWebSocket(server);
    server.serializeAttachment({ hub: isHub, pid: null, name: 'Player', rl: 0, rt: 0 });
    return new Response(null, { status: 101, webSocket: client });
  }
  att(ws) { try { return ws.deserializeAttachment() || {}; } catch (e) { return {}; } }
  set(ws, a) { try { ws.serializeAttachment(a); } catch (e) { } }
  say(ws, m) { try { ws.send(JSON.stringify(m)); } catch (e) { } }
  limited(ws, a, per) { const now = Date.now(); if (now - (a.rt || 0) > 1000) { a.rt = now; a.rl = 0; } a.rl = (a.rl || 0) + 1; this.set(ws, a); return a.rl > per; }
  webSocketMessage(ws, msg) {
    if (typeof msg !== 'string') return;
    const a = this.att(ws);
    if (a.hub) return this.hub(ws, a, msg);
    if (msg === '?') { try { ws.send('!'); } catch (e) { } return; }
    if (this.limited(ws, a, 160)) { try { ws.close(1008, 'slow down'); } catch (e) { } return; }
    for (const o of this.state.getWebSockets()) if (o !== ws) { try { o.send(msg); } catch (e) { } }
  }
  hub(ws, a, msg) {
    if (this.limited(ws, a, 40)) { try { ws.close(1008, 'slow down'); } catch (e) { } return; }
    let m; try { m = JSON.parse(msg); } catch (e) { return; } if (!m || typeof m !== 'object') return;
    const all = () => this.state.getWebSockets().map(w => [w, this.att(w)]).filter(([w, x]) => x.hub);
    const online = pid => all().some(([w, x]) => x.pid === pid), nameOf = pid => { const f = all().find(([w, x]) => x.pid === pid); return f ? f[1].name : ''; };
    const sendTo = (pid, note) => { let n = 0; for (const [w, x] of all()) if (x.pid === pid) { try { w.send(JSON.stringify(note)); n++; } catch (e) { } } return n > 0; };
    if (m.t === 'hi') { const pid = clean(m.pid); if (!okPid(pid)) return this.say(ws, { t: 'err', why: 'bad id' }); a.pid = pid; a.name = clean(m.name) || 'Player'; this.set(ws, a); return this.say(ws, { t: 'hi', ok: true }); }
    if (!a.pid) return;
    if (m.t === 'name') { a.name = clean(m.name) || 'Player'; this.set(ws, a); return; }
    if (m.t === 'who') { const ids = Array.isArray(m.ids) ? m.ids.slice(0, 200) : [], on = {}; for (const id of ids) { const k = clean(id); if (online(k)) on[k] = nameOf(k); } return this.say(ws, { t: 'who', on }); }
    if (m.t === 'freq') { const want = clean(m.to).toLowerCase(); if (!want) return; const seen = new Set(); for (const [w, x] of all()) if (x.pid !== a.pid && x.name.toLowerCase() === want) { seen.add(x.pid); try { w.send(JSON.stringify({ t: 'freq', from: { pid: a.pid, name: a.name } })); } catch (e) { } } return this.say(ws, { t: 'freq-sent', to: clean(m.to), n: seen.size }); }
    if (m.t === 'facc') { sendTo(clean(m.to), { t: 'facc', from: { pid: a.pid, name: a.name } }); return; }
    if (m.t === 'inv') { const code = clean(m.code).toUpperCase(); if (!/^[A-Z0-9]{3,8}$/.test(code)) return; const ok = sendTo(clean(m.to), { t: 'inv', from: { pid: a.pid, name: a.name }, code }); return this.say(ws, { t: 'inv-sent', to: clean(m.to), ok }); }
    if (m.t === 'inv-ans') { sendTo(clean(m.to), { t: 'inv-ans', from: { pid: a.pid, name: a.name }, yes: !!m.yes, code: clean(m.code) }); return; }
  }
  webSocketClose(ws) { try { ws.close(); } catch (e) { } }
  webSocketError(ws) { try { ws.close(); } catch (e) { } }
}
