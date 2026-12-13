import { useSyncExternalStore } from "react";
import { currentPalette, subscribeToPalette } from "./appearance.js";

export function WelcomeAppearance({ onChange }: { onChange: (theme: "dark" | "light") => void }) {
  const palette = useSyncExternalStore(subscribeToPalette, currentPalette, () => "dark");

  return (
    <div
      className="welcome-appearance"
      role="radiogroup"
      aria-label="Appearance"
      onPointerDown={(event) => {
        if (event.isPrimary && event.button === 0) event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerUp={(event) => {
        // A slide can start on one radio and finish on the other.
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const { left, top, bottom, width } = event.currentTarget.getBoundingClientRect();
        if (event.clientY < top || event.clientY > bottom) return;
        onChange(event.clientX < left + width / 2 ? "dark" : "light");
      }}
    >
      {(["dark", "light"] as const).map((theme) => (
        <label key={theme}>
          <input
            type="radio"
            name="welcome-appearance"
            value={theme}
            checked={palette === theme}
            aria-label={theme === "dark" ? "Dark" : "Light"}
            onChange={() => onChange(theme)}
          />
          <svg viewBox="0 0 24 24" aria-hidden="true">
            {theme === "dark" ? (
              <path d="M20.8 14.2A9 9 0 0 1 9.8 3.2a9 9 0 1 0 11 11Z" />
            ) : (
              <>
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5" />
              </>
            )}
          </svg>
          <span>{theme === "dark" ? "Dark" : "Light"}</span>
        </label>
      ))}
    </div>
  );
}
