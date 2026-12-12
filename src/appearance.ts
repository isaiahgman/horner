import { localStorageNamespace } from "./qa-preview.js";

// Appearance belongs to this browser, independently of the active reading profile.
const key = `${localStorageNamespace}horner-next-ten-appearance`;
const lightQuery = "(prefers-color-scheme: light)";

function updateBrowserColor() {
  const theme = document.documentElement.dataset.theme;
  const light = theme === "light" || (theme === "system" && window.matchMedia(lightQuery).matches);
  document.documentElement.dataset.palette = light ? "light" : "dark";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", light ? "#ffffff" : "#0d0d0d");
}

export function initializeAppearance() {
  const lightSystem = window.matchMedia(lightQuery);
  try {
    const saved = localStorage.getItem(key);
    if (saved === "light" || saved === "system") document.documentElement.dataset.theme = saved;
  } catch {
    // Keep the HTML default when site storage is blocked.
  }
  updateBrowserColor();
  lightSystem.addEventListener("change", updateBrowserColor);
  return () => lightSystem.removeEventListener("change", updateBrowserColor);
}

export function saveAppearance(theme: string): boolean {
  document.documentElement.dataset.theme = theme;
  updateBrowserColor();
  try {
    localStorage.setItem(key, theme);
    return true;
  } catch {
    return false;
  }
}
