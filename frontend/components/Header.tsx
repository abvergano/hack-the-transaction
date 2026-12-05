import type { ReactNode } from "react";
import { BACKEND_CONFIGURED, OFFLINE_ALLOWED, type Mode, type Session } from "@/lib/api";
import type { DecimalString, ExecutionMode } from "@/lib/contracts";
import { formatAmount } from "@/lib/format";
import { ExecutionBadge, Hash } from "./ui";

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
      return <Indicator dot="bg-tint">Nessun backend configurato</Indicator>;
    case "checking":
      return <Indicator dot="bg-tint">Controllo il backend…</Indicator>;
    case "online":
      return <Indicator dot="bg-pass">Backend raggiungibile</Indicator>;
    case "unreachable":
    case "error":
      return (
        <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
          <Indicator dot="bg-block">
            {status === "error" ? "Backend in errore su /health" : "Backend non raggiungibile"}
          </Indicator>
          <button type="button" onClick={onRetry} className="rounded-[3px] font-medium text-owner underline underline-offset-4 hover:text-ink">
            Riprova
          </button>
        </span>
      );
  }
}

function ModeSwitch({
  value,
  onChange,
  disabled,
}: {
  value: Mode | null;
  onChange: (mode: Mode) => void;
  disabled: boolean;
}) {
  const options: { mode: Mode; label: string; available: boolean }[] = [
    { mode: "live", label: "Backend reale", available: BACKEND_CONFIGURED },
    { mode: "offline", label: "Simulazione offline", available: OFFLINE_ALLOWED },
  ];
  return (
    <div role="group" aria-label="Modalità della sessione demo" className="inline-flex rounded-[4px] border border-ink/25 p-0.5">
      {options
        .filter((option) => option.available)
        .map((option) => {
          const active = option.mode === value;
          return (
            <button
              key={option.mode}
              type="button"
              aria-pressed={active}
              disabled={disabled || active}
              onClick={() => onChange(option.mode)}
              className={`rounded-[3px] px-3 py-1.5 text-sm font-medium transition-colors disabled:cursor-default ${
                active
                  ? option.mode === "live"
                    ? "bg-ink text-white"
                    : "bg-agent text-white"
                  : "text-ink-soft hover:text-ink disabled:opacity-40"
              }`}
            >
              {option.label}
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
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-10 gap-y-5 px-6 pt-7 pb-6 xl:px-8">
      <div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
          <h1 className="font-wide text-[2.125rem] leading-none font-extrabold tracking-[-0.01em]">IntentLock</h1>
          {session && (
            <p aria-live="polite">
              <span className="sr-only">Esecuzione dei pagamenti: </span>
              <ExecutionBadge mode={session.mode} execution={execution} size="lg" />
            </p>
          )}
        </div>
        <p className="mt-2.5 max-w-[62ch] text-[0.9375rem] leading-snug text-ink-soft">
          Ogni pagamento proposto dal tuo agente AI viene confrontato con il mandato che hai firmato, prima di arrivare
          alla banca.
        </p>
      </div>
      <div className="flex flex-col items-start gap-3 text-sm lg:items-end">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <p>
            Utente autenticato <strong className="font-semibold text-owner">{userId}</strong>
          </p>
          <p aria-live="polite">
            <BackendLine status={backend} onRetry={onRetry} />
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <ModeSwitch value={mode} onChange={onModeChange} disabled={busy} />
          <p aria-live="polite" className="text-ink-soft">
            {session ? (
              <>
                Sessione demo {sessionNumber} <Hash value={session.demoSessionId} head={10} tail={4} className="text-ink" />
              </>
            ) : busy ? (
              "Apro la sessione…"
            ) : (
              "Nessuna sessione aperta"
            )}
          </p>
          {session && balance && (
            <p aria-live="polite" className="text-ink-soft">
              Saldo{" "}
              <strong className="font-semibold text-ink tabular-nums">
                {formatAmount(balance.amount)} {balance.currency}
              </strong>
              {balance.provisional && (
                <span className="ml-1.5 rounded-[3px] bg-agent px-1.5 py-0.5 font-semibold text-white">da verificare</span>
              )}
            </p>
          )}
          <button
            type="button"
            onClick={onNewSession}
            disabled={busy || mode === null}
            className="rounded-[3px] border border-ink/25 px-3.5 py-2 font-medium transition-colors hover:border-ink disabled:cursor-not-allowed disabled:opacity-40"
          >
            Nuova Sessione Demo
          </button>
        </div>
      </div>
    </header>
  );
}
