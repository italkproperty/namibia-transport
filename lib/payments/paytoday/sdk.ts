import "server-only";

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createContext, runInContext } from "node:vm";

import { getPayTodayConfig, type PayTodayConfig } from "./config";
import { activeVariant, applyVariant, type HeaderVariant } from "./headers";
import { createPayTodayRestClient } from "./rest";
import type {
  CreateIntentInput,
  CreateIntentResponse,
  QueryIntentResponse,
} from "./types";

/**
 * Runs PayToday's browser SDK on the server.
 *
 * PayToday ships one integration surface — a `<script>` tag that defines a
 * global `PayToday` — and publishes no REST specification for the two calls we
 * need. Their own security guidance forbids putting the private key in the
 * browser, so the only implementation that is both supported and safe is to
 * evaluate that script inside a Node VM and drive it from server code. The key
 * never leaves the server, and the traveller only ever sees the hosted
 * `payment_url` they get redirected to.
 *
 * Executing a remote script in the payment path is a supply-chain risk, so two
 * escape hatches exist: PAYTODAY_SDK_PATH vendors the file into the repo/image,
 * and PAYTODAY_SDK_SHA256 pins its digest and refuses to run anything else.
 * Set at least one before taking real money.
 */

type SdkInstance = {
  initialize(): Promise<boolean>;
  createPaymentIntent(input: CreateIntentInput): Promise<CreateIntentResponse>;
  queryPaymentIntent(token: string): Promise<QueryIntentResponse>;
};

type SdkConstructor = new (options: {
  shopKey: string;
  shopHandle: string;
  privateKey: string;
  environment: string;
}) => SdkInstance;

/**
 * Access tokens issued to the SDK are short-lived (the Business Portal
 * reference gives 1800s). Re-initialise well inside that window rather than
 * discovering the expiry as a failed payment.
 */
const SESSION_TTL_MS = 20 * 60 * 1000;

/**
 * The last failing response from PayToday, kept so the admin diagnostic can
 * show it. The SDK reports an initialisation failure as a bare `false`, so
 * without this the only record of what actually went wrong is a log line —
 * and on our hosting plan those are gone within the hour.
 */
export type PayTodayFailure = {
  status: number;
  statusText: string;
  url: string;
  body: string;
  at: string;
};

const globalForSdk = globalThis as unknown as {
  __payTodayLastFailure?: PayTodayFailure;
  __payTodaySource?: Promise<string>;
  __payTodayCtor?: Promise<SdkConstructor>;
  __payTodaySession?: { instance: SdkInstance; createdAt: number };
};

async function loadSource(config: PayTodayConfig): Promise<string> {
  if (config.sdkPath) {
    return readFile(config.sdkPath, "utf8");
  }

  const response = await fetch(config.sdkUrl, { cache: "no-store" });
  if (!response.ok) {
    throw new Error(
      `Could not download the PayToday SDK (HTTP ${response.status}) from ${config.sdkUrl}`
    );
  }
  return response.text();
}

async function getSource(config: PayTodayConfig): Promise<string> {
  globalForSdk.__payTodaySource ??= loadSource(config).then((source) => {
    if (config.sdkSha256) {
      const digest = createHash("sha256").update(source, "utf8").digest("hex");
      if (digest !== config.sdkSha256) {
        throw new Error(
          `PayToday SDK digest mismatch: expected ${config.sdkSha256}, got ${digest}. ` +
            "Refusing to run it. Verify the change, then update PAYTODAY_SDK_SHA256."
        );
      }
    }
    return source;
  });

  try {
    return await globalForSdk.__payTodaySource;
  } catch (error) {
    // Do not cache a failure — a transient network blip would otherwise wedge
    // payments until the process restarts.
    globalForSdk.__payTodaySource = undefined;
    throw error;
  }
}

/**
 * The SDK's network calls, wrapped for two reasons.
 *
 * Which headers we present is a variant rather than a constant — see
 * `headers.ts`. The short version: an earlier session guessed that the 403 was
 * a missing Origin and started inventing one, that guess is undocumented, and
 * announcing an unregistered domain is itself a way to earn a 403. The default
 * now sends nothing we were not asked for.
 *
 * And when a call does fail, the SDK reports only the status code. Logging the
 * response body turns "HTTP error! Status: 403" into something diagnosable.
 * Request bodies are never logged: they carry the keys.
 */
function instrumentedFetch(variant: HeaderVariant): typeof fetch {
  return async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const headers = new Headers(init.headers ?? {});
    applyVariant(headers, variant);

    const response = await fetch(input, { ...init, headers });

    if (!response.ok) {
      let detail = "";
      try {
        detail = (await response.clone().text()).slice(0, 400);
      } catch {
        /* body already consumed or not text */
      }
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      globalForSdk.__payTodayLastFailure = {
        status: response.status,
        statusText: response.statusText,
        url,
        body: detail,
        at: new Date().toISOString(),
      };
      console.error(
        `[paytoday] ${response.status} ${response.statusText} from ${url} — ${detail || "(no body)"}`
      );
    }

    return response;
  };
}

/**
 * Minimal shim of the globals a browser script expects. Deliberately small:
 * anything the SDK reaches for that is not here should fail loudly rather than
 * silently behave differently from a real browser.
 */
function buildSandbox(variant: HeaderVariant): Record<string, unknown> {
  const netFetch = instrumentedFetch(variant);

  const sandbox: Record<string, unknown> = {
    console,
    fetch: netFetch,
    Headers,
    Request,
    Response,
    FormData,
    URL,
    URLSearchParams,
    AbortController,
    TextEncoder,
    TextDecoder,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    btoa,
    atob,
    crypto,
    // UMD detection: a browser script that finds CommonJS present exports into
    // it, so give it one and read the result back.
    module: { exports: {} as Record<string, unknown> },
    exports: {} as Record<string, unknown>,
    // Some SDKs reach for axios rather than fetch; PayToday's React guide tells
    // integrators to `npm install axios`, which hints that it might. This is a
    // compatibility shim over fetch covering the surface such a script uses.
    axios: makeAxiosShim(netFetch),
    // A document stub: enough to not crash on a defensive touch, not enough to
    // pretend a DOM exists.
    document: {
      createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }),
      getElementsByTagName: () => [],
      addEventListener() {},
      removeEventListener() {},
      body: { appendChild() {}, removeChild() {} },
      head: { appendChild() {}, removeChild() {} },
    },
    location: { href: "", origin: "", search: "" },
    navigator: { userAgent: "namibia-transport/server" },
    localStorage: makeMemoryStorage(),
    sessionStorage: makeMemoryStorage(),
  };

  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  return sandbox;
}

function makeMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, String(value)),
    removeItem: (key: string) => void store.delete(key),
    clear: () => store.clear(),
  };
}

type AxiosConfig = {
  url?: string;
  method?: string;
  data?: unknown;
  headers?: Record<string, string>;
  baseURL?: string;
  params?: Record<string, string>;
};

/** Faithful on the parts an SDK depends on: response shape and thrown errors. */
function makeAxiosShim(netFetch: typeof fetch) {
  async function request(config: AxiosConfig) {
    const base = config.baseURL ? new URL(config.url ?? "", config.baseURL) : new URL(config.url ?? "");
    if (config.params) {
      for (const [key, value] of Object.entries(config.params)) {
        base.searchParams.set(key, String(value));
      }
    }

    const headers: Record<string, string> = { ...(config.headers ?? {}) };
    const hasBody = config.data !== undefined && config.data !== null;
    const isPlainBody = hasBody && typeof config.data === "object" && !(config.data instanceof FormData);
    if (isPlainBody && !Object.keys(headers).some((h) => h.toLowerCase() === "content-type")) {
      headers["Content-Type"] = "application/json";
    }

    const response = await netFetch(base.toString(), {
      method: (config.method ?? "get").toUpperCase(),
      headers,
      body: hasBody ? (isPlainBody ? JSON.stringify(config.data) : (config.data as BodyInit)) : undefined,
      cache: "no-store",
    });

    const text = await response.text();
    let data: unknown = text;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      /* leave as text */
    }

    const result = {
      data,
      status: response.status,
      statusText: response.statusText,
      headers: Object.fromEntries(response.headers.entries()),
      config,
    };

    if (!response.ok) {
      const error = new Error(
        `Request failed with status code ${response.status}`
      ) as Error & { response?: unknown; config?: unknown; isAxiosError?: boolean };
      error.response = result;
      error.config = config;
      error.isAxiosError = true;
      throw error;
    }

    return result;
  }

  const axios = Object.assign(
    (config: AxiosConfig | string) =>
      request(typeof config === "string" ? { url: config } : config),
    {
      request,
      get: (url: string, config: AxiosConfig = {}) => request({ ...config, url, method: "get" }),
      delete: (url: string, config: AxiosConfig = {}) => request({ ...config, url, method: "delete" }),
      post: (url: string, data?: unknown, config: AxiosConfig = {}) =>
        request({ ...config, url, data, method: "post" }),
      put: (url: string, data?: unknown, config: AxiosConfig = {}) =>
        request({ ...config, url, data, method: "put" }),
      patch: (url: string, data?: unknown, config: AxiosConfig = {}) =>
        request({ ...config, url, data, method: "patch" }),
      create: () => axios,
      defaults: { headers: { common: {} as Record<string, string> } },
      interceptors: {
        request: { use: () => 0, eject: () => {} },
        response: { use: () => 0, eject: () => {} },
      },
    }
  );

  return axios;
}

async function loadConstructor(
  config: PayTodayConfig,
  variant: HeaderVariant,
): Promise<SdkConstructor> {
  const source = await getSource(config);
  const sandbox = buildSandbox(variant);
  const context = createContext(sandbox);

  runInContext(source, context, {
    filename: config.sdkPath ?? config.sdkUrl,
    timeout: 10_000,
  });

  const moduleExports = (sandbox.module as { exports?: Record<string, unknown> })
    .exports;

  const candidate =
    (sandbox.PayToday as unknown) ??
    moduleExports?.PayToday ??
    (typeof moduleExports === "function" ? moduleExports : undefined) ??
    (moduleExports?.default as unknown);

  if (typeof candidate !== "function") {
    throw new Error(
      "The PayToday SDK loaded but did not expose a PayToday constructor. " +
        "The script at " +
        (config.sdkPath ?? config.sdkUrl) +
        " may have changed shape."
    );
  }

  return candidate as SdkConstructor;
}

/**
 * Loads and evaluates PayToday's script and hands back its constructor,
 * without authenticating.
 *
 * Exists so the diagnostic can tell two very different failures apart. The
 * admin page used to set `sdkLoaded` after `getPayTodaySdk()` returned, which
 * it never does while initialize() is being refused — so a page whose whole
 * job is explaining a 403 reported "SDK loaded: no" about an SDK that had
 * loaded, run, and made the request that came back 403. That reads as "their
 * script is broken" to anyone shown a screenshot of it, which is the wrong
 * conversation to start with a support desk.
 *
 * Shares the cached constructor with getPayTodaySdk(), so asking this first
 * costs no extra fetch.
 */
export async function loadPayTodayConstructor(): Promise<SdkConstructor> {
  const config = getPayTodayConfig();
  if (!config) {
    throw new Error(
      "PayToday is not configured — set PAYTODAY_SHOP_KEY, PAYTODAY_SHOP_HANDLE and PAYTODAY_PRIVATE_KEY."
    );
  }

  globalForSdk.__payTodayCtor ??= loadConstructor(config, activeVariant());
  try {
    return await globalForSdk.__payTodayCtor;
  } catch (error) {
    globalForSdk.__payTodayCtor = undefined;
    throw error;
  }
}

/** An initialised SDK instance, reused until its session is close to expiry. */
export async function getPayTodaySdk(): Promise<SdkInstance> {
  const config = getPayTodayConfig();
  if (!config) {
    throw new Error(
      "PayToday is not configured — set PAYTODAY_SHOP_KEY, PAYTODAY_SHOP_HANDLE and PAYTODAY_PRIVATE_KEY."
    );
  }

  const session = globalForSdk.__payTodaySession;
  if (session && Date.now() - session.createdAt < SESSION_TTL_MS) {
    return session.instance;
  }

  let instance: SdkInstance;
  try {
    const PayToday = await loadPayTodayConstructor();
    instance = new PayToday({
      shopKey: config.shopKey,
      shopHandle: config.shopHandle,
      privateKey: config.privateKey,
      environment: config.environment,
    });
  } catch (error) {
    // Their script could not be fetched or run. That took every card payment
    // down on 23 December 2026, when its host stopped serving it. The script
    // only wraps three calls, so they are made directly instead. See rest.ts.
    console.error(
      "[paytoday] the SDK script is unavailable; calling PayToday directly instead.",
      error instanceof Error ? error.message : error,
    );
    instance = createPayTodayRestClient(config, instrumentedFetch(activeVariant()));
  }

  const initialised = await instance.initialize();
  if (!initialised) {
    throw new Error(
      "PayToday rejected the credentials during initialize(). Check the shop key, shop handle and private key."
    );
  }

  globalForSdk.__payTodaySession = { instance, createdAt: Date.now() };
  return instance;
}

/**
 * One authentication attempt under a named header variant, built from scratch.
 *
 * Deliberately bypasses every cache: a probe that reuses the constructor would
 * reuse the fetch baked into its sandbox, and every variant would silently
 * test the same headers. Nothing here is cached afterwards either, so probing
 * cannot leave a half-built session behind for the payment path to find.
 *
 * `initialize()` is the call that has been failing and it creates nothing —
 * which matters, because PayToday has no sandbox and every payment intent is
 * live money.
 */
export type ProbeResult = {
  variant: HeaderVariant;
  ok: boolean;
  /**
   * Whether PayToday answered at all.
   *
   * False means the request never landed — DNS, TLS, a dropped socket. That is
   * not the same as a refusal and must not be reported as one: telling an
   * operator "PayToday rejects this variant" when the packet never arrived
   * sends them to argue with a support desk about a network blip.
   */
  reached: boolean;
  /** What came back, when it was a refusal. */
  failure: PayTodayFailure | null;
  detail: string;
  ms: number;
};

export async function probeVariant(
  variant: HeaderVariant,
): Promise<ProbeResult> {
  const config = getPayTodayConfig();
  const started = Date.now();

  if (!config) {
    return {
      variant,
      ok: false,
      reached: false,
      failure: null,
      detail: "PayToday is not configured on this deployment.",
      ms: 0,
    };
  }

  const before = globalForSdk.__payTodayLastFailure;
  globalForSdk.__payTodayLastFailure = undefined;

  try {
    const PayToday = await loadConstructor(config, variant);
    const instance = new PayToday({
      shopKey: config.shopKey,
      shopHandle: config.shopHandle,
      privateKey: config.privateKey,
      environment: config.environment,
    });

    const ok = await instance.initialize();
    const failure = globalForSdk.__payTodayLastFailure ?? null;

    return {
      variant,
      ok,
      reached: ok || failure !== null,
      failure,
      detail: ok
        ? "Authenticated."
        : failure
          ? "initialize() returned false — PayToday refused these headers."
          : "initialize() returned false and PayToday never answered. The " +
            "request did not land, so this says nothing about the headers.",
      ms: Date.now() - started,
    };
  } catch (error) {
    const failure = globalForSdk.__payTodayLastFailure ?? null;
    const message = error instanceof Error ? error.message : String(error);
    return {
      variant,
      ok: false,
      reached: failure !== null,
      failure,
      detail: failure
        ? message
        : `The request never reached PayToday, so this says nothing about the headers: ${message}`,
      ms: Date.now() - started,
    };
  } finally {
    // Leave the shared state exactly as found. A probe must not change what
    // the payment path does next.
    globalForSdk.__payTodayLastFailure = before;
  }
}

/** What PayToday last refused, if anything, for the admin diagnostic. */
export function lastPayTodayFailure(): PayTodayFailure | null {
  return globalForSdk.__payTodayLastFailure ?? null;
}

/** Drops the cached session and source; the next call reloads from scratch. */
export function resetPayTodaySdk(): void {
  globalForSdk.__payTodaySession = undefined;
  globalForSdk.__payTodayCtor = undefined;
  globalForSdk.__payTodaySource = undefined;
}
