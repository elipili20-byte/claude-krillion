// Front door on a pages.dev address: every request (including WebSocket upgrades) is handed straight to the
// claude-krillion Worker through a service binding named RELAY. Needed because some networks block workers.dev.
export async function onRequest({ request, env }) {
  if (!env.RELAY) return new Response('RELAY binding missing - add a Service binding named RELAY to the claude-krillion worker', { status: 500 });
  return env.RELAY.fetch(request);
}
