#!/usr/bin/env node
// Sawarni MCP server: lets Claude (Claude Desktop, Claude Code, any MCP client) draw in Sawarni.
// No dependencies. Speaks MCP (JSON-RPC 2.0) over stdio and talks to the local Sawarni server's HTTP API.
// If Sawarni isn't running, it starts it (and its app window) itself.
//
// Environment:
//   SAWARNI_PORT          port of the Sawarni server (default 5000)
//   SAWARNI_DIAGRAMS_DIR  drawings folder used when this server has to start Sawarni
//                         (default: <Documents>/Sawarni)
//   SAWARNI_NO_WINDOW=1   never open the app window (for tests)
"use strict";
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const VERSION = "1.1.1";
const ROOT = path.resolve(__dirname, "..");
const PORT = Number(process.env.SAWARNI_PORT || 5000);
const BASE = `http://127.0.0.1:${PORT}`;
const APP_URL = `http://localhost:${PORT}/`;
const DIAGRAMS_DIR = process.env.SAWARNI_DIAGRAMS_DIR || path.join(os.homedir(), "Documents", "Sawarni");
const log = (...a) => process.stderr.write(`[sawarni-mcp] ${a.join(" ")}\n`); // stdout is reserved for MCP
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- Sawarni server + window
let child = null; // the Sawarni server, if this process started it

async function getStatus() {
  try {
    const r = await fetch(`${BASE}/api/status`, { signal: AbortSignal.timeout(1500) });
    const j = await r.json();
    return j && j.ok ? j : null;
  } catch { return null; }
}

async function ensureServer() {
  let st = await getStatus();
  if (st) return st;
  if (!child || child.exitCode !== null) {
    fs.mkdirSync(DIAGRAMS_DIR, { recursive: true });
    log(`starting Sawarni on port ${PORT}, drawings in ${DIAGRAMS_DIR}`);
    // stdin stays a pipe: when this process ends, the pipe closes and the server shuts down
    // (unless a Sawarni window is still open).
    child = spawn(process.execPath, [path.join(ROOT, "server.js"), String(PORT)], {
      cwd: ROOT,
      env: { ...process.env, DIAGRAMS_DIR, SAWARNI_STOP_WITH_PARENT: "1" },
      stdio: ["pipe", "ignore", "pipe"],
      windowsHide: true,
      detached: true, // on Windows, otherwise the server would be killed the moment Claude quits, even with a window open
    });
    let errText = "";
    child.stderr.on("data", (d) => { errText += d; });
    child.on("exit", (code) => { if (code) log(`Sawarni server exited (${code}): ${errText.trim().slice(0, 300)}`); });
  }
  for (let i = 0; i < 50; i++) {
    await sleep(200);
    st = await getStatus();
    if (st) return st;
    if (child.exitCode !== null) break;
  }
  throw new Error(`Could not start Sawarni on port ${PORT}. Is another program using that port? (Set SAWARNI_PORT to use another one.)`);
}

function findBrowser() {
  const candidates = {
    win32: [
      `${process.env["ProgramFiles(x86)"]}\\Microsoft\\Edge\\Application\\msedge.exe`,
      `${process.env.ProgramFiles}\\Microsoft\\Edge\\Application\\msedge.exe`,
      `${process.env.ProgramFiles}\\Google\\Chrome\\Application\\chrome.exe`,
      `${process.env["ProgramFiles(x86)"]}\\Google\\Chrome\\Application\\chrome.exe`,
      `${process.env.LOCALAPPDATA}\\Google\\Chrome\\Application\\chrome.exe`,
    ],
    darwin: [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
      "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
    ],
  }[process.platform];
  if (candidates) return candidates.find((p) => p && !p.includes("undefined") && fs.existsSync(p)) || null;
  for (const name of ["chromium", "chromium-browser", "google-chrome", "google-chrome-stable", "microsoft-edge", "brave-browser"]) {
    for (const dir of (process.env.PATH || "").split(path.delimiter)) {
      const p = path.join(dir, name);
      if (fs.existsSync(p)) return p;
    }
  }
  return null;
}

function profileDir() {
  if (process.platform === "win32") return path.join(process.env.LOCALAPPDATA || os.homedir(), "Sawarni", "window-profile");
  if (process.platform === "darwin") return path.join(os.homedir(), "Library", "Application Support", "Sawarni", "window-profile");
  return path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share"), "sawarni", "window-profile");
}

/** Open the Sawarni app window (Edge/Chrome app mode, like the launchers), or the default browser. */
function openWindow(diagram) {
  if (process.env.SAWARNI_NO_WINDOW === "1") return "skipped (SAWARNI_NO_WINDOW)";
  const url = APP_URL + (diagram ? "#" + encodeURIComponent(diagram) : "");
  const browser = findBrowser();
  const opts = { detached: true, stdio: "ignore", windowsHide: false };
  if (browser) {
    spawn(browser, [
      `--app=${url}`, `--user-data-dir=${profileDir()}`, "--no-first-run", "--no-default-browser-check",
      "--disable-sync", "--disable-features=msImplicitSignin,msEdgeSyncConsent,msSigninPromo", "--window-size=1400,900",
    ], opts).unref();
    return "app window";
  }
  const opener = process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] : [process.platform === "darwin" ? "open" : "xdg-open", [url]];
  spawn(opener[0], opener[1], opts).unref();
  return "default browser";
}

/** Make sure Sawarni runs and a window is open (needed for previews). Returns status. */
async function ensureWindow(diagram) {
  let st = await ensureServer();
  if (st.browserTabsOpen > 0) return st;
  openWindow(diagram);
  for (let i = 0; i < 40 && st.browserTabsOpen === 0; i++) { await sleep(400); st = (await getStatus()) || st; }
  return st;
}

// ---------------------------------------------------------------- HTTP helpers
const enc = encodeURIComponent;
async function http(method, url, body) {
  const r = await fetch(BASE + url, { method, body, headers: body ? { "Content-Type": "application/json" } : undefined });
  const type = r.headers.get("content-type") || "";
  const data = type.includes("image/") ? Buffer.from(await r.arrayBuffer()) : await r.text();
  return { ok: r.ok, status: r.status, data, json: () => JSON.parse(data) };
}
const cleanName = (n) => {
  n = String(n || "").trim();
  if (!n) throw new Error("A diagram name is required.");
  return /\.(excalidraw|mmd|json)$/i.test(n) ? n : n + ".excalidraw";
};

/** Wait until the app has rendered the latest version, then return [status, png]. */
async function renderResult(name, { waitMs = 15000 } = {}) {
  const st0 = await ensureWindow(name);
  if (!st0.browserTabsOpen) return [{ rendered: false, note: "No Sawarni window is open, so there is no preview. Call open_sawarni." }, null];
  let status = null;
  for (let t = 0; t < waitMs; t += 400) {
    const r = await http("GET", `/api/diagrams/${enc(name)}/status`);
    if (r.ok) { status = r.json(); if (status.rendered && status.upToDate) break; }
    await sleep(400);
  }
  const png = await http("GET", `/api/diagrams/${enc(name)}/preview.png`);
  return [status, png.ok && Buffer.isBuffer(png.data) ? png.data : null];
}

function statusText(name, st) {
  if (!st) return `${name}: no render report yet.`;
  if (st.ok === false) return `${name}: ERROR - ${st.error}\nFix the content and call write_diagram again.`;
  if (!st.rendered) return `${name}: ${st.note || "not rendered yet"}`;
  const lines = [`${name}: rendered${st.upToDate ? "" : " (an older version - the latest is still rendering)"}`,
    `elements: ${st.elementCount}${st.counts ? " " + JSON.stringify(st.counts) : ""}`];
  if (st.bounds) lines.push(`size: ${st.bounds.width} x ${st.bounds.height}px`);
  if (st.warnings && st.warnings.length) lines.push("warnings:\n- " + st.warnings.join("\n- "));
  else lines.push("warnings: none");
  return lines.join("\n");
}

const text = (t) => ({ type: "text", text: t });
const image = (buf) => ({ type: "image", data: buf.toString("base64"), mimeType: "image/png" });

// ---------------------------------------------------------------- tools
const FORMAT_HELP =
  "Content is either Mermaid text (name ends in .mmd: flowchart, sequenceDiagram, classDiagram become editable shapes) " +
  'or Excalidraw JSON (name ends in .excalidraw). For JSON you can write a short "skeleton": ' +
  '{"type":"excalidraw","elements":[{"type":"rectangle","id":"api","x":0,"y":0,"width":200,"height":80,"label":{"text":"API"}},' +
  '{"type":"arrow","x":0,"y":0,"start":{"id":"api"},"end":{"id":"db"}}]} - shapes: rectangle, ellipse, diamond, text, arrow, line, frame; ' +
  "arrows connect by id and are routed automatically. Call drawing_guide once for layout rules and styling options.";

const TOOLS = [
  {
    name: "open_sawarni",
    description: "Start Sawarni (the user's local, offline Excalidraw whiteboard) if needed and open its window, optionally showing one diagram. Returns where drawings are stored.",
    inputSchema: { type: "object", properties: { name: { type: "string", description: "Diagram to show, e.g. login-flow.excalidraw (optional)" } } },
    annotations: { title: "Open Sawarni", readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    async run({ name }) {
      const st = await ensureWindow(name && cleanName(name));
      if (name) await http("POST", `/api/open/${enc(cleanName(name))}`);
      return [text(`Sawarni is running at ${APP_URL}\nDrawings folder: ${st.diagramsDir}\nOpen windows: ${st.browserTabsOpen}`)];
    },
  },
  {
    name: "list_diagrams",
    description: "List the user's Sawarni diagrams (newest first), optionally filtered by a word in the name.",
    inputSchema: { type: "object", properties: { query: { type: "string", description: "Only names containing this text (optional)" } } },
    annotations: { title: "List diagrams", readOnlyHint: true, openWorldHint: false },
    async run({ query }) {
      await ensureServer();
      let list = (await http("GET", "/api/diagrams")).json();
      if (query) list = list.filter((d) => d.name.toLowerCase().includes(String(query).toLowerCase()));
      if (!list.length) return [text(query ? `No diagram name contains "${query}".` : "No diagrams yet.")];
      return [text(list.map((d) => `${d.name}  (modified ${new Date(d.mtime).toLocaleString()}, ${d.versions || 0} earlier versions)`).join("\n"))];
    },
  },
  {
    name: "read_diagram",
    description: "Read a diagram's current content (Excalidraw JSON or Mermaid text), including the user's own edits. Read before changing a diagram the user may have edited.",
    inputSchema: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
    annotations: { title: "Read diagram", readOnlyHint: true, openWorldHint: false },
    async run({ name }) {
      await ensureServer();
      name = cleanName(name);
      const r = await http("GET", `/api/diagrams/${enc(name)}`);
      if (!r.ok) throw new Error(`No diagram called ${name}. Use list_diagrams to see the names.`);
      let body = r.data;
      if (body.length > 200000) body = body.slice(0, 200000) + "\n... (truncated: the file is larger than 200 KB)";
      return [text(body)];
    },
  },
  {
    name: "write_diagram",
    description:
      "Create or replace a diagram in Sawarni and show it to the user. The previous content is kept in the diagram's version history. " +
      "Returns a render report (errors, overlapping shapes, unconnected arrows) and a PNG preview: look at it and fix the layout if needed. " + FORMAT_HELP,
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "kebab-case name, e.g. checkout-architecture.excalidraw or login-flow.mmd (.excalidraw is added if no extension)" },
        content: { type: "string", description: "Mermaid text, or Excalidraw/skeleton JSON as a string" },
        open: { type: "boolean", description: "Show it in the Sawarni window (default true)" },
      },
      required: ["name", "content"],
    },
    annotations: { title: "Write diagram", readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async run({ name, content, open = true }) {
      name = cleanName(name);
      if (typeof content !== "string") content = JSON.stringify(content);
      await ensureServer();
      if (open) await ensureWindow(name);
      const w = await http("PUT", `/api/diagrams/${enc(name)}${open ? "?open=1" : ""}`, content);
      if (!w.ok) throw new Error(`Sawarni refused the diagram: ${w.data}`);
      const [status, png] = await renderResult(name);
      return [text(statusText(name, status)), ...(png ? [image(png)] : [])];
    },
  },
  {
    name: "get_preview",
    description: "Get the render report and a PNG preview of a diagram as it looks now in Sawarni.",
    inputSchema: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
    annotations: { title: "Preview diagram", readOnlyHint: true, openWorldHint: false },
    async run({ name }) {
      name = cleanName(name);
      await ensureServer();
      if (!(await http("GET", `/api/diagrams/${enc(name)}`)).ok) throw new Error(`No diagram called ${name}.`);
      const [status, png] = await renderResult(name, { waitMs: 8000 });
      return [text(statusText(name, status)), ...(png ? [image(png)] : [])];
    },
  },
  {
    name: "list_versions",
    description: "List the earlier versions kept in a diagram's version history (newest first).",
    inputSchema: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
    annotations: { title: "List versions", readOnlyHint: true, openWorldHint: false },
    async run({ name }) {
      await ensureServer();
      name = cleanName(name);
      const r = await http("GET", `/api/diagrams/${enc(name)}/history`);
      if (!r.ok) throw new Error(`No diagram called ${name}.`);
      const v = r.json().versions;
      if (!v.length) return [text(`${name} has no earlier versions yet.`)];
      return [text(v.map((x) => `${x.id}  saved ${new Date(x.time).toLocaleString()}  (${x.size} bytes)`).join("\n"))];
    },
  },
  {
    name: "save_version",
    description: "Keep the diagram's current state in its version history (for example before a large change).",
    inputSchema: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
    annotations: { title: "Save version", readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    async run({ name }) {
      await ensureServer();
      name = cleanName(name);
      const r = await http("POST", `/api/diagrams/${enc(name)}/history`);
      if (!r.ok) throw new Error(`No diagram called ${name}.`);
      const j = r.json();
      return [text(j.id ? `Saved version ${j.id}.` : "Nothing to save: no changes since the last version.")];
    },
  },
  {
    name: "restore_version",
    description: "Restore an earlier version of a diagram (ids from list_versions). The current state is kept in the history first, so this can be undone. Only do this when the user asks.",
    inputSchema: { type: "object", properties: { name: { type: "string" }, version_id: { type: "string" } }, required: ["name", "version_id"] },
    annotations: { title: "Restore version", readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    async run({ name, version_id }) {
      await ensureServer();
      name = cleanName(name);
      const r = await http("POST", `/api/diagrams/${enc(name)}/history/${enc(version_id)}/restore`);
      if (!r.ok) throw new Error(`Could not restore: ${r.data}`);
      return [text(`Restored ${name} to version ${version_id}. The previous state was kept in the history.`)];
    },
  },
  {
    name: "drawing_guide",
    description: "Detailed guide to Sawarni's diagram formats, styling options and layout rules. Read it once before drawing complex diagrams.",
    inputSchema: { type: "object", properties: {} },
    annotations: { title: "Drawing guide", readOnlyHint: true, openWorldHint: false },
    async run() {
      let guide = "";
      try {
        const skill = fs.readFileSync(path.join(ROOT, "claude-skill", "sawarni", "SKILL.md"), "utf8").split("\r\n").join("\n");
        const start = skill.indexOf("## 2.");
        const end = skill.indexOf("## 4.");
        guide = skill.slice(start, end > start ? end : undefined)
          .replace(/Use the API[\s\S]*?```\n\n/, "Use the write_diagram tool.\n\n"); // curl examples don't apply here
      } catch { guide = FORMAT_HELP; }
      return [text(guide)];
    },
  },
];

const INSTRUCTIONS =
  "Sawarni is the user's local, offline Excalidraw whiteboard; every drawing is a file on their computer. " +
  "Use write_diagram to draw (Mermaid for flows/sequences, skeleton JSON for architecture and custom layouts), then look at the returned preview " +
  "and fix overlaps or unreadable parts. Before changing an existing diagram, read_diagram it to keep the user's edits. " +
  "Never restore versions unless the user asks.";

// ---------------------------------------------------------------- MCP / JSON-RPC over stdio
const SUPPORTED = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
function reply(id, result) { process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n"); }
function fail(id, code, message) { process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } }) + "\n"); }

async function handle(msg) {
  const { id, method, params = {} } = msg;
  const isRequest = id !== undefined && id !== null;
  try {
    switch (method) {
      case "initialize":
        return reply(id, {
          protocolVersion: SUPPORTED.includes(params.protocolVersion) ? params.protocolVersion : SUPPORTED[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "sawarni", title: "Sawarni", version: VERSION },
          instructions: INSTRUCTIONS,
        });
      case "ping":
        return reply(id, {});
      case "tools/list":
        return reply(id, { tools: TOOLS.map(({ run, ...t }) => t) });
      case "tools/call": {
        const tool = TOOLS.find((t) => t.name === params.name);
        if (!tool) return fail(id, -32602, `Unknown tool: ${params.name}`);
        try {
          return reply(id, { content: await tool.run(params.arguments || {}) });
        } catch (e) {
          return reply(id, { content: [text(String(e.message || e))], isError: true });
        }
      }
      default:
        if (isRequest) return fail(id, -32601, `Method not found: ${method}`);
    }
  } catch (e) {
    log("error:", e.stack || e);
    if (isRequest) fail(id, -32603, String(e.message || e));
  }
}

let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let nl;
  while ((nl = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, nl).trim();
    buffer = buffer.slice(nl + 1);
    if (!line) continue;
    let msg;
    try { msg = JSON.parse(line); } catch { fail(null, -32700, "Parse error"); continue; }
    for (const m of Array.isArray(msg) ? msg : [msg]) handle(m);
  }
});
process.stdin.on("end", () => process.exit(0));
log(`ready (Sawarni ${VERSION}, port ${PORT})`);
