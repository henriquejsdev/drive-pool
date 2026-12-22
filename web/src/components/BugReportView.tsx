// language: TypeScript, file: web/src/components/BugReportView.tsx
import { useEffect, useMemo, useState } from "react";
import { type DaemonStatus, getStatus } from "../api.ts";
import { useT } from "../i18n.ts";
import type { Prefs } from "../prefs.ts";

export function BugReportView({ prefs }: { prefs: Prefs }) {
  const t = useT();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [status, setStatus] = useState<DaemonStatus | null>(null);
  const [copied, setCopied] = useState(false);
  const [reportCopied, setReportCopied] = useState(false);

  useEffect(() => {
    getStatus()
      .then(setStatus)
      .catch(() => undefined);
  }, []);

  const diagnostics = useMemo(
    () =>
      [
        `drive-pool ${status?.version ?? "?"}`,
        `daemon: ${status?.daemon ?? "?"}`,
        `accounts: ${status?.accounts ?? "?"}  files: ${status?.files ?? "?"}  bytes: ${status?.bytes ?? "?"}`,
        `theme: ${prefs.theme}  lang: ${prefs.lang}`,
        `ua: ${navigator.userAgent}`,
      ].join("\n"),
    [status, prefs],
  );

  const issueUrl = status?.repoUrl
    ? `${status.repoUrl}/issues/new?title=${encodeURIComponent(title || "bug: ")}&body=${encodeURIComponent(
        `### ${t("reportDescription")}\n${body}\n\n### ${t("reportDiagnostics")}\n\`\`\`\n${diagnostics}\n\`\`\`\n`,
      )}`
    : null;

  const copy = async () => {
    await navigator.clipboard.writeText(diagnostics);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  // full markdown report: paste it anywhere when the GitHub link 404s (private repo,
  // wrong account) instead of retyping title, description and diagnostics by hand
  const copyReport = async () => {
    const md = `# ${title || "bug: "}\n\n${body}\n\n### ${t("reportDiagnostics")}\n\`\`\`\n${diagnostics}\n\`\`\`\n`;
    await navigator.clipboard.writeText(md);
    setReportCopied(true);
    window.setTimeout(() => setReportCopied(false), 1500);
  };

  return (
    <div className="view">
      <div className="toolbar">
        <h1>{t("navBug")}</h1>
      </div>
      <section className="card">
        <h3>{t("bugTab")}</h3>
        <label className="field">
          <span>{t("bugTitle")}</span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t("bugTitlePlaceholder")} />
        </label>
        <label className="field">
          <span>{t("bugDescribe")}</span>
          <textarea rows={6} value={body} onChange={(e) => setBody(e.target.value)} />
          <small className="muted">{t("describeHint")}</small>
        </label>
      </section>

      <section className="card">
        <h3>{t("diagnostics")}</h3>
        <pre className="diag">{diagnostics}</pre>
        <div className="row">
          <button className="btn ghost" onClick={() => void copy()}>
            {copied ? t("copied") : t("copyDiagnostics")}
          </button>
          <button className="btn ghost" onClick={() => void copyReport()}>
            {reportCopied ? t("reportCopied") : t("copyReport")}
          </button>
          <button
            className="btn"
            disabled={!issueUrl}
            title={issueUrl ? undefined : t("issueNeedsRepo")}
            onClick={() => issueUrl && window.open(issueUrl, "_blank", "noopener")}
          >
            {t("openIssue")}
          </button>
        </div>
        {issueUrl ? <p className="muted small">{t("issuePrivateHint")}</p> : null}
        {!issueUrl && <p className="muted">{t("issueNeedsRepo")}</p>}
      </section>
    </div>
  );
}
