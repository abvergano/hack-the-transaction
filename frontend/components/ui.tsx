import type { ButtonHTMLAttributes, ReactNode } from "react";
import type { Mode } from "@/lib/api";
import type { ExecutionMode } from "@/lib/contracts";
import { middleTruncate } from "@/lib/format";

export type Tone = "owner" | "agent" | "verifier";

const SWATCH: Record<Tone, string> = {
  owner: "bg-owner",
  agent: "bg-agent",
  verifier: "bg-ink",
};

export function Column({
  step,
  title,
  actor,
  tone,
  className = "",
  children,
}: {
  step: number;
  title: string;
  actor: ReactNode;
  tone: Tone;
  className?: string;
  children: ReactNode;
}) {
  const titleId = `step-${step}-title`;
  return (
    <section aria-labelledby={titleId} className={`flex min-w-0 flex-col gap-5 px-6 py-7 xl:px-8 ${className}`}>
      <header className="flex items-start gap-4">
        <span
          aria-hidden="true"
          className="font-wide -mt-1 text-[2.75rem] leading-none font-light text-ink-soft/60 tabular-nums"
        >
          {step}
        </span>
        <div>
          <h2 id={titleId} className="text-[1.625rem] leading-tight font-semibold">
            <span className="sr-only">Passo {step}: </span>
            {title}
          </h2>
          <p className="mt-1 flex items-center gap-2 text-sm text-ink-soft">
            <span aria-hidden="true" className={`size-2.5 rounded-[2px] ${SWATCH[tone]}`} />
            {actor}
          </p>
        </div>
      </header>
      {children}
    </section>
  );
}

const BUTTON_TONES: Record<Tone, string> = {
  owner: "bg-owner hover:bg-[#1a3872]",
  agent: "bg-agent hover:bg-[#7d4700]",
  verifier: "bg-ink hover:bg-[#0a1427]",
};

export function ActionButton({
  tone,
  busy = false,
  busyLabel,
  children,
  disabled,
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  tone: Tone;
  busy?: boolean;
  busyLabel: string;
}) {
  return (
    <button
      {...props}
      disabled={disabled || busy}
      aria-busy={busy}
      className={`inline-flex min-h-12 items-center justify-center rounded-[3px] px-5 py-3 text-base font-semibold text-white transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${BUTTON_TONES[tone]} ${className}`}
    >
      {busy ? busyLabel : children}
    </button>
  );
}

export function SecondaryButton({
  children,
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...props}
      className={`inline-flex min-h-10 items-center justify-center rounded-[3px] border border-ink/25 px-3.5 py-2 text-sm font-medium transition-colors hover:border-ink disabled:cursor-not-allowed disabled:opacity-40 ${className}`}
    >
      {children}
    </button>
  );
}

/** Da dove arriva un dato: backend reale o simulazione offline. Sempre visibile. */
export function ModeTag({ mode }: { mode: Mode }) {
  const live = mode === "live";
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-ink-soft">
      <span aria-hidden="true" className={`size-1.5 rounded-full ${live ? "bg-ink" : "bg-agent"}`} />
      {live ? "Dal backend reale" : "Simulazione offline"}
    </span>
  );
}

export type ExecutionKind = "live" | "fallback" | "offline";

/**
 * Dove finisce davvero il pagamento. La sessione offline vince sempre; sul backend
 * reale decide execution_mode: LIVE_OBP = sandbox OBP, SIMULATED_FALLBACK = demo.
 */
export function executionKind(mode: Mode, execution: ExecutionMode | null): ExecutionKind | null {
  if (mode === "offline") return "offline";
  if (execution === "LIVE_OBP") return "live";
  if (execution === "SIMULATED_FALLBACK") return "fallback";
  return null;
}

// Live = blocco pieno inchiostro; demo = famiglia ambra. Distinguibili anche in scala di grigi.
const EXECUTION_BADGE: Record<ExecutionKind, { tag: string; label: string; className: string; dot: string }> = {
  live: {
    tag: "Live OBP",
    label: "Sandbox Open Bank Project",
    className: "bg-ink text-white",
    dot: "bg-white ring-[3px] ring-white/30",
  },
  fallback: {
    tag: "Demo",
    label: "Pagamento simulato dal backend",
    className: "border-2 border-agent bg-agent-wash text-ink",
    dot: "bg-agent",
  },
  offline: {
    tag: "Offline",
    label: "Simulazione nel browser",
    className: "bg-agent text-white",
    dot: "bg-white",
  },
};

/** Badge ad alto contrasto: LIVE_OBP contro demo/offline, leggibile dal fondo sala. */
export function ExecutionBadge({
  mode,
  execution,
  size = "md",
}: {
  mode: Mode;
  execution: ExecutionMode | null;
  size?: "md" | "lg";
}) {
  const kind = executionKind(mode, execution);
  if (!kind) return null;
  const badge = EXECUTION_BADGE[kind];
  const large = size === "lg";
  return (
    <span
      className={`inline-flex items-center rounded-[4px] leading-none ${large ? "gap-3 px-3.5 py-2.5 text-base" : "gap-2 px-2.5 py-1.5 text-sm"} ${badge.className}`}
    >
      <span aria-hidden="true" className={`shrink-0 rounded-full ${large ? "size-2.5" : "size-2"} ${badge.dot}`} />
      <span className="font-wide font-black tracking-[0.06em] uppercase">{badge.tag}</span>
      <span aria-hidden="true" className="opacity-60">·</span>
      <span className="font-semibold">{badge.label}</span>
    </span>
  );
}

/** Fascia a tutta larghezza sotto l'intestazione: dichiara alla giuria dove va il pagamento. */
export function ExecutionBanner({ mode, execution }: { mode: Mode; execution: ExecutionMode | null }) {
  switch (executionKind(mode, execution)) {
    case "live":
      return (
        <p className="border-t border-ink bg-ink px-6 py-3 text-[0.9375rem] text-white xl:px-8">
          <strong className="font-wide font-black tracking-[0.04em] uppercase">Esecuzione live su Open Bank Project.</strong>{" "}
          I pagamenti approvati dal firewall partono davvero verso la sandbox OBP (Transaction Request SANDBOX_TAN):
          l&apos;esito mostrato è quello restituito dalla banca, mai simulato.
        </p>
      );
    case "fallback":
      return (
        <p className="border-y-2 border-agent bg-agent-wash px-6 py-3 text-[0.9375rem] text-ink xl:px-8">
          <strong className="font-wide font-black tracking-[0.04em] uppercase">Demo: pagamento simulato dal backend.</strong>{" "}
          Firma Ed25519, verifica e catena SHA-256 girano sul backend reale, ma nessun pagamento parte verso Open Bank
          Project: invio e saldo sono simulati (DEMO_FALLBACK attivo).
        </p>
      );
    case "offline":
      return (
        <p className="border-y-2 border-agent bg-agent px-6 py-3 text-[0.9375rem] text-white xl:px-8">
          <strong className="font-wide font-black tracking-[0.04em] uppercase">Simulazione offline.</strong> Nessuna
          chiamata al backend né alla banca: firma Ed25519 e hash SHA-256 sono calcolati davvero nel browser; catalogo,
          saldo e pagamento sono simulati.
        </p>
      );
    default:
      return null;
  }
}

/** Hash, firme e identificativi: monospazio, abbreviati, valore intero nel tooltip. */
export function Hash({
  value,
  head = 10,
  tail = 8,
  className = "",
}: {
  value: string;
  head?: number;
  tail?: number;
  className?: string;
}) {
  return (
    <code title={value} className={`font-mono text-[0.8125rem] break-all ${className}`}>
      {middleTruncate(value, head, tail)}
    </code>
  );
}

export function AgentBadge({ passportId }: { passportId: string }) {
  return (
    <span className="inline-flex items-center gap-2 rounded-[3px] border border-agent/35 bg-agent-wash px-2.5 py-1 text-sm text-agent">
      <svg aria-hidden="true" viewBox="0 0 16 16" className="size-4 fill-none stroke-current" strokeWidth="1.4">
        <rect x="2.5" y="1.5" width="11" height="13" rx="1.5" />
        <circle cx="8" cy="6.5" r="2.2" />
        <path d="M4.8 11.5h6.4" />
      </svg>
      <span className="font-semibold">Agente AI Delegato</span>
      <Hash value={passportId} head={8} tail={4} className="text-ink" />
    </span>
  );
}

export interface ShownError {
  title: string;
  detail: string;
  endpoint?: string;
  hint?: string;
}

/** Errore reale del backend o della simulazione: titolo, chiamata, dettaglio, cosa fare. */
export function ErrorPanel({ error, action }: { error: ShownError; action?: ReactNode }) {
  return (
    <div role="alert" className="rounded-[3px] border-l-[3px] border-block bg-block-wash/60 px-3.5 py-3 text-sm">
      <p className="font-semibold text-block">{error.title}</p>
      {error.endpoint && <p className="mt-0.5 font-mono text-[0.8125rem] text-ink-soft">{error.endpoint}</p>}
      <p className="mt-1 break-words">{error.detail}</p>
      {error.hint && <p className="mt-1.5 text-ink-soft">{error.hint}</p>}
      {action && <div className="mt-2.5">{action}</div>}
    </div>
  );
}
