"use client";

import { useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import type { Mode } from "@/lib/api";
import type { ExecutionMode } from "@/lib/contracts";
import { middleTruncate } from "@/lib/format";

export function Column({
  step,
  title,
  actor,
  className = "",
  children,
}: {
  step: number;
  title: string;
  actor: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const titleId = `step-${step}-title`;
  return (
    <section
      id={`step-${step}`}
      data-n={step}
      aria-labelledby={titleId}
      className={`flex min-w-0 scroll-mt-28 flex-col gap-5 border-t-2 border-t-transparent px-6 py-7 xl:px-8 ${className}`}
    >
      <header>
        <h2 id={titleId} className="flex items-baseline gap-3 text-[1.5rem] leading-tight font-semibold">
          <span aria-hidden="true" className="font-light text-ink-soft tabular-nums">
            {step}
          </span>
          <span className="sr-only">Step {step}: </span>
          {title}
        </h2>
        <p className="mt-1 text-sm text-ink-soft">{actor}</p>
      </header>
      {children}
    </section>
  );
}

/** L'azione principale del passo corrente: un solo colore d'accento in tutta la pagina. */
export function ActionButton({
  busy = false,
  busyLabel,
  children,
  disabled,
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  busy?: boolean;
  busyLabel: string;
}) {
  return (
    <button
      {...props}
      disabled={disabled || busy}
      aria-busy={busy}
      className={`inline-flex min-h-12 items-center justify-center rounded-[3px] bg-owner px-5 py-3 text-base font-semibold text-white transition-colors hover:bg-[#1a3872] active:translate-y-px disabled:cursor-not-allowed disabled:opacity-40 ${className}`}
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
    className: "border-t border-rule text-ink-soft",
    text: "Approved payments really go to the Open Bank Project sandbox (SANDBOX_TAN): the outcome is the bank's, never simulated.",
  },
  fallback: {
    className: "border-t border-rule bg-agent-wash text-ink",
    text: "Ed25519 signature, verification and SHA-256 chain run on the real backend; no payment goes to Open Bank Project: sending and balance are simulated (DEMO_FALLBACK on).",
  },
  offline: {
    className: "border-t border-rule bg-agent-wash text-ink",
    text: "No calls to the backend or the bank: Ed25519 signature and SHA-256 are computed in the browser; catalog, balance and payment are simulated.",
  },
};

/** Fascia a tutta larghezza sotto l'intestazione: dichiara alla giuria dove va il pagamento. */
export function ExecutionBanner({ mode, execution }: { mode: Mode; execution: ExecutionMode | null }) {
  const kind = executionKind(mode, execution);
  if (!kind) return null;
  const banner = EXECUTION_BANNER[kind];
  return <p className={`px-6 py-1.5 text-sm xl:px-8 ${banner.className}`}>{banner.text}</p>;
}

/** Hash, firme e identificativi: monospazio, abbreviati. Un clic copia il valore intero. */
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
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      title={`${value} (click to copy)`}
      aria-label={copied ? "Copied" : `Copy ${value}`}
      onClick={() =>
        void navigator.clipboard?.writeText(value).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        })
      }
      className={`rounded-[2px] text-left font-mono text-[0.8125rem] break-all decoration-dotted underline-offset-4 hover:underline ${className}`}
    >
      {copied ? "Copied" : middleTruncate(value, head, tail)}
    </button>
  );
}

export function AgentBadge({ passportId }: { passportId: string }) {
  return (
    <span className="text-sm">
      <span className="font-semibold">Delegated AI agent</span> <Hash value={passportId} head={8} tail={4} className="text-ink-soft" />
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
