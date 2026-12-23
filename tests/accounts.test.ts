/**
 * Business accounts.
 *
 * An account is recognised by email, so the rule that matters most is the
 * one that stops it recognising too much: a domain shared by strangers must
 * never identify one business.
 */
import { eq } from "drizzle-orm";

import { accountMatches, isSharedDomain, parseAccountForm } from "@/lib/accounts/match";

let passed = 0;
let failed = 0;
function check(name: string, condition: boolean, detail = "") {
  if (condition) {
    passed += 1;
    console.log(`  ok   ${name}`);
  } else {
    failed += 1;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

console.log("\nrecognising a business by its email");
const agency = { email: "ops@exampletours.test", emailDomain: "exampletours.test" };
check("its contact address matches", accountMatches(agency, "ops@exampletours.test"));
check("so does a colleague at the same domain", accountMatches(agency, "Anna@ExampleTours.test"));
check("another business does not", !accountMatches(agency, "ops@othertours.test"));
check("no address matches nothing", !accountMatches(agency, null) && !accountMatches(agency, ""));
const onGmail = { email: "smallagency@gmail.com", emailDomain: "gmail.com" };
check("an agency on Gmail matches its own address", accountMatches(onGmail, "smallagency@gmail.com"));
check(
  "THE RULE: and never every other Gmail user, even if the domain was stored",
  !accountMatches(onGmail, "a.traveller@gmail.com"),
);
check("gmail.com and a Namibian provider are shared domains", isSharedDomain("gmail.com") && isSharedDomain("iway.na"));

console.log("\nthe account form");
const form = (values: Record<string, string>) => parseAccountForm((key) => values[key] ?? "");
check("a business needs a name", !form({ email: "a@exampletours.test" }).ok);
check("and some way to reach or recognise it", !form({ name: "Example Tours" }).ok);
{
  const parsed = form({ name: " Example Tours ", kind: "tour_operator", email: "Ops@ExampleTours.test", discountPercent: "10%" });
  check("a good form is accepted and tidied", parsed.ok && parsed.value.name === "Example Tours" && parsed.value.email === "ops@exampletours.test");
  check("its own domain is taken from the contact email", parsed.ok && parsed.value.emailDomain === "exampletours.test");
  check("the discount is stored as a decimal string", parsed.ok && parsed.value.discountPercent === "10.00");
}
{
  const parsed = form({ name: "Small Agency", email: "smallagency@gmail.com" });
  check("THE RULE: a Gmail contact does not become a Gmail-wide account", parsed.ok && parsed.value.emailDomain === null);
  check("and typing gmail.com as the domain is refused with the reason", !form({ name: "Small Agency", emailDomain: "gmail.com" }).ok);
}
check("a discount above 50% is refused", !form({ name: "X Tours", email: "a@x.test", discountPercent: "80" }).ok);
check("a discount of nothing is no discount", (() => { const p = form({ name: "X Tours", email: "a@x.test", discountPercent: "0" }); return p.ok && p.value.discountPercent === null; })());
check("a half-typed email is refused", !form({ name: "X Tours", email: "a@x" }).ok);
check("an unknown kind is filed as other", (() => { const p = form({ name: "X Tours", email: "a@x.test", kind: "spaceship" }); return p.ok && p.value.kind === "other"; })());

async function withDatabase() {
  if (!process.env.DATABASE_URL) {
    console.log("\n  -- the row checks are skipped, no DATABASE_URL");
    return;
  }
  const { getDb } = await import("@/db");
  const { bookings, businessAccounts, customers, payments } = await import("@/db/schema");
  const { listAccountOptions, listAccountsWithActivity } = await import("@/lib/accounts/queries");
  const db = getDb();
  const tag = `acct${Date.now()}`;
  const domain = `${tag}.test`;
  const [account] = await db
    .insert(businessAccounts)
    .values({ name: `Example Tours ${tag}`, kind: "tour_operator", email: `ops@${domain}`, emailDomain: domain, discountPercent: "10.00" })
    .returning();
  const [customer] = await db
    .insert(customers)
    .values({ fullName: "Guest Of The Agency", email: `anna@${domain}`, customerType: "tourist" })
    .returning();
  const [stranger] = await db
    .insert(customers)
    .values({ fullName: "Somebody Else", email: `someone@other-${domain}`, customerType: "tourist" })
    .returning();
  const made: string[] = [];
  const book = async (customerId: string, ref: string, groupRef: string | null, price: string) => {
    const [row] = await db
      .insert(bookings)
      .values({ ref, groupRef, customerId, pickupLabel: "Windhoek", dropoffLabel: "Swakopmund", scheduledAt: new Date(Date.now() + 20 * 86_400_000), customerPrice: price, driverPayout: "1.00", contribution: "1.00", status: "pending_payment" })
      .returning();
    made.push(row.id);
    return row;
  };
  try {
    console.log("\nwhat an account has brought in");
    const stem = tag.slice(-5).toUpperCase();
    const legA = await book(customer.id, `NT-${stem}A`, `NTG-${stem}`, "4400.00");
    await book(customer.id, `NT-${stem}B`, `NTG-${stem}`, "1100.00");
    await book(stranger.id, `NT-${stem}C`, null, "9999.00");
    await db.insert(payments).values({ bookingId: legA.id, provider: "bank_transfer", status: "paid", amount: "4400.00" });

    const list = await listAccountsWithActivity();
    const mine = list.ok ? list.rows.find((row) => row.id === account.id) : undefined;
    check("the account is listed with its activity", Boolean(mine) && list.ok && list.activityLoaded);
    check("a trip of two drives is one open quote", mine?.activity.openQuotes === 1, String(mine?.activity.openQuotes));
    check("THE RULE: valued at the whole trip, a colleague's booking included", mine?.activity.openValue === 5500, String(mine?.activity.openValue));
    check("paid money is read from the payments table", mine?.activity.paidValue === 4400, String(mine?.activity.paidValue));
    check("THE RULE: a stranger's booking is not theirs", mine?.activity.openValue !== 15499 && mine?.activity.openQuotes === 1);
    const options = await listAccountOptions();
    check("an active account is offered in the quote tools", options.some((item) => item.id === account.id));
    await db.update(businessAccounts).set({ isActive: false }).where(eq(businessAccounts.id, account.id));
    check("and one that is switched off is not", !(await listAccountOptions()).some((item) => item.id === account.id));
  } finally {
    for (const id of made) {
      await db.delete(payments).where(eq(payments.bookingId, id));
      await db.delete(bookings).where(eq(bookings.id, id));
    }
    await db.delete(customers).where(eq(customers.id, customer.id));
    await db.delete(customers).where(eq(customers.id, stranger.id));
    await db.delete(businessAccounts).where(eq(businessAccounts.id, account.id));
  }
}

withDatabase()
  .catch((error) => {
    failed += 1;
    console.log(`  FAIL the row checks crashed — ${error instanceof Error ? error.message : error}`);
  })
  .finally(() => {
    console.log(`\n${passed} passed, ${failed} failed`);
    process.exit(failed > 0 ? 1 : 0);
  });
