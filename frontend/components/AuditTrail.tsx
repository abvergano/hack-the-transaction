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

const ACTORS: Record<Actor, string> = {
  owner: "User (human)",
  service: "IntentLock service",
  agent: "AI agent",
  verifier: "Verifier",
  system: "System",
};

const OUTCOME_TEXT = { pass: "text-pass", pending: "text-agent", block: "text-block", error: "text-block" } as const;

function SessionRow({ event }: { event: AuditEvent & { sessionStart: NonNullable<AuditEvent["sessionStart"]> } }) {
  return (
    <tr className="bg-surface max-md:block">
      <td className="py-2 pr-4 whitespace-nowrap tabular-nums text-ink-soft max-md:block max-md:pb-0">
        <time dateTime={event.at}>{formatTime(event.at)}</time>
      </td>
      <td colSpan={4} className="py-2 pr-4 text-sm max-md:block">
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
        <div className="mt-4">
          {/* Sotto md ogni evento diventa un blocco impilato: nessuno scorrimento orizzontale. */}
          <table className="w-full text-left text-[0.9375rem] max-md:block">
            <thead className="border-b border-ink/30 text-sm text-ink-soft max-md:sr-only">
              <tr>
                <th scope="col" className="py-2 pr-4 font-medium">Time</th>
                <th scope="col" className="py-2 pr-4 font-medium">Who</th>
                <th scope="col" className="py-2 pr-4 font-medium">What</th>
                <th scope="col" className="py-2 pr-4 font-medium">Why</th>
                <th scope="col" className="py-2 font-medium">SHA-256 chain</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-rule max-md:block">
              {events.map((event) => {
                if (event.sessionStart) {
                  return <SessionRow key={event.id} event={{ ...event, sessionStart: event.sessionStart }} />;
                }
                const actor = ACTORS[event.actor];
                return (
                  <tr key={event.id} className="align-top max-md:block max-md:py-2">
                    <td className="py-2.5 pr-4 whitespace-nowrap tabular-nums text-ink-soft max-md:block max-md:py-0">
                      <time dateTime={event.at}>{formatTime(event.at)}</time>
                    </td>
                    <td className="py-2.5 pr-4 max-md:block max-md:py-0 md:whitespace-nowrap">
                      <span className="font-medium">{actor}</span>
                      {event.actorId && (
                        <span className="max-md:ml-2 md:block">
                          <Hash value={event.actorId} head={12} tail={4} className="text-ink-soft" />
                        </span>
                      )}
                    </td>
                    <td className={`py-2.5 pr-4 font-medium max-md:block max-md:py-0 md:whitespace-nowrap ${event.outcome ? OUTCOME_TEXT[event.outcome] : ""}`}>
                      {event.action}
                    </td>
                    <td className="w-full py-2.5 pr-4 wrap-anywhere text-ink-soft max-md:block max-md:py-0.5">{event.detail}</td>
                    <td className="py-2.5 max-md:block max-md:py-0 md:whitespace-nowrap">
                      {event.chain ? (
                        <span className="inline-flex flex-col gap-0.5 text-ink-soft max-md:flex-row max-md:flex-wrap max-md:gap-x-4">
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
