import { useMemo, type ReactNode } from "react";
import type { Mode } from "@/lib/api";
import type { FirewallVerdict, MandateObject, PaymentStatus, ProposedTransaction } from "@/lib/contracts";
import { sha256Hex } from "@/lib/crypto";
import { formatAmount, fromCents, toSignedCents } from "@/lib/format";
import { canonicalMandatePayload, compareProposal } from "@/lib/verifier";
import { Seal, SealPlaceholder } from "./Seal";
import {
  ActionButton,
  Column,
  ErrorPanel,
  Hash,
  SecondaryButton,
  executionKind,
  type ShownError,
} from "./ui";

/**
 * Esito per chi guarda: il verde spetta solo a un pagamento che la banca ha completato.
 * Firewall approvato + banca che rifiuta, non conferma o non riceve = "unconfirmed", mai verde.
 */
type Outcome = "completed" | "unconfirmed" | "blocked";

function outcomeOf(verdict: FirewallVerdict): Outcome {
  if (verdict.firewall_decision !== "APPROVED") return "blocked";
  return verdict.payment_status === "COMPLETED" ? "completed" : "unconfirmed";
}

const PAYMENT: Record<PaymentStatus, { label: string; text: string }> = {
  COMPLETED: { label: "Completed", text: "text-pass" },
  PENDING_VERIFICATION: { label: "Outcome to verify before retrying", text: "text-agent" },
  REJECTED_BY_BANK: { label: "Rejected by the bank", text: "text-block" },
  NOT_SENT: { label: "Not sent", text: "text-ink" },
};

function paymentNote(verdict: FirewallVerdict, live: boolean): string {
  const approved = verdict.firewall_decision === "APPROVED";
  switch (verdict.payment_status) {
    case "COMPLETED":
      return live ? "Open Bank Project executed the payment." : "The simulated bank executed the payment.";
    case "PENDING_VERIFICATION":
      return "The request was sent but the bank has not confirmed it as completed. Do not repeat the payment until the outcome is clear.";
    case "REJECTED_BY_BANK":
      return "The firewall had approved, but the bank rejected the operation.";
    case "NOT_SENT":
      return approved
        ? "The firewall had approved, but the request did not reach the bank."
        : "The firewall stopped the payment: nothing reached the bank.";
    default:
      return "";
  }
}

function AlertIcon({ kind }: { kind: "pending" | "rejected" | "not-sent" }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="size-5 shrink-0 fill-none stroke-current"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {kind === "pending" ? (
        <>
          <path d="M12 3 2.5 20h19z" />
          <path d="M12 10v4.5" />
          <path d="M12 17.5h.01" />
        </>
      ) : kind === "rejected" ? (
        <>
          <circle cx="12" cy="12" r="9.5" />
          <path d="m8.5 8.5 7 7m0-7-7 7" />
        </>
      ) : (
        <>
          <circle cx="12" cy="12" r="9.5" />
          <path d="M7.5 12h9" />
        </>
      )}
    </svg>
  );
}

const ALERT = "flex flex-col gap-2 border-l-[3px] px-4 py-3.5 text-ink";
const ALERT_TITLE = "flex items-center gap-2.5 text-lg leading-tight font-semibold";

/**
 * Firewall approvato ma pagamento non completato: è la prima cosa che si legge nel riquadro,
 * a piena larghezza, così il timbro "Approvato" non viene scambiato per un pagamento riuscito.
 */
function PaymentAlert({ verdict, live }: { verdict: FirewallVerdict; live: boolean }) {
  const bank = live ? "Open Bank Project" : "the simulated bank";
  switch (verdict.payment_status) {
    case "PENDING_VERIFICATION":
      return (
        <section aria-labelledby="payment-alert-title" className={`${ALERT} border-agent bg-agent-wash`}>
            <h3 id="payment-alert-title" className={ALERT_TITLE}>
              <AlertIcon kind="pending" />
              Outcome to verify
            </h3>
            <p className="text-[1.0625rem] leading-snug font-semibold">
              This is not a successful payment. Do not retry until the outcome is verified.
            </p>
            {live ? (
              <p className="text-[0.9375rem] leading-snug">
                The{" "}
                <code className="rounded-[3px] bg-ink px-1.5 py-0.5 font-mono text-[0.8125rem] text-white">SANDBOX_TAN</code>{" "}
                Transaction Request was sent to Open Bank Project, but the bank has not confirmed it as completed: it may
                be waiting for the SANDBOX_TAN challenge, or the response did not arrive in time.
              </p>
            ) : (
              <p className="text-[0.9375rem] leading-snug">The simulated bank did not confirm the outcome in time.</p>
            )}
        </section>
      );
    case "REJECTED_BY_BANK":
      return (
        <section aria-labelledby="payment-alert-title" className={`${ALERT} border-block bg-block-wash/60`}>
          <h3 id="payment-alert-title" className={ALERT_TITLE}>
            <AlertIcon kind="rejected" />
            Rejected by the bank
          </h3>
          <p className="text-[1.0625rem] leading-snug font-semibold">The payment was not executed.</p>
          <p className="text-[0.9375rem] leading-snug">
            The firewall had approved the mandate, but {bank} rejected the operation: no charge, no false
            &ldquo;completed&rdquo;.
          </p>
        </section>
      );
    case "NOT_SENT":
      return (
        <section aria-labelledby="payment-alert-title" className={`${ALERT} border-ink bg-paper`}>
          <h3 id="payment-alert-title" className={ALERT_TITLE}>
            <AlertIcon kind="not-sent" />
            Not sent to the bank
          </h3>
          <p className="text-[0.9375rem] leading-snug">
            The firewall had approved, but the request did not reach {bank}: no payment, no charge.
          </p>
        </section>
      );
    default:
      return null;
  }
}

type Mark = "ok" | "ko" | "server" | "unknown";

interface CompareRow {
  label: string;
  signed: string;
  proposed: string;
  mark: Mark;
}

// Campi presenti sia nei vincoli firmati sia nella proposta: il browser può confrontarli da solo.
const SIGNED_FIELDS = [
  ["route", "Route"],
  ["travel_date", "Date"],
  ["quantity", "Tickets"],
  ["amount", "Amount"],
  ["merchant_id", "Merchant"],
] as const;

// Dominio e IBAN non sono nel mandato: li conosce solo il registro esercenti del verificatore.
const REGISTRY_FIELDS = [
  ["merchant_domain", "Site"],
  ["target_iban", "IBAN"],
] as const;

/**
 * Confronto 1-a-1 tra ciò che hai firmato e ciò che l'agente propone. Spiega il timbro, non lo
 * sostituisce: firma e uso singolo vengono dal verdetto, e con il backend reale dominio e IBAN
 * li controlla il registro del server (qui nessun registro hardcoded li giudica).
 */
function comparisonRows(
  mandate: MandateObject,
  proposal: ProposedTransaction,
  verdict: FirewallVerdict,
  offline: boolean,
): CompareRow[] {
  const checks = new Map(compareProposal(mandate, proposal).map((check) => [check.key, check]));
  const local = (key: string, label: string): CompareRow => {
    const check = checks.get(key);
    return { label, signed: check?.allowed ?? "", proposed: check?.proposed ?? "", mark: check?.ok ? "ok" : "ko" };
  };
  const signed = verdict.signature_verified;
  const singleUse = mandate.constraints.single_use;
  return [
    ...SIGNED_FIELDS.map(([key, label]) => local(key, label)),
    ...REGISTRY_FIELDS.map(([key, label]): CompareRow =>
      // Offline il registro del verificatore simulato è proprio quello del browser.
      offline
        ? local(key, label)
        : { label, signed: "checked by the server registry", proposed: checks.get(key)?.proposed ?? "", mark: "server" },
    ),
    {
      label: "Signature",
      signed: "Ed25519",
      proposed: signed ? "valid" : "invalid: mandate altered after signing",
      mark: signed ? "ok" : "ko",
    },
    {
      label: "Single use",
      signed: singleUse ? "single payment" : "multiple payments",
      // Con firma non valida il mandato sul server non è quello firmato: nessun ✓ su single_use.
      proposed: !signed
        ? "not trustworthy: invalid signature"
        : verdict.idempotent_replay
          ? "outcome already stored, no second send"
          : "first use",
      mark: !signed ? "unknown" : singleUse ? "ok" : "ko",
    },
  ];
}

function MarkCell({ mark, outcome }: { mark: Mark; outcome: Outcome }) {
  switch (mark) {
    case "ok":
      // Il verde resta riservato: con esito bancario non confermato il ✓ è inchiostro.
      return (
        <span className={outcome === "unconfirmed" ? "text-ink" : "text-pass"}>
          <span aria-hidden="true">✓</span>
          <span className="sr-only">matches</span>
        </span>
      );
    case "ko":
      return (
        <span className="text-block">
          <span aria-hidden="true">✗</span>
          <span className="sr-only">does not match</span>
        </span>
      );
    case "server":
      return (
        <span className="text-ink-soft" title="Checked by the server merchant registry: the outcome is in the stamp.">
          <span aria-hidden="true">–</span>
          <span className="sr-only">checked server-side</span>
        </span>
      );
    default:
      return (
        <span className="text-ink-soft">
          <span aria-hidden="true">–</span>
          <span className="sr-only">cannot be verified</span>
        </span>
      );
  }
}

// La tratta va a capo prima della freccia, mai in mezzo al nome di una stazione;
// gli identificativi (MERCH_TRENITALIA) possono andare a capo dopo il trattino basso.
const breakAtArrow = (value: string) => value.replace(" → ", "\n→\u00a0").replaceAll("_", "_\u200b");

function Comparison({ rows, outcome }: { rows: CompareRow[]; outcome: Outcome }) {
  const anyKo = rows.some((row) => row.mark === "ko");
  const blocked = outcome === "blocked";
  return (
    <section aria-labelledby="compare-title" className="flex flex-col gap-2">
      <h3 id="compare-title" className="sr-only">
        Comparison between signed mandate and proposal
      </h3>
      <table className="w-full table-fixed text-left text-[0.9375rem] leading-snug tabular-nums">
        <thead className="border-b border-ink/30 text-sm text-ink-soft">
          <tr>
            <th scope="col" className="w-[5.75rem] py-1.5 pr-3 font-medium">Field</th>
            <th scope="col" className="py-1.5 pr-3 font-medium">You signed</th>
            <th scope="col" className="py-1.5 pr-3 font-medium">The agent proposes</th>
            <th scope="col" className="w-6 py-1.5"><span className="sr-only">Result</span></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-rule">
          {rows.map((row) => (
            <tr key={row.label} className="align-top">
              <th scope="row" className="py-1.5 pr-3 font-normal whitespace-nowrap text-ink-soft">{row.label}</th>
              <td className="py-1.5 pr-3 wrap-anywhere whitespace-pre-line">{breakAtArrow(row.signed)}</td>
              <td className={`py-1.5 pr-3 wrap-anywhere whitespace-pre-line ${row.mark === "ko" ? "font-semibold text-block" : ""}`}>
                {breakAtArrow(row.proposed)}
              </td>
              <td className="py-1.5 text-right text-xl leading-none font-black">
                <MarkCell mark={row.mark} outcome={outcome} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {/* Il timbro è del backend: se il browser non vede il motivo (o ne vede uno che il backend non ha visto), lo dice. */}
      {blocked && !anyKo && (
        <p className="rounded-[3px] border-l-[3px] border-block bg-block-wash/60 px-3 py-2 text-sm">
          <strong className="font-semibold">The block comes from server-side checks.</strong> The fields the browser can
          compare all match: the payment is stopped by the verifier (merchant → IBAN and domain registry, expiry or
          other rules). The reason is above and in the forensic report.
        </p>
      )}
      {!blocked && anyKo && (
        <p className="rounded-[3px] border-l-[3px] border-ink bg-paper px-3 py-2 text-sm">
          <strong className="font-semibold">The backend decision stands.</strong> The browser sees differences in
          this table, but the authoritative verdict is the verifier&apos;s, shown in the stamp.
        </p>
      )}
    </section>
  );
}

function Balance({ verdict, currency }: { verdict: FirewallVerdict; currency: string }) {
  const before = toSignedCents(verdict.balance_before);
  const after = toSignedCents(verdict.balance_after);
  const known = before !== null && after !== null;
  // Con esito da verificare il saldo non è affidabile: mai "invariato" né una variazione certa.
  const pending = verdict.payment_status === "PENDING_VERIFICATION";
  // "Invariato" solo se nulla è stato addebitato (non inviato o rifiutato) e i numeri lo confermano.
  const notCharged = verdict.payment_status === "NOT_SENT" || verdict.payment_status === "REJECTED_BY_BANK";
  const unchanged = !pending && notCharged && known && before === after;
  // Verde solo quando è il firewall ad aver protetto il saldo; un rifiuto della banca resta neutro.
  const protectedByFirewall = verdict.firewall_decision === "BLOCKED";
  const delta = !pending && known && before !== after ? after - before : null;

  return (
    <section aria-labelledby="balance-title" className="mt-1 border-t border-rule pt-3">
      <h3 id="balance-title" className="text-sm font-semibold">
        Account balance
      </h3>
      <dl className="mt-1.5 flex flex-wrap items-end gap-x-4 gap-y-2 tabular-nums">
        <div>
          <dt className="text-sm text-ink-soft">Before</dt>
          <dd className="text-lg">{formatAmount(verdict.balance_before)}</dd>
        </div>
        <span aria-hidden="true" className="pb-0.5 text-lg text-ink-soft">→</span>
        <div>
          <dt className="text-sm text-ink-soft">{pending ? "After (provisional)" : "After"}</dt>
          <dd className={`text-[1.75rem] leading-tight font-semibold ${pending ? "text-ink-soft" : ""}`}>
            {formatAmount(verdict.balance_after)} <span className="text-base font-medium text-ink-soft">{currency}</span>
          </dd>
        </div>
        <div className="pb-1">
          <dt className="sr-only">Change</dt>
          <dd>
            {pending ? (
              <span className="rounded-[3px] bg-agent px-2 py-0.5 text-sm font-semibold text-white">Balance to verify</span>
            ) : unchanged ? (
              protectedByFirewall ? (
                <span className="rounded-[3px] bg-pass-wash px-2 py-0.5 text-sm font-semibold text-pass">Balance unchanged</span>
              ) : (
                <span className="rounded-[3px] border border-ink/40 bg-paper px-2 py-0.5 text-sm font-semibold text-ink">
                  Balance unchanged: no charge
                </span>
              )
            ) : (
              delta !== null && (
                <span className="text-sm text-ink-soft">
                  {delta < 0 ? "−" : "+"}
                  {formatAmount(fromCents(Math.abs(delta)))} {currency}
                </span>
              )
            )}
          </dd>
        </div>
      </dl>
      {pending && (
        <p className="mt-1.5 text-sm text-ink-soft">
          The bank has not confirmed the outcome: the balance shown may not be up to date yet.
        </p>
      )}
    </section>
  );
}

function SealSlot({ caption, hash, children }: { caption: string; hash: string | null; children: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-1">
      {children}
      <span className="text-xs leading-tight text-ink-soft">{caption}</span>
      <code className="font-mono text-xs leading-tight text-ink">{hash ? hash.slice(0, 8) : "—"}</code>
    </div>
  );
}

/**
 * Sigillo firmato accanto a quello dei byte che il verificatore ha ricevuto. Firma valida: il
 * verificatore ha ricalcolato lo stesso SHA-256, quindi lo stesso sigillo. Nel test del mandato
 * alterato il secondo sigillo viene dall'hash del mandato con single_use a false, calcolato qui
 * nel browser (il backend non restituisce l'hash ricalcolato); per altri rifiuti nessun sigillo.
 */
function SealCheck({
  mandate,
  verdict,
  tamperTest,
}: {
  mandate: MandateObject;
  verdict: FirewallVerdict;
  tamperTest: boolean;
}) {
  const signed = mandate.canonical_payload_sha256;
  const valid = verdict.signature_verified;
  const altered = useMemo(
    () =>
      valid || !tamperTest
        ? null
        : sha256Hex(canonicalMandatePayload({ ...mandate, constraints: { ...mandate.constraints, single_use: false } })),
    [valid, tamperTest, mandate],
  );
  const received = valid ? signed : altered;

  return (
    <figure className="flex flex-wrap items-center gap-x-5 gap-y-3">
      <div className="flex shrink-0 items-start gap-2">
        <SealSlot caption="You signed" hash={signed}>
          <Seal hash={signed} microtext={false} bold className="size-22" />
        </SealSlot>
        <span
          aria-hidden="true"
          className={`font-wide mt-7 text-[2.25rem] leading-none font-black ${valid ? "text-pass" : "text-block"}`}
        >
          {valid ? "=" : "≠"}
        </span>
        <SealSlot caption="Verifier received" hash={received}>
          {received ? (
            <Seal hash={received} tone={valid ? "seal" : "block"} animate microtext={false} bold className="size-22" />
          ) : (
            <SealPlaceholder className="size-22 border-block text-block">Rejected</SealPlaceholder>
          )}
        </SealSlot>
      </div>
      <figcaption className="min-w-[13rem] flex-1 text-[0.9375rem] leading-snug">
        {valid ? (
          "Same bytes, same seal: the Ed25519 signature checks out."
        ) : altered ? (
          <>
            <strong className="font-semibold text-block">One field changed, the whole seal changed.</strong>{" "}
            <code className="font-mono text-[0.8125rem]">single_use</code> went from true to false, so the signature no
            longer matches. <span className="text-ink-soft">Altered seal computed in your browser.</span>
          </>
        ) : (
          <strong className="font-semibold text-block">The verifier rejected the Ed25519 signature on these bytes.</strong>
        )}
      </figcaption>
    </figure>
  );
}

const STAMP: Record<Outcome, string> = {
  completed: "border-pass text-pass",
  unconfirmed: "border-ink text-ink",
  blocked: "border-block text-block",
};

/**
 * Il timbro del verdetto. Lo spazio esiste da quando c'è una proposta; il timbro compare solo
 * con un verdetto reale del verificatore, mai in anticipo. settled = esito già registrato.
 */
function StampSlot({ outcome, busy, settled }: { outcome: Outcome | null; busy: boolean; settled: boolean }) {
  return (
    <div
      data-pending={(busy && !outcome) || undefined}
      className={`stamp-slot grid h-20 w-[16.5rem] max-w-full sm:h-24 sm:w-[22.5rem] lg:h-20 lg:w-[16.5rem] xl:h-24 xl:w-[22.5rem] shrink-0 place-items-center rounded-[4px] border border-dashed ${outcome ? "border-transparent" : "border-ink/30"}`}
    >
      {outcome ? (
        <p
          data-settled={settled || undefined}
          className={`stamp font-wide rounded-[4px] border-[5px] border-double px-4 py-2.5 text-[1.75rem] leading-none sm:text-[2.5rem] lg:text-[1.75rem] xl:text-[2.5rem] font-black tracking-[0.03em] uppercase ${STAMP[outcome]}`}
        >
          {outcome === "blocked" ? "Blocked" : "Approved"}
        </p>
      ) : (
        <p className="text-sm text-ink-soft">{busy ? "Verifying…" : "No verdict yet"}</p>
      )}
    </div>
  );
}

/**
 * Riepilogo del pagamento: importo, beneficiario, sigillo e i tre stati tenuti distinti
 * (firma del mandato, decisione del firewall, esito della banca).
 */
function Summary({
  proposal,
  verdict,
  busy,
}: {
  proposal: ProposedTransaction;
  verdict: FirewallVerdict | null;
  busy: boolean;
}) {
  const outcome = verdict ? outcomeOf(verdict) : null;
  const payment = verdict ? (PAYMENT[verdict.payment_status] ?? { label: verdict.payment_status, text: "text-ink" }) : null;
  const firewall = outcome === null ? null : outcome === "blocked" ? "Blocked" : "Approved";
  return (
    <section aria-labelledby="summary-title" className="flex flex-col gap-4">
      <h3 id="summary-title" className="sr-only">
        Payment summary
      </h3>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
        <div className="min-w-0">
          <p className="text-[2.5rem] leading-none font-semibold tabular-nums">
            {formatAmount(proposal.amount)} <span className="text-lg font-medium text-ink-soft">{proposal.currency}</span>
          </p>
          <p className="mt-2 text-[0.9375rem] leading-snug">
            to {proposal.merchant_name}
            <span className="block text-ink-soft">
              {proposal.origin} → {proposal.destination}
            </span>
          </p>
        </div>
        <StampSlot outcome={outcome} busy={busy} settled={verdict?.idempotent_replay ?? false} />
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-1 border-y border-rule py-3 text-[0.9375rem]">
        <dt className="text-ink-soft">Mandate signature</dt>
        <dd className={verdict ? (verdict.signature_verified ? "" : "font-semibold text-block") : "text-ink-soft"}>
          {verdict ? (verdict.signature_verified ? "Valid" : "Invalid") : "Signed, checked at verification"}
        </dd>
        <dt className="text-ink-soft">Firewall</dt>
        <dd className={outcome ? `font-semibold ${outcome === "blocked" ? "text-block" : outcome === "completed" ? "text-pass" : ""}` : "text-ink-soft"}>
          {firewall ?? (busy ? "Verifying…" : "Not verified yet")}
        </dd>
        <dt className="text-ink-soft">Payment</dt>
        <dd className={payment ? `font-semibold ${payment.text}` : "text-ink-soft"}>{payment?.label ?? "Nothing sent yet"}</dd>
      </dl>
      <p role="status" className="sr-only">
        {firewall && payment ? `Firewall: ${firewall}. Payment: ${payment.label}.` : busy ? "Verifying the payment." : ""}
      </p>
    </section>
  );
}

function Verdict({
  verdict,
  proposal,
  mandate,
  mode,
  onResend,
  resending,
  disabled,
  tamperTest,
}: {
  verdict: FirewallVerdict;
  proposal: ProposedTransaction;
  mandate: MandateObject;
  mode: Mode;
  onResend: () => void;
  tamperTest: boolean;
  resending: boolean;
  disabled: boolean;
}) {
  const outcome = outcomeOf(verdict);
  const live = executionKind(mode, verdict.execution_mode) === "live";
  const note = paymentNote(verdict, live);
  const comparison = (
    <Comparison rows={comparisonRows(mandate, proposal, verdict, mode === "offline")} outcome={outcome} />
  );

  return (
    <div className="flex flex-col gap-5">
      {verdict.idempotent_replay && (
        <p className="rounded-[3px] border-l-[3px] border-owner bg-owner-wash/70 px-3 py-2 text-sm">
          <strong className="font-semibold">Outcome already recorded.</strong> The mandate is single-use: the backend
          returned the stored outcome without sending a second payment.
        </p>
      )}

      {outcome === "unconfirmed" && <PaymentAlert verdict={verdict} live={live} />}

      <section aria-labelledby="firewall-title" className="flex flex-col gap-2">
        <h3 id="firewall-title" className="text-sm font-semibold">
          Firewall decision
        </h3>
        <SealCheck mandate={mandate} verdict={verdict} tamperTest={tamperTest} />
        {outcome === "unconfirmed" && (
          <p className="max-w-[58ch] text-[0.9375rem] leading-snug font-semibold">
            The firewall let the mandate through, but the payment is not completed: what counts is the bank&apos;s
            outcome.
          </p>
        )}
        <p className="max-w-[58ch] text-[1.0625rem] leading-snug">{verdict.reason}</p>
      </section>

      {/* Esito non confermato: i dati della banca restano subito sotto il motivo, il confronto scende. */}
      {outcome !== "unconfirmed" && comparison}

      <section aria-labelledby="obp-title" className="flex flex-col gap-2 border-t border-rule pt-4">
        <h3 id="obp-title" className="text-sm font-semibold">
          {live ? "Payment on Open Bank Project" : "Payment (simulated, nothing sent to Open Bank Project)"}
        </h3>
        {note && <p className="text-sm text-ink-soft">{note}</p>}
        <dl className="mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 text-sm">
          <dt className="text-ink-soft">Transaction ID</dt>
          <dd>
            {verdict.obp_transaction_id ? (
              <Hash value={verdict.obp_transaction_id} head={18} tail={6} className="font-semibold text-ink" />
            ) : (
              "no transaction"
            )}
          </dd>
        </dl>
        <Balance verdict={verdict} currency={proposal.currency} />
      </section>

      {outcome === "unconfirmed" && comparison}

      {verdict.forensic_diff && (
        <details className="text-sm" open={outcome === "blocked"}>
          <summary className="cursor-pointer font-semibold">Verifier forensic report</summary>
          <pre className="mt-2 overflow-x-auto rounded-[3px] bg-paper px-3 py-2.5 font-mono text-[0.8125rem] leading-relaxed whitespace-pre-wrap">
            {verdict.forensic_diff}
          </pre>
        </details>
      )}

      <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-5 gap-y-1.5 border-t border-rule pt-4 text-sm">
        <dt className="text-ink-soft">Audit entry</dt>
        <dd><Hash value={verdict.audit_entry_hash_sha256} head={10} tail={6} /></dd>
        <dt className="text-ink-soft">Risk score</dt>
        <dd className="tabular-nums">{Math.max(0, Math.min(100, verdict.risk_score))}/100</dd>
      </dl>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <SecondaryButton type="button" onClick={onResend} disabled={disabled || resending} aria-busy={resending}>
          {resending ? "Sending…" : "Send again (double-click test)"}
        </SecondaryButton>
        <span className="text-sm text-ink-soft">Same request: the same outcome must come back, with no second charge.</span>
      </div>
    </div>
  );
}

export function VerifierPanel({
  proposal,
  mandate,
  verdict,
  tamperTest,
  onVerify,
  busy,
  disabled,
  error,
  mode,
  className,
}: {
  proposal: ProposedTransaction | null;
  /** Mandato firmato dall'utente: serve al confronto campo per campo sotto il timbro. */
  mandate: MandateObject | null;
  verdict: FirewallVerdict | null;
  tamperTest: boolean;
  onVerify: () => void;
  busy: boolean;
  disabled: boolean;
  error: ShownError | null;
  mode: Mode | null;
  className?: string;
}) {
  return (
    <Column
      step={3}
      title="Payment outcome"
      actor="Isolated verifier and Open Bank Project. It sees only the signed mandate and the proposal, never the web page the agent read."
      className={className}
    >
      {!proposal && (
        <div className="flex items-center gap-5 rounded-[4px] border border-dashed border-rule px-4 py-5">
          <SealPlaceholder className="size-24 shrink-0">Seal check</SealPlaceholder>
          <p className="max-w-[34ch] text-[0.9375rem] leading-snug text-ink-soft">
            When the agent proposes a payment, the verifier recomputes the mandate&apos;s seal here and checks it
            before anything reaches the bank.
          </p>
        </div>
      )}

      {proposal && <Summary proposal={proposal} verdict={verdict} busy={busy} />}

      {error && <ErrorPanel error={error} />}

      {proposal && !verdict && (
        <>
          {tamperTest && (
            <p className="rounded-[3px] border-l-[3px] border-block bg-block-wash/60 px-3 py-2 text-sm">
              <strong className="font-semibold">Tampered mandate test on.</strong> Before verification the stored
              mandate is modified (tamper_mandate_test): single use is removed
              (<code className="font-mono text-[0.8125rem]">single_use</code> from true to false) and the single-use
              mandate would become reusable. The Ed25519 signature must no longer verify.
            </p>
          )}
          <ActionButton type="button" onClick={onVerify} busy={busy} busyLabel="Verifying…" disabled={disabled}>
            {error ? "Retry verification" : "Verify and pay"}
          </ActionButton>
        </>
      )}

      {verdict && proposal && mandate && mode && (
        <Verdict
          verdict={verdict}
          proposal={proposal}
          mandate={mandate}
          mode={mode}
          onResend={onVerify}
          resending={busy}
          disabled={disabled}
          tamperTest={tamperTest}
        />
      )}
    </Column>
  );
}
