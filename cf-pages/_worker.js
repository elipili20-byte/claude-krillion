// Pages "advanced mode": this file sits in the build output folder, so Pages runs it for every request.
// Everything (including WebSocket upgrades) is handed to the claude-krillion Worker through the RELAY service binding.
export default {
  async fetch(request, env) {
    if (!env.RELAY) return new Response('RELAY binding missing - add a Service binding named RELAY (service: claude-krillion) in Settings > Bindings, then redeploy', { status: 500 });
    return env.RELAY.fetch(request);
  },
};
