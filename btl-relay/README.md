# Behind The Line relay (Render)

A private relay for multiplayer, so games can talk through your own server instead of public ones.

## Set it up (once, ~3 minutes)
1. Make sure this `btl-relay` folder is in your GitHub repo (claude-krillion).
2. Go to https://dashboard.render.com → **New** → **Web Service** → pick the `claude-krillion` repo.
3. Settings:
   - **Name:** `btl-relay` (the game looks for `https://btl-relay.onrender.com` by default)
   - **Root Directory:** `btl-relay`
   - **Runtime:** Node · **Build command:** `npm install` · **Start command:** `node server.js`
   - **Instance type:** Free · **Region:** Ohio (US East) is closest for most US players
4. Click **Create Web Service**. When it says Live, open the URL: you should see "Behind The Line relay: 0 rooms open".

If you named it something else, put the address in `btl-online.json` in the repo root, next to "turn":
`"relay": "wss://YOUR-NAME.onrender.com"`

Free tier note: Render puts a free service to sleep after 15 minutes without traffic, and the first player to open
the multiplayer menu wakes it (takes ~30 s). The game pings it as soon as you open "Play a friend", so by the time
your friend has the code it's usually awake.
