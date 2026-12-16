# Behind The Line relay on Cloudflare (free)

A second game server that runs on Cloudflare's network (close to every player, no sleeping). Same protocol as `btl-relay/`.

## Deploy (about 5 minutes, no card needed)
1. Make a free account at https://dash.cloudflare.com/sign-up (email + password).
2. In the dashboard: **Workers & Pages → Create → Import a repository** (connect GitHub when asked, pick `claude-krillion`).
3. Settings for the build: **Root directory** `cf-relay`, deploy command `npx wrangler deploy` (the default). Project name `btl-relay`.
4. Deploy. When it finishes you get an address like `https://btl-relay.<yourname>.workers.dev`. Open `<that address>/ping` - it should say `pong`.
5. Tell the game about it: in `btl-online.json` at the repo root add
   `"relays": ["wss://btl-relay.<yourname>.workers.dev"]`
   (keep the existing `relay` line - the game uses both and takes whichever answers first).

Durable Objects are included in the free plan (the "SQLite-backed" kind this uses). Free limits: 100,000 requests a day - a game uses one request per connection, so that is thousands of games a day.
