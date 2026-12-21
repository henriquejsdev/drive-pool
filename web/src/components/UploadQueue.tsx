// language: TypeScript, file: web/src/components/UploadQueue.tsx
import { formatBytes } from "../api.ts";
import { useT } from "../i18n.ts";

export interface QueueItem {
  id: string;
  name: string;
  target: string;
  size: number;
  progress: number;
  status: "uploading" | "done" | "error";
  account?: string;
  error?: string;
}

interface Props {
  items: QueueItem[];
  onClear: () => void;
}

export function UploadQueue({ items, onClear }: Props) {
  const t = useT();
  if (items.length === 0) return null;
  const active = items.filter((it) => it.status === "uploading").length;

  return (
    <section className="queue">
      <div className="panel-head">
        <h2>
          {t("transfers")} {active > 0 && <span className="muted">{t("inProgress", { n: active })}</span>}
        </h2>
        <button className="link" onClick={onClear}>
          {t("clearDone")}
        </button>
      </div>
      <ul>
        {items.map((it) => (
          <li key={it.id} className={it.status}>
            <div className="queue-line">
              <span className="queue-name" title={it.target}>
                {it.name}
              </span>
              <span className="queue-size muted">{formatBytes(it.size)}</span>
              <span className={`queue-state ${it.status}`}>
                {it.status === "uploading" && `${Math.round(it.progress * 100)}%`}
                {it.status === "done" && `→ ${it.account}`}
                {it.status === "error" && it.error}
              </span>
            </div>
            <div className="bar small">
              <div className="fill" style={{ width: `${it.progress * 100}%` }} />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
