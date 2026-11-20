export function requestTimings(now = () => performance.now()) {
  const started = now();
  const durations = {};
  const snapshot = () => ({
    ...durations,
    total: now() - started,
  });
  return {
    async measure(name, operation) {
      const start = now();
      try {
        return await operation();
      } finally {
        durations[name] = (durations[name] ?? 0) + now() - start;
      }
    },
    header() {
      return Object.entries(snapshot())
        .map(([name, duration]) => `${name};dur=${duration.toFixed(1)}`)
        .join(", ");
    },
    report() {
      console.info(
        JSON.stringify({ code: "CHECKOUT_TIMING", durationsMs: snapshot() }),
      );
    },
  };
}
