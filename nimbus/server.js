'use strict';
/*
 * Nimbus — a web proxy ("browser VPN") in the style of hide.me / CroxyProxy.
 * Pages are fetched by this server, so websites see the server's IP, not yours.
 * No dependencies. Needs Node 20+.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const dns = require('dns').promises;
const net = require('net');
const crypto = require('crypto');
const { Readable } = require('stream');

const PORT = process.env.PORT || 3000;
const SERVER_NAME = process.env.SERVER_NAME || 'My Server';
const PASSWORD = process.env.ACCESS_PASSWORD || '';
const ALLOW_PRIVATE = process.env.ALLOW_PRIVATE === '1'; // testing only
const INDEX_HTML = path.join(__dirname, 'public', 'index.html');
const AUTH_TOKEN = PASSWORD
  ? crypto.createHash('sha256').update('nimbus:' + PASSWORD).digest('hex')
  : '';
const MAX_BODY = 25 * 1024 * 1024;

/* ---------------- small helpers ---------------- */

function parseCookies(header) {
  const out = {};
  (header || '').split(';').forEach((p) => {
    const i = p.indexOf('=');
    if (i > 0) {
      const k = p.slice(0, i).trim();
      let v = p.slice(i + 1).trim();
      try { v = decodeURIComponent(v); } catch (e) { /* keep raw */ }
      out[k] = v;
    }
  });
  return out;
}

function isHttps(req) {
  return (req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
}

function ownCookie(req, name, value, maxAge) {
  const secure = isHttps(req);
  return `${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; ` +
    (secure ? 'SameSite=None; Secure' : 'SameSite=Lax');
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function decodeEnt(s) {
  return s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0*39;/g, "'")
    .replace(/&#x0*27;/gi, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}
function encEnt(s) {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error('too big')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function json(res, obj, status = 200) {
  res.writeHead(status, {
    'content-type': 'application/json',
    'access-control-allow-origin': '*',
    'cache-control': 'no-store',
  });
  res.end(JSON.stringify(obj));
}

function page(title, body) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title><style>
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0f1220;color:#e8eaf6;font:16px/1.5 system-ui,-apple-system,Segoe UI,sans-serif}
.card{background:#181c30;border:1px solid #2a2f4a;border-radius:16px;padding:32px 36px;max-width:420px;text-align:center}
h1{font-size:22px;margin:0 0 8px}p{color:#9aa0c3;margin:0 0 16px}
input{width:100%;box-sizing:border-box;padding:12px 14px;border-radius:10px;border:1px solid #2f3557;background:#0f1220;color:#fff;font-size:15px;margin-bottom:12px}
button{width:100%;padding:12px;border:0;border-radius:10px;background:#6c7bff;color:#fff;font-weight:600;font-size:15px;cursor:pointer}
</style></head><body><div class="card">${body}</div></body></html>`;
}

function errorPage(res, status, msg) {
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' });
  res.end(page('Nimbus', `<h1>Hmm, that didn't work</h1><p>${escapeHtml(msg)}</p>`));
}

/* ---------------- cookie jar (per visitor, kept on the server) ---------------- */

const jars = new Map();
function getJar(sid) {
  let j = jars.get(sid);
  if (!j) { j = { touched: Date.now(), cookies: new Map() }; jars.set(sid, j); }
  j.touched = Date.now();
  return j;
}
setInterval(() => {
  const cutoff = Date.now() - 12 * 3600e3;
  for (const [k, v] of jars) if (v.touched < cutoff) jars.delete(k);
}, 10 * 60e3).unref();

function storeSetCookies(jar, host, list) {
  for (const sc of list) {
    const [nv, ...attrs] = sc.split(';');
    const i = nv.indexOf('=');
    if (i < 1) continue;
    const name = nv.slice(0, i).trim();
    const value = nv.slice(i + 1).trim();
    let domain = host, hostOnly = true, maxAge = null, exp = null;
    for (const a of attrs) {
      const eq = a.indexOf('=');
      const key = (eq < 0 ? a : a.slice(0, eq)).trim().toLowerCase();
      const val = eq < 0 ? '' : a.slice(eq + 1).trim();
      if (key === 'domain' && val) {
        const d = val.replace(/^\./, '').toLowerCase();
        if (host === d || host.endsWith('.' + d)) { domain = d; hostOnly = false; }
      } else if (key === 'max-age') {
        const n = parseInt(val, 10);
        if (!isNaN(n)) maxAge = Date.now() + n * 1000;
      } else if (key === 'expires') {
        const t = Date.parse(val);
        if (!isNaN(t)) exp = t;
      }
    }
    const expires = maxAge !== null ? maxAge : exp;
    const id = domain + '|' + name;
    if (expires !== null && expires <= Date.now()) jar.cookies.delete(id);
    else jar.cookies.set(id, { name, value, domain, hostOnly, expires });
  }
}

function cookieHeaderFor(jar, host) {
  const now = Date.now();
  const out = [];
  for (const [id, c] of jar.cookies) {
    if (c.expires !== null && c.expires <= now) { jar.cookies.delete(id); continue; }
    const match = c.hostOnly ? host === c.domain : (host === c.domain || host.endsWith('.' + c.domain));
    if (match) out.push(c.name + '=' + c.value);
  }
  return out.join('; ');
}

/* ---------------- safety: never proxy into private networks ---------------- */

function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const l = ip.toLowerCase();
  if (l.startsWith('::ffff:')) return isPrivateIp(l.slice(7));
  return l === '::1' || l === '::' || l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe80');
}

async function assertPublic(hostname) {
  if (ALLOW_PRIVATE) return;
  const h = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.internal') || h.endsWith('.local')) {
    throw new Error('blocked');
  }
  const addrs = net.isIP(h) ? [{ address: h }] : await dns.lookup(h, { all: true });
  for (const a of addrs) if (isPrivateIp(a.address)) throw new Error('blocked');
}

/* ---------------- URL rewriting ---------------- */
// Proxy URLs look like:  /p/<flags>/https://example.com/page
//   flags: "_" = normal, "s" = remove scripts, "c" = block cookies (can combine: "sc")

function parseProxyPath(p) {
  const m = p.match(/^\/p\/([a-z_]{1,4})\/(.*)$/i);
  if (!m) return null;
  let target = m[2].replace(/^(https?):\/+/i, '$1://');
  if (!target) return null;
  if (!/^https?:\/\//i.test(target)) target = 'https://' + target;
  try { return { flags: m[1].toLowerCase(), url: new URL(target) }; } catch (e) { return null; }
}

function proxify(u, base, prefix) {
  if (u == null) return u;
  const t = String(u).trim();
  if (!t || /^(data:|blob:|javascript:|about:|mailto:|tel:|sms:|#)/i.test(t)) return u;
  if (t.startsWith(prefix)) return u;
  try {
    const abs = new URL(t, base);
    if (abs.protocol !== 'http:' && abs.protocol !== 'https:') return u;
    return prefix + abs.href;
  } catch (e) { return u; }
}

function rewriteCss(css, base, prefix) {
  return css
    .replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (m, q, u) => 'url(' + q + proxify(u, base, prefix) + q + ')')
    .replace(/@import\s+(['"])([^'"]+)\1/gi, (m, q, u) => '@import ' + q + proxify(u, base, prefix) + q);
}

function rewriteSrcset(v, base, prefix) {
  if (/data:/i.test(v)) return v;
  return v.split(',').map((part) => {
    const bits = part.trim().split(/\s+/);
    if (bits[0]) bits[0] = proxify(bits[0], base, prefix);
    return bits.join(' ');
  }).join(', ');
}

const ATTR_RE = /(\s(?:href|src|action|poster|formaction|data-src|data-href|background|xlink:href)\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/gi;

function rewriteHtml(html, base, prefix, flags) {
  const bm = html.match(/<base\s[^>]*href\s*=\s*["']?([^"'\s>]+)/i);
  if (bm) { try { base = new URL(decodeEnt(bm[1]), base).href; } catch (e) { /* ignore */ } }
  html = html.replace(/<base\s[^>]*>/gi, '');
  html = html.replace(/<meta[^>]+http-equiv\s*=\s*["']?content-security-policy[^>]*>/gi, '');
  html = html.replace(/\s(?:integrity|nonce)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');

  if (flags.includes('s')) {
    html = html
      .replace(/<script\b[\s\S]*?<\/script\s*>/gi, '')
      .replace(/<noscript\b[^>]*>([\s\S]*?)<\/noscript\s*>/gi, '$1')
      .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  }

  html = html.replace(ATTR_RE, (m, pre, d, s, b) => {
    const v = d !== undefined ? d : (s !== undefined ? s : b);
    return pre + '"' + encEnt(proxify(decodeEnt(v), base, prefix)) + '"';
  });
  html = html.replace(/(\s(?:srcset|imagesrcset)\s*=\s*)(?:"([^"]*)"|'([^']*)')/gi, (m, pre, d, s) => {
    const v = d !== undefined ? d : s;
    return pre + '"' + encEnt(rewriteSrcset(decodeEnt(v), base, prefix)) + '"';
  });
  html = html.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style\s*>)/gi, (m, a, css, c) => a + rewriteCss(css, base, prefix) + c);
  html = html.replace(/(\sstyle\s*=\s*)(?:"([^"]*)"|'([^']*)')/gi, (m, pre, d, s) => {
    const v = decodeEnt(d !== undefined ? d : s);
    return pre + '"' + encEnt(rewriteCss(v, base, prefix)) + '"';
  });
  html = html.replace(/(<meta[^>]+http-equiv\s*=\s*["']?refresh["']?[^>]*content\s*=\s*")([^"]*)/gi, (m, pre, c) =>
    pre + c.replace(/(url\s*=\s*)(.+)$/i, (x, p, u) => p + proxify(u.trim().replace(/^['"]|['"]$/g, ''), base, prefix)));

  const inject = clientScript(base, prefix);
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (m) => m + inject);
  if (/<html[^>]*>/i.test(html)) return html.replace(/<html[^>]*>/i, (m) => m + inject);
  return inject + html;
}

/* ---------------- script that runs inside every proxied page ---------------- */
/* It keeps requests made by the page's own JavaScript going through the proxy,
   and tells the Nimbus browser which page you're on. */

function CLIENT(cfg) {
  if (window.__nimbus) return;
  window.__nimbus = cfg;
  var P = cfg.prefix, ORIGIN = location.origin;
  function px(u) {
    if (u == null) return u;
    u = String(u);
    var t = u.trim();
    if (!t || /^(data:|blob:|javascript:|about:|mailto:|tel:|#)/i.test(t)) return u;
    if (t.indexOf(P) === 0 || t.indexOf(ORIGIN + '/p/') === 0) return u;
    try {
      var a = new URL(t, cfg.base);
      if (a.origin === ORIGIN) return u;
      if (a.protocol !== 'http:' && a.protocol !== 'https:') return u;
      return P + a.href;
    } catch (e) { return u; }
  }
  window.__nimbusPx = px;

  var of = window.fetch;
  if (of) window.fetch = function (i, o) {
    try {
      if (typeof i === 'string' || i instanceof URL) i = px(String(i));
      else if (i && i.url) i = new Request(px(i.url), i);
    } catch (e) {}
    return of.call(this, i, o);
  };
  var xo = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function () { arguments[1] = px(arguments[1]); return xo.apply(this, arguments); };
  if (navigator.sendBeacon) {
    var sb = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = function (u, d) { return sb(px(u), d); };
  }
  if (window.EventSource) {
    var ES = window.EventSource;
    window.EventSource = function (u, o) { return new ES(px(u), o); };
    window.EventSource.prototype = ES.prototype;
  }
  try {
    if (navigator.serviceWorker) navigator.serviceWorker.register = function () { return Promise.reject(new Error('disabled by Nimbus')); };
  } catch (e) {}

  var sa = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (n, v) {
    var l = String(n).toLowerCase();
    if (l === 'src' || l === 'href' || l === 'action' || l === 'poster' || l === 'formaction') v = px(v);
    return sa.call(this, n, v);
  };
  function hook(C, prop) {
    if (!C) return;
    var d = Object.getOwnPropertyDescriptor(C.prototype, prop);
    if (!d || !d.set) return;
    Object.defineProperty(C.prototype, prop, {
      configurable: true, enumerable: d.enumerable, get: d.get,
      set: function (v) { d.set.call(this, px(v)); }
    });
  }
  hook(window.HTMLImageElement, 'src'); hook(window.HTMLScriptElement, 'src');
  hook(window.HTMLIFrameElement, 'src'); hook(window.HTMLSourceElement, 'src');
  hook(window.HTMLMediaElement, 'src'); hook(window.HTMLLinkElement, 'href');
  hook(window.HTMLAnchorElement, 'href'); hook(window.HTMLFormElement, 'action');

  ['pushState', 'replaceState'].forEach(function (fn) {
    var orig = history[fn];
    history[fn] = function (s, t, u) {
      if (u != null) {
        try { cfg.base = new URL(String(u), cfg.base).href; } catch (e) {}
        arguments[2] = px(u);
      }
      var r = orig.apply(this, arguments);
      report();
      return r;
    };
  });

  var isTab = window.parent !== window && window.parent === window.top;
  function realUrl() {
    var p = location.pathname + location.search + location.hash;
    var m = p.match(/^\/p\/[a-z_]{1,4}\/(.*)$/i);
    return m ? m[1].replace(/^(https?):\/+/i, '$1://') : cfg.base;
  }
  function report() {
    if (!isTab) return;
    try { parent.postMessage({ __nimbus: 1, type: 'nav', url: realUrl(), title: document.title }, '*'); } catch (e) {}
  }
  report();
  addEventListener('DOMContentLoaded', report);
  addEventListener('load', report);
  addEventListener('hashchange', report);
  addEventListener('popstate', report);
  var lastTitle = '';
  setInterval(function () { if (document.title !== lastTitle) { lastTitle = document.title; report(); } }, 1000);

  if (isTab) {
    var wo = window.open;
    window.open = function (u) {
      if (u) {
        try {
          var abs = new URL(String(u), cfg.base).href;
          parent.postMessage({ __nimbus: 1, type: 'newtab', url: abs }, '*');
          return null;
        } catch (e) {}
      }
      return wo.apply(this, arguments);
    };
    document.addEventListener('click', function (e) {
      var a = e.target && e.target.closest && e.target.closest('a[target]');
      if (!a) return;
      var tg = (a.getAttribute('target') || '').toLowerCase();
      if (tg === '_blank' || tg === '_new') {
        e.preventDefault();
        var href = a.href;
        var m = href.match(/\/p\/[a-z_]{1,4}\/(.*)$/i);
        parent.postMessage({ __nimbus: 1, type: 'newtab', url: m ? m[1].replace(/^(https?):\/+/i, '$1://') : href }, '*');
      } else if (tg === '_top' || tg === '_parent') {
        a.setAttribute('target', '_self');
      }
    }, true);
    addEventListener('message', function (e) {
      var d = e.data;
      if (!d || !d.__nimbusCmd) return;
      if (d.__nimbusCmd === 'back') history.back();
      else if (d.__nimbusCmd === 'forward') history.forward();
      else if (d.__nimbusCmd === 'reload') location.reload();
    });
  }
}

function clientScript(base, prefix) {
  const cfg = JSON.stringify({ base, prefix }).replace(/</g, '\\u003c');
  return `<script data-nimbus>(${CLIENT.toString()})(${cfg});</script>`;
}

/* ---------------- the proxy itself ---------------- */

const DROP = new Set([
  'content-security-policy', 'content-security-policy-report-only', 'x-frame-options',
  'content-encoding', 'content-length', 'transfer-encoding', 'connection', 'keep-alive',
  'set-cookie', 'strict-transport-security', 'cross-origin-opener-policy',
  'cross-origin-embedder-policy', 'cross-origin-resource-policy', 'referrer-policy',
  'permissions-policy', 'alt-svc', 'report-to', 'nel', 'clear-site-data', 'location',
  'origin-agent-cluster', 'x-content-type-options',
]);
const PASS_HEADERS = ['accept', 'accept-language', 'content-type', 'user-agent', 'range',
  'if-none-match', 'if-modified-since', 'cache-control', 'x-requested-with'];

function refererTarget(ref) {
  if (!ref) return null;
  try {
    const u = new URL(ref);
    const p = parseProxyPath(u.pathname + u.search);
    return p ? p : null;
  } catch (e) { return null; }
}

function decodeText(buf, ct) {
  const m = /charset=([^;]+)/i.exec(ct);
  const cs = m ? m[1].trim().replace(/['"]/g, '') : 'utf-8';
  try { return new TextDecoder(cs).decode(buf); } catch (e) { return buf.toString('utf8'); }
}

async function proxy(req, res) {
  const parsed = parseProxyPath(req.url);
  if (!parsed) return errorPage(res, 400, "That doesn't look like a web address.");
  const { flags, url: target } = parsed;
  const prefix = '/p/' + flags + '/';

  try { await assertPublic(target.hostname); }
  catch (e) { return errorPage(res, 403, "Couldn't find " + target.hostname + ', or that address is not allowed.'); }

  const own = parseCookies(req.headers.cookie);
  const setOwn = [];
  let sid = own.nimbus_sid;
  if (!sid || !/^[a-f0-9]{32}$/.test(sid)) {
    sid = crypto.randomBytes(16).toString('hex');
    setOwn.push(ownCookie(req, 'nimbus_sid', sid, 7 * 86400));
  }
  const jar = getJar(sid);
  const blockCookies = flags.includes('c');

  const headers = {};
  for (const h of PASS_HEADERS) if (req.headers[h]) headers[h] = req.headers[h];
  if (!blockCookies) {
    const ch = cookieHeaderFor(jar, target.hostname);
    if (ch) headers.cookie = ch;
  }
  const ref = refererTarget(req.headers.referer);
  if (ref) headers.referer = ref.url.href;
  if (req.headers.origin) headers.origin = ref ? ref.url.origin : target.origin;

  let body;
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    try { body = await readBody(req); } catch (e) { return errorPage(res, 413, 'That upload is too big.'); }
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 30000);
  let up;
  try {
    up = await fetch(target.href, { method: req.method, headers, body, redirect: 'manual', signal: ctrl.signal });
  } catch (e) {
    clearTimeout(timer);
    return errorPage(res, 502, "Couldn't reach " + target.hostname + '. The site may be down, or it may block proxies.');
  }
  clearTimeout(timer);

  const out = {};
  up.headers.forEach((v, k) => { if (!DROP.has(k)) out[k] = v; });
  if (!blockCookies && typeof up.headers.getSetCookie === 'function') {
    storeSetCookies(jar, target.hostname, up.headers.getSetCookie());
  }
  const loc = up.headers.get('location');
  if (loc) out.location = proxify(loc, target.href, prefix);
  if (setOwn.length) out['set-cookie'] = setOwn;
  out['referrer-policy'] = 'same-origin';

  const ct = (up.headers.get('content-type') || '').toLowerCase();
  const isHtml = ct.includes('text/html') || ct.includes('application/xhtml');
  const isCss = ct.includes('text/css');
  const hasBody = req.method !== 'HEAD' && up.status !== 204 && up.status !== 304 && up.body;

  if (hasBody && (isHtml || isCss)) {
    const buf = Buffer.from(await up.arrayBuffer());
    let text = decodeText(buf, ct);
    text = isHtml ? rewriteHtml(text, target.href, prefix, flags) : rewriteCss(text, target.href, prefix);
    out['content-type'] = (isHtml ? 'text/html' : 'text/css') + '; charset=utf-8';
    out['cache-control'] = 'no-store';
    res.writeHead(up.status, out);
    res.end(text);
    return;
  }
  res.writeHead(up.status, out);
  if (hasBody) {
    const stream = Readable.fromWeb(up.body);
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  } else {
    res.end();
  }
}

/* ---------------- password lock (optional) ---------------- */

function authed(req) {
  if (!PASSWORD) return true;
  const c = parseCookies(req.headers.cookie).nimbus_auth || '';
  return c.length === AUTH_TOKEN.length && crypto.timingSafeEqual(Buffer.from(c), Buffer.from(AUTH_TOKEN));
}

function loginPage(res, wrong) {
  res.writeHead(wrong ? 401 : 200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(page('Nimbus — sign in', `<h1>Nimbus</h1><p>${wrong ? 'Wrong password, try again.' : 'This server is private. Enter its password.'}</p>
<form method="post" action="/__nimbus/login"><input type="password" name="password" placeholder="Password" autofocus required><button>Unlock</button></form>`));
}

async function handleLogin(req, res) {
  if (req.method !== 'POST') return loginPage(res, false);
  let body = '';
  try { body = (await readBody(req)).toString(); } catch (e) { /* ignore */ }
  const pw = new URLSearchParams(body).get('password') || '';
  const given = crypto.createHash('sha256').update('nimbus:' + pw).digest('hex');
  if (!crypto.timingSafeEqual(Buffer.from(given), Buffer.from(AUTH_TOKEN))) return loginPage(res, true);
  res.writeHead(303, { location: '/', 'set-cookie': ownCookie(req, 'nimbus_auth', AUTH_TOKEN, 30 * 86400) });
  res.end();
}

/* ---------------- router ---------------- */

const server = http.createServer(async (req, res) => {
  try {
    const url = req.url || '/';

    if (url === '/__nimbus/info') {
      return json(res, { app: 'nimbus', name: SERVER_NAME, locked: !!PASSWORD, unlocked: authed(req) });
    }
    if (url.startsWith('/__nimbus/login')) {
      if (!PASSWORD) { res.writeHead(303, { location: '/' }); return res.end(); }
      return handleLogin(req, res);
    }
    if (!authed(req)) return loginPage(res, false);

    if (url.startsWith('/p/')) return await proxy(req, res);

    // A proxied page asked for "/something" on our own address: send it back to the real site.
    const ref = refererTarget(req.headers.referer);
    if (ref) {
      const t = new URL(url, ref.url.origin);
      res.writeHead(307, { location: '/p/' + ref.flags + '/' + t.href, 'cache-control': 'no-store' });
      return res.end();
    }

    if (url === '/' || url.startsWith('/?') || url === '/index.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
      return fs.createReadStream(INDEX_HTML).pipe(res);
    }
    if (url === '/favicon.ico') { res.writeHead(204); return res.end(); }

    errorPage(res, 404, 'Nothing here.');
  } catch (e) {
    console.error(e);
    if (!res.headersSent) errorPage(res, 500, 'Something went wrong on the server.');
    else res.destroy();
  }
});

server.listen(PORT, () => {
  console.log(`Nimbus "${SERVER_NAME}" running on port ${PORT}${PASSWORD ? ' (password protected)' : ''}`);
});
