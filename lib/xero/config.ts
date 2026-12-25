import "server-only";

import { SITE } from "@/lib/site";

/**
 * The Xero app's two keys, from the Xero developer portal. Server-only, like
 * every other key here: this repository is public and these open the books.
 *
 * The endpoints are Xero's own, read from the OpenAPI description Xero
 * publishes (XeroAPI/Xero-OpenAPI, v21.0.0). They can be pointed elsewhere so
 * the tests can stand in for Xero; nothing in production sets those.
 */
export type XeroConfig = {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  scopes: string;
  authorizeUrl: string;
  tokenUrl: string;
  apiUrl: string;
};

/**
 * What the link needs and no more: write invoices and payments, read and
 * create contacts, read the chart of accounts, and keep working while nobody
 * is signed in. Overridable because Xero has been renaming scopes for newer
 * apps and its developer pages could not be read when this was written; if
 * Xero refuses these with `invalid_scope`, set XERO_SCOPES and nothing else
 * has to change.
 */
const DEFAULT_SCOPES = "offline_access accounting.transactions accounting.contacts accounting.settings.read";

export function getXeroConfig(): XeroConfig | null {
  const clientId = process.env.XERO_CLIENT_ID?.trim();
  const clientSecret = process.env.XERO_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return null;
  const strip = (value: string) => value.replace(/\/+$/, "");
  return {
    clientId,
    clientSecret,
    redirectUri: process.env.XERO_REDIRECT_URI?.trim() || `${strip(SITE.url)}/api/xero/callback`,
    scopes: process.env.XERO_SCOPES?.trim() || DEFAULT_SCOPES,
    authorizeUrl: process.env.XERO_AUTHORIZE_URL?.trim() || "https://login.xero.com/identity/connect/authorize",
    tokenUrl: process.env.XERO_TOKEN_URL?.trim() || "https://identity.xero.com/connect/token",
    apiUrl: strip(process.env.XERO_API_URL?.trim() || "https://api.xero.com"),
  };
}

export function xeroRedirectUri(): string {
  return process.env.XERO_REDIRECT_URI?.trim() || `${SITE.url.replace(/\/+$/, "")}/api/xero/callback`;
}
