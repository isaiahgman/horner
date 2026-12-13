import { useSyncExternalStore } from "react";
import { currentAppearance, currentPalette, subscribeToAppearance, type Appearance } from "./appearance.js";

const palettes = ["dark", "light"] as const;
const settings = [...palettes, "system"] as const;
const labels = { dark: "Dark", light: "Light", system: "System" };

export function AppearanceSlider({ includeSystem = false, onChange }: {
  includeSystem?: boolean;
  onChange: (theme: Appearance) => void;
}) {
  const choices = includeSystem ? settings : palettes;
  // Welcome previews the effective colors. Settings shows the reader's preference.
  const selected = useSyncExternalStore(
    subscribeToAppearance, includeSystem ? currentAppearance : currentPalette, () => "dark",
  );

  return (
    <div
      className="appearance-slider"
      data-selected={selected}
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
        const index = Math.floor((event.clientX - left) / width * choices.length);
        const choice = choices[Math.max(0, Math.min(index, choices.length - 1))];
        if (choice) onChange(choice);
      }}
    >
      {choices.map((theme) => (
        <label key={theme}>
          <input
            type="radio"
            name="appearance"
            value={theme}
            checked={selected === theme}
            aria-label={labels[theme]}
            onChange={() => onChange(theme)}
          />
          <svg viewBox="0 0 24 24" aria-hidden="true">
            {theme === "dark" && (
              <path d="M20.8 14.2A9 9 0 0 1 9.8 3.2a9 9 0 1 0 11 11Z" />
            )}
            {theme === "light" && (
              <>
                <circle cx="12" cy="12" r="4" />
                <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5" />
              </>
            )}
            {theme === "system" && (
              <>
                <circle cx="12" cy="12" r="9" />
                <path d="M12 3a9 9 0 0 0 0 18Z" stroke="none" fill="currentColor" />
              </>
            )}
          </svg>
          <span>{labels[theme]}</span>
        </label>
      ))}
    </div>
  );
}
