import type { Mode } from "@/lib/api";
import { formatTime } from "@/lib/format";
import { Hash } from "./ui";

export type Actor = "owner" | "service" | "agent" | "verifier" | "system";

export interface AuditEvent {
  id: number;
  at: string;
  actor: Actor;
  actorId?: string;
  action: string;
  detail: string;
  mode: Mode | null;
  /** pass = pagamento completato; pending = approvato ma esito banca da verificare; block = bloccato o rifiutato. */
  outcome?: "pass" | "pending" | "block" | "error";
  chain?: { prev: string; entry: string };
  /** Presente sulla voce che apre una sessione demo: diventa una riga separatrice. */
  sessionStart?: { number: number; demoSessionId: string };
}

const ACTORS: Record<Actor, { label: string; swatch: string; text: string }> = {
  owner: { label: "User (human)", swatch: "bg-owner", text: "text-owner" },
  service: { label: "IntentLock service", swatch: "bg-ink", text: "text-ink" },
  agent: { label: "AI agent", swatch: "bg-agent", text: "text-agent" },
  verifier: { label: "Verifier", swatch: "bg-ink", text: "text-ink" },
  system: { label: "System", swatch: "bg-tint", text: "text-ink-soft" },
};

const OUTCOME_TEXT = { pass: "text-pass", pending: "text-agent", block: "text-block", error: "text-block" } as const;

function SessionRow({ event }: { event: AuditEvent & { sessionStart: NonNullable<AuditEvent["sessionStart"]> } }) {
  return (
    <tr className="bg-paper/80">
      <td className="py-2 pr-4 whitespace-nowrap tabular-nums text-ink-soft">
        <time dateTime={event.at}>{formatTime(event.at)}</time>
      </td>
      <td colSpan={4} className="py-2 pr-4 text-sm">
        <span className="font-semibold">
          Demo session {event.sessionStart.number}
          {event.mode === "offline" ? ", offline simulation" : ", real backend"}
        </span>{" "}
        <Hash value={event.sessionStart.demoSessionId} head={10} tail={4} className="text-ink-soft" />
        <span className="text-ink-soft"> {event.detail}</span>
      </td>
    </tr>
  );
}

export function AuditTrail({ events }: { events: AuditEvent[] }) {
  return (
    <section aria-labelledby="audit-title" className="px-6 py-8 xl:px-8">
      <div className="flex flex-wrap items-baseline justify-between gap-x-10 gap-y-2">
        <h2 id="audit-title" className="text-[1.375rem] leading-tight font-semibold">
          Audit log
        </h2>
        <p className="max-w-[70ch] text-sm text-ink-soft">
          Every event records who acted, when and why, session after session. Verifier decisions are
          chained with SHA-256 hashes: altering one invalidates all the ones after it.
        </p>
      </div>

      {events.length === 0 ? (
        <p className="mt-4 text-[0.9375rem] text-ink-soft">
          The log fills up as you open the session, sign the mandate, the agent proposes and the
          verifier decides.
        </p>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[820px] text-left text-[0.9375rem]">
            <thead className="border-b border-ink/30 text-sm text-ink-soft">
              <tr>
                <th scope="col" className="py-2 pr-4 font-medium">Time</th>
                <th scope="col" className="py-2 pr-4 font-medium">Who</th>
                <th scope="col" className="py-2 pr-4 font-medium">What</th>
                <th scope="col" className="py-2 pr-4 font-medium">Why</th>
                <th scope="col" className="py-2 font-medium">SHA-256 chain</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-rule">
              {events.map((event) => {
                if (event.sessionStart) {
                  return <SessionRow key={event.id} event={{ ...event, sessionStart: event.sessionStart }} />;
                }
                const actor = ACTORS[event.actor];
                return (
                  <tr key={event.id} className="align-top">
                    <td className="py-2.5 pr-4 whitespace-nowrap tabular-nums text-ink-soft">
                      <time dateTime={event.at}>{formatTime(event.at)}</time>
                    </td>
                    <td className="py-2.5 pr-4 whitespace-nowrap">
                      <span className={`inline-flex items-center gap-2 font-medium ${actor.text}`}>
                        <span aria-hidden="true" className={`size-2.5 rounded-[2px] ${actor.swatch}`} />
                        {actor.label}
                      </span>
                      {event.actorId && (
                        <span className="block pl-[1.125rem]">
                          <Hash value={event.actorId} head={12} tail={4} className="text-ink-soft" />
                        </span>
                      )}
                    </td>
                    <td className={`py-2.5 pr-4 font-medium whitespace-nowrap ${event.outcome ? OUTCOME_TEXT[event.outcome] : ""}`}>
                      {event.action}
                    </td>
                    <td className="w-full py-2.5 pr-4 text-ink-soft">{event.detail}</td>
                    <td className="py-2.5 whitespace-nowrap">
                      {event.chain ? (
                        <span className="inline-flex flex-col gap-0.5 text-ink-soft">
                          <span>
                            prev. <Hash value={event.chain.prev} head={8} tail={4} />
                          </span>
                          <span className="text-ink">
                            entry <Hash value={event.chain.entry} head={8} tail={4} />
                          </span>
                        </span>
                      ) : (
                        <span className="text-sm text-ink-soft/70">not in chain</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
