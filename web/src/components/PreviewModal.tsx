// language: TypeScript, file: web/src/components/PreviewModal.tsx
// Drive-style preview: image with zoom/pan/rotate, video and audio streaming through
// /files/preview (Range-capable), PDF in an iframe, text/code fetched as a partial read.
// Escape closes, arrows walk through the current folder's files.
import {
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { type FileEntry, downloadUrl, formatBytes, previewUrl } from "../api.ts";
import { canPreview, fileType, viewerKind } from "../filetypes.ts";
import { useT } from "../i18n.ts";
import { Icon } from "./Icon.tsx";

interface Props {
  file: FileEntry;
  siblings: FileEntry[];
  onSelect: (file: FileEntry) => void;
  onClose: () => void;
}

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 8;
const TEXT_PREVIEW_BYTES = 512 * 1024;

interface TextState {
  status: "loading" | "ready" | "error";
  text: string;
  truncated: boolean;
}

function clampZoom(z: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
}

export function PreviewModal({ file, siblings, onSelect, onClose }: Props) {
  const t = useT();
  const type = fileType(file.path, file.mime);
  const viewer = viewerKind(file.path, file.mime);
  const previewable = canPreview(file.path, file.mime);
  const name = file.path.slice(file.path.lastIndexOf("/") + 1);

  const index = useMemo(() => siblings.findIndex((s) => s.path === file.path), [siblings, file.path]);
  const hasPrev = index > 0;
  const hasNext = index >= 0 && index < siblings.length - 1;

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [rotation, setRotation] = useState(0);
  const [dragging, setDragging] = useState(false);
  const dragStart = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const [mediaError, setMediaError] = useState(false);
  const [textState, setTextState] = useState<TextState>({ status: "loading", text: "", truncated: false });

  // reset the viewer every time the selected file changes
  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setRotation(0);
    setDragging(false);
    dragStart.current = null;
    setMediaError(false);
  }, [file.path]);

  // lock background scroll while the modal is open
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  // text/code/csv: fetch the first TEXT_PREVIEW_BYTES via Range
  useEffect(() => {
    if (viewer !== "text") return;
    const ctrl = new AbortController();
    setTextState({ status: "loading", text: "", truncated: false });
    fetch(previewUrl(file.path), {
      headers: { range: `bytes=0-${TEXT_PREVIEW_BYTES - 1}` },
      signal: ctrl.signal,
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`${res.status}`);
        const buf = await res.arrayBuffer();
        const truncated = res.status === 206;
        const text = new TextDecoder("utf-8", { fatal: false }).decode(buf);
        setTextState({ status: "ready", text, truncated });
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setTextState({ status: "error", text: "", truncated: false });
      });
    return () => ctrl.abort();
  }, [file.path, viewer]);

  const zoomBy = useCallback((factor: number) => {
    setZoom((z) => {
      const next = clampZoom(z * factor);
      if (next <= 1) setPan({ x: 0, y: 0 });
      return next;
    });
  }, []);

  const resetView = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setRotation(0);
  }, []);

  const goPrev = useCallback(() => {
    if (hasPrev) onSelect(siblings[index - 1]);
  }, [hasPrev, index, onSelect, siblings]);

  const goNext = useCallback(() => {
    if (hasNext) onSelect(siblings[index + 1]);
  }, [hasNext, index, onSelect, siblings]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowLeft") {
        if (hasPrev) {
          e.preventDefault();
          goPrev();
        }
      } else if (e.key === "ArrowRight") {
        if (hasNext) {
          e.preventDefault();
          goNext();
        }
      } else if (viewer === "image") {
        if (e.key === "+" || e.key === "=") {
          e.preventDefault();
          zoomBy(1.25);
        } else if (e.key === "-" || e.key === "_") {
          e.preventDefault();
          zoomBy(0.8);
        } else if (e.key === "0") {
          e.preventDefault();
          resetView();
        } else if (e.key.toLowerCase() === "r") {
          e.preventDefault();
          setRotation((r) => (r + 90) % 360);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [goNext, goPrev, hasNext, hasPrev, onClose, resetView, viewer, zoomBy]);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (zoom <= 1 || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStart.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
    setDragging(true);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const start = dragStart.current;
    if (!start) return;
    setPan({ x: start.px + (e.clientX - start.x), y: start.py + (e.clientY - start.y) });
  };

  const endDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragStart.current) return;
    dragStart.current = null;
    setDragging(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const onWheel = (e: ReactWheelEvent<HTMLDivElement>) => {
    if (viewer !== "image") return;
    zoomBy(e.deltaY < 0 ? 1.12 : 1 / 1.12);
  };

  const onDoubleClick = () => {
    if (zoom === 1) {
      setZoom(2);
    } else {
      setZoom(1);
      setPan({ x: 0, y: 0 });
    }
  };

  const unsupported = !previewable || viewer === "none";

  return (
    <div
      className="preview-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={name}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="preview-modal">
        <header className="preview-head">
          <span className={`preview-file-icon ${type.className}`}>
            <Icon name={type.icon} size={20} />
          </span>
          <div className="preview-title">
            <strong title={file.path}>{name}</strong>
            <span className="preview-meta">
              {formatBytes(file.size)} · {file.account}
              {file.version > 1 ? ` · v${file.version}` : ""}
              {index >= 0 ? ` · ${t("previewPosition", { i: index + 1, n: siblings.length })}` : ""}
            </span>
          </div>
          <div className="preview-actions">
            {!unsupported && (
              <a
                className="btn ghost"
                href={previewUrl(file.path)}
                target="_blank"
                rel="noopener noreferrer"
                title={t("openInBrowser")}
              >
                <Icon name="external" /> <span className="hide-sm">{t("openInBrowser")}</span>
              </a>
            )}
            <a className="btn ghost" href={downloadUrl(file.path)} download title={t("download")}>
              <Icon name="download" /> <span className="hide-sm">{t("download")}</span>
            </a>
            <button className="icon-btn" onClick={onClose} title={t("close")} aria-label={t("close")}>
              <Icon name="x" size={18} />
            </button>
          </div>
        </header>

        <div className="preview-body">
          {hasPrev && (
            <button className="preview-nav prev" onClick={goPrev} title={t("previous")} aria-label={t("previous")}>
              <Icon name="chevron-left" size={22} />
            </button>
          )}
          {hasNext && (
            <button className="preview-nav next" onClick={goNext} title={t("next")} aria-label={t("next")}>
              <Icon name="chevron-right" size={22} />
            </button>
          )}

          {unsupported ? (
            <div className="preview-empty">
              <span className={`preview-big-icon ${type.className}`}>
                <Icon name={type.icon} size={56} />
              </span>
              <p>{t("previewUnsupported")}</p>
              <a className="btn" href={downloadUrl(file.path)} download>
                <Icon name="download" /> {t("download")}
              </a>
            </div>
          ) : mediaError ? (
            <div className="preview-empty">
              <span className="preview-big-icon kind-other">
                <Icon name="info" size={48} />
              </span>
              <p>{t("previewError")}</p>
              <div className="preview-empty-actions">
                <a className="btn" href={downloadUrl(file.path)} download>
                  <Icon name="download" /> {t("download")}
                </a>
                <a className="btn ghost" href={previewUrl(file.path)} target="_blank" rel="noopener noreferrer">
                  <Icon name="external" /> {t("openInBrowser")}
                </a>
              </div>
            </div>
          ) : viewer === "image" ? (
            <div
              className={`preview-stage image ${dragging ? "dragging" : ""}`}
              onWheel={onWheel}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              onDoubleClick={onDoubleClick}
            >
              <img
                className="preview-image"
                src={previewUrl(file.path)}
                alt={name}
                draggable={false}
                onError={() => setMediaError(true)}
                style={{
                  transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom}) rotate(${rotation}deg)`,
                }}
              />
              <div className="preview-tools" onClick={(e) => e.stopPropagation()}>
                <button className="icon-btn" onClick={() => zoomBy(0.8)} title={t("zoomOut")} aria-label={t("zoomOut")}>
                  <Icon name="zoom-out" />
                </button>
                <span className="preview-zoom">{Math.round(zoom * 100)}%</span>
                <button className="icon-btn" onClick={() => zoomBy(1.25)} title={t("zoomIn")} aria-label={t("zoomIn")}>
                  <Icon name="zoom-in" />
                </button>
                <button
                  className="icon-btn"
                  onClick={() => setRotation((r) => (r + 90) % 360)}
                  title={t("rotate")}
                  aria-label={t("rotate")}
                >
                  <Icon name="rotate" />
                </button>
                <button className="icon-btn" onClick={resetView} title={t("resetView")} aria-label={t("resetView")}>
                  <span className="reset-label">1:1</span>
                </button>
              </div>
              <span className="preview-hint">{t("previewZoomHint")}</span>
            </div>
          ) : viewer === "video" ? (
            <div className="preview-stage video">
              <video
                key={file.path}
                className="preview-video"
                src={previewUrl(file.path)}
                controls
                autoPlay
                playsInline
                preload="metadata"
                onError={() => setMediaError(true)}
              />
            </div>
          ) : viewer === "audio" ? (
            <div className="preview-stage audio">
              <span className={`preview-big-icon ${type.className}`}>
                <Icon name="audio" size={64} />
              </span>
              <strong className="preview-audio-name">{name}</strong>
              <audio
                key={file.path}
                className="preview-audio"
                src={previewUrl(file.path)}
                controls
                autoPlay
                preload="metadata"
                onError={() => setMediaError(true)}
              />
            </div>
          ) : viewer === "pdf" ? (
            <div className="preview-stage pdf">
              <iframe className="preview-pdf" src={previewUrl(file.path)} title={name} />
            </div>
          ) : (
            <div className="preview-stage text">
              {textState.status === "loading" && <p className="muted">{t("previewLoading")}</p>}
              {textState.status === "error" && <p className="preview-error-text">{t("previewError")}</p>}
              {textState.status === "ready" && (
                <>
                  {textState.truncated && <p className="preview-truncated">{t("previewTruncated")}</p>}
                  <pre className="preview-text">{textState.text}</pre>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
