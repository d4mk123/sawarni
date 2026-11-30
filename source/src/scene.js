// Turning files into scenes, and scenes into previews + feedback for Claude Code.
import {
  convertToExcalidrawElements,
  restoreElements,
  exportToBlob,
  exportToSvg,
} from "@excalidraw/excalidraw";
import { prepareSkeleton, finishSkeleton, isMindmap, mindmapToSkeleton, segHitsRect } from "./skeleton.js";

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
  let data, mindmap = false;
  if (ext(name) === ".mmd") {
    if (!isMindmap(text)) {
      try {
        const { elements, files } = await mermaidToElements(text);
        return { elements, files, background: "#ffffff", kind: "mermaid", warnings };
      } catch (e) {
        throw new Error(`Mermaid could not be parsed: ${e.message || e}`);
      }
    }
    try {
      data = mindmapToSkeleton(text); // mind maps are drawn by Sawarni itself (editable shapes)
      mindmap = true;
    } catch (e) {
      throw new Error(`Mermaid mind map could not be parsed: ${e.message || e}`);
    }
  } else {
    try {
      data = JSON.parse(text);
    } catch (e) {
      throw new Error(`File is not valid JSON: ${e.message}`);
    }
  }
  if (Array.isArray(data)) data = { elements: data };
  let elements = Array.isArray(data.elements) ? data.elements : [];
  let kind = ext(name) === ".mmd" ? "mermaid" : "excalidraw";
  if (elements.some((el) => !isFullElement(el))) {
    if (kind !== "mermaid") kind = "skeleton";
    const full = elements.filter(isFullElement);
    const skeleton = elements.filter((el) => !isFullElement(el));
    try {
      const prep = prepareSkeleton(data, skeleton, full);
      warnings.push(...prep.warnings);
      elements = finishSkeleton([...full, ...convertToExcalidrawElements(prep.skeleton, { regenerateIds: false })], prep);
    } catch (e) {
      throw new Error(`Skeleton elements could not be converted: ${e.message || e}`);
    }
  }
  elements = restoreElements(elements, null, { refreshDimensions: false, repairBindings: true });
  return {
    elements,
    files: data.files || {},
    background: (data.appState && data.appState.viewBackgroundColor) || "#ffffff",
    kind,
    mindmap,
    warnings,
  };
}

// ---------- feedback for Claude Code ----------
const SHAPES = new Set(["rectangle", "ellipse", "diamond", "image", "embeddable", "iframe"]);
const isPart = (e) => !!(e.customData && e.customData.sawarniPart);
function labelOf(el, byContainer) {
  const t = byContainer.get(el.id);
  if (t && t.text) return JSON.stringify(t.text.replace(/\s+/g, " ").slice(0, 40));
  if (el.type === "text") return `text ${JSON.stringify(el.text.replace(/\s+/g, " ").slice(0, 40))}`;
  if (el.customData && el.customData.sawarniIcon) return `${el.customData.sawarniIcon} icon "${el.id}"`;
  return `${el.type} "${el.id.length > 20 ? el.id.slice(0, 8) : el.id}"`;
}
function boxesOverlap(a, b) {
  const pad = 2;
  const ix = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const iy = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  if (ix <= pad || iy <= pad) return false;
  const contains = (o, i) => i.x >= o.x && i.y >= o.y && i.x + i.width <= o.x + o.width && i.y + i.height <= o.y + o.height;
  return !contains(a, b) && !contains(b, a);
}
const inside = (o, i) => i.x >= o.x - 1 && i.y >= o.y - 1 && i.x + i.width <= o.x + o.width + 1 && i.y + i.height <= o.y + o.height + 1;

export function analyse(elements, { arrows = true, texts: checkTexts = true } = {}) {
  const live = elements.filter((e) => !e.isDeleted);
  const byId = new Map(live.map((e) => [e.id, e]));
  const byContainer = new Map(live.filter((e) => e.type === "text" && e.containerId).map((t) => [t.containerId, t]));
  const counts = {};
  for (const e of live) if (!isPart(e)) counts[e.type] = (counts[e.type] || 0) + 1;
  const icons = live.filter((e) => e.customData && e.customData.sawarniIcon).length;
  if (icons) { counts.icon = icons; if (counts.rectangle) counts.rectangle -= icons; if (!counts.rectangle) delete counts.rectangle; }
  const warnings = [];
  const MAX = 30;
  const add = (w) => { if (warnings.length < MAX && !warnings.includes(w)) warnings.push(w); };
  const shapes = live.filter((e) => SHAPES.has(e.type) && !isPart(e));
  const texts = checkTexts ? live.filter((e) => e.type === "text" && !e.containerId && !isPart(e) && e.text.trim()) : [];
  const boxes = [...shapes, ...texts];
  // shapes or texts that partly cover each other (a text fully inside a shape is fine: that is a hand-placed label)
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++)
      if (boxesOverlap(boxes[i], boxes[j]))
        add(`${boxes[i].type === "text" || boxes[j].type === "text" ? "Text overlaps" : "Shapes overlap"}: ${labelOf(boxes[i], byContainer)} and ${labelOf(boxes[j], byContainer)}`);
  const arrowName = (a) => {
    const l = byContainer.get(a.id);
    if (l && l.text) return `Arrow ${JSON.stringify(l.text.replace(/\s+/g, " ").slice(0, 30))}`;
    const s = a.startBinding && byId.get(a.startBinding.elementId), t = a.endBinding && byId.get(a.endBinding.elementId);
    if (s && t) return `Arrow ${labelOf(s, byContainer)} → ${labelOf(t, byContainer)}`;
    return `Arrow "${a.id.length > 20 ? a.id.slice(0, 8) : a.id}"`;
  };
  for (const a of live.filter((e) => e.type === "arrow")) {
    if (!a.startBinding || !a.endBinding) {
      if (arrows) add(`${arrowName(a)} is not connected at ${!a.startBinding && !a.endBinding ? "either end" : !a.startBinding ? "its start" : "its end"}`);
      continue;
    }
    if (!arrows || !a.points || a.points.length < 2) continue;
    const s = byId.get(a.startBinding.elementId), t = byId.get(a.endBinding.elementId);
    const pts = a.points.map(([x, y]) => ({ x: a.x + x, y: a.y + y }));
    // what the arrow runs through (not its own ends, not a zone/frame around one of its ends)
    for (const o of boxes) {
      if (o === s || o === t || (s && inside(o, s)) || (t && inside(o, t))) continue;
      if (o.groupIds && o.groupIds.length && [s, t].some((e) => e && e.groupIds && e.groupIds.includes(o.groupIds[o.groupIds.length - 1])) && o.type !== "text") continue;
      for (let i = 0; i < pts.length - 1; i++) {
        if (segHitsRect(pts[i], pts[i + 1], o, 3)) { add(`${arrowName(a)} crosses ${labelOf(o, byContainer)}`); break; }
      }
    }
    // labels that don't fit on their arrow or sit on something else
    const label = byContainer.get(a.id);
    if (label && label.text.trim()) {
      let len = 0;
      for (let i = 0; i < pts.length - 1; i++) len = Math.max(len, Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y));
      if (pts.length === 2 && label.width > len - 8) add(`${arrowName(a)}: the label is longer than the arrow (${Math.round(label.width)}px label, ${Math.round(len)}px arrow). Move the shapes apart or shorten the label.`);
      for (const o of boxes) if (o !== s && o !== t && boxesOverlap(label, o) && !inside(o, label)) add(`${arrowName(a)}: its label overlaps ${labelOf(o, byContainer)}`);
    }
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
  // Mermaid lays itself out (sequence messages end on lifelines, not shapes): only check shapes there.
  const mermaid = scene.kind === "mermaid" && !scene.mindmap;
  const info = analyse(elements, mermaid ? { arrows: false, texts: false } : {});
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

/** Export a diagram as PNG or SVG (for export_diagram). Returns a Blob. */
export async function exportDiagram(name, { format = "png", dark = false, background = true, scale = 2, padding = 24 } = {}) {
  const scene = await sceneFromText(name, await api.read(name));
  const elements = scene.elements.filter((e) => !e.isDeleted);
  if (!elements.length) throw new Error(`${name} is empty`);
  const appState = {
    exportBackground: background !== false, viewBackgroundColor: scene.background || "#ffffff",
    exportWithDarkMode: !!dark, exportScale: Math.max(1, Math.min(4, Number(scale) || 2)), exportEmbedScene: false,
  };
  if (format === "svg") {
    const svg = await exportToSvg({ elements, files: scene.files || {}, appState, exportPadding: padding });
    return new Blob([svg.outerHTML], { type: "image/svg+xml" });
  }
  return exportToBlob({ elements, files: scene.files || {}, mimeType: "image/png", exportPadding: padding, appState });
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
