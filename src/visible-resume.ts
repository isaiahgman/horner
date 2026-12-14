/** Focus and visibility can arrive together. Each subscriber owns its retry policy. */
export function onVisibleResume(callback: () => void): () => void {
  const { document, window } = globalThis;
  const resume = () => {
    if (!document.hidden) callback();
  };
  window.addEventListener("focus", resume);
  document.addEventListener("visibilitychange", resume);
  return () => {
    window.removeEventListener("focus", resume);
    document.removeEventListener("visibilitychange", resume);
  };
}
