import { openHostedCheckout } from "./modal.js";

const STORAGE_KEY = "azupay-checkout-v1";

export function hasPendingPayment(storage = sessionStorage) {
  return storage.getItem(STORAGE_KEY) !== null;
}

export function hostedCheckout({
  actionBaseUrl,
  cartId,
  returnUrl,
  storeCode,
  completePayment,
  authorization = () => undefined,
  fetcher = fetch,
  storage = sessionStorage,
  location = window.location,
  presentCheckout = openHostedCheckout,
  focusTarget,
}) {
  const base = new URL(actionBaseUrl);
  const returnPage = new URL(returnUrl);
  if (
    base.protocol !== "https:" ||
    base.username ||
    base.password ||
    returnPage.origin !== location.origin ||
    returnPage.search ||
    returnPage.hash
  )
    throw new Error("Use HTTPS checkout actions and a same-origin return URL.");
  if (typeof completePayment !== "function")
    throw new Error("A payment completion callback is required.");
  let busy = false;

  function savedSession() {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return null;
    let saved;
    try {
      saved = JSON.parse(raw);
    } catch {
      throw new Error(
        "The saved payment cannot be read. Contact support before paying again.",
      );
    }
    if (saved?.cartId !== cartId)
      throw new Error(
        "Another cart has an outstanding payment session. Contact support before paying again.",
      );
    if (typeof saved.receipt !== "string" || !saved.receipt)
      throw new Error(
        "The saved payment is incomplete. Contact support before paying again.",
      );
    return saved;
  }

  async function post(action, body, { signal } = {}) {
    const token = action === "create-session" ? await authorization() : null;
    const response = await fetcher(
      `${base.href.replace(/\/$/, "")}/${action}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: token } : {}),
        },
        body: JSON.stringify(body),
        credentials: "omit",
        cache: "no-store",
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(60000)])
          : AbortSignal.timeout(60000),
      },
    );
    const result = await response.json();
    if (!response.ok)
      throw new Error(
        result.message || `Payment request failed (${response.status}).`,
      );
    return result;
  }

  async function paymentStatus(saved, options) {
    const status = await post(
      "payment-status",
      { receipt: saved.receipt },
      options,
    );
    if (
      (status.status === "COMPLETE" && status.paid === true) ||
      (status.status === "WAITING" && status.paid === false)
    )
      return status;
    throw new Error(
      `Payment request is ${status.status}. Contact support; do not pay again.`,
    );
  }

  async function complete(saved) {
    const order = await completePayment({
      code: "azupay",
      additional_data: [{ key: "azupay_receipt", value: saved.receipt }],
    });
    if (!order)
      throw new Error(
        "The order was not confirmed. Contact support; do not pay again.",
      );
    storage.removeItem(STORAGE_KEY);
    return { status: "COMPLETE", order };
  }

  return {
    hasSession: () => savedSession() !== null,
    async run({ redirect = true, present = true } = {}) {
      if (busy) throw new Error("A payment check is already in progress.");
      busy = true;
      try {
        let saved = savedSession();
        let initialStatus;
        if (!saved) {
          const { status, ...session } = await post("create-session", {
            cartId,
            returnUrl: returnPage.href,
            ...(storeCode ? { storeCode } : {}),
          });
          saved = { ...session, cartId };
          storage.setItem(STORAGE_KEY, JSON.stringify(saved));
          // Only the fresh server response can skip a reread, never saved browser state.
          if (status === "WAITING")
            initialStatus = { status: "WAITING", paid: false };
        }
        const presentation = saved.checkoutPresentation ?? "redirect";
        if (!["redirect", "modal"].includes(presentation))
          throw new Error("The saved checkout experience is invalid.");
        if (presentation === "modal" && present) {
          let firstCheck = true;
          let initiallyPaid = false;
          const result = await presentCheckout({
            checkoutUrl: saved.checkoutUrl,
            location,
            focusTarget,
            verifyOnOpen: !initialStatus,
            checkPayment: async (options) => {
              const status = await paymentStatus(saved, options);
              if (firstCheck && !initialStatus) initiallyPaid = status.paid;
              firstCheck = false;
              return status.paid;
            },
          });
          if (result.paid && initiallyPaid) return await complete(saved);
          return {
            status: result.paid ? "AWAITING_ORDER" : "WAITING",
            redirected: result.redirected,
            modal: true,
          };
        }
        const status = initialStatus ?? (await paymentStatus(saved));
        if (status.paid) return await complete(saved);
        if (redirect) {
          const checkout = new URL(saved.checkoutUrl);
          if (
            checkout.protocol !== "https:" ||
            checkout.username ||
            checkout.password
          )
            throw new Error("The saved bank checkout URL is invalid.");
          location.assign(checkout.href);
        }
        return { status: "WAITING", redirected: redirect };
      } finally {
        busy = false;
      }
    },
  };
}
