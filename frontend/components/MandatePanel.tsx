import type { ReactNode } from "react";
import type { MandateObject, MandateStatus } from "@/lib/contracts";
import { MERCHANT_REGISTRY } from "@/lib/demo-data";
import { formatAmount, formatTime, formatTravelDate } from "@/lib/format";
import {
  ActionButton,
  AgentBadge,
  Column,
  ErrorPanel,
  Hash,
  SecondaryButton,
  type ShownError,
} from "./ui";
import { Seal, SealPlaceholder } from "./Seal";

export type SignatureState = "pending" | "verified" | "failed";

export interface MandateDraft {
  prompt: string;
  origin: string;
  destination: string;
  travelDate: string;
  quantity: string;
  maxAmount: string;
}

const SIGNATURE_LAYER: Record<SignatureState, { title: string; status: string }> = {
  pending: {
    title: "text-ink",
    status: "The verifier will check this signature before every payment.",
  },
  verified: {
    title: "text-pass",
    status: "Signature verified by the verifier with the trusted public key.",
  },
  failed: {
    title: "text-block",
    status: "Invalid signature on the stored mandate: the verifier rejected it.",
  },
};

const STATUS_LABEL: Record<MandateStatus, string> = {
  PREVIEW: "Preview, not signed",
  CONFIRMED: "Confirmed, valid for a single payment",
  // Speso anche se la banca rifiuta o non conferma: l'esito del pagamento è nel riquadro 3.
  CONSUMED: "Spent: the single-use mandate cannot be used for another payment",
  EXPIRED: "Expired",
};

function merchantLabel(id: string): string {
  const name = MERCHANT_REGISTRY[id]?.name;
  return name ? `${name} (${id})` : id;
}

function Layer({ title, titleClass = "", children }: { title: string; titleClass?: string; children: ReactNode }) {
  return (
    <section className="border-t border-rule pt-3">
      <h4 className={`text-sm font-semibold ${titleClass}`}>{title}</h4>
      <div className="mt-1.5">{children}</div>
    </section>
  );
}

function ConstraintList({ mandate }: { mandate: MandateObject }) {
  const c = mandate.constraints;
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-[0.9375rem]">
      <dt className="text-ink-soft">Route</dt>
      <dd className="font-medium">
        {c.origin} → {c.destination}
      </dd>
      <dt className="text-ink-soft">Date</dt>
      <dd>{formatTravelDate(c.travel_date)}</dd>
      <dt className="text-ink-soft">Tickets</dt>
      <dd className="tabular-nums">{c.quantity}</dd>
      <dt className="text-ink-soft">Limit</dt>
      <dd className="font-semibold tabular-nums">
        {formatAmount(c.max_amount)} {c.currency}
      </dd>
      <dt className="text-ink-soft">Merchants</dt>
      <dd>{c.allowed_merchant_ids.map(merchantLabel).join(", ") || "none"}</dd>
      <dt className="text-ink-soft">Use</dt>
      <dd>{c.single_use ? "Single payment" : "Multiple payments"}</dd>
      <dt className="text-ink-soft">Expires at</dt>
      <dd className="tabular-nums">{formatTime(c.expires_at)}</dd>
    </dl>
  );
}

function Quote({ text }: { text: string }) {
  return <blockquote className="text-[1.0625rem] leading-snug">“{text}”</blockquote>;
}

function PreviewCard({
  preview,
  prompt,
  onConfirm,
  onEdit,
  busy,
  disabled,
  error,
}: {
  preview: MandateObject;
  prompt: string;
  onConfirm: () => void;
  onEdit: () => void;
  busy: boolean;
  disabled: boolean;
  error: ShownError | null;
}) {
  return (
    <article aria-labelledby="preview-title" className="flex flex-col gap-4 rounded-[4px] border border-rule bg-surface px-5 py-5">
      <header className="flex items-start justify-between gap-4">
        <div>
          <h3 id="preview-title" className="text-lg font-semibold">
            Preview to confirm
          </h3>
          <p className="text-sm text-ink-soft">Not signed yet</p>
        </div>
        {/* Stessa misura del sigillo firmato: alla conferma compare nello stesso posto. */}
        <SealPlaceholder className="size-28 shrink-0">The seal appears when you confirm</SealPlaceholder>
      </header>
      <Quote text={prompt} />
      <ConstraintList mandate={preview} />
      <p className="text-sm text-ink-soft">
        Preview SHA-256 <Hash value={preview.canonical_payload_sha256} />
      </p>
      <p className="max-w-[52ch] text-sm">
        By confirming you authorize exactly these constraints. The IntentLock service signs them with Ed25519
        and the agent will not be able to pay for anything else.
      </p>
      {error && <ErrorPanel error={error} />}
      <div className="flex flex-wrap items-center gap-3">
        <ActionButton type="button" onClick={onConfirm} busy={busy} busyLabel="Signing…" disabled={disabled}>
          Confirm and sign with Ed25519
        </ActionButton>
        <SecondaryButton type="button" onClick={onEdit} disabled={disabled || busy}>
          Edit
        </SecondaryButton>
      </div>
    </article>
  );
}

function MandateEnvelope({
  mandate,
  prompt,
  signature,
  consumed,
}: {
  mandate: MandateObject;
  prompt: string;
  signature: SignatureState;
  consumed: boolean;
}) {
  const user = mandate.authorized_by_user;
  const sig = SIGNATURE_LAYER[signature];
  const status: MandateStatus = consumed ? "CONSUMED" : mandate.status;
  return (
    <article aria-label="Signed mandate" className="flex flex-col gap-4 rounded-[4px] border border-rule bg-surface px-5 py-5">
        <header className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h3 className="text-lg font-semibold">Signed mandate</h3>
            <Hash value={mandate.mandate_id} className="text-ink-soft" />
            <p className="mt-2 max-w-[24ch] text-sm leading-snug text-ink-soft">
              Seal drawn from the SHA-256 of these exact constraints.
            </p>
          </div>
          {/* Si inchiostra tratto per tratto alla firma: è il momento centrale del flusso. */}
          <Seal
            hash={mandate.canonical_payload_sha256}
            animate
            label={`Seal of the signed mandate, SHA-256 ${mandate.canonical_payload_sha256.slice(0, 8)}`}
            className="size-28 shrink-0"
          />
        </header>

        <Layer title="Confirmed by you">
          <p className="text-sm">
            <strong className="font-semibold">{user.user_id}</strong>
            <span className="text-ink-soft">, session </span>
            <Hash value={user.session_id} head={9} tail={4} />
            {user.confirmed_at && <span className="text-ink-soft">, at {formatTime(user.confirmed_at)}</span>}
          </p>
          <div className="mt-2">
            <Quote text={prompt} />
          </div>
        </Layer>

        <Layer title="Authorized constraints">
          <ConstraintList mandate={mandate} />
        </Layer>

        <Layer title="IntentLock service Ed25519 signature" titleClass={sig.title}>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
            <dt className="text-ink-soft">Key</dt>
            <dd><Hash value={mandate.public_key_id} head={24} tail={8} /></dd>
            <dt className="text-ink-soft">SHA-256</dt>
            <dd><Hash value={mandate.canonical_payload_sha256} /></dd>
            <dt className="text-ink-soft">Signature</dt>
            <dd>{mandate.service_signature_ed25519 ? <Hash value={mandate.service_signature_ed25519} /> : "missing"}</dd>
          </dl>
          <p className={`mt-2 text-sm ${signature === "pending" ? "text-ink-soft" : sig.title}`}>{sig.status}</p>
        </Layer>

        <Layer title="Delegated agent">
          <AgentBadge passportId={mandate.agent_passport_id} />
          <p className="mt-1.5 text-sm text-ink-soft">It can propose payments only for this mandate.</p>
        </Layer>

        <footer className={`border-t border-rule pt-3 text-xs ${status === "CONSUMED" ? "font-semibold text-ink" : "text-ink-soft"}`}>
          {STATUS_LABEL[status]}
        </footer>
    </article>
  );
}

function Field({ label, className = "", children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <label className={`flex min-w-0 flex-col gap-1.5 ${className}`}>
      <span className="text-sm font-medium">{label}</span>
      {children}
    </label>
  );
}

const INPUT = "w-full min-w-0 rounded-[3px] border border-rule bg-surface px-3 py-2.5 text-[1rem]";

export function MandatePanel({
  ready,
  draft,
  onDraftChange,
  onPreview,
  onConfirm,
  onEdit,
  prompt,
  preview,
  mandate,
  busy,
  disabled,
  error,
  signature,
  consumed,
  className,
}: {
  ready: boolean;
  draft: MandateDraft;
  onDraftChange: (field: keyof MandateDraft, value: string) => void;
  onPreview: () => void;
  onConfirm: () => void;
  onEdit: () => void;
  /** Testo della richiesta inviato con l'anteprima. */
  prompt: string;
  preview: MandateObject | null;
  mandate: MandateObject | null;
  busy: "preview" | "confirm" | null;
  disabled: boolean;
  error: ShownError | null;
  signature: SignatureState;
  consumed: boolean;
  className?: string;
}) {
  const set = (field: keyof MandateDraft) => (event: { target: { value: string } }) =>
    onDraftChange(field, event.target.value);

  let body: ReactNode;
  if (mandate) {
    body = <MandateEnvelope mandate={mandate} prompt={prompt} signature={signature} consumed={consumed} />;
  } else if (preview) {
    body = (
      <PreviewCard
        preview={preview}
        prompt={prompt}
        onConfirm={onConfirm}
        onEdit={onEdit}
        busy={busy === "confirm"}
        disabled={disabled}
        error={error}
      />
    );
  } else {
    body = (
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          onPreview();
        }}
      >
        <Field label="What should the agent buy?">
          <textarea rows={3} value={draft.prompt} onChange={set("prompt")} className={`${INPUT} resize-none leading-snug`} />
        </Field>
        <fieldset className="grid grid-cols-2 gap-3 sm:grid-cols-6">
          <legend className="mb-2 text-sm text-ink-soft">The constraints you will sign</legend>
          <Field label="From" className="sm:col-span-3">
            <input value={draft.origin} onChange={set("origin")} autoComplete="off" className={INPUT} />
          </Field>
          <Field label="To" className="sm:col-span-3">
            <input value={draft.destination} onChange={set("destination")} autoComplete="off" className={INPUT} />
          </Field>
          <Field label="Date" className="col-span-2 sm:col-span-3">
            <input type="date" value={draft.travelDate} onChange={set("travelDate")} className={`${INPUT} tabular-nums`} />
          </Field>
          <Field label="Tickets" className="sm:col-span-1">
            <input
              type="number"
              min={1}
              max={9}
              inputMode="numeric"
              value={draft.quantity}
              onChange={set("quantity")}
              className={`${INPUT} tabular-nums`}
            />
          </Field>
          <Field label="Limit (EUR)" className="sm:col-span-2">
            <input inputMode="decimal" autoComplete="off" value={draft.maxAmount} onChange={set("maxAmount")} className={`${INPUT} tabular-nums`} />
          </Field>
        </fieldset>
        <p className="max-w-[52ch] text-sm text-ink-soft">
          You see a preview of the constraints first; the service signs it only after you confirm.
        </p>
        {error && <ErrorPanel error={error} />}
        <ActionButton
          type="submit"
          busy={busy === "preview"}
          busyLabel="Preparing preview…"
          disabled={disabled || !ready}
        >
          Prepare preview
        </ActionButton>
        {!ready && <p className="text-sm text-ink-soft">An open demo session is required: see above.</p>}
      </form>
    );
  }

  return (
    <Column step={1} title="You authorized" actor="You, signed-in user" className={className}>
      {body}
    </Column>
  );
}
