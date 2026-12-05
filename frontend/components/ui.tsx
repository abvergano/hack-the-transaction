import type { ButtonHTMLAttributes, ReactNode } from "react";
import type { DataSource } from "@/lib/api";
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
  actor: string;
  tone: Tone;
  className?: string;
  children: ReactNode;
}) {
  const titleId = `step-${step}-title`;
  return (
    <section
      aria-labelledby={titleId}
      className={`flex min-w-0 flex-col gap-5 px-6 py-7 xl:px-8 ${className}`}
    >
      <header className="flex items-start gap-4">
        <span
          aria-hidden="true"
          className="font-wide -mt-1 text-[2.75rem] leading-none font-light text-ink-soft/60 tabular-nums"
        >
          {step}
        </span>
        <div>
          <h2 id={titleId} className="text-[1.375rem] leading-tight font-semibold">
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

export function SourceTag({ source }: { source: DataSource }) {
  const live = source === "backend";
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-ink-soft">
      <span
        aria-hidden="true"
        className={`size-1.5 rounded-full ${live ? "bg-pass" : "bg-agent"}`}
      />
      {live ? "Dal backend" : "Simulato in locale"}
    </span>
  );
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
      <span className="font-semibold">Agente AI</span>
      <Hash value={passportId} head={8} tail={4} className="text-ink" />
    </span>
  );
}

export function ErrorNote({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="border-l-[3px] border-block pl-3 text-sm text-block">
      {children}
    </p>
  );
}
