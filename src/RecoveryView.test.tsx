import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import {
  completeNextAdditionalChapter, createInitialState, rolloverIfNeeded, setDailyGoal, setPlannedCompletion,
  type ReadingState,
} from "./domain/state.js";
import { RecoveryView } from "./RecoveryView.js";

function renderCopies(...copies: ReadingState[]) {
  return renderToStaticMarkup(
    <RecoveryView copies={copies} choose={vi.fn()} download={vi.fn()}
      busy={false} account={null} signOut={vi.fn()} error="" />,
  );
}

describe("interrupted reading comparison", () => {
  const day = new Date(2026, 9, 2, 12);

  it("distinguishes empty days that rolled over from different completed chapters", () => {
    const initial = createInitialState(day);
    const copies = (["gospels", "acts"] as const).map(list =>
      rolloverIfNeeded(setPlannedCompletion(initial, list, 0, true), new Date(2026, 9, 3, 12)),
    );
    const html = renderCopies(...copies);
    expect(html).toContain("Previous day · Matthew 1");
    expect(html).toContain("Previous day · Acts 1");
    expect(html).toContain("Matthew 2");
    expect(html).toContain("Acts 2");
  });

  it("keeps extras and the next goal distinct from the active plan", () => {
    const plan = createInitialState(day, { dailyGoal: 15, rolloverHour: 4 });
    const first = setPlannedCompletion(plan, "gospels", 0, true);
    const second = setPlannedCompletion(first, "gospels", 1, true);
    const extra = completeNextAdditionalChapter(second, "gospels", 2);
    const html = renderCopies(first, setDailyGoal(extra, 2));
    expect(html).toContain("2 of 15 read · +1 extra");
    expect(html).toContain("Matthew 1 through Matthew 3 (3)");
    expect(html).toContain("Next goal 2");
  });
});
