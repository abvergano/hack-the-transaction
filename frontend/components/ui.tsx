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
            <span className="sr-only">Step {step}: </span>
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

// Barra compatta su una riga: dice solo dove va il pagamento (lo stato è nello switch dell'intestazione).
const EXECUTION_BANNER: Record<ExecutionKind, { className: string; text: string }> = {
  live: {
    className: "border-t border-ink bg-ink text-white",
    text: "Approved payments really go to the Open Bank Project sandbox (SANDBOX_TAN): the outcome is the bank's, never simulated.",
  },
  fallback: {
    className: "border-y-2 border-agent bg-agent-wash text-ink",
    text: "Ed25519 signature, verification and SHA-256 chain run on the real backend; no payment goes to Open Bank Project: sending and balance are simulated (DEMO_FALLBACK on).",
  },
  offline: {
    className: "border-y-2 border-agent bg-agent text-white",
    text: "No calls to the backend or the bank: Ed25519 signature and SHA-256 are computed in the browser; catalog, balance and payment are simulated.",
  },
};

/** Fascia a tutta larghezza sotto l'intestazione: dichiara alla giuria dove va il pagamento. */
export function ExecutionBanner({ mode, execution }: { mode: Mode; execution: ExecutionMode | null }) {
  const kind = executionKind(mode, execution);
  if (!kind) return null;
  const banner = EXECUTION_BANNER[kind];
  return <p className={`px-6 py-1.5 text-sm font-medium xl:px-8 ${banner.className}`}>{banner.text}</p>;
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
      <span className="font-semibold">Delegated AI Agent</span>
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
