// Behind The Line relay. One tiny server: each game connects with its room code, and everything one game sends
// goes straight to the other games in that room. No accounts, nothing stored. Runs anywhere Node runs (Render free tier).
const http = require('http');
const { WebSocketServer } = require('ws');
const PORT = process.env.PORT || 10000;
const rooms = new Map();   // code -> Set of sockets
let served = 0;
const server = http.createServer((req, res) => {
  // health check + a quick latency probe the game can hit over plain HTTPS
  res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Cache-Control', 'no-store');
  if ((req.url || '').startsWith('/ping')) { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('pong ' + Date.now()); }
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('Behind The Line relay: ' + rooms.size + ' rooms open, ' + hub.size + ' players online, ' + served + ' messages relayed since start');
});
const wss = new WebSocketServer({ server, maxPayload: 64 * 1024, perMessageDeflate: false });
// ---- the hub: who's online (by player id), friend requests by username, invites to a game. Nothing is stored:
// each game keeps its own friends list; the hub only passes notes between players who are online right now.
// One player id can be connected from several tabs at once; each tab gets every note for that id.
const hub = new Map();   // pid -> Set of sockets (each socket carries .name)
const MAX_HUB = 5000, MAX_ROOMS = 3000, RATE = 40;   // messages per second per socket before the socket is dropped
const clean = x => String(x == null ? '' : x).slice(0, 24).replace(/[\u0000-\u001f\u007f]/g, '');
const okPid = pid => /^[a-z0-9]{6,32}$/i.test(pid);
const nameOf = pid => { const set = hub.get(pid); if (!set) return ''; for (const w of set) if (w.readyState === 1) return w.name; return ''; };
const online = pid => { const set = hub.get(pid); if (!set) return false; for (const w of set) if (w.readyState === 1) return true; return false; };
const sendTo = (pid, msg) => { const set = hub.get(pid); if (!set) return false; const text = JSON.stringify(msg); let n = 0; for (const w of set) if (w.readyState === 1) { try { w.send(text); n++; } catch (e) { } } return n > 0; };
const say = (ws, msg) => { try { ws.send(JSON.stringify(msg)); } catch (e) { } };
// simple per-socket rate limit: a token bucket refilled every second
function limited(ws) { const now = Date.now(); if (!ws.rl || now - ws.rl.t > 1000) ws.rl = { t: now, n: 0 }; return ++ws.rl.n > RATE; }
function hubConn(ws) {
  let me = null; ws.isAlive = true; ws.name = 'Player'; ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', (data, isBinary) => {
    if (isBinary) return; if (limited(ws)) { try { ws.close(1008, 'slow down'); } catch (e) { } return; }
    let m; try { m = JSON.parse(data.toString()); } catch (e) { return; } if (!m || typeof m !== 'object') return;
    if (m.t === 'hi') { const pid = clean(m.pid); if (!okPid(pid)) return say(ws, { t: 'err', why: 'bad id' });
      if (me && me !== pid) bye();
      if (!hub.has(pid) && hub.size >= MAX_HUB) return say(ws, { t: 'err', why: 'full' });
      me = pid; ws.name = clean(m.name) || 'Player'; let set = hub.get(pid); if (!set) { set = new Set(); hub.set(pid, set); } set.add(ws); return say(ws, { t: 'hi', ok: true }); }
    if (!me) return;
    if (m.t === 'name') { ws.name = clean(m.name) || 'Player'; return; }
    if (m.t === 'who') { const ids = Array.isArray(m.ids) ? m.ids.slice(0, 200) : []; const on = {}; for (const id of ids) { const k = clean(id); if (online(k)) on[k] = nameOf(k); } return say(ws, { t: 'who', on }); }
    // a friend request goes to everyone online with that username (the receiver sees who's asking and accepts or not)
    if (m.t === 'freq') { const want = clean(m.to).toLowerCase(); if (!want) return; let n = 0; const from = { pid: me, name: ws.name };
      for (const [pid, set] of hub) { if (pid === me) continue; let hit = false; for (const w of set) if (w.readyState === 1 && w.name.toLowerCase() === want) { hit = true; say(w, { t: 'freq', from }); } if (hit) n++; }
      return say(ws, { t: 'freq-sent', to: clean(m.to), n }); }
    if (m.t === 'facc') { sendTo(clean(m.to), { t: 'facc', from: { pid: me, name: ws.name } }); return; }
    if (m.t === 'inv') { const code = clean(m.code).toUpperCase(); if (!/^[A-Z0-9]{3,8}$/.test(code)) return; const ok = sendTo(clean(m.to), { t: 'inv', from: { pid: me, name: ws.name }, code }); return say(ws, { t: 'inv-sent', to: clean(m.to), ok }); }
    if (m.t === 'inv-ans') { sendTo(clean(m.to), { t: 'inv-ans', from: { pid: me, name: ws.name }, yes: !!m.yes, code: clean(m.code) }); return; }
  });
  const bye = () => { if (!me) return; const set = hub.get(me); if (set) { set.delete(ws); if (!set.size) hub.delete(me); } };
  ws.on('close', bye); ws.on('error', bye);
}
wss.on('connection', (ws, req) => {
  if (/^\/hub(\?|$)/.test(req.url || '')) return hubConn(ws);
  const m = /[?&]room=([A-Z0-9]{3,8})/i.exec(req.url || ''); if (!m) return ws.close(1008, 'room?');
  const code = m[1].toUpperCase();
  let set = rooms.get(code); if (!set) { if (rooms.size >= MAX_ROOMS) return ws.close(1013, 'busy'); set = new Set(); rooms.set(code, set); }
  if (set.size >= 12) return ws.close(1008, 'full');
  set.add(ws); ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', (data, isBinary) => {
    if (isBinary) return;
    // "?" = latency probe, answered by the server itself; everything else goes to the others in the room
    if (data.length === 1 && data[0] === 63) { try { ws.send('!'); } catch (e) { } return; }
    if (limited(ws) && ws.rl.n > RATE * 4) { try { ws.close(1008, 'slow down'); } catch (e) { } return; }   // games send ~20/s; only a flood gets cut
    served++; const text = data.toString();   // (forward as text: a Buffer would arrive as binary in the browser)
    for (const o of set) if (o !== ws && o.readyState === 1) { try { o.send(text); } catch (e) { } }
  });
  const bye = () => { set.delete(ws); if (!set.size) rooms.delete(code); };
  ws.on('close', bye); ws.on('error', bye);
});
// drop dead connections (a closed laptop lid never says goodbye)
setInterval(() => { for (const ws of wss.clients) { if (!ws.isAlive) { try { ws.terminate(); } catch (e) { } continue; } ws.isAlive = false; try { ws.ping(); } catch (e) { } } }, 15000);
// never let one bad packet take the whole server down
process.on('uncaughtException', e => console.error('relay error (kept running):', e && e.message));
process.on('unhandledRejection', e => console.error('relay rejection (kept running):', e && e.message));
server.listen(PORT, () => console.log('BTL relay listening on ' + PORT));
