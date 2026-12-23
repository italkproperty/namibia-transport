/**
 * Which emails belong to a business account.
 *
 * An agency writes from several people at one domain, so an account can claim
 * a whole domain. A domain shared by strangers (gmail.com, an internet
 * provider's) may never be claimed: one agency on Gmail would otherwise
 * collect every Gmail traveller's bookings as its own. Such an account
 * matches its one contact address and nothing else.
 */

export type AccountIdentity = { email: string | null; emailDomain: string | null };

const SHARED_DOMAINS = new Set([
  "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com",
  "yahoo.com", "yahoo.co.uk", "yahoo.de", "yahoo.fr", "icloud.com", "me.com", "mac.com",
  "aol.com", "proton.me", "protonmail.com", "gmx.de", "gmx.net", "gmx.com", "web.de",
  "t-online.de", "mail.com", "zoho.com", "yandex.com", "qq.com", "163.com",
  "iway.na", "mweb.com.na", "afol.com.na", "africaonline.com.na", "namibnet.com",
  "telecom.na", "mtc.com.na", "mweb.co.za", "telkomsa.net", "vodamail.co.za",
]);

export function isSharedDomain(domain: string): boolean {
  return SHARED_DOMAINS.has(domain.trim().toLowerCase());
}

export function domainOf(email: string | null | undefined): string | null {
  const domain = (email ?? "").trim().toLowerCase().split("@")[1];
  return domain && domain.includes(".") ? domain : null;
}

export function accountMatches(account: AccountIdentity, email: string | null | undefined): boolean {
  const address = (email ?? "").trim().toLowerCase();
  if (!address) return false;
  if (account.email && account.email.trim().toLowerCase() === address) return true;
  const domain = account.emailDomain?.trim().toLowerCase();
  return Boolean(domain) && !isSharedDomain(domain!) && domainOf(address) === domain;
}

export const ACCOUNT_KINDS = [
  { value: "tour_operator", label: "Tour operator" },
  { value: "travel_agency", label: "Travel agency or concierge" },
  { value: "company", label: "Company (staff or crew)" },
  { value: "lodge", label: "Lodge or hotel" },
  { value: "other", label: "Other" },
] as const;

export type AccountInput = {
  name: string;
  kind: string;
  contactName: string | null;
  email: string | null;
  emailDomain: string | null;
  whatsapp: string | null;
  discountPercent: string | null;
  terms: string | null;
  notes: string | null;
};

export type ParsedAccount = { ok: true; value: AccountInput } | { ok: false; message: string };

/** Read and check the account form. Pure, so the rules are testable. */
export function parseAccountForm(read: (key: string) => string): ParsedAccount {
  const text = (key: string, max: number) => read(key).trim().slice(0, max) || null;
  const name = text("name", 160);
  if (!name || name.length < 2) return { ok: false, message: "Give the business its name." };

  const kind = ACCOUNT_KINDS.some((item) => item.value === read("kind")) ? read("kind") : "other";

  const email = text("email", 200)?.toLowerCase() ?? null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, message: "That email address is not complete." };

  let emailDomain = text("emailDomain", 120)?.toLowerCase().replace(/^@/, "") ?? null;
  if (emailDomain && !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(emailDomain)) {
    return { ok: false, message: "The email domain should look like example.com, with no @ and no spaces." };
  }
  if (emailDomain && isSharedDomain(emailDomain)) {
    return {
      ok: false,
      message: `${emailDomain} is shared by many unrelated people, so it cannot identify one business. Leave the domain empty; the account will match its contact email only.`,
    };
  }
  // Their own domain, taken from the contact address when it was not typed.
  if (!emailDomain && email) {
    const own = domainOf(email);
    if (own && !isSharedDomain(own)) emailDomain = own;
  }
  if (!email && !emailDomain && !text("whatsapp", 40)) {
    return { ok: false, message: "Add a contact email, an email domain or a WhatsApp number, so the account can be reached and recognised." };
  }

  const rawDiscount = read("discountPercent").trim().replace("%", "").replace(",", ".");
  let discountPercent: string | null = null;
  if (rawDiscount) {
    const value = Number(rawDiscount);
    if (!Number.isFinite(value) || value < 0 || value > 50) {
      return { ok: false, message: "The agreed discount is a percentage from 0 to 50, or left empty." };
    }
    discountPercent = value === 0 ? null : value.toFixed(2);
  }

  return {
    ok: true,
    value: {
      name,
      kind,
      contactName: text("contactName", 160),
      email,
      emailDomain,
      whatsapp: text("whatsapp", 40),
      discountPercent,
      terms: text("terms", 300),
      notes: text("notes", 1000),
    },
  };
}
