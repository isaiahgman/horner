import { useLayoutEffect, useMemo, useRef, useState } from "react";

import { LIST_IDS, READING_LIST_BY_ID, type ListId } from "./domain/lists.js";
import { dailyGoal, extraCount, plannedCompletedCount, plannedCount, type ReadingSession } from "./domain/state.js";
import { AdditionalChapterRow, SessionRows } from "./ReadingRows.js";
import { formatDate } from "./reading-format.js";

const HISTORY_BATCH = 30;
const wideQuery = "(min-width: 600px)";
const shortDate = new Intl.DateTimeFormat(undefined, {
  weekday: "short", month: "short", day: "numeric", year: "numeric",
});

function readingProgress(session: ReadingSession, compact = false) {
  const count = plannedCompletedCount(session);
  const goal = dailyGoal(session);
  const extra = extraCount(session);
  const label = `${count} of ${goal}${compact ? "" : " completed"}${extra > 0 ? ` · +${extra} more` : ""}`;
  return { count, goal, label };
}

function HistoryAdditionalReading({ session }: { readonly session: ReadingSession }) {
  const [openLists, setOpenLists] = useState<ReadonlySet<ListId>>(() => new Set());
  const listsWithAdditionalReading = LIST_IDS.filter(
    (listId) => extraCount(session, listId) > 0,
  );
  if (listsWithAdditionalReading.length === 0) return null;

  return (
    <section className="history-additional" aria-label="Additional chapters">
      <div className="history-additional-heading">
        <strong>{dailyGoal(session) === 10 ? "Beyond the ten" : "Beyond the goal"}</strong>
        <span>+{extraCount(session)}</span>
      </div>
      {listsWithAdditionalReading.map((listId) => {
        const additional = extraCount(session, listId);
        return (
          <details
            className="history-additional-group"
            key={listId}
            onToggle={(event) => {
              const open = event.currentTarget.open;
              setOpenLists((current) => {
                const next = new Set(current);
                if (open) next.add(listId);
                else next.delete(listId);
                return next;
              });
            }}
          >
            <summary>
              <span>{READING_LIST_BY_ID[listId].name}</span>
              <small>
                +{additional} {additional === 1 ? "chapter" : "chapters"}
                <span className="history-toggle" aria-hidden="true" />
              </small>
            </summary>
            {openLists.has(listId) && (
              <div className="additional-list is-history">
                {Array.from({ length: additional }, (_, index) => index + plannedCount(session, listId)).map((offset) => (
                  <AdditionalChapterRow
                    key={offset}
                    session={session}
                    listId={listId}
                    offset={offset}
                    checked
                    interactive={false}
                  />
                ))}
              </div>
            )}
          </details>
        );
      })}
    </section>
  );
}

function HistoryChapters({ session }: { session: ReadingSession }) {
  return (
    <>
      <SessionRows session={session} interactive={false} />
      <HistoryAdditionalReading session={session} />
    </>
  );
}

function Day({ session, date, initiallyOpen, select }: {
  session: ReadingSession;
  date: string;
  initiallyOpen: boolean;
  select: () => void;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  return (
    <details className="history-card" open={open} onToggle={(event) => {
      setOpen(event.currentTarget.open);
      if (event.currentTarget.open) select();
    }}>
      <summary>
        <span><strong>{date}</strong><small>{readingProgress(session).label}</small></span>
        <span className="history-toggle" aria-hidden="true" />
      </summary>
      {open && <HistoryChapters session={session} />}
    </details>
  );
}

export function HistoryView({ sessions }: {
  sessions: readonly ReadingSession[];
}) {
  const [limit, setLimit] = useState(HISTORY_BATCH);
  const days = useMemo(() => sessions.slice(-limit).reverse(), [sessions, limit]);
  const [wide, setWide] = useState(() => window.matchMedia(wideQuery).matches);
  const [selection, setSelection] = useState<string>();
  const selected = days.find((day) => day.readingDate === selection) ?? days[0];
  const index = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const query = window.matchMedia(wideQuery);
    const resize = () => setWide(query.matches);
    query.addEventListener("change", resize);
    return () => query.removeEventListener("change", resize);
  }, []);

  // Only reposition on a fold. Scrolling the date list must not move the chapters.
  useLayoutEffect(() => {
    if (wide) {
      setSelection(selected?.readingDate);
      index.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
    } else if (selection) {
      index.current?.querySelector("details[open] > summary")?.scrollIntoView({ block: "nearest" });
    }
  }, [wide]);

  const older = days.length < sessions.length && (
    <button className="show-next-button" type="button" onClick={() => setLimit(limit + HISTORY_BATCH)}>
      Show older days
    </button>
  );

  return (
    <section className={wide && selected ? "secondary-view history-spread" : "secondary-view"}>
      <h2 tabIndex={-1}>History</h2>
      {!selected ? (
        <div className="empty-state">Your reading days will appear here after the first rollover.</div>
      ) : wide ? (
        <>
          <div className="history-dates" ref={index} role="group" aria-label="Reading days">
            {days.map((day, position) => {
              const { count, goal, label } = readingProgress(day, true);
              return (
                <button
                  type="button"
                  key={day.readingDate}
                  className="history-card"
                  aria-current={day === selected ? "true" : undefined}
                  aria-controls="history-detail"
                  onClick={() => setSelection(day.readingDate)}
                  onKeyDown={(event) => {
                    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
                    event.preventDefault();
                    const next = position + (event.key === "ArrowDown" ? 1 : -1);
                    const target = days[next];
                    if (target) {
                      setSelection(target.readingDate);
                      index.current?.querySelectorAll<HTMLButtonElement>(".history-card")[next]?.focus();
                    }
                  }}
                >
                  <svg className="day-ring" viewBox="0 0 32 32" aria-hidden="true">
                    <circle cx="16" cy="16" r="13" stroke="var(--line-strong)" />
                    {count > 0 && (
                      // Round caps span more than one chapter above 32 divisions.
                      <circle
                        cx="16" cy="16" r="13" pathLength={goal}
                        strokeDasharray={`${count} ${goal}`}
                        strokeLinecap={goal > 32 ? "butt" : "round"}
                        transform="rotate(-90 16 16)"
                      />
                    )}
                    {count === goal && <path d="m10 16 4 4 8-9" />}
                  </svg>
                  <span>
                    <strong>{shortDate.format(new Date(`${day.readingDate}T12:00:00`))}</strong>
                    <small>{label}</small>
                  </span>
                </button>
              );
            })}
            {older}
          </div>
          <section id="history-detail" className="history-detail" aria-labelledby="selected-day">
            <h3 id="selected-day" aria-live="polite">{formatDate(selected.readingDate, true)}</h3>
            <div className="history-chapters" key={selected.readingDate}><HistoryChapters session={selected} /></div>
          </section>
        </>
      ) : (
        <div ref={index}>
          {days.map((day) => (
            <Day
              key={day.readingDate}
              session={day}
              date={formatDate(day.readingDate, true)}
              initiallyOpen={day.readingDate === selection}
              select={() => setSelection(day.readingDate)}
            />
          ))}
          {older}
        </div>
      )}
    </section>
  );
}
