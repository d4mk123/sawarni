---
name: sawarni
description: Draw diagrams (flowcharts, architecture, sequence, class, mind maps, wireframes) in the user's local Sawarni app (an offline Excalidraw) at http://localhost:5000. Use whenever the user asks for a diagram, sketch, chart of a flow/system, or says "draw", "diagram", "visualize", "Sawarni" or "Excalidraw".
---

# Sawarni

The user runs **Sawarni** locally. It is an Excalidraw app whose drawings are plain files in a
`diagrams/` folder. Anything you write there appears live in their browser, as a hand-drawn diagram they can edit.

## 0. Use the Sawarni tools when you have them

If the Sawarni MCP tools are available (`write_diagram`, `read_diagram`, `get_preview`, `list_diagrams`, `list_versions`,
`restore_version`, `open_sawarni`), use them instead of `curl`: they start Sawarni and its window automatically, and
`write_diagram` returns the render report and a preview image. Sections 2 and 3 below still describe what to write, and
section 4 what to check in the result. Skip section 1 and the `curl` commands.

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
| Flowchart, process, decision tree, sequence diagram, class diagram | **Mermaid** (fastest, auto-layout) | `name.mmd` |
| Architecture, system or network diagram, anything needing a specific layout, colours or grouping | **Skeleton JSON** (you choose positions) | `name.excalidraw` |

Mermaid flowcharts, sequence diagrams and class diagrams become fully editable shapes. Other Mermaid types
(ER, gantt, pie, …) are inserted as a single image, so prefer skeleton JSON for those.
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

Write only the fields you need. The app works out sizes, fonts, label placement and arrow routing.

```json
{
  "type": "excalidraw",
  "elements": [
    { "type": "text", "x": 0, "y": -70, "text": "Checkout service", "fontSize": 28 },

    { "type": "rectangle", "id": "web", "x": 0,   "y": 0, "width": 200, "height": 80,
      "backgroundColor": "#a5d8ff", "fillStyle": "solid", "roundness": { "type": 3 },
      "label": { "text": "Web app" } },
    { "type": "rectangle", "id": "api", "x": 360, "y": 0, "width": 200, "height": 80,
      "backgroundColor": "#b2f2bb", "fillStyle": "solid", "roundness": { "type": 3 },
      "label": { "text": "API" } },
    { "type": "ellipse", "id": "db", "x": 360, "y": 180, "width": 200, "height": 90,
      "backgroundColor": "#ffec99", "fillStyle": "solid", "label": { "text": "Postgres" } },
    { "type": "diamond", "id": "ok", "x": 720, "y": 0, "width": 160, "height": 100, "label": { "text": "Valid?" } },

    { "type": "arrow", "x": 0, "y": 0, "start": { "id": "web" }, "end": { "id": "api" }, "label": { "text": "HTTPS" } },
    { "type": "arrow", "x": 0, "y": 0, "start": { "id": "api" }, "end": { "id": "db" }, "strokeStyle": "dashed" },
    { "type": "arrow", "x": 0, "y": 0, "start": { "id": "api" }, "end": { "id": "ok" } },

    { "type": "frame", "children": ["api", "db"], "name": "Backend" }
  ]
}
```

- Shapes: `rectangle`, `ellipse`, `diamond`, `text`, `line`, `arrow`, `frame`. A shape needs `x`, `y`, `width` and `height`. Give it an `id` if arrows connect to it.
- **Arrows:** give `start: {id}` and `end: {id}` and set `x`/`y` to 0. They are routed edge to edge automatically, so you don't compute any coordinates.
  For a bent arrow, give `points` in the arrow's own coordinates instead, e.g. `[[0,0],[0,120],[200,120]]`.
- Optional style fields: `strokeColor`, `backgroundColor`, `fillStyle` (`solid` | `hachure` | `cross-hatch`),
  `strokeWidth` (1, 2 or 4), `strokeStyle` (`solid` | `dashed` | `dotted`), `roughness` (0 = clean, 1 = sketchy, the default),
  `roundness: {"type":3}` for rounded corners, `fontSize` (16 = body, 20 = default label, 28+ = title), `opacity`.
- `label` also accepts `fontSize`, `strokeColor` and `textAlign`.
- A frame groups shapes under a title: `children` is a list of ids.

### Layout rules that make diagrams look good

- Lay shapes out on a grid. Typical box: 200×80. Gap: **160 px** sideways and **100 px** down, so arrow labels have room.
- Main flow left→right or top→bottom. Put one title (`fontSize` 28) above the top-left.
- Keep labels short: 1 to 4 words. Put details in a separate `text` element (`fontSize` 16) under the shape.
- Use colour to mean something, and no more than 4 fills. Soft palette:
  blue `#a5d8ff`, green `#b2f2bb`, yellow `#ffec99`, red `#ffc9c9`, violet `#d0bfff`, grey `#e9ecef`, orange `#ffd8a8`.
  Strokes: default `#1e1e1e`. Accents: `#1971c2`, `#2f9e44`, `#e03131`, `#f08c00`.
- Use an ellipse for data stores and actors, a diamond for decisions, and rectangles for everything else.
- Over about 15 shapes, split into frames, or into several diagrams.

## 4. Check your work. Always do this.

About 2 seconds after writing (with the browser open), read the render report and look at the preview:

```bash
curl -s http://localhost:5000/api/diagrams/system-architecture.excalidraw/status
curl -s -o preview.png http://localhost:5000/api/diagrams/system-architecture.excalidraw/preview.png
```

- `status.ok: false` gives an `error`, such as a Mermaid syntax error or invalid JSON. Fix it and write again.
- `status.warnings` lists overlapping shapes and arrows that aren't connected. Fix the layout and write again.
- `upToDate: false` means the browser has not rendered the latest version yet. Wait a moment and ask again.
- **Open `preview.png` and look at it** (read the image file). Check that the layout is readable, no text is cut off and nothing is crowded, then adjust.
- Diagram names include the extension in the URL, e.g. `login-flow.mmd`.

## Other endpoints

| Method | URL | Purpose |
|---|---|---|
| GET | `/api/diagrams` | List diagrams (`name`, `mtime`, `preview`, `previewUpToDate`) |
| GET | `/api/diagrams/<name>` | Read a diagram (the user's edits are saved here) |
| PUT | `/api/diagrams/<name>[?open=1]` | Create or replace |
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
