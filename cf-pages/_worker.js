// Pages "advanced mode": this file sits in the build output folder, so Pages runs it for every request.
// Everything (including WebSocket upgrades) is handed to the claude-krillion Worker through the RELAY service binding.
// /wstest shows a small self-test of the game connections through this address.
const TEST = `<!DOCTYPE html><meta charset="utf-8"><title>BTL relay self-test</title><body style="font:16px monospace;padding:16px"><div id="o">testing…</div><script>
const o = document.getElementById('o'), out = []; const say = t => { out.push(t); o.innerHTML = out.join('<br>'); };
const base = location.origin.replace(/^http/, 'ws');
function room() { return new Promise(r => { const code = 'T' + Math.random().toString(36).slice(2, 5).toUpperCase(); const a = new WebSocket(base + '/?room=' + code), b = new WebSocket(base + '/?room=' + code); let opened = 0, t0;
  const go = () => { if (++opened < 2) return; t0 = Date.now(); a.send('hello-from-a'); };
  a.onopen = go; b.onopen = go; b.onmessage = e => { if (e.data === 'hello-from-a') { say('ROOM OK: message passed between two players in ' + (Date.now() - t0) + ' ms'); const p0 = Date.now(); a.onmessage = x => { if (x.data === '!') { say('ROOM ping: ' + (Date.now() - p0) + ' ms round trip'); a.close(); b.close(); r(); } }; a.send('?'); } };
  a.onerror = b.onerror = () => { say('ROOM FAILED: websocket error'); r(); }; setTimeout(() => { say('ROOM: timeout'); r(); }, 8000); }); }
function hub() { return new Promise(r => { const w = new WebSocket(base + '/hub'); w.onopen = () => w.send(JSON.stringify({ t: 'hi', pid: 'selftest' + Math.random().toString(36).slice(2, 8), name: 'Test' })); w.onmessage = e => { say('HUB OK: ' + e.data); w.close(); r(); }; w.onerror = () => { say('HUB FAILED'); r(); }; setTimeout(() => { say('HUB: timeout'); r(); }, 8000); }); }
function echo() { return new Promise(r => { const w = new WebSocket('wss://ws.postman-echo.com/raw'); w.onopen = () => w.send('x'); w.onmessage = () => { say('BROWSER websockets OK (postman echo)'); w.close(); r(); }; w.onerror = () => { say('BROWSER websockets blocked here (postman echo failed too)'); r(); }; setTimeout(() => { say('echo timeout'); r(); }, 6000); }); }
(async () => { await echo(); await room(); await hub(); const d = await (await fetch('/diag')).text(); say('SERVER-SIDE: ' + d); say('DONE'); })();
</script>`;
export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname === '/wstest') return new Response(TEST, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
    if (new URL(request.url).pathname === '/diag') {
      if (!env.RELAY) return new Response('no RELAY binding');
      try { const r = await env.RELAY.fetch(new Request(new URL('/?room=DIAG', request.url), { headers: { Upgrade: 'websocket' } })); let extra = ''; if (r.webSocket) { r.webSocket.accept(); r.webSocket.close(1000, 'diag'); extra = ' (got a websocket back)'; } else { extra = ' body: ' + (await r.text()).slice(0, 200); } return new Response('relay answered ' + r.status + extra); }
      catch (e) { return new Response('relay fetch threw: ' + (e && e.message)); }
    }
    if (!env.RELAY) return new Response('RELAY binding missing - add a Service binding named RELAY (service: claude-krillion) in Settings > Bindings, then redeploy', { status: 500 });
    try { return await env.RELAY.fetch(request); } catch (e) { return new Response('relay error: ' + (e && e.message), { status: 502 }); }
  },
};
