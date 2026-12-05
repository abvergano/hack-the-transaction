import type { ReactNode } from "react";
import { BACKEND_CONFIGURED, OFFLINE_ALLOWED, type Mode, type Session } from "@/lib/api";
import type { DecimalString, ExecutionMode } from "@/lib/contracts";
import { formatAmount } from "@/lib/format";
import { Hash, executionKind, type ExecutionKind } from "./ui";
import { Seal } from "./Seal";

/** Marchio: il sigillo dello SHA-256 della parola "IntentLock". */
const BRAND_SEAL = "5d860cfdadafefa2bce7abe47d7ec54f98a9a996f8d5d460049950651f93ee83";

export type BackendStatus = "checking" | "online" | "unreachable" | "error" | "unconfigured";

/** Saldo mostrato in alto: quello di apertura della sessione, poi l'ultimo balance_after. */
export interface BalanceView {
  amount: DecimalString;
  currency: string;
  /** Dopo un PENDING_VERIFICATION il saldo non è confermato dalla banca. */
  provisional: boolean;
}

function Indicator({ dot, children }: { dot: string; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span aria-hidden="true" className={`size-2 rounded-full ${dot}`} />
      {children}
    </span>
  );
}

function BackendLine({ status, onRetry }: { status: BackendStatus; onRetry: () => void }) {
  switch (status) {
    case "unconfigured":
      return <Indicator dot="bg-tint">No backend configured</Indicator>;
    case "checking":
      return <Indicator dot="bg-tint">Checking the backend…</Indicator>;
    case "online":
      return <Indicator dot="bg-pass">Backend reachable</Indicator>;
    case "unreachable":
    case "error":
      return (
        <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
          <Indicator dot="bg-block">
            {status === "error" ? "Backend error on /health" : "Backend unreachable"}
          </Indicator>
          <button type="button" onClick={onRetry} className="rounded-[3px] font-medium text-owner underline underline-offset-4 hover:text-ink">
            Retry
          </button>
        </span>
      );
  }
}

// Stato reale dell'esecuzione, dentro lo switch: live = blocco pieno inchiostro, demo = famiglia ambra.
// Distinguibili anche in scala di grigi; mai "Sandbox OBP reale" se execution_mode non è LIVE_OBP.
const EXECUTION_STATE: Record<ExecutionKind, { label: string; className: string }> = {
  live: { label: "Live OBP sandbox", className: "bg-ink text-white" },
  fallback: { label: "Real backend (demo)", className: "bg-agent-wash text-ink outline-1 -outline-offset-1 outline-ink/40" },
  offline: { label: "Simulated in browser", className: "bg-agent-wash text-ink outline-1 -outline-offset-1 outline-ink/40" },
};

function ModeSwitch({
  value,
  kind,
  onChange,
  disabled,
}: {
  value: Mode | null;
  /** Stato dell'esecuzione della sessione aperta; null mentre si apre o se non è noto. */
  kind: ExecutionKind | null;
  onChange: (mode: Mode) => void;
  disabled: boolean;
}) {
  const options: { mode: Mode; label: string; available: boolean }[] = [
    { mode: "live", label: "Real backend", available: BACKEND_CONFIGURED },
    { mode: "offline", label: "Offline simulation", available: OFFLINE_ALLOWED },
  ];
  return (
    <div role="group" aria-label="Demo session mode" className="inline-flex rounded-[4px] border border-ink/25 p-0.5">
      {options
        .filter((option) => option.available)
        .map((option) => {
          const active = option.mode === value;
          const state = active && kind ? EXECUTION_STATE[kind] : null;
          return (
            <button
              key={option.mode}
              type="button"
              aria-pressed={active}
              disabled={disabled || active}
              onClick={() => onChange(option.mode)}
              className={`rounded-[3px] px-3.5 py-2 text-base leading-tight font-semibold transition-colors disabled:cursor-default ${
                state
                  ? state.className
                  : active
                    ? "text-ink outline-2 -outline-offset-2 outline-ink/60"
                    : "font-medium text-ink-soft hover:text-ink disabled:opacity-40"
              }`}
            >
              {state ? state.label : option.label}
            </button>
          );
        })}
    </div>
  );
}

export function Header({
  userId,
  backend,
  mode,
  session,
  execution,
  sessionNumber,
  balance,
  onModeChange,
  onNewSession,
  onRetry,
  busy,
  pitch,
}: {
  userId: string;
  backend: BackendStatus;
  /** Modalità della sessione aperta (o di quella che si sta aprendo). */
  mode: Mode | null;
  session: Session | null;
  /** execution_mode in vigore: quello dell'ultimo verdetto, altrimenti quello della sessione. */
  execution: ExecutionMode | null;
  sessionNumber: number;
  balance: BalanceView | null;
  onModeChange: (mode: Mode) => void;
  onNewSession: () => void;
  onRetry: () => void;
  busy: boolean;
  /** Modalità presentazione (?pitch): nasconde il sottotitolo. */
  pitch: boolean;
}) {
  // Lo stato vale solo per la sessione aperta: mentre se ne apre un'altra lo switch resta neutro.
  const kind = session && session.mode === mode ? executionKind(session.mode, execution) : null;
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-10 gap-y-4 px-6 pt-6 pb-5 xl:px-8">
      <div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
          <h1 className="flex items-center gap-2.5 font-wide text-[1.75rem] leading-none font-extrabold tracking-[-0.01em]">
            <Seal hash={BRAND_SEAL} microtext={false} bold className="-my-2 size-11 shrink-0" />
            IntentLock
          </h1>
          <ModeSwitch value={mode} kind={kind} onChange={onModeChange} disabled={busy} />
          <p aria-live="polite" className="sr-only">
            {kind ? `Payment execution: ${EXECUTION_STATE[kind].label}` : ""}
          </p>
        </div>
        {!pitch && (
          <p className="mt-2.5 max-w-[62ch] text-[0.9375rem] leading-snug text-ink-soft">
            Every payment your AI agent proposes is checked against the mandate you signed, before it reaches the
            bank.
          </p>
        )}
      </div>
      {/* flex-1: resta sulla riga del marchio e manda a capo i propri elementi, non l'intero blocco. */}
      <div className="flex min-w-0 flex-1 basis-96 flex-col items-start gap-3 text-sm lg:items-end">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 lg:justify-end">
          <p>
            Signed-in user <strong className="font-semibold">{userId}</strong>
          </p>
          <p aria-live="polite">
            <BackendLine status={backend} onRetry={onRetry} />
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 lg:justify-end">
          <p aria-live="polite" className="text-ink-soft">
            {session ? (
              <>
                Demo session {sessionNumber} <Hash value={session.demoSessionId} head={10} tail={4} className="text-ink" />
              </>
            ) : busy ? (
              "Opening session…"
            ) : (
              "No session open"
            )}
          </p>
          {session && balance && (
            <p aria-live="polite" className="text-ink-soft">
              Balance{" "}
              <strong className="font-semibold text-ink tabular-nums">
                {formatAmount(balance.amount)} {balance.currency}
              </strong>
              {balance.provisional && (
                <span className="ml-1.5 rounded-[3px] bg-agent px-1.5 py-0.5 font-semibold text-white">unconfirmed</span>
              )}
            </p>
          )}
          <button
            type="button"
            onClick={onNewSession}
            disabled={busy || mode === null}
            className="rounded-[3px] border border-ink/25 px-3.5 py-2 font-medium transition-colors hover:border-ink disabled:cursor-not-allowed disabled:opacity-40"
          >
            New Demo Session
          </button>
        </div>
      </div>
    </header>
  );
}
