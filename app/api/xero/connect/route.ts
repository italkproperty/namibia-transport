import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";

import { getAdminGateState } from "@/lib/admin/auth";
import { getXeroConfig } from "@/lib/xero/config";

export const dynamic = "force-dynamic";

/**
 * Start linking Xero: send the signed-in operator to Xero's own approval
 * page. The `state` value comes back with them and is checked against a
 * cookie, so an approval can only be finished by the browser that began it.
 */
export async function GET(request: Request) {
  const back = new URL("/admin/xero", request.url);
  const gate = await getAdminGateState();
  if (gate.state !== "signed-in") return NextResponse.redirect(new URL("/admin", request.url), { status: 303 });
  const config = getXeroConfig();
  if (!config) {
    back.searchParams.set("xero", "keys");
    return NextResponse.redirect(back, { status: 303 });
  }
  const state = randomBytes(24).toString("base64url");
  const target = new URL(config.authorizeUrl);
  target.searchParams.set("response_type", "code");
  target.searchParams.set("client_id", config.clientId);
  target.searchParams.set("redirect_uri", config.redirectUri);
  target.searchParams.set("scope", config.scopes);
  target.searchParams.set("state", state);
  const response = NextResponse.redirect(target, { status: 303 });
  response.cookies.set("nt_xero_state", state, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/api/xero",
    maxAge: 600,
  });
  return response;
}
