import { useLayoutEffect, useRef, useState } from "react";

import { READING_LIST_BY_ID, type ListId } from "./domain/lists.js";
import {
  dailyGoal,
  extraCount,
  MAX_COMPLETED_CHAPTERS_PER_LIST_PER_SESSION,
  plannedCompletedCount,
  plannedCount,
  type ReadingSession,
} from "./domain/state.js";
import { Engraving } from "./Engraving.js";
import { AdditionalChapterRow, SessionRows } from "./ReadingRows.js";
import { formatDate, formatHour } from "./reading-format.js";

function initialAdditionalRevealCount(completedAdditional: number): number {
  const completeBatches = Math.ceil(completedAdditional / 3);
  return Math.min(
    Math.max(3, completeBatches * 3),
    MAX_COMPLETED_CHAPTERS_PER_LIST_PER_SESSION - 1,
  );
}

// Owned above tab navigation so switching to History preserves the open batch.
export function useContinuation() {
  const [expandedListId, setExpandedListId] = useState<ListId | null>(null);
  const [revealedAdditionalCounts, setRevealedAdditionalCounts] = useState<
    Partial<Record<ListId, number>>
  >({});
  const [showEarlierAdditional, setShowEarlierAdditional] = useState(false);

  function close() {
    setExpandedListId(null);
    setShowEarlierAdditional(false);
  }

  function clear() {
    close();
    setRevealedAdditionalCounts({});
  }

  function open(listId: ListId, completedAdditional: number) {
    setRevealedAdditionalCounts((current) => ({
      ...current,
      [listId]: Math.max(
        current[listId] ?? 0,
        initialAdditionalRevealCount(completedAdditional),
      ),
    }));
    setShowEarlierAdditional(false);
    setExpandedListId(listId);
  }

  function showNext(session: ReadingSession, listId: ListId) {
    const minimum = initialAdditionalRevealCount(extraCount(session, listId));
    const limit = MAX_COMPLETED_CHAPTERS_PER_LIST_PER_SESSION - plannedCount(session, listId);
    setRevealedAdditionalCounts((current) => ({
      ...current,
      [listId]: Math.min(Math.max(current[listId] ?? 0, minimum) + 3, limit),
    }));
    setShowEarlierAdditional(false);
  }

  return {
    expandedListId, revealedAdditionalCounts, showEarlierAdditional,
    open, close, clear, showNext,
    toggleEarlier: () => setShowEarlierAdditional((visible) => !visible),
  };
}

function ReadingProgress({ completed, goal }: { readonly completed: number; readonly goal: number }) {
  if (goal > 20) {
    return (
      <svg className="progress-track continuous" viewBox={`0 0 ${goal} 1`} preserveAspectRatio="none" aria-hidden="true">
        <rect width={completed} height="1" fill="var(--ink)" />
      </svg>
    );
  }
  return (
    <span className="progress-track" aria-hidden="true">
      {Array.from({ length: goal }, (_, index) => (
        <span key={index} className={index < completed ? "filled" : ""} />
      ))}
    </span>
  );
}

function AdditionalReadingPanel({
  session,
  listId,
  revealedCount,
  showEarlier,
  interactive,
  onToggleEarlier,
  onShowNext,
  onCollapse,
  onComplete,
  onUndo,
}: {
  readonly session: ReadingSession;
  readonly listId: ListId;
  readonly revealedCount: number;
  readonly showEarlier: boolean;
  readonly interactive: boolean;
  readonly onToggleEarlier: () => void;
  readonly onShowNext: () => void;
  readonly onCollapse: () => void;
  readonly onComplete: (expectedCompletedCount: number) => void;
  readonly onUndo: (expectedCompletedCount: number) => void;
}) {
  const panel = useRef<HTMLElement>(null);
  const focusNext = useRef(false);
  // Keep navigation changes separate from ordinary chapter taps.
  useLayoutEffect(() => {
    const root = panel.current;
    if (!root) return;
    if (showEarlier) {
      root.querySelector(".additional-row")?.scrollIntoView({ block: "nearest" });
      return;
    }
    const target = root.querySelector<HTMLButtonElement>(
      '.additional-check[aria-checked="false"]:enabled, .show-next-button',
    ) ?? root.querySelector<HTMLButtonElement>(".additional-check:enabled");
    if (focusNext.current) {
      focusNext.current = false;
      target?.focus({ preventScroll: true });
    }
    (target?.closest(".additional-row") ?? target)?.scrollIntoView({ block: "nearest" });
  }, [listId, revealedCount, showEarlier]);
  const completed = session.completedCounts[listId];
  const additional = extraCount(session, listId);
  const planned = plannedCount(session, listId);
  const boundedRevealed = Math.min(
    Math.max(revealedCount, initialAdditionalRevealCount(additional)),
    MAX_COMPLETED_CHAPTERS_PER_LIST_PER_SESSION - planned,
  );
  // Keep the latest completed chapter, the next chapter, and a small preview
  // visible as the reader undoes across previously revealed batch boundaries.
  const compactVisibleEnd = Math.min(
    boundedRevealed,
    Math.max(6, additional + 3),
  );
  const compactedCount = Math.max(0, compactVisibleEnd - 6);
  const hiddenCount = showEarlier ? 0 : compactedCount;
  const visibleEnd = showEarlier ? boundedRevealed : compactVisibleEnd;
  const offsets = Array.from(
    { length: visibleEnd - hiddenCount },
    (_, index) => hiddenCount + index + planned,
  );
  const listName = READING_LIST_BY_ID[listId].name;
  const panelId = `continue-${session.readingDate}-${listId}`;
  const headingId = `${panelId}-heading`;
  const nextBatchSize = Math.min(3, MAX_COMPLETED_CHAPTERS_PER_LIST_PER_SESSION - planned - boundedRevealed);
  const canRevealNextBatch = additional >= boundedRevealed && nextBatchSize > 0;

  return (
    <section
      ref={panel}
      className="continuation-panel"
      id={panelId}
      aria-labelledby={headingId}
    >
      <div className="continuation-heading">
        <h3 id={headingId}>More from {listName}</h3>
        <span role="status">{additional} today</span>
      </div>

      {compactedCount > 0 && (
        <button
          className="earlier-chapters-button"
          type="button"
          aria-expanded={showEarlier}
          aria-controls={`${panelId}-chapters`}
          onClick={() => {
            focusNext.current = showEarlier;
            onToggleEarlier();
          }}
        >
          {showEarlier ? "Hide" : "Show"} {compactedCount} earlier additional {compactedCount === 1 ? "chapter" : "chapters"}
        </button>
      )}

      <div className="additional-list" id={`${panelId}-chapters`}>
        {offsets.map((offset) => {
          const checked = offset < completed;
          const isLatestCompleted = checked && offset === completed - 1;
          const isNext = !checked && offset === completed;
          return (
            <AdditionalChapterRow
              key={offset}
              session={session}
              listId={listId}
              offset={offset}
              checked={checked}
              interactive={interactive && (isLatestCompleted || isNext)}
              onChange={(nextChecked) => {
                if (nextChecked) onComplete(completed);
                else onUndo(completed);
              }}
            />
          );
        })}
      </div>

      {canRevealNextBatch && (
        <button className="show-next-button" type="button" onClick={() => {
          focusNext.current = true;
          onShowNext();
        }}>
          Show next {nextBatchSize} {nextBatchSize === 1 ? "chapter" : "chapters"}
        </button>
      )}
      {completed === MAX_COMPLETED_CHAPTERS_PER_LIST_PER_SESSION && (
        <p className="continuation-limit" role="status">
          This reading day has reached the per-list safety limit.
        </p>
      )}
      <button className="collapse-continuation" type="button" onClick={() => {
        const toggle = panel.current?.parentElement?.querySelector<HTMLButtonElement>(".continue-button");
        onCollapse();
        toggle?.focus({ preventScroll: true });
        toggle?.scrollIntoView({ block: "nearest" });
      }}>
        Collapse
      </button>
    </section>
  );
}

export function TodayView({
  session, rolloverHour, interactive, continuation, updateToday, completeAdditional, undoAdditional,
}: {
  readonly session: ReadingSession;
  readonly rolloverHour: number;
  readonly interactive: boolean;
  readonly continuation: ReturnType<typeof useContinuation>;
  readonly updateToday: (listId: ListId, completed: boolean, offset: number) => void;
  readonly completeAdditional: (listId: ListId, expectedCount: number) => void;
  readonly undoAdditional: (listId: ListId, expectedCount: number) => void;
}) {
  const { expandedListId, revealedAdditionalCounts, showEarlierAdditional } = continuation;
  const goal = dailyGoal(session);
  const todayCompleted = plannedCompletedCount(session);
  const todayAdditional = extraCount(session);

  return (
    <section className="today-view">
      <div className="frontispiece">
        <div className="session-heading">
          <div>
            <h2 tabIndex={-1}>Today</h2>
            <p>{formatDate(session.readingDate)}</p>
            <a
              className="books-link"
              href="https://books.apple.com/us/book/esv-readers-bible-ebook/id943512322"
              aria-label="Apple Books, open the ESV Reader’s Bible edition"
              referrerPolicy="no-referrer"
            >
              <svg aria-hidden="true" viewBox="0 0 24 24">
                <path d="M12 7Q8 4 2 5v14q6-1 10 2 4-3 10-2V5q-6-1-10 2v14" />
              </svg>
              Apple Books
            </a>
          </div>
          <Engraving />
        </div>
        <div
          className="reading-progress"
          role="progressbar"
          aria-label="Chapters completed today"
          aria-valuemin={0}
          aria-valuemax={goal}
          aria-valuenow={todayCompleted}
          aria-valuetext={`${todayCompleted} of ${goal} chapters read`}
        >
          <ReadingProgress goal={goal} completed={todayCompleted} />
          <span><strong>{todayCompleted}</strong> of {goal}</span>
        </div>
      </div>
      <div className="readings">
        <SessionRows
          session={session}
          interactive={interactive}
          onChange={updateToday}
          onContinue={(listId) => {
            if (expandedListId === listId) continuation.close();
            else continuation.open(listId, extraCount(session, listId));
          }}
          expandedListId={expandedListId}
          afterRow={(listId) => (
            expandedListId === listId
            && session.completedCounts[listId] >= plannedCount(session, listId)
          ) ? (
            <AdditionalReadingPanel
              session={session}
              listId={listId}
              revealedCount={revealedAdditionalCounts[listId] ?? 0}
              showEarlier={showEarlierAdditional}
              interactive={interactive}
              onToggleEarlier={continuation.toggleEarlier}
              onShowNext={() => continuation.showNext(session, listId)}
              onCollapse={continuation.close}
              onComplete={(expectedCompletedCount) => {
                completeAdditional(listId, expectedCompletedCount);
              }}
              onUndo={(expectedCompletedCount) => {
                undoAdditional(listId, expectedCompletedCount);
              }}
            />
          ) : null}
        />
        {(todayCompleted === goal || todayAdditional > 0) && (
          <div className="reading-summary" role="status" aria-live="polite">
            {todayCompleted === goal && <strong>{goal === 10 ? "Today's ten are complete." : "Today's reading is complete."}</strong>}
            {todayAdditional > 0 && (
              <span>{goal === 10 ? "Beyond the ten" : "Beyond the goal"} · {todayAdditional} {todayAdditional === 1 ? "chapter" : "chapters"}</span>
            )}
          </div>
        )}
        <p className="quiet-note">Your next reading day starts at {formatHour(rolloverHour)} Unread chapters stay in place.</p>
      </div>
    </section>
  );
}
