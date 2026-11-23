import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { azupayClient } from "../src/shared/azupay-client.js";
import {
  normalizePaymentConfig,
  transactionId,
  verifyReceipt,
} from "../src/shared/payment.js";
import { paymentService } from "../src/shared/service.js";

function fixture() {
  const params = {
    AZUPAY_SIGNING_SECRET: "cd".repeat(32),
    AZUPAY_UAT_BOTH_CLIENT_ID: "uat-both",
    AZUPAY_UAT_BOTH_API_KEY: "SECR-test",
    AZUPAY_UAT_BOTH_DISTRIBUTABLE_KEY: "DIST-test",
    AZUPAY_CHECKOUT_HOSTS: "pay-uat.azupay.com.au",
  };
  const config = {
    enabled: true,
    environment: "uat",
    methods: "both",
    expiryMinutes: "30",
    autoInvoice: true,
  };
  const quote = {
    id: 42,
    store_id: 1,
    is_active: true,
    is_virtual: false,
    quote_currency_code: "AUD",
    grand_total: 10.29,
    billing_address: { country_id: "AU" },
    shipping_address: { country_id: "AU" },
  };
  let response;
  const calls = { create: [], get: [], invoice: [], errors: [] };
  const deps = {
    params,
    now: () => 100000,
    getConfig: async () => normalizePaymentConfig(config),
    commerce: {
      storeIdByCode: async (code) => {
        assert.equal(code, "default");
        return 1;
      },
      getQuote: async () => quote,
      pendingOrders: async () => [],
      invoice: async (id) => calls.invoice.push(id),
    },
    azupay: () => ({
      create: async (request) => {
        calls.create.push(request);
        response = {
          PaymentRequest: {
            ...request,
            checkoutUrl: "https://pay-uat.azupay.com.au/v2/checkout/abc",
          },
          PaymentRequestStatus: {
            paymentRequestId: "request+/=",
            status: "WAITING",
          },
        };
        return response;
      },
      get: async (id) => {
        calls.get.push(id);
        return response;
      },
    }),
    logError: (code, info) => calls.errors.push({ code, info }),
  };
  return {
    params,
    config,
    quote,
    calls,
    deps,
    service: paymentService(deps),
    paid: () =>
      Object.assign(response.PaymentRequestStatus, {
        status: "COMPLETE",
        amountReceived: 10.29,
        settledBy: "PayTo",
      }),
    setStatus: (status) => {
      response.PaymentRequestStatus.status = status;
    },
    setReceived: (amount) => {
      response.PaymentRequestStatus.amountReceived = amount;
    },
  };
}
const input = {
  cartId: "maskedcart012345678901234567890123",
  storeCode: "default",
  returnUrl: "https://shop.example/payment-return",
};
const order = {
  payment_method: "azupay",
  quote_id: 42,
  store_id: 1,
  grand_total: 10.29,
  currency: "AUD",
};

describe("end-to-end payment service with Commerce/Azupay boundaries stubbed", () => {
  it("permits reset only for verified expiration with an explicit zero received amount", async () => {
    for (const status of ["WAITING", "EXPIRED", "RETURN_COMPLETE", "UNKNOWN"]) {
      for (const amount of [undefined, null, 0, "0.00", 0.01, 10.29]) {
        const f = fixture();
        const session = await f.service.createSession(input);
        f.setStatus(status);
        f.setReceived(amount);
        const result = await f.service.status(session.receipt);
        assert.equal(
          result.canReset,
          status === "EXPIRED" && [0, "0.00"].includes(amount),
          `${status} with ${amount}`,
        );
        assert.equal(result.paid, false);
      }
    }
    const f = fixture();
    const session = await f.service.createSession(input);
    f.setStatus("EXPIRED");
    f.setReceived("invalid");
    await assert.rejects(f.service.status(session.receipt), {
      code: "INVALID_AMOUNT",
    });
  });
  it("loads scoped configuration while owned-cart binding is still pending, but waits for both before creating payment", async () => {
    const f = fixture();
    const quote = Promise.withResolvers();
    const configuration = Promise.withResolvers();
    const configurationStarted = Promise.withResolvers();
    f.deps.commerce.getQuote = () => quote.promise;
    f.deps.getConfig = (storeId) => {
      assert.equal(storeId, 1);
      configurationStarted.resolve();
      return configuration.promise;
    };
    const session = paymentService(f.deps).createSession(input);
    await configurationStarted.promise;
    assert.equal(f.calls.create.length, 0);
    configuration.resolve(normalizePaymentConfig(f.config));
    await configuration.promise;
    assert.equal(f.calls.create.length, 0);
    quote.resolve(f.quote);
    assert.equal((await session).amount, 10.29);
    assert.equal(f.calls.create.length, 1);
  });
  it("never creates a payment when the parallel store/configuration lookup fails or differs from the verified quote", async () => {
    for (const boundary of [
      "store",
      "configuration",
      "ownership",
      "mismatch",
    ]) {
      const f = fixture();
      const failure = new Error(`${boundary} unavailable`);
      if (boundary === "store")
        f.deps.commerce.storeIdByCode = async () => {
          throw failure;
        };
      if (boundary === "configuration")
        f.deps.getConfig = async () => {
          throw failure;
        };
      if (boundary === "ownership")
        f.deps.commerce.getQuote = async () => {
          throw failure;
        };
      if (boundary === "mismatch") f.quote.store_id = 2;
      await assert.rejects(
        paymentService(f.deps).createSession(input),
        boundary === "mismatch"
          ? { code: "CART_CONTEXT_MISMATCH" }
          : (error) => error === failure,
      );
      assert.equal(f.calls.create.length, 0);
    }
  });
  it("uses the receipt store's scoped sub-account for creation, status and validation without exposing credentials", async () => {
    const f = fixture();
    Object.assign(f.config, {
      AZUPAY_UAT_BOTH_CLIENT_ID: "sub-account",
      AZUPAY_UAT_BOTH_API_KEY: "SECR-sub-account",
      AZUPAY_UAT_BOTH_DISTRIBUTABLE_KEY: "DIST-sub-account",
    });
    const profiles = [];
    const stores = [];
    const originalAzupay = f.deps.azupay;
    f.deps.azupay = (profile) => {
      profiles.push(profile);
      return originalAzupay(profile);
    };
    f.deps.getConfig = async (storeId) => {
      stores.push(storeId);
      return normalizePaymentConfig(f.config);
    };
    const service = paymentService(f.deps);
    const session = await service.createSession(input);
    assert.equal(f.calls.create[0].clientId, "sub-account");
    f.paid();
    // Existing receipts keep their original profile when new-session settings change.
    f.config.methods = "payid";
    assert.equal((await service.status(session.receipt)).paid, true);
    await service.validate({
      ...order,
      payment_additional_information: { azupay_receipt: session.receipt },
    });
    assert.deepEqual(stores, [1, 1, 1]);
    assert.equal(profiles.length, 3);
    for (const profile of profiles) {
      assert.equal(profile.clientId, "sub-account");
      assert.equal(profile.apiKey, "SECR-sub-account");
      assert.equal(profile.distributableKey, "DIST-sub-account");
    }
    assert.doesNotMatch(JSON.stringify(session), /sub-account/);
    assert.doesNotMatch(
      JSON.stringify(verifyReceipt(session.receipt, f.params, { now: 100000 })),
      /sub-account/,
    );
  });
  it("defaults to redirect and selects modal only from trusted scoped configuration", async () => {
    const defaults = fixture();
    assert.equal(
      (
        await defaults.service.createSession({
          ...input,
          checkoutPresentation: "modal",
        })
      ).checkoutPresentation,
      "redirect",
    );
    for (const value of ["modal", ["modal"], "redirect", ["redirect"]]) {
      const f = fixture();
      f.config.checkoutPresentation = value;
      assert.equal(
        (await f.service.createSession(input)).checkoutPresentation,
        Array.isArray(value) ? value[0] : value,
      );
    }
    for (const value of [
      "popup",
      [],
      ["modal", "redirect"],
      [["modal"]],
      true,
    ]) {
      const f = fixture();
      f.config.checkoutPresentation = value;
      await assert.rejects(f.service.createSession(input), {
        code: "INVALID_CHECKOUT_PRESENTATION",
      });
      assert.equal(f.calls.create.length, 0);
    }
  });
  it("uses canonical profile values throughout sessions and receipts after native UI saves", async () => {
    const f = fixture();
    f.config.environment = ["uat"];
    f.config.methods = ["both"];
    const session = await f.service.createSession(input);
    assert.equal(session.environment, "uat");
    assert.equal(session.methods, "both");
    const receipt = verifyReceipt(session.receipt, f.params, { now: 100000 });
    assert.equal(receipt.environment, "uat");
    assert.equal(receipt.methods, "both");
    assert.equal(receipt.transactionId, transactionId(f.quote, "uat", "both"));
    f.paid();
    assert.equal((await f.service.status(session.receipt)).paid, true);
    assert.equal(
      (
        await f.service.validate({
          ...order,
          payment_additional_information: { azupay_receipt: session.receipt },
        })
      ).requestId,
      receipt.requestId,
    );
  });
  it("creates a fixed-amount session from Commerce totals, never browser totals", async () => {
    const f = fixture();
    const session = await f.service.createSession({
      ...input,
      amount: 0.01,
      clientId: "evil",
    });
    assert.equal(session.amount, 10.29);
    assert.equal(session.status, "WAITING");
    assert.equal(session.methods, "both");
    assert.equal(f.calls.create[0].paymentAmount, 10.29);
    assert.equal(f.calls.create[0].clientId, "uat-both");
    assert.equal(f.calls.create[0].multiPayment, false);
    assert.equal(
      f.calls.create[0].paymentExpiryDatetime,
      new Date(1900000).toISOString(),
    );
    assert.equal(
      verifyReceipt(session.receipt, f.params, { now: 100000 }).quoteId,
      42,
    );
    assert.equal(JSON.stringify(session).includes("placeholder"), false);
    assert.equal(
      JSON.stringify(session).includes(f.params.AZUPAY_UAT_BOTH_API_KEY),
      false,
    );
    assert.equal(
      JSON.stringify(session).includes(
        f.params.AZUPAY_UAT_BOTH_DISTRIBUTABLE_KEY,
      ),
      false,
    );
    assert.equal(
      await f.service
        .validate({
          payment_method: "azupay",
          payment_additional_information: null,
        })
        .catch((e) => e.code),
      "MISSING_PAYMENT_INFO",
    );
  });
  it("never creates payments for invalid, foreign, inactive, zero or unconfigured carts", async () => {
    for (const change of [
      { is_active: false },
      { quote_currency_code: "USD" },
      { billing_address: { country_id: "NZ" } },
      { shipping_address: undefined },
      { grand_total: 0 },
    ]) {
      const f = fixture();
      Object.assign(f.quote, change);
      await assert.rejects(f.service.createSession(input));
      assert.equal(f.calls.create.length, 0);
    }
    const f = fixture();
    await assert.rejects(
      f.service.createSession({ ...input, cartId: "../orders" }),
      { code: "INVALID_CART" },
    );
    f.config.enabled = false;
    await assert.rejects(f.service.createSession(input), { code: "DISABLED" });
    assert.equal(f.calls.create.length, 0);
  });
  it("accepts virtual AUD carts without a shipping address", async () => {
    const f = fixture();
    f.quote.is_virtual = true;
    delete f.quote.shipping_address;
    assert.equal((await f.service.createSession(input)).amount, 10.29);
  });
  it("requires settlement and verifies paid sessions after a later admin disable", async () => {
    const f = fixture();
    const session = await f.service.createSession(input);
    assert.deepEqual(await f.service.status(session.receipt), {
      status: "WAITING",
      paid: false,
      canReset: false,
    });
    const checkoutOrder = {
      ...order,
      payment_additional_information: { azupay_receipt: session.receipt },
    };
    await assert.rejects(f.service.validate(checkoutOrder), {
      code: "PAYMENT_NOT_COMPLETE",
    });
    f.paid();
    f.config.enabled = false;
    assert.deepEqual(await f.service.status(session.receipt), {
      status: "COMPLETE",
      paid: true,
      canReset: false,
    });
    const paid = await f.service.validate(checkoutOrder);
    assert.equal(paid.quoteId, 42);
    await assert.rejects(
      f.service.validate({ ...checkoutOrder, quote_id: 43 }),
      { code: "ORDER_MISMATCH" },
    );
  });
  it("reports returns as unpaid and never treats an agreement approval as settlement", async () => {
    const f = fixture();
    const session = await f.service.createSession(input);
    f.setStatus("RETURN_COMPLETE");
    assert.deepEqual(await f.service.status(session.receipt), {
      status: "RETURN_COMPLETE",
      paid: false,
      canReset: false,
    });
  });
  it("offline-invoices only verified complete orders and surfaces partial batch failures", async () => {
    const f = fixture();
    const session = await f.service.createSession(input);
    f.paid();
    const commerceOrder = {
      entity_id: 7,
      quote_id: 42,
      store_id: 1,
      grand_total: 10.29,
      order_currency_code: "AUD",
      total_paid: 0,
      total_invoiced: 0,
      payment: {
        method: "azupay",
        additional_information: { azupay_receipt: session.receipt },
      },
    };
    f.deps.commerce.pendingOrders = async () => [
      commerceOrder,
      { ...commerceOrder, entity_id: 8, quote_id: 43 },
      { ...commerceOrder, entity_id: 9, total_invoiced: 1 },
      { payment: { method: "checkmo" } },
    ];
    const reconciler = paymentService(f.deps);
    const result = await reconciler.reconcile();
    assert.equal(result.invoiced, 1);
    assert.equal(result.inspected, 4);
    assert.deepEqual(f.calls.invoice, [7]);
    assert.deepEqual(result.failures, [
      { orderId: 8, code: "ORDER_MISMATCH" },
      { orderId: 9, code: "MANUAL_RECONCILIATION" },
    ]);
    assert.equal(f.calls.errors.length, 2);
    f.config.autoInvoice = false;
    assert.equal((await reconciler.reconcile()).invoiced, 0);
  });
});

describe("Azupay HTTP contract", () => {
  it("uses raw SECR authorization for creates and DIST authorization for reads", async () => {
    const calls = [];
    const client = azupayClient(
      {
        baseUrl: "https://api-uat.azupay.com.au/v1",
        apiKey: "SECR-test",
        distributableKey: "DIST-test",
      },
      async (url, options) => {
        calls.push({ url, options });
        return { ok: true, json: async () => ({ ok: true }) };
      },
    );
    await client.create({ clientId: "client" });
    await client.get("id+/=");
    assert.equal(
      calls[0].url,
      "https://api-uat.azupay.com.au/v1/paymentRequest",
    );
    assert.equal(calls[0].options.headers.Authorization, "SECR-test");
    assert.equal(calls[0].options.method, "POST");
    assert.deepEqual(JSON.parse(calls[0].options.body), {
      PaymentRequest: { clientId: "client" },
    });
    assert.equal(
      calls[1].url,
      "https://api-uat.azupay.com.au/v1/paymentRequest?id=id%2B%2F%3D",
    );
    assert.equal(calls[1].options.headers.Authorization, "DIST-test");
    for (const call of calls) assert.equal(call.options.redirect, "error");
  });
  it("surfaces network, HTTP and invalid JSON without echoing provider bodies", async () => {
    const profile = {
      baseUrl: "https://api-uat.azupay.com.au/v1",
      apiKey: "SECR-test",
      distributableKey: "DIST-test",
    };
    await assert.rejects(
      azupayClient(profile, async () => {
        throw new Error("credential");
      }).get("x"),
      { code: "AZUPAY_UNAVAILABLE" },
    );
    await assert.rejects(
      azupayClient(profile, async () => ({ ok: false, status: 401 })).get("x"),
      { code: "AZUPAY_API_ERROR" },
    );
    await assert.rejects(
      azupayClient(profile, async () => ({
        ok: true,
        json: async () => {
          throw new Error("secret");
        },
      })).get("x"),
      { code: "AZUPAY_INVALID_RESPONSE" },
    );
  });
  it("classifies documented Azupay validation failures without exposing provider details", async () => {
    const profile = {
      baseUrl: "https://api-uat.azupay.com.au/v1",
      apiKey: "SECR-test",
      distributableKey: "DIST-test",
    };
    for (const [reason, code] of [
      [
        "ClientId mismatch. Expecting: 'private-client-id'",
        "AZUPAY_CLIENT_MISMATCH",
      ],
      [
        "The paymentAmount cannot exceed the configured maximum amount. Please contact our Help Desk.",
        "AZUPAY_AMOUNT_LIMIT",
      ],
      [
        'object has missing required properties (["paymentAmount"])',
        "AZUPAY_INVALID_REQUEST",
      ],
      ["Unknown rejection including private-client-id", "AZUPAY_API_ERROR"],
    ]) {
      for (const body of [
        { message: reason },
        {
          message: "Bad request",
          details: { failureCode: "ERR0.03", failureReason: reason },
        },
      ]) {
        const client = azupayClient(profile, async () =>
          Response.json(body, { status: 400 }),
        );
        await assert.rejects(client.create({}), (error) => {
          assert.equal(error.code, code);
          assert.equal(error.status, 502);
          assert.doesNotMatch(error.message, /private-client-id|ERR0\.03/);
          return true;
        });
      }
    }
    await assert.rejects(
      azupayClient(
        profile,
        async () =>
          new Response("<html>private-client-id</html>", { status: 400 }),
      ).create({}),
      { code: "AZUPAY_API_ERROR" },
    );
  });
});
