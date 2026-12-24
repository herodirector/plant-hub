// Plant Hub guest service: lets invited phones use the plants and nothing else in Home Assistant.
// Phones never get a Home Assistant login. Every request is checked against the short list in `calls` below.
// Plain Node 22 or newer, no packages. Settings come from the environment, the Home Assistant key from a file.
import http from "node:http";
import fs from "node:fs";
import {randomBytes, createHash, randomInt} from "node:crypto";

const env = process.env;
const HA_URL = env.HA_URL || "http://127.0.0.1:8123";
const TOKEN = fs.readFileSync(env.HA_TOKEN_FILE || "/run/ha_token", "utf8").trim();
const APP = env.APP_FILE || "/app/index.html";
const STATE = env.STATE_FILE || "/data/state.json";
const PUBLIC_URL = (env.PUBLIC_URL || "").replace(/\/$/, "");
const PORT = +(env.PORT || 8130), HOST = env.HOST || "127.0.0.1";

const K_PLANTS = "plant_hub_plants", K_CMD = "plant_hub_share_cmd", K_STATE = "plant_hub_share_state";
const METRICS = "moisture|temperature|illuminance|conductivity|battery";
const RE_SENSOR = new RegExp(`^sensor\\.([a-z0-9_]+)_(${METRICS})$`);
const MIN = 60e3, WAIT = 10 * MIN, MAX_TOTAL = 3500000;
const sha = s => createHash("sha256").update(String(s)).digest("hex");
const secret = () => randomBytes(24).toString("base64url");
const fail = (code, message, status = 400) => Object.assign(new Error(message), {code, status});

/* ---------- saved state: only hashes of keys, never the keys ---------- */
let db = {devices: [], invites: [], done: [], rev: 0};
try { db = Object.assign(db, JSON.parse(fs.readFileSync(STATE, "utf8"))) } catch (e) { if (e.code !== "ENOENT") throw e }
function save() {
  fs.writeFileSync(STATE + ".tmp", JSON.stringify(db), {mode: 0o600});
  fs.renameSync(STATE + ".tmp", STATE);
}
function sweep() {
  const now = Date.now(), n = db.devices.length + db.invites.length;
  db.invites = db.invites.filter(i => i.exp > now);
  db.devices = db.devices.filter(d => d.role || d.t + WAIT > now);
  if (db.devices.length + db.invites.length !== n) { save(); publish() }
}

/* ---------- Home Assistant link ---------- */
let ws = null, up = false, seq = 0;
const waits = new Map();
function ha(msg) {
  return new Promise((ok, no) => {
    if (!up) return no(fail("offline", "Home Assistant is not reachable", 503));
    const id = ++seq, t = setTimeout(() => { waits.delete(id); no(fail("timeout", "Home Assistant did not answer", 504)) }, 15000);
    waits.set(id, m => { clearTimeout(t); m.success ? ok(m.result) : no(fail(m.error?.code || "ha", m.error?.message || "Home Assistant refused", 502)) });
    ws.send(JSON.stringify({...msg, id}));
  });
}
function connect() {
  ws = new WebSocket(HA_URL.replace(/^http/, "ws") + "/api/websocket");
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.type === "auth_required") ws.send(JSON.stringify({type: "auth", access_token: TOKEN}));
    else if (m.type === "auth_ok") { up = true; seq = 0; console.log("connected to Home Assistant"); publish() }
    else if (m.type === "auth_invalid") console.error("Home Assistant did not accept the key");
    else if (m.type === "result" && waits.has(m.id)) { const f = waits.get(m.id); waits.delete(m.id); f(m) }
  };
  ws.onerror = () => {};
  ws.onclose = () => {
    up = false;
    for (const f of waits.values()) f({success: false, error: {code: "offline", message: "Home Assistant is not reachable"}});
    waits.clear(); setTimeout(connect, 5000);
  };
}
const cache = {};
async function cached(k, ms, f) {
  const c = cache[k];
  if (c && Date.now() - c.t < ms) return c.v;
  const v = f(); cache[k] = {t: Date.now(), v};
  try { return await v } catch (e) { delete cache[k]; throw e }
}
const getData = async key => (await ha({type: "frontend/get_system_data", key}))?.value ?? null;
const setData = (key, value) => ha({type: "frontend/set_system_data", key, value});
// Only sensors that also report soil moisture count as plant sensors, so a room thermometer or a phone battery stays hidden
const plantStates = () => cached("states", 8000, async () => {
  const all = await ha({type: "get_states"}), keys = new Set();
  for (const s of all) { const m = RE_SENSOR.exec(s.entity_id); if (m && m[2] === "moisture") keys.add(m[1]) }
  const list = all.filter(s => { const m = RE_SENSOR.exec(s.entity_id); return m && keys.has(m[1]) })
    .map(s => ({entity_id: s.entity_id, state: s.state, last_updated: s.last_updated}));
  return {keys, list};
});
const addresses = () => cached("addr", 5 * MIN, async () => {
  const {keys} = await plantStates(), dev = {}, out = {};
  for (const d of await ha({type: "config/device_registry/list"})) { const c = (d.connections || []).find(x => x[0] === "bluetooth"); if (c) dev[d.id] = c[1] }
  for (const e of await ha({type: "config/entity_registry/list"})) {
    const m = RE_SENSOR.exec(e.entity_id);
    if (m && m[2] === "moisture" && keys.has(m[1]) && dev[e.device_id]) out[m[1]] = dev[e.device_id];
  }
  return out;
});

/* ---------- plants ---------- */
// No braces: the owner's app puts plant names in a Home Assistant automation, where {{ }} would run as a template
const str = (v, n) => typeof v === "string" ? v.replace(/[{}]/g, "").slice(0, n) : "";
const num = (v, lo, hi) => { const n = +v; return v == null || v === "" || !Number.isFinite(n) ? undefined : Math.min(hi, Math.max(lo, n)) };
const RE_ID = /^[A-Za-z0-9_-]{1,60}$/, RE_PHOTO = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/;
// The list is also shown inside the owner's Home Assistant, so nothing a guest sends is stored unchecked
function cleanPlant(p, old, keys) {
  if (!p || typeof p !== "object" || !RE_ID.test(p.id || "")) throw fail("bad", "This plant could not be saved");
  const o = {...(old || {}), id: p.id, name: str(p.name, 80) || "Plant", species: str(p.species, 120), room: str(p.room, 60),
    key: /^[a-z0-9-]{0,60}$/.test(p.key || "") ? p.key || "" : "", ctype: /^[a-z0-9_-]{0,40}$/i.test(p.ctype || "") ? p.ctype || "" : ""};
  for (const [k, hi] of [["minMoisture", 100], ["maxMoisture", 100], ["minLux", 2e5], ["maxLux", 2e5], ["moved", Date.now()]]) {
    const v = num(p[k], 0, hi); if (v === undefined) delete o[k]; else o[k] = v;
  }
  // Later versions of the app may note more dates, numbers and switches on a plant. Those are harmless as long as they are not text.
  const named = ["id", "name", "species", "room", "key", "ctype", "photo", "sensor", "code", "bt", "hl", "was", "minMoisture", "maxMoisture", "minLux", "maxLux", "moved"];
  for (const k of Object.keys(p)) if (/^[a-zA-Z]{1,16}$/.test(k) && !named.includes(k) && (typeof p[k] === "boolean" || Number.isFinite(p[k]))) o[k] = p[k];
  if (p.photo !== old?.photo) {
    if (p.photo && (typeof p.photo !== "string" || p.photo.length > 600000 || !RE_PHOTO.test(p.photo))) throw fail("bad", "This photo could not be saved");
    o.photo = p.photo || "";
  }
  if (p.sensor !== old?.sensor) o.sensor = p.sensor && keys.has(p.sensor) ? p.sensor : old?.sensor || "";
  o.sensor = o.sensor || ""; o.photo = o.photo || ""; // the app expects both
  if (typeof p.code === "string" && /^[0-9A-Fa-f: -]{0,17}$/.test(p.code)) o.code = p.code;
  return o;
}
let chain = Promise.resolve();
const oneByOne = f => { const r = chain.then(f); chain = r.catch(() => {}); return r };
const patch = ({upsert = [], remove = []}) => oneByOne(async () => {
  if (!Array.isArray(upsert) || !Array.isArray(remove) || upsert.length > 200 || remove.length > 200) throw fail("bad", "Too many changes at once");
  const {keys} = await plantStates(), list = await getData(K_PLANTS) || [];
  if (!Array.isArray(list)) throw fail("bad", "The plant list could not be read", 502);
  const made = upsert.map(p => { const old = list.find(x => x.id === p?.id); return {id: p?.id, was: JSON.stringify(old), now: cleanPlant(p, old, keys)} });
  let base = list, todo = made, gone = remove.filter(id => list.some(p => p.id === id));
  // Home Assistant has no lock on this list. If the owner's app saved in the same moment and put an old plant back, apply it again.
  for (let n = 0; n < 5; n++) {
    const next = base.filter(p => !gone.includes(p.id));
    for (const c of todo) { const i = next.findIndex(x => x.id === c.id); if (i < 0) next.push(c.now); else next[i] = c.now }
    if (next.length > 200 || JSON.stringify(next).length > MAX_TOTAL) throw fail("bad", "Too many photos to share. Remove a few plant photos.");
    await setData(K_PLANTS, next);
    await new Promise(r => setTimeout(r, 300 + Math.random() * 300));
    base = await getData(K_PLANTS) || [];
    todo = made.filter(c => { const x = JSON.stringify(base.find(p => p.id === c.id)); return x === c.was && x !== JSON.stringify(c.now) });
    gone = remove.filter(id => list.some(p => p.id === id) && base.some(p => p.id === id));
    if (!todo.length && !gone.length) break;
  }
  db.rev = Date.now(); save(); publish();
  return {rev: db.rev};
});

/* ---------- sharing ---------- */
const people = () => db.devices.filter(d => d.role).map(({id, name, role, share, by, t}) => ({id, name, role, share: !!share, by, t}));
const pending = () => db.devices.filter(d => !d.role).map(({id, name, code, by, t}) => ({id, name, code, by, exp: t + WAIT}));
const shareInfo = () => ({url: PUBLIC_URL, pending: pending(), people: people(), used: db.used || ""});
let lastPub = "";
function publish() {
  const v = {...shareInfo(), rev: db.rev, done: db.done.slice(-20)}, j = JSON.stringify(v);
  if (!up || j === lastPub) return;
  lastPub = j; setData(K_STATE, v).catch(e => { lastPub = ""; console.error("publish:", e.message) });
}
function addInvite(hash, by) {
  if (!/^[0-9a-f]{64}$/.test(hash || "")) throw fail("bad", "Bad code");
  if (db.invites.length >= 10) throw fail("busy", "Too many open codes, wait a few minutes");
  db.invites.push({hash, by, exp: Date.now() + WAIT});
}
function decide(id, role, by, owner) {
  const d = db.devices.find(x => x.id === id && !x.role); if (!d) throw fail("gone", "This phone is no longer waiting");
  if (role === "no") db.devices = db.devices.filter(x => x !== d);
  else if (role === "view" || role === "full" || (role === "share" && owner)) Object.assign(d, {role: role === "view" ? "view" : "full", by, t: Date.now(), share: role === "share"}); // only the owner can hand out sharing
  else throw fail("bad", "Bad choice");
}
// The owner's app has no line to this service. It leaves requests in Home Assistant, where only administrators can write.
let polling = false;
async function pollCommands() {
  if (!up || polling) return; polling = true;
  try {
    sweep();
    const cmds = await getData(K_CMD); let ch = false;
    for (const c of Array.isArray(cmds) ? cmds : []) {
      if (!RE_ID.test(c?.id || "") || db.done.includes(c.id) || !(Math.abs(Date.now() - c.t) < WAIT)) continue;
      try {
        if (c.do === "invite") addInvite(c.hash, "owner");
        else if (c.do === "decide") decide(c.dev, c.role, "owner", true);
        else if (c.do === "remove") db.devices = db.devices.filter(d => d.id !== c.dev);
      } catch (e) { console.error("command:", e.message) }
      db.done.push(c.id); db.done = db.done.slice(-200); ch = true;
    }
    if (ch) save();
    publish();
  } catch (e) { console.error("poll:", e.message) } finally { polling = false }
}

/* ---------- everything an approved phone can ask for ---------- */
const need = (ok) => { if (!ok) throw fail("denied", "You can view the plants, not change them", 403) };
const calls = {
  "ph/states": async () => ({states: (await plantStates()).list, rev: db.rev}),
  "ph/plants": async () => ({value: await getData(K_PLANTS) || [], rev: db.rev}),
  "ph/addresses": () => addresses(),
  "ph/geo": async () => { const c = await cached("geo", 60 * MIN, () => ha({type: "get_config"})); return c?.latitude == null ? null : {lat: Math.round(c.latitude), lon: Math.round(c.longitude), country: c.country || ""} }, // whole degrees: enough for sunrise, not an address
  "ph/weather": () => cached("weather", 30 * MIN, async () => {
    const e = (await ha({type: "get_states"})).find(s => s.entity_id.startsWith("weather."))?.entity_id; if (!e) return [];
    const f = await ha({type: "call_service", domain: "weather", service: "get_forecasts", service_data: {type: "daily"}, target: {entity_id: e}, return_response: true});
    return (f?.response?.[e]?.forecast || []).slice(0, 3).map(x => ({datetime: x.datetime, temperature: x.temperature, precipitation: x.precipitation}));
  }),
  "ph/patch": (m, d) => { need(d.role === "full"); return patch(m) },
  "recorder/statistics_during_period": async m => {
    const {keys} = await plantStates(), plants = await getData(K_PLANTS) || [];
    const known = new Set([...keys, ...plants.flatMap(p => [p.sensor, p.was]).filter(Boolean)]);
    const ids = Array.isArray(m.statistic_ids) ? m.statistic_ids : [], start = +new Date(m.start_time);
    const good = ids.every(id => { const x = /^(?:sensor\.|plant_hub:)([a-z0-9_]+)_(?:moisture|temperature|illuminance|conductivity)$/.exec(id); return x && known.has(x[1]) });
    if (!ids.length || ids.length > 400 || !good || !["hour", "day"].includes(m.period) || !(start > Date.now() - 400 * 864e5)) throw fail("denied", "Not available", 403);
    return ha({type: m.type, start_time: new Date(start).toISOString(), statistic_ids: ids, period: m.period, types: ["mean"]});
  },
  "ph/blink": async (m, d) => {
    need(d.role === "full"); const a = (await addresses())[m.key]; if (!a) throw fail("bad", "Unknown sensor");
    return ha({type: "call_service", domain: "plant_blink", service: "blink", service_data: {address: a}});
  },
  "ph/share": (m, d) => { need(d.share); return shareInfo() },
  "ph/invite": (m, d) => { need(d.share); addInvite(m.hash, d.name); save(); return shareInfo() },
  "ph/decide": (m, d) => { need(d.share); decide(m.dev, m.role, d.name, false); save(); publish(); return shareInfo() },
  "ph/remove": (m, d) => {
    need(d.share); const x = db.devices.find(y => y.id === m.dev);
    if (x && (x.share || x.id === d.id)) throw fail("denied", "Only the owner can remove this phone", 403);
    db.devices = db.devices.filter(y => y !== x); save(); publish(); return shareInfo();
  },
};

/* ---------- web server ---------- */
const HEAD = {
  "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY", "X-Robots-Tag": "noindex", "Cache-Control": "no-store",
  "Strict-Transport-Security": "max-age=31536000",
  "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; img-src data: https://upload.wikimedia.org; connect-src 'self' https://windmill.designhero.tv https://en.wikipedia.org; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};
const cookieOf = t => `__Host-ph=${t}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${t ? 34560000 : 0}`;
const deviceOf = req => { const t = /(?:^|;\s*)__Host-ph=([A-Za-z0-9_-]{20,})/.exec(req.headers.cookie || ""); return t && db.devices.find(d => d.hash === sha(t[1])) };
const status = d => !d ? {status: "none"} : !d.role ? {status: "pending", code: d.code} : {status: "ok", role: d.role, share: !!d.share, name: d.name};
const phoneName = ua => /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android phone" : /Mac/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows PC" : "Device";
let tries = {t: 0, n: 0};
function slow() { if (Date.now() - tries.t > MIN) tries = {t: Date.now(), n: 0}; if (++tries.n > 40) throw fail("busy", "Too many tries, wait a minute", 429) }
function body(req, max) {
  return new Promise((ok, no) => {
    let n = 0; const b = [];
    req.on("data", c => { n += c.length; if (n > max) { no(fail("big", "Too much data", 413)); req.destroy() } else b.push(c) });
    req.on("end", () => { try { ok(JSON.parse(Buffer.concat(b).toString() || "{}") || {}) } catch (e) { no(fail("bad", "Bad request")) } });
    req.on("error", no);
  });
}
const page = () => fs.readFileSync(APP, "utf8").replace(/<link rel="manifest"[^>]*>/, "").replace("<head>", '<head>\n<meta name="ph-guest" content="1">');

http.createServer(async (req, res) => {
  const send = (code, o, h = {}) => { res.writeHead(code, {...HEAD, "Content-Type": "application/json", ...h}); res.end(JSON.stringify(o)) };
  try {
    const path = req.url.split("?")[0];
    if (req.method === "GET" && path === "/") { res.writeHead(200, {...HEAD, "Content-Type": "text/html; charset=utf-8"}); return res.end(page()) }
    if (req.method === "GET" && path === "/healthz") return send(up ? 200 : 503, {ok: up});
    if (req.method !== "POST" || !path.startsWith("/g/")) return send(404, {error: "not found"});
    if (req.headers["x-plant-hub"] !== "1") return send(403, {error: "denied"}); // other websites cannot add this header
    const dev = deviceOf(req), m = await body(req, dev?.role === "full" ? 5e6 : 2e4);
    if (path === "/g/me") {
      const token = dev && /__Host-ph=([A-Za-z0-9_-]+)/.exec(req.headers.cookie)[1];
      return send(200, status(dev), dev ? {"Set-Cookie": cookieOf(token)} : {}); // renew, browsers drop cookies after 400 days
    }
    if (path === "/g/join") {
      slow(); if (dev?.role) return send(200, status(dev));
      const i = db.invites.find(x => x.hash === sha(m.s) && x.exp > Date.now());
      if (!i) return send(410, {error: "This code was already used or is too old. Ask for a new one."});
      if (pending().length >= 5) return send(429, {error: "Too many phones are waiting. Try again in a few minutes."});
      db.invites = db.invites.filter(x => x !== i); // works once
      const token = secret(), d = {id: "d" + randomBytes(6).toString("hex"), hash: sha(token), name: [str(m.name, 30).trim(), phoneName(req.headers["user-agent"] || "")].filter(Boolean).join(" · "), code: String(randomInt(1000, 10000)), by: i.by, t: Date.now()};
      db.devices.push(d); db.used = i.hash; save(); publish();
      return send(200, status(d), {"Set-Cookie": cookieOf(token)});
    }
    if (path === "/g/restore") { // first opening from the Home Screen: iPhone keeps that app's sign-in apart from Safari's
      slow(); if (dev?.role) return send(200, status(dev));
      const o = db.devices.find(d => d.role && d.key && d.key.hash === sha(m.k) && d.key.exp > Date.now());
      if (!o) return send(410, {error: "This icon was opened too late to sign in. Ask for a new QR code."});
      const token = secret(); o.hash = sha(token); delete o.key; save();
      return send(200, status(o), {"Set-Cookie": cookieOf(token)});
    }
    if (!dev?.role) return send(401, {error: "This phone has no access"});
    if (path === "/g/key") { const k = secret(); dev.key = {hash: sha(k), exp: Date.now() + WAIT}; save(); return send(200, {k}) }
    if (path === "/g/call") {
      if (!Object.hasOwn(calls, m.type)) throw fail("denied", "Not available", 403);
      return send(200, {success: true, result: await calls[m.type](m, dev)});
    }
    send(404, {error: "not found"});
  } catch (e) {
    if (!e.status) console.error(e);
    if (!res.headersSent) send(e.status || 500, {success: false, error: {code: e.code || "error", message: e.status ? e.message : "Something went wrong"}});
  }
}).listen(PORT, HOST, () => console.log(`Plant Hub guests on ${HOST}:${PORT}`));

connect();
setInterval(pollCommands, 3000);
