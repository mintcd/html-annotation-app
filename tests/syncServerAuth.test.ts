import assert from "node:assert/strict";
import test from "node:test";
import { authorize } from "../authorize.ts";
import { evaluateSyncAuthorization } from "../src/core/auth/syncServerAuth.ts";

function syncRequest(headers: Record<string, string>) {
  return new Request("https://app.example/api/sync", {
    method: "POST",
    headers,
  });
}

test("authorizes same-origin cookie session for its own scope", async () => {
  const req = syncRequest({
    cookie: "html_annotation_user_id=alice",
    origin: "https://app.example",
    "sec-fetch-site": "same-origin",
  });
  const op = { kind: "pull" as const, scope: "user:alice", streams: [], afterSeq: 0 };

  const decision = evaluateSyncAuthorization({
    requestUrl: req.url,
    cookieHeader: req.headers.get("cookie"),
    originHeader: req.headers.get("origin"),
    secFetchSiteHeader: req.headers.get("sec-fetch-site"),
    operation: op,
  });
  assert.equal(decision.ok, true);
  assert.equal(await authorize(req, op, {}), true);
});

test("rejects missing cookie or public identity header spoof", async () => {
  const req = syncRequest({
    "x-html-annotation-user-id": "alice",
    origin: "https://app.example",
    "sec-fetch-site": "same-origin",
  });
  const op = { kind: "pull" as const, scope: "user:alice", streams: [], afterSeq: 0 };

  const decision = evaluateSyncAuthorization({
    requestUrl: req.url,
    cookieHeader: req.headers.get("cookie"),
    originHeader: req.headers.get("origin"),
    secFetchSiteHeader: req.headers.get("sec-fetch-site"),
    operation: op,
  });
  assert.equal(decision.ok, false);
  if (!decision.ok) {
    assert.equal(decision.status, 401);
    assert.equal(decision.code, "unauthenticated");
  }
  assert.equal(await authorize(req, op, {}), false);
});

test("rejects cross-origin or cross-site requests", async () => {
  const crossOrigin = syncRequest({
    cookie: "html_annotation_user_id=alice",
    origin: "https://evil.example",
    "sec-fetch-site": "same-origin",
  });
  const crossSite = syncRequest({
    cookie: "html_annotation_user_id=alice",
    origin: "https://app.example",
    "sec-fetch-site": "cross-site",
  });
  const op = { kind: "pull" as const, scope: "user:alice", streams: [], afterSeq: 0 };

  assert.equal(await authorize(crossOrigin, op, {}), false);
  assert.equal(await authorize(crossSite, op, {}), false);
});

test("rejects cross-stream operation or mismatched transaction scope in push", async () => {
  const req = syncRequest({
    cookie: "html_annotation_user_id=alice",
    origin: "https://app.example",
    "sec-fetch-site": "same-origin",
  });

  const wrongStream = { kind: "pull" as const, scope: "user:bob", streams: [], afterSeq: 0 };
  assert.equal(await authorize(req, wrongStream, {}), false);

  const mismatchedPush = {
    kind: "push" as const,
    scope: "user:alice",
    transactions: [
      {
        meta: { scope: "user:bob", origin: "r1", originSeq: 1, txId: "t1" },
        guards: [],
        effects: [],
        digest: new Uint8Array(32),
      },
    ],
  };
  assert.equal(await authorize(req, mismatchedPush, {}), false);
});
