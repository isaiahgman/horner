import { useEffect, useLayoutEffect, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import type { User } from "firebase/auth";

import {
  isCloudDataError,
  isCloudPermissionError,
  isVerifiedGoogleAccount,
} from "./data/cloud-config.js";
import { watchForCloudRefreshEvents } from "./data/cloud-refresh-events.js";
import {
  clearExplicitSignInIntent,
  clearPendingGuestAdoption,
  commitReadingReplacement,
  createGuestIfAbsent,
  claimLegacyReadingState,
  GUEST_READING_STATE_SCOPE,
  loadReadingState,
  readExplicitSignInIntent,
  readPendingGuestAdoption,
  readLegacyReadingState,
  replaceReadingState,
  saveReadingState,
  stageExplicitSignInIntent,
  stagePendingGuestAdoption,
  userReadingStateScope,
  type PendingGuestAdoption,
  type ReadingStateScope,
  type UserReadingStateScope,
} from "./data/database.js";
import {
  decideReconciliation,
  resolveLoadedCloudState,
} from "./data/reconcile.js";
import { bibleLinkFor } from "./domain/bible-links.js";
import { parseBackupJson, serializeBackup } from "./domain/backup.js";
import {
  LIST_IDS,
  READING_LIST_BY_ID,
  type ListId,
} from "./domain/lists.js";
import {
  extraCount,
  chapterAtOffset,
  completeNextAdditionalChapter,
  plannedCompletedCount,
  dailyGoal,
  plannedCount,
  plannedLists,
  setDailyGoal,
  DEFAULT_DAILY_GOAL,
  DEFAULT_ROLLOVER_HOUR,
  createInitialState,
  MAX_COMPLETED_CHAPTERS_PER_LIST_PER_SESSION,
  rebaseReadingState,
  resetReadingState,
  rolloverIfNeeded,
  setCompletion,
  setReadingSettings,
  undoLastAdditionalChapter,
  type ReadingSession,
  type ReadingState,
} from "./domain/state.js";

import { isQaPreview, qaCommitSha, qaPrNumber } from "./qa-preview.js";
import { Engraving } from "./Engraving.js";
import { PlanPicker, GoalPreference } from "./PlanPicker.js";
import { HistoryView } from "./HistoryView.js";
import { StoragePreference } from "./StoragePreference.js";
import { saveAppearance } from "./appearance.js";

type View = "today" | "history" | "settings";
type SyncStatus = "local" | "syncing" | "saved" | "offline" | "denied" | "error";

const SYNC_LABELS = {
  local: "Device only",
  saved: "Cloud saved",
  syncing: "Syncing with cloud…",
  offline: "Cloud unavailable",
  error: "Cloud copy needs attention",
} satisfies Record<Exclude<SyncStatus, "denied">, string>;

interface ActiveProfileSnapshot {
  readonly generation: number;
  readonly scope: ReadingStateScope;
  readonly userId: string | null;
}

interface PendingGuestAdoptionGuard {
  readonly claimToken: string | null;
  readonly scope: UserReadingStateScope;
}

const MAX_BACKUP_FILE_BYTES = 16 * 1024 * 1024;
const CLOUD_OPERATION_TIMEOUT_MS = 15_000;
// This is only a one-time local-storage migration marker. It is not an access
// control rule; cloud authorization is UID-scoped in firestore.rules.
const LEGACY_OWNER_EMAIL = isQaPreview ? undefined : "isaiahgathala@gmail.com";

class CloudOperationTimeoutError extends Error {}

function withCloudTimeout<Value>(operation: Promise<Value>): Promise<Value> {
  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(
      () => reject(new CloudOperationTimeoutError("Cloud operation timed out")),
      CLOUD_OPERATION_TIMEOUT_MS,
    );
    void operation.then(
      (value) => {
        window.clearTimeout(timeout);
        resolve(value);
      },
      (error: unknown) => {
        window.clearTimeout(timeout);
        reject(error);
      },
    );
  });
}

type CloudModule = typeof import("./data/cloud.js");
let cloudModulePromise: Promise<CloudModule> | undefined;

function loadCloudModule(): Promise<CloudModule> {
  cloudModulePromise ??= withCloudTimeout(isQaPreview
    ? import("./data/cloud-preview.js")
    : import("./data/cloud.js"))
    .catch((error: unknown) => {
      cloudModulePromise = undefined;
      throw error;
    });
  return cloudModulePromise;
}

function NavIcon({ view }: { readonly view: View }) {
  if (view === "today") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="3.25" />
        <path d="M12 2.75v2M12 19.25v2M2.75 12h2M19.25 12h2M5.46 5.46l1.42 1.42M17.12 17.12l1.42 1.42M18.54 5.46l-1.42 1.42M6.88 17.12l-1.42 1.42" />
      </svg>
    );
  }
  if (view === "history") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="8.25" />
        <path d="M12 7.75v4.7l3.2 1.85" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 6.5h7M15 6.5h5M4 12h3M11 12h9M4 17.5h9M17 17.5h3" />
      <circle cx="13" cy="6.5" r="2" />
      <circle cx="9" cy="12" r="2" />
      <circle cx="15" cy="17.5" r="2" />
    </svg>
  );
}

function formatDate(dateKey: string, includeYear = false): string {
  return new Intl.DateTimeFormat(undefined, {
    weekday: "long",
    year: includeYear ? "numeric" : undefined,
    month: "long",
    day: "numeric",
  }).format(new Date(`${dateKey}T12:00:00`));
}

function formatHour(hour: number): string {
  if (hour === 0) return "12:00 a.m.";
  if (hour < 12) return `${hour}:00 a.m.`;
  if (hour === 12) return "12:00 p.m.";
  return `${hour - 12}:00 p.m.`;
}

function initialAdditionalRevealCount(completedAdditional: number): number {
  const completeBatches = Math.ceil(completedAdditional / 3);
  return Math.min(
    Math.max(3, completeBatches * 3),
    MAX_COMPLETED_CHAPTERS_PER_LIST_PER_SESSION - 1,
  );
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

function SessionRows({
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

function AdditionalChapterRow({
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

export function App() {
  const [state, setState] = useState<ReadingState>();
  const [view, setView] = useState<View>("today");
  const focusHeading = useRef(false);
  const [notice, setNotice] = useState<{ text: string; kind: "message" | "reading" | "confirmation" } | null>(null);
  const setMessage = (text: string) => setNotice(text ? { text, kind: "message" } : null);
  const changeAppearance = (theme: string) => {
    if (!saveAppearance(theme)) {
      setMessage("Appearance changed for this session only. Your browser couldn’t save it.");
    }
  };
  const setReadingNotice = (text: string) => setNotice({ text, kind: "reading" });
  const setConfirmation = (text: string) => setNotice({ text, kind: "confirmation" });

  useEffect(() => {
    if (notice?.kind !== "confirmation") return;
    const timer = window.setTimeout(() => setNotice(null), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const [reloadRequired, setReloadRequired] = useState<"conflict" | "setup">();
  const [account, setAccount] = useState<User | null>();
  const [syncStatus, setSyncStatus] = useState<SyncStatus>("local");
  const [setupPending, setSetupPending] = useState(false);
  const [welcome, setWelcome] = useState(false);
  const [includeGuest, setIncludeGuest] = useState(false);
  const [reconciling, setReconciling] = useState(true);
  const [storageError, setStorageError] = useState("");
  const [profileOpenError, setProfileOpenError] = useState("");
  const [expandedListId, setExpandedListId] = useState<ListId | null>(null);
  const [revealedAdditionalCounts, setRevealedAdditionalCounts] = useState<
    Partial<Record<ListId, number>>
  >({});
  const [showEarlierAdditional, setShowEarlierAdditional] = useState(false);
  const stateRef = useRef<ReadingState | undefined>(undefined);
  const accountRef = useRef<User | null>(null);
  const storageScopeRef = useRef<ReadingStateScope>(GUEST_READING_STATE_SCOPE);
  const authGenerationRef = useRef(0);
  const cloudWriteRef = useRef(0);
  const localWriteRef = useRef(0);
  const activeCloudReconciliationRef = useRef<{
    readonly generation: number;
    readonly promise: Promise<void>;
    readonly userId: string;
  } | undefined>(undefined);
  const reconcilingRef = useRef(true);
  const interactionLockCountRef = useRef(1);
  const initialAuthPendingRef = useRef(true);
  // A storage event in another tab is never consent to transfer guest data.
  // Bind the choice to the UID returned by this tab's actual popup.
  type SignInChoice = { uid: string; initial: ReadingState };
  const signInChoiceRef = useRef<Promise<SignInChoice | null> | null>(null);
  const authObserverReadyRef = useRef(false);
  const authObserverUnsubscribeRef = useRef<(() => void) | undefined>(undefined);
  const authActionRef = useRef<"sign-in" | "sign-out" | undefined>(undefined);
  const pendingGuestAdoptionRef = useRef<PendingGuestAdoptionGuard | undefined>(undefined);
  const cloudReviewRef = useRef(false);
  const cloudDataErrorRef = useRef(false);
  const mountedRef = useRef(true);
  const importInputRef = useRef<HTMLInputElement>(null);
  const importButtonRef = useRef<HTMLButtonElement>(null);
  const returnFocusAfterPreview = useRef<ActiveProfileSnapshot | null>(null);
  const restoreDialog = useRef<HTMLDialogElement>(null);
  const [preview, setPreview] = useState<{
    profile: ActiveProfileSnapshot;
    fileName: string;
    backup: ReadingState;
    decide: (confirmed: boolean) => void;
  } | null>(null);

  const captureActiveProfile = (): ActiveProfileSnapshot => ({
    generation: authGenerationRef.current,
    scope: storageScopeRef.current,
    userId: accountRef.current?.uid ?? null,
  });

  const isActiveProfile = (profile: ActiveProfileSnapshot): boolean => (
    mountedRef.current
    && profile.generation === authGenerationRef.current
    && profile.scope === storageScopeRef.current
    && profile.userId === (accountRef.current?.uid ?? null)
  );

  useLayoutEffect(() => {
    if (!preview) {
      // The opener is disabled until the import releases its interaction lock.
      const profile = returnFocusAfterPreview.current;
      if (profile && !reconciling) {
        returnFocusAfterPreview.current = null;
        if (isActiveProfile(profile) && document.activeElement === document.body) {
          importButtonRef.current?.focus({ preventScroll: true });
        }
      }
      return;
    }
    if (!isActiveProfile(preview.profile) || reloadRequired || !restoreDialog.current) {
      preview.decide(false);
    } else if (!restoreDialog.current.open) {
      returnFocusAfterPreview.current = preview.profile;
      restoreDialog.current.showModal();
    }
  });

  const clearPendingGuestAdoptionGuard = (
    scope: UserReadingStateScope,
    claimToken: string,
  ) => {
    const pending = pendingGuestAdoptionRef.current;
    if (pending?.scope === scope && pending.claimToken === claimToken) {
      pendingGuestAdoptionRef.current = undefined;
    }
  };

  const lockInteractions = () => {
    interactionLockCountRef.current += 1;
    reconcilingRef.current = true;
    setReconciling(true);
  };

  const unlockInteractions = () => {
    interactionLockCountRef.current = Math.max(0, interactionLockCountRef.current - 1);
    const locked = interactionLockCountRef.current > 0;
    reconcilingRef.current = locked;
    setReconciling(locked);
  };

  const finishInitialAuthCheck = () => {
    if (!initialAuthPendingRef.current) return;
    initialAuthPendingRef.current = false;
    unlockInteractions();
  };

  const requireCloudReview = (reason: "conflict" | "setup") => {
    if (cloudReviewRef.current) return;
    cloudReviewRef.current = true;
    setSyncStatus("denied");
    lockInteractions();
    setReloadRequired(reason);
    setMessage("");
  };

  // Once we know a cloud document exists, a leftover adoption marker would
  // suppress every subsequent save and let that document win on the next read.
  // Pause edits if we can't finish the handoff, including a changed claim token.
  const finishGuestAdoption = async (
    profile: ActiveProfileSnapshot,
    scope: UserReadingStateScope,
    candidate: PendingGuestAdoption,
    savedLocally: boolean,
  ): Promise<boolean> => {
    // The token scopes cleanup to this claim even if the account has since changed.
    const cleared = savedLocally && await clearPendingGuestAdoption(scope, candidate.claimToken)
      .catch(() => false);
    if (!isActiveProfile(profile)) return false;
    if (!cleared) {
      requireCloudReview("setup");
      return false;
    }
    clearPendingGuestAdoptionGuard(scope, candidate.claimToken);
    setSetupPending(false);
    return true;
  };

  const submitCloudSave = (next: ReadingState) => {
    const user = accountRef.current;
    if (!user || cloudDataErrorRef.current) return;
    const userScope = userReadingStateScope(user.uid);
    if (pendingGuestAdoptionRef.current?.scope === userScope) {
      // Until a server read proves this account is new, guest-derived local
      // progress must never enter Firestore through an ordinary setDoc.
      return;
    }
    const generation = authGenerationRef.current;
    const userId = user.uid;
    const writeId = ++cloudWriteRef.current;
    setSyncStatus(navigator.onLine ? "syncing" : "offline");

    // Submit every write immediately while the page is active. The scoped
    // IndexedDB copy remains the durable offline source for later retries.
    void withCloudTimeout(loadCloudModule())
      .then((cloud) => {
        if (generation !== authGenerationRef.current || accountRef.current?.uid !== userId) return;
        return cloud.saveCloudState(userId, next);
      })
      .then(() => {
        if (
          writeId === cloudWriteRef.current &&
          generation === authGenerationRef.current &&
          accountRef.current?.uid === userId
        ) {
          setSyncStatus("saved");
        }
      })
      .catch((error: unknown) => {
        if (
          writeId !== cloudWriteRef.current ||
          generation !== authGenerationRef.current ||
          accountRef.current?.uid !== userId
        ) return;
        if (isCloudPermissionError(error)) {
          requireCloudReview("conflict");
        } else {
          setSyncStatus("offline");
        }
      });
  };

  const submitLocalSave = (next: ReadingState) => {
    const scope = storageScopeRef.current;
    const writeId = ++localWriteRef.current;
    // IndexedDB transactions are opened immediately and therefore retain
    // invocation order even if React renders several quick taps together.
    void saveReadingState(scope, next)
      .then(() => {
        if (
          writeId === localWriteRef.current
          && scope === storageScopeRef.current
        ) setStorageError("");
      })
      .catch(() => {
        if (
          writeId === localWriteRef.current
          && scope === storageScopeRef.current
        ) {
          setStorageError("This device could not save locally. Keep cloud protection on or export a backup before closing.");
        }
      });
  };

  const persistState = (next: ReadingState) => {
    if (next === stateRef.current) return;
    stateRef.current = next;
    setState(next);
    submitLocalSave(next);
    submitCloudSave(next);
  };

  const rolloverLocalState = (queueCloudSave = true) => {
    if (pendingGuestAdoptionRef.current?.claimToken) return;
    const current = stateRef.current;
    if (!current) return;
    const next = rolloverIfNeeded(current, new Date());
    if (next === current) return;
    stateRef.current = next;
    setState(next);
    submitLocalSave(next);
    if (queueCloudSave) submitCloudSave(next);
  };

  const requestCloudReconciliation = (
    requestedUser: User | null = accountRef.current,
  ): Promise<void> => {
    if (!requestedUser || !stateRef.current) return Promise.resolve();
    const requestedScope = userReadingStateScope(requestedUser.uid);
    if (
      cloudReviewRef.current ||
      accountRef.current?.uid !== requestedUser.uid ||
      storageScopeRef.current !== requestedScope
    ) return Promise.resolve();
    if (!navigator.onLine) {
      setSyncStatus("offline");
      rolloverLocalState(false);
      return Promise.resolve();
    }

    const generation = authGenerationRef.current;
    const existing = activeCloudReconciliationRef.current;
    if (
      existing?.generation === generation &&
      existing.userId === requestedUser.uid
    ) return existing.promise;

    lockInteractions();
    setSyncStatus("syncing");
    const userId = requestedUser.uid;
    const profile = captureActiveProfile();
    const operation = (async () => {
      try {
        const cloud = await withCloudTimeout(loadCloudModule());
        if (!isActiveProfile(profile)) return;
        const previousClaim = pendingGuestAdoptionRef.current?.claimToken;
        pendingGuestAdoptionRef.current = { scope: requestedScope, claimToken: previousClaim ?? null };
        const guestCandidate = await readPendingGuestAdoption(requestedScope);
        if (
          !mountedRef.current
          || generation !== authGenerationRef.current
          || accountRef.current?.uid !== userId
          || storageScopeRef.current !== requestedScope
        ) return;
        // Another tab may have finished setup while this tab was offline.
        // Its scoped profile must be reopened before comparing revisions.
        if (previousClaim && previousClaim !== guestCandidate?.claimToken) {
          requireCloudReview("setup");
          return;
        }
        pendingGuestAdoptionRef.current = guestCandidate
          ? { scope: requestedScope, claimToken: guestCandidate.claimToken }
          : undefined;
        setSetupPending(Boolean(guestCandidate));
        try {
          await withCloudTimeout(cloud.waitForCloudWrites());
        } catch (error) {
          if (error instanceof CloudOperationTimeoutError) throw error;
          // A rejected queued write must not prevent reading the authoritative
          // server copy. Reconciliation below decides which state survives.
        }
        const loaded = await withCloudTimeout(cloud.loadCloudState(userId));
        if (
          !mountedRef.current ||
          generation !== authGenerationRef.current ||
          accountRef.current?.uid !== userId ||
          storageScopeRef.current !== requestedScope
        ) return;

        const local = stateRef.current;
        if (!local) return;
        // A pending guest adoption may become this account's local state only
        // when the server has no document. Any existing remote copy wins,
        // regardless of the guest-derived local revision.
        const decision = guestCandidate && loaded
          ? "remote"
          : loaded
            ? decideReconciliation(local, loaded.state)
            : "local";
        const conflictChoice =
          decision === "conflict" && !window.confirm(
            "This device and cloud both have different progress. Press OK to keep this device, or Cancel to restore the cloud copy.",
          )
            ? "remote"
            : "local";
        const resolved = resolveLoadedCloudState(
          local,
          loaded,
          new Date(),
          conflictChoice,
          Boolean(guestCandidate && loaded),
        );

        stateRef.current = resolved.state;
        setState(resolved.state);
        let savedLocally = false;
        try {
          await replaceReadingState(requestedScope, resolved.state);
          savedLocally = true;
          if (
            generation === authGenerationRef.current
            && storageScopeRef.current === requestedScope
          ) setStorageError("");
        } catch {
          if (
            generation === authGenerationRef.current
            && storageScopeRef.current === requestedScope
          ) {
            setStorageError("Cloud progress opened, but this device could not save its local copy. Export a backup before closing.");
          }
        }
        if (!isActiveProfile(profile)) return;
        if (guestCandidate && loaded
          && !await finishGuestAdoption(profile, requestedScope, guestCandidate, savedLocally)) return;

        cloudDataErrorRef.current = false;
        if (guestCandidate && !loaded) {
          if (!savedLocally) {
            setSyncStatus("offline");
            return;
          }

          const created = await withCloudTimeout(
            cloud.createCloudStateIfAbsent(userId, resolved.state),
          );
          if (created) {
            if (await finishGuestAdoption(profile, requestedScope, guestCandidate, savedLocally)) {
              setSyncStatus("saved");
            }
            return;
          }

          // Another device created the account between our read and create.
          // Re-read it and make that remote copy authoritative before the
          // guest-adoption marker can be removed.
          const appeared = await withCloudTimeout(cloud.loadCloudState(userId));
          if (!appeared) throw new Error("Cloud profile changed during creation");
          if (
            !mountedRef.current
            || generation !== authGenerationRef.current
            || accountRef.current?.uid !== userId
            || storageScopeRef.current !== requestedScope
          ) return;

          const remoteResolved = resolveLoadedCloudState(
            resolved.state,
            appeared,
            new Date(),
            "remote",
            true,
          );
          stateRef.current = remoteResolved.state;
          setState(remoteResolved.state);
          const stored = await replaceReadingState(requestedScope, remoteResolved.state)
            .then(() => true, () => false);
          if (!await finishGuestAdoption(profile, requestedScope, guestCandidate, stored)) return;
          if (remoteResolved.upload) submitCloudSave(remoteResolved.state);
          else setSyncStatus("saved");
          return;
        }
        if (resolved.upload) submitCloudSave(resolved.state);
        else setSyncStatus("saved");
      } catch (error) {
        if (
          !mountedRef.current ||
          generation !== authGenerationRef.current ||
          accountRef.current?.uid !== userId ||
          storageScopeRef.current !== requestedScope
        ) return;
        if (isCloudDataError(error)) {
          cloudDataErrorRef.current = true;
          setSyncStatus("error");
          setMessage("The cloud copy could not be read safely. This device copy was kept and was not uploaded.");
          rolloverLocalState(false);
        } else if (isCloudPermissionError(error)) {
          const guestGeneration = ++authGenerationRef.current;
          cloudWriteRef.current += 1;
          localWriteRef.current += 1;
          setSyncStatus("denied");
          setMessage("Cloud access was denied. Your device copy was not uploaded.");
          void activateGuestProfile(guestGeneration);
          const cloud = await withCloudTimeout(loadCloudModule()).catch(() => undefined);
          void cloud?.signOutOfCloud().catch(() => undefined);
        } else {
          setSyncStatus("offline");
          rolloverLocalState(false);
        }
      } finally {
        const active = activeCloudReconciliationRef.current;
        if (
          active?.generation === generation &&
          active.userId === userId
        ) {
          activeCloudReconciliationRef.current = undefined;
        }
        unlockInteractions();
      }
    })();
    activeCloudReconciliationRef.current = {
      generation,
      promise: operation,
      userId,
    };
    return operation;
  };

  const beginProfileTransition = () => {
    // Every transition owns a lock. The separate bootstrap lock is released
    // exactly once, so a stale initial auth event cannot unlock a newer one.
    lockInteractions();
    stateRef.current = undefined;
    setState(undefined);
    setIncludeGuest(false);
    setWelcome(false);
    setSetupPending(false);
    setProfileOpenError("");
  };

  const finishProfileTransition = () => {
    unlockInteractions();
    finishInitialAuthCheck();
  };

  const activateGuestProfile = async (generation: number): Promise<void> => {
    if (!mountedRef.current || generation !== authGenerationRef.current) return;
    beginProfileTransition();
    accountRef.current = null;
    cloudDataErrorRef.current = false;
    pendingGuestAdoptionRef.current = undefined;
    storageScopeRef.current = GUEST_READING_STATE_SCOPE;
    setAccount(null);
    setSyncStatus("local");
    try {
      let stored: ReadingState | undefined;
      try {
        stored = await loadReadingState(GUEST_READING_STATE_SCOPE);
      } catch {
        if (generation === authGenerationRef.current) {
          setProfileOpenError("Saved guest progress on this device could not be opened. Nothing has been replaced. Retry opening it before making changes.");
        }
        return;
      }
      if (!mountedRef.current || generation !== authGenerationRef.current) return;

      const base = stored ?? createInitialState(new Date());
      const current = rolloverIfNeeded(base, new Date());
      const firstVisit = !stored && !isQaPreview;
      setWelcome(firstVisit);
      // No profile exists until Start. A refresh or rollover must not skip the picker.
      stateRef.current = firstVisit ? undefined : current;
      setState(current);
      if (!firstVisit && current !== stored) {
        try {
          await replaceReadingState(GUEST_READING_STATE_SCOPE, current);
          if (mountedRef.current && generation === authGenerationRef.current) {
            setStorageError("");
          }
        } catch {
          if (mountedRef.current && generation === authGenerationRef.current) {
            setStorageError("This device could not save guest progress. Sign in or export a backup before closing.");
          }
        }
      }
    } finally {
      finishProfileTransition();
    }
  };

  const activateUserProfile = async (
    user: User,
    choice: Promise<SignInChoice | null> | null,
    generation: number,
    explicitSignInIntentToken?: string,
  ): Promise<void> => {
    if (!mountedRef.current || generation !== authGenerationRef.current) return;
    beginProfileTransition();
    const scope = userReadingStateScope(user.uid);
    storageScopeRef.current = scope;
    accountRef.current = user;
    cloudDataErrorRef.current = false;
    pendingGuestAdoptionRef.current = { scope, claimToken: null };
    setAccount(user);
    setSyncStatus("syncing");
    setMessage("");
    try {
      let current: ReadingState | undefined;
      let guestCandidate: PendingGuestAdoption | undefined;
      try {
        const selected = await choice;
        // Give the tab with the popup time to stage its chosen plan first.
        if (!choice && explicitSignInIntentToken) {
          for (let i = 0; i < 20 && readExplicitSignInIntent()?.token === explicitSignInIntentToken; i++) {
            await new Promise((resolve) => window.setTimeout(resolve, 100));
          }
        }
        if (generation !== authGenerationRef.current) return;
        current = await loadReadingState(scope);
        if (
          !isQaPreview
          && !current
          && user.email?.toLowerCase() === LEGACY_OWNER_EMAIL
        ) {
          const legacy = await readLegacyReadingState();
          if (legacy) {
            current = await claimLegacyReadingState(scope, legacy.claimToken);
          }
        }
        guestCandidate = await readPendingGuestAdoption(scope);
        if (!current && !guestCandidate) {
          if (generation !== authGenerationRef.current) return;
          // A second tab cannot seed a blank document ahead of the popup.
          if ((choice || explicitSignInIntentToken) && selected?.uid !== user.uid) {
            setProfileOpenError("Account setup is still pending. Finish signing in and retry to open your plan.");
            return;
          }
          // Firebase can restore a session after this device's profile was
          // cleared. A missing local record never proves the account is new.
          guestCandidate = await stagePendingGuestAdoption(
            scope, selected?.initial ?? createInitialState(new Date()),
          );
        }
        current ??= guestCandidate?.state;
        if (!current) throw new Error("Missing account profile");
      } catch {
        if (generation === authGenerationRef.current) {
          setProfileOpenError("Saved progress for this account could not be opened. Nothing has been replaced or uploaded. Retry opening it before making changes.");
        }
        return;
      }
      if (
        !mountedRef.current
        || generation !== authGenerationRef.current
        || accountRef.current?.uid !== user.uid
        || storageScopeRef.current !== scope
      ) return;

      pendingGuestAdoptionRef.current = guestCandidate
        ? { scope, claimToken: guestCandidate.claimToken }
        : undefined;
      setSetupPending(Boolean(guestCandidate));
      if (explicitSignInIntentToken) clearExplicitSignInIntent(explicitSignInIntentToken);

      // The setup record already persists the candidate. Only reconciliation
      // can promote it to account state after the server has been checked.
      stateRef.current = current;
      setState(current);
      await requestCloudReconciliation(user);
    } finally {
      finishProfileTransition();
    }
  };

  const handleCloudAccount = (cloud: CloudModule, user: User | null) => {
    const generation = ++authGenerationRef.current;
    cloudWriteRef.current += 1;
    localWriteRef.current += 1;
    if (cloudReviewRef.current) {
      cloudReviewRef.current = false;
      unlockInteractions();
    }
    setReloadRequired(undefined);
    setNotice((current) => current?.kind === "message" ? current : null);
    setStorageError("");

    if (!user) {
      signInChoiceRef.current = null;
      void activateGuestProfile(generation);
      return;
    }
    if (!isVerifiedGoogleAccount(user)) {
      signInChoiceRef.current = null;
      const explicitIntent = readExplicitSignInIntent();
      if (explicitIntent) clearExplicitSignInIntent(explicitIntent.token);
      setSyncStatus("denied");
      setMessage("Cloud protection requires a verified Google account.");
      void activateGuestProfile(generation);
      void cloud.signOutOfCloud().catch(() => undefined);
      return;
    }

    const explicitIntent = readExplicitSignInIntent();
    const choice = signInChoiceRef.current;
    signInChoiceRef.current = null;
    void activateUserProfile(
      user,
      choice,
      generation,
      explicitIntent?.token,
    );
  };

  const installCloudAccountObserver = (cloud: CloudModule) => {
    if (authObserverReadyRef.current) return;
    authObserverReadyRef.current = true;
    authObserverUnsubscribeRef.current = cloud.observeCloudAccount((user) => {
      if (mountedRef.current) handleCloudAccount(cloud, user);
    });
  };

  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;
    void (async () => {
      let cloud: CloudModule;
      try {
        cloud = await withCloudTimeout(loadCloudModule());
      } catch {
        if (!cancelled) await activateGuestProfile(authGenerationRef.current);
        return;
      }
      if (cancelled) return;

      installCloudAccountObserver(cloud);
    })();
    return () => {
      cancelled = true;
      mountedRef.current = false;
      authObserverReadyRef.current = false;
      authGenerationRef.current += 1;
      cloudWriteRef.current += 1;
      localWriteRef.current += 1;
      authObserverUnsubscribeRef.current?.();
      authObserverUnsubscribeRef.current = undefined;
    };
  }, []);

  useEffect(() => {
    const refreshReadingDate = () => {
      if (reconcilingRef.current) return;
      const current = stateRef.current;
      if (!current || rolloverIfNeeded(current, new Date()) === current) return;
      const user = accountRef.current;
      if (user && navigator.onLine) {
        void requestCloudReconciliation(user);
      } else {
        rolloverLocalState();
      }
    };
    const interval = window.setInterval(refreshReadingDate, 60_000);
    const stopRefreshEvents = watchForCloudRefreshEvents({
      documentTarget: document,
      refreshCloud: () => void requestCloudReconciliation(accountRef.current),
      refreshLocal: refreshReadingDate,
      shouldRefreshCloud: () => Boolean(
        !reconcilingRef.current &&
        !cloudReviewRef.current &&
        accountRef.current &&
        navigator.onLine,
      ),
      windowTarget: window,
    });
    return () => {
      window.clearInterval(interval);
      stopRefreshEvents();
    };
  }, []);

  useEffect(() => {
    const onOffline = () => {
      if (accountRef.current) setSyncStatus("offline");
    };
    const onOnline = () => {
      const user = accountRef.current;
      if (
        !user ||
        cloudReviewRef.current ||
        (reconcilingRef.current && !activeCloudReconciliationRef.current)
      ) return;
      const generation = authGenerationRef.current;
      setSyncStatus("syncing");
      void (async () => {
        if (
          !mountedRef.current ||
          !navigator.onLine ||
          generation !== authGenerationRef.current ||
          accountRef.current?.uid !== user.uid
        ) return;

        const active = activeCloudReconciliationRef.current;
        if (
          active?.generation === generation &&
          active.userId === user.uid
        ) {
          await active.promise;
        }
        if (
          mountedRef.current &&
          !reconcilingRef.current &&
          navigator.onLine &&
          generation === authGenerationRef.current &&
          accountRef.current?.uid === user.uid
        ) {
          await requestCloudReconciliation(user);
        }
      })();
    };
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
    };
  }, []);

  const clearContinuation = () => {
    setExpandedListId(null);
    setRevealedAdditionalCounts({});
    setShowEarlierAdditional(false);
  };

  useEffect(clearContinuation, [account?.uid, state?.activeSession.readingDate]);

  useLayoutEffect(() => {
    if (focusHeading.current) {
      document.querySelector<HTMLElement>("main h2")?.focus({ preventScroll: true });
      focusHeading.current = false;
    }
  }, [view]);

  if (!state) {
    return (
      <main className="loading">
        {profileOpenError ? (
          <section className="setting-card" role="alert">
            <h1>Saved progress couldn’t be opened</h1>
            <p>{profileOpenError}</p>
            <button type="button" onClick={() => window.location.reload()}>
              Retry saved progress
            </button>
          </section>
        ) : "Opening your reading plan…"}
      </main>
    );
  }

  const navigate = (destination: View) => {
    if (view !== destination) {
      setIncludeGuest(false);
      focusHeading.current = true;
      setView(destination);
      if (notice?.kind !== "message") setNotice(null);
    }
    window.scrollTo(0, 0);
  };

  const goal = dailyGoal(state.activeSession);
  const todayCompleted = plannedCompletedCount(state.activeSession);
  const todayAdditional = extraCount(state.activeSession);
  const syncLabel = isQaPreview ? "QA preview"
    : reloadRequired === "setup" ? "Backup setup paused"
    : reloadRequired ? "Cloud version needs review"
    : reconciling && !preview ? "Checking cloud backup…"
    : syncStatus === "denied" ? "Cloud access denied"
    : account ? SYNC_LABELS[syncStatus]
    : "Device only";

  const prepareTodayMutation = (): ReadingState | undefined => {
    if (reconcilingRef.current) return;
    const current = stateRef.current;
    if (!current) return;
    const rolled = rolloverIfNeeded(current, new Date());
    if (rolled !== current) {
      persistState(rolled);
      setExpandedListId(null);
      setReadingNotice("A new reading day has begun. Your tap was not applied; please try again.");
      return;
    }
    if (notice?.kind === "reading") setNotice(null);
    return current;
  };

  const revealContinuation = (listId: ListId) => {
    if (expandedListId === listId) {
      setExpandedListId(null);
      setShowEarlierAdditional(false);
      return;
    }
    const completedAdditional = extraCount(state.activeSession, listId);
    setRevealedAdditionalCounts((current) => ({
      ...current,
      [listId]: Math.max(
        current[listId] ?? 0,
        initialAdditionalRevealCount(completedAdditional),
      ),
    }));
    setShowEarlierAdditional(false);
    setExpandedListId(listId);
  };

  const updateToday = (listId: ListId, completed: boolean, offset: number) => {
    const current = prepareTodayMutation();
    if (!current) return;
    try {
      if (!completed && extraCount(current.activeSession, listId)) {
        throw new Error("Undo additional chapters first.");
      }
      const next = offset === 0
        ? setCompletion(current, listId, completed)
        : completed
          ? completeNextAdditionalChapter(current, listId, offset)
          : undoLastAdditionalChapter(current, listId, offset + 1);
      persistState(next);
      if (!completed && next !== current && expandedListId === listId) {
        setExpandedListId(null);
        setShowEarlierAdditional(false);
      }
    } catch (error) {
      const additional = extraCount(current.activeSession, listId);
      if (!completed && additional > 0) {
        setRevealedAdditionalCounts((revealed) => ({
          ...revealed,
          [listId]: Math.max(
            revealed[listId] ?? 0,
            initialAdditionalRevealCount(additional),
          ),
        }));
        setShowEarlierAdditional(false);
        setExpandedListId(listId);
        setReadingNotice(`Undo ${additional} additional ${additional === 1 ? "chapter" : "chapters"} before marking the core chapter unread.`);
      } else {
        setReadingNotice(error instanceof Error ? error.message : "That reading could not be changed.");
      }
    }
  };

  const completeAdditional = (listId: ListId, expectedCompletedCount: number) => {
    const current = prepareTodayMutation();
    if (!current) return;
    try {
      const next = completeNextAdditionalChapter(current, listId, expectedCompletedCount);
      if (next === current) return;
      persistState(next);
      setNotice(null);
    } catch (error) {
      setReadingNotice(error instanceof Error ? error.message : "That chapter could not be marked read.");
    }
  };

  const undoAdditional = (listId: ListId, expectedCompletedCount: number) => {
    const current = prepareTodayMutation();
    if (!current) return;
    try {
      const next = undoLastAdditionalChapter(current, listId, expectedCompletedCount);
      if (next === current) return;
      persistState(next);
      setNotice(null);
    } catch (error) {
      setReadingNotice(error instanceof Error ? error.message : "That reading could not be undone.");
    }
  };

  const downloadBackup = (backupState: ReadingState, suffix = "") => {
    const blob = new Blob([serializeBackup(backupState)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `next-ten-backup-${backupState.activeSession.readingDate}${suffix}.json`;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
  };

  const exportBackup = () => {
    try {
      downloadBackup(stateRef.current ?? state);
      setConfirmation("Backup download started.");
    } catch {
      setMessage("Backup download could not start. Check your browser’s download settings and try again.");
    }
  };

  const importBackup = async (event: ChangeEvent<HTMLInputElement>) => {
    if (isQaPreview) return;
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const profile = captureActiveProfile();
    lockInteractions();
    try {
      // Safari can focus the window before dispatching the file change event.
      // Keep our lock while the in-flight refresh selects the latest safety copy.
      const refresh = activeCloudReconciliationRef.current;
      if (refresh?.generation === profile.generation) await refresh.promise;
      if (!isActiveProfile(profile) || cloudReviewRef.current) return;
      if (interactionLockCountRef.current !== 1) {
        setMessage("Wait for the current change to finish, then choose your backup again.");
        return;
      }
      if (file.size > MAX_BACKUP_FILE_BYTES) {
        throw new Error("That backup is too large to import.");
      }
      const backup = parseBackupJson(await file.text(), new Date());
      if (!isActiveProfile(profile) || cloudReviewRef.current) return;
      const confirmed = await new Promise<boolean>((decide) => {
        setPreview({ profile, fileName: file.name, backup, decide });
      });
      setPreview(null);
      if (!confirmed || !isActiveProfile(profile) || cloudReviewRef.current) return;
      const importedState = rolloverIfNeeded(backup, new Date());
      const current = stateRef.current;
      if (!current) return;
      downloadBackup(current, "-before-import");
      const imported = rebaseReadingState(importedState, current.revision);
      try {
        await commitReadingReplacement(profile.scope, imported);
      } catch {
        throw new Error("The backup could not be saved on this device. Your current reading was left unchanged.");
      }
      if (!isActiveProfile(profile)) return;
      stateRef.current = imported;
      setState(imported);
      setIncludeGuest(false);
      clearContinuation();
      setStorageError("");
      submitCloudSave(imported);
      setConfirmation("Backup restored.");
    } catch (error) {
      if (isActiveProfile(profile)) {
        setMessage(error instanceof SyntaxError
          ? "This file is not valid JSON. Choose a Next Ten backup and try again."
          : error instanceof Error ? error.message : "Could not restore this backup.");
      }
    } finally {
      unlockInteractions();
    }
  };

  const reset = async () => {
    if (reconcilingRef.current) return;
    if (!window.confirm("Reset all reading progress and return to Day 1?")) return;
    const profile = captureActiveProfile();
    const current = stateRef.current;
    if (!current) return;
    lockInteractions();
    try {
      downloadBackup(current, "-before-reset");
      const fresh = resetReadingState(current, new Date());
      await commitReadingReplacement(profile.scope, fresh);
      if (!isActiveProfile(profile)) return;
      stateRef.current = fresh;
      setState(fresh);
      setIncludeGuest(false);
      clearContinuation();
      setStorageError("");
      submitCloudSave(fresh);
      setConfirmation("Progress reset to Day 1. A safety backup was downloaded.");
    } catch {
      if (isActiveProfile(profile)) {
        setMessage("Progress could not be reset. Your current reading was left unchanged.");
      }
    } finally {
      unlockInteractions();
    }
  };

  const signIn = async (selectedGoal: number, transferGuest = false) => {
    if (isQaPreview) return;
    if (authActionRef.current || reconcilingRef.current) return;
    const profile = captureActiveProfile();
    const guest = transferGuest && profile.scope === GUEST_READING_STATE_SCOPE ? stateRef.current : undefined;
    setIncludeGuest(false);
    authActionRef.current = "sign-in";
    lockInteractions();
    let explicitIntentToken: string | undefined;
    try {
      setMessage("");
      setSyncStatus("syncing");
      const cloud = await withCloudTimeout(loadCloudModule());
      if (!isActiveProfile(profile)) return;
      explicitIntentToken = stageExplicitSignInIntent()?.token;
      const initial = guest ?? createInitialState(new Date(), {
        rolloverHour: DEFAULT_ROLLOVER_HOUR, dailyGoal: selectedGoal,
      });
      const popup = Promise.resolve().then(() => cloud.signInToCloud());
      const choice = popup.then((user) => ({ uid: user.uid, initial }), () => null);
      signInChoiceRef.current = choice;
      const user = await popup;
      if (!isVerifiedGoogleAccount(user)) {
        signInChoiceRef.current = null;
        if (explicitIntentToken) {
          clearExplicitSignInIntent(explicitIntentToken);
        }
        await cloud.signOutOfCloud();
        setSyncStatus("denied");
        setMessage("Cloud protection requires a verified Google account.");
        return;
      }
      // Normally the auth observer performs the profile switch. This fallback
      // recovers if the cloud module could not load during initial startup.
      if (!authObserverReadyRef.current) {
        signInChoiceRef.current = null;
        const generation = ++authGenerationRef.current;
        cloudWriteRef.current += 1;
        localWriteRef.current += 1;
        await activateUserProfile(
          user,
          choice,
          generation,
          explicitIntentToken,
        );
        installCloudAccountObserver(cloud);
      }
    } catch (error) {
      signInChoiceRef.current = null;
      if (explicitIntentToken && !accountRef.current) {
        clearExplicitSignInIntent(explicitIntentToken);
      }
      setSyncStatus("local");
      setMessage(error instanceof Error ? error.message : "Google sign-in did not finish.");
    } finally {
      authActionRef.current = undefined;
      unlockInteractions();
    }
  };

  const signOut = async () => {
    if (authActionRef.current || reconcilingRef.current) return;
    authActionRef.current = "sign-out";
    lockInteractions();
    try {
      const cloud = await withCloudTimeout(loadCloudModule());
      await cloud.signOutOfCloud();
      if (!authObserverReadyRef.current) {
        const generation = ++authGenerationRef.current;
        cloudWriteRef.current += 1;
        localWriteRef.current += 1;
        await activateGuestProfile(generation);
      }
      setConfirmation("Signed out. Your guest profile is ready.");
    } catch {
      setMessage("Sign-out did not finish. Try again when you are online.");
    } finally {
      authActionRef.current = undefined;
      unlockInteractions();
    }
  };

  if (setupPending && account && !reloadRequired) {
    return (
      <main className="loading">
        <section className="setting-card cloud-card setup-card">
          <h1>{reconciling ? "Opening your plan…" : "Finish opening your plan"}</h1>
          <p role="status">{reconciling
            ? "Checking for saved reading progress."
            : storageError || "We couldn’t check for saved reading progress. Retry when you’re online or sign out to read as a guest."}</p>
          {!reconciling && (
            <>
              <button className="primary-button" type="button" onClick={() => void requestCloudReconciliation()}>Retry cloud</button>
              <button type="button" onClick={signOut}>Sign out</button>
            </>
          )}
        </section>
      </main>
    );
  }

  const startGuest = async (selectedGoal: number) => {
    if (reconcilingRef.current || accountRef.current) return;
    const profile = captureActiveProfile();
    lockInteractions();
    setMessage("");
    try {
      const initial = createInitialState(new Date(), {
        rolloverHour: DEFAULT_ROLLOVER_HOUR,
        dailyGoal: selectedGoal,
      });
      const created = await createGuestIfAbsent(initial);
      if (!isActiveProfile(profile)) return;
      if (created) {
        stateRef.current = initial;
        setState(initial);
        setWelcome(false);
      } else {
        await activateGuestProfile(profile.generation);
        if (!isActiveProfile(profile)) return;
        setConfirmation("Opened the plan already started on this device.");
      }
      navigate("today");
    } catch {
      if (isActiveProfile(profile)) setMessage("Couldn’t save a plan on this device. Check your browser storage and try again.");
    } finally {
      unlockInteractions();
    }
  };

  if (welcome && !account) {
    return (
      <div className="app-shell">
        <PlanPicker
          mode="welcome"
          onAppearanceChange={changeAppearance}
          busy={reconciling}
          message={notice?.kind === "message" ? notice.text : ""}
          onSubmit={startGuest}
          onSignIn={(selectedGoal) => {
            navigate("today");
            void signIn(selectedGoal);
          }}
        />
      </div>
    );
  }

  return (
    <div className="app-shell">
      {isQaPreview && (
        <aside className="qa-preview-banner" aria-label="QA preview">
          <strong>QA preview · PR #{qaPrNumber} · {qaCommitSha?.slice(0, 12)}</strong>
          <span>Synthetic guest data only. Sign-in and backup import are disabled. This public link expires.</span>
        </aside>
      )}
      <header className="topbar">
        <svg className="brand-mark" aria-hidden="true" viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round">
          <path d="M14 11Q9 8 2 9v14q6-1 12 2 6-3 12-2V9q-7-1-12 2v14M14 2v6m-3-3h6" />
        </svg>
        <h1>Next Ten</h1>
        <nav className="bottom-nav" data-view={view} aria-label="Main navigation">
          <button aria-current={view === "today" ? "page" : undefined} className={view === "today" ? "active" : ""} onClick={() => navigate("today")} type="button"><NavIcon view="today" />Today</button>
          <button aria-current={view === "history" ? "page" : undefined} className={view === "history" ? "active" : ""} onClick={() => navigate("history")} type="button"><NavIcon view="history" />History</button>
          <button aria-current={view === "settings" ? "page" : undefined} className={view === "settings" ? "active" : ""} onClick={() => navigate("settings")} type="button"><NavIcon view="settings" />Settings</button>
        </nav>
        <div
          className={`sync-status ${syncStatus === "denied" || syncStatus === "error" || reloadRequired ? "is-warning" : ""}`}
          role="status"
        >
          <button type="button" onClick={() => navigate("settings")} aria-label={`${syncLabel}. Open backup options`}>
            <svg aria-hidden="true" viewBox="0 0 24 24">
              {account ? <path d="M6 18a4.5 4.5 0 0 1-.3-9 6.5 6.5 0 0 1 12.7 1A4 4 0 1 1 19 18Z" />
                : <path d="M7 2h10q2 0 2 2v16q0 2-2 2H7q-2 0-2-2V4q0-2 2-2Zm3 16h4" />}
            </svg>
            {syncLabel}
          </button>
        </div>
      </header>

      <main>
        {storageError && <div className="storage-alert" role="alert">{storageError}</div>}
        {view === "today" && (
          <section className="today-view">
            <div className="frontispiece">
              <div className="session-heading">
                <div>
                  <h2 tabIndex={-1}>Today</h2>
                  <p>{formatDate(state.activeSession.readingDate)}</p>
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
                session={state.activeSession}
                interactive={!reconciling}
                onChange={updateToday}
                onContinue={revealContinuation}
                expandedListId={expandedListId}
                afterRow={(listId) => (
                  expandedListId === listId
                  && state.activeSession.completedCounts[listId] >= plannedCount(state.activeSession, listId)
                ) ? (
                  <AdditionalReadingPanel
                    session={state.activeSession}
                    listId={listId}
                    revealedCount={revealedAdditionalCounts[listId] ?? 0}
                    showEarlier={showEarlierAdditional}
                    interactive={!reconciling}
                    onToggleEarlier={() => setShowEarlierAdditional((visible) => !visible)}
                    onShowNext={() => {
                      setRevealedAdditionalCounts((current) => ({
                        ...current,
                        [listId]: Math.min(
                          Math.max(
                            current[listId] ?? 0,
                            initialAdditionalRevealCount(extraCount(state.activeSession, listId)),
                          ) + 3,
                          MAX_COMPLETED_CHAPTERS_PER_LIST_PER_SESSION - plannedCount(state.activeSession, listId),
                        ),
                      }));
                      setShowEarlierAdditional(false);
                    }}
                    onCollapse={() => {
                      setExpandedListId(null);
                      setShowEarlierAdditional(false);
                    }}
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
              <p className="quiet-note">Your next reading day starts at {formatHour(state.settings.rolloverHour)} Unread chapters stay in place.</p>
            </div>
          </section>
        )}

        {view === "history" && (
          <HistoryView key={account?.uid ?? "guest"} sessions={state.history} formatDate={formatDate}>
            {(session) => (
              <>
                <SessionRows session={session} interactive={false} />
                <HistoryAdditionalReading session={session} />
              </>
            )}
          </HistoryView>
        )}

        {view === "settings" && (
          <section className="secondary-view settings-view">
            <h2 tabIndex={-1}>Settings</h2>
            <div className="settings-reading">
              {isQaPreview ? (
                <div className="setting-card cloud-card">
                  <strong>Synthetic QA preview.</strong>
                  <p>Reading stays in this preview’s local guest profile. Cloud accounts and personal backup imports are disabled.</p>
                </div>
              ) : (
                <div className={`setting-card cloud-card ${account ? "connected" : ""}`}>
                  {account ? (
                    <>
                      <div>
                        <strong>{syncStatus === "saved" ? "Cloud protection is on." : "Signed in to cloud."}</strong>
                        <p>{account.email} · {syncStatus === "syncing" ? "Checking and saving…" : syncStatus === "offline" ? "Cloud unavailable" : syncStatus === "error" ? "Cloud copy could not be read. This device did not upload changes." : reloadRequired === "setup" ? "Reload to finish backup setup" : syncStatus === "denied" ? "Another cloud version needs review" : "All changes saved"}</p>
                        <p>Only this verified Google account can read the cloud copy.</p>
                      </div>
                      {(syncStatus === "offline" || syncStatus === "error") && (
                        <button type="button" onClick={() => void requestCloudReconciliation()} disabled={reconciling}>Retry cloud</button>
                      )}
                      <button type="button" onClick={signOut} disabled={reconciling}>Sign out</button>
                    </>
                  ) : (
                    <>
                      <div>
                        <strong>{syncStatus === "denied" ? "Cloud access needs attention." : "Protect your progress"}</strong>
                        <p>Back up your reading and sync across devices.</p>
                      </div>
                      <label className="guest-transfer">
                        <input
                          type="checkbox"
                          checked={includeGuest}
                          disabled={reconciling}
                          onChange={(event) => setIncludeGuest(event.target.checked)}
                        />
                        Use guest progress for a new account
                      </label>
                      <button className="primary-button" type="button" onClick={() => void signIn(DEFAULT_DAILY_GOAL, includeGuest)} disabled={reconciling}>
                        {reconciling && !preview ? "Checking cloud…" : "Sign in with Google"}
                      </button>
                    </>
                  )}
                </div>
              )}
              <GoalPreference
                key={account?.uid ?? "guest"}
                started={todayCompleted + todayAdditional > 0}
                goal={state.settings.dailyGoal ?? DEFAULT_DAILY_GOAL}
                activeGoal={goal}
                disabled={reconciling}
                onChange={(nextGoal) => {
                  const current = stateRef.current;
                  if (current && !reconcilingRef.current) {
                    clearContinuation();
                    persistState(setDailyGoal(rolloverIfNeeded(current, new Date()), nextGoal));
                  }
                }}
              />
              <div className="setting-card preference">
                <label htmlFor="appearance">Appearance</label>
                <select
                  id="appearance"
                  defaultValue={document.documentElement.dataset.theme}
                  onChange={(event) => changeAppearance(event.currentTarget.value)}
                >
                  <option value="dark">Dark</option>
                  <option value="light">Light</option>
                  <option value="system">System</option>
                </select>
              </div>
              <div className="setting-card preference">
                <label htmlFor="rollover">Reading day begins</label>
                <select
                  id="rollover"
                  value={state.settings.rolloverHour}
                  disabled={reconciling}
                  onChange={(event) => {
                    const current = stateRef.current;
                    if (current) {
                      const configured = setReadingSettings(current, {
                        ...current.settings,
                        rolloverHour: Number(event.target.value),
                      });
                      persistState(rolloverIfNeeded(configured, new Date()));
                    }
                  }}
                >
                  {Array.from({ length: 24 }, (_, hour) => (
                    <option key={hour} value={hour}>{formatHour(hour)}</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="settings-data">
              <section className="setting-card backup-settings" aria-labelledby="backup-title">
                <div>
                  <h3 id="backup-title">Backup and storage</h3>
                  <p>{isQaPreview ? "Export synthetic test progress only. Do not use this temporary preview for personal reading." : "Save or restore your progress with a JSON file."}</p>
                </div>
                <div className="backup-actions">
                  <button type="button" onClick={exportBackup}>
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M12 15V3m-5 5 5-5 5 5M6 11H5a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2h-1" />
                    </svg>
                    Export JSON backup
                  </button>
                  {!isQaPreview && <>
                    <button ref={importButtonRef} type="button" onClick={() => importInputRef.current?.click()} disabled={reconciling}>
                      <svg viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M12 3v12m-5-5 5 5 5-5M3 15v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4" />
                      </svg>
                      Import JSON backup
                    </button>
                    <input ref={importInputRef} hidden type="file" accept="application/json,.json" onChange={importBackup} />
                  </>}
                  <StoragePreference />
                </div>
              </section>
              <button className="danger-button" type="button" onClick={reset} disabled={reconciling}>Reset to Day 1</button>
            </div>
          </section>
        )}
      </main>

      {preview && (
        <dialog
          ref={restoreDialog}
          className="restore-dialog"
          aria-labelledby="restore-title"
          aria-describedby="restore-impact"
          onCancel={() => preview.decide(false)}
        >
          <h2 id="restore-title">Restore this backup?</h2>
          <p className="restore-file">{preview.fileName}</p>
          <div className="restore-summary">
            <strong>{formatDate(preview.backup.activeSession.readingDate, true)}</strong>
            <span>{plannedCompletedCount(preview.backup.activeSession)} of {dailyGoal(preview.backup.activeSession)} completed
              {extraCount(preview.backup.activeSession) > 0 &&
                ` · +${extraCount(preview.backup.activeSession)} more`}
            </span>
            <span>{preview.backup.history.length} {preview.backup.history.length === 1 ? "day" : "days"} in History</span>
          </div>
          <p id="restore-impact">
            {preview.profile.userId
              ? "This replaces your reading progress and settings on this device and syncs them to your account."
              : "This replaces your guest reading progress and settings on this device."}
            {" "}A safety copy will download first.
          </p>
          <div className="restore-actions">
            <button type="button" onClick={() => preview.decide(false)}>Cancel</button>
            <button type="button" onClick={() => preview.decide(true)}>Restore</button>
          </div>
        </dialog>
      )}

      {(reloadRequired || notice) && (
        <div className="toast" role="status" aria-live="polite">
          <span>{reloadRequired === "setup"
            ? "Backup setup paused. Reload before marking more chapters so your changes can be saved."
            : reloadRequired ? "Cloud has another version. Reload to choose which progress to keep."
            : notice?.text}</span>
          <button
            type="button"
            aria-label={reloadRequired === "setup" ? "Reload to finish backup setup"
              : reloadRequired ? "Reload and reconcile cloud progress" : "Dismiss message"}
            onClick={() => {
              if (reloadRequired) window.location.reload();
              else setNotice(null);
            }}
          >{reloadRequired ? "Reload" : "×"}</button>
        </div>
      )}
    </div>
  );
}
