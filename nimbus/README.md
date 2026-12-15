# Nimbus: your own browser VPN

Nimbus has two parts:

- **The proxy server** (`server.js`). Like hide.me or CroxyProxy, it loads websites for you, so the sites see the server's IP address instead of yours.
- **The Nimbus browser** (`public/index.html`). It has tabs, an address bar, back/forward/reload, bookmarks, a server-location picker, and privacy switches. You don't download it: you open your server's web address and it's there.

You can run several copies of the server in different places, for example the USA, Germany and Singapore, then switch between them from the browser.

---

## Setup (about 15 minutes, free)

### 1. Files on GitHub
Already done. Nimbus is in the `nimbus` folder of the `claude-krillion` repo, and `render.yaml` is at the top level of the repo.

### 2. Start the servers on Render
1. Make a free account at **render.com**. Signing in with GitHub is easiest.

**Option A: all 4 locations at once**
2. In Render, click **New**, then **Blueprint**, and pick your `claude-krillion` repo.
3. Render reads `render.yaml` and gets ready to make 4 servers. It will ask for an `ACCESS_PASSWORD` for each one. Make up a password and use the same one for all of them.
4. Click **Apply** and wait a few minutes until each one says **Live**.

**Option B: one server at a time** (use this if Option A asks for something you don't have)
2. Click **New**, then **Web Service**, and pick your `claude-krillion` repo.
3. Fill in:
   - **Root Directory:** `nimbus`  (important!)
   - **Region:** choose where you want this server, for example Oregon or Frankfurt
   - **Build command:** `npm install`
   - **Start command:** `node server.js`
   - **Instance type:** Free
   - Under **Environment variables**, add `SERVER_NAME` (for example `Germany`) and `ACCESS_PASSWORD` (your password)
4. Click **Create Web Service**. To add more locations, repeat these steps with a different region.

### 3. Use it
1. Open your server's address. Render shows it at the top of the page, something like `https://nimbus-us-west.onrender.com`.
2. Enter your password. Nimbus opens.
3. To add your other locations, click the server button (top right), then **Add or manage servers…**. Paste each server's address and give it a name.
4. Click **Check what IP websites see** to confirm it works. It should show the server's city, not yours.

Tip: In Chrome, open the menu (⋮), then **Cast, save and share**, then **Install page as app**. Nimbus then opens in its own window like a real browser.

---

## Good to know
- **First load is slow.** Free Render servers go to sleep after about 15 minutes of no use, and waking one takes up to a minute. The dot next to the server name turns green when it's awake.
- **Keep the password on.** Without one, anyone who finds your address can use your server.
- **Heavy sites may break.** Simple sites work well: Wikipedia, news, Reddit (old.reddit.com), forums, search. Sites built on video, live chat or complex logins (YouTube, Discord, Google sign-in) often don't. The same is true of hide.me and other free web proxies.
- **It only covers Nimbus tabs.** Other apps on your Mac use your normal connection. Routing the whole computer needs a VPN app you install.
- **Privacy:** sites see the server's IP. Render, the company hosting it, could see your traffic. Don't treat it as stronger privacy than a trusted VPN.
- **Locked servers in other locations:** if a server you added keeps asking for the password, open that server's address in its own browser tab once and sign in there.
- **Privacy switches** (shield button): **Remove scripts** makes pages lighter and safer but breaks some sites. **Block cookies** stops sites from remembering you.
- Shortcuts: **Alt+T** opens a new tab, **Alt+W** closes the tab, **Ctrl/Cmd+L** goes to the address bar.

## Settings (environment variables)
| Name | What it does |
|---|---|
| `SERVER_NAME` | Name shown in the server picker |
| `ACCESS_PASSWORD` | Locks the server behind a password (recommended) |
| `PORT` | Set automatically by Render |

Run it on your own computer: install Node.js 20 or newer, run `node server.js`, then open http://localhost:3000.
