import { useCallback, useEffect, useState } from "react";
import { api, baseName, timeAgo, versionImage } from "./scene.js";

const fmt = (ms) =>
  new Date(ms).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/**
 * Version history of one diagram, shown inside the Diagrams sidebar.
 * `revision` changes whenever the diagram is saved, so the list stays current.
 */
export default function HistoryPanel({ name, revision, icons, onBack, onBeforeRestore, say }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [selected, setSelected] = useState(null);
  const [image, setImage] = useState({ loading: false });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await api.history(name);
      if (d.error) throw new Error(d.error);
      setData(d);
      setError(null);
    } catch (e) {
      setError(String(e.message || e));
    }
  }, [name]);

  useEffect(() => { setSelected(null); setData(null); }, [name]);
  useEffect(() => { load(); }, [load, revision]);

  // Render a picture of the selected version.
  useEffect(() => {
    if (!selected) return undefined;
    let url = null, cancelled = false;
    setImage({ loading: true });
    versionImage(name, selected.id)
      .then((r) => { url = r.url; if (!cancelled) setImage({ loading: false, ...r }); })
      .catch((e) => { if (!cancelled) setImage({ loading: false, error: String(e.message || e) }); });
    return () => { cancelled = true; if (url) URL.revokeObjectURL(url); };
  }, [name, selected]);

  const saveVersion = async () => {
    setBusy(true);
    try {
      await onBeforeRestore();
      const r = await api.saveVersion(name);
      say(r.id ? "Version saved" : "No changes since the last version", r.id ? "ok" : "idle");
      await load();
    } finally { setBusy(false); }
  };

  const restore = async (v) => {
    if (!window.confirm(`Restore "${baseName(name)}" to the version from ${fmt(v.time)}?\n\nWhat you have now is kept in the history, so you can undo this.`)) return;
    setBusy(true);
    try {
      await onBeforeRestore();
      const r = await api.restoreVersion(name, v.id);
      if (!r.ok) { say(r.error || "Restore failed", "error"); return; }
      setSelected(null);
      await load();
    } finally { setBusy(false); }
  };

  const versions = data ? data.versions : [];
  return (
    <div className="hist">
      <div className="hist-head">
        <button className="hist-back" onClick={onBack} title="Back to all diagrams">{icons.back} Diagrams</button>
      </div>
      <div className="hist-title">
        {icons.clock}
        <div>
          <div className="name" title={name}>{baseName(name)}</div>
          <div className="sub">Version history</div>
        </div>
      </div>
      <button className="sb-new hist-save" disabled={busy} onClick={saveVersion}>{icons.plus} Save a version now</button>
      <p className="hist-note">
        A version is kept automatically every {data ? data.snapshotMinutes : 5} minutes while you draw, and before
        Claude Code or another program changes this diagram. The newest {data ? data.maxVersions : 50} are kept.
      </p>
      {error && <div className="sb-error">{error}</div>}
      {data && !versions.length && <div className="sb-empty">No earlier versions yet.<br />Keep drawing, or click "Save a version now".</div>}
      <ul className="hist-list">
        {versions.map((v, i) => (
          <li key={v.id} className={selected && selected.id === v.id ? "active" : ""}>
            <button className="hist-item" onClick={() => setSelected(selected && selected.id === v.id ? null : v)}>
              <span className="when">{fmt(v.time)}</span>
              <span className="ago">{timeAgo(v.time)}{i === versions.length - 1 && versions.length > 1 ? " · oldest" : ""}</span>
            </button>
            {selected && selected.id === v.id && (
              <div className="hist-detail">
                <div className="hist-preview">
                  {image.loading && <span>Loading…</span>}
                  {image.error && <span className="err">{image.error}</span>}
                  {!image.loading && !image.error && (image.url ? <img src={image.url} alt="" /> : <span>Empty drawing</span>)}
                </div>
                <button className="sb-new" disabled={busy} onClick={() => restore(v)}>{icons.restore} Restore this version</button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
