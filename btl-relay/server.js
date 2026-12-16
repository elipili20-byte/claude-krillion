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
  if (req.url.startsWith('/ping')) { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('pong ' + Date.now()); }
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('Behind The Line relay: ' + rooms.size + ' rooms open, ' + hub.size + ' players online, ' + served + ' messages relayed since start');
});
const wss = new WebSocketServer({ server, maxPayload: 64 * 1024 });
// ---- the hub: who's online (by player id), friend requests by username, invites to a game. Nothing is stored:
// each game keeps its own friends list; the hub only passes notes between players who are online right now.
const hub = new Map();   // pid -> { ws, name }
const clean = x => String(x == null ? '' : x).slice(0, 24);
const sendTo = (pid, msg) => { const h = hub.get(pid); if (h && h.ws.readyState === 1) { try { h.ws.send(JSON.stringify(msg)); } catch (e) { } return true; } return false; };
function hubConn(ws) {
  let me = null; ws.isAlive = true; ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', (data, isBinary) => {
    if (isBinary) return; let m; try { m = JSON.parse(data.toString()); } catch (e) { return; } if (!m || typeof m !== 'object') return;
    if (m.t === 'hi') { const pid = clean(m.pid); if (!/^[a-z0-9]{6,32}$/i.test(pid)) return; const old = hub.get(pid); if (old && old.ws !== ws) { try { old.ws.close(4000, 'elsewhere'); } catch (e) { } }
      me = pid; hub.set(pid, { ws, name: clean(m.name) || 'Player' }); return; }
    if (!me) return;
    if (m.t === 'name') { const h = hub.get(me); if (h) h.name = clean(m.name) || 'Player'; return; }
    if (m.t === 'who') { const ids = Array.isArray(m.ids) ? m.ids.slice(0, 200) : []; const on = {}; for (const id of ids) { const h = hub.get(clean(id)); if (h && h.ws.readyState === 1) on[clean(id)] = h.name; } try { ws.send(JSON.stringify({ t: 'who', on })); } catch (e) { } return; }
    // a friend request goes to everyone online with that username (the receiver sees who's asking and accepts or not)
    if (m.t === 'freq') { const want = clean(m.to).toLowerCase(); let n = 0; const from = { pid: me, name: (hub.get(me) || {}).name }; for (const [pid, h] of hub) if (pid !== me && h.name.toLowerCase() === want && h.ws.readyState === 1) { n++; try { h.ws.send(JSON.stringify({ t: 'freq', from })); } catch (e) { } } try { ws.send(JSON.stringify({ t: 'freq-sent', to: clean(m.to), n })); } catch (e) { } return; }
    if (m.t === 'facc') { sendTo(clean(m.to), { t: 'facc', from: { pid: me, name: (hub.get(me) || {}).name } }); return; }
    if (m.t === 'inv') { const ok = sendTo(clean(m.to), { t: 'inv', from: { pid: me, name: (hub.get(me) || {}).name }, code: clean(m.code).toUpperCase() }); try { ws.send(JSON.stringify({ t: 'inv-sent', to: clean(m.to), ok })); } catch (e) { } return; }
    if (m.t === 'inv-ans') { sendTo(clean(m.to), { t: 'inv-ans', from: { pid: me, name: (hub.get(me) || {}).name }, yes: !!m.yes, code: clean(m.code) }); return; }
  });
  const bye = () => { if (me && hub.get(me) && hub.get(me).ws === ws) hub.delete(me); };
  ws.on('close', bye); ws.on('error', bye);
}
wss.on('connection', (ws, req) => {
  if (/^\/hub(\?|$)/.test(req.url || '')) return hubConn(ws);
  const m = /[?&]room=([A-Z0-9]{3,8})/i.exec(req.url || ''); if (!m) return ws.close(1008, 'room?');
  const code = m[1].toUpperCase();
  let set = rooms.get(code); if (!set) { set = new Set(); rooms.set(code, set); }
  if (set.size >= 12) return ws.close(1008, 'full');
  set.add(ws); ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', (data, isBinary) => {
    if (isBinary) return;
    // "?" = latency probe, answered by the server itself; everything else goes to the others in the room
    if (data.length === 1 && data[0] === 63) { try { ws.send('!'); } catch (e) { } return; }
    served++; const text = data.toString();   // (forward as text: a Buffer would arrive as binary in the browser)
    for (const o of set) if (o !== ws && o.readyState === 1) { try { o.send(text); } catch (e) { } }
  });
  const bye = () => { set.delete(ws); if (!set.size) rooms.delete(code); };
  ws.on('close', bye); ws.on('error', bye);
});
// drop dead connections (a closed laptop lid never says goodbye)
setInterval(() => { for (const ws of wss.clients) { if (!ws.isAlive) { try { ws.terminate(); } catch (e) { } continue; } ws.isAlive = false; try { ws.ping(); } catch (e) { } } }, 15000);
server.listen(PORT, () => console.log('BTL relay listening on ' + PORT));
