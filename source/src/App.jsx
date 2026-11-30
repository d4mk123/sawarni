import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Excalidraw,
  MainMenu,
  WelcomeScreen,
  Sidebar,
  CaptureUpdateAction,
  getSceneVersion,
  serializeAsJSON,
  useHandleLibrary,
  getCommonBounds,
} from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import "./studio.css";
import HistoryPanel from "./History.jsx";
import {
  CLIENT_ID, api, ext, baseName, EMPTY_SCENE, sceneFromText, renderPreview, renderPreviewFor, uniqueName, timeAgo, exportDiagram,
} from "./scene.js";

const LS = {
  get(k, d) { try { const v = localStorage.getItem("studio:" + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("studio:" + k, JSON.stringify(v)); } catch { /* storage unavailable */ } },
};
const SIDEBAR = "diagrams";
const UI_OPTIONS = {
  canvasActions: { loadScene: false, saveToActiveFile: false, export: { saveFileToDisk: true }, toggleTheme: true, saveAsImage: true },
};
const SAVE_DELAY = 700;
const PREVIEW_DELAY = 1500;

const Icon = ({ d, size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>
);
const icons = {
  plus: <Icon d={<><path d="M12 5v14" /><path d="M5 12h14" /></>} />,
  folder: <Icon d={<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />} />,
  upload: <Icon d={<><path d="M12 15V3" /><path d="m7 8 5-5 5 5" /><path d="M5 21h14" /></>} />,
  bot: <Icon d={<><rect x="4" y="8" width="16" height="12" rx="3" /><path d="M12 8V4" /><circle cx="9" cy="14" r="1" /><circle cx="15" cy="14" r="1" /></>} />,
  pencil: <Icon size={14} d={<><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></>} />,
  trash: <Icon size={14} d={<><path d="M3 6h18" /><path d="M8 6V4h8v2" /><path d="M6 6l1 14h10l1-14" /></>} />,
  clock: <Icon d={<><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>} />,
  clockSm: <Icon size={14} d={<><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>} />,
  back: <Icon size={14} d={<path d="m15 18-6-6 6-6" />} />,
  restore: <Icon d={<><path d="M3 12a9 9 0 1 0 3-6.7" /><path d="M3 4v5h5" /></>} />,
};
const KIND_BADGE = { ".mmd": "Mermaid", ".json": "JSON" };

// Fit the drawing in the visible area (left of the docked sidebar), never zooming in past 100%.
function fitView(a, elements) {
  const live = elements.filter((e) => !e.isDeleted);
  if (!live.length) return;
  const [x1, y1, x2, y2] = getCommonBounds(live);
  const sb = document.querySelector(".studio-sidebar");
  const sbw = sb ? sb.getBoundingClientRect().width : 0;
  const W = window.innerWidth - sbw, H = window.innerHeight;
  const TOP = 80, BOTTOM = 70; // toolbar and footer
  const zoom = Math.max(0.1, Math.min(1, (0.88 * W) / Math.max(1, x2 - x1), (0.88 * (H - TOP - BOTTOM)) / Math.max(1, y2 - y1)));
  a.updateScene({
    appState: {
      zoom: { value: zoom },
      scrollX: W / 2 / zoom - (x1 + x2) / 2,
      scrollY: (TOP + (H - TOP - BOTTOM) / 2) / zoom - (y1 + y2) / 2,
    },
    captureUpdate: CaptureUpdateAction.NEVER,
  });
}

export default function App() {
  const [excalidrawAPI, setExcalidrawAPI] = useState(null);
  const [files, setFiles] = useState([]);
  const [current, setCurrent] = useState(null);
  const [status, setStatus] = useState({ text: "", tone: "idle" });
  const [follow, setFollow] = useState(() => LS.get("follow", true));
  const [docked, setDocked] = useState(() => LS.get("docked", true));
  const [filter, setFilter] = useState("");
  const [error, setError] = useState(null);
  const [historyFor, setHistoryFor] = useState(null);
  const historyForRef = useRef(null);
  useEffect(() => { historyForRef.current = historyFor; }, [historyFor]);

  const initialData = useMemo(() => ({ appState: { theme: LS.get("theme", "light"), viewBackgroundColor: "#ffffff" } }), []);
  const apiRef = useRef(null);
  const currentRef = useRef(null);
  const kindRef = useRef(null);
  const savedVersion = useRef(-1);
  const loading = useRef(false);
  const saveTimer = useRef(null);
  const previewTimer = useRef(null);
  const filesRef = useRef([]);
  const followRef = useRef(follow);
  const importInput = useRef(null);

  useEffect(() => { followRef.current = follow; LS.set("follow", follow); }, [follow]);
  useEffect(() => { LS.set("docked", docked); }, [docked]);

  const say = useCallback((text, tone = "idle") => setStatus((s) => (s.text === text && s.tone === tone ? s : { text, tone })), []);

  const refreshList = useCallback(async () => {
    const list = await api.list();
    filesRef.current = list;
    setFiles(list);
    return list;
  }, []);

  const setCurrentFile = (name) => {
    currentRef.current = name;
    setCurrent(name);
    LS.set("last", name);
    const h = name ? "#" + encodeURIComponent(name) : "";
    if (window.location.hash !== h) window.history.replaceState(null, "", window.location.pathname + h);
    document.title = name ? `${baseName(name)} · Sawarni` : "Sawarni";
  };

  // ---------- saving ----------
  const schedulePreview = useCallback(() => {
    clearTimeout(previewTimer.current);
    previewTimer.current = setTimeout(() => {
      const a = apiRef.current, name = currentRef.current;
      if (!a || !name || kindRef.current === "mermaid") return;
      renderPreview(name, {
        elements: a.getSceneElements(), files: a.getFiles(), background: a.getAppState().viewBackgroundColor, kind: kindRef.current,
      }).then(refreshList).catch(() => {});
    }, PREVIEW_DELAY);
  }, [refreshList]);

  const saveNow = useCallback(async () => {
    clearTimeout(saveTimer.current);
    saveTimer.current = null;
    const a = apiRef.current;
    if (!a) return;
    const elements = a.getSceneElementsIncludingDeleted();
    const version = getSceneVersion(elements);
    let name = currentRef.current;
    if (!name) {
      if (!elements.some((e) => !e.isDeleted)) return;
      name = uniqueName("Untitled.excalidraw", filesRef.current);
    } else if (ext(name) === ".mmd") {
      // Mermaid files stay as the source; your edits go to an editable copy.
      name = uniqueName(baseName(name) + ".excalidraw", filesRef.current);
    }
    say("Saving…", "busy");
    const json = serializeAsJSON(elements, a.getAppState(), a.getFiles(), "local");
    const res = await api.write(name, json);
    if (!res.ok) { say("Save failed", "error"); return; }
    savedVersion.current = version;
    if (name !== currentRef.current) { kindRef.current = "excalidraw"; setCurrentFile(name); }
    say("Saved", "ok");
    refreshList();
    schedulePreview();
  }, [refreshList, schedulePreview]);

  const onChange = useCallback((elements, appState) => {
    if (appState.theme !== LS.get("theme", "light")) LS.set("theme", appState.theme);
    if (loading.current) return;
    const v = getSceneVersion(elements);
    if (v === savedVersion.current) return;
    if (!currentRef.current && !elements.some((e) => !e.isDeleted)) return;
    say("Unsaved changes", "busy");
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(saveNow, SAVE_DELAY);
  }, [saveNow]);

  // ---------- opening ----------
  const openDiagram = useCallback(async (name, { fit = true, reason } = {}) => {
    const a = apiRef.current;
    if (!a || !name) return;
    if (saveTimer.current) await saveNow();
    loading.current = true;
    try {
      const scene = await sceneFromText(name, await api.read(name));
      a.updateScene({
        elements: scene.elements,
        appState: { viewBackgroundColor: scene.background, name: baseName(name) },
        captureUpdate: CaptureUpdateAction.NEVER,
      });
      const imgs = Object.values(scene.files || {});
      if (imgs.length) a.addFiles(imgs);
      a.history?.clear?.();
      savedVersion.current = getSceneVersion(a.getSceneElementsIncludingDeleted());
      kindRef.current = scene.kind;
      setCurrentFile(name);
      setError(null);
      if (fit && scene.elements.length) {
        fitView(a, scene.elements);
      }
      say(reason || (scene.kind === "mermaid" ? "Mermaid · edits save as a copy" : "Saved"), reason ? "claude" : scene.kind === "mermaid" ? "idle" : "ok");
      renderPreview(name, scene).then(refreshList).catch(() => {});
    } catch (e) {
      setError({ name, message: String(e.message || e) });
      api.putStatus(name, { ok: false, error: String(e.message || e) });
      say("Could not open " + name, "error");
    } finally {
      setTimeout(() => { loading.current = false; }, 50);
    }
  }, [saveNow, refreshList]);

  const newDiagram = useCallback(async (suggested) => {
    const list = await refreshList();
    const input = typeof suggested === "string" ? suggested : window.prompt("Name for the new diagram:", uniqueName("Untitled.excalidraw", list).replace(/\.excalidraw$/, ""));
    if (!input) return;
    const name = uniqueName(/\.(excalidraw|mmd|json)$/i.test(input) ? input : input + ".excalidraw", list);
    await api.write(name, ext(name) === ".mmd" ? "flowchart LR\n  A[Start] --> B[End]\n" : EMPTY_SCENE());
    await refreshList();
    await openDiagram(name);
  }, [openDiagram, refreshList]);

  const importFile = useCallback(async (file) => {
    if (!file) return;
    const text = await file.text();
    const list = await refreshList();
    const wanted = /\.(excalidraw|mmd|json)$/i.test(file.name) ? file.name : file.name + ".excalidraw";
    const name = uniqueName(wanted, list);
    const res = await api.write(name, text);
    if (!res.ok) { say(res.error || "Import failed", "error"); return; }
    await refreshList();
    await openDiagram(name);
  }, [openDiagram, refreshList]);

  const renameDiagram = useCallback(async (name) => {
    const to = window.prompt("Rename diagram:", baseName(name));
    if (!to || to === baseName(name)) return;
    const res = await api.rename(name, /\.(excalidraw|mmd|json)$/i.test(to) ? to : to + ext(name));
    if (!res.ok) { window.alert(res.error || "Rename failed"); return; }
    if (currentRef.current === name) setCurrentFile(res.name);
    if (historyForRef.current === name) setHistoryFor(res.name);
    refreshList();
  }, [refreshList]);

  const trashDiagram = useCallback(async (name) => {
    if (!window.confirm(`Move "${name}" to the trash folder (diagrams/.trash)?`)) return;
    await api.trash(name);
    if (historyForRef.current === name) setHistoryFor(null);
    if (currentRef.current === name) {
      loading.current = true;
      apiRef.current.resetScene();
      setCurrentFile(null);
      savedVersion.current = getSceneVersion(apiRef.current.getSceneElementsIncludingDeleted());
      setTimeout(() => { loading.current = false; }, 50);
      say("", "idle");
    }
    refreshList();
  }, [refreshList]);

  // ---------- startup ----------
  useEffect(() => {
    if (!excalidrawAPI) return;
    apiRef.current = excalidrawAPI;
    (async () => {
      const list = await refreshList();
      const fromHash = decodeURIComponent(window.location.hash.slice(1));
      const last = LS.get("last", null);
      const pick = [fromHash, last].find((n) => n && list.some((f) => f.name === n));
      if (LS.get("sidebarOpen", true) && window.innerWidth > 900) {
        excalidrawAPI.toggleSidebar({ name: SIDEBAR, force: true });
        await new Promise((r) => setTimeout(r, 120));
      }
      if (pick) await openDiagram(pick);
    })();
    // Render previews for anything Claude Code wrote while the app was closed.
    setTimeout(async () => {
      for (const f of filesRef.current.filter((f) => !f.previewUpToDate).slice(0, 25)) await renderPreviewFor(f.name);
      refreshList();
    }, 2500);
  }, [excalidrawAPI]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- live updates from disk / Claude Code ----------
  useEffect(() => {
    if (!excalidrawAPI) return;
    const es = new EventSource("/api/events");
    es.onmessage = async (msg) => {
      const ev = JSON.parse(msg.data);
      if (ev.type === "hello") return;
      if (ev.type === "export") {
        // export_diagram: render the file and hand the image back to the server (the first window to answer wins)
        const reply = (body, error) => fetch(`/api/exports/${encodeURIComponent(ev.id)}`, { method: "PUT", headers: error ? { "X-Export-Error": "1" } : {}, body });
        return exportDiagram(ev.name, ev.options || {}).then((blob) => reply(blob), (e) => reply(String(e.message || e), true)).catch(() => {});
      }
      await refreshList();
      if (ev.type === "open") return openDiagram(ev.name, { reason: "Opened by Claude Code" });
      if (ev.type === "renamed" && historyForRef.current === ev.from) setHistoryFor(ev.to);
      if (ev.type === "renamed" && currentRef.current === ev.from) return setCurrentFile(ev.to);
      if (ev.type === "changed" && ev.source === "restore") {
        if (ev.name === currentRef.current) return openDiagram(ev.name, { fit: false, reason: "Restored an earlier version" });
        return renderPreviewFor(ev.name).then(refreshList);
      }
      if (ev.type === "removed" && currentRef.current === ev.name) return say("This file was moved or deleted on disk", "error");
      if (ev.type !== "changed" || ev.source === CLIENT_ID) return;
      if (ev.name === currentRef.current) {
        if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null; }
        return openDiagram(ev.name, { reason: "Updated on disk" });
      }
      const fromClaude = ev.source === "api" || ev.source === "external"; // not another browser tab
      if (followRef.current && fromClaude) return openDiagram(ev.name, { reason: "New from Claude Code" });
      await renderPreviewFor(ev.name);
      refreshList();
    };
    return () => es.close();
  }, [excalidrawAPI, openDiagram, refreshList]);

  useEffect(() => {
    const onHash = () => {
      const n = decodeURIComponent(window.location.hash.slice(1));
      if (n && n !== currentRef.current) openDiagram(n);
    };
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); e.stopPropagation(); saveNow(); }
    };
    const onLeave = () => { if (saveTimer.current) saveNow(); };
    window.addEventListener("hashchange", onHash);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("beforeunload", onLeave);
    return () => { window.removeEventListener("hashchange", onHash); window.removeEventListener("keydown", onKey, true); window.removeEventListener("beforeunload", onLeave); };
  }, [openDiagram, saveNow]);

  // ---------- shape library saved to diagrams/.library.excalidrawlib ----------
  const libraryAdapter = useMemo(() => ({
    load: async () => { try { const d = await fetch("/api/library").then((r) => r.json()); return { libraryItems: d.libraryItems || [] }; } catch { return null; } },
    save: async ({ libraryItems }) => {
      await fetch("/api/library", { method: "PUT", body: JSON.stringify({ type: "excalidrawlib", version: 2, source: "excalidraw-studio", libraryItems }) });
    },
  }), []);
  useHandleLibrary({ excalidrawAPI, adapter: libraryAdapter });

  // Links between diagrams: a shape whose link is "other-diagram.excalidraw" (or "#other-diagram.excalidraw") opens that diagram.
  const onLinkOpen = useCallback((element, event) => {
    const link = String(element.link || "").trim();
    const m = link.match(/^(?:sawarni:|#|\.\/)?([^/\\:?#]+\.(?:excalidraw|mmd|json))$/i);
    if (!m) return;
    event.preventDefault();
    const name = decodeURIComponent(m[1]);
    if (filesRef.current.some((f) => f.name === name)) openDiagram(name);
    else say(`No diagram called ${name}`, "error");
  }, [openDiagram, say]);

  const shown = files.filter((f) => f.name.toLowerCase().includes(filter.toLowerCase()));
  const showHistory = useCallback(async (name) => {
    if (!name) return;
    excalidrawAPI?.toggleSidebar({ name: SIDEBAR, force: true });
    if (name !== currentRef.current) await openDiagram(name);
    setHistoryFor(name);
  }, [excalidrawAPI, openDiagram]);
  const historyFile = historyFor && files.find((f) => f.name === historyFor);

  return (
    <div className="studio">
      <input ref={importInput} type="file" accept=".excalidraw,.mmd,.json" hidden onChange={(e) => { importFile(e.target.files[0]); e.target.value = ""; }} />
      <Excalidraw
        excalidrawAPI={setExcalidrawAPI}
        onChange={onChange}
        onLinkOpen={onLinkOpen}
        initialData={initialData}
        UIOptions={UI_OPTIONS}
        libraryReturnUrl={window.location.origin + window.location.pathname}
        name={current ? baseName(current) : "Untitled"}
        renderTopRightUI={() => (
          <div className="studio-top">
            {(current || status.text) && (
              <div className={`studio-pill tone-${status.tone}`} title={[current, status.text].filter(Boolean).join(" · ")}>
                <span className="dot" />
                <span className="file">{current ? baseName(current) : "New drawing"}</span>
                {status.text && <span className="state">{status.text}</span>}
              </div>
            )}
            <Sidebar.Trigger name={SIDEBAR} icon={icons.folder} title="Diagrams" onToggle={(open) => LS.set("sidebarOpen", open)}>Diagrams</Sidebar.Trigger>
          </div>
        )}
      >
        <MainMenu>
          <MainMenu.Item icon={icons.plus} onSelect={() => newDiagram()}>New diagram</MainMenu.Item>
          <MainMenu.Item icon={icons.upload} onSelect={() => importInput.current.click()}>Import file…</MainMenu.Item>
          {current && <MainMenu.Item icon={icons.clock} onSelect={() => showHistory(current)}>Version history</MainMenu.Item>}
          <MainMenu.DefaultItems.SaveAsImage />
          <MainMenu.DefaultItems.Export />
          <MainMenu.DefaultItems.SearchMenu />
          <MainMenu.DefaultItems.ClearCanvas />
          <MainMenu.Separator />
          <MainMenu.Item icon={icons.bot} onSelect={() => setFollow((f) => !f)}>
            Follow Claude Code: {follow ? "On" : "Off"}
          </MainMenu.Item>
          <MainMenu.DefaultItems.ToggleTheme />
          <MainMenu.DefaultItems.ChangeCanvasBackground />
          <MainMenu.Separator />
          <MainMenu.DefaultItems.Help />
        </MainMenu>

        <WelcomeScreen>
          <WelcomeScreen.Hints.MenuHint />
          <WelcomeScreen.Hints.ToolbarHint />
          <WelcomeScreen.Hints.HelpHint />
          <WelcomeScreen.Center>
            <WelcomeScreen.Center.Logo>
              <div className="studio-logo"><img src="/icon-256.png" alt="" /> <span>Sawarni</span></div>
            </WelcomeScreen.Center.Logo>
            <WelcomeScreen.Center.Heading>
              Start drawing, or ask Claude Code to sketch a diagram for you.
              <br />Everything saves to your diagrams folder automatically.
            </WelcomeScreen.Center.Heading>
            <WelcomeScreen.Center.Menu>
              <WelcomeScreen.Center.MenuItem icon={icons.plus} onSelect={() => newDiagram()}>New diagram</WelcomeScreen.Center.MenuItem>
              <WelcomeScreen.Center.MenuItem icon={icons.folder} onSelect={() => excalidrawAPI?.toggleSidebar({ name: SIDEBAR, force: true })}>Browse diagrams</WelcomeScreen.Center.MenuItem>
              <WelcomeScreen.Center.MenuItem icon={icons.upload} onSelect={() => importInput.current.click()}>Import a file</WelcomeScreen.Center.MenuItem>
              <WelcomeScreen.Center.MenuItemHelp />
            </WelcomeScreen.Center.Menu>
          </WelcomeScreen.Center>
        </WelcomeScreen>

        <Sidebar name={SIDEBAR} docked={docked} onDock={setDocked} className="studio-sidebar">
          <Sidebar.Header>
            <div className="sb-title">Diagrams <span className="count">{files.length}</span></div>
          </Sidebar.Header>
          <div className="sb-body">
            {historyFor ? (
              <HistoryPanel
                name={historyFor}
                revision={historyFile ? `${historyFile.mtime}-${historyFile.versions}` : ""}
                icons={icons}
                say={say}
                onBack={() => setHistoryFor(null)}
                onBeforeRestore={async () => { if (saveTimer.current) await saveNow(); }}
              />
            ) : (<>
            <div className="sb-actions">
              <button className="sb-new" onClick={() => newDiagram()}>{icons.plus} New</button>
              <input className="sb-search" placeholder="Search…" value={filter} onChange={(e) => setFilter(e.target.value)} />
            </div>
            <label className="sb-follow">
              <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} />
              Open diagrams from Claude Code automatically
            </label>
            {error && <div className="sb-error"><b>{error.name}</b><br />{error.message}</div>}
            {!files.length && (
              <div className="sb-empty">
                No diagrams yet.<br />Draw something, or ask Claude Code:<br />
                <i>"Draw our login flow in Sawarni"</i>
              </div>
            )}
            <ul className="sb-list">
              {shown.map((f) => (
                <li key={f.name} className={f.name === current ? "active" : ""} onClick={() => openDiagram(f.name)}>
                  <div className="thumb">
                    {f.preview ? <img src={`${f.preview}?t=${Math.round(f.mtime)}-${f.previewUpToDate ? 1 : 0}`} alt="" loading="lazy" /> : <span>{KIND_BADGE[ext(f.name)] || "Empty"}</span>}
                  </div>
                  <div className="meta">
                    <div className="name" title={f.name}>{baseName(f.name)}</div>
                    <div className="sub">
                      {KIND_BADGE[ext(f.name)] && <span className="badge">{KIND_BADGE[ext(f.name)]}</span>}
                      {timeAgo(f.mtime)}
                    </div>
                  </div>
                  <div className="row-actions" onClick={(e) => e.stopPropagation()}>
                    <button title="Version history" onClick={() => showHistory(f.name)}>{icons.clockSm}</button>
                    <button title="Rename" onClick={() => renameDiagram(f.name)}>{icons.pencil}</button>
                    <button title="Move to trash" onClick={() => trashDiagram(f.name)}>{icons.trash}</button>
                  </div>
                </li>
              ))}
            </ul>
            </>)}
          </div>
        </Sidebar>
      </Excalidraw>
    </div>
  );
}
