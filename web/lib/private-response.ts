// JSON answers for one request only (the contact forms' bodies): headers no cache keeps (`private, no-store`,
// Vary: Cookie, and the page cache's own opt-out), the 503 of a failed query, the bounded JSON body reader.
// The public, cacheable answers are lib/api-response.ts. Kept free of "server-only", so
// lib/__tests__/private-response.test.ts can load it.
import { NO_PAGE_CACHE_HEADER } from "./page-cache-rules";

export const PRIVATE_HEADERS: Record<string, string> = { "cache-control": "private, no-store", [NO_PAGE_CACHE_HEADER]: "1", vary: "Cookie" };

/** A JSON answer for one person only. */
export function privateJson(data: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return Response.json(data, { status, headers: { ...PRIVATE_HEADERS, ...extra } });
}

export const notFound = () => new Response("Not found", { status: 404, headers: PRIVATE_HEADERS });

/** `res` with `headers` set on it (replacing any of the same name), e.g. a shared helper's answer made private. */
export function withHeaders(res: Response, headers: Record<string, string>): Response {
  for (const [k, v] of Object.entries(headers)) res.headers.set(k, v);
  return res;
}

export const BUSY_MESSAGE = "The site is busy; try again in a moment.";

/** The private 503 of a failed query: logs `what: message`, answers `{ error: BUSY_MESSAGE }`, never cached. */
export function privateUnavailable(what: string, err: unknown): Response {
  console.error(`${what}:`, err instanceof Error ? err.message : String(err));
  return privateJson({ error: BUSY_MESSAGE }, 503);
}

/** The request's JSON body, at most `maxBytes`; an answer instead when it is too large (413) or not JSON (400). */
export async function readBody(request: Request, maxBytes: number): Promise<{ body: unknown } | { response: Response }> {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > maxBytes) return { response: privateJson({ error: "Too large." }, 413) };
  let text: string;
  if (request.body) {
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          return { response: privateJson({ error: "Too large." }, 413) };
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    text = new TextDecoder().decode(Buffer.concat(chunks, total));
  } else {
    text = await request.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) return { response: privateJson({ error: "Too large." }, 413) };
  }
  try {
    return { body: JSON.parse(text) };
  } catch {
    return { response: privateJson({ error: "Bad request." }, 400) };
  }
}
