// Sawarni - local server. No dependencies, Node 18+.
// Serves the app from ./app and the drawings in ./diagrams, with a small API for Claude Code.
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");

const ROOT = __dirname;
const APP = path.join(ROOT, "app");
const DIAGRAMS = path.resolve(process.env.DIAGRAMS_DIR || path.join(ROOT, "diagrams"));
const PREVIEWS = path.join(DIAGRAMS, ".previews");
const TRASH = path.join(DIAGRAMS, ".trash");
const HISTORY = path.join(DIAGRAMS, ".history");
const LIBRARY = path.join(DIAGRAMS, ".library.excalidrawlib");
const PORT = Number(process.env.PORT || process.argv[2] || 5000);
const EXTS = [".excalidraw", ".mmd", ".json"];
// Version history: while you draw, keep a snapshot at most every SNAPSHOT_MINUTES; keep the newest MAX_VERSIONS per diagram.
const SNAPSHOT_MINUTES = Number(process.env.SNAPSHOT_MINUTES || 5);
const MAX_VERSIONS = Number(process.env.MAX_VERSIONS || 50);

for (const d of [DIAGRAMS, PREVIEWS, TRASH, HISTORY]) fs.mkdirSync(d, { recursive: true });

// ---------- security ----------
// The server only listens on 127.0.0.1, but websites open in your browser run on this computer too.
// 1. Host check: only answer requests addressed to localhost (blocks DNS-rebinding attacks).
// 2. Origin / Sec-Fetch-Site check: the API only accepts requests from Sawarni's own page or from
//    non-browser tools such as curl and Claude Code (they send no Origin), never from other websites.
const LOCAL_HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`, `[::1]:${PORT}`]);
const LOCAL_ORIGINS = new Set([...LOCAL_HOSTS].map((h) => `http://${h}`));
function rejectReason(req, isApi) {
  const host = String(req.headers.host || "").toLowerCase();
  if (!LOCAL_HOSTS.has(host)) return "unknown host";
  if (!isApi) return null;
  const origin = req.headers.origin;
  if (origin !== undefined && !LOCAL_ORIGINS.has(String(origin).toLowerCase())) return "cross-origin request";
  const site = req.headers["sec-fetch-site"];
  if (site !== undefined && site !== "same-origin" && site !== "none") return "cross-site request";
  return null;
}

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript",
  ".css": "text/css", ".json": "application/json", ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".woff2": "font/woff2",
  ".woff": "font/woff", ".ttf": "font/ttf", ".wasm": "application/wasm", ".txt": "text/plain; charset=utf-8",
  ".excalidraw": "application/json", ".mmd": "text/plain; charset=utf-8", ".excalidrawlib": "application/json",
};

// ---------- helpers ----------
const send = (res, code, body, type = "application/json") => {
  const data = typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body, null, 2);
  res.writeHead(code, { "Content-Type": type, "Cache-Control": "no-store" });
  res.end(data);
};
const readBody = (req, limit = 50 * 1024 * 1024) =>
  new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on("data", (c) => { size += c.length; if (size > limit) { reject(new Error("too large")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
// Names are plain file names inside diagrams/ (no folders). Missing extension => .excalidraw
function cleanName(raw) {
  let n = decodeURIComponent(raw || "").trim();
  if (!n || n.includes("/") || n.includes("\\") || n.startsWith(".") || /[<>:"|?*\x00-\x1f]/.test(n)) return null;
  if (!EXTS.includes(path.extname(n).toLowerCase())) n += ".excalidraw";
  return n;
}
const atomicWrite = (file, data) => {
  const tmp = file + ".tmp-" + process.pid + "-" + Date.now();
  fs.writeFileSync(tmp, data);
  try {
    fs.renameSync(tmp, file);
  } catch {
    // Windows: the target can be briefly locked (antivirus, sync tools). Fall back to a direct write.
    fs.writeFileSync(file, data);
    try { fs.unlinkSync(tmp); } catch {}
  }
};
const previewFile = (name) => path.join(PREVIEWS, name + ".png");
const statusFile = (name) => path.join(PREVIEWS, name + ".status.json");
function readStatus(name) {
  try { return JSON.parse(fs.readFileSync(statusFile(name), "utf8")); } catch { return null; }
}
// ---------- version history: diagrams/.history/<diagram name>/<timestamp><ext> ----------
const historyDir = (name) => path.join(HISTORY, name);
const VERSION_ID = /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z(-\d+)?\.(excalidraw|mmd|json)$/;
function listVersions(name) {
  let ids = [];
  try { ids = fs.readdirSync(historyDir(name)).filter((f) => VERSION_ID.test(f)); } catch { return []; }
  return ids
    .map((id) => { const st = fs.statSync(path.join(historyDir(name), id)); return { id, time: st.mtimeMs, size: st.size }; })
    .sort((a, b) => b.time - a.time || (a.id < b.id ? 1 : -1));
}
/** Copy the diagram's current content into its history. `force` skips the "at most every N minutes" rule. */
function snapshot(name, { force = false } = {}) {
  const file = path.join(DIAGRAMS, name);
  if (!fs.existsSync(file)) return null;
  const versions = listVersions(name);
  const data = fs.readFileSync(file);
  if (versions.length) {
    const newest = versions[0];
    if (!force && Date.now() - newest.time < SNAPSHOT_MINUTES * 60000) return null;
    if (newest.size === data.length && fs.readFileSync(path.join(historyDir(name), newest.id)).equals(data)) return null; // unchanged
  }
  fs.mkdirSync(historyDir(name), { recursive: true });
  let id = new Date().toISOString().replace(/[:.]/g, "-") + path.extname(name);
  for (let i = 2; fs.existsSync(path.join(historyDir(name), id)); i++) id = id.replace(/(-\d+)?(\.[a-z]+)$/, `-${i}$2`);
  fs.writeFileSync(path.join(historyDir(name), id), data);
  for (const old of listVersions(name).slice(MAX_VERSIONS)) { try { fs.unlinkSync(path.join(historyDir(name), old.id)); } catch {} }
  return id;
}

function listDiagrams() {
  return fs.readdirSync(DIAGRAMS, { withFileTypes: true })
    .filter((e) => e.isFile() && !e.name.startsWith(".") && EXTS.includes(path.extname(e.name).toLowerCase()))
    .map((e) => {
      const st = fs.statSync(path.join(DIAGRAMS, e.name));
      let previewMtime = 0;
      try { previewMtime = fs.statSync(previewFile(e.name)).mtimeMs; } catch {}
      let versions = 0;
      try { versions = fs.readdirSync(historyDir(e.name)).filter((f) => VERSION_ID.test(f)).length; } catch {}
      return { name: e.name, size: st.size, mtime: st.mtimeMs, versions, preview: previewMtime ? `/api/diagrams/${encodeURIComponent(e.name)}/preview.png` : null, previewUpToDate: previewMtime >= st.mtimeMs };
    })
    .sort((a, b) => b.mtime - a.mtime);
}

// ---------- live events (Server-Sent Events) ----------
const clients = new Set();
const recentWrites = new Map(); // name -> {source, at}
function broadcast(event) {
  const line = `data: ${JSON.stringify(event)}\n\n`;
  for (const c of clients) c.write(line);
}
const exportJobs = new Map(); // export id -> callback(body, contentType or null on error)
const pending = new Map();
fs.watch(DIAGRAMS, (_ev, filename) => {
  if (!filename) return;
  const name = filename.toString();
  if (name.startsWith(".") || name.includes(".tmp-") || !EXTS.includes(path.extname(name).toLowerCase())) return;
  clearTimeout(pending.get(name));
  pending.set(name, setTimeout(() => {
    pending.delete(name);
    const w = recentWrites.get(name);
    const source = w && Date.now() - w.at < 2000 ? w.source : "external";
    const exists = fs.existsSync(path.join(DIAGRAMS, name));
    broadcast({ type: exists ? "changed" : "removed", name, source });
  }, 150));
});

// ---------- API ----------
async function api(req, res, parts) {
  // parts: ['api', ...]
  const [, resource, rawName, sub, versionId, action] = parts;
  const method = req.method;

  if (resource === "status" && method === "GET") {
    return send(res, 200, { ok: true, port: PORT, diagramsDir: DIAGRAMS, browserTabsOpen: clients.size });
  }
  if (resource === "events" && method === "GET") {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
    res.write(`data: ${JSON.stringify({ type: "hello" })}\n\n`);
    clients.add(res);
    const ping = setInterval(() => res.write(": ping\n\n"), 25000);
    req.on("close", () => { clearInterval(ping); clients.delete(res); });
    return;
  }
  if (resource === "library") {
    if (method === "GET") return fs.existsSync(LIBRARY) ? send(res, 200, fs.readFileSync(LIBRARY)) : send(res, 200, { type: "excalidrawlib", version: 2, libraryItems: [] });
    if (method === "PUT") { atomicWrite(LIBRARY, await readBody(req)); return send(res, 200, { ok: true }); }
  }
  if (resource === "open" && method === "POST") {
    const name = cleanName(rawName);
    if (!name || !fs.existsSync(path.join(DIAGRAMS, name))) return send(res, 404, { error: "not found" });
    broadcast({ type: "open", name });
    return send(res, 200, { ok: true, browserTabsOpen: clients.size });
  }
  if (resource === "exports" && method === "PUT" && rawName) {
    // the app window hands back an image it rendered for POST /api/diagrams/<name>/export
    const job = exportJobs.get(decodeURIComponent(rawName));
    const body = await readBody(req);
    if (!job) return send(res, 200, { ok: true, ignored: true }); // another window answered first, or it timed out
    exportJobs.delete(decodeURIComponent(rawName));
    job(body, req.headers["x-export-error"] ? null : req.headers["content-type"] || "application/octet-stream");
    return send(res, 200, { ok: true });
  }
  if (resource !== "diagrams") return send(res, 404, { error: "unknown endpoint" });

  if (!rawName) {
    if (method === "GET") return send(res, 200, listDiagrams());
    return send(res, 405, { error: "method not allowed" });
  }
  const name = cleanName(rawName);
  if (!name) return send(res, 400, { error: "invalid name" });
  const file = path.join(DIAGRAMS, name);
  const source = req.headers["x-studio-client"] || "api";

  if (sub === "preview.png") {
    if (method === "GET") return fs.existsSync(previewFile(name)) ? send(res, 200, fs.readFileSync(previewFile(name)), "image/png") : send(res, 404, { error: "no preview yet - open the app in a browser (it renders previews automatically)" });
    if (method === "PUT") { atomicWrite(previewFile(name), await readBody(req)); return send(res, 200, { ok: true }); }
  }
  if (sub === "status") {
    if (method === "GET") {
      if (!fs.existsSync(file)) return send(res, 404, { error: "not found" });
      const st = readStatus(name); const mtime = fs.statSync(file).mtimeMs;
      return send(res, 200, st ? { ...st, upToDate: st.fileMtime >= mtime - 1 } : { rendered: false, note: "Not rendered yet. Is the app open in a browser?", browserTabsOpen: clients.size });
    }
    if (method === "PUT") {
      const body = JSON.parse((await readBody(req)).toString("utf8") || "{}");
      let fileMtime = 0; try { fileMtime = fs.statSync(file).mtimeMs; } catch {}
      atomicWrite(statusFile(name), JSON.stringify({ ...body, rendered: true, renderedAt: new Date().toISOString(), fileMtime }, null, 2));
      return send(res, 200, { ok: true });
    }
  }
  if (sub === "export" && method === "POST") {
    // Rendering happens in the app window (it has the fonts and Excalidraw), so ask it and wait for the answer.
    if (!fs.existsSync(file)) return send(res, 404, { error: "not found" });
    if (!clients.size) return send(res, 409, { error: "No Sawarni window is open: open it to export." });
    let options = {};
    try { options = JSON.parse((await readBody(req)).toString("utf8") || "{}"); } catch { return send(res, 400, { error: "body is not valid JSON" }); }
    const format = options.format === "svg" ? "svg" : "png";
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    const result = new Promise((resolve) => {
      exportJobs.set(id, (body, type) => resolve({ body, type }));
      setTimeout(() => { if (exportJobs.delete(id)) resolve(null); }, 30000);
    });
    broadcast({ type: "export", id, name, options: { ...options, format } });
    const r = await result;
    if (!r) return send(res, 504, { error: "The Sawarni window did not answer in time." });
    if (!r.type) return send(res, 422, { error: "Export failed: " + r.body.toString("utf8") });
    return send(res, 200, r.body, format === "svg" ? "image/svg+xml" : "image/png");
  }
  if (sub === "history") {
    if (!fs.existsSync(file)) return send(res, 404, { error: "not found" });
    if (!versionId) {
      if (method === "GET") return send(res, 200, { versions: listVersions(name), snapshotMinutes: SNAPSHOT_MINUTES, maxVersions: MAX_VERSIONS });
      if (method === "POST") { const id = snapshot(name, { force: true }); return send(res, 200, { ok: true, id, note: id ? undefined : "unchanged since the last version" }); }
      return send(res, 405, { error: "method not allowed" });
    }
    const id = decodeURIComponent(versionId);
    const vfile = path.join(historyDir(name), id);
    if (!VERSION_ID.test(id) || !fs.existsSync(vfile)) return send(res, 404, { error: "version not found" });
    if (!action && method === "GET") return send(res, 200, fs.readFileSync(vfile), TYPES[path.extname(id)] || "text/plain");
    if (action === "restore" && method === "POST") {
      snapshot(name, { force: true }); // keep what you have now, so a restore can itself be undone
      recentWrites.set(name, { source: "restore", at: Date.now() });
      atomicWrite(file, fs.readFileSync(vfile));
      return send(res, 200, { ok: true, restored: id });
    }
    return send(res, 404, { error: "unknown endpoint" });
  }
  if (sub === "rename" && method === "POST") {
    const body = JSON.parse((await readBody(req)).toString("utf8") || "{}");
    const to = cleanName(body.to);
    if (!to) return send(res, 400, { error: "invalid new name" });
    if (!fs.existsSync(file)) return send(res, 404, { error: "not found" });
    if (fs.existsSync(path.join(DIAGRAMS, to))) return send(res, 409, { error: "a diagram with that name already exists" });
    fs.renameSync(file, path.join(DIAGRAMS, to));
    for (const [a, b] of [[previewFile(name), previewFile(to)], [statusFile(name), statusFile(to)], [historyDir(name), historyDir(to)]]) { try { fs.renameSync(a, b); } catch {} }
    broadcast({ type: "renamed", from: name, to, source });
    return send(res, 200, { ok: true, name: to });
  }
  if (sub) return send(res, 404, { error: "unknown endpoint" });

  if (method === "GET") {
    if (!fs.existsSync(file)) return send(res, 404, { error: "not found" });
    return send(res, 200, fs.readFileSync(file), TYPES[path.extname(name).toLowerCase()] || "text/plain");
  }
  if (method === "PUT" || method === "POST") {
    const body = await readBody(req);
    if (path.extname(name).toLowerCase() !== ".mmd") {
      try { JSON.parse(body.toString("utf8")); } catch (e) { return send(res, 400, { error: "body is not valid JSON: " + e.message }); }
    }
    // History: autosaves from the app keep a version at most every few minutes; anything else that
    // overwrites a diagram (Claude Code, scripts, imports) always keeps the previous version first.
    snapshot(name, { force: source === "api" });
    recentWrites.set(name, { source, at: Date.now() });
    atomicWrite(file, body);
    if (req.url.includes("open=1")) broadcast({ type: "open", name });
    return send(res, 200, { ok: true, name, url: `http://localhost:${PORT}/#${encodeURIComponent(name)}`, browserTabsOpen: clients.size });
  }
  if (method === "DELETE") {
    if (!fs.existsSync(file)) return send(res, 404, { error: "not found" });
    // Never hard-delete: move to diagrams/.trash
    const stamp = Date.now();
    fs.renameSync(file, path.join(TRASH, `${stamp}-${name}`));
    try { fs.renameSync(historyDir(name), path.join(TRASH, `${stamp}-${name}.history`)); } catch {}
    return send(res, 200, { ok: true, movedTo: ".trash" });
  }
  return send(res, 405, { error: "method not allowed" });
}

// ---------- started by the MCP server (Claude): stop when Claude quits ----------
// The MCP server keeps our stdin open. When it ends (Claude closed), stop as soon as no Sawarni window is open.
if (process.env.SAWARNI_STOP_WITH_PARENT === "1") {
  const stopWhenIdle = () => {
    if (!clients.size) process.exit(0);
    setTimeout(stopWhenIdle, 3000);
  };
  process.stdin.on("error", () => {});
  process.stdin.on("close", stopWhenIdle);
  process.stdin.on("end", stopWhenIdle);
  process.stdin.resume();
}

// ---------- static files ----------
function serveStatic(req, res) {
  const p = decodeURIComponent(req.url.split("?")[0]);
  let file = path.normalize(path.join(APP, p));
  if (!file.startsWith(APP)) return send(res, 403, "forbidden", "text/plain");
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(APP, "index.html");
  // Always revalidate (cheap on localhost) so edits to files in app\ show up without clearing caches.
  const mtime = fs.statSync(file).mtime.toUTCString();
  if (req.headers["if-modified-since"] === mtime) { res.writeHead(304, { "Cache-Control": "no-cache", "Last-Modified": mtime }); return res.end(); }
  res.writeHead(200, {
    "Content-Type": TYPES[path.extname(file).toLowerCase()] || "application/octet-stream",
    "Cache-Control": "no-cache",
    "Last-Modified": mtime,
  });
  fs.createReadStream(file).pipe(res);
}

http.createServer((req, res) => {
  const parts = req.url.split("?")[0].split("/").filter(Boolean);
  const blocked = rejectReason(req, parts[0] === "api");
  if (blocked) {
    console.warn(`Blocked ${req.method} ${req.url} (${blocked}; Host: ${req.headers.host || "-"}, Origin: ${req.headers.origin || "-"})`);
    return send(res, 403, { error: `forbidden: ${blocked}` });
  }
  if (parts[0] === "api") {
    api(req, res, parts).catch((e) => { console.error(e); if (!res.headersSent) send(res, 500, { error: String(e.message || e) }); });
  } else serveStatic(req, res);
})
  .listen(PORT, "127.0.0.1", () => {
    console.log("");
    console.log("  Sawarni is running");
    console.log(`  App:       http://localhost:${PORT}`);
    console.log(`  Diagrams:  ${DIAGRAMS}`);
    console.log(`  API:       http://localhost:${PORT}/api/status`);
    console.log("  Close this window (or press Ctrl+C) to stop.");
    console.log("");
  })
  .on("error", (e) => {
    console.error(e.code === "EADDRINUSE" ? `Port ${PORT} is already in use (is Sawarni already running?). Try another port, e.g. start-sawarni.bat 5050 or ./start-sawarni.sh 5050` : e);
    process.exit(1);
  });
