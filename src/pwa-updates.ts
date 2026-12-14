import { onVisibleResume } from "./visible-resume.js";

const PWA_UPDATE_CHECK_INTERVAL_MS = 30_000;

export function watchForPwaUpdates(registration: Pick<ServiceWorkerRegistration, "update">): () => void {
  let updateInFlight = false;
  let lastUpdateStartedAt = Number.NEGATIVE_INFINITY;

  return onVisibleResume(() => {
    if (updateInFlight) return;
    const startedAt = performance.now();
    if (startedAt - lastUpdateStartedAt < PWA_UPDATE_CHECK_INTERVAL_MS) return;

    lastUpdateStartedAt = startedAt;
    updateInFlight = true;
    void Promise.resolve()
      .then(() => registration.update())
      .catch(() => undefined)
      .finally(() => {
        updateInFlight = false;
      });
  });
}
