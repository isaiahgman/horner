import { localStorageNamespace } from "./qa-preview.js";

// Appearance belongs to this browser, independently of the active reading profile.
const key = `${localStorageNamespace}horner-next-ten-appearance`;
const lightQuery = "(prefers-color-scheme: light)";
export type Appearance = "dark" | "light" | "system";
const appearanceListeners = new Set<() => void>();

export function subscribeToAppearance(listener: () => void) {
  appearanceListeners.add(listener);
  return () => { appearanceListeners.delete(listener); };
}

export function currentAppearance(): Appearance {
  const theme = document.documentElement.dataset.theme;
  return theme === "system" || theme === "light" ? theme : "dark";
}

export function currentPalette() {
  return document.documentElement.dataset.palette === "light" ? "light" : "dark";
}

function updateBrowserColor() {
  const theme = currentAppearance();
  const light = theme === "light" || (theme === "system" && window.matchMedia(lightQuery).matches);
  document.documentElement.dataset.palette = light ? "light" : "dark";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", light ? "#ffffff" : "#0d0d0d");
  for (const listener of appearanceListeners) listener();
}

function readAppearance(event?: StorageEvent) {
  if (event && event.key !== key && event.key !== null) return;
  try {
    if (event && event.storageArea !== localStorage) return;
    // Read the latest choice even if another tab queued several changes.
    const saved = localStorage.getItem(key);
    document.documentElement.dataset.theme = saved === "light" || saved === "system" ? saved : "dark";
  } catch {
    // Preserve the current tab's choice when site storage is blocked.
  }
  updateBrowserColor();
}

export function initializeAppearance() {
  const lightSystem = window.matchMedia(lightQuery);
  readAppearance();
  window.addEventListener("storage", readAppearance);
  lightSystem.addEventListener("change", updateBrowserColor);
  return () => {
    window.removeEventListener("storage", readAppearance);
    lightSystem.removeEventListener("change", updateBrowserColor);
  };
}

export function saveAppearance(theme: Appearance): boolean {
  document.documentElement.dataset.theme = theme;
  updateBrowserColor();
  try {
    localStorage.setItem(key, theme);
    return true;
  } catch {
    return false;
  }
}
