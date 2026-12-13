import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { LIST_IDS } from "./domain/lists.js";
import { DEFAULT_DAILY_GOAL, MAX_DAILY_GOAL } from "./domain/state.js";
import { Engraving } from "./Engraving.js";
import { AppearanceSlider } from "./AppearanceSlider.js";
import type { Appearance } from "./appearance.js";
import { isQaPreview } from "./qa-preview.js";
import "./plan-picker.css";

const presets = [2, 5, 10, 15];

function describePlan(goal: number, editing: boolean) {
  // Returning readers have their own positions in each list.
  if (editing && goal === 1) return "Read one chapter a day, moving through all ten lists in order.";
  if (editing && goal < LIST_IDS.length) return `Read one chapter from each of ${goal} lists. Each day you read moves you to the next ${goal}.`;
  if (goal === 1) return "Start with Matthew 1. Each day you read moves you to the next list.";
  if (goal === 2) return "Start with Matthew 1 and Genesis 1. Next up are Romans 1 and 1 Thessalonians 1.";
  if (goal < LIST_IDS.length) return `Read one chapter from each of the first ${goal} lists. Each day you read moves you to the next ${goal}.`;
  if (goal === 15) return "Read two per list for the first five lists, then one per list. The groups swap after each day you read.";
  const each = Math.floor(goal / LIST_IDS.length);
  const extra = goal % LIST_IDS.length;
  const base = each === 1 ? "one chapter" : `${each} chapters`;
  if (!extra) return `Read ${base} from each of the ten lists. Unread chapters stay in place.`;
  if (extra === 1) return `Read ${base} from each list. Take one more chapter from a different list each reading day.`;
  const first = `the first ${extra} lists`;
  return `Read ${base} from every list, plus one more from ${first}. Those lists rotate each day you read.`;
}

type PlanPickerProps = {
  busy: boolean;
  onSubmit: (goal: number) => void;
} & (
  | { mode: "welcome"; message: string; onSignIn: (goal: number) => void; onAppearanceChange: (theme: Appearance) => void }
  | { mode: "edit"; savedGoal: number; activeGoal: number; started: boolean; onCancel: () => void }
);

function changeTiming(goal: number, { activeGoal, savedGoal, started }: Extract<PlanPickerProps, { mode: "edit" }>) {
  if (goal === activeGoal && savedGoal !== activeGoal) return "Saving this goal cancels the scheduled change.";
  if (goal === activeGoal) return "This is your current daily goal.";
  if (started || goal === savedGoal) return `Today stays at ${activeGoal}. Your next reading day starts with ${goal}.`;
  return "Your new goal applies today. Your place in each list stays the same.";
}

export function PlanPicker(props: PlanPickerProps) {
  const { busy } = props;
  const editing = props.mode === "edit";
  const Container = editing ? "div" : "main";
  const [value, setValue] = useState(String(editing ? props.savedGoal : DEFAULT_DAILY_GOAL));
  const input = useRef<HTMLInputElement>(null);
  const goal = Number(value);
  const valid = Number.isInteger(goal) && goal >= 1 && goal <= MAX_DAILY_GOAL;
  const canSubmit = valid && !busy && (!editing || goal !== props.savedGoal);
  const step = (by: number) => setValue(String(Math.max(1, Math.min(MAX_DAILY_GOAL, Math.round(goal) + by))));

  return (
    <Container className="plan-picker">
      <header className="plan-intro">
        <div className="plan-masthead">
          <h1>
            <svg className="brand-mark" aria-hidden="true" viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round">
              <path d="M14 11Q9 8 2 9v14q6-1 12 2 6-3 12-2V9q-7-1-12 2v14M14 2v6m-3-3h6" />
            </svg>
            Next Ten
          </h1>
          {!editing && <AppearanceSlider onChange={props.onAppearanceChange} />}
        </div>
        <Engraving />
        <h2 id="plan-question" tabIndex={editing ? -1 : undefined}>How many chapters a day?</h2>
      </header>

      <form className="plan-form" aria-labelledby="plan-question" aria-busy={busy} onSubmit={(event) => {
        event.preventDefault();
        if (canSubmit) props.onSubmit(goal);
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
          {valid ? describePlan(goal, editing) : `Enter a whole number from 1 to ${MAX_DAILY_GOAL}.`}
        </p>
        {!editing && props.message && <p className="plan-error" role="alert">{props.message}</p>}
        <button type="submit" className="plan-start" disabled={!canSubmit}>
          {editing ? "Save changes" : "Start reading"}
        </button>
        {editing ? (
          <>
            <p className="plan-hint" role="status">{valid ? changeTiming(goal, props) : "Your saved goal is unchanged."}</p>
            <button className="plan-secondary" type="button" onClick={props.onCancel}>Cancel</button>
          </>
        ) : (
          <>
            <p className="plan-hint">Progress saves on this device.</p>
            {!isQaPreview && (
              <>
                <button className="plan-secondary" type="button" disabled={!canSubmit} onClick={() => props.onSignIn(goal)}>
                  Sign in with Google
                </button>
                <p className="plan-hint">Start fresh or resume your saved plan.</p>
              </>
            )}
          </>
        )}
      </form>
    </Container>
  );
}

export function GoalPreference({ goal, activeGoal, started, disabled, onChange }: {
  goal: number;
  activeGoal: number;
  started: boolean;
  disabled: boolean;
  onChange: (goal: number) => void;
}) {
  const [editing, setEditing] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const modal = dialog.current;
    if (!modal) return;
    const opener = trigger.current;
    modal.showModal();
    modal.querySelector("h2")?.focus({ preventScroll: true });
    return () => {
      modal.close();
      opener?.focus({ preventScroll: true });
    };
  }, [editing]);

  return (
    <div className="setting-card preference goal-preference">
      <button
        className="goal-trigger"
        type="button"
        ref={trigger}
        aria-label="Change daily chapters"
        aria-haspopup="dialog"
        aria-describedby={goal === activeGoal ? "saved-goal" : "goal-change"}
        disabled={disabled}
        onClick={() => setEditing(true)}
      >
        Change daily chapters
        <span id="saved-goal">
          {goal}
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m15 5 4 4M4 16l-1 5 5-1L20 8a2.83 2.83 0 0 0-4-4Z" />
          </svg>
        </span>
      </button>
      {goal !== activeGoal && (
        <p id="goal-change" role="status">Today stays at {activeGoal}. Your next reading day starts with {goal}.</p>
      )}
      {editing && createPortal(
        <dialog className="app-shell plan-dialog" ref={dialog} aria-labelledby="plan-question" onCancel={() => setEditing(false)}>
          <PlanPicker
            mode="edit"
            savedGoal={goal}
            activeGoal={activeGoal}
            started={started}
            busy={disabled}
            onCancel={() => setEditing(false)}
            onSubmit={(nextGoal) => {
              onChange(nextGoal);
              setEditing(false);
            }}
          />
        </dialog>,
        document.body,
      )}
    </div>
  );
}
