/** Turns gateway / transport / unknown failures into one readable line. */
export function describeError(error: unknown): string {
  if (error === null || error === undefined) return "Unknown error";
  if (typeof error === "string") return error;
  if (typeof error === "object") {
    const record = error as Record<string, unknown>;
    switch (record._tag) {
      case "GatewayError":
        return String(record.message ?? "Gateway error");
      case "NotFoundError":
        return `${String(record.entity)} not found (${String(record.id)})`;
      case "TimeoutError":
        return "The gateway did not answer in time.";
      case "RpcClientError": {
        const reason = record.reason as Record<string, unknown> | undefined;
        const tag = typeof reason?._tag === "string" ? reason._tag : "";
        if (tag.startsWith("Socket")) return "Connection to the gateway failed.";
        if (typeof record.message === "string" && record.message) return record.message;
        return "RPC client error";
      }
    }
    if (typeof record.message === "string" && record.message) return record.message;
  }
  return String(error);
}
