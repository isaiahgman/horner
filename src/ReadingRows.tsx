import type { ReactNode } from "react";

import { bibleLinkFor } from "./domain/bible-links.js";
import { LIST_IDS, READING_LIST_BY_ID, type ListId } from "./domain/lists.js";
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
        const completed = session.completedCounts[listId];
        return Array.from({ length: planned }, (_, offset) => {
          const reference = chapterAtOffset(session, listId, offset);
          const label = reference.label;
          const link = bibleLinkFor(reference);
          const checked = offset < completed;
          const last = offset === planned - 1;
          const actionable = checked ? last || offset === completed - 1 : offset === completed;
          const additional = extraCount(session, listId);
          const canContinue = last && checked && Boolean(onContinue);
          const expanded = expandedListId === listId;
          const continuationId = `continue-${session.readingDate}-${listId}`;
          return (
            <div className="chapter-section" key={`${listId}-${offset}`}>
              <div className={`chapter-row ${checked ? "is-complete" : ""} ${canContinue ? "has-continuation" : ""}`}>
                {onChange ? (
                  <button
                    className="check-button"
                    type="button"
                    role="checkbox"
                    aria-checked={checked}
                    aria-label={`${checked ? "Mark unread" : "Mark read"}: ${label}`}
                    disabled={!interactive || !actionable}
                    title={actionable ? undefined : checked ? "Undo the later chapter first" : "Read the preceding chapter first"}
                    onClick={() => onChange(listId, !checked, offset)}
                  >
                    <CheckMark checked={checked} />
                  </button>
                ) : (
                  <HistoryMark checked={checked} label={label} />
                )}
                <div className="chapter-copy">
                  <a
                    href={link.href}
                    target={link.target}
                    rel={link.rel}
                    referrerPolicy="no-referrer"
                    aria-label={`Open ${label} on ESV.org in a new tab`}
                  >
                    {label}
                  </a>
                  <span className="list-name">
                    {LIST_IDS.indexOf(listId) + 1} · {READING_LIST_BY_ID[listId].name}
                    {planned > 1 && ` · ${offset + 1}/${planned}`}
                  </span>
                </div>
                {canContinue ? (
                  <button
                    className="continue-button"
                    type="button"
                    aria-expanded={expanded}
                    aria-controls={expanded ? continuationId : undefined}
                    aria-label={expanded
                      ? `Show less from ${READING_LIST_BY_ID[listId].name}`
                      : additional > 0
                        ? `Continue ${READING_LIST_BY_ID[listId].name}; ${additional} additional ${additional === 1 ? "chapter" : "chapters"} read`
                        : `Read more from ${READING_LIST_BY_ID[listId].name}`}
                    onClick={() => onContinue?.(listId)}
                  >
                    <span>{expanded ? "Less" : additional > 0 ? `+${additional}` : "More"}</span>
                  </button>
                ) : (
                  <OpenArrow />
                )}
              </div>
              {last && afterRow?.(listId)}
            </div>
          );
        });
      })}
    </div>
  );
}

export function AdditionalChapterRow({
  session,
  listId,
  offset,
  checked,
  interactive,
  onChange,
}: {
  readonly session: ReadingSession;
  readonly listId: ListId;
  readonly offset: number;
  readonly checked: boolean;
  readonly interactive: boolean;
  readonly onChange?: ((completed: boolean) => void) | undefined;
}) {
  const reference = chapterAtOffset(session, listId, offset);
  const link = bibleLinkFor(reference);
  const firstChapter = READING_LIST_BY_ID[listId].chapters[0];
  const beginsAgain = offset > 0 && reference.id === firstChapter?.id;
  const positionId = `additional-position-${session.readingDate}-${listId}-${offset}`;

  return (
    <>
      {beginsAgain && <p className="loop-note">List begins again</p>}
      <div className={`additional-row ${checked ? "is-complete" : "is-upcoming"} ${interactive ? "is-actionable" : ""}`}>
        {onChange ? (
          <button
            className="additional-check"
            type="button"
            role="checkbox"
            aria-checked={checked}
            aria-label={`${checked ? "Mark additional chapter unread" : "Mark additional chapter read"}: ${reference.label}`}
            aria-describedby={positionId}
            disabled={!interactive}
            onClick={() => onChange(!checked)}
          >
            <CheckMark checked={checked} />
          </button>
        ) : (
          <HistoryMark checked={checked} label={reference.label} />
        )}
        <div className="additional-copy">
          <a
            href={link.href}
            target={link.target}
            rel={link.rel}
            referrerPolicy="no-referrer"
            aria-label={`Open additional ${reference.label} on ESV.org in a new tab`}
            aria-describedby={positionId}
          >
            {reference.label}
          </a>
          <span id={positionId} className="list-name">Additional chapter {offset - plannedCount(session, listId) + 1}</span>
        </div>
        <OpenArrow />
      </div>
    </>
  );
}
