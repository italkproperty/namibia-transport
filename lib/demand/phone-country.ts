/**
 * Which country an enquiry came from, read from the phone number.
 *
 * Only a number written in international form is trusted: a leading "+" or
 * "00" followed by a dial code. A bare run of digits is not guessed at — the
 * same ten digits are a Toronto mobile and a Namibian landline with the zero
 * dropped — with one exception: a number in Namibia's own local format
 * (0 then 8 or 6, nine or ten digits) is Namibian, because that is how every
 * local caller writes theirs.
 *
 * Where there is no usable number, the sender's email domain may name a
 * country (".de", ".co.za"). That is a weaker signal — it says where the
 * mailbox is registered — so it is recorded as a different basis and shown
 * as one, never merged silently into the phone figures.
 */

export type CountryBasis = "phone" | "email_domain";
export type CountryGuess = { country: string; basis: CountryBasis } | null;

/** Dial code → ISO country. The longest matching code wins. */
const DIAL_CODES: Record<string, string> = {
  "264": "NA", "27": "ZA", "267": "BW", "260": "ZM", "263": "ZW", "244": "AO", "258": "MZ",
  "254": "KE", "255": "TZ", "256": "UG", "234": "NG", "233": "GH", "20": "EG", "212": "MA",
  "251": "ET", "250": "RW", "265": "MW", "266": "LS", "268": "SZ", "230": "MU", "248": "SC",
  "49": "DE", "44": "GB", "33": "FR", "39": "IT", "34": "ES", "351": "PT", "31": "NL",
  "32": "BE", "41": "CH", "43": "AT", "45": "DK", "46": "SE", "47": "NO", "358": "FI",
  "353": "IE", "48": "PL", "420": "CZ", "36": "HU", "30": "GR", "40": "RO", "352": "LU",
  "354": "IS", "372": "EE", "371": "LV", "370": "LT", "421": "SK", "386": "SI", "385": "HR",
  "359": "BG", "381": "RS", "380": "UA", "7": "RU", "90": "TR", "972": "IL", "971": "AE",
  "966": "SA", "974": "QA", "965": "KW", "973": "BH", "968": "OM", "962": "JO", "961": "LB",
  "91": "IN", "92": "PK", "880": "BD", "94": "LK", "86": "CN", "852": "HK", "886": "TW",
  "81": "JP", "82": "KR", "65": "SG", "60": "MY", "66": "TH", "84": "VN", "62": "ID",
  "63": "PH", "61": "AU", "64": "NZ", "55": "BR", "54": "AR", "56": "CL", "57": "CO",
  "51": "PE", "52": "MX", "598": "UY", "593": "EC",
};

/** Canadian area codes: "+1" alone cannot tell Toronto from New York. */
const CANADA_AREA_CODES = new Set([
  "204", "226", "236", "249", "250", "263", "289", "306", "343", "354", "365", "367", "368",
  "382", "403", "416", "418", "428", "431", "437", "438", "450", "468", "474", "506", "514",
  "519", "548", "579", "581", "584", "587", "604", "613", "639", "647", "672", "683", "705",
  "709", "742", "753", "778", "780", "782", "807", "819", "825", "867", "873", "879", "902",
  "905",
]);

export function countryFromPhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) return null;

  let international: string | null = null;
  if (trimmed.startsWith("+")) international = digits;
  else if (digits.startsWith("00")) international = digits.slice(2);
  else if (/^0[68]\d{7,8}$/.test(digits)) return "NA";
  if (!international) return null;

  if (international.startsWith("1")) {
    if (international.length !== 11) return null;
    return CANADA_AREA_CODES.has(international.slice(1, 4)) ? "CA" : "US";
  }
  for (const length of [3, 2, 1]) {
    const country = DIAL_CODES[international.slice(0, length)];
    if (country) return country;
  }
  return null;
}

/** Email endings that name a country. Generic ones (.com, .org) name none. */
const EMAIL_SUFFIX: Record<string, string> = {
  na: "NA", "com.na": "NA", za: "ZA", "co.za": "ZA", bw: "BW", "co.bw": "BW", zm: "ZM",
  zw: "ZW", de: "DE", uk: "GB", "co.uk": "GB", fr: "FR", it: "IT", es: "ES", pt: "PT",
  nl: "NL", be: "BE", ch: "CH", at: "AT", dk: "DK", se: "SE", no: "NO", fi: "FI", ie: "IE",
  pl: "PL", cz: "CZ", ca: "CA", us: "US", au: "AU", "com.au": "AU", nz: "NZ", "co.nz": "NZ",
  in: "IN", "co.in": "IN", cn: "CN", jp: "JP", "co.jp": "JP", kr: "KR", sg: "SG", br: "BR",
  "com.br": "BR", il: "IL", "co.il": "IL", ae: "AE", ke: "KE", "co.ke": "KE", ru: "RU",
};

export function countryFromEmail(email: string | null | undefined): string | null {
  const domain = (email ?? "").trim().toLowerCase().split("@")[1];
  if (!domain) return null;
  const parts = domain.split(".");
  return EMAIL_SUFFIX[parts.slice(-2).join(".")] ?? EMAIL_SUFFIX[parts.slice(-1)[0]] ?? null;
}

export function guessCountry(phone: string | null | undefined, email: string | null | undefined): CountryGuess {
  const byPhone = countryFromPhone(phone);
  if (byPhone) return { country: byPhone, basis: "phone" };
  const byEmail = countryFromEmail(email);
  return byEmail ? { country: byEmail, basis: "email_domain" } : null;
}

const REGION_NAMES = new Intl.DisplayNames(["en"], { type: "region" });

export function countryName(code: string): string {
  try {
    return REGION_NAMES.of(code) ?? code;
  } catch {
    return code;
  }
}
