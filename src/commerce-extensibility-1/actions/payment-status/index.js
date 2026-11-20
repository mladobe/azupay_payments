import { errorResponse, publicRequest } from "../../../shared/http.js";
import { runtimeService } from "../../../shared/runtime.js";
import { requestTimings } from "../../../shared/timing.js";

export async function main(params) {
  let headers;
  let timings;
  try {
    const request = publicRequest(params);
    headers = request.headers;
    if (request.preflight) return { statusCode: 204, headers };
    timings = requestTimings();
    const service = await runtimeService(params, {
      measure: timings.measure,
      requireCommerce: false,
    });
    const body = await service.status(params.receipt);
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
