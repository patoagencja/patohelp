// Why a model call failed, as one word the cron can count in its (public)
// log without printing the message: "billing" (no credits on the Anthropic
// account), "auth" (key missing/invalid), "permission" (key may not use the
// model), "model" (unknown or retired model), "request" (a parameter the API
// refused), "rate"/"overloaded" (try later), "network", "empty" (the model
// answered with no text), "other".
// Import-free: the unit tests run it directly.

export type AiErrorKind =
  | "billing"
  | "auth"
  | "permission"
  | "model"
  | "request"
  | "rate"
  | "overloaded"
  | "network"
  | "empty"
  | "other";

export const AI_ERROR_KINDS: readonly AiErrorKind[] = [
  "billing",
  "auth",
  "permission",
  "model",
  "request",
  "rate",
  "overloaded",
  "network",
  "empty",
  "other",
];

export function aiErrorKind(err: unknown): AiErrorKind {
  const e = (err ?? {}) as { status?: unknown; message?: unknown };
  const status = typeof e.status === "number" ? e.status : undefined;
  const msg = String(typeof e.message === "string" ? e.message : err ?? "").toLowerCase();

  if (msg.includes("empty summary") || msg.includes("empty report") || msg.includes("empty answer")) return "empty";
  // Checked before the 400 below: a credit problem comes back as a 400.
  if (msg.includes("credit balance") || msg.includes("billing") || status === 402) return "billing";
  if (status === 401 || msg.includes("x-api-key") || msg.includes("authentication") || msg.includes("api key"))
    return "auth";
  if (status === 403 || msg.includes("permission")) return "permission";
  if (status === 404 || msg.includes("not_found") || msg.includes("not found")) return "model";
  if (status === 429 || msg.includes("rate limit")) return "rate";
  if (status === 529 || msg.includes("overloaded")) return "overloaded";
  if (status === 400 || msg.includes("invalid_request")) return "request";
  if (msg.includes("fetch failed") || msg.includes("econn") || msg.includes("timed out") || msg.includes("timeout"))
    return "network";
  return "other";
}

/** { err_billing: 2, err_auth: 0, ... } - numbers only, safe for public logs. */
export function countErrorKinds(kinds: readonly AiErrorKind[]): Record<`err_${AiErrorKind}`, number> {
  const out = Object.fromEntries(AI_ERROR_KINDS.map((k) => [`err_${k}`, 0])) as Record<`err_${AiErrorKind}`, number>;
  for (const k of kinds) out[`err_${k}`] += 1;
  return out;
}
