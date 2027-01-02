"use client";

import { useRef, useState } from "react";
import { useSyncEngine } from "../lib/sync";
import { formatSyncError, isLocalSyncStorageError } from "../src/core/auth/syncRecovery";
import { useAuthSession } from "../src/sync/AuthSyncProvider";
import ActionDialog from "./ActionDialog";

type Issue = {
  readonly identity: string;
  readonly key: string;
  readonly detail: string;
  readonly localStorageFailure: boolean;
  readonly pendingCount: number | undefined;
};

export default function SyncRecoveryDialog() {
  const auth = useAuthSession();
  if (!auth.sessionReady) return null;

  if (!auth.session.authenticated) {
    if (!auth.sessionError) return null;
    return <SignedOutSessionErrorDialog error={auth.sessionError} onRetry={auth.refreshSession} />;
  }

  return <SignedInSyncRecoveryDialog key={JSON.stringify([auth.session.userId, auth.session.streamId])} />;
}

function SignedOutSessionErrorDialog({
  error,
  onRetry,
}: {
  readonly error: unknown;
  readonly onRetry: () => Promise<unknown>;
}) {
  const detail = formatSyncError(error);
  const [dismissedKey, setDismissedKey] = useState<string>();
  const [retrying, setRetrying] = useState(false);
  if (dismissedKey === detail && !retrying) return null;

  return (
    <ActionDialog
      onClose={retrying ? undefined : () => setDismissedKey(detail)}
      actions={
        retrying
          ? []
          : [
            { label: "Keep working", action: () => setDismissedKey(detail), variant: "neutral" },
            {
              label: "Retry",
              action: () => {
                setRetrying(true);
                void onRetry().finally(() => setRetrying(false));
              },
              variant: "primary",
            },
          ]
      }
      message={(
        <div aria-busy={retrying}>
          <h2 style={{ margin: "0 0 var(--ds-space-3)", color: "var(--ds-color-text)", fontSize: "var(--ds-font-size-lg)" }}>
            Session check failed
          </h2>
          {retrying ? (
            <p role="status" aria-live="polite">Checking session…</p>
          ) : (
            <>
              <p>Existing local data is kept. Retry checking your session, or dismiss this message.</p>
              <details>
                <summary style={{ cursor: "pointer" }}>Error details</summary>
                <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontSize: "inherit" }}>{detail}</pre>
              </details>
            </>
          )}
        </div>
      )}
    />
  );
}

function describeIssue(identity: string, error: unknown, pendingCount: number): Issue {
  const detail = formatSyncError(error);
  const localStorageFailure = isLocalSyncStorageError(error);
  return {
    identity,
    key: JSON.stringify([identity, detail]),
    detail,
    localStorageFailure,
    pendingCount: localStorageFailure ? pendingCount : undefined,
  };
}

function SignedInSyncRecoveryDialog() {
  const auth = useAuthSession();
  const { status, conflicts, clearConflicts, sync } = useSyncEngine();
  const identity = JSON.stringify([auth.session.userId, auth.session.streamId]);

  const rawError = auth.sessionError ?? (status.state === "error" ? status.lastError : undefined);
  const observedIssue = rawError == null ? undefined : describeIssue(identity, rawError, status.pendingCount);

  const [retainedIssue, setRetainedIssue] = useState<Issue>();
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(() => new Set());
  const [operation, setOperation] = useState<"retry" | "reset">();
  const [failure, setFailure] = useState<{ identity: string; detail: string; operation: "retry" | "reset" }>();
  const operationInProgress = useRef(false);
  const busy = operation !== undefined;
  const transitional = status.state === "syncing";
  const localFailure = failure?.identity === identity ? failure : undefined;

  // Keep the last error visible while a retry temporarily clears the sync error.
  if (observedIssue) {
    if (observedIssue.key !== retainedIssue?.key
      || observedIssue.pendingCount !== retainedIssue.pendingCount
      || observedIssue.localStorageFailure !== retainedIssue.localStorageFailure) {
      setRetainedIssue(observedIssue);
    }
  } else if (retainedIssue && !busy && !transitional) {
    setRetainedIssue(undefined);
    setFailure(undefined);
    setDismissed(new Set());
  }

  const issue =
    observedIssue
    ?? (retainedIssue?.identity === identity && (busy || transitional || localFailure)
      ? retainedIssue
      : undefined);

  // Surface OCC rebase conflicts when there is no blocking sync error.
  if ((!issue || (dismissed.has(issue.key) && !busy)) && conflicts.length > 0) {
    const conflictSummary = conflicts
      .map((c) => `${c.source}: ${c.reason.kind} (tx ${c.transaction.meta.txId})`)
      .join("\n");
    return (
      <ActionDialog
        onClose={clearConflicts}
        actions={[{ label: "Dismiss", action: clearConflicts, variant: "primary" }]}
        message={(
          <div>
            <h2 style={{ margin: "0 0 var(--ds-space-3)", color: "var(--ds-color-text)", fontSize: "var(--ds-font-size-lg)" }}>
              Sync conflict resolved from server
            </h2>
            <p>
              {conflicts.length} offline {conflicts.length === 1 ? "edit conflicted" : "edits conflicted"} with newer server changes and {conflicts.length === 1 ? "was" : "were"} rolled back to confirmed state.
            </p>
            <details>
              <summary style={{ cursor: "pointer" }}>Conflict details</summary>
              <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontSize: "inherit" }}>
                {conflictSummary}
              </pre>
            </details>
          </div>
        )}
      />
    );
  }

  if (!issue || (dismissed.has(issue.key) && !busy)) return null;

  const dismiss = () => {
    if (operationInProgress.current) return;
    setDismissed((previous) => new Set(previous).add(issue.key));
    setFailure(undefined);
  };

  const run = async (action: "retry" | "reset") => {
    if (operationInProgress.current) return;
    operationInProgress.current = true;
    setOperation(action);
    setFailure(undefined);
    try {
      if (action === "reset") {
        await auth.resetLocalSync();
      } else {
        await auth.refreshSession();
        await sync();
      }
    } catch (caught) {
      setFailure({ identity, detail: formatSyncError(caught), operation: action });
    }
    operationInProgress.current = false;
    setOperation(undefined);
  };

  return (
    <ActionDialog
      onClose={busy ? undefined : dismiss}
      actions={
        busy
          ? []
          : issue.localStorageFailure
            ? [
              { label: "Keep working", action: dismiss, variant: "neutral" },
              { label: "Retry", action: () => { void run("retry"); }, variant: "secondary" },
              { label: "Reset and reload", action: () => { void run("reset"); }, variant: "destructive" },
            ]
            : [
              { label: "Keep working", action: dismiss, variant: "neutral" },
              { label: "Retry", action: () => { void run("retry"); }, variant: "primary" },
            ]
      }
      message={(
        <div aria-busy={busy}>
          <h2 style={{ margin: "0 0 var(--ds-space-3)", color: "var(--ds-color-text)", fontSize: "var(--ds-font-size-lg)" }}>
            {issue.localStorageFailure ? "Reset local sync data?" : "Sync could not complete"}
          </h2>
          {busy ? (
            <p role="status" aria-live="polite">
              {operation === "retry" ? "Retrying sync…" : "Resetting local sync data and reloading…"}
            </p>
          ) : (
            <>
              {issue.localStorageFailure ? (
                <>
                  <p>The app could not use its local sync storage. Resetting it may fix this problem.</p>
                  <p><strong>Only annotations already synced to the server will be restored. Unsynced edits will be lost.</strong></p>
                  <p>
                    {issue.pendingCount === undefined
                      ? "The app cannot count unsynced changes because local storage is unavailable."
                      : `${issue.pendingCount} local sync ${issue.pendingCount === 1 ? "change has" : "changes have"} not yet been confirmed by the server.`}
                  </p>
                  <p>Choose Keep working to leave local data intact.</p>
                </>
              ) : (
                <p>Existing local data is kept. Retry sync, or dismiss this message and try again later.</p>
              )}
              {localFailure && (
                <p role="alert" style={{ color: "var(--ds-color-danger, #b42318)" }}>
                  {localFailure.operation === "reset" ? "Reset failed" : "Retry failed"}: {localFailure.detail}
                </p>
              )}
              <details>
                <summary style={{ cursor: "pointer" }}>Error details</summary>
                <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", fontSize: "inherit" }}>
                  {issue.detail}
                </pre>
              </details>
            </>
          )}
        </div>
      )}
    />
  );
}
