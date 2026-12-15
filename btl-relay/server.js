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
  res.end('Behind The Line relay: ' + rooms.size + ' rooms open, ' + served + ' messages relayed since start');
});
const wss = new WebSocketServer({ server, maxPayload: 64 * 1024 });
wss.on('connection', (ws, req) => {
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
