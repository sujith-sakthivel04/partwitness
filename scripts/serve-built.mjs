// Serves a built folder with the hosting headers from firebase.json (what Firebase Hosting would send), for Lighthouse and manual checks.
//   node scripts/serve-built.mjs web/dist-lh 5192
// Build it against the emulators first, so no real project is contacted:
//   cd web; $env:VITE_USE_EMULATORS="1"; npx vite build --outDir dist-lh --emptyOutDir
// The emulator origins are added to connect-src here only (test only; firebase.json itself stays as it will be deployed).
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const folder = resolve(root, process.argv[2] ?? "web/dist");
const port = Number(process.argv[3] ?? 5192);
const rules = JSON.parse(readFileSync(join(root, "firebase.json"), "utf8")).hosting.headers;
const TEST_ORIGINS = "http://127.0.0.1:8080 http://127.0.0.1:9099";
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".wasm": "application/wasm", ".gz": "application/gzip", ".json": "application/json", ".woff2": "font/woff2" };

createServer((request, response) => {
  let path = decodeURIComponent(new URL(request.url, "http://x").pathname);
  if (path === "/") path = "/index.html";
  const file = normalize(join(folder, path));
  if (!file.startsWith(folder) || !existsSync(file) || !statSync(file).isFile()) { response.writeHead(404); response.end("not found"); return; }
  const headers = {};
  for (const rule of rules) {
    if (rule.source === "**" || (rule.source.endsWith("/**") && path.startsWith(rule.source.slice(0, -2)))) {
      for (const { key, value } of rule.headers) headers[key] = key === "Content-Security-Policy" ? value.replace("connect-src 'self'", `connect-src 'self' ${TEST_ORIGINS}`) : value;
    }
  }
  response.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream", ...headers });
  createReadStream(file).pipe(response);
}).listen(port, "localhost", () => console.log(`serving ${folder} on http://localhost:${port}`));
