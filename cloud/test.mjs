// End to end test on this computer: a pretend Google, a pretend phone with a pretend sensor, and the real Worker, database and page.
// Needs wrangler and playwright-core: NODE_PATH=<folder>/node_modules WRANGLER=<folder>/node_modules/.bin/wrangler CHROME=<chromium> node test.mjs
import {createRequire} from "node:module";
import {spawn, execFileSync} from "node:child_process";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createHash, generateKeyPairSync, createVerify} from "node:crypto";
const {chromium} = createRequire(process.env.NODE_PATH + "/")("playwright-core");
const W = process.env.WRANGLER || "wrangler", dir = path.dirname(new URL(import.meta.url).pathname), P = 8787, M = 8790, URL_ = `http://localhost:${P}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "phc-")), sha = s => createHash("sha256").update(s).digest("hex");
let n = 0; const ok = (c, t) => { if (!c) throw new Error("FAILED: " + t); console.log("ok", ++n, t) };

/* ---------- pretend Google, plant identifier and Sprout ---------- */
let email = "ann@example.com", asked = 0, ai = null, acks = 0;
const keys = generateKeyPairSync("rsa", {modulusLength: 2048, publicKeyEncoding: {type: "spki", format: "pem"}, privateKeyEncoding: {type: "pkcs8", format: "pem"}});
const play = {}; // purchase token: what Google Play says about it
const codes = {};
const mock = http.createServer((q, r) => {
  const u = new URL(q.url, "http://x");
  if (u.pathname === "/auth") { const c = "c" + Object.keys(codes).length; codes[c] = u.searchParams.get("state"); r.writeHead(302, {Location: u.searchParams.get("redirect_uri") + "?" + new URLSearchParams({code: c, state: codes[c]})}); return r.end() }
  let b = ""; q.on("data", x => b += x).on("end", () => {
    r.setHeader("Content-Type", "application/json");
    if (u.pathname === "/token") { const s = codes[new URLSearchParams(b).get("code")], e = email; return r.end(JSON.stringify({id_token: "x." + Buffer.from(JSON.stringify({iss: "https://accounts.google.com", aud: "gid", sub: "sub-" + e, email: e, email_verified: true, exp: Date.now() / 1000 + 600, nonce: sha(s)})).toString("base64url") + ".x"})) }
    if (u.pathname === "/playtoken") { const [h, p, s] = new URLSearchParams(b).get("assertion").split("."); r.statusCode = createVerify("RSA-SHA256").update(h + "." + p).verify(keys.publicKey, s, "base64url") ? 200 : 401; return r.end('{"access_token":"pt"}') }
    if (u.pathname.startsWith("/androidpublisher/")) { if (q.headers.authorization !== "Bearer pt") { r.statusCode = 401; return r.end("{}") } if (u.pathname.endsWith(":acknowledge")) { acks++; return r.end("") } const x = play[u.pathname.split("/").pop()]; r.statusCode = x ? 200 : 404; return r.end(JSON.stringify(x || {})) }
    if (u.pathname === "/ai") { ai = JSON.parse(b); return r.end(JSON.stringify({choices: [{message: {content: "Give it some water."}}]})) }
    asked++; r.end(JSON.stringify(u.pathname === "/doctor" ? {ok: true, reply: "Give it some water."} : {results: [{score: .9, species: {scientificNameWithoutAuthor: "Monstera deliciosa", commonNames: ["Swiss cheese plant"]}}]}));
  });
}).listen(M);

/* ---------- the pretend phone: what the Android app offers the page ---------- */
const phone = () => {
  const mac = "5C:85:7E:12:AB:CD", boot = Math.floor(Date.now() / 1000) - 50 * 3600, le = (v, n) => [...Array(n)].map((_, i) => Math.floor(v / 256 ** i) & 255), hx = a => a.map(x => x.toString(16).padStart(2, "0")).join("");
  let scan = null, rec = -1; window.moist = 23; window.calls = []; window.reminders = null; window.toBuy = location.protocol.startsWith("http") && localStorage.toBuy || "";
  const adv = () => PHApp.heard(mac, -45, "71209800" + "01" + mac.split(":").reverse().join("").toLowerCase() + "0d" + "081001" + hx([window.moist]));
  window.PlantHubApp = {version: () => 3, call(id, cmd, args) {
    const a = JSON.parse(args), say = v => setTimeout(() => PHApp.reply(id, true, v), 5); window.calls.push(cmd + (a.quiet ? " quiet" : ""));
    if (cmd === "scan") { clearInterval(scan); scan = setInterval(adv, 150); return say("") }
    if (cmd === "remind") { window.reminders = a.list; return say("") }
    if (cmd === "prices") return say(JSON.stringify({plus: "฿529", pro: "฿879"}));
    if (cmd === "buy") { window.bought = a; return window.lost ? 0 : say(window.toBuy) }
    if (cmd === "owned") return say(JSON.stringify(window.toBuy ? [window.toBuy] : []));
    if (cmd === "scanstop") { clearInterval(scan); return say("") }
    const ch = (a.ch || "").slice(4, 8);
    if (cmd === "write") { if (ch === "1a10" && a.hex.startsWith("a1")) rec = parseInt(a.hex.slice(4, 6) + a.hex.slice(2, 4), 16); else if (ch === "1a10") rec = -1; return say("") }
    if (cmd === "read") {
      if (ch === "1a01") return say(hx([...le(251, 2), 0, ...le(4200, 4), window.moist, ...le(310, 2), 0, 0, 0, 0, 0, 0]));
      if (ch === "1a02") return say(hx([88, 0, 0, 0]));
      if (ch === "1a12") return say(hx(le(50 * 3600, 4)));
      if (ch === "1a11") return say(rec < 0 ? hx([...le(48, 2), ...Array(14).fill(0)]) : hx([...le((49 - rec) * 3600, 4), ...le(240, 2), 0, ...le(3000, 4), 40 - Math.floor(rec / 4), ...le(300, 2), 0, 0]));
    }
    say("");
  }};
};
const phoneless = () => {};

const vars = {GOOGLE_ID: "gid", GOOGLE_SECRET: "gs", SIGN_KEY: "k".repeat(40), HOME_EMAILS: "boss@example.com", GOOGLE_AUTH: `http://localhost:${M}/auth`, GOOGLE_TOKEN: `http://localhost:${M}/token`, IDENTIFY_URL: `http://localhost:${M}/identify`, AI_URL: `http://localhost:${M}/ai`, AI_KEY: "ak", PLAY_API: `http://localhost:${M}`};
const PLAY = JSON.stringify({client_email: "x@y", token_uri: `http://localhost:${M}/playtoken`, private_key: keys.privateKey});
fs.writeFileSync(dir + "/.dev.vars", "PLAY_ACCOUNT='" + PLAY + "'\n");
const sql = c => JSON.parse(execFileSync(W, ["d1", "execute", "plant-hub-cloud", "--local", "--persist-to", tmp, "--json", "--command", c], {cwd: dir}))[0].results;
execFileSync("node", [dir + "/build.mjs"], {stdio: "inherit"});
execFileSync(W, ["d1", "execute", "plant-hub-cloud", "--local", "--persist-to", tmp, "--file", "schema.sql"], {cwd: dir, stdio: "pipe"});
const srv = spawn(W, ["dev", "--port", P, "--persist-to", tmp, ...Object.entries(vars).flatMap(([k, v]) => ["--var", `${k}:${v}`])], {cwd: dir, stdio: "pipe", detached: true, env: {...process.env, CI: "1"}});
let log = ""; srv.stdout.on("data", d => log += d); srv.stderr.on("data", d => log += d);
let br;
try {
  for (let i = 0; i < 60; i++) { try { if ((await fetch(URL_ + "/")).ok) break } catch (e) { } await new Promise(r => setTimeout(r, 500)) }
  const post = (p, o, h = {}) => fetch(URL_ + p, {method: "POST", headers: {"Content-Type": "application/json", "X-Plant-Hub": "1", ...h}, body: JSON.stringify(o || {})});
  ok((await fetch(URL_ + "/")).headers.get("content-security-policy")?.includes("connect-src 'self'"), "the page is served with its safety rules");
  ok((await fetch(URL_ + "/privacy")).ok, "privacy page");
  ok((await post("/g/call", {type: "ph/plants"})).status === 401, "no plants without signing in");
  ok((await post("/g/doctor", {})).status === 401, "no AI without signing in");
  ok((await post("/g/start", {}, {"X-Plant-Hub": "0"})).status === 403, "other websites are refused");
  ok((await post("/g/signin", {s: "e30." + "0".repeat(64)})).status === 410, "a made-up sign-in code is refused");

  br = await chromium.launch({executablePath: process.env.CHROME});
  const errs = [], open = async (init) => { const c = await br.newContext({viewport: {width: 412, height: 860}}); await c.addInitScript(init); const p = await c.newPage(); p.setDefaultTimeout(12000); p.on("pageerror", e => errs.push(e.message)); p.on("dialog", d => d.accept()); return p };
  const shot = (p, f) => process.env.SHOTS ? p.waitForTimeout(1500).then(() => p.screenshot({path: `${process.env.SHOTS}/${f}.png`})) : null;
  // In the app Google opens in another program: the browser. So the app's page stays, and the code comes back through a link
  async function signIn(p, who) {
    email = who; await p.goto(URL_ + "/"); await p.waitForSelector('[data-a="google"]');
    let go; const left = new Promise(r => go = r); await p.route("**/auth?*", x => { go(x.request().url()); return x.abort() }); await p.click('[data-a="google"]');
    const u = await left, b = await fetch(u), h = await b.text(), s = /intent:\/\/signin\?s=([^#]+)#Intent;scheme=planthub;package=shop\.designhero\.planthub;end/.exec(h);
    ok(s, "Google sends " + who + " back to the app"); await p.unroute("**/auth?*"); return s[1];
  }
  const a = await open(phone);
  await a.goto(URL_ + "/"); await a.waitForSelector('[data-a="google"]'); await shot(a, "1-welcome");
  await a.click('[data-a="demo"]'); await a.waitForSelector("text=These are example plants"); ok(true, "example plants without an account");
  await a.click('[data-a="demo"]'); await a.waitForSelector('[data-a="google"]');
  const code = await signIn(a, "ann@example.com");
  ok((await post("/g/signin", {s: code})).status === 410, "the code is useless without the phone that started");
  await a.goto(URL_ + "/?s=" + code); await a.waitForSelector("text=Add my first plant"); ok(!a.url().includes("s="), "signed in, code gone from the address"); await shot(a, "2-empty");

  // First plant: photo, name from the photo, sensor by detector
  await a.click('.empty [data-a="add"]'); await shot(a, "3-add");
  await a.click('[data-a="find"]'); await a.waitForSelector('[data-a="findyes"]', {timeout: 15000}); ok(true, "the detector finds the sensor");
  await a.click('[data-a="findyes"]'); await a.waitForSelector("text=Soil at 23%", {timeout: 20000}); ok(true, "the phone reads it");
  const jpg = path.join(tmp, "p.jpg"); fs.writeFileSync(jpg, await a.screenshot({type: "jpeg"}));
  const [fc] = await Promise.all([a.waitForEvent("filechooser"), a.click('[data-a="addphoto"]')]); await fc.setFiles(jpg);
  await a.click('[data-a="addident"]'); await a.click('[data-a="idbig"]'); await a.click('[data-a="useid"]'); ok(await a.inputValue('[data-g="species"]') === "Monstera deliciosa", "the photo gives the plant's name");
  await a.click('[data-a="save"]'); await a.waitForSelector("text=is added"); await shot(a, "4-added");
  await a.waitForFunction(() => S.plants[0].photo.startsWith("/g/photo/") && !syncDirty, null, {timeout: 10000}); ok(true, "plant and photo are saved online");
  await a.click('[data-a="open"]'); await a.waitForSelector("text=Last reading, just now"); await a.waitForTimeout(400); await shot(a, "5-plant");
  ok(await a.evaluate(async () => (await fetch(S.plants[0].photo)).headers.get("content-type")) === "image/jpeg", "the photo opens for its owner");
  ok((await fetch(URL_ + await a.evaluate(() => S.plants[0].photo))).status === 404, "and for nobody else");
  await a.click('[data-a="histread"]'); await a.waitForFunction(() => /Saved \d+ hours/.test(S.msg), null, {timeout: 60000});
  const saved = await a.evaluate(() => S.msg); await a.waitForFunction(() => (H.rows["plant_hub:" + S.plants[0].sensor + "_moisture"] || []).length > 40, null, {timeout: 15000}); ok(true, "history from the sensor: " + saved);

  // The app listens by itself
  await a.evaluate(() => { window.moist = 61; N.at = 0; S.view = "home"; render() });
  await a.waitForFunction(() => S.sensors[S.plants[0].sensor].moisture.state === "61", null, {timeout: 45000}); ok(await a.evaluate(() => calls.includes("scan quiet")), "a plant nearby updates without a tap"); await shot(a, "6-home");

  // Same person on another phone, and another person
  const b = await open(phone); await b.goto(URL_ + "/?s=" + await signIn(b, "ann@example.com"));
  await b.waitForFunction(() => S.plants.length === 1 && S.sensors[S.plants[0].sensor]?.moisture?.state === "61", null, {timeout: 10000}); ok(true, "a new phone gets the plants and readings back");
  const c = await open(phone); await c.goto(URL_ + "/?s=" + await signIn(c, "bob@example.com")); await c.waitForSelector("text=Add my first plant");
  ok(await c.evaluate(() => S.plants.length === 0 && !me.home), "another person sees none of it");
  const bad = await c.evaluate(async () => { const f = o => fetch("/g/call", {method: "POST", headers: {"X-Plant-Hub": "1"}, body: JSON.stringify(o)}).then(r => r.json()); await f({type: "ph/patch", upsert: [{id: "x1", name: "<b>{{x}}", photo: "javascript:1", sensor: "light.kitchen", evil: "text"}]}); return [(await f({type: "ph/plants"})).result.value[0], await f({type: "call_service"}), await f({type: "ph/readings", list: [{key: "../x", v: {moisture: 1}}]})] });
  ok(!bad[0].photo && !bad[0].sensor && !bad[0].evil && !bad[1].success && !bad[2].success, "strange input is cleaned or refused");
  const lim = await c.evaluate(async () => { let r; for (let i = 0; i < 31; i++) r = await fetch("/g/doctor", {method: "POST", headers: {"X-Plant-Hub": "1", "Content-Type": "application/json"}, body: JSON.stringify({messages: [{role: "user", content: "hi"}]})}); return [r.status, await r.json()] });
  ok(lim[0] === 402, "Sprout stops after the 30 trial questions");
  await a.click('[data-a="chat"]').catch(() => a.evaluate(() => { S.view = "chat"; render() })); await a.fill('[data-c="draft"]', "How is it?"); await a.click('[data-a="chatsend"]'); await a.waitForSelector("text=Give it some water."); ok(ai.messages[0].content.includes("Monstera") && ai.model.includes("flash-lite"), "Sprout still answers others, and knows their plants");
  const h = await open(phone); await h.goto(URL_ + "/?s=" + await signIn(h, "boss@example.com")); await h.waitForSelector('[data-a="house"]'); ok(true, "only the household gets the button to the house");

  // The levels, with a pretend Google Play. Dan has 5 plants and his trial is over
  const d = await open(phone); await d.goto(URL_ + "/?s=" + await signIn(d, "dan@example.com")); await d.waitForSelector("text=Everything is free for 30 more days"); ok(true, "the first screen after sign-in says how long it is free");
  const call = (p, o) => p.evaluate(o => fetch("/g/call", {method: "POST", headers: {"X-Plant-Hub": "1"}, body: JSON.stringify(o)}).then(r => r.json()), o), mk = i => ({id: "p" + i, name: "Plant " + i});
  await call(d, {type: "ph/patch", upsert: [1, 2, 3, 4, 5].map(mk)});
  await d.evaluate(() => { me.trial = Date.now() / 1000 + 5 * 864e2; render() }); await d.waitForSelector("text=5 free days left"); await shot(d, "8-last-days");
  sql("UPDATE users SET trial = trial - 2700000 WHERE email = 'dan@example.com'"); await d.reload(); await d.waitForSelector("text=2 plants are sleeping");
  ok(await d.evaluate(() => S.plants.length === 5 && document.querySelectorAll('.card[data-a="plans"]').length === 2), "after 30 days 3 plants stay and 2 sleep, none deleted"); await shot(d, "9-after-trial");
  ok(!(await call(d, {type: "ph/patch", upsert: [mk(6)]})).success && (await call(d, {type: "ph/patch", upsert: [{...mk(1), room: "Hall"}]})).success, "no new plants over the limit, the others can still change");
  const ask = p => p.evaluate(() => fetch("/g/doctor", {method: "POST", headers: {"X-Plant-Hub": "1"}, body: JSON.stringify({messages: [{role: "user", content: "hi"}]})}).then(r => r.status));
  ok(await ask(d) === 402 && !(await call(d, {type: "ph/invite"})).success, "Sprout and sharing are closed on the free level");
  await d.click('.card[data-a="plans"]'); await d.waitForSelector("text=฿529"); await shot(d, "10-plans"); ok(true, "the plans show Google Play's own prices");
  const acct = await d.evaluate(() => me.acct), sub = (id, who, more) => ({subscriptionState: "SUBSCRIPTION_STATE_ACTIVE", acknowledgementState: "ACKNOWLEDGEMENT_STATE_PENDING", externalAccountIdentifiers: {obfuscatedExternalAccountId: who}, lineItems: [{productId: id, expiryTime: new Date(Date.now() + 365 * 864e5).toISOString(), autoRenewingPlan: {autoRenewEnabled: true}}], ...more});
  play["token-of-somebody"] = sub("pro_year", "somebody else"); play["token-plus-dan"] = sub("plus_year", acct); play["token-pro-dan"] = sub("pro_year", acct);
  const tell = t => d.evaluate(t => fetch("/g/bought", {method: "POST", headers: {"X-Plant-Hub": "1"}, body: JSON.stringify({token: t})}).then(r => r.status), t);
  ok(await tell("made-up-token") === 400 && await tell("token-of-somebody") === 400 && acks === 0, "a made-up or borrowed purchase gives nothing");
  await d.evaluate(() => { window.toBuy = "token-plus-dan" }); await d.click('[data-a="buy"][data-v="plus"]'); await d.waitForFunction(() => me.level === "plus" && S.view === "home"); ok(acks === 1 && await d.evaluate(() => bought.account === me.acct && document.querySelectorAll('.card[data-a="open"]').length === 5), "buying Plus wakes all plants"); await shot(d, "11-plus");
  ok(await ask(d) === 402, "Plus has no Sprout");
  await d.evaluate(() => { window.lost = true; S.view = "plans"; render() }); await d.click('[data-a="buy"][data-v="pro"]'); await d.waitForFunction(() => window.bought && bought.plan === "pro");
  await d.evaluate(() => { localStorage.toBuy = "token-pro-dan" }); await d.reload(); await d.waitForFunction(() => me.level === "pro"); ok(acks === 2, "a payment that was cut off is found again at the next start"); ok(await ask(d) === 200, "Pro has Sprout"); await d.evaluate(() => { S.view = "home"; render() });
  await d.click('[data-a="settings"]'); await d.click('[data-a="faminvite"]'); await d.waitForFunction(() => S.fam && S.fam.code); const fam = await d.evaluate(() => S.fam.code.code); await shot(d, "12-family");
  const e = await open(phone); await e.goto(URL_ + "/?s=" + await signIn(e, "eve@example.com")); await e.waitForSelector("text=Add my first plant");
  ok(!(await call(e, {type: "ph/join", code: "00000000"})).success, "a wrong family code does nothing");
  await e.click('[data-a="settings"]'); await e.fill('[data-c="famcode"]', fam.slice(0, 4) + " " + fam.slice(4)); await e.click('[data-a="famjoin"]'); await e.waitForFunction(() => S.plants.length === 5 && me.of === "dan@example.com"); ok(true, "family sees the same plants");
  ok(!(await call(e, {type: "ph/join", code: fam})).success, "the code works once");
  await call(e, {type: "ph/patch", upsert: [{...mk(2), room: "Kitchen"}]}); ok((await call(d, {type: "ph/plants"})).result.value.find(p => p.id === "p2").room === "Kitchen", "and can care for them");
  play["token-pro-dan"].subscriptionState = "SUBSCRIPTION_STATE_EXPIRED"; sql("UPDATE users SET checked = 0 WHERE email = 'dan@example.com'"); await d.reload(); await d.waitForFunction(() => me.level === "free"); await e.reload();
  await e.waitForFunction(() => me.level === "trial" && !me.of && S.plants.length === 0); ok(true, "when a plan ends at Google Play it ends here, and family goes back to their own plants");
  await d.evaluate(() => { S.view = "plans"; S.giftDay = new Date(Date.now() + 900 * 864e5).toISOString().slice(0, 10); render() }); await d.click('[data-a="gift"]'); await d.waitForFunction(() => me.level === "gift"); ok(await d.evaluate(() => me.gift < Date.now() / 1000 + 185 * 86400), "free Pro for people with another app, half a year at most");
  ok(!(await call(d, {type: "ph/gift", until: Date.now() / 1000 + 86400})).success, "only once");
  await d.evaluate(() => { settings.remind = true; for (const p of S.plants) p.sensor = "phone_0000000" + p.id.slice(1); S.sensors.phone_00000001 = {moisture: {state: "1", updated: new Date().toISOString()}}; H.rows = {x: []}; syncDirty = false; remindWas = ""; remindSync() });
  await d.waitForFunction(() => window.reminders && window.reminders.length === 1 && /Plant 1/.test(reminders[0].text) && new Date(reminders[0].at).getHours() === 9 && reminders[0].at > Date.now()); ok(true, "a water reminder is planned for 9 in the morning");

  // The website, for someone new and for someone who has the app
  const w = await open(phoneless); email = "new@example.com"; await w.goto(URL_ + "/"); await w.click('[data-a="google"]'); await w.waitForSelector("text=Add my first plant"); ok(true, "new people can start on the website, for example on an iPhone"); await w.evaluate(() => signOut()); await w.waitForSelector('[data-a="google"]');
  email = "ann@example.com"; await w.goto(URL_ + "/"); await w.click('[data-a="google"]'); await w.waitForFunction(() => typeof S !== "undefined" && S.plants.length === 1, null, {timeout: 15000}); ok(true, "the website works for an existing account");
  await w.evaluate(() => { S.view = "settings"; render() }); await shot(w, "7-settings"); await w.click('[data-a="signout"]'); await w.waitForSelector('[data-a="google"]'); ok(await w.evaluate(() => S.plants.length === 0 && !localStorage["ph.plants"]), "sign out leaves nothing behind");

  // Remove everything
  await a.evaluate(() => { S.view = "settings"; render() }); await a.click('[data-a="forget"]'); await a.waitForSelector('[data-a="google"]');
  const left = sql("SELECT (SELECT count(*) FROM users WHERE email='ann@example.com') + (SELECT count(*) FROM latest) + (SELECT count(*) FROM days) AS n")[0].n;
  ok(left === 0, "a deleted account is gone from the database");
  await b.reload(); await b.waitForSelector('[data-a="google"]'); ok(true, "and its other phone is signed out");
  ok(!errs.length, "no errors on any page " + errs.join("; "));
} catch (e) { console.error(e, "\n", log.slice(-1500)); process.exitCode = 1 }
finally { fs.rmSync(dir + "/.dev.vars", {force: true}); await br?.close(); try { process.kill(-srv.pid) } catch (e) { } mock.close(); setTimeout(() => process.exit(), 500) }
