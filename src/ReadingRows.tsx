import type { ReactNode } from "react";

import { bibleLinkFor } from "./domain/bible-links.js";
import { READING_LIST_BY_ID, type ListId } from "./domain/lists.js";
import {
  chapterAtOffset,
  extraCount,
  plannedCount,
  plannedLists,
  type ReadingSession,
} from "./domain/state.js";

function CheckMark({ checked }: { readonly checked: boolean }) {
  return (
    <span aria-hidden="true">
      {checked && (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="m5 12 5 5 9-10" />
        </svg>
      )}
    </span>
  );
}

function HistoryMark({ checked, label }: { readonly checked: boolean; readonly label: string }) {
  return (
    <span className="history-mark" role="img" aria-label={`${checked ? "Read" : "Unread"}: ${label}`}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d={checked ? "m5 12 5 5 9-10" : "M7 12h10"} />
      </svg>
    </span>
  );
}

function OpenArrow() {
  return (
    <svg className="open-arrow" aria-hidden="true" viewBox="0 0 20 20">
      <path d="M4 16 16 4M5 4h11v11" />
    </svg>
  );
}

export function SessionRows({
  session,
  interactive,
  onChange,
  onContinue,
  expandedListId,
  afterRow,
}: {
  readonly session: ReadingSession;
  readonly interactive: boolean;
  readonly onChange?: ((listId: ListId, completed: boolean, offset: number) => void) | undefined;
  readonly onContinue?: ((listId: ListId) => void) | undefined;
  readonly expandedListId?: ListId | null | undefined;
  readonly afterRow?: ((listId: ListId) => ReactNode) | undefined;
}) {
  return (
    <div className="chapter-list">
      {plannedLists(session).flatMap((listId) => {
        const planned = plannedCount(session, listId);
        return Array.from({ length: planned }, (_, offset) => (
          <div className="chapter-section" key={`${listId}-${offset}`}>
            <ChapterRow
              session={session}
              listId={listId}
              offset={offset}
              interactive={interactive}
              onChange={onChange && ((checked) => onChange(listId, checked, offset))}
              onContinue={onContinue}
              expanded={expandedListId === listId}
            />
            {offset === planned - 1 && afterRow?.(listId)}
          </div>
        ));
      })}
    </div>
  );
}

export function ChapterRow({
  session, listId, offset, interactive, onChange, onContinue, expanded = false,
}: {
  readonly session: ReadingSession;
  readonly listId: ListId;
  readonly offset: number;
  readonly interactive: boolean;
  readonly onChange?: ((completed: boolean) => void) | undefined;
  readonly onContinue?: ((listId: ListId) => void) | undefined;
  readonly expanded?: boolean;
}) {
  const list = READING_LIST_BY_ID[listId];
  const reference = chapterAtOffset(session, listId, offset);
  const { label } = reference;
  const planned = plannedCount(session, listId);
  const completed = session.completedCounts[listId];
  const checked = offset < completed;
  const extra = offset >= planned;
  const lastPlanned = offset === planned - 1;
  const actionable = checked ? lastPlanned || offset === completed - 1 : offset === completed;
  const canContinue = lastPlanned && checked && onContinue;
  const additional = canContinue ? extraCount(session, listId) : 0;
  const beginsAgain = extra && offset > 0 && reference.id === list.chapters[0]?.id;
  const rowClass = extra ? "additional-row" : "chapter-row";
  const positionId = extra ? `additional-position-${session.readingDate}-${listId}-${offset}` : undefined;

  return (
    <>
      {beginsAgain && <p className="loop-note">List begins again</p>}
      <div className={`${rowClass}${checked ? " is-complete" : ""}${canContinue ? " has-continuation" : ""}`}>
        {onChange ? (
          <button
            className={extra ? "additional-check" : "check-button"}
            type="button"
            role="checkbox"
            aria-checked={checked}
            aria-label={`Mark ${extra ? "additional chapter " : ""}${checked ? "unread" : "read"}: ${label}`}
            aria-describedby={positionId}
            disabled={!interactive || !actionable}
            title={extra || actionable ? undefined : checked ? "Undo the later chapter first" : "Read the preceding chapter first"}
            onClick={() => onChange(!checked)}
          >
            <CheckMark checked={checked} />
          </button>
        ) : (
          <HistoryMark checked={checked} label={label} />
        )}
        <div className={extra ? "additional-copy" : "chapter-copy"}>
          <a
            {...bibleLinkFor(reference)}
            referrerPolicy="no-referrer"
            aria-label={`Open ${extra ? "additional " : ""}${label} on ESV.org in a new tab`}
            aria-describedby={positionId}
          >
            {label}
          </a>
          <span id={positionId} className="list-name">
            {extra ? <>Additional chapter {offset - planned + 1}</> : (
              <>
                {list.number} · {list.name}
                {planned > 1 && ` · ${offset + 1}/${planned}`}
              </>
            )}
          </span>
        </div>
        {canContinue ? (
          <button
            className="continue-button"
            type="button"
            aria-expanded={expanded}
            aria-controls={expanded ? `continue-${session.readingDate}-${listId}` : undefined}
            aria-label={expanded
              ? `Show less from ${list.name}`
              : additional > 0
                ? `Continue ${list.name}; ${additional} additional ${additional === 1 ? "chapter" : "chapters"} read`
                : `Read more from ${list.name}`}
            onClick={() => onContinue(listId)}
          >
            <span>{expanded ? "Less" : additional > 0 ? `+${additional}` : "More"}</span>
          </button>
        ) : (
          <OpenArrow />
        )}
      </div>
    </>
  );
}
