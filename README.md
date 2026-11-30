<p align="center">
  <img src="sawarni.png" alt="Sawarni logo" width="128" />
</p>

<h1 align="center">Sawarni</h1>

<p align="center">
  A hand-drawn whiteboard that runs <b>offline on your own computer</b>, built on <a href="https://github.com/excalidraw/excalidraw">Excalidraw</a>.<br />
  Every drawing is a real file in a folder, and it opens in its own app window.
</p>

---

## Features

- **Offline and private**: runs on your computer only (`127.0.0.1`); nothing is uploaded.
- **Its own window**: opens like a desktop app (no browser tabs or address bar), with a desktop shortcut.
- **Drawings are files**: saved automatically about 1 second after each change in the `diagrams/` folder,
  so you can back them up or sync them like any other files.
- **Diagrams panel**: browse, search, rename, create and delete drawings (deleted files go to `diagrams/.trash`).
- **Version history**: earlier versions of every drawing are kept automatically, with a preview and one-click restore.
- **Mermaid support**: drop in a `.mmd` file and it becomes an editable drawing (flowchart, sequence, class, ER, state,
  mind map, gantt, timeline).
- **Links between drawings**: give a shape the link `other-drawing.excalidraw` and clicking it opens that drawing.
- **Works with Claude** (optional): Claude Desktop and Claude Code can draw in Sawarni, using your own Claude account.

## Requirements

| | Windows 10/11 | Linux |
|---|---|---|
| **Node.js 18 or newer** | required | required |
| **Browser for the app window** | Microsoft Edge (built into Windows) or Google Chrome | Chromium, Google Chrome, Microsoft Edge or Brave |

Without a Chromium-based browser, Sawarni still works: it opens in your default browser instead.

---

## Install on Windows

### 1. Install Node.js

1. Go to <https://nodejs.org> and download the **LTS** version (the "Windows Installer (.msi)").
2. Run the installer and keep the default options.
3. Check it worked: open **PowerShell** (press <kbd>Win</kbd>, type `powershell`, press Enter) and run:
   ```powershell
   node --version
   ```
   You should see a version like `v22.x.x`. Anything from `v18` up is fine.

### 2. Download Sawarni

**Option A: ZIP (no tools needed)**

1. On this GitHub page, click the green **Code** button, then **Download ZIP**.
2. Right-click the downloaded `sawarni-main.zip`, choose **Properties**, tick **Unblock** at the bottom
   (if you see it), and click **OK**. This stops Windows from blocking the scripts inside.
3. Right-click the ZIP and choose **Extract All…**. Pick a permanent place, for example `Documents\sawarni`.

**Option B: Git**

```powershell
git clone https://github.com/d4mk123/sawarni.git
cd sawarni
```

### 3. Start it

Double-click **`start-sawarni.bat`** in the Sawarni folder. Sawarni opens in its own window.

- The first start takes a few seconds while the app window is set up.
- If Windows shows a blue **"Windows protected your PC"** box, click **More info**, then **Run anyway**.
- To stop Sawarni, close its window. The background server stops with it.

### 4. Desktop shortcut (optional)

Double-click **`create-desktop-shortcut.bat`** once. A **Sawarni** icon appears on your Desktop.
You can also right-click it and choose **Pin to taskbar** or **Pin to Start**.

---

## Install on Linux

These steps use a terminal. The commands are for Ubuntu/Debian; other distributions are listed where they differ.

### 1. Install Node.js, Git and a Chromium-based browser

```bash
# Ubuntu 24.04+ / Debian 12+
sudo apt update
sudo apt install -y nodejs git chromium
# Fedora:   sudo dnf install -y nodejs git chromium
# Arch:     sudo pacman -S nodejs git chromium

node --version   # must print v18 or newer
```

On Ubuntu the browser package may be called `chromium-browser`, or you can use Google Chrome instead.

If `node --version` prints a version **older than v18** (for example on Ubuntu 22.04), install a current
version with [nvm](https://github.com/nvm-sh/nvm):

```bash
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash
# close and reopen the terminal, then:
nvm install --lts
```

### 2. Download Sawarni

```bash
git clone https://github.com/d4mk123/sawarni.git ~/sawarni
cd ~/sawarni
chmod +x *.sh
```

No Git? Click **Code → Download ZIP** on this page, extract it (for example to `~/sawarni`), then run
`chmod +x ~/sawarni/*.sh` (ZIP files don't keep the "executable" setting).

### 3. Start it

```bash
./start-sawarni.sh
```

Sawarni opens in its own window. Close the window to stop it.
To use another port: `./start-sawarni.sh 5050`.

### 4. Menu entry and desktop icon (optional)

```bash
./create-desktop-shortcut.sh
```

This adds **Sawarni** to your applications menu and, if you have a Desktop folder, an icon there.
On GNOME, if the Desktop icon doesn't open, right-click it and choose **Allow Launching**.

> **Tip:** don't move the Sawarni folder after creating the shortcut. If you do, run the shortcut script again.

---

## Using Sawarni

- **Your drawings** are saved automatically as files in the `diagrams/` folder:
  - `*.excalidraw`: normal drawings
  - `*.mmd`: Mermaid diagrams (your edits go to an editable `*.excalidraw` copy)
- **Diagrams** button (top right): browse, search, rename, create and delete drawings.
- **Menu → Import file…**: bring in any `.excalidraw` or `.mmd` file.
- <kbd>Ctrl</kbd>+<kbd>S</kbd> saves immediately.
- Your shape library is saved in `diagrams/.library.excalidrawlib`.
- Everything works offline, except **Browse libraries** (which uses libraries.excalidraw.com).

## Version history

Sawarni keeps earlier versions of each drawing in `diagrams/.history/`:

- **Automatically**: a version is kept at most every 5 minutes while you draw, and always before Claude Code
  (or any other program using the API) changes a drawing.
- **By hand**: click **Save a version now** in the history panel before a big change.
- **Open it**: hover a drawing in the **Diagrams** panel and click the clock icon, or use **Menu → Version history**.
  Click a version to see a preview, then **Restore this version**. What you had before the restore is kept too, so a restore can be undone.

The newest 50 versions of each drawing are kept. Deleting a drawing moves its history to `diagrams/.trash` along with it.
To change the defaults, set `SNAPSHOT_MINUTES` or `MAX_VERSIONS` as environment variables before starting.

## Updating

- **Git:** in the Sawarni folder, run `git pull`.
- **ZIP:** download the new ZIP and extract it to a new folder, then copy your `diagrams` folder into it.

Your drawings in `diagrams/` are never part of the repository, so updating never overwrites them.

## Use it with Claude

Sawarni works with **your own** Claude: Claude Desktop or Claude Code, signed in with your account.
Claude gets drawing tools: it creates and edits diagrams in Sawarni, looks at a rendered preview to fix the layout,
and can browse your drawings and their version history. Everything stays on your computer.
Sawarni starts by itself when Claude needs it, so you don't have to open it first.

Then just ask, for example: *"Draw the login flow of my app in Sawarni"* or *"Make an architecture diagram of this repo"*.

### Claude Desktop (Windows and Mac)

1. Download **`sawarni.mcpb`** from the [latest release](https://github.com/d4mk123/sawarni/releases/latest).
2. Double-click it (or drag it into the Claude Desktop window), then click **Install**.

That's all: no Node.js or download of this repository needed. Your drawings are saved in `Documents/Sawarni`;
you can change the folder in **Settings → Extensions → Sawarni**.

### Claude Code (Windows, Mac, Linux)

In Claude Code, run:

```
/plugin install sawarni --marketplace d4mk123/sawarni
```

This adds the Sawarni drawing tools and skill. It needs [Node.js 18 or newer](https://nodejs.org).
Drawings made this way are saved in `Documents/Sawarni`.

(Older Claude Code versions: `/plugin marketplace add d4mk123/sawarni`, then `/plugin install sawarni@sawarni`.)

**Already running Sawarni from this folder?** Claude uses the Sawarni that is already open, with its `diagrams/` folder.
To use one folder for everything on Windows, point your shortcut at the same folder Claude uses: in PowerShell, run
`.\launcher.ps1 -CreateShortcut -DiagramsDir "$HOME\Documents\Sawarni"` in the Sawarni folder
(or set the environment variable `SAWARNI_DIAGRAMS_DIR`).
The skill alone (without the tools) can still be installed with `install-claude-skill.bat` / `./install-claude-skill.sh`.

### Not supported: claude.ai in the browser and the mobile apps

Those can only connect to servers on the internet, and Sawarni deliberately runs only on your own computer.

### Tools Claude gets

| Tool | What it does |
|---|---|
| `write_diagram` | Create or update a diagram (Mermaid or Excalidraw JSON), then return a render report and preview image |
| `patch_diagram` | Change part of a diagram (add, update or delete elements by id), keeping your own edits |
| `read_diagram`, `list_diagrams` | Read a diagram (in full, or as a short one-line-per-element summary), or list them |
| `export_diagram` | Save a diagram as a PNG or SVG file, light or dark, for example for a README |
| `get_preview` | See how a diagram looks right now |
| `list_versions`, `save_version`, `restore_version` | Version history |
| `open_sawarni` | Start Sawarni and open its window |
| `drawing_guide` | Formats, styles and layout rules |

What Claude can draw with: automatic layout (no coordinates needed), right-angle arrows that go around shapes,
curved and two-way arrows, 19 icons (database, user, cloud, server, queue, …), notes under shapes, frames, groups,
three fonts (hand-drawn, normal, code) and links. After each change Claude gets a report of overlapping shapes and text,
arrows that cross something and labels that don't fit, plus a preview image (which it can skip to save tokens).

Untick **"Open diagrams from Claude Code automatically"** in the Diagrams panel if you don't want Claude to switch your view.

## Security

Sawarni's server only listens on your own computer (`127.0.0.1`), so other devices on your network can't reach it.
Websites open in your browser also run on your computer, so the server additionally refuses any request that comes
from another website (checked with the browser's `Origin`, `Sec-Fetch-Site` and `Host` headers). Only Sawarni's own
window and local tools such as Claude Code or `curl` can read or change your drawings. Refused requests are listed in `server.log`.

## Troubleshooting

| Problem | Fix |
|---|---|
| "Node.js was not found" | Install Node.js (step 1), then restart your computer or log out and back in. |
| "Port 5000 is already in use" | Another program uses port 5000. Start on another port: `start-sawarni.bat 5050` (Windows, from a terminal) or `./start-sawarni.sh 5050` (Linux). |
| It opens in a normal browser tab | No Edge/Chrome/Chromium/Brave was found. Install one, or keep using the tab. On Linux you can name your browser: `SAWARNI_BROWSER=vivaldi ./start-sawarni.sh`. |
| Nothing happens on Windows | Open the folder, right-click `start-sawarni.bat`, choose **Properties**, and click **Unblock** if it's there. Check `server.log` for errors. |
| Claude says it can't reach Sawarni | Make sure nothing else uses port 5000, or set another port in the extension settings (Claude Desktop). |
| Linux: "Permission denied" | Run `chmod +x *.sh` in the Sawarni folder, or start with `bash start-sawarni.sh`. |

Server messages are written to `server.log` in the Sawarni folder.

## How it works

![Sawarni architecture: Claude Desktop and Claude Code talk to the MCP server over stdio; the MCP server and the launchers use the local server on port 5000, which serves the app window and reads and writes the diagrams folder](docs/architecture.png)

- **server.js** is the heart of Sawarni. It runs on your computer only (`127.0.0.1:5000`), keeps your drawings in the
  `diagrams/` folder with their version history, and serves the app window.
- **The app window** is the Excalidraw whiteboard. It draws what Claude writes (automatic layout, icons, arrow routing)
  and makes the preview images and the PNG/SVG exports.
- **The launchers** start the server and open the window when you use the shortcut.
- **The MCP server** gives Claude its drawing tools. Claude Desktop (`sawarni.mcpb`) and Claude Code (the plugin) start it,
  and it starts Sawarni itself if it isn't running yet.

This diagram is itself a Sawarni drawing.

## Project layout

```
app/                      prebuilt web app (what the server serves)
source/                   source code of the web app (see source/BUILD.txt to rebuild)
server.js                 local server, no dependencies
launcher.ps1              Windows launcher (used by start-sawarni.bat and the shortcut)
start-sawarni.bat / .sh   start Sawarni (Windows / Linux)
create-desktop-shortcut.* add a shortcut (Windows / Linux)
install-claude-skill.*    optional Claude Code skill (without the tools)
mcp/server.js             MCP server: the drawing tools for Claude
manifest.json             Claude Desktop extension manifest (packed into sawarni.mcpb)
.claude-plugin/           Claude Code plugin and marketplace
diagrams/                 your drawings (two examples included)
docs/                     images for this README
```

## License

Sawarni is released under the [MIT License](LICENSE). It bundles Excalidraw, Mermaid, React and the Excalidraw fonts,
which keep their own licenses: see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
Sawarni is an independent project and is not affiliated with Excalidraw.
