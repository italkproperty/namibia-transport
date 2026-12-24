/**
 * Card payment when PayToday's script cannot be downloaded.
 *
 * On 23 December 2026 the script's host answered 409 and every card payment
 * failed. The fallback calls PayToday's three endpoints directly; this drives
 * the real provider against a stand-in that refuses the script exactly as the
 * host did and answers the endpoints in PayToday's JWT envelope.
 *
 * It proves our side of the conversation: what we send and how we read the
 * answer. It cannot prove PayToday's side. There is no sandbox.
 */
import { createServer } from "node:http";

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

const jwt = (payload: unknown) =>
  `x.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.y`;

type Call = { method: string; url: string; auth: string | undefined; body: Record<string, unknown> | null };

async function main() {
  const calls: Call[] = [];
  let lookup: unknown = { data: { intent: { payment_token: "tok-123", amount: "4400.00", invoice_number: "NT-TEST01", transaction_status: "success" } } };
  let refuseAuth = false;

  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      const url = req.url ?? "";
      if (url.includes("sdk.js")) {
        res.writeHead(409, { "content-type": "application/xml" });
        res.end("<Error><Code>PublicAccessNotPermitted</Code></Error>");
        return;
      }
      calls.push({ method: req.method ?? "", url, auth: req.headers.authorization, body: raw ? JSON.parse(raw) : null });
      const send = (status: number, payload: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify({ token: jwt(payload) }));
      };
      if (url === "/web/configuration/intent/") {
        if (refuseAuth) return send(403, { data: { status: "unauthorized" } });
        return send(200, { data: { authorization: { access_token: "access-abc" } } });
      }
      if (url === "/web/create/payment/intent/") {
        return send(200, { data: { payment_url: "https://pay.example.test/p/tok-123", payment_token: "tok-123" } });
      }
      if (url.startsWith("/web/payment/lookup/")) return send(200, lookup);
      res.writeHead(404);
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(39990, "127.0.0.1", resolve));

  process.env.PAYTODAY_SHOP_KEY = "shop-key";
  process.env.PAYTODAY_SHOP_HANDLE = "shop-handle";
  process.env.PAYTODAY_PRIVATE_KEY = "private-key";
  process.env.PAYTODAY_SDK_URL = "http://127.0.0.1:39990/sdk.js";
  process.env.PAYTODAY_API_URL = "http://127.0.0.1:39990";
  delete process.env.PAYTODAY_HEADER_VARIANT;

  const { PayTodayPaymentProvider } = await import("@/lib/payments/paytoday/provider");
  const provider = new PayTodayPaymentProvider();
  const quiet = console.error;
  console.error = () => {};

  try {
    console.log("\nstarting a card payment with the script refused");
    const intent = await provider.createPayment({
      bookingId: "00000000-0000-0000-0000-000000000001",
      bookingRef: "NT-TEST01",
      amount: "4400.00",
      currency: "NAD",
      customer: { fullName: "Test Traveller", email: "traveller@example.test", whatsapp: "+264 81 000 0000" },
      description: "Windhoek to Swakopmund",
      returnUrl: "https://example.test/return",
    });
    const [auth, create] = calls;
    check("THE RULE: the payment starts although the script answered 409", intent.redirectUrl === "https://pay.example.test/p/tok-123");
    check("the token PayToday calls payment_token is kept for reconciling", intent.providerReference === "tok-123");
    check("it authenticates with the shop handle and key", auth?.url === "/web/configuration/intent/" && auth.body?.handle === "shop-handle" && auth.body?.key === "shop-key");
    check("THE RULE: the private key is never sent", !JSON.stringify(calls).includes("private-key"));
    check("the payment carries the access token", create?.auth === "Bearer access-abc");
    check(
      "and the fields PayToday's own plugin sends",
      create?.body?.amount === 4400 &&
        create.body.invoice_number === "NT-TEST01" &&
        create.body.user_first_name === "Test" &&
        create.body.user_last_name === "Traveller" &&
        create.body.user_email === "traveller@example.test" &&
        create.body.user_phone_number === "264810000000" &&
        create.body.return_url === "https://example.test/return" &&
        create.body.handle === "shop-handle" &&
        create.body.v === "12.12.2024",
      JSON.stringify(create?.body),
    );

    console.log("\nreading a payment back");
    const paid = await provider.getPayment("tok-123");
    check("a successful payment reads as paid, with its amount", paid?.status === "paid" && paid.amount === "4400.00");
    check("the lookup names the token in its path", calls.some((c) => c.method === "GET" && c.url === "/web/payment/lookup/tok-123/"));

    lookup = { data: { payment_token: "tok-123", amount: "4400.00", transaction_status: "pending" } };
    const flat = await provider.getPayment("tok-123");
    check("an answer without an `intent` wrapper is still read", flat?.status === "pending" && flat.amount === "4400.00");

    lookup = { status: "success", data: { payment_token: "tok-123", amount: "4400.00", status: "success" } };
    const vague = await provider.getPayment("tok-123");
    check(
      "THE RULE: a bare `status: success` with no transaction_status is not money received",
      vague?.status === "pending",
      String(vague?.status),
    );

    lookup = { data: { error: "not found" } };
    const missing = await provider.getPayment("tok-123");
    check("an answer about nothing is never paid", missing?.status !== "paid");

    console.log("\nrefused credentials");
    const sdk = await import("@/lib/payments/paytoday/sdk");
    (globalThis as unknown as { __payTodaySession?: unknown }).__payTodaySession = undefined;
    refuseAuth = true;
    let message = "";
    await sdk.getPayTodaySdk().catch((error: Error) => (message = error.message));
    check("a refusal is reported as one, not as a payment", /rejected the credentials/.test(message), message);
  } finally {
    console.error = quiet;
    server.close();
  }
}

main()
  .catch((error) => {
    failed += 1;
    console.log(`  FAIL crashed — ${error instanceof Error ? error.stack : error}`);
  })
  .finally(() => {
    console.log(`\n${passed} passed, ${failed} failed`);
    process.exit(failed > 0 ? 1 : 0);
  });
