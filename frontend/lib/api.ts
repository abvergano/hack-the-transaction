// Client della demo IntentLock, allineato a /shared/contracts.json.
//
// Nessun fallback silenzioso (SPEC §2): un errore HTTP 4xx/5xx, un timeout o una
// risposta fuori contratto arrivano in pagina così come sono. La simulazione
// offline è una sessione separata, aperta solo su scelta esplicita e sempre
// etichettata come tale.
import {
  contractViolations,
  type ContractName,
  type Currency,
  type DecimalString,
  type EvaluateAndPayRequest,
  type ExecutionMode,
  type FirewallVerdict,
  type MandateConfirmRequest,
  type MandateObject,
  type MandatePreviewRequest,
  type ProposedTransaction,
  type SessionCreateRequest,
  type SessionCreateResponse,
  type ShopSimulateRequest,
} from "./contracts";
import * as offline from "./mock-backend";

const API_BASE_URL = (process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000")
  .trim()
  .replace(/\/+$/, "");

/** Vuoto = nessun backend: l'unica sessione possibile è la simulazione offline. */
export const BACKEND_CONFIGURED = API_BASE_URL.length > 0;

/**
 * Equivalente frontend di DEMO_FALLBACK: se "false" la simulazione offline non
 * è disponibile. Anche quando lo è, non scatta mai da sola.
 */
export const OFFLINE_ALLOWED = process.env.NEXT_PUBLIC_DEMO_FALLBACK !== "false";

export type Mode = "live" | "offline";

/** Sessione demo restituita da POST /api/demo/new-session (SessionCreateResponse). */
export interface Session {
  mode: Mode;
  demoSessionId: string;
  /** Emesso dal backend, inviato come X-Session-Token a tutte le rotte successive. */
  token: string;
  userId: string;
  /** Saldo di apertura della sessione ("1250.00"). */
  openingBalance: DecimalString;
  currency: Currency;
  executionMode: ExecutionMode;
}

const HEALTH_TIMEOUT_MS = 2500;
const REQUEST_TIMEOUT_MS = 10_000;
/** Il pagamento passa da OBP: attesa più lunga prima di dichiararlo "da verificare". */
const PAYMENT_TIMEOUT_MS = 25_000;

export type ApiErrorKind = "http" | "timeout" | "network" | "contract" | "simulated";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly kind: ApiErrorKind,
    readonly endpoint: string,
    readonly status: number | null = null,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

function formatIssue(issue: unknown): string {
  if (typeof issue !== "object" || issue === null) return String(issue);
  const { loc, msg } = issue as { loc?: unknown; msg?: unknown };
  const where = Array.isArray(loc) ? loc.filter((part) => part !== "body").join(".") : "";
  const text = typeof msg === "string" ? msg : JSON.stringify(issue);
  return where ? `${where}: ${text}` : text;
}

/** Estrae il messaggio d'errore di FastAPI ({"detail": ...}) o il testo grezzo. */
async function readErrorDetail(response: Response): Promise<string> {
  const text = await response.text().catch(() => "");
  if (!text.trim()) return response.statusText || "nessun dettaglio nella risposta";
  try {
    const body = JSON.parse(text) as Record<string, unknown>;
    const detail = body.detail ?? body.message ?? body.error;
    if (typeof detail === "string") return detail;
    if (Array.isArray(detail)) return detail.map(formatIssue).join("; ");
  } catch {
    // risposta non JSON: si mostra il testo
  }
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}

async function request<T>(
  method: "GET" | "POST",
  path: string,
  options: {
    body?: unknown;
    token?: string;
    timeoutMs?: number;
    contract?: ContractName;
    validate?: (value: unknown) => string[];
  } = {},
): Promise<T> {
  const endpoint = `${method} ${path}`;
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const headers: Record<string, string> = { Accept: "application/json" };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.token) headers["X-Session-Token"] = options.token;

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "TimeoutError") {
      throw new ApiError(`nessuna risposta entro ${timeoutMs / 1000} secondi`, "timeout", endpoint);
    }
    throw new ApiError(`backend non raggiungibile su ${API_BASE_URL}`, "network", endpoint);
  }

  if (!response.ok) {
    const detail = await readErrorDetail(response);
    throw new ApiError(`HTTP ${response.status}: ${detail}`, "http", endpoint, response.status);
  }

  let json: unknown;
  try {
    json = await response.json();
  } catch {
    throw new ApiError("la risposta non è JSON valido", "contract", endpoint, response.status);
  }
  // Chiavi E tipi: un null o un number al posto di una stringa non deve arrivare ai componenti.
  const violations = [
    ...(options.contract ? contractViolations(options.contract, json) : []),
    ...(options.validate ? options.validate(json) : []),
  ];
  if (violations.length > 0) {
    const label = options.contract ?? "atteso";
    throw new ApiError(
      `risposta fuori contratto ${label}: ${violations.join("; ")}`,
      "contract",
      endpoint,
      response.status,
    );
  }
  return json as T;
}

/**
 * GET /health. null = backend in salute; altrimenti l'errore reale
 * (HTTP 4xx/5xx con il suo dettaglio, timeout o rete), da mostrare in pagina.
 */
export async function checkHealth(): Promise<ApiError | null> {
  if (!BACKEND_CONFIGURED) {
    return new ApiError("NEXT_PUBLIC_API_BASE_URL è vuoto", "network", "GET /health");
  }
  const endpoint = "GET /health";
  try {
    const response = await fetch(`${API_BASE_URL}/health`, {
      cache: "no-store",
      signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
    });
    if (response.ok) return null;
    const detail = await readErrorDetail(response);
    return new ApiError(`HTTP ${response.status}: ${detail}`, "http", endpoint, response.status);
  } catch (error) {
    if (error instanceof DOMException && error.name === "TimeoutError") {
      return new ApiError(`nessuna risposta entro ${HEALTH_TIMEOUT_MS / 1000} secondi`, "timeout", endpoint);
    }
    return new ApiError(`backend non raggiungibile su ${API_BASE_URL}`, "network", endpoint);
  }
}

// --- Simulazione offline -----------------------------------------------------

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Piccola attesa anche offline, così in demo ogni passo resta leggibile. */
async function simulated<T>(endpoint: string, latencyMs: number, run: () => T): Promise<T> {
  await wait(latencyMs);
  try {
    return run();
  } catch (error) {
    if (error instanceof offline.SimulatedError) {
      throw new ApiError(error.message, "simulated", endpoint, error.status);
    }
    throw error;
  }
}

// --- Rotte -------------------------------------------------------------------

/** Un token o un id vuoto renderebbero inutilizzabile la sessione: è fuori contratto. */
function emptySessionFields(value: unknown): string[] {
  const body = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  return ["session_token", "demo_session_id"]
    .filter((key) => typeof body[key] === "string" && !(body[key] as string).trim())
    .map((key) => `${key} vuoto`);
}

/**
 * POST /api/demo/new-session, unica rotta pubblica: body `{}` e nessun X-Session-Token.
 * Il backend emette token e demo_session_id nuovi con saldo di apertura "1250.00";
 * le sessioni precedenti restano nella hash-chain SHA-256.
 */
export async function openSession(mode: Mode): Promise<Session> {
  const endpoint = "POST /api/demo/new-session";
  const body: SessionCreateRequest = {};
  const created =
    mode === "offline"
      ? await simulated(endpoint, 250, offline.newSession)
      : await request<SessionCreateResponse>("POST", "/api/demo/new-session", {
          body,
          contract: "SessionCreateResponse",
          validate: emptySessionFields,
        });
  return {
    mode,
    demoSessionId: created.demo_session_id,
    token: created.session_token,
    userId: created.user_id,
    openingBalance: created.balance,
    currency: created.currency,
    executionMode: created.execution_mode,
  };
}

/** POST /api/mandate/preview: anteprima dei vincoli, ancora senza firma. */
export function previewMandate(session: Session, body: MandatePreviewRequest): Promise<MandateObject> {
  if (session.mode === "offline") {
    return simulated("POST /api/mandate/preview", 400, () => offline.previewMandate(session.token, body));
  }
  return request("POST", "/api/mandate/preview", { body, token: session.token, contract: "MandateObject" });
}

/** POST /api/mandate/confirm: l'utente conferma quella versione, il servizio la firma con Ed25519. */
export function confirmMandate(session: Session, body: MandateConfirmRequest): Promise<MandateObject> {
  if (session.mode === "offline") {
    return simulated("POST /api/mandate/confirm", 500, () => offline.confirmMandate(session.token, body));
  }
  return request("POST", "/api/mandate/confirm", { body, token: session.token, contract: "MandateObject" });
}

/** POST /api/agent/shop: l'agente sceglie un'offerta dal catalogo del server. */
export function proposePurchase(session: Session, body: ShopSimulateRequest): Promise<ProposedTransaction> {
  if (session.mode === "offline") {
    return simulated("POST /api/agent/shop", 900, () => offline.simulateShop(session.token, body));
  }
  return request("POST", "/api/agent/shop", { body, token: session.token, contract: "ProposedTransaction" });
}

/** POST /api/firewall/evaluate-and-pay: verifica isolata e, se approvato, invio a OBP. */
export function evaluateAndPay(session: Session, body: EvaluateAndPayRequest): Promise<FirewallVerdict> {
  if (session.mode === "offline") {
    return simulated("POST /api/firewall/evaluate-and-pay", 1100, () => offline.evaluateAndPay(session.token, body));
  }
  return request("POST", "/api/firewall/evaluate-and-pay", {
    body,
    token: session.token,
    timeoutMs: PAYMENT_TIMEOUT_MS,
    contract: "FirewallVerdict",
  });
}

/** Messaggio per la pagina: quale chiamata è fallita e perché, senza nasconderlo. */
export function describeError(error: unknown): { title: string; detail: string; endpoint?: string } {
  if (error instanceof ApiError) {
    const titles: Record<ApiErrorKind, string> = {
      http: "Il backend ha risposto con un errore",
      timeout: "Il backend non ha risposto in tempo",
      network: "Backend non raggiungibile",
      contract: "Risposta del backend fuori contratto",
      simulated: "La simulazione ha rifiutato la richiesta",
    };
    return { title: titles[error.kind], detail: error.message, endpoint: error.endpoint };
  }
  return { title: "Errore inatteso", detail: error instanceof Error ? error.message : String(error) };
}
