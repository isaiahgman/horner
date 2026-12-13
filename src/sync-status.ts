import { useState } from "react";

export type SyncStatus = "local" | "syncing" | "saved" | "offline" | "denied" | "error";

export const SYNC_LABELS = {
  local: "Device only",
  saved: "Cloud saved",
  syncing: "Syncing with cloud…",
  offline: "Cloud unavailable",
  error: "Cloud copy needs attention",
} satisfies Record<Exclude<SyncStatus, "denied">, string>;

export class CloudOperationTimeoutError extends Error {}

// Keep only a fixed category. SDK messages can contain private data.
export function describeCloudFailure(error: unknown): string {
  if (error instanceof CloudOperationTimeoutError) return "Cloud request timed out";
  const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
  switch (code) {
    case "resource-exhausted":
    case "firestore/resource-exhausted":
      return "Cloud quota reached or requests limited";
    case "unavailable":
    case "firestore/unavailable":
      return "Cloud service unavailable";
    case "unauthenticated":
    case "firestore/unauthenticated":
      return "Sign-in required";
    default:
      return "Cloud check or save failed";
  }
}

export function useSyncStatus() {
  const [syncStatus, setStatus] = useState<SyncStatus>("local");
  const [lastSync, setLastSync] = useState<Date>();
  const [issue, setIssue] = useState<string>();

  // Called only after the app's existing active-profile and write-order checks.
  function setSyncStatus(status: SyncStatus, failure?: unknown) {
    setStatus(status);
    if (status === "saved") setLastSync(new Date());
    switch (status) {
      case "offline":
        setIssue(failure === undefined ? "Sync unavailable" : describeCloudFailure(failure));
        break;
      case "error":
        setIssue("Unreadable cloud copy");
        break;
      case "denied":
        setIssue("Access or version needs review");
        break;
      default:
        setIssue(undefined);
    }
  }

  function resetDiagnostics() {
    setLastSync(undefined);
    setIssue(undefined);
  }

  return { syncStatus, setSyncStatus, resetDiagnostics, lastSync, issue };
}
