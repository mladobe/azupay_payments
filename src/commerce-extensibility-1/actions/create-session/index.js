import {
  errorResponse,
  publicRequest,
  validateReturnUrl,
} from "../../../shared/http.js";
import { runtimeService } from "../../../shared/runtime.js";
import { requestTimings } from "../../../shared/timing.js";

export async function main(params) {
  let headers;
  let timings;
  try {
    const request = publicRequest(params);
    headers = request.headers;
    if (request.preflight) return { statusCode: 204, headers };
    const returnUrl = validateReturnUrl(params.returnUrl, request.origin);
    timings = requestTimings();
    const service = await runtimeService(params, { measure: timings.measure });
    const body = await service.createSession({
      cartId: params.cartId,
      returnUrl,
      storeCode: params.storeCode,
      authorization: params.__ow_headers?.authorization,
    });
    return {
      statusCode: 200,
      headers: { ...headers, "server-timing": timings.header() },
      body,
    };
  } catch (error) {
    return errorResponse(error, {
      ...headers,
      ...(timings ? { "server-timing": timings.header() } : {}),
    });
  } finally {
    timings?.report();
  }
}
