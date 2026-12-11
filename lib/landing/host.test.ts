import assert from "node:assert/strict";
import { test } from "node:test";

import { LANDING_PATH, landingRewrite } from "./host.ts";

test("the bare domain's home page is the landing page", () => {
  assert.equal(landingRewrite("kaleidodata.com", "/"), LANDING_PATH);
  assert.equal(landingRewrite("www.kaleidodata.com", "/"), LANDING_PATH);
});

test("ports, capitals and a trailing dot don't matter", () => {
  assert.equal(landingRewrite("kaleidodata.com:443", "/"), LANDING_PATH);
  assert.equal(landingRewrite("KaleidoData.com", "/"), LANDING_PATH);
  assert.equal(landingRewrite("kaleidodata.com.", "/"), LANDING_PATH);
});

test("other paths on the bare domain stay the app's", () => {
  assert.equal(landingRewrite("kaleidodata.com", "/login"), null);
  assert.equal(landingRewrite("kaleidodata.com", "/demo-full"), null);
  assert.equal(landingRewrite("kaleidodata.com", "/kaleido"), null);
});

test("the panel's hosts keep today's behaviour", () => {
  assert.equal(landingRewrite("app.kaleidodata.com", "/"), null);
  assert.equal(landingRewrite("patohelp-two.vercel.app", "/"), null);
  assert.equal(landingRewrite("localhost:3000", "/"), null);
  assert.equal(landingRewrite("kaleidodata.com.evil.example", "/"), null);
  assert.equal(landingRewrite("notkaleidodata.com", "/"), null);
  assert.equal(landingRewrite(null, "/"), null);
  assert.equal(landingRewrite("", "/"), null);
});
