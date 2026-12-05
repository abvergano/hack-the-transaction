// Client verso il backend FastAPI con fallback automatico al backend simulato.
// Regola di progetto "Resilienza Demo": se il backend è spento, lento (>4s) o
// risponde fuori contratto, la demo prosegue con dati simulati validi.
import {
  matchesContract,
  type ContractName,
  type FirewallEvaluateRequest,
  type FirewallVerdict,
  type MandateCreateRequest,
  type MandateObject,
  type ProposedTransaction,
  type ShopSimulateRequest,
} from "./contracts";
import * as mock from "./mock-backend";

const API_BASE_URL = (process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000")
  .trim()
  .replace(/\/+$/, "");

/** Vuoto = nessun backend: la dashboard parte direttamente in modalità simulata. */
export const BACKEND_CONFIGURED = API_BASE_URL.length > 0;

/** Equivalente frontend di DEMO_FALLBACK: attivo salvo NEXT_PUBLIC_DEMO_FALLBACK=false. */
export const FALLBACK_ENABLED = process.env.NEXT_PUBLIC_DEMO_FALLBACK !== "false";

const REQUEST_TIMEOUT_MS = 4000;
const HEALTH_TIMEOUT_MS = 2000;

export type DataSource = "backend" | "mock";

export interface StepResult<T> {
  data: T;
  source: DataSource;
  /** Spiega perché si è passati ai dati simulati. */
  notice?: string;
  /** Presente se il mandato del backend è stato rifirmato in locale per proseguire. */
  mandate?: MandateObject;
}

class BackendError extends Error {}

function describeFailure(error: unknown): string {
  if (error instanceof DOMException && error.name === "TimeoutError") {
    return `nessuna risposta entro ${REQUEST_TIMEOUT_MS / 1000} secondi`;
  }
  if (error instanceof BackendError) return error.message;
  return "non raggiungibile";
}

async function postJson<T>(path: string, body: unknown, contract: ContractName): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new BackendError(`HTTP ${response.status} su ${path}`);
  const json: unknown = await response.json();
  if (!matchesContract(contract, json)) {
    throw new BackendError(`la risposta di ${path} non rispetta il contratto ${contract}`);
  }
  return json as T;
}

export async function probeBackend(): Promise<boolean> {
  if (!BACKEND_CONFIGURED) return false;
  try {
    const response = await fetch(`${API_BASE_URL}/health`, {
      cache: "no-store",
      signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
    });
    return response.ok;
  } catch {
    return false;
  }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function withFallback<T>(
  useBackend: boolean,
  live: () => Promise<T>,
  simulated: () => T,
  simulatedLatencyMs: number,
): Promise<StepResult<T>> {
  if (useBackend) {
    try {
      return { data: await live(), source: "backend" };
    } catch (error) {
      const failure = describeFailure(error);
      if (!FALLBACK_ENABLED) {
        throw new Error(`Backend ${failure}. Il fallback è disattivato (NEXT_PUBLIC_DEMO_FALLBACK=false).`);
      }
      return {
        data: simulated(),
        source: "mock",
        notice: `Backend ${failure}: la demo prosegue con dati simulati.`,
      };
    }
  }
  // Piccola attesa anche in simulazione, così in demo ogni passo resta leggibile.
  await wait(simulatedLatencyMs);
  return { data: simulated(), source: "mock" };
}

export function createMandate(
  request: MandateCreateRequest,
  useBackend: boolean,
): Promise<StepResult<MandateObject>> {
  return withFallback(
    useBackend,
    () => postJson<MandateObject>("/api/mandate/create", request, "MandateObject"),
    () => mock.createMandate(request),
    450,
  );
}

export async function simulateShop(
  request: ShopSimulateRequest,
  mandate: MandateObject,
  flow: DataSource,
): Promise<StepResult<ProposedTransaction>> {
  const result = await withFallback(
    flow === "backend",
    () => postJson<ProposedTransaction>("/api/agent/shop", request, "ProposedTransaction"),
    () => mock.simulateShop(request, mandate),
    900,
  );
  // Il backend è caduto a metà flusso: il Verificatore locale deve poter
  // verificare la firma, quindi il mandato viene rifirmato con la chiave demo.
  if (flow === "backend" && result.source === "mock") {
    return { ...result, mandate: mock.adoptMandate(mandate) };
  }
  return result;
}

export async function evaluateAndPay(
  request: FirewallEvaluateRequest,
  flow: DataSource,
): Promise<StepResult<FirewallVerdict>> {
  let adopted: MandateObject | undefined;
  const result = await withFallback(
    flow === "backend",
    () => postJson<FirewallVerdict>("/api/firewall/evaluate-and-pay", request, "FirewallVerdict"),
    () => {
      adopted = flow === "backend" ? mock.adoptMandate(request.mandate) : undefined;
      return mock.evaluateAndPay({ ...request, mandate: adopted ?? request.mandate });
    },
    1100,
  );
  return adopted ? { ...result, mandate: adopted } : result;
}
