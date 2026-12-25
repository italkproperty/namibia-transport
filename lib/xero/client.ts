import "server-only";

import { eq } from "drizzle-orm";

import { getDb } from "@/db";
import { xeroConnection } from "@/db/schema";

import { getXeroConfig, type XeroConfig } from "./config";
import { seal, unseal } from "./crypto";
import { xeroMessages } from "./payload";

/**
 * Talking to Xero: the sign-in exchange, keeping the access token fresh, and
 * one authenticated call.
 *
 * Network calls carry their own timeout and never go through `withDeadline`:
 * that helper retires the database pool when it fires, which is right for a
 * stalled query and wrong for a slow accounting API.
 */
const TIMEOUT_MS = 12_000;
/** Refresh a little early, so a token never expires halfway through a sync. */
const REFRESH_MARGIN_MS = 2 * 60 * 1000;

export class XeroError extends Error {
  constructor(message: string, readonly status: number | null = null) {
    super(message);
    this.name = "XeroError";
  }
}

type TokenAnswer = { access_token?: unknown; refresh_token?: unknown; expires_in?: unknown };
export type XeroTokens = { accessToken: string; refreshToken: string; expiresAt: Date };

async function tokenRequest(config: XeroConfig, form: Record<string, string>): Promise<XeroTokens> {
  let response: Response;
  try {
    response = await fetch(config.tokenUrl, {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${config.clientId}:${config.clientSecret}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: new URLSearchParams(form).toString(),
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    throw new XeroError(`Xero's sign-in service could not be reached (${error instanceof Error ? error.message : "network error"}).`);
  }
  const answer = (await response.json().catch(() => null)) as TokenAnswer | null;
  if (!response.ok || typeof answer?.access_token !== "string" || typeof answer.refresh_token !== "string") {
    const reason = xeroMessages(answer).join(" ") || `HTTP ${response.status}`;
    throw new XeroError(`Xero refused the sign-in: ${reason}.`, response.status);
  }
  const seconds = Number(answer.expires_in);
  return {
    accessToken: answer.access_token,
    refreshToken: answer.refresh_token,
    expiresAt: new Date(Date.now() + (Number.isFinite(seconds) && seconds > 0 ? seconds : 1800) * 1000),
  };
}

export function exchangeXeroCode(config: XeroConfig, code: string): Promise<XeroTokens> {
  return tokenRequest(config, { grant_type: "authorization_code", code, redirect_uri: config.redirectUri });
}

export type XeroTenant = { id: string; name: string };

export async function listXeroTenants(config: XeroConfig, accessToken: string): Promise<XeroTenant[]> {
  const response = await fetch(`${config.apiUrl}/connections`, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const answer = (await response.json().catch(() => null)) as unknown;
  if (!response.ok || !Array.isArray(answer)) throw new XeroError(`Xero did not list the organisations (HTTP ${response.status}).`, response.status);
  return answer.flatMap((raw) => {
    const item = raw as Record<string, unknown>;
    return typeof item.tenantId === "string" && (item.tenantType === undefined || item.tenantType === "ORGANISATION")
      ? [{ id: item.tenantId, name: typeof item.tenantName === "string" ? item.tenantName : "Unnamed organisation" }]
      : [];
  });
}

/**
 * A usable access token, refreshed when it is about to lapse.
 *
 * Xero replaces the refresh token every time it is used. Two requests
 * refreshing at once would each hold a token the other has just made stale,
 * so the row is locked for the exchange: the second waits, then finds a fresh
 * token and uses it.
 */
export async function getXeroAccess(): Promise<{ config: XeroConfig; accessToken: string; tenantId: string | null }> {
  const config = getXeroConfig();
  if (!config) throw new XeroError("The Xero keys are not set on this deployment.");
  return getDb().transaction(async (tx) => {
    const [row] = await tx.select().from(xeroConnection).where(eq(xeroConnection.id, 1)).for("update");
    if (!row) throw new XeroError("Xero is not connected yet.");
    const access = unseal(row.accessToken, config.clientSecret);
    const refresh = unseal(row.refreshToken, config.clientSecret);
    if (!access || !refresh) {
      throw new XeroError("The saved Xero sign-in can no longer be read, usually because the app's secret was changed. Connect Xero again.");
    }
    if (row.expiresAt.getTime() - Date.now() > REFRESH_MARGIN_MS) {
      return { config, accessToken: access, tenantId: row.tenantId };
    }
    const fresh = await tokenRequest(config, { grant_type: "refresh_token", refresh_token: refresh });
    await tx.update(xeroConnection).set({
      accessToken: seal(fresh.accessToken, config.clientSecret),
      refreshToken: seal(fresh.refreshToken, config.clientSecret),
      expiresAt: fresh.expiresAt,
      updatedAt: new Date(),
    }).where(eq(xeroConnection.id, 1));
    return { config, accessToken: fresh.accessToken, tenantId: row.tenantId };
  });
}

/** One call to the accounting API. Throws a XeroError carrying Xero's own reasons. */
export async function xeroCall(
  path: string,
  init: { method?: "GET" | "PUT" | "POST"; body?: unknown; idempotencyKey?: string } = {},
): Promise<unknown> {
  const { config, accessToken, tenantId } = await getXeroAccess();
  if (!tenantId) throw new XeroError("Choose which Xero organisation to use on the Xero page.");
  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
    "xero-tenant-id": tenantId,
    Accept: "application/json",
  };
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  if (init.idempotencyKey) headers["Idempotency-Key"] = init.idempotencyKey.slice(0, 128);
  let response: Response;
  try {
    response = await fetch(`${config.apiUrl}/api.xro/2.0${path}`, {
      method: init.method ?? "GET",
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    throw new XeroError(`Xero could not be reached (${error instanceof Error ? error.message : "network error"}).`);
  }
  const answer = (await response.json().catch(() => null)) as unknown;
  if (!response.ok) {
    const reasons = xeroMessages(answer).join(" ");
    const hint =
      response.status === 401 ? "Xero no longer accepts the saved sign-in. Connect Xero again."
      : response.status === 403 ? "Xero says this app may not do that. Connect Xero again and approve everything it asks for."
      : response.status === 429 ? "Xero is asking us to slow down. Try again in a minute."
      : reasons || `Xero answered HTTP ${response.status}.`;
    throw new XeroError(hint, response.status);
  }
  return answer;
}
