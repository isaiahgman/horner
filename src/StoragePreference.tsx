import { useEffect, useState } from "react";

type StorageStatus = "checking" | "available" | "requesting" | "granted" | "denied" | "unavailable" | "error";

const labels: Record<StorageStatus, string> = {
  checking: "Checking storage…",
  available: "Request persistent storage",
  requesting: "Requesting storage…",
  granted: "Persistent storage is on",
  denied: "Request persistent storage",
  unavailable: "Persistent storage unavailable",
  error: "Retry storage request",
};

export function StoragePreference() {
  const [status, setStatus] = useState<StorageStatus>("checking");

  useEffect(() => {
    let active = true;
    const check = async () => {
      try {
        const storage = navigator.storage;
        const granted = await storage?.persisted?.();
        if (active) setStatus(granted ? "granted" : typeof storage?.persist === "function" ? "available" : "unavailable");
      } catch {
        if (active) setStatus("unavailable");
      }
    };
    void check();
    return () => { active = false; };
  }, []);

  const request = async () => {
    setStatus("requesting");
    try {
      setStatus(await navigator.storage.persist() ? "granted" : "denied");
    } catch {
      setStatus("error");
    }
  };

  const canRequest = status === "available" || status === "denied" || status === "error";
  const label = (
    <>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d={status === "granted"
          ? "M12 2 4 5v6q0 7 8 11 8-4 8-11V5ZM8.5 12l2.5 2.5 5-5"
          : "M12 2 4 5v6q0 7 8 11 8-4 8-11V5Z"} />
      </svg>
      {labels[status]}
    </>
  );
  return (
    <div className="storage-preference" aria-live="polite">
      {canRequest ? <button type="button" onClick={request}>{label}</button> : <span>{label}</span>}
      {status === "denied" && <p>This browser declined the request. Keep a separate backup of your progress.</p>}
      {status === "error" && <p>The browser couldn’t change this setting. Try again or export a backup.</p>}
      {status === "unavailable" && <p>Export a backup to keep a copy outside this browser.</p>}
    </div>
  );
}
