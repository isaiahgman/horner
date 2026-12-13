import { useRef, useState } from "react";
import { LIST_IDS } from "./domain/lists.js";
import { DEFAULT_DAILY_GOAL, MAX_DAILY_GOAL } from "./domain/state.js";
import { Engraving } from "./Engraving.js";
import { isQaPreview } from "./qa-preview.js";
import "./plan-picker.css";

const presets = [2, 5, 10, 15];

function describePlan(goal: number) {
  if (goal === 1) return "Start with Matthew 1. Each day you read moves you to the next list.";
  if (goal === 2) return "Start with Matthew 1 and Genesis 1. Next up are Romans 1 and 1 Thessalonians 1.";
  if (goal < LIST_IDS.length) return `Read one chapter from each of the first ${goal} lists. Each day you read moves you to the next ${goal}.`;
  if (goal === 15) return "Read two per list for the first five lists, then one per list. The groups swap after each day you read.";
  const each = Math.floor(goal / LIST_IDS.length);
  const extra = goal % LIST_IDS.length;
  const base = each === 1 ? "one chapter" : `${each} chapters`;
  if (!extra) return `Read ${base} from each of the ten lists. Unread chapters stay in place.`;
  if (extra === 1) return `Read ${base} from each list. One list gets another chapter, starting with Matthew today.`;
  const first = `the first ${extra} lists`;
  return `Read ${base} from every list, plus one more from ${first}. Those lists rotate each day you read.`;
}

export function PlanPicker({ onStart, onSignIn, busy, message }: {
  onStart: (goal: number) => void;
  onSignIn: (goal: number) => void;
  busy: boolean;
  message: string;
}) {
  const [value, setValue] = useState(String(DEFAULT_DAILY_GOAL));
  const input = useRef<HTMLInputElement>(null);
  const goal = Number(value);
  const valid = Number.isInteger(goal) && goal >= 1 && goal <= MAX_DAILY_GOAL;
  const step = (by: number) => setValue(String(Math.max(1, Math.min(MAX_DAILY_GOAL, Math.round(goal) + by))));

  return (
    <main className="plan-picker">
      <header className="plan-intro">
        <h1>
          <svg className="brand-mark" aria-hidden="true" viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round">
            <path d="M14 11Q9 8 2 9v14q6-1 12 2 6-3 12-2V9q-7-1-12 2v14M14 2v6m-3-3h6" />
          </svg>
          Next Ten
        </h1>
        <Engraving />
        <h2 id="plan-question">How many chapters a day?</h2>
      </header>

      <form className="plan-form" aria-labelledby="plan-question" aria-busy={busy} onSubmit={(event) => {
        event.preventDefault();
        if (valid && !busy) onStart(goal);
      }}>
        <div className="plan-stepper">
          <button type="button" aria-label="Decrease chapters" disabled={busy || goal === 1} onClick={() => step(-1)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14" /></svg>
          </button>
          <input
            ref={input}
            aria-label="Daily chapters"
            aria-describedby="plan-description"
            aria-invalid={!valid}
            type="number"
            min={1}
            step={1}
            max={MAX_DAILY_GOAL}
            inputMode="numeric"
            required
            value={value}
            disabled={busy}
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => setValue(event.currentTarget.value)}
          />
          <button type="button" aria-label="Increase chapters" disabled={busy || goal === MAX_DAILY_GOAL} onClick={() => step(1)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M12 5v14" /></svg>
          </button>
        </div>
        <div className="plan-presets" role="group" aria-label="Chapter choices">
          {presets.map((preset) => (
            <button type="button" key={preset} aria-pressed={goal === preset} disabled={busy} onClick={() => setValue(String(preset))}>
              {preset}
            </button>
          ))}
          <button type="button" aria-pressed={valid && !presets.includes(goal)} disabled={busy} onClick={() => {
            input.current?.focus();
            input.current?.select();
          }}>Custom</button>
        </div>
        <p id="plan-description" role="status">
          {valid ? describePlan(goal) : `Enter a whole number from 1 to ${MAX_DAILY_GOAL}.`}
        </p>
        {message && <p className="plan-error" role="alert">{message}</p>}
        <button type="submit" className="plan-start" disabled={!valid || busy}>Start reading</button>
        <p className="plan-hint">Progress saves on this device.</p>
        {!isQaPreview && (
          <>
            <button className="plan-signin" type="button" disabled={!valid || busy} onClick={() => onSignIn(goal)}>
              Sign in with Google
            </button>
            <p className="plan-hint">Start fresh or resume your saved plan.</p>
          </>
        )}
      </form>
    </main>
  );
}

export function GoalPreference({ goal, activeGoal, disabled, onChange }: {
  goal: number;
  activeGoal: number;
  disabled: boolean;
  onChange: (goal: number) => void;
}) {
  return (
    <div className="setting-card preference goal-preference">
      <label htmlFor="daily-goal">Daily chapters</label>
      <select
        id="daily-goal"
        value={goal}
        disabled={disabled}
        aria-describedby={goal !== activeGoal ? "goal-change" : undefined}
        onChange={(event) => onChange(Number(event.currentTarget.value))}
      >
        {Array.from({ length: MAX_DAILY_GOAL }, (_, index) => (
          <option key={index} value={index + 1}>{index + 1}</option>
        ))}
      </select>
      {goal !== activeGoal && (
        <p id="goal-change" role="status">Today stays at {activeGoal}. Your next reading day starts with {goal}.</p>
      )}
    </div>
  );
}
