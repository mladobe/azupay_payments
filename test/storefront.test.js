import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mountAzupay } from "../storefront/azupay.js";
import { hostedCheckout } from "../storefront/flow.js";

class Element {
  children = [];
  listeners = {};
  textContent = "";
  setAttribute() {}
  append(...children) {
    this.children.push(...children);
  }
  replaceChildren(...children) {
    this.children = children;
  }
  addEventListener(event, handler) {
    this.listeners[event] = handler;
  }
  removeEventListener(event) {
    delete this.listeners[event];
  }
  remove() {}
}

function fixture(t, { returning = false, saved = null } = {}) {
  const originalElement = globalThis.HTMLElement;
  const originalDocument = globalThis.document;
  globalThis.HTMLElement = Element;
  globalThis.document = { createElement: () => new Element() };
  t.after(() => {
    globalThis.HTMLElement = originalElement;
    globalThis.document = originalDocument;
  });
  let stored = saved ? JSON.stringify(saved) : null;
  const storage = {
    getItem: () => stored,
    setItem: (_key, value) => {
      stored = value;
    },
    removeItem: () => {
      stored = null;
    },
  };
  const redirects = [];
  const requests = [];
  const errors = [];
  const completions = [];
  const orders = [];
  const container = new Element();
  const options = {
    container,
    actionBaseUrl: "https://runtime.example/api/v1/web/azupay",
    cartId: "masked",
    returnUrl: "https://shop.example/azupay-return",
    storage,
    location: {
      origin: "https://shop.example",
      pathname: returning ? "/azupay-return" : "/checkout",
      assign: (url) => redirects.push(url),
    },
    completePayment: async (method) => {
      completions.push(method);
      return { number: "10001" };
    },
    onOrderPlaced: (order) => orders.push(order),
    onError: (error) => errors.push(error),
    fetcher: async (url, config) => {
      requests.push({ url, body: JSON.parse(config.body) });
      return {
        ok: true,
        json: async () =>
          url.endsWith("/create-session")
            ? { receipt: "signed", checkoutUrl: "https://pay.example/checkout" }
            : { status: "WAITING", paid: false },
      };
    },
  };
  return {
    options,
    container,
    redirects,
    requests,
    errors,
    completions,
    orders,
    saved: () => stored,
    click: async () => container.children[0].children[1].listeners.click(),
    message: () => container.children[0].children[0].textContent,
  };
}

describe("hosted checkout browser adapter (DOM/storage boundary stubs)", () => {
  it("requires confirmation and a fresh server check before clearing only an old expired session", async (t) => {
    const f = fixture(t, {
      saved: { cartId: "old-cart", receipt: "old-signed" },
    });
    let canReset = true;
    const checks = [];
    const recovery = hostedCheckout({
      ...f.options,
      fetcher: async (url, options) => {
        checks.push({ url, body: JSON.parse(options.body) });
        return {
          ok: true,
          json: async () => ({ status: "EXPIRED", paid: false, canReset }),
        };
      },
    });
    await assert.rejects(recovery.resetExpiredPayment(), /Confirm/);
    assert.equal(checks.length, 0);
    assert.equal((await recovery.checkSavedPayment()).canReset, true);
    canReset = false;
    await assert.rejects(
      recovery.resetExpiredPayment({ confirmed: true }),
      /not confirmed/,
    );
    assert.ok(f.saved());
    canReset = true;
    assert.deepEqual(await recovery.resetExpiredPayment({ confirmed: true }), {
      status: "RESET",
    });
    assert.equal(f.saved(), null);
    assert.equal(checks.length, 3);
    assert.ok(
      checks.every(
        ({ url, body }) =>
          url.endsWith("/payment-status") && body.receipt === "old-signed",
      ),
    );
    assert.equal(f.completions.length, 0);
    assert.equal(f.redirects.length, 0);
    assert.equal(recovery.hasSession(), false);
  });
  it("keeps paid, pending, inconsistent and legacy status responses blocked", async (t) => {
    const f = fixture(t, {
      saved: { cartId: "old-cart", receipt: "old-signed" },
    });
    for (const status of [
      { status: "COMPLETE", paid: true, canReset: true },
      { status: "WAITING", paid: false, canReset: true },
      { status: "EXPIRED", paid: true, canReset: true },
      { status: "EXPIRED", paid: false },
      { status: "UNKNOWN", paid: false },
    ]) {
      const before = f.saved();
      const flow = hostedCheckout({
        ...f.options,
        fetcher: async () => ({ ok: true, json: async () => status }),
      });
      await assert.rejects(
        flow.resetExpiredPayment({ confirmed: true }),
        /not confirmed/,
      );
      assert.equal(f.saved(), before);
      assert.equal(f.completions.length, 0);
    }
  });
  it("does not clear a changed session, unverifiable payment or the current cart's session", async (t) => {
    const f = fixture(t);
    for (const boundary of ["changed", "unavailable", "current", "storage"]) {
      f.options.storage.setItem(
        "azupay-checkout-v1",
        JSON.stringify({
          cartId: boundary === "current" ? "masked" : "old-cart",
          receipt: "old-signed",
        }),
      );
      const before = f.saved();
      const flow = hostedCheckout({
        ...f.options,
        fetcher: async () => {
          if (boundary === "unavailable")
            throw new Error("Verification unavailable");
          if (boundary === "changed")
            f.options.storage.setItem(
              "azupay-checkout-v1",
              JSON.stringify({
                cartId: "third-cart",
                receipt: "other-signed",
              }),
            );
          return {
            ok: true,
            json: async () => ({
              status: "EXPIRED",
              paid: false,
              canReset: true,
            }),
          };
        },
      });
      if (boundary === "storage")
        f.options.storage.removeItem = () => {
          throw new Error("Storage unavailable");
        };
      await assert.rejects(flow.resetExpiredPayment({ confirmed: true }));
      assert.ok(f.saved());
      if (boundary === "changed")
        assert.equal(JSON.parse(f.saved()).receipt, "other-signed");
      else assert.equal(f.saved(), before);
      assert.equal(f.completions.length, 0);
    }
  });
  for (const checkoutPresentation of ["modal", "redirect"]) {
    it(`reports expired ${checkoutPresentation} payments and retains the receipt across retries`, async (t) => {
      const f = fixture(t, {
        saved: {
          cartId: "masked",
          receipt: "signed",
          checkoutUrl: "https://pay.example/checkout",
          checkoutPresentation,
        },
      });
      const saved = f.saved();
      f.options.fetcher = async (url) => {
        f.requests.push({ url });
        return {
          ok: true,
          json: async () => ({ status: "EXPIRED", paid: false }),
        };
      };
      f.options.presentCheckout = async ({ checkPayment }) => ({
        paid: await checkPayment(),
        redirected: false,
      });
      mountAzupay(f.options);
      await f.click();
      assert.match(f.message(), /request has expired/);
      assert.equal(f.errors[0].code, "PAYMENT_REQUEST_EXPIRED");
      await f.click();
      assert.equal(f.requests.length, 2);
      assert.ok(f.requests.every(({ url }) => url.endsWith("/payment-status")));
      assert.equal(f.saved(), saved);
      assert.equal(f.completions.length, 0);
      assert.equal(f.redirects.length, 0);
    });
  }
  it("opens a resumed iframe before verification resolves, ignoring persisted WAITING status", async (t) => {
    const f = fixture(t, {
      saved: {
        cartId: "masked",
        receipt: "signed",
        checkoutUrl: "https://pay.example/checkout",
        checkoutPresentation: "modal",
        status: "WAITING",
      },
    });
    const verification = Promise.withResolvers();
    const opened = Promise.withResolvers();
    f.options.fetcher = async (url, options) => {
      f.requests.push({ url, signal: options.signal });
      return verification.promise;
    };
    f.options.presentCheckout = async ({ verifyOnOpen, checkPayment }) => {
      assert.equal(verifyOnOpen, true);
      opened.resolve();
      return { paid: await checkPayment(), redirected: false };
    };
    mountAzupay(f.options);
    const run = f.click();
    await opened.promise;
    assert.equal(f.requests.length, 1);
    assert.match(f.requests[0].url, /payment-status$/);
    assert.equal(f.completions.length, 0);
    verification.resolve({
      ok: true,
      json: async () => ({ status: "WAITING", paid: false }),
    });
    await run;
    assert.ok(f.saved());
    assert.equal(f.completions.length, 0);
  });
  it("opens a fresh WAITING session without an immediate status reread and does not place an order", async (t) => {
    const f = fixture(t);
    const original = f.options.fetcher;
    f.options.fetcher = async (...args) => {
      const response = await original(...args);
      const body = await response.json();
      return {
        ...response,
        json: async () => ({
          ...body,
          status: "WAITING",
          checkoutPresentation: "modal",
        }),
      };
    };
    f.options.presentCheckout = async ({ verifyOnOpen }) => {
      assert.equal(verifyOnOpen, false);
      assert.ok(f.saved());
      assert.equal(f.requests.length, 1);
      return { paid: false, redirected: false };
    };
    mountAzupay(f.options);
    await f.click();
    assert.equal(f.requests.length, 1);
    assert.match(f.requests[0].url, /create-session$/);
    assert.equal(f.completions.length, 0);
  });
  it("keeps the completion guard until a verified saved modal order is confirmed", async (t) => {
    const f = fixture(t, {
      saved: {
        cartId: "masked",
        receipt: "signed",
        checkoutUrl: "https://pay.example/checkout",
        checkoutPresentation: "modal",
      },
    });
    f.options.fetcher = async () => ({
      ok: true,
      json: async () => ({ status: "COMPLETE", paid: true }),
    });
    const completion = Promise.withResolvers();
    const completing = Promise.withResolvers();
    f.options.completePayment = async () => {
      completing.resolve();
      return completion.promise;
    };
    f.options.presentCheckout = async ({ verifyOnOpen, checkPayment }) => {
      assert.equal(verifyOnOpen, true);
      return { paid: await checkPayment(), redirected: false };
    };
    mountAzupay(f.options);
    const run = f.click();
    await completing.promise;
    assert.ok(f.saved());
    await f.click();
    assert.match(f.errors[0].message, /already in progress/);
    completion.resolve({ number: "10001" });
    await run;
    assert.equal(f.saved(), null);
    assert.equal(f.orders.length, 1);
  });
  it("persists the session before redirect and never submits a browser amount", async (t) => {
    const f = fixture(t);
    const unmount = mountAzupay(f.options);
    await f.click();
    assert.deepEqual(f.requests[0].body, {
      cartId: "masked",
      returnUrl: "https://shop.example/azupay-return",
    });
    assert.equal(JSON.parse(f.saved()).receipt, "signed");
    assert.deepEqual(f.redirects, ["https://pay.example/checkout"]);
    assert.equal(f.completions.length, 0);
    unmount();
  });
  it("does not redirect if durable same-tab storage fails", async (t) => {
    const f = fixture(t);
    f.options.storage.setItem = () => {
      throw new Error("Storage blocked");
    };
    mountAzupay(f.options);
    await f.click();
    assert.equal(f.redirects.length, 0);
    assert.equal(f.errors.length, 1);
    assert.match(f.message(), /do not pay again/);
  });
  it("does not create a new payment for a saved session or another cart", async (t) => {
    const f = fixture(t, { saved: { cartId: "other", receipt: "signed" } });
    mountAzupay(f.options);
    await f.click();
    assert.equal(f.requests.length, 0);
    assert.match(f.message(), /Another cart/);
  });
  it("does not silently start a session when returning without saved state", (t) => {
    const f = fixture(t, { returning: true });
    mountAzupay(f.options);
    assert.equal(f.requests.length, 0);
    assert.match(f.message(), /No saved payment session/);
  });
  it("keeps a WAITING session and offers explicit payment checks", async (t) => {
    const f = fixture(t, {
      returning: true,
      saved: { cartId: "masked", receipt: "signed" },
    });
    mountAzupay(f.options);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(f.requests.length, 1);
    assert.match(f.message(), /still pending/);
    assert.ok(f.saved());
    assert.equal(f.completions.length, 0);
  });
  it("places a paid order with receipt data and clears state only after confirmation", async (t) => {
    const f = fixture(t, {
      returning: true,
      saved: { cartId: "masked", receipt: "signed" },
    });
    f.options.fetcher = async () => ({
      ok: true,
      json: async () => ({ status: "COMPLETE", paid: true }),
    });
    mountAzupay(f.options);
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(f.completions, [
      {
        code: "azupay",
        additional_data: [{ key: "azupay_receipt", value: "signed" }],
      },
    ]);
    assert.deepEqual(f.orders, [{ number: "10001" }]);
    assert.equal(f.saved(), null);
  });
  it("retains paid sessions when order placement fails", async (t) => {
    const f = fixture(t, {
      returning: true,
      saved: { cartId: "masked", receipt: "signed" },
    });
    f.options.fetcher = async () => ({
      ok: true,
      json: async () => ({ status: "COMPLETE", paid: true }),
    });
    f.options.completePayment = async () => {
      throw new Error("Out of stock");
    };
    mountAzupay(f.options);
    await new Promise((resolve) => setImmediate(resolve));
    assert.ok(f.saved());
    assert.equal(f.errors.length, 1);
    assert.match(f.message(), /do not pay again/);
  });
});
