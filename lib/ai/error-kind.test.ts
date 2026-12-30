import assert from "node:assert/strict";
import { test } from "node:test";

import { aiErrorKind, countErrorKinds } from "./error-kind.ts";

const apiError = (status: number, message: string) => Object.assign(new Error(`${status} ${message}`), { status });

test("classifies the Anthropic API failures that stop the summaries", () => {
  assert.equal(
    aiErrorKind(apiError(400, '{"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API."}}')),
    "billing"
  );
  assert.equal(aiErrorKind(apiError(401, "invalid x-api-key")), "auth");
  assert.equal(aiErrorKind(new Error("Could not resolve authentication method. Expected either apiKey or authToken")), "auth");
  assert.equal(aiErrorKind(apiError(403, "permission_error")), "permission");
  assert.equal(aiErrorKind(apiError(404, "model: claude-sonnet-4-5")), "model");
  assert.equal(aiErrorKind(apiError(400, "thinking.type: unexpected value")), "request");
  assert.equal(aiErrorKind(apiError(429, "rate_limit_error")), "rate");
  assert.equal(aiErrorKind(apiError(529, "overloaded_error")), "overloaded");
  assert.equal(aiErrorKind(new Error("fetch failed")), "network");
  assert.equal(aiErrorKind(new Error("Empty summary from model")), "empty");
  assert.equal(aiErrorKind("something odd"), "other");
});

test("counts every kind, zeros included", () => {
  const c = countErrorKinds(["billing", "billing", "auth"]);
  assert.equal(c.err_billing, 2);
  assert.equal(c.err_auth, 1);
  assert.equal(c.err_request, 0);
});
