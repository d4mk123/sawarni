// Skeleton engine: turns the short JSON Claude writes into Excalidraw elements.
//
//  prepareSkeleton()  before Excalidraw's converter: fonts, groups, notes, icons, automatic layout,
//                     and arrow ends taken out (we bind and route arrows ourselves).
//  finishSkeleton()   after it: notes placed, arrows bound and routed (straight, elbow or curved),
//                     labels centred on their arrows, frames fitted, bindings repaired.
import dagre from "@dagrejs/dagre";

export const FONTS = { hand: 5, handwritten: 5, normal: 6, sans: 6, code: 8, mono: 8 };
const ARROWHEADS = new Set([
  "arrow", "bar", "dot", "circle", "circle_outline", "triangle", "triangle_outline",
  "diamond", "diamond_outline", "crowfoot_one", "crowfoot_many", "crowfoot_one_or_many",
]);
const NODE_TYPES = new Set(["rectangle", "ellipse", "diamond", "icon"]);
const DEFAULT_SIZE = { rectangle: [200, 80], ellipse: [200, 90], diamond: [180, 110], icon: [80, 80] };
const GAP = 6; // distance between an arrow end and the shape it points at
const STUB = 24; // first/last straight piece of an elbow arrow
const NOTE_COLOR = "#495057";

const num = (v) => typeof v === "number" && Number.isFinite(v);
const clone = (o) => JSON.parse(JSON.stringify(o));

// ---------------------------------------------------------------- text size estimates (layout only)
function estimateText(text, fontSize = 20) {
  const lines = String(text || "").split("\n");
  const longest = Math.max(1, ...lines.map((l) => l.length));
  return { width: Math.ceil(longest * fontSize * 0.58) + 8, height: Math.ceil(lines.length * fontSize * 1.25) + 4 };
}

// ---------------------------------------------------------------- icons
// Each icon is drawn from plain Excalidraw shapes in a unit box (0..1), so it stays editable and offline.
// [type, x, y, w, h, extra] for shapes; ["line", points, extra] for lines (closed lines are filled).
const ICONS = {
  database: { fill: "#ffec99", parts: [
    ["ellipse", 0, 0.72, 1, 0.28, { fill: true }],
    ["rectangle", 0, 0.14, 1, 0.72, { fill: true, noStroke: true }],
    ["line", [[0, 0.14], [0, 0.86]]],
    ["line", [[1, 0.14], [1, 0.86]]],
    ["ellipse", 0, 0, 1, 0.28, { fill: true }],
  ] },
  user: { fill: "#d0bfff", parts: [
    ["ellipse", 0.3, 0, 0.4, 0.4, { fill: true }],
    ["rectangle", 0.1, 0.46, 0.8, 0.54, { fill: true, round: true }],
  ] },
  users: { fill: "#d0bfff", parts: [
    ["ellipse", 0.5, 0.05, 0.3, 0.3, { fill: true }],
    ["rectangle", 0.4, 0.4, 0.6, 0.45, { fill: true, round: true }],
    ["ellipse", 0.15, 0.15, 0.32, 0.32, { fill: true }],
    ["rectangle", 0, 0.52, 0.64, 0.48, { fill: true, round: true }],
  ] },
  cloud: { fill: "#a5d8ff", parts: [
    ["line", [[0.22, 0.85], [0.06, 0.74], [0.08, 0.52], [0.24, 0.44], [0.3, 0.24], [0.5, 0.14], [0.68, 0.24],
      [0.76, 0.38], [0.94, 0.48], [0.96, 0.7], [0.8, 0.85], [0.22, 0.85]], { fill: true, curved: true }],
  ] },
  server: { fill: "#b2f2bb", parts: [
    ["rectangle", 0, 0, 1, 0.3, { fill: true }],
    ["rectangle", 0, 0.35, 1, 0.3, { fill: true }],
    ["rectangle", 0, 0.7, 1, 0.3, { fill: true }],
    ["ellipse", 0.8, 0.1, 0.09, 0.1, { solid: true }],
    ["ellipse", 0.8, 0.45, 0.09, 0.1, { solid: true }],
    ["ellipse", 0.8, 0.8, 0.09, 0.1, { solid: true }],
    ["line", [[0.1, 0.15], [0.5, 0.15]]],
    ["line", [[0.1, 0.5], [0.5, 0.5]]],
    ["line", [[0.1, 0.85], [0.5, 0.85]]],
  ] },
  browser: { fill: "#a5d8ff", parts: [
    ["rectangle", 0, 0.05, 1, 0.9, { fill: true, round: true }],
    ["line", [[0, 0.27], [1, 0.27]]],
    ["ellipse", 0.07, 0.12, 0.07, 0.08, { solid: true }],
    ["ellipse", 0.17, 0.12, 0.07, 0.08, { solid: true }],
    ["ellipse", 0.27, 0.12, 0.07, 0.08, { solid: true }],
  ] },
  mobile: { fill: "#a5d8ff", parts: [
    ["rectangle", 0.25, 0, 0.5, 1, { fill: true, round: true }],
    ["line", [[0.42, 0.88], [0.58, 0.88]]],
  ] },
  document: { fill: "#ffffff", parts: [
    ["line", [[0.12, 0], [0.62, 0], [0.88, 0.26], [0.88, 1], [0.12, 1], [0.12, 0]], { fill: true }],
    ["line", [[0.62, 0], [0.62, 0.26], [0.88, 0.26]]],
    ["line", [[0.25, 0.45], [0.75, 0.45]]],
    ["line", [[0.25, 0.6], [0.75, 0.6]]],
    ["line", [[0.25, 0.75], [0.6, 0.75]]],
  ] },
  folder: { fill: "#ffd8a8", parts: [
    ["line", [[0, 0.12], [0.38, 0.12], [0.48, 0.26], [1, 0.26], [1, 0.92], [0, 0.92], [0, 0.12]], { fill: true }],
  ] },
  queue: { fill: "#ffd8a8", parts: [
    ["rectangle", 0, 0.25, 1, 0.5, { fill: true }],
    ["line", [[0.25, 0.25], [0.25, 0.75]]],
    ["line", [[0.5, 0.25], [0.5, 0.75]]],
    ["line", [[0.75, 0.25], [0.75, 0.75]]],
  ] },
  lock: { fill: "#ffc9c9", parts: [
    ["line", [[0.3, 0.46], [0.3, 0.24], [0.5, 0.06], [0.7, 0.24], [0.7, 0.46]], { curved: true }],
    ["rectangle", 0.12, 0.44, 0.76, 0.56, { fill: true, round: true }],
    ["ellipse", 0.45, 0.62, 0.1, 0.12, { solid: true }],
  ] },
  globe: { fill: "#c3fae8", parts: [
    ["ellipse", 0, 0, 1, 1, { fill: true }],
    ["ellipse", 0.3, 0, 0.4, 1],
    ["line", [[0, 0.5], [1, 0.5]]],
    ["line", [[0.08, 0.27], [0.92, 0.27]]],
    ["line", [[0.08, 0.73], [0.92, 0.73]]],
  ] },
  mail: { fill: "#fff3bf", parts: [
    ["rectangle", 0, 0.15, 1, 0.7, { fill: true }],
    ["line", [[0, 0.15], [0.5, 0.55], [1, 0.15]]],
  ] },
  bolt: { fill: "#ffec99", parts: [
    ["line", [[0.6, 0], [0.18, 0.56], [0.48, 0.56], [0.38, 1], [0.82, 0.4], [0.52, 0.4], [0.6, 0]], { fill: true }],
  ] },
  clock: { fill: "#e9ecef", parts: [
    ["ellipse", 0, 0, 1, 1, { fill: true }],
    ["line", [[0.5, 0.18], [0.5, 0.5], [0.74, 0.62]]],
  ] },
  gear: { fill: "#e9ecef", parts: [
    ["line", gearPoints(), { fill: true }],
    ["ellipse", 0.36, 0.36, 0.28, 0.28, { fill: true, white: true }],
  ] },
  code: { fill: "#e9ecef", parts: [
    ["rectangle", 0, 0.1, 1, 0.8, { fill: true, round: true }],
    ["line", [[0.34, 0.32], [0.2, 0.5], [0.34, 0.68]]],
    ["line", [[0.66, 0.32], [0.8, 0.5], [0.66, 0.68]]],
    ["line", [[0.56, 0.28], [0.44, 0.72]]],
  ] },
  key: { fill: "#ffec99", parts: [
    ["ellipse", 0, 0.3, 0.4, 0.4, { fill: true }],
    ["line", [[0.4, 0.5], [1, 0.5], [1, 0.66]]],
    ["line", [[0.8, 0.5], [0.8, 0.64]]],
  ] },
  chart: { fill: "#b2f2bb", parts: [
    ["line", [[0, 0], [0, 1], [1, 1]]],
    ["rectangle", 0.12, 0.55, 0.2, 0.42, { fill: true }],
    ["rectangle", 0.42, 0.3, 0.2, 0.67, { fill: true }],
    ["rectangle", 0.72, 0.1, 0.2, 0.87, { fill: true }],
  ] },
};
function gearPoints() {
  const pts = [];
  const teeth = 8;
  for (let i = 0; i < teeth * 2; i++) {
    const r = i % 2 ? 0.36 : 0.5;
    for (const d of [-0.12, 0.12]) {
      const a = ((i + 0.5 + d) / (teeth * 2)) * Math.PI * 2;
      pts.push([0.5 + r * Math.cos(a), 0.5 + r * Math.sin(a)]);
    }
  }
  pts.push(pts[0]);
  return pts;
}
export const ICON_NAMES = Object.keys(ICONS);

function expandIcon(el, warnings) {
  const def = ICONS[String(el.icon || "").toLowerCase()];
  const id = el.id;
  const gid = `${id}__group`;
  const groupIds = [...(el.groupIds || []), gid];
  const { x, y, width: w, height: h } = el;
  const stroke = el.strokeColor || "#1e1e1e";
  const fill = el.backgroundColor || (def && def.fill) || "#e9ecef";
  const base = { strokeColor: stroke, strokeWidth: el.strokeWidth || 2, roughness: el.roughness ?? 1, opacity: el.opacity ?? 100, groupIds, frameId: el.frameId };
  if (!def) warnings.push(`Unknown icon "${el.icon}" on ${id}: use one of ${ICON_NAMES.join(", ")}.`);
  const out = [{
    // The icon's own box: invisible, carries the id, so arrows, frames and notes can refer to it.
    type: "rectangle", id, x, y, width: w, height: h, strokeColor: "transparent", backgroundColor: "transparent",
    fillStyle: "solid", groupIds, link: el.link, customData: { ...(el.customData || {}), sawarniIcon: el.icon }, roughness: 0, frameId: el.frameId,
  }];
  (def ? def.parts : [["rectangle", 0, 0, 1, 1, { fill: true, round: true }]]).forEach((p, i) => {
    const pid = `${id}__p${i}`;
    const common = { ...base, id: pid, customData: { sawarniPart: id } };
    if (p[0] === "line") {
      const [, pts, o = {}] = p;
      const abs = pts.map(([px, py]) => [px * w, py * h]);
      const ox = abs[0][0], oy = abs[0][1];
      out.push({
        ...common, type: "line", x: x + ox, y: y + oy,
        points: abs.map(([px, py]) => [px - ox, py - oy]),
        backgroundColor: o.fill ? fill : "transparent", fillStyle: "solid",
        roundness: o.curved ? { type: 2 } : null,
      });
    } else {
      const [type, px, py, pw, ph, o = {}] = p;
      out.push({
        ...common, type, x: x + px * w, y: y + py * h, width: pw * w, height: ph * h, fillStyle: "solid",
        backgroundColor: o.solid ? stroke : o.white ? "#ffffff" : o.fill ? fill : "transparent",
        strokeColor: o.noStroke ? "transparent" : stroke,
        roundness: o.round ? { type: 3 } : null,
      });
    }
  });
  return out;
}

// ---------------------------------------------------------------- prepare
function normalizeFont(f, fallback) {
  if (f === undefined || f === null) return fallback;
  if (num(f)) return f;
  const n = FONTS[String(f).toLowerCase()];
  return n || fallback;
}

function parseLayout(layout) {
  if (!layout) return null;
  const o = typeof layout === "string" ? { direction: layout } : { ...layout };
  const d = String(o.direction || o.rankdir || "LR").toUpperCase();
  o.direction = ["LR", "RL", "TB", "BT"].includes(d) ? d : d === "TD" ? "TB" : "LR";
  o.nodeGap = num(o.nodeGap) ? o.nodeGap : 60;
  o.rankGap = num(o.rankGap) ? o.rankGap : 140;
  return o;
}

/**
 * @param data      the parsed file ({layout, font, arrows, elements})
 * @param skeleton  skeleton elements (not full Excalidraw elements)
 * @param full      full Excalidraw elements already in the file
 */
export function prepareSkeleton(data, skeleton, full = []) {
  const warnings = [];
  const font = normalizeFont(data.font, undefined);
  const arrowStyle = ["elbow", "curved", "straight"].includes(data.arrows) ? data.arrows : "straight";
  const layout = parseLayout(data.layout);
  const vertical = layout && (layout.direction === "TB" || layout.direction === "BT");
  const arrows = new Map(); // id -> {start, end, style, points}
  let auto = 0;
  const els = clone(skeleton).map((el) => {
    if (!el || typeof el !== "object") return el;
    if (!el.id && (NODE_TYPES.has(el.type) || el.type === "arrow" || el.note)) el.id = `__auto${auto++}`;
    // groups
    if (el.group !== undefined) {
      el.groupIds = [...(el.groupIds || []), ...[].concat(el.group).map(String)];
      delete el.group;
    }
    // fonts
    if (el.type === "text") el.fontFamily = normalizeFont(el.fontFamily, font);
    if (el.label && typeof el.label === "object") el.label.fontFamily = normalizeFont(el.label.fontFamily, font);
    else if (typeof el.label === "string") el.label = { text: el.label, fontFamily: font };
    if (el.label && el.label.fontFamily === undefined) delete el.label.fontFamily;
    if (el.fontFamily === undefined) delete el.fontFamily;
    // arrows: we bind and route them ourselves
    if (el.type === "arrow") {
      for (const k of ["startArrowhead", "endArrowhead"]) {
        if (el[k] === "none" || el[k] === false) el[k] = null;
        else if (el[k] !== undefined && el[k] !== null && !ARROWHEADS.has(el[k])) {
          warnings.push(`Unknown ${k} "${el[k]}" (use ${[...ARROWHEADS].join(", ")} or "none").`);
          delete el[k];
        }
      }
      const style = el.elbowed === true || el.style === "elbow" ? "elbow"
        : el.curved === true || el.style === "curved" ? "curved"
        : el.elbowed === false || el.curved === false || el.style === "straight" ? "straight" : arrowStyle;
      const endId = (v) => (typeof v === "string" ? v : v && v.id);
      const start = endId(el.start), end = endId(el.end);
      const hasPoints = Array.isArray(el.points) && el.points.length > 2;
      arrows.set(el.id, { start, end, style: hasPoints ? "manual" : style, auto: el.elbowed === undefined && el.curved === undefined && !el.style });
      delete el.start; delete el.end; delete el.curved; delete el.style;
      el.elbowed = style === "elbow" && !hasPoints;
      if (!num(el.x)) el.x = 0;
      if (!num(el.y)) el.y = 0;
    }
    if (NODE_TYPES.has(el.type)) {
      const [dw, dh] = DEFAULT_SIZE[el.type];
      if (!num(el.width)) el.width = dw;
      if (!num(el.height)) el.height = dh;
    }
    return el;
  }).filter(Boolean);

  const byId = new Map(els.filter((e) => e.id).map((e) => [e.id, e]));
  for (const f of full) if (!byId.has(f.id)) byId.set(f.id, f);

  // notes (a short text under a shape, or to its right in top-to-bottom layouts)
  const noteSide = vertical ? "right" : "below";
  const extra = [];
  for (const el of els) {
    if (el.note === undefined || el.note === null || el.note === "") { delete el.note; continue; }
    const text = typeof el.note === "string" ? el.note : String(el.note.text || "");
    const fontSize = (el.note && el.note.fontSize) || 16;
    const gid = `${el.id}__group`;
    el.groupIds = [...(el.groupIds || []), gid];
    extra.push({
      type: "text", id: `${el.id}__note`, x: 0, y: 0, text, fontSize, fontFamily: normalizeFont(el.note.fontFamily, font),
      strokeColor: (el.note && el.note.strokeColor) || NOTE_COLOR, groupIds: [gid], textAlign: noteSide === "below" ? "center" : "left",
      customData: { sawarniNoteOf: el.id, sawarniSide: noteSide },
    });
    if (extra[extra.length - 1].fontFamily === undefined) delete extra[extra.length - 1].fontFamily;
    el._noteSize = estimateText(text, fontSize);
    delete el.note;
  }
  // icon labels go under the icon
  for (const el of els) {
    if (el.type !== "icon" || !el.label || !el.label.text) continue;
    const gid = `${el.id}__group`;
    el.groupIds = [...new Set([...(el.groupIds || []), gid])];
    extra.push({
      type: "text", id: `${el.id}__label`, x: 0, y: 0, text: el.label.text, fontSize: el.label.fontSize || 18,
      ...(el.label.fontFamily !== undefined ? { fontFamily: el.label.fontFamily } : {}),
      strokeColor: el.label.strokeColor || el.strokeColor || "#1e1e1e", groupIds: [gid], textAlign: "center",
      customData: { sawarniNoteOf: el.id, sawarniSide: "below", sawarniIconLabel: true },
    });
    el._labelSize = estimateText(el.label.text, el.label.fontSize || 18);
    delete el.label;
  }

  // ------------------------------------------------ automatic layout for shapes without x/y
  const unplaced = els.filter((e) => NODE_TYPES.has(e.type) && (!num(e.x) || !num(e.y)));
  if (unplaced.length) layoutNodes(unplaced, els, full, arrows, layout || parseLayout("LR"), warnings);
  // texts without a position: titles above the drawing
  const looseTexts = els.filter((e) => e.type === "text" && (!num(e.x) || !num(e.y)));
  if (looseTexts.length) {
    const b = boundsOf([...els.filter((e) => num(e.x) && num(e.y) && e.type !== "arrow"), ...full]);
    let y = (b ? b.y : 0) - 30;
    for (const t of looseTexts.reverse()) {
      const s = estimateText(t.text, t.fontSize || 20);
      y -= s.height + 10;
      t.x = b ? b.x : 0;
      t.y = y;
    }
  }

  // ------------------------------------------------ icons -> shapes; frames include notes and icon parts
  const out = [];
  for (const el of els) {
    if (el.type === "icon") out.push(...expandIcon(el, warnings));
    else out.push(el);
    delete el._noteSize; delete el._labelSize;
  }
  out.push(...extra);
  const members = new Map(); // id -> extra ids that belong with it
  for (const e of out) {
    const owner = (e.customData && (e.customData.sawarniPart || e.customData.sawarniNoteOf));
    if (owner) { if (!members.has(owner)) members.set(owner, []); members.get(owner).push(e.id); }
  }
  for (const f of out.filter((e) => e.type === "frame" && Array.isArray(e.children))) {
    f.children = [...new Set(f.children.flatMap((c) => [c, ...(members.get(c) || [])]))];
  }
  // frames must come after their children for Excalidraw's converter
  const frames = out.filter((e) => e.type === "frame");
  const ordered = [...out.filter((e) => e.type !== "frame" && e.type !== "arrow"), ...frames, ...out.filter((e) => e.type === "arrow")];
  return { skeleton: ordered, arrows, warnings };
}

function boundsOf(list) {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const e of list) {
    if (!num(e.x) || !num(e.y)) continue;
    x1 = Math.min(x1, e.x); y1 = Math.min(y1, e.y);
    x2 = Math.max(x2, e.x + Math.abs(e.width || 0)); y2 = Math.max(y2, e.y + Math.abs(e.height || 0));
  }
  return x1 === Infinity ? null : { x: x1, y: y1, width: x2 - x1, height: y2 - y1, x2, y2 };
}

function layoutNodes(nodes, all, full, arrows, layout, warnings) {
  const vertical = layout.direction === "TB" || layout.direction === "BT";
  const g = new dagre.graphlib.Graph({ compound: true, multigraph: true });
  g.setGraph({ rankdir: layout.direction, nodesep: layout.nodeGap, ranksep: layout.rankGap, edgesep: 30, marginx: 0, marginy: 0 });
  g.setDefaultEdgeLabel(() => ({}));
  const ids = new Set(nodes.map((n) => n.id));
  for (const n of nodes) {
    // reserve room for the note / icon label that goes with the node
    let w = n.width, h = n.height;
    for (const below of [n._labelSize, !vertical && n._noteSize]) {
      if (below) { h += 10 + below.height; w = Math.max(w, below.width); }
    }
    if (vertical && n._noteSize) w += 14 + n._noteSize.width * 2; // keep the box centred: note on the right
    n._box = { w, h };
    g.setNode(n.id, { width: w, height: h });
  }
  // frames that only contain new nodes become clusters, so their members stay together
  for (const f of all.filter((e) => e.type === "frame" && Array.isArray(e.children))) {
    const kids = f.children.filter((c) => ids.has(c));
    if (!kids.length || kids.length !== f.children.length) continue;
    const fid = `__frame_${f.id || Math.random()}`;
    g.setNode(fid, { label: f.name || "", paddingTop: 40 });
    for (const k of kids) g.setParent(k, fid);
  }
  let i = 0;
  for (const [aid, a] of arrows) {
    if (!a.start || !a.end || !ids.has(a.start) || !ids.has(a.end) || a.start === a.end) continue;
    const el = all.find((e) => e.id === aid);
    const label = el && el.label && el.label.text;
    const size = label ? estimateText(label, el.label.fontSize || 18) : { width: 0, height: 0 };
    g.setEdge(a.start, a.end, { width: size.width, height: size.height, labelpos: "c" }, `e${i++}`);
  }
  try {
    dagre.layout(g);
  } catch (e) {
    warnings.push(`Automatic layout failed (${e.message || e}); shapes were placed in a row.`);
    nodes.forEach((n, k) => { n.x = k * (n.width + 160); n.y = 0; });
    return;
  }
  const pos = new Map(nodes.map((n) => {
    const p = g.node(n.id);
    const boxX = p.x - n._box.w / 2, boxY = p.y - n._box.h / 2;
    // the shape sits at the top (centred) of its reserved box
    const x = vertical && n._noteSize ? p.x - n.width / 2 : boxX + (n._box.w - n.width) / 2;
    return [n.id, { x, y: boxY }];
  }));

  // Where to put them: whole diagram -> at the origin. Added to an existing drawing -> next to what they connect to.
  const placed = [...all.filter((e) => !ids.has(e.id) && e.type !== "arrow" && num(e.x) && num(e.y)), ...full.filter((e) => !e.isDeleted && e.type !== "arrow")];
  let dx = 0, dy = 0;
  if (placed.length) {
    const ob = boundsOf(placed);
    const nb = boundsOf(nodes.map((n) => ({ ...pos.get(n.id), width: n._box.w, height: n._box.h })));
    // anchor on an existing shape that one of the new nodes connects to
    let anchor = null;
    for (const a of arrows.values()) {
      const inNew = ids.has(a.start) ? a.start : ids.has(a.end) ? a.end : null;
      const other = inNew === a.start ? a.end : a.start;
      const o = other && placed.find((e) => e.id === other);
      if (inNew && o) { anchor = { node: inNew, other: o, outgoing: inNew === a.end }; break; }
    }
    if (anchor) {
      const p = pos.get(anchor.node);
      const sign = anchor.outgoing ? 1 : -1;
      const n = nodes.find((x) => x.id === anchor.node);
      if (vertical) { dx = anchor.other.x + (anchor.other.width - n.width) / 2 - p.x; dy = (sign > 0 ? anchor.other.y + anchor.other.height + layout.rankGap : anchor.other.y - layout.rankGap - n._box.h) - p.y; }
      else { dx = (sign > 0 ? anchor.other.x + anchor.other.width + layout.rankGap : anchor.other.x - layout.rankGap - n._box.w) - p.x; dy = anchor.other.y + (anchor.other.height - n.height) / 2 - p.y; }
    } else {
      dx = ob.x2 + layout.rankGap - nb.x; dy = ob.y - nb.y;
    }
    // slide down until nothing overlaps what is already there
    const hits = () => nodes.some((n) => {
      const p = pos.get(n.id);
      const r = { x: p.x + dx - 20, y: p.y + dy - 20, width: n._box.w + 40, height: n._box.h + 40 };
      return placed.some((e) => rectsOverlap(r, e));
    });
    for (let k = 0; k < 60 && hits(); k++) dy += 40;
  }
  for (const n of nodes) {
    const p = pos.get(n.id);
    n.x = Math.round(p.x + dx);
    n.y = Math.round(p.y + dy);
    delete n._box;
  }
}

function rectsOverlap(a, b) {
  return a.x < b.x + (b.width || 0) && b.x < a.x + a.width && a.y < b.y + (b.height || 0) && b.y < a.y + a.height;
}

// ---------------------------------------------------------------- finish (after Excalidraw's converter)
const center = (e) => ({ x: e.x + e.width / 2, y: e.y + e.height / 2 });
const isBox = (e) => e && !e.isDeleted && ["rectangle", "ellipse", "diamond", "image", "embeddable", "iframe", "text"].includes(e.type);

export function finishSkeleton(elements, prep) {
  const out = elements.map((e) => ({ ...e }));
  const byId = new Map(out.map((e) => [e.id, e]));

  // 1. notes and icon labels next to their shape (an icon's caption first, its note under the caption)
  const below = new Map(); // owner id -> y of the next free line under it
  const captionsFirst = out.filter((t) => t.customData && t.customData.sawarniNoteOf && t.type === "text")
    .sort((a, b) => (b.customData.sawarniIconLabel ? 1 : 0) - (a.customData.sawarniIconLabel ? 1 : 0));
  for (const t of captionsFirst) {
    const owner = byId.get(t.customData.sawarniNoteOf);
    if (!owner) continue;
    if (t.customData.sawarniSide === "right") {
      t.x = owner.x + owner.width + 14;
      t.y = owner.y + owner.height / 2 - t.height / 2;
    } else {
      const y = below.get(owner.id) ?? owner.y + owner.height + 8;
      t.x = owner.x + owner.width / 2 - t.width / 2;
      t.y = y;
      below.set(owner.id, y + t.height + 4);
    }
    if (owner.frameId && !t.frameId) t.frameId = owner.frameId;
  }

  // 2. bind arrows to their shapes
  const routed = [];
  for (const [aid, info] of prep.arrows) {
    const a = byId.get(aid);
    if (!a) continue;
    const s = info.start && byId.get(info.start), t = info.end && byId.get(info.end);
    if (info.start && !s) prep.warnings.push(`Arrow ${aid}: start "${info.start}" does not exist.`);
    if (info.end && !t) prep.warnings.push(`Arrow ${aid}: end "${info.end}" does not exist.`);
    a.startBinding = s ? { elementId: s.id, focus: 0, gap: GAP } : null;
    a.endBinding = t ? { elementId: t.id, focus: 0, gap: GAP } : null;
    routed.push({ a, s, t, info });
  }

  // 3. several arrows between the same two shapes: bend them apart so they don't sit on top of each other
  const pairs = new Map();
  for (const r of routed) {
    if (!r.s || !r.t || r.info.style !== "straight") continue;
    const key = [r.s.id, r.t.id].sort().join("|");
    if (!pairs.has(key)) pairs.set(key, []);
    pairs.get(key).push(r);
  }
  for (const list of pairs.values()) {
    if (list.length < 2) continue;
    for (const r of list) {
      if (!r.info.auto) continue; // the arrow asked to be straight
      r.info.style = "curved";
      // arrows in opposite directions already bend to opposite sides; same direction -> alternate
      const sameDir = list.filter((o) => o.s.id === r.s.id);
      const idx = sameDir.indexOf(r);
      r.bend = (idx % 2 ? -1 : 1) * (1 + Math.floor(idx / 2)) * 0.5;
    }
  }

  // 4. route
  const obstacles = out.filter((e) => isBox(e) && !e.containerId && !(e.customData && e.customData.sawarniPart) && e.type !== "frame");
  const sideUse = new Map();
  // A shape together with its note / icon caption: arrows start and end outside both, so they never run through the caption.
  const extent = (el) => {
    const extras = out.filter((e) => e.type === "text" && e.customData && e.customData.sawarniNoteOf === el.id);
    if (!extras.length) return el;
    const b = boundsOf([el, ...extras]);
    return { id: el.id, type: "rectangle", x: b.x, y: b.y, width: b.width, height: b.height, core: el };
  };
  for (const r of routed) {
    if (!r.s || !r.t || r.s === r.t || r.info.style === "manual") continue;
    const { a } = r;
    const s = extent(r.s), t = extent(r.t);
    const mine = (o) => o.customData && (o.customData.sawarniNoteOf === r.s.id || o.customData.sawarniNoteOf === r.t.id);
    const avoid = obstacles.filter((o) => o !== r.s && o !== r.t && !mine(o) && !contains(o, s) && !contains(o, t));
    const labelled = out.some((e) => e.type === "text" && e.containerId === a.id);
    if (r.info.style === "elbow") routeElbow(a, s, t, avoid, sideUse, labelled);
    else if (r.info.style === "curved") routeCurved(a, s, t, r.bend ?? 0.5);
    else routeStraight(a, s, t);
  }
  for (const r of routed) if (r.info.style !== "manual") placeArrowLabel(r.a, out);

  // 5. frames fit their children; an arrow belongs to a frame only if both ends are inside it
  for (const f of out.filter((e) => e.type === "frame")) {
    for (const a of out.filter((e) => e.frameId === f.id && e.type === "arrow")) {
      const s = a.startBinding && byId.get(a.startBinding.elementId), t = a.endBinding && byId.get(a.endBinding.elementId);
      if ((s && s.frameId !== f.id) || (t && t.frameId !== f.id)) {
        a.frameId = null;
        for (const l of out.filter((e) => e.containerId === a.id)) l.frameId = null;
      }
    }
    const kids = out.filter((e) => e.frameId === f.id);
    if (!kids.length) continue;
    const b = boundsOf(kids);
    const PAD = 30;
    Object.assign(f, { x: b.x - PAD, y: b.y - PAD, width: b.width + PAD * 2, height: b.height + PAD * 2 });
  }

  // 6. every shape lists the arrows bound to it (and nothing that no longer exists)
  repairBindings(out);
  return out;
}

export function repairBindings(out) {
  const byId = new Map(out.map((e) => [e.id, e]));
  const want = new Map();
  for (const a of out) {
    if (a.isDeleted || a.type !== "arrow") continue;
    for (const b of [a.startBinding, a.endBinding]) {
      if (!b) continue;
      if (!byId.has(b.elementId)) continue;
      if (!want.has(b.elementId)) want.set(b.elementId, new Set());
      want.get(b.elementId).add(a.id);
    }
    if (a.startBinding && !byId.has(a.startBinding.elementId)) a.startBinding = null;
    if (a.endBinding && !byId.has(a.endBinding.elementId)) a.endBinding = null;
  }
  for (const e of out) {
    const kept = (e.boundElements || []).filter((b) => {
      const o = byId.get(b.id);
      if (!o || o.isDeleted) return false;
      if (b.type === "arrow") return want.has(e.id) && want.get(e.id).has(b.id);
      return true;
    });
    const have = new Set(kept.map((b) => b.id));
    for (const id of want.get(e.id) || []) if (!have.has(id)) kept.push({ id, type: "arrow" });
    e.boundElements = kept.length ? kept : null;
  }
}

function contains(o, i) {
  return i.x >= o.x - 1 && i.y >= o.y - 1 && i.x + i.width <= o.x + o.width + 1 && i.y + i.height <= o.y + o.height + 1;
}

function edgePoint(el, toward, gap = GAP) {
  const cx = el.x + el.width / 2, cy = el.y + el.height / 2;
  const dx = toward.x - cx, dy = toward.y - cy;
  if (!dx && !dy) return { x: cx, y: cy };
  const hw = el.width / 2 + gap, hh = el.height / 2 + gap;
  let t;
  if (el.type === "ellipse") t = 1 / Math.sqrt((dx * dx) / (hw * hw) + (dy * dy) / (hh * hh));
  else if (el.type === "diamond") t = 1 / (Math.abs(dx) / hw + Math.abs(dy) / hh);
  else t = Math.min(dx ? hw / Math.abs(dx) : Infinity, dy ? hh / Math.abs(dy) : Infinity);
  return { x: cx + dx * t, y: cy + dy * t };
}

function setPoints(a, abs) {
  const [p0] = abs;
  a.x = p0.x; a.y = p0.y;
  a.points = abs.map((p) => [p.x - p0.x, p.y - p0.y]);
  const xs = a.points.map((p) => p[0]), ys = a.points.map((p) => p[1]);
  a.width = Math.max(...xs) - Math.min(...xs);
  a.height = Math.max(...ys) - Math.min(...ys);
}

// Where a ray from `from` (inside box) toward `toward` leaves the box (plus the gap).
function exitPoint(box, from, toward, gap = GAP) {
  const dx = toward.x - from.x, dy = toward.y - from.y;
  if (!dx && !dy) return from;
  const x1 = box.x - gap, x2 = box.x + box.width + gap, y1 = box.y - gap, y2 = box.y + box.height + gap;
  const ts = [];
  if (dx) ts.push(((dx > 0 ? x2 : x1) - from.x) / dx);
  if (dy) ts.push(((dy > 0 ? y2 : y1) - from.y) / dy);
  const t = Math.max(0, Math.min(...ts.filter((v) => v >= 0)));
  return { x: from.x + dx * t, y: from.y + dy * t };
}

function routeStraight(a, s, t) {
  // s/t may be a shape plus its caption (see extent): aim from the shape's own centre
  const cs = s.core ? center(s.core) : center(s), ct = t.core ? center(t.core) : center(t);
  const p1 = s.core ? exitPoint(s, cs, ct) : edgePoint(s, ct);
  const p2 = t.core ? exitPoint(t, ct, cs) : edgePoint(t, cs);
  a.elbowed = false;
  setPoints(a, [p1, p2]);
}

function routeCurved(a, s, t, bend) {
  const cs = center(s), ct = center(t);
  const dx = ct.x - cs.x, dy = ct.y - cs.y;
  const len = Math.hypot(dx, dy) || 1;
  const off = Math.min(140, len * 0.25) * bend;
  const mid = { x: (cs.x + ct.x) / 2 - (dy / len) * off, y: (cs.y + ct.y) / 2 + (dx / len) * off };
  const p1 = edgePoint(s, mid), p2 = edgePoint(t, mid);
  const m = { x: (p1.x + p2.x) / 2 - (dy / len) * off, y: (p1.y + p2.y) / 2 + (dx / len) * off };
  a.elbowed = false;
  a.roundness = { type: 2 };
  setPoints(a, [p1, m, p2]);
}

// ---------- elbow (right-angle) arrows that go around shapes ----------
const SIDES = {
  right: { d: [1, 0], fp: (e) => ({ x: e.x + e.width, y: e.y + e.height / 2 }), fixed: [1, 0.5001] },
  left: { d: [-1, 0], fp: (e) => ({ x: e.x, y: e.y + e.height / 2 }), fixed: [0, 0.5001] },
  bottom: { d: [0, 1], fp: (e) => ({ x: e.x + e.width / 2, y: e.y + e.height }), fixed: [0.5001, 1] },
  top: { d: [0, -1], fp: (e) => ({ x: e.x + e.width / 2, y: e.y }), fixed: [0.5001, 0] },
};

function segHitsRect(p, q, r, pad = 2) {
  // Liang-Barsky clipping of segment pq against r shrunk by `pad`
  const x1 = r.x + pad, y1 = r.y + pad, x2 = r.x + r.width - pad, y2 = r.y + r.height - pad;
  if (x2 <= x1 || y2 <= y1) return false;
  let t0 = 0, t1 = 1;
  const dx = q.x - p.x, dy = q.y - p.y;
  for (const [pp, qq] of [[-dx, p.x - x1], [dx, x2 - p.x], [-dy, p.y - y1], [dy, y2 - p.y]]) {
    if (pp === 0) { if (qq < 0) return false; continue; }
    const t = qq / pp;
    if (pp < 0) { if (t > t1) return false; if (t > t0) t0 = t; }
    else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return t1 - t0 > 1e-6;
}
export { segHitsRect };

function simplify(pts) {
  const o = [];
  for (const p of pts) {
    const last = o[o.length - 1];
    if (last && Math.abs(last.x - p.x) < 0.5 && Math.abs(last.y - p.y) < 0.5) continue;
    o.push(p);
    while (o.length >= 3) {
      const [a, b, c] = o.slice(-3);
      const collinear = (Math.abs(a.x - b.x) < 0.5 && Math.abs(b.x - c.x) < 0.5) || (Math.abs(a.y - b.y) < 0.5 && Math.abs(b.y - c.y) < 0.5);
      if (!collinear) break;
      o.splice(o.length - 2, 1);
    }
  }
  return o;
}

function routeElbow(a, s, t, obstacles, sideUse = new Map(), labelled = false) {
  let best = null;
  const used = (el, side) => sideUse.get(`${el.id}:${side}`) || 0;
  for (const [sn, ss] of Object.entries(SIDES)) {
    for (const [tn, ts] of Object.entries(SIDES)) {
      const P = ss.fp(s), Q = ts.fp(t);
      const P0 = { x: P.x + ss.d[0] * GAP, y: P.y + ss.d[1] * GAP }, Q0 = { x: Q.x + ts.d[0] * GAP, y: Q.y + ts.d[1] * GAP };
      const P1 = { x: P.x + ss.d[0] * STUB, y: P.y + ss.d[1] * STUB }, Q1 = { x: Q.x + ts.d[0] * STUB, y: Q.y + ts.d[1] * STUB };
      const mx = (P1.x + Q1.x) / 2, my = (P1.y + Q1.y) / 2;
      // centred Z shapes first (on a tie they win: they look balanced and keep the label off the shapes), then L shapes
      const mids = [[{ x: mx, y: P1.y }, { x: mx, y: Q1.y }], [{ x: P1.x, y: my }, { x: Q1.x, y: my }], [{ x: Q1.x, y: P1.y }], [{ x: P1.x, y: Q1.y }]];
      // detours around the obstacles in the way: along a line just outside the bounding box of everything
      const all = [s, t, ...obstacles];
      const top = Math.min(...all.map((e) => e.y)) - 40, bottom = Math.max(...all.map((e) => e.y + e.height)) + 40;
      const left = Math.min(...all.map((e) => e.x)) - 40, right = Math.max(...all.map((e) => e.x + e.width)) + 40;
      for (const yy of [top, bottom]) mids.push([{ x: P1.x, y: yy }, { x: Q1.x, y: yy }]);
      for (const xx of [left, right]) mids.push([{ x: xx, y: P1.y }, { x: xx, y: Q1.y }]);
      for (const mid of mids) {
        const path = simplify([P0, P1, ...mid, Q1, Q0]);
        let len = 0, hits = 0, self = 0;
        for (let i = 0; i < path.length - 1; i++) {
          const p = path[i], q = path[i + 1];
          if (p.x !== q.x && p.y !== q.y) { len = Infinity; break; } // not orthogonal
          len += Math.abs(q.x - p.x) + Math.abs(q.y - p.y);
          for (const o of obstacles) if (segHitsRect(p, q, o)) hits++;
          if (i > 0 && segHitsRect(p, q, s, 1)) self++;
          if (i < path.length - 2 && segHitsRect(p, q, t, 1)) self++;
        }
        if (len === Infinity) continue;
        // the first and last pieces must leave/enter the shape straight out of the chosen side
        const d0 = [Math.sign(path[1].x - path[0].x), Math.sign(path[1].y - path[0].y)];
        const dn = [Math.sign(path[path.length - 2].x - path[path.length - 1].x), Math.sign(path[path.length - 2].y - path[path.length - 1].y)];
        if (d0[0] !== ss.d[0] || d0[1] !== ss.d[1] || dn[0] !== ts.d[0] || dn[1] !== ts.d[1]) continue;
        // Excalidraw puts a label on the middle point when the point count is odd: that's a corner, so avoid it
        const cornerLabel = labelled && path.length % 2 === 1 ? 180 : 0;
        const crowded = (used(s, sn) + used(t, tn)) * 260; // spread arrows over the sides of a shape
        const score = len + (path.length - 2) * 30 + hits * 5000 + self * 20000 + cornerLabel + crowded;
        if (!best || score < best.score - 0.5) best = { score, path, sn, tn };
      }
    }
  }
  if (!best) return routeStraight(a, s, t);
  for (const k of [`${s.id}:${best.sn}`, `${t.id}:${best.tn}`]) sideUse.set(k, (sideUse.get(k) || 0) + 1);
  a.elbowed = true;
  a.roundness = null;
  a.fixedSegments = null;
  a.startIsSpecial = false;
  a.endIsSpecial = false;
  a.startBinding = { ...(a.startBinding || {}), elementId: s.id, focus: 0, gap: 0, fixedPoint: SIDES[best.sn].fixed };
  a.endBinding = { ...(a.endBinding || {}), elementId: t.id, focus: 0, gap: 0, fixedPoint: SIDES[best.tn].fixed };
  setPoints(a, best.path);
}

// Same place Excalidraw puts an arrow's label: the middle point, or the middle of the middle segment.
export function arrowLabelPoint(a) {
  const pts = a.points.map(([x, y]) => ({ x: a.x + x, y: a.y + y }));
  if (pts.length % 2 === 1) return pts[(pts.length - 1) / 2];
  const i = pts.length / 2 - 1;
  return { x: (pts[i].x + pts[i + 1].x) / 2, y: (pts[i].y + pts[i + 1].y) / 2 };
}

function placeArrowLabel(a, out) {
  const label = out.find((e) => e.type === "text" && e.containerId === a.id);
  if (!label || !a.points || a.points.length < 2) return;
  const m = arrowLabelPoint(a);
  label.x = m.x - label.width / 2;
  label.y = m.y - label.height / 2;
}

// ---------------------------------------------------------------- Mermaid mind maps -> skeleton
// mermaid-to-excalidraw has no mind map support, so mind maps are drawn here as an editable tree.
const BRANCH_COLORS = ["#a5d8ff", "#b2f2bb", "#ffec99", "#ffc9c9", "#d0bfff", "#ffd8a8", "#c3fae8", "#eebefa"];
export function isMindmap(text) {
  return /^\s*mindmap\b/.test(String(text).replace(/^\s*(%%[^\n]*\n|---[\s\S]*?---\s*\n)*/m, ""));
}
export function mindmapToSkeleton(text) {
  const lines = String(text).split(/\r?\n/);
  const start = lines.findIndex((l) => /^\s*mindmap\b/.test(l));
  const nodes = [];
  const stack = [];
  for (const raw of lines.slice(start + 1)) {
    if (!raw.trim() || /^\s*%%/.test(raw) || /^\s*::icon\(/.test(raw)) continue;
    const indent = raw.match(/^\s*/)[0].replace(/\t/g, "  ").length;
    let s = raw.trim().replace(/:::.*$/, "").trim();
    let shape = "rectangle", round = true, label = s;
    const m = s.match(/^([^\s([{)]*)\s*(\(\(|\)\)|\(|\[|\{\{|\))(.*?)(\)\)|\(\(|\)|\]|\}\}|\()$/);
    if (m) {
      label = m[3];
      const open = m[2];
      if (open === "((") shape = "ellipse";
      else if (open === "[") round = false;
      else if (open === "{{") shape = "diamond";
      else if (open === "))" || open === ")") shape = "ellipse";
    }
    label = label.replace(/^["'`]|["'`]$/g, "").replace(/<br\s*\/?>/gi, "\n");
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
    const parent = stack[stack.length - 1] || null;
    const node = { id: `m${nodes.length}`, label, shape, round, parent, children: [], indent };
    if (parent) parent.children.push(node);
    nodes.push(node);
    stack.push(node);
  }
  if (!nodes.length) throw new Error("The mind map has no nodes.");
  const root = nodes[0];
  // two-sided tree: first-level branches alternate right and left of the root
  const size = (n, depth) => {
    const t = estimateText(n.label, depth === 0 ? 24 : depth === 1 ? 20 : 16);
    return { w: Math.max(depth === 0 ? 180 : 120, t.width + 40), h: Math.max(depth === 0 ? 90 : depth === 1 ? 60 : 48, t.height + 24) };
  };
  const V = 24, H = 90;
  const measure = (n, depth) => {
    n.size = size(n, depth);
    n.depth = depth;
    if (!n.children.length) return (n.span = n.size.h);
    const sum = n.children.reduce((acc, c) => acc + measure(c, depth + 1), 0) + V * (n.children.length - 1);
    return (n.span = Math.max(n.size.h, sum));
  };
  measure(root, 0);
  const place = (n, x, yTop, dir) => {
    n.y = yTop + n.span / 2 - n.size.h / 2;
    n.x = dir > 0 ? x : x - n.size.w;
    let y = yTop + (n.span - (n.children.reduce((a, c) => a + c.span, 0) + V * Math.max(0, n.children.length - 1))) / 2;
    for (const c of n.children) {
      place(c, dir > 0 ? x + n.size.w + H : x - n.size.w - H, y, dir);
      y += c.span + V;
    }
  };
  const right = root.children.filter((_, i) => i % 2 === 0), left = root.children.filter((_, i) => i % 2 === 1);
  const spanOf = (list) => list.reduce((a, c) => a + c.span, 0) + V * Math.max(0, list.length - 1);
  root.x = 0; root.y = 0;
  let y = root.size.h / 2 - spanOf(right) / 2;
  for (const c of right) { place(c, root.size.w + H, y, 1); y += c.span + V; }
  y = root.size.h / 2 - spanOf(left) / 2;
  for (const c of left) { place(c, -H, y, -1); y += c.span + V; }
  const colorOf = (n) => { let b = n; while (b.parent && b.parent !== root) b = b.parent; return b === root ? "#e9ecef" : BRANCH_COLORS[root.children.indexOf(b) % BRANCH_COLORS.length]; };
  const elements = [];
  for (const n of nodes) {
    elements.push({
      type: n.shape, id: n.id, x: Math.round(n.x), y: Math.round(n.y), width: n.size.w, height: n.size.h,
      backgroundColor: colorOf(n), fillStyle: "solid", roundness: n.shape === "rectangle" && n.round ? { type: 3 } : null,
      strokeWidth: n.depth === 0 ? 2 : 1,
      label: { text: n.label, fontSize: n.depth === 0 ? 24 : n.depth === 1 ? 20 : 16 },
    });
  }
  for (const n of nodes) if (n.parent) elements.push({ type: "arrow", id: `${n.id}__edge`, x: 0, y: 0, start: { id: n.parent.id }, end: { id: n.id }, endArrowhead: null, strokeWidth: 1 });
  return { type: "excalidraw", elements };
}
