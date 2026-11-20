import { PaymentError } from "./payment.js";

function providerError(status, body) {
  const reasons = [body?.message, body?.details?.failureReason].filter(
    (value) => typeof value === "string",
  );
  if (status === 400) {
    if (reasons.some((reason) => /clientid mismatch/i.test(reason)))
      return new PaymentError(
        "AZUPAY_CLIENT_MISMATCH",
        "Azupay rejected the client ID for this API key. Configure the client ID and both keys from the same sub-account in the active store scope and UAT/production payment profile.",
        502,
      );
    if (
      reasons.some((reason) =>
        /paymentAmount cannot exceed the configured maximum amount/i.test(
          reason,
        ),
      )
    )
      return new PaymentError(
        "AZUPAY_AMOUNT_LIMIT",
        "The payment amount exceeds this Azupay account's configured limit. Ask Azupay to confirm the limit before retrying.",
        502,
      );
    if (
      reasons.some((reason) =>
        /invalid request body|missing required properties/i.test(reason),
      )
    )
      return new PaymentError(
        "AZUPAY_INVALID_REQUEST",
        "Azupay rejected the payment request format. Contact the store administrator to check the integration against Azupay's API requirements.",
        502,
      );
  }
  return new PaymentError(
    "AZUPAY_API_ERROR",
    `Azupay returned HTTP ${status}. Contact support if a payment has already been made.`,
    502,
  );
}

export function azupayClient(profile, fetcher = fetch) {
  async function request(path, apiKey, options = {}) {
    let response;
    try {
      response = await fetcher(`${profile.baseUrl}${path}`, {
        ...options,
        headers: {
          Authorization: apiKey,
          "Content-Type": "application/json",
        },
        redirect: "error",
        signal: AbortSignal.timeout(8000),
      });
    } catch {
      throw new PaymentError(
        "AZUPAY_UNAVAILABLE",
        "Azupay could not be reached. Retry the same checkout; do not start another payment.",
        502,
      );
    }
    if (!response.ok) {
      let body;
      try {
        body = await response.json();
      } catch {
        throw providerError(response.status);
      }
      throw providerError(response.status, body);
    }
    try {
      return await response.json();
    } catch {
      throw new PaymentError(
        "AZUPAY_INVALID_RESPONSE",
        "Azupay returned an invalid response.",
        502,
      );
    }
  }
  return {
    create: (paymentRequest) =>
      request("/paymentRequest", profile.apiKey, {
        method: "POST",
        body: JSON.stringify({ PaymentRequest: paymentRequest }),
      }),
    get: (id) =>
      request(
        `/paymentRequest?id=${encodeURIComponent(id)}`,
        profile.distributableKey,
      ),
  };
}
