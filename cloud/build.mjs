// Makes cloud/dist from index.html: the same page, marked as the online version, plus the pages in cloud/public. Run it before each deploy.
import fs from "node:fs";
const at = f => new URL(f, import.meta.url), html = fs.readFileSync(at("../index.html"), "utf8");
const page = html.replace(/<link rel="manifest"[^>]*>/, "").replace("<head>", '<head>\n<meta name="ph-guest" content="cloud">');
if (!page.includes('content="cloud"') || !page.includes("const CLOUD=")) throw new Error("index.html is not the version that knows the online mode");
fs.rmSync(at("dist"), {recursive: true, force: true}); fs.cpSync(at("public"), at("dist"), {recursive: true});
fs.writeFileSync(at("dist/index.html"), page);
const csp = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; img-src 'self' data: blob: https://upload.wikimedia.org; connect-src 'self' https://en.wikipedia.org; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
fs.writeFileSync(at("dist/_headers"), `/*\n  Cache-Control: no-cache\n  Content-Security-Policy: ${csp}\n  X-Content-Type-Options: nosniff\n  X-Frame-Options: DENY\n  Referrer-Policy: no-referrer\n  Strict-Transport-Security: max-age=31536000\n`);
console.log("dist is ready,", page.length, "characters");
