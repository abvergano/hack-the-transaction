import type { ReactNode } from "react";
import { BACKEND_CONFIGURED, FALLBACK_ENABLED } from "@/lib/api";

export type BackendStatus = "checking" | "online" | "offline";

function StatusLine({ status, onRetry }: { status: BackendStatus; onRetry: () => void }) {
  if (!BACKEND_CONFIGURED) {
    return <Indicator dot="bg-agent">Modalità simulata, nessun backend configurato</Indicator>;
  }
  if (status === "checking") {
    return <Indicator dot="bg-tint">Controllo il backend…</Indicator>;
  }
  if (status === "online") {
    return <Indicator dot="bg-pass">Backend collegato</Indicator>;
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
      <Indicator dot={FALLBACK_ENABLED ? "bg-agent" : "bg-block"}>
        {FALLBACK_ENABLED
          ? "Backend non raggiungibile, uso dati simulati"
          : "Backend non raggiungibile"}
      </Indicator>
      <button
        type="button"
        onClick={onRetry}
        className="rounded-[3px] font-medium text-owner underline underline-offset-4 hover:text-ink"
      >
        Riprova
      </button>
    </span>
  );
}

function Indicator({ dot, children }: { dot: string; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span aria-hidden="true" className={`size-2 rounded-full ${dot}`} />
      {children}
    </span>
  );
}

export function Header({
  userId,
  backend,
  onRetry,
  onReset,
  canReset,
}: {
  userId: string;
  backend: BackendStatus;
  onRetry: () => void;
  onReset: () => void;
  canReset: boolean;
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-10 gap-y-5 px-6 pt-7 pb-6 xl:px-8">
      <div>
        <h1 className="font-wide text-[2.125rem] leading-none font-extrabold tracking-[-0.01em]">
          IntentLock
        </h1>
        <p className="mt-2.5 max-w-[62ch] text-[0.9375rem] leading-snug text-ink-soft">
          Ogni pagamento proposto dal tuo agente AI viene confrontato con il mandato che hai
          firmato, prima di arrivare alla banca.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-x-7 gap-y-3 text-sm">
        <p>
          Utente autenticato <strong className="font-semibold text-owner">{userId}</strong>
        </p>
        <p aria-live="polite">
          <StatusLine status={backend} onRetry={onRetry} />
        </p>
        <button
          type="button"
          onClick={onReset}
          disabled={!canReset}
          className="rounded-[3px] border border-ink/25 px-3.5 py-2 font-medium transition-colors hover:border-ink disabled:cursor-not-allowed disabled:opacity-40"
        >
          Nuova demo
        </button>
      </div>
    </header>
  );
}
