import "server-only";

import type { PayTodayConfig } from "./config";
import type { CreateIntentInput, CreateIntentResponse, QueryIntentResponse } from "./types";

/**
 * PayToday without their browser script.
 *
 * On 23 December 2026 the storage account that serves `paytoday-sdk.js`
 * stopped allowing public access (HTTP 409, `PublicAccessNotPermitted`), and
 * every card payment on the site failed before a traveller reached the card
 * page. The script was only ever a wrapper: PayToday's own WooCommerce plugin
 * (v1.1.3) makes the same three calls from PHP with no script at all, taking
 * the same fields our code already sends. This is those three calls.
 *
 * It is used only when the script cannot be loaded, so if the file comes back
 * nothing changes. What is known and what is not:
 *   - the paths, the body fields and the `v` value are the plugin's, verbatim;
 *   - every answer is a JWT whose payload carries the data, as the plugin and
 *     our own 403 handling both read it;
 *   - the plugin names the token `payment_token` where the script's guide
 *     says `payment_intent_token`, so both are accepted;
 *   - the exact shape of a lookup answer is not documented anywhere we can
 *     read. It is passed through for `mapTransactionStatus`, which reads an
 *     unknown status as pending, never as paid, and the reconcile step still
 *     refuses a paid status whose amount does not match.
 *
 * The private key is not sent: the plugin authenticates with the shop handle
 * and shop key alone.
 */

export const PAYTODAY_API_URL = "https://admin.today.com.na";
const API_VERSION = "12.12.2024";
const TIMEOUT_MS = 20_000;

type Json = Record<string, unknown>;

function decode(body: unknown): Json | null {
  const token = (body as { token?: unknown } | null)?.token;
  if (typeof token !== "string") return null;
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    const parsed = JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Json) : null;
  } catch {
    return null;
  }
}

function field(source: unknown, key: string): unknown {
  return source && typeof source === "object" ? (source as Json)[key] : undefined;
}

export function createPayTodayRestClient(config: PayTodayConfig, netFetch: typeof fetch) {
  const base = (process.env.PAYTODAY_API_URL?.trim() || PAYTODAY_API_URL).replace(/\/+$/, "");
  let accessToken: string | null = null;

  async function call(path: string, init: { method: "GET" | "POST"; body?: Json; auth?: boolean }): Promise<Json | null> {
    const headers: Record<string, string> = { "Content-Type": "application/json", Accept: "application/json" };
    if (init.auth) headers.Authorization = `Bearer ${accessToken ?? ""}`;
    const response = await netFetch(`${base}${path}`, {
      method: init.method,
      headers,
      body: init.body ? JSON.stringify(init.body) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) return null;
    return decode(await response.json().catch(() => null));
  }

  return {
    async initialize(): Promise<boolean> {
      const answer = await call("/web/configuration/intent/", {
        method: "POST",
        body: { v: API_VERSION, handle: config.shopHandle, key: config.shopKey },
      });
      const token = field(field(field(answer, "data"), "authorization"), "access_token");
      if (typeof token !== "string" || token.length === 0) return false;
      accessToken = token;
      return true;
    },

    async createPaymentIntent(input: CreateIntentInput): Promise<CreateIntentResponse> {
      const answer = await call("/web/create/payment/intent/", {
        method: "POST",
        auth: true,
        body: { v: API_VERSION, handle: config.shopHandle, ...input },
      });
      const data = field(answer, "data");
      const token = field(data, "payment_intent_token") ?? field(data, "payment_token");
      return {
        ...(answer ?? {}),
        data: {
          ...((data as Json | undefined) ?? {}),
          payment_url: typeof field(data, "payment_url") === "string" ? (field(data, "payment_url") as string) : undefined,
          payment_intent_token: typeof token === "string" ? token : undefined,
        },
      };
    },

    async queryPaymentIntent(token: string): Promise<QueryIntentResponse> {
      const answer = await call(`/web/payment/lookup/${encodeURIComponent(token)}/`, { method: "GET", auth: true });
      const data = field(answer, "data");
      // The script's guide nests the payment under `intent`. Where the direct
      // answer does not, the data object itself is offered as the intent.
      const intent = field(data, "intent") ?? data;
      return {
        ...(answer ?? {}),
        data: intent && typeof intent === "object" ? { ...((data as Json) ?? {}), intent: intent as Json } : undefined,
      } as QueryIntentResponse;
    },
  };
}
