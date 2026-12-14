import { LIST_IDS } from "./domain/lists.js";
import {
  chapterAtOffset, dailyGoal, DEFAULT_DAILY_GOAL, extraCount, plannedCompletedCount,
  type ReadingSession, type ReadingState,
} from "./domain/state.js";
import { formatDate, formatHour } from "./reading-format.js";

function completedChapters(session: ReadingSession) {
  return LIST_IDS.flatMap((list) => {
    const count = session.completedCounts[list];
    if (!count) return [];
    const first = chapterAtOffset(session, list, 0).label;
    const last = chapterAtOffset(session, list, count - 1).label;
    return count === 1 ? [first] : [`${first} through ${last} (${count})`];
  }).join(" · ");
}

interface CopyActions {
  readonly busy: boolean;
  readonly download: (state: ReadingState, suffix: string) => void;
}

function ReadingCopy({ state, number, busy, download, action }: CopyActions & {
  readonly state: ReadingState;
  readonly number: number;
  readonly action: { choose: () => void } | { remove: () => void };
}) {
  const { activeSession, history, settings } = state;
  const goal = dailyGoal(activeSession);
  const nextGoal = settings.dailyGoal ?? DEFAULT_DAILY_GOAL;
  const extras = extraCount(activeSession);
  const completed = completedChapters(activeSession);
  const previous = history.at(-1);
  return (
    <article className="setting-card recovery-copy" aria-label={`Copy ${number}`}>
      <div>
        <strong>Copy {number}</strong>
        <p>{formatDate(activeSession.readingDate, "full")}</p>
        <p>{plannedCompletedCount(activeSession)} of {goal} read{extras > 0 && ` · +${extras} extra`}</p>
      </div>
      <div className="recovery-chapters">
        {completed || "No chapters marked read"}
        {!completed && previous && <p>
          Previous day · {completedChapters(previous) || "No chapters marked read"}
        </p>}
      </div>
      <p>
        Day starts at {formatHour(settings.rolloverHour)}
        {nextGoal !== goal && ` · Next goal ${nextGoal}`}
        {" · "}{history.length} {history.length === 1 ? "day" : "days"} in History
        {" · "}Revision {state.revision}
      </p>
      {!completed && <details>
        <summary>Starting chapters</summary>
        <p>{LIST_IDS.map(list => chapterAtOffset(activeSession, list, 0).label).join(" · ")}</p>
      </details>}
      <div className="recovery-actions">
        <button type="button" disabled={busy}
          onClick={() => download(state, `-recovered-${number}`)}>Download JSON</button>
        {"choose" in action ? (
          <button type="button" className="primary-button" disabled={busy} onClick={action.choose}>
            Use this copy
          </button>
        ) : (
          <button type="button" disabled={busy} onClick={action.remove}>Delete copy</button>
        )}
      </div>
    </article>
  );
}

export function RecoveryView({ copies, choose, account, signOut, error, ...actions }: CopyActions & {
  readonly copies: readonly ReadingState[];
  readonly choose: (index: number) => void;
  readonly account: string | null;
  readonly signOut: () => void;
  readonly error: string;
}) {
  return (
    <main className="recovery">
      <h1>Choose a reading copy</h1>
      <p>Tabs closed with different changes. Choose where to continue.
        All copies will stay in Settings on this device.</p>
      {account && <p>Your choice will be checked against the cloud backup for {account}.</p>}
      {error && <div role="alert" className="storage-alert">{error}</div>}
      {copies.map((copy, index) => (
        <ReadingCopy key={index} state={copy} number={index + 1}
          action={{ choose: () => choose(index) }} {...actions} />
      ))}
      {account && <div className="setting-card">
        <button type="button" onClick={signOut} disabled={actions.busy}>Sign out</button>
      </div>}
    </main>
  );
}

export function RecoveredCopies({ copies, remove, ...actions }: CopyActions & {
  readonly copies: readonly { token: string; state: ReadingState }[];
  readonly remove: (token: string, number: number) => void;
}) {
  if (!copies.length) return null;
  return (
    <details className="recovered-copies">
      <summary>Recovered copies ({copies.length})</summary>
      <p>These backups stay on this device. Deleting one leaves your current reading unchanged.</p>
      {copies.map(({ token, state }, index) => (
        <ReadingCopy key={token} state={state} number={index + 1}
          action={{ remove: () => remove(token, index + 1) }} {...actions} />
      ))}
    </details>
  );
}
