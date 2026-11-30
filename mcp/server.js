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

const VERSION = "1.2.1";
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

/** The render report, plus the preview image unless the caller turned it off (saves tokens). */
async function report(name, { preview = true, waitMs } = {}) {
  const [status, png] = await renderResult(name, waitMs ? { waitMs } : undefined);
  return [text(statusText(name, status)), ...(png && preview !== false ? [image(png)] : [])];
}

// ---------------------------------------------------------------- reading and patching Excalidraw JSON
const isFull = (el) => el && typeof el.seed === "number" && typeof el.version === "number" && typeof el.versionNonce === "number";
const own = (e, id) => e.customData && (e.customData.sawarniPart === id || e.customData.sawarniNoteOf === id);
const endOf = (v) => (typeof v === "string" ? v : v && v.id); // arrow ends: "id" or {id}
const short = (s, n = 50) => { s = String(s).replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n - 1) + "…" : s; };

function parseDoc(raw) {
  let doc;
  try { doc = JSON.parse(raw); } catch (e) { throw new Error(`The diagram is not valid JSON: ${e.message}`); }
  if (Array.isArray(doc)) doc = { type: "excalidraw", elements: doc };
  if (!Array.isArray(doc.elements)) doc.elements = [];
  return doc;
}

/** Give every element an id (e.g. "arrow-3"), so each one can be changed later with patch_diagram. */
function assignIds(elements, taken = new Set()) {
  for (const e of elements) if (e && e.id) taken.add(e.id);
  for (const e of elements) {
    if (!e || typeof e !== "object" || e.id) continue;
    let n = 1;
    while (taken.has(`${e.type || "element"}-${n}`)) n++;
    e.id = `${e.type || "element"}-${n}`;
    taken.add(e.id);
  }
  return elements;
}

/** One line per element: what Claude needs to patch a diagram, at a fraction of the JSON's size. */
function summarize(doc) {
  const els = doc.elements.filter((e) => e && !e.isDeleted);
  const byId = new Map(els.map((e) => [e.id, e]));
  const labelOf = (e) => {
    if (!e) return "";
    if (e.label && e.label.text) return e.label.text;
    if (typeof e.label === "string") return e.label;
    const t = els.find((x) => x.type === "text" && x.containerId === e.id);
    if (t) return t.originalText || t.text;
    const l = els.find((x) => x.customData && x.customData.sawarniNoteOf === e.id && x.customData.sawarniIconLabel);
    return l ? l.originalText || l.text : "";
  };
  const name = (id) => { const e = byId.get(id); const l = e && labelOf(e); return l ? `${id} ("${short(l, 24)}")` : id; };
  const lines = [];
  const opts = [];
  for (const k of ["layout", "font", "arrows"]) if (doc[k] !== undefined) opts.push(`${k}: ${JSON.stringify(doc[k])}`);
  if (opts.length) lines.push(`options: ${opts.join(", ")}`);
  for (const e of els) {
    if (e.customData && (e.customData.sawarniPart || e.customData.sawarniIconLabel)) continue;
    if (e.type === "text" && e.containerId) continue;
    const r = (v) => Math.round(v || 0);
    const pos = Number.isFinite(e.x) && Number.isFinite(e.y) && !(e.type === "arrow" && (e.start || e.startBinding)) ? ` at ${r(e.x)},${r(e.y)}` : "";
    const size = e.width && e.height && e.type !== "text" && e.type !== "arrow" ? ` ${r(e.width)}x${r(e.height)}` : "";
    const style = [e.backgroundColor && e.backgroundColor !== "transparent" && !(e.customData && e.customData.sawarniIcon) ? `fill ${e.backgroundColor}` : "",
      e.strokeStyle && e.strokeStyle !== "solid" ? e.strokeStyle : "", e.link ? `link ${e.link}` : ""].filter(Boolean).join(", ");
    if (e.type === "arrow") {
      const s = endOf(e.start) || (e.startBinding && e.startBinding.elementId);
      const t = endOf(e.end) || (e.endBinding && e.endBinding.elementId);
      const l = labelOf(e);
      lines.push(`arrow ${e.id}: ${s ? name(s) : "(free)"} -> ${t ? name(t) : "(free)"}${l ? ` "${short(l)}"` : ""}${e.elbowed ? " elbow" : ""}${pos && !s && !t ? pos : ""}`);
    } else if (e.type === "text") {
      if (e.customData && e.customData.sawarniNoteOf) continue; // listed with its shape
      lines.push(`text ${e.id}: "${short(e.originalText || e.text)}"${pos}${e.fontSize ? ` size ${e.fontSize}` : ""}`);
    } else if (e.type === "frame") {
      const kids = e.children || els.filter((x) => x.frameId === e.id && !(x.customData && (x.customData.sawarniPart || x.customData.sawarniNoteOf)) && !x.containerId).map((x) => x.id);
      lines.push(`frame ${e.id}: "${short(e.name || "")}" contains ${kids.join(", ")}`);
    } else {
      const type = e.type === "icon" || (e.customData && e.customData.sawarniIcon) ? `icon(${e.icon || e.customData.sawarniIcon})` : e.type;
      const l = labelOf(e);
      const noteEl = els.find((x) => x.customData && x.customData.sawarniNoteOf === e.id && !x.customData.sawarniIconLabel);
      const note = e.note ? (typeof e.note === "string" ? e.note : e.note.text) : noteEl ? noteEl.originalText || noteEl.text : "";
      lines.push(`${type} ${e.id}: ${l ? `"${short(l)}"` : "(no label)"}${pos}${size}${style ? `, ${style}` : ""}${note ? `, note "${short(note, 40)}"` : ""}`);
    }
  }
  return lines.join("\n") || "(empty diagram)";
}

/** Turn a full Excalidraw element back into a skeleton (same id, same look), so Sawarni lays it out again. */
function toSkeleton(el, els) {
  const keep = ["id", "type", "x", "y", "width", "height", "angle", "strokeColor", "backgroundColor", "fillStyle", "strokeWidth",
    "strokeStyle", "roughness", "opacity", "roundness", "groupIds", "frameId", "link", "locked", "customData", "seed"];
  const s = {};
  for (const k of keep) if (el[k] !== undefined && el[k] !== null) s[k] = el[k];
  const textProps = (t) => {
    const o = { text: t.originalText || t.text, fontSize: t.fontSize, fontFamily: t.fontFamily, strokeColor: t.strokeColor, textAlign: t.textAlign, verticalAlign: t.verticalAlign };
    for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k];
    return o;
  };
  if (el.type === "text") {
    Object.assign(s, textProps(el));
    delete s.width; delete s.height;
  }
  const bound = els.find((t) => t.type === "text" && t.containerId === el.id);
  if (bound) s.label = textProps(bound);
  if (el.type === "arrow" || el.type === "line") {
    for (const k of ["startArrowhead", "endArrowhead"]) s[k] = el[k] === undefined ? null : el[k];
    const sb = el.startBinding && el.startBinding.elementId, eb = el.endBinding && el.endBinding.elementId;
    if (sb && eb && el.type === "arrow") {
      s.start = { id: sb }; s.end = { id: eb }; s.x = 0; s.y = 0;
      delete s.width; delete s.height;
      if (el.elbowed) s.elbowed = true;
      else if (el.points && el.points.length === 3 && el.roundness) s.curved = true;
      delete s.roundness;
    } else {
      s.points = el.points;
      if (sb) s.start = { id: sb };
      if (eb) s.end = { id: eb };
    }
  }
  return s;
}

/** Apply {add, update, delete} to a parsed diagram. Returns a list of what changed. */
function applyPatch(doc, { add = [], update = [], remove = [] }) {
  let els = doc.elements;
  const changes = [];
  const idOf = (e) => e && e.id;
  const find = (id) => els.find((e) => e.id === id && !e.isDeleted);
  const endIds = (a) => [endOf(a.start) || (a.startBinding && a.startBinding.elementId), endOf(a.end) || (a.endBinding && a.endBinding.elementId)];

  // ---- delete (with the label, note, icon parts and arrows that belong to it)
  if (remove.length) {
    const del = new Set();
    for (const id of remove) {
      if (!find(id)) throw new Error(`delete: no element with id "${id}". Use read_diagram with summary: true to see the ids.`);
      del.add(id);
    }
    for (let pass = 0; pass < 3; pass++) {
      for (const e of els) {
        if (del.has(e.id)) continue;
        if ((e.containerId && del.has(e.containerId)) || [...del].some((id) => own(e, id))) del.add(e.id);
        else if (e.type === "arrow" && endIds(e).some((id) => id && del.has(id))) del.add(e.id);
      }
    }
    els = els.filter((e) => !del.has(e.id));
    for (const e of els) {
      if (Array.isArray(e.children)) e.children = e.children.filter((c) => !del.has(c));
      if (Array.isArray(e.boundElements)) e.boundElements = e.boundElements.filter((b) => !del.has(b.id));
      if (e.frameId && del.has(e.frameId)) e.frameId = null;
    }
    changes.push(`deleted ${del.size} element(s): ${[...del].filter((id) => remove.includes(id)).join(", ")}${del.size > remove.length ? " (plus their labels, notes and arrows)" : ""}`);
  }

  // ---- update
  const replaceAt = (old, neu) => { els = els.map((e) => (e === old ? neu : e)); return neu; };
  const dropOwned = (id) => { els = els.filter((e) => !(e.containerId === id || own(e, id))); };
  for (const u of update) {
    if (!u || !u.id) throw new Error("update: every entry needs an id.");
    let el = find(u.id);
    if (!el) throw new Error(`update: no element with id "${u.id}". Use read_diagram with summary: true to see the ids.`);
    const geometry = ["x", "y", "width", "height"].some((k) => k in u);
    if (isFull(el)) {
      let sk;
      if (el.customData && el.customData.sawarniIcon) {
        // an icon: rebuild it from its box
        const lab = els.find((x) => x.customData && x.customData.sawarniNoteOf === el.id && x.customData.sawarniIconLabel);
        const part = els.find((x) => x.customData && x.customData.sawarniPart === el.id);
        sk = { type: "icon", icon: el.customData.sawarniIcon, id: el.id, x: el.x, y: el.y, width: el.width, height: el.height, link: el.link || undefined };
        if (part && part.strokeColor && part.strokeColor !== "transparent") sk.strokeColor = part.strokeColor;
        if (lab) sk.label = { text: lab.originalText || lab.text, fontSize: lab.fontSize };
        if (el.groupIds) sk.groupIds = el.groupIds.filter((g) => g !== `${el.id}__group`);
      } else {
        sk = toSkeleton(el, els);
        const note = els.find((x) => x.customData && x.customData.sawarniNoteOf === el.id && !x.customData.sawarniIconLabel);
        if (note) { sk.note = note.originalText || note.text; if (sk.groupIds) sk.groupIds = sk.groupIds.filter((g) => g !== `${el.id}__group`); }
      }
      dropOwned(el.id);
      el = replaceAt(el, sk);
      if (geometry) {
        // arrows attached to a moved shape are routed again
        for (const a of els.filter((e) => isFull(e) && e.type === "arrow" && endIds(e).includes(sk.id))) {
          const as = toSkeleton(a, els);
          dropOwned(a.id);
          replaceAt(a, as);
        }
      }
    }
    for (const [k, v] of Object.entries(u)) {
      if (k === "id") continue;
      if (v === null) { delete el[k]; continue; }
      if (k === "label" && typeof v === "object" && el.label && typeof el.label === "object") el.label = { ...el.label, ...v };
      else if ((k === "start" || k === "end") && typeof v === "string") el[k] = { id: v };
      else el[k] = v;
    }
    if (el.type === "arrow" && ("start" in u || "end" in u)) { delete el.startBinding; delete el.endBinding; el.x = 0; el.y = 0; delete el.points; }
    changes.push(`updated ${u.id}`);
  }

  // ---- add
  const added = [];
  add = assignIds(add.map((a) => (a && typeof a === "object" ? { ...a } : a)), new Set(els.map((e) => e.id)));
  for (const a of add) {
    if (!a || typeof a !== "object" || !a.type) throw new Error("add: every element needs a type.");
    if (a.id && els.some((e) => e.id === a.id)) throw new Error(`add: an element with id "${a.id}" already exists. Use update to change it.`);
    const el = { ...a };
    if (el.type === "arrow") {
      if (typeof el.start === "string") el.start = { id: el.start };
      if (typeof el.end === "string") el.end = { id: el.end };
      for (const end of [el.start, el.end]) if (end && end.id && !els.some((e) => e.id === end.id) && !add.some((x) => x.id === end.id)) throw new Error(`add: arrow ${el.id || ""} points at "${end.id}", which does not exist.`);
    }
    els.push(el);
    added.push(el.id || el.type);
  }
  if (added.length) changes.push(`added ${added.join(", ")}`);
  doc.elements = els;
  return changes;
}

// ---------------------------------------------------------------- tools
const FORMAT_HELP =
  "Content is Mermaid text (name ends in .mmd: flowchart, sequence, class, ER, state, mindmap, gantt, timeline become editable shapes) " +
  'or Excalidraw JSON (name ends in .excalidraw). For JSON write a short "skeleton": ' +
  '{"type":"excalidraw","layout":"LR","elements":[{"type":"rectangle","id":"api","label":"API","note":"Node 20"},' +
  '{"type":"icon","icon":"database","id":"db","label":"Postgres"},{"type":"arrow","start":"api","end":"db","label":"SQL"}]}. ' +
  "Shapes: rectangle, ellipse, diamond, text, icon, arrow, line, frame. Leave out x/y and \"layout\" places shapes automatically; " +
  "arrows connect by id and are routed for you (\"elbowed\": true for right angles around shapes). Call drawing_guide once for every option.";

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
    description: "Read a diagram's current content (Excalidraw JSON or Mermaid text), including the user's own edits. Read before changing a diagram the user may have edited. " +
      "summary: true returns one line per element (id, type, label, position) instead of the JSON: much smaller, and enough for patch_diagram.",
    inputSchema: { type: "object", properties: { name: { type: "string" }, summary: { type: "boolean", description: "One line per element instead of the full JSON (Excalidraw diagrams)" } }, required: ["name"] },
    annotations: { title: "Read diagram", readOnlyHint: true, openWorldHint: false },
    async run({ name, summary }) {
      await ensureServer();
      name = cleanName(name);
      const r = await http("GET", `/api/diagrams/${enc(name)}`);
      if (!r.ok) throw new Error(`No diagram called ${name}. Use list_diagrams to see the names.`);
      if (summary && !/\.mmd$/i.test(name)) return [text(summarize(parseDoc(r.data)))];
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
        preview: { type: "boolean", description: "Return the PNG preview (default true). false returns only the render report, which costs far fewer tokens." },
      },
      required: ["name", "content"],
    },
    annotations: { title: "Write diagram", readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async run({ name, content, open = true, preview = true }) {
      name = cleanName(name);
      if (typeof content !== "string") content = JSON.stringify(content);
      if (!/\.mmd$/i.test(name)) {
        // ids on every element, so any of them can be patched later
        try {
          const doc = JSON.parse(content);
          const list = Array.isArray(doc) ? doc : doc && doc.elements;
          if (Array.isArray(list) && list.some((e) => e && typeof e === "object" && !e.id)) { assignIds(list); content = JSON.stringify(doc, null, 1); }
        } catch { /* invalid JSON: the server reports it */ }
      }
      await ensureServer();
      if (open) await ensureWindow(name);
      const w = await http("PUT", `/api/diagrams/${enc(name)}${open ? "?open=1" : ""}`, content);
      if (!w.ok) throw new Error(`Sawarni refused the diagram: ${w.data}`);
      return report(name, { preview });
    },
  },
  {
    name: "patch_diagram",
    description:
      "Change part of an existing Excalidraw diagram without sending all of it again: add elements, update elements by id (only the fields you give change; " +
      "moving a shape re-routes its arrows), and delete elements by id (their labels, notes and arrows go too). The user's own edits are kept, and the previous " +
      "content goes to the version history. Get ids with read_diagram (summary: true). New shapes without x/y are placed next to what they connect to. " +
      "Returns the render report and a preview.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Diagram name, e.g. system-architecture.excalidraw" },
        add: { type: "array", items: { type: "object" }, description: "Skeleton elements to add (same format as write_diagram)" },
        update: { type: "array", items: { type: "object" }, description: 'Changes by id, e.g. {"id":"api","label":{"text":"API v2"},"backgroundColor":"#ffc9c9"} - null removes a field' },
        delete: { type: "array", items: { type: "string" }, description: "Ids of elements to delete" },
        open: { type: "boolean", description: "Show it in the Sawarni window (default true)" },
        preview: { type: "boolean", description: "Return the PNG preview (default true)" },
      },
      required: ["name"],
    },
    annotations: { title: "Patch diagram", readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    async run({ name, add = [], update = [], delete: remove = [], open = true, preview = true }) {
      name = cleanName(name);
      if (/\.mmd$/i.test(name)) throw new Error("Mermaid diagrams can't be patched: change the Mermaid text with write_diagram.");
      for (const [k, v] of [["add", add], ["update", update], ["delete", remove]]) if (!Array.isArray(v)) throw new Error(`${k} must be a list.`);
      if (!add.length && !update.length && !remove.length) throw new Error("Nothing to change: give add, update or delete.");
      await ensureServer();
      const r = await http("GET", `/api/diagrams/${enc(name)}`);
      if (!r.ok) throw new Error(`No diagram called ${name}. Use list_diagrams to see the names, or write_diagram to create it.`);
      const doc = parseDoc(r.data);
      const changes = applyPatch(doc, { add, update, remove });
      if (open) await ensureWindow(name);
      const w = await http("PUT", `/api/diagrams/${enc(name)}${open ? "?open=1" : ""}`, JSON.stringify(doc, null, 1));
      if (!w.ok) throw new Error(`Sawarni refused the diagram: ${w.data}`);
      const out = await report(name, { preview });
      out[0] = text(changes.join("\n") + "\n" + out[0].text);
      return out;
    },
  },
  {
    name: "export_diagram",
    description:
      "Save a diagram as a PNG or SVG image file, e.g. to put it in a README or docs folder. Without path, it goes to the exports folder next to the drawings.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Diagram name" },
        format: { type: "string", enum: ["png", "svg"], description: "Image format (default png)" },
        path: { type: "string", description: "File or folder to save to. Use an absolute path (relative paths are resolved against the folder Claude was started in)." },
        dark: { type: "boolean", description: "Dark theme" },
        transparent: { type: "boolean", description: "No background" },
        scale: { type: "number", description: "PNG scale 1-4 (default 2)" },
      },
      required: ["name"],
    },
    annotations: { title: "Export diagram", readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    async run({ name, format = "png", path: out, dark = false, transparent = false, scale = 2 }) {
      name = cleanName(name);
      format = format === "svg" ? "svg" : "png";
      const st = await ensureWindow();
      if (!st.browserTabsOpen) throw new Error("No Sawarni window is open, so the image can't be rendered. Call open_sawarni first.");
      if (!(await http("GET", `/api/diagrams/${enc(name)}`)).ok) throw new Error(`No diagram called ${name}.`);
      const r = await fetch(`${BASE}/api/diagrams/${enc(name)}/export`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format, dark, background: !transparent, scale }),
      });
      if (!r.ok) throw new Error(`Export failed: ${await r.text()}`);
      const data = Buffer.from(await r.arrayBuffer());
      const fileName = name.replace(/\.(excalidraw|mmd|json)$/i, "") + "." + format;
      let target = out ? path.resolve(String(out)) : path.join(st.diagramsDir, "exports", fileName);
      const isDir = out && ((fs.existsSync(target) && fs.statSync(target).isDirectory()) || /[\\/]$/.test(String(out)) || !path.extname(target));
      if (isDir) target = path.join(target, fileName);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, data);
      return [text(`Saved ${target} (${format.toUpperCase()}, ${Math.round(data.length / 1024)} KB).`)];
    },
  },
  {
    name: "get_preview",
    description: "Get the render report and a PNG preview of a diagram as it looks now in Sawarni.",
    inputSchema: { type: "object", properties: { name: { type: "string" }, preview: { type: "boolean", description: "Include the PNG (default true); false returns only the report" } }, required: ["name"] },
    annotations: { title: "Preview diagram", readOnlyHint: true, openWorldHint: false },
    async run({ name, preview = true }) {
      name = cleanName(name);
      await ensureServer();
      if (!(await http("GET", `/api/diagrams/${enc(name)}`)).ok) throw new Error(`No diagram called ${name}.`);
      return report(name, { preview, waitMs: 8000 });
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
  "and fix what the report or the image shows. To change an existing diagram, read_diagram it (summary: true) and use patch_diagram, which keeps the user's edits. " +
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
