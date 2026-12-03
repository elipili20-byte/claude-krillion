# Behind The Line: setting up online friend trading

Trading players with friends needs a small online database that every copy of the game talks to. You set it up **once** (about 10 minutes, free). After that, everyone who plays your game from your GitHub repo can trade automatically.

You need two files:
- `btl-online.sql`: the database setup (paste it into Supabase).
- `btl-online.json`: a tiny settings file you create and upload to GitHub next to the game.

## 1. Create a free Supabase project
1. Go to https://supabase.com and sign up. GitHub login works.
2. Click **New project**.
   - Give it any name (for example `behind-the-line`).
   - Pick a strong database password (you won't need it in the game).
   - Choose the region closest to you.
3. Wait a minute or two while it starts.

## 2. Let players make accounts with just a username
The game signs people up with a username and password only. No email is sent.
1. In the project, open **Authentication → Sign In / Providers** (on some dashboards it's **Authentication → Providers → Email**).
2. Make sure **Email** sign-in is **enabled**.
3. Turn **Confirm email** **OFF** and save.
   - If this stays on, account creation will fail with "The server needs Confirm email turned OFF".

## 3. Create the tables and trade rules
1. Open **SQL Editor → New query**.
2. Open `btl-online.sql`, copy **all** of it, paste it in, and click **Run**.
   - It should finish with "Success. No rows returned".
   - It's safe to run again later, for example after a game update that changes it.

## 4. Copy your project's address and public key
1. Open **Project Settings → API**. On newer dashboards: **Project Settings → Data API** for the URL and **API Keys** for the key.
2. Copy the **Project URL**. It looks like `https://abcdefghijkl.supabase.co`.
3. Copy the **anon / public** key. It's a long text starting with `eyJ...`, or `sb_publishable_...` on newer projects.

The anon/public key is **meant to be public**: it can only call the trade functions, and the database rules stop anything else. **Never** put the `service_role` / secret key anywhere in the game or on GitHub.

## 5. Put the settings next to the game on GitHub
1. Create a file named exactly **`btl-online.json`** with this content, using your two values:
   ```json
   { "url": "https://abcdefghijkl.supabase.co", "key": "PASTE-THE-ANON-PUBLIC-KEY-HERE" }
   ```
2. Upload it to the **same GitHub repo and folder** as your `behind-the-line-vN.html` files. That's the same place the in-game updater looks.
3. That's it. The game finds `btl-online.json` by itself.

No GitHub repo, or testing one copy? In the game go to **TRADES → ONLINE TRADES**. If it says "not set up yet", paste the URL and key into the two boxes there.

## 6. Playing
- Each player: **TRADES → ONLINE TRADES → CREATE ACCOUNT** (pick a username and password).
- **FIND FRIENDS**: search a username, look at their franchise roster, pick up to 6 players on each side and **SEND OFFER**.
- The other player gets a notification within about 30 seconds while the game is open (red badge on TRADES). They can **ACCEPT**, **DECLINE** or **COUNTER**.
- A trade only happens when the person who received the final offer accepts it. Sending an offer counts as your acceptance.
- Players move between the two careers permanently, next time each game syncs. Syncing happens whenever you open Online Trades.

## How cheating and duplication are prevented
All of this is enforced on the server, not in the game file:
- Every player online has one server ID and exactly one owner. Accepting a trade re-checks ownership and moves every player in one database transaction, so a player can't end up on two teams or be traded twice.
- You can only offer players you own and ask for players your friend owns. Other open offers that involve a traded player are cancelled automatically.
- The game file can't touch the tables directly. Row-level security is on, and everything goes through the checked functions in `btl-online.sql`.
- Ratings are capped:
  - Ratings uploaded later can only rise slowly (normal progression: +1 per upload, or +4 after 12 hours).
  - Positions can't change.
  - Players added after your first upload (draft picks, signings) can't arrive above 82 OVR.

**Honest limit:** your single-player career is saved in your own browser, so someone determined could still edit their local save before their *first* upload. The server stops duplicating players, stealing them, or inflating them afterwards, but it can't replay your whole season to prove your starting roster is real.

## Good to know
- Supabase's free plan may pause a project after a stretch of no activity. If trading stops working, open the Supabase dashboard and click **Restore project**.
- To reset everything, run `drop table if exists public.transfers, public.offers, public.players, public.profiles cascade;` in the SQL Editor, then run `btl-online.sql` again.
- Accounts can be removed under **Authentication → Users**.
