import { isQaPreview, qaCommitSha } from "./qa-preview.js";
import type { SyncStatus } from "./sync-status.js";

interface DiagnosticsProps {
  cloudEnabled: boolean;
  status: SyncStatus;
  lastSync: Date | undefined;
  issue: string | undefined;
  storageError: boolean;
}

export function Diagnostics({ cloudEnabled, status, lastSync, issue, storageError }: DiagnosticsProps) {
  const commit = isQaPreview ? qaCommitSha : import.meta.env.VITE_BUILD_SHA;
  return (
    <details className="diagnostics">
      <summary>Diagnostics</summary>
      <dl>
        <dt>Build</dt><dd>{commit?.slice(0, 12) || "Local build"}</dd>
        <dt>Device storage</dt><dd>{storageError ? "Save failed" : "No error reported"}</dd>
        <dt>Cloud</dt>
        <dd>{!cloudEnabled ? "Off" : status === "saved" ? "Up to date"
          : status === "syncing" ? "Checking or saving" : "Unconfirmed"}</dd>
        {cloudEnabled && <>
          <dt>Last sync this session</dt>
          <dd>{lastSync ? <time dateTime={lastSync.toISOString()}>{lastSync.toLocaleString()}</time> : "None yet"}</dd>
          {issue && <><dt>Current issue</dt><dd>{issue}</dd></>}
        </>}
      </dl>
    </details>
  );
}
