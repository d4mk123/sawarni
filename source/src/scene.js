// Turning files into scenes, and scenes into previews + feedback for Claude Code.
import {
  convertToExcalidrawElements,
  restoreElements,
  exportToBlob,
} from "@excalidraw/excalidraw";

export const CLIENT_ID =
  (globalThis.crypto && crypto.randomUUID && crypto.randomUUID()) || String(Math.random()).slice(2);

export const ext = (name) => (name.match(/\.[^.]+$/) || [""])[0].toLowerCase();
export const baseName = (name) => name.replace(/\.[^.]+$/, "");

export const api = {
  list: () => fetch("/api/diagrams").then((r) => r.json()),
  read: (name) =>
    fetch(`/api/diagrams/${encodeURIComponent(name)}`).then((r) => {
      if (!r.ok) throw new Error(`Could not load ${name} (${r.status})`);
      return r.text();
    }),
  write: (name, body) =>
    fetch(`/api/diagrams/${encodeURIComponent(name)}`, {
      method: "PUT",
      headers: { "X-Studio-Client": CLIENT_ID, "Content-Type": "application/json" },
      body,
    }).then((r) => r.json()),
  rename: (from, to) =>
    fetch(`/api/diagrams/${encodeURIComponent(from)}/rename`, {
      method: "POST",
      headers: { "X-Studio-Client": CLIENT_ID },
      body: JSON.stringify({ to }),
    }).then((r) => r.json()),
  trash: (name) => fetch(`/api/diagrams/${encodeURIComponent(name)}`, { method: "DELETE" }).then((r) => r.json()),
  putPreview: (name, blob) => fetch(`/api/diagrams/${encodeURIComponent(name)}/preview.png`, { method: "PUT", body: blob }),
  putStatus: (name, status) =>
    fetch(`/api/diagrams/${encodeURIComponent(name)}/status`, { method: "PUT", body: JSON.stringify(status) }),
  // version history
  history: (name) => fetch(`/api/diagrams/${encodeURIComponent(name)}/history`).then((r) => r.json()),
  saveVersion: (name) => fetch(`/api/diagrams/${encodeURIComponent(name)}/history`, { method: "POST" }).then((r) => r.json()),
  readVersion: (name, id) =>
    fetch(`/api/diagrams/${encodeURIComponent(name)}/history/${encodeURIComponent(id)}`).then((r) => {
      if (!r.ok) throw new Error(`Could not load this version (${r.status})`);
      return r.text();
    }),
  restoreVersion: (name, id) =>
    fetch(`/api/diagrams/${encodeURIComponent(name)}/history/${encodeURIComponent(id)}/restore`, { method: "POST" }).then((r) => r.json()),
};

/** Render an old version of a diagram to a PNG object URL (for the history panel). */
export async function versionImage(name, id) {
  const scene = await sceneFromText(name, await api.readVersion(name, id));
  const elements = scene.elements.filter((e) => !e.isDeleted);
  if (!elements.length) return { url: null, count: 0 };
  const blob = await exportToBlob({
    elements,
    files: scene.files || {},
    mimeType: "image/png",
    exportPadding: 16,
    appState: { exportBackground: true, viewBackgroundColor: scene.background || "#ffffff", exportWithDarkMode: false, exportScale: 1 },
  });
  return { url: URL.createObjectURL(blob), count: elements.length };
}

export const EMPTY_SCENE = () =>
  JSON.stringify(
    { type: "excalidraw", version: 2, source: "excalidraw-studio", elements: [], appState: { viewBackgroundColor: "#ffffff" }, files: {} },
    null,
    2,
  );

// A "skeleton" element is the short form Claude Code can write: {type, x, y, width, height, label:{text}, start:{id}, end:{id}}.
const isFullElement = (el) => el && typeof el.seed === "number" && typeof el.version === "number" && typeof el.versionNonce === "number";

let mermaidLib = null;
async function mermaidToElements(text) {
  if (!mermaidLib) mermaidLib = await import("@excalidraw/mermaid-to-excalidraw");
  const { elements, files } = await mermaidLib.parseMermaidToExcalidraw(text, { themeVariables: { fontSize: "16px" } });
  return { elements: convertToExcalidrawElements(elements, { regenerateIds: true }), files: files || {} };
}

/** Parse any supported file into {elements, files, background, kind, warnings}. Throws with a readable message. */
export async function sceneFromText(name, text) {
  const warnings = [];
  if (ext(name) === ".mmd") {
    try {
      const { elements, files } = await mermaidToElements(text);
      return { elements, files, background: "#ffffff", kind: "mermaid", warnings };
    } catch (e) {
      throw new Error(`Mermaid could not be parsed: ${e.message || e}`);
    }
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    throw new Error(`File is not valid JSON: ${e.message}`);
  }
  if (Array.isArray(data)) data = { elements: data };
  let elements = Array.isArray(data.elements) ? data.elements : [];
  let kind = "excalidraw";
  if (elements.some((el) => !isFullElement(el))) {
    kind = "skeleton";
    const full = elements.filter(isFullElement);
    const skeleton = elements.filter((el) => !isFullElement(el));
    try {
      elements = [...full, ...convertToExcalidrawElements(skeleton, { regenerateIds: false })];
    } catch (e) {
      throw new Error(`Skeleton elements could not be converted: ${e.message || e}`);
    }
  }
  if (kind === "skeleton") elements = routeArrows(elements);
  elements = restoreElements(elements, null, { refreshDimensions: false, repairBindings: true });
  return {
    elements,
    files: data.files || {},
    background: (data.appState && data.appState.viewBackgroundColor) || "#ffffff",
    kind,
    warnings,
  };
}

// Point straight, connected arrows exactly from the edge of one shape to the edge of the other,
// so Claude Code only has to say "from A to B" and never compute coordinates.
const GAP = 6;
function edgePoint(el, toward) {
  const cx = el.x + el.width / 2, cy = el.y + el.height / 2;
  const dx = toward.x - cx, dy = toward.y - cy;
  if (!dx && !dy) return { x: cx, y: cy };
  const hw = el.width / 2 + GAP, hh = el.height / 2 + GAP;
  let t;
  if (el.type === "ellipse") t = 1 / Math.sqrt((dx * dx) / (hw * hw) + (dy * dy) / (hh * hh));
  else if (el.type === "diamond") t = 1 / (Math.abs(dx) / hw + Math.abs(dy) / hh);
  else t = Math.min(dx ? hw / Math.abs(dx) : Infinity, dy ? hh / Math.abs(dy) : Infinity);
  return { x: cx + dx * t, y: cy + dy * t };
}
function routeArrows(elements) {
  const byId = new Map(elements.map((e) => [e.id, e]));
  const out = elements.map((e) => ({ ...e }));
  for (const a of out) {
    if (a.type !== "arrow" || !a.startBinding || !a.endBinding || (a.points && a.points.length > 2)) continue;
    const s = byId.get(a.startBinding.elementId), t = byId.get(a.endBinding.elementId);
    if (!s || !t || s === t) continue;
    const sc = { x: s.x + s.width / 2, y: s.y + s.height / 2 }, tc = { x: t.x + t.width / 2, y: t.y + t.height / 2 };
    const p1 = edgePoint(s, tc), p2 = edgePoint(t, sc);
    a.x = p1.x; a.y = p1.y;
    a.points = [[0, 0], [p2.x - p1.x, p2.y - p1.y]];
    a.width = Math.abs(p2.x - p1.x); a.height = Math.abs(p2.y - p1.y);
    const label = out.find((e) => e.type === "text" && e.containerId === a.id);
    if (label) { label.x = (p1.x + p2.x) / 2 - label.width / 2; label.y = (p1.y + p2.y) / 2 - label.height / 2; }
  }
  // Frames: an arrow only belongs to a frame if both of its ends are inside it; then fit the frame to its children.
  const outById = new Map(out.map((e) => [e.id, e]));
  for (const f of out.filter((e) => e.type === "frame")) {
    for (const a of out.filter((e) => e.frameId === f.id && e.type === "arrow")) {
      const s = a.startBinding && outById.get(a.startBinding.elementId), t = a.endBinding && outById.get(a.endBinding.elementId);
      if ((s && s.frameId !== f.id) || (t && t.frameId !== f.id)) {
        a.frameId = null;
        for (const l of out.filter((e) => e.containerId === a.id)) l.frameId = null;
      }
    }
    const kids = out.filter((e) => e.frameId === f.id);
    if (!kids.length) continue;
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (const k of kids) {
      x1 = Math.min(x1, k.x); y1 = Math.min(y1, k.y);
      x2 = Math.max(x2, k.x + Math.abs(k.width || 0)); y2 = Math.max(y2, k.y + Math.abs(k.height || 0));
    }
    const PAD = 30;
    Object.assign(f, { x: x1 - PAD, y: y1 - PAD, width: x2 - x1 + PAD * 2, height: y2 - y1 + PAD * 2 });
  }
  return out;
}

// ---------- feedback for Claude Code ----------
const SHAPES = new Set(["rectangle", "ellipse", "diamond", "image", "embeddable", "iframe"]);
function labelOf(el, byContainer) {
  const t = byContainer.get(el.id);
  return (t && t.text && JSON.stringify(t.text.slice(0, 40))) || `${el.type}#${el.id.slice(0, 8)}`;
}
function boxesOverlap(a, b) {
  const pad = 2;
  const ix = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const iy = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  if (ix <= pad || iy <= pad) return false;
  const contains = (o, i) => i.x >= o.x && i.y >= o.y && i.x + i.width <= o.x + o.width && i.y + i.height <= o.y + o.height;
  return !contains(a, b) && !contains(b, a);
}

export function analyse(elements) {
  const live = elements.filter((e) => !e.isDeleted);
  const byContainer = new Map(live.filter((e) => e.type === "text" && e.containerId).map((t) => [t.containerId, t]));
  const counts = {};
  for (const e of live) counts[e.type] = (counts[e.type] || 0) + 1;
  const warnings = [];
  const shapes = live.filter((e) => SHAPES.has(e.type) && !e.frameId);
  for (let i = 0; i < shapes.length && warnings.length < 20; i++)
    for (let j = i + 1; j < shapes.length && warnings.length < 20; j++)
      if (boxesOverlap(shapes[i], shapes[j]))
        warnings.push(`Shapes overlap: ${labelOf(shapes[i], byContainer)} and ${labelOf(shapes[j], byContainer)}`);
  for (const a of live.filter((e) => e.type === "arrow")) {
    if (warnings.length >= 30) break;
    if (!a.startBinding || !a.endBinding)
      warnings.push(`Arrow ${a.id.slice(0, 8)} is not connected at ${!a.startBinding && !a.endBinding ? "either end" : !a.startBinding ? "its start" : "its end"}`);
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const e of live) {
    minX = Math.min(minX, e.x); minY = Math.min(minY, e.y);
    maxX = Math.max(maxX, e.x + Math.abs(e.width || 0)); maxY = Math.max(maxY, e.y + Math.abs(e.height || 0));
  }
  return {
    elementCount: live.length,
    counts,
    bounds: live.length ? { x: Math.round(minX), y: Math.round(minY), width: Math.round(maxX - minX), height: Math.round(maxY - minY) } : null,
    texts: live.filter((e) => e.type === "text").slice(0, 60).map((t) => t.text),
    warnings,
  };
}

/** Render a PNG preview + status file for `name` so Claude Code can check its work. */
export async function renderPreview(name, scene) {
  const elements = scene.elements.filter((e) => !e.isDeleted);
  const info = analyse(elements);
  // Mermaid arrows (e.g. sequence-diagram messages) end on lifelines, not shapes: "not connected" is expected there.
  if (scene.kind === "mermaid") info.warnings = info.warnings.filter((w) => !w.startsWith("Arrow "));
  if (!elements.length) {
    await api.putStatus(name, { ok: true, kind: scene.kind, ...info, note: "Diagram is empty" });
    return;
  }
  const big = info.bounds && Math.max(info.bounds.width, info.bounds.height) > 2000;
  const blob = await exportToBlob({
    elements,
    files: scene.files || {},
    mimeType: "image/png",
    exportPadding: 24,
    appState: { exportBackground: true, viewBackgroundColor: scene.background || "#ffffff", exportWithDarkMode: false, exportScale: big ? 1 : 2 },
  });
  await api.putPreview(name, blob);
  await api.putStatus(name, { ok: true, kind: scene.kind, ...info, warnings: [...(scene.warnings || []), ...info.warnings] });
}

export async function renderPreviewFor(name) {
  try {
    const scene = await sceneFromText(name, await api.read(name));
    await renderPreview(name, scene);
    return null;
  } catch (e) {
    await api.putStatus(name, { ok: false, error: String(e.message || e) });
    return e;
  }
}

export function uniqueName(wanted, existing) {
  const names = new Set(existing.map((f) => f.name.toLowerCase()));
  const e = ext(wanted) || ".excalidraw";
  const b = baseName(wanted) || "Untitled";
  if (!names.has((b + e).toLowerCase())) return b + e;
  for (let i = 2; ; i++) if (!names.has(`${b} ${i}${e}`.toLowerCase())) return `${b} ${i}${e}`;
}

export function timeAgo(ms) {
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  if (s < 86400 * 7) return `${Math.round(s / 86400)} d ago`;
  return new Date(ms).toLocaleDateString();
}
