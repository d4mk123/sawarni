---
name: sawarni
description: Draw diagrams (flowcharts, architecture, sequence, class, ER, state, mind maps, wireframes) in the user's local Sawarni app (an offline Excalidraw) at http://localhost:5000. Use whenever the user asks for a diagram, sketch, chart of a flow/system, or says "draw", "diagram", "visualize", "Sawarni" or "Excalidraw".
---

# Sawarni

The user runs **Sawarni** locally. It is an Excalidraw app whose drawings are plain files in a
`diagrams/` folder. Anything you write there appears live in their browser, as a hand-drawn diagram they can edit.

## 0. Use the Sawarni tools when you have them

If the Sawarni MCP tools are available (`write_diagram`, `patch_diagram`, `read_diagram`, `get_preview`, `export_diagram`,
`list_diagrams`, `list_versions`, `restore_version`, `open_sawarni`), use them instead of `curl`: they start Sawarni and its
window automatically, and `write_diagram` returns the render report and a preview image. Sections 2 and 3 below describe
what to write, and section 4 what to check in the result. Skip section 1 and the `curl` commands.

- **New diagram:** `write_diagram`.
- **Change an existing one:** `read_diagram` with `summary: true` (one line per element, with ids), then `patch_diagram`
  with only the changes. It keeps the user's own edits and costs far fewer tokens than writing everything again.
- **Image file for a README or docs:** `export_diagram` (PNG or SVG, light or dark).
- **Fewer tokens:** pass `preview: false` when the report alone is enough (e.g. a small patch with no warnings expected).

## 1. Check it is running

```bash
curl -s http://localhost:5000/api/status
```

The answer looks like `{"ok":true,"diagramsDir":"...","browserTabsOpen":1}`.
- If the connection is refused, ask the user to start Sawarni (double-click `start-sawarni.bat` on Windows, run `./start-sawarni.sh` on Linux, or use the Sawarni shortcut), then try again.
- `browserTabsOpen: 0` means the app is not open in a browser. Diagrams are still saved, but previews and
  error checks only happen while the app is open. Ask the user to open http://localhost:5000.
- On Windows, use `curl.exe` in PowerShell (plain `curl` is fine in Git Bash).

## 2. Pick a format

| Need | Format | File |
|---|---|---|
| Flowchart, sequence, class, ER, state diagram, mind map, gantt, timeline | **Mermaid** (fastest, auto-layout) | `name.mmd` |
| Architecture, system or network diagram, anything needing icons, notes, colours, grouping or a specific layout | **Skeleton JSON** | `name.excalidraw` |

Mermaid flowchart, sequence, class, ER, state, mindmap, gantt, quadrant and timeline diagrams become editable shapes.
Other Mermaid types (pie, git graph, journey, …) are inserted as a single image, so prefer skeleton JSON for those.
When the user edits a `.mmd` diagram, their edits are saved to `name.excalidraw` and the `.mmd` stays as the source.

## 3. Write the diagram

Use the API (preferred: the user's previous version is then kept in the diagram's version history), or write the file directly into `diagramsDir` (from `/api/status`):

```bash
# Mermaid
curl -s -X PUT --data-binary @flow.mmd "http://localhost:5000/api/diagrams/login-flow.mmd?open=1"
# Skeleton / full Excalidraw JSON (".excalidraw" is added if the name has no extension)
curl -s -X PUT --data-binary @arch.json "http://localhost:5000/api/diagrams/system-architecture?open=1"
```

`?open=1` brings the diagram up in the user's browser. Use clear kebab-case names. Updating an existing name replaces that diagram, and the browser reloads it live.
**Before overwriting a diagram the user may have edited, GET it first and build on their version.**

### Skeleton JSON

Write only what you need. Sawarni works out positions, sizes, fonts, label placement and arrow routing.

```json
{
  "type": "excalidraw",
  "layout": "LR",
  "font": "normal",
  "arrows": "elbow",
  "elements": [
    { "type": "text", "text": "Checkout service", "fontSize": 28 },
    { "type": "icon", "icon": "user", "id": "user", "label": "Customer" },
    { "type": "rectangle", "id": "web", "label": "Web app", "note": "React, served by nginx",
      "backgroundColor": "#a5d8ff", "fillStyle": "solid", "roundness": { "type": 3 } },
    { "type": "rectangle", "id": "api", "label": "API", "backgroundColor": "#b2f2bb", "fillStyle": "solid" },
    { "type": "icon", "icon": "database", "id": "db", "label": "Postgres" },
    { "type": "icon", "icon": "queue", "id": "jobs", "label": "Jobs" },
    { "type": "arrow", "start": "user", "end": "web" },
    { "type": "arrow", "start": "web", "end": "api", "label": "HTTPS" },
    { "type": "arrow", "start": "api", "end": "db", "label": "SQL", "startArrowhead": "arrow" },
    { "type": "arrow", "start": "api", "end": "jobs", "strokeStyle": "dashed" },
    { "type": "frame", "name": "Backend", "children": ["api", "db", "jobs"] }
  ]
}
```

**Diagram options** (top level, all optional):
- `layout`: `"LR"` (left→right), `"TB"` (top→bottom), `"RL"`, `"BT"`, or `{"direction":"TB","nodeGap":60,"rankGap":140}`.
  Shapes **without `x`/`y` are placed automatically** (with any `layout`, or left→right by default). Shapes with `x`/`y` stay where you put them.
  Texts without `x`/`y` (e.g. the title) go above the drawing.
- `font`: `"hand"` (default, hand-drawn), `"normal"` (clean, best for dense diagrams) or `"code"`. Any text, label or note can also set `fontFamily` the same way.
- `arrows`: default arrow style, `"straight"` (default), `"elbow"` or `"curved"`.

**Elements:**
- Shapes: `rectangle`, `ellipse`, `diamond` (default sizes 200×80, 200×90, 180×110), `text`, `icon`, `line`, `arrow`, `frame`.
  Give an `id` to anything arrows or patches refer to (the tools add ids to the rest, like `arrow-3`).
- `label`: text inside a shape or on an arrow. A string, or `{"text":"…","fontSize":16,"strokeColor":"…"}`.
- `note`: a short text under a shape (to its right in top→bottom layouts) that moves with it. A string, or `{"text","fontSize","strokeColor"}`.
- **Icons:** `{"type":"icon","icon":"database","id":"db","label":"Postgres"}`, default 80×80, label underneath.
  Icons: `database`, `user`, `users`, `cloud`, `server`, `browser`, `mobile`, `document`, `folder`, `queue`, `lock`,
  `globe`, `mail`, `bolt`, `clock`, `gear`, `code`, `key`, `chart`. Arrows connect to them like any shape;
  `backgroundColor`/`strokeColor` recolour them.
- **Arrows:** `"start": "id"` and `"end": "id"` (or `{"id": …}`). They are routed edge to edge for you: no coordinates needed.
  - `"elbowed": true`: right angles, routed **around** other shapes and texts. Best for architecture diagrams.
  - `"curved": true`: a gentle curve. Two arrows between the same shapes are curved apart automatically.
  - `startArrowhead` / `endArrowhead`: `arrow`, `triangle`, `triangle_outline`, `dot`, `circle`, `circle_outline`, `bar`,
    `diamond`, `diamond_outline`, `crowfoot_one`, `crowfoot_many`, `crowfoot_one_or_many`, or `"none"`. Two-way arrow: `"startArrowhead": "arrow"`.
  - Your own bend: give `points` in the arrow's own coordinates, e.g. `[[0,0],[0,120],[200,120]]`.
- `frame`: groups shapes under a title. `children` is a list of ids; the frame fits itself around them.
- `group`: a name (or list of names); shapes with the same group move together when the user drags them.
- `link`: a URL, or another diagram's name (`"login-flow.mmd"`): clicking the link in Sawarni opens that diagram.
- Style fields: `strokeColor`, `backgroundColor`, `fillStyle` (`solid` | `hachure` | `cross-hatch`),
  `strokeWidth` (1, 2 or 4), `strokeStyle` (`solid` | `dashed` | `dotted`), `roughness` (0 = clean, 1 = sketchy, the default),
  `roundness: {"type":3}` for rounded corners, `fontSize` (16 = body, 20 = default label, 28+ = title), `opacity`.

### Changing a diagram (patch_diagram)

```json
{ "name": "checkout.excalidraw",
  "add":    [{ "type": "icon", "icon": "bolt", "id": "cache", "label": "Redis" },
             { "type": "arrow", "start": "api", "end": "cache", "elbowed": true }],
  "update": [{ "id": "api", "label": { "text": "API v2" }, "backgroundColor": "#ffc9c9" }],
  "delete": ["jobs"] }
```
- `update` changes only the fields you give (`null` removes one). Moving or resizing a shape re-routes its arrows.
- `delete` also removes the element's label, note and the arrows attached to it.
- New shapes without `x`/`y` are placed next to the shape they connect to, without overlapping anything.
- Works on diagrams the user has edited by hand: their other changes are kept.

### Layout rules that make diagrams look good

- Prefer automatic layout (`layout` + no `x`/`y`) unless you need an exact arrangement. If you place shapes yourself:
  grid, typical box 200×80, gap **160 px** sideways and **100 px** down, so arrow labels have room.
- Main flow left→right or top→bottom. One title (`fontSize` 28).
- Keep labels short: 1 to 4 words. Put details in a `note`.
- Use colour to mean something, and no more than 4 fills. Soft palette:
  blue `#a5d8ff`, green `#b2f2bb`, yellow `#ffec99`, red `#ffc9c9`, violet `#d0bfff`, grey `#e9ecef`, orange `#ffd8a8`.
  Strokes: default `#1e1e1e`. Accents: `#1971c2`, `#2f9e44`, `#e03131`, `#f08c00`.
- Icons for things people recognise (users, databases, queues, clouds); rectangles for your own components;
  a diamond for decisions.
- Over about 15 shapes, split into frames, or into several diagrams linked with `link`.

## 4. Check your work. Always do this.

About 2 seconds after writing (with the browser open), read the render report and look at the preview:

```bash
curl -s http://localhost:5000/api/diagrams/system-architecture.excalidraw/status
curl -s -o preview.png http://localhost:5000/api/diagrams/system-architecture.excalidraw/preview.png
```

- `status.ok: false` gives an `error`, such as a Mermaid syntax error or invalid JSON. Fix it and write again.
- `status.warnings` lists what to fix: shapes or texts that overlap, arrows that cross a shape or text, arrow labels
  that are longer than their arrow or sit on something, and arrows that aren't connected. Fix them (move shapes apart,
  use `"elbowed": true`, shorten labels) and write or patch again.
- `upToDate: false` means the browser has not rendered the latest version yet. Wait a moment and ask again.
- **Open `preview.png` and look at it** (read the image file). Check that the layout is readable, no text is cut off and nothing is crowded, then adjust.
- Diagram names include the extension in the URL, e.g. `login-flow.mmd`.

## Other endpoints

| Method | URL | Purpose |
|---|---|---|
| GET | `/api/diagrams` | List diagrams (`name`, `mtime`, `preview`, `previewUpToDate`) |
| GET | `/api/diagrams/<name>` | Read a diagram (the user's edits are saved here) |
| PUT | `/api/diagrams/<name>[?open=1]` | Create or replace |
| POST | `/api/diagrams/<name>/export` | Body `{"format":"svg"\|"png","dark":false,"background":true,"scale":2}`: returns the image (needs the app open) |
| POST | `/api/open/<name>` | Show a diagram in the user's browser |
| POST | `/api/diagrams/<name>/rename` | Body `{"to":"new-name"}` |
| DELETE | `/api/diagrams/<name>` | Moves to `diagrams/.trash`. Only do this when the user asks. |
| GET | `/api/diagrams/<name>/history` | List earlier versions (`id`, `time`, `size`), newest first |
| GET | `/api/diagrams/<name>/history/<id>` | Read an earlier version |
| POST | `/api/diagrams/<name>/history` | Save the current state as a version |
| POST | `/api/diagrams/<name>/history/<id>/restore` | Restore a version (the current state is kept as a version first). Only when the user asks. |

Requests must go to `localhost` or `127.0.0.1`. The server refuses requests that come from other websites, so call it from a
tool like `curl`, not from a web page.

When you finish, tell the user the diagram name and that it's open at http://localhost:5000.
