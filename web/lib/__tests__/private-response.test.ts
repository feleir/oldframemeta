// Private JSON answers (the contact forms): headers, the 503, the bounded body reader.
import assert from "node:assert/strict";
import test from "node:test";
import { BUSY_MESSAGE, notFound, PRIVATE_HEADERS, privateJson, privateUnavailable, readBody, withHeaders } from "../private-response";
import { NO_PAGE_CACHE_HEADER } from "../page-cache-rules";

const isPrivate = (r: Response) => {
  assert.equal(r.headers.get("cache-control"), "private, no-store");
  assert.equal(r.headers.get(NO_PAGE_CACHE_HEADER), "1");
  assert.equal(r.headers.get("vary"), "Cookie");
};

test("privateJson and notFound: never cached, extra headers on top", async () => {
  const r = privateJson({ a: 1 }, 201, { "retry-after": "5" });
  assert.equal(r.status, 201);
  isPrivate(r);
  assert.equal(r.headers.get("retry-after"), "5");
  assert.deepEqual(await r.json(), { a: 1 });
  const nf = notFound();
  assert.equal(nf.status, 404);
  isPrivate(nf);
});

test("withHeaders: sets each header on an existing answer, replacing one of the same name", () => {
  const r = withHeaders(new Response("x", { status: 429, headers: { "cache-control": "public", "retry-after": "9" } }), PRIVATE_HEADERS);
  assert.equal(r.status, 429);
  isPrivate(r);
  assert.equal(r.headers.get("retry-after"), "9");
});

test("privateUnavailable: a private 503 with the busy message, logged", async (t) => {
  const logged: unknown[][] = [];
  t.mock.method(console, "error", (...a: unknown[]) => void logged.push(a));
  const r = privateUnavailable("suggest", new Error("database busy"));
  assert.equal(r.status, 503);
  isPrivate(r);
  assert.deepEqual(await r.json(), { error: BUSY_MESSAGE });
  privateUnavailable("submit event", "boom");
  assert.deepEqual(logged, [
    ["suggest:", "database busy"],
    ["submit event:", "boom"],
  ]);
});

test("readBody: the JSON body; 413 past the cap (declared or actual), 400 when not JSON", async () => {
  const post = (body: string, headers: Record<string, string> = {}) => new Request("http://x/api", { method: "POST", body, headers });
  assert.deepEqual(await readBody(post('{"a":1}'), 100), { body: { a: 1 } });
  const declared = await readBody(post("{}", { "content-length": "5000" }), 100);
  assert.ok("response" in declared && declared.response.status === 413);
  const big = await readBody(post(JSON.stringify({ m: "é".repeat(60) })), 100); // 120+ bytes, fewer characters
  assert.ok("response" in big && big.response.status === 413);
  isPrivate((big as { response: Response }).response);
  const bad = await readBody(post("not json"), 100);
  assert.ok("response" in bad && bad.response.status === 400);
  assert.deepEqual(await (bad as { response: Response }).response.json(), { error: "Bad request." });
});

test("readBody: enforces maxBytes while streaming chunked bodies without Content-Length", async () => {
  let pulled = 0;
  const chunk = new TextEncoder().encode("x".repeat(40));
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulled++;
      if (pulled <= 20) controller.enqueue(chunk);
      else controller.close();
    },
  });
  const req = new Request("http://x/api", { method: "POST", body: stream, duplex: "half" } as RequestInit);
  const res = await readBody(req, 100);
  assert.ok("response" in res && res.response.status === 413);
  isPrivate(res.response);
  assert.ok(pulled < 20, `expected early abort while streaming, pulled ${pulled} chunks`);
});
