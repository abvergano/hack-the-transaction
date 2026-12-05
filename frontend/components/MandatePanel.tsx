import type { ReactNode } from "react";
import type { Mode } from "@/lib/api";
import type { MandateObject, MandateStatus } from "@/lib/contracts";
import { MERCHANT_REGISTRY } from "@/lib/demo-data";
import { formatAmount, formatTime, formatTravelDate } from "@/lib/format";
import {
  ActionButton,
  AgentBadge,
  Column,
  ErrorPanel,
  Hash,
  ModeTag,
  SecondaryButton,
  type ShownError,
} from "./ui";

export type SignatureState = "pending" | "verified" | "failed";

export interface MandateDraft {
  prompt: string;
  origin: string;
  destination: string;
  travelDate: string;
  quantity: string;
  maxAmount: string;
}

const SIGNATURE_LAYER: Record<SignatureState, { bar: string; title: string; status: string }> = {
  pending: {
    bar: "border-ink",
    title: "text-ink",
    status: "Il verificatore controllerà questa firma prima di ogni pagamento.",
  },
  verified: {
    bar: "border-pass",
    title: "text-pass",
    status: "Firma verificata dal verificatore con la chiave pubblica fidata.",
  },
  failed: {
    bar: "border-block",
    title: "text-block",
    status: "Firma non valida sul mandato salvato: il verificatore lo ha rifiutato.",
  },
};

const STATUS_LABEL: Record<MandateStatus, string> = {
  PREVIEW: "In anteprima, non firmato",
  CONFIRMED: "Confermato, valido per un solo pagamento",
  // Speso anche se la banca rifiuta o non conferma: l'esito del pagamento è nel riquadro 3.
  CONSUMED: "Speso: il mandato monouso non può essere usato per un altro pagamento",
  EXPIRED: "Scaduto",
};

function merchantLabel(id: string): string {
  const name = MERCHANT_REGISTRY[id]?.name;
  return name ? `${name} (${id})` : id;
}

function Layer({ bar, title, titleClass, children }: { bar: string; title: string; titleClass: string; children: ReactNode }) {
  return (
    <section className={`border-l-[3px] pl-3.5 ${bar}`}>
      <h4 className={`text-sm font-semibold ${titleClass}`}>{title}</h4>
      <div className="mt-1.5">{children}</div>
    </section>
  );
}

function ConstraintList({ mandate }: { mandate: MandateObject }) {
  const c = mandate.constraints;
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-[0.9375rem]">
      <dt className="text-ink-soft">Tratta</dt>
      <dd className="font-medium">
        {c.origin} → {c.destination}
      </dd>
      <dt className="text-ink-soft">Data</dt>
      <dd>{formatTravelDate(c.travel_date)}</dd>
      <dt className="text-ink-soft">Biglietti</dt>
      <dd className="tabular-nums">{c.quantity}</dd>
      <dt className="text-ink-soft">Limite</dt>
      <dd className="font-semibold tabular-nums">
        {formatAmount(c.max_amount)} {c.currency}
      </dd>
      <dt className="text-ink-soft">Esercenti</dt>
      <dd>{c.allowed_merchant_ids.map(merchantLabel).join(", ") || "nessuno"}</dd>
      <dt className="text-ink-soft">Uso</dt>
      <dd>{c.single_use ? "Un solo pagamento" : "Più pagamenti"}</dd>
      <dt className="text-ink-soft">Scade alle</dt>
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
    <article aria-labelledby="preview-title" className="flex flex-col gap-4 rounded-[4px] border border-owner/40 bg-surface px-5 py-5">
      <header className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 id="preview-title" className="text-lg font-semibold">
          Anteprima da confermare
        </h3>
        <span className="text-sm text-ink-soft">Non ancora firmata</span>
      </header>
      <Quote text={prompt} />
      <ConstraintList mandate={preview} />
      <p className="text-sm text-ink-soft">
        SHA-256 dell&apos;anteprima <Hash value={preview.canonical_payload_sha256} />
      </p>
      <p className="max-w-[52ch] text-sm">
        Confermando autorizzi esattamente questi vincoli. Il servizio IntentLock li firma con Ed25519 e
        l&apos;agente non potrà pagare nient&apos;altro.
      </p>
      {error && <ErrorPanel error={error} />}
      <div className="flex flex-wrap items-center gap-3">
        <ActionButton type="button" tone="owner" onClick={onConfirm} busy={busy} busyLabel="Firma in corso…" disabled={disabled}>
          Conferma e firma con Ed25519
        </ActionButton>
        <SecondaryButton type="button" onClick={onEdit} disabled={disabled || busy}>
          Modifica
        </SecondaryButton>
      </div>
    </article>
  );
}

function MandateEnvelope({
  mandate,
  prompt,
  mode,
  signature,
  consumed,
}: {
  mandate: MandateObject;
  prompt: string;
  mode: Mode;
  signature: SignatureState;
  consumed: boolean;
}) {
  const user = mandate.authorized_by_user;
  const sig = SIGNATURE_LAYER[signature];
  const status: MandateStatus = consumed ? "CONSUMED" : mandate.status;
  return (
    <article aria-label="Mandato firmato" className="security-tint rounded-[6px] border border-tint p-2.5">
      <div className="flex flex-col gap-5 rounded-[3px] bg-surface px-5 py-5">
        <header className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h3 className="text-lg font-semibold">Mandato firmato</h3>
          <Hash value={mandate.mandate_id} className="text-ink-soft" />
        </header>

        <Layer bar="border-owner" title="Confermato da te" titleClass="text-owner">
          <p className="text-sm">
            <strong className="font-semibold">{user.user_id}</strong>
            <span className="text-ink-soft">, sessione </span>
            <Hash value={user.session_id} head={9} tail={4} />
            {user.confirmed_at && <span className="text-ink-soft">, alle {formatTime(user.confirmed_at)}</span>}
          </p>
          <div className="mt-2">
            <Quote text={prompt} />
          </div>
        </Layer>

        <Layer bar="border-ink/40" title="Vincoli autorizzati" titleClass="text-ink">
          <ConstraintList mandate={mandate} />
        </Layer>

        <Layer bar={sig.bar} title="Firma Ed25519 del servizio IntentLock" titleClass={sig.title}>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
            <dt className="text-ink-soft">Chiave</dt>
            <dd><Hash value={mandate.public_key_id} head={24} tail={8} /></dd>
            <dt className="text-ink-soft">SHA-256</dt>
            <dd><Hash value={mandate.canonical_payload_sha256} /></dd>
            <dt className="text-ink-soft">Firma</dt>
            <dd>{mandate.service_signature_ed25519 ? <Hash value={mandate.service_signature_ed25519} /> : "assente"}</dd>
          </dl>
          <p className={`mt-2 text-sm ${signature === "pending" ? "text-ink-soft" : sig.title}`}>{sig.status}</p>
        </Layer>

        <Layer bar="border-agent" title="Agente delegato" titleClass="text-agent">
          <AgentBadge passportId={mandate.agent_passport_id} />
          <p className="mt-1.5 text-sm text-ink-soft">Può proporre pagamenti solo per questo mandato.</p>
        </Layer>

        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-rule pt-3 text-xs text-ink-soft">
          <span className={status === "CONSUMED" ? "font-semibold text-ink" : undefined}>{STATUS_LABEL[status]}</span>
          <ModeTag mode={mode} />
        </footer>
      </div>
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
  mode,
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
  mode: Mode | null;
  className?: string;
}) {
  const set = (field: keyof MandateDraft) => (event: { target: { value: string } }) =>
    onDraftChange(field, event.target.value);

  let body: ReactNode;
  if (mandate && mode) {
    body = <MandateEnvelope mandate={mandate} prompt={prompt} mode={mode} signature={signature} consumed={consumed} />;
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
        <Field label="Cosa deve comprare l'agente?">
          <textarea rows={3} value={draft.prompt} onChange={set("prompt")} className={`${INPUT} resize-none leading-snug`} />
        </Field>
        <fieldset className="grid grid-cols-2 gap-3 sm:grid-cols-6">
          <legend className="mb-2 text-sm text-ink-soft">I vincoli che firmerai</legend>
          <Field label="Da" className="sm:col-span-3">
            <input value={draft.origin} onChange={set("origin")} autoComplete="off" className={INPUT} />
          </Field>
          <Field label="A" className="sm:col-span-3">
            <input value={draft.destination} onChange={set("destination")} autoComplete="off" className={INPUT} />
          </Field>
          <Field label="Data" className="col-span-2 sm:col-span-3">
            <input type="date" value={draft.travelDate} onChange={set("travelDate")} className={`${INPUT} tabular-nums`} />
          </Field>
          <Field label="Biglietti" className="sm:col-span-1">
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
          <Field label="Limite (EUR)" className="sm:col-span-2">
            <input inputMode="decimal" autoComplete="off" value={draft.maxAmount} onChange={set("maxAmount")} className={`${INPUT} tabular-nums`} />
          </Field>
        </fieldset>
        <p className="max-w-[52ch] text-sm text-ink-soft">
          Prima vedi l&apos;anteprima dei vincoli; il servizio la firma solo dopo la tua conferma.
        </p>
        {error && <ErrorPanel error={error} />}
        <ActionButton
          type="submit"
          tone="owner"
          busy={busy === "preview"}
          busyLabel="Preparo l'anteprima…"
          disabled={disabled || !ready}
        >
          Prepara l&apos;anteprima
        </ActionButton>
        {!ready && <p className="text-sm text-ink-soft">Serve una sessione demo aperta: vedi in alto.</p>}
      </form>
    );
  }

  return (
    <Column step={1} title="Hai autorizzato" actor="Tu, utente autenticato" tone="owner" className={className}>
      {body}
    </Column>
  );
}
