import { timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";

import { getDb, isDatabaseConfigured } from "@/db";
import { xeroConnection } from "@/db/schema";
import { getAdminGateState } from "@/lib/admin/auth";
import { isMissingSchema } from "@/lib/db-error";
import { exchangeXeroCode, listXeroTenants, XeroError } from "@/lib/xero/client";
import { getXeroConfig } from "@/lib/xero/config";
import { seal } from "@/lib/xero/crypto";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

function same(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Xero sends the operator back here after they approve. Nothing in the URL is
 * trusted on its own: the operator must still be signed in, the `state` must
 * match the cookie set when they left, and the code is only worth anything
 * once Xero itself exchanges it for tokens.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const back = new URL("/admin/xero", request.url);
  const finish = (outcome: string) => {
    back.searchParams.set("xero", outcome);
    const response = NextResponse.redirect(back, { status: 303 });
    response.cookies.set("nt_xero_state", "", { path: "/api/xero", maxAge: 0 });
    return response;
  };

  const gate = await getAdminGateState();
  if (gate.state !== "signed-in") return NextResponse.redirect(new URL("/admin", request.url), { status: 303 });
  const config = getXeroConfig();
  if (!config) return finish("keys");
  if (!isDatabaseConfigured()) return finish("database");

  const expected = (await cookies()).get("nt_xero_state")?.value ?? "";
  const state = url.searchParams.get("state") ?? "";
  if (!expected || !state || !same(expected, state)) return finish("state");
  if (url.searchParams.get("error")) return finish("declined");
  const code = url.searchParams.get("code") ?? "";
  if (!code || code.length > 2000) return finish("declined");

  try {
    const tokens = await exchangeXeroCode(config, code);
    const tenants = await listXeroTenants(config, tokens.accessToken);
    if (tenants.length === 0) return finish("no-organisation");
    const db = getDb();
    const [existing] = await db.select().from(xeroConnection).where(eq(xeroConnection.id, 1)).limit(1);
    // Keep the organisation already chosen if the new approval still covers
    // it. With one organisation there is nothing to choose; with several the
    // operator picks, because posting a client's income into the wrong
    // company's books is not something to guess at.
    const kept = existing?.tenantId ? tenants.find((tenant) => tenant.id === existing.tenantId) : undefined;
    const chosen = kept ?? (tenants.length === 1 ? tenants[0] : undefined);
    const sameBooks = Boolean(chosen && existing?.tenantId === chosen.id);
    const values = {
      tenantId: chosen?.id ?? null,
      tenantName: chosen?.name ?? null,
      tenants,
      accessToken: seal(tokens.accessToken, config.clientSecret),
      refreshToken: seal(tokens.refreshToken, config.clientSecret),
      expiresAt: tokens.expiresAt,
      // Account choices belong to one organisation's chart and mean nothing in another's.
      salesAccountCode: sameBooks ? existing?.salesAccountCode ?? null : null,
      cardAccountId: sameBooks ? existing?.cardAccountId ?? null : null,
      bankAccountId: sameBooks ? existing?.bankAccountId ?? null : null,
      updatedAt: new Date(),
    };
    await db.insert(xeroConnection).values({ id: 1, ...values }).onConflictDoUpdate({ target: xeroConnection.id, set: values });
    return finish("connected");
  } catch (error) {
    console.error("[xero] connecting failed", error);
    if (isMissingSchema(error)) return finish("migration");
    return finish(error instanceof XeroError ? "refused" : "failed");
  }
}
