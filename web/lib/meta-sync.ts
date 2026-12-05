// Pulls prebuilt per-format SQLite meta databases (premodern.sqlite, oldschool.sqlite) from
// Tigris / S3-compatible object storage using only Node's built-in modules (zero npm deps).
//
// Bucket layout (written by the refresh job):
//   latest.json        — Manifest: { version, synced_at, files: { premodern?, oldschool? } }
//   <entry.key>        — gzipped SQLite database file; entry.sha256 is the uncompressed SHA-256
//
// Atomic swap protocol: all formats in the manifest are downloaded and SHA-256 verified to hidden
// `.tmp` files FIRST, then renamed back-to-back (<1 ms window) with oldschool.sqlite first and
// premodern.sqlite LAST so premodern.sqlite acts as the commit marker.
import { createHash, createHmac } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, unlinkSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { createGunzip } from "node:zlib";
import type { GameFormat } from "./formats";
import { processSingleton } from "./process-singleton";

export interface ManifestFile {
  key: string;
  sha256: string;
  bytes: number;
}

export interface Manifest {
  version: string;
  synced_at: string;
  files: Partial<Record<GameFormat, ManifestFile>>;
}

interface S3Config {
  bucket: string;
  endpoint: string;
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
}

const EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
const MANIFEST_TIMEOUT_MS = 15_000;
const OBJECT_TIMEOUT_MS = 120_000;

function s3Config(env: Record<string, string | undefined> = process.env): S3Config | null {
  const bucket = env.BUCKET_NAME || env.META_BUCKET;
  const endpoint = env.AWS_ENDPOINT_URL_S3;
  const accessKeyId = env.AWS_ACCESS_KEY_ID;
  const secretAccessKey = env.AWS_SECRET_ACCESS_KEY;
  if (!bucket || !endpoint || !accessKeyId || !secretAccessKey) return null;
  return {
    bucket,
    endpoint,
    accessKeyId,
    secretAccessKey,
    region: env.AWS_REGION || "auto",
  };
}

/** True when Tigris / S3 bucket, endpoint and credentials are configured in the environment. */
export function s3Configured(env: Record<string, string | undefined> = process.env): boolean {
  return s3Config(env) !== null;
}

/** Strict RFC 3986 percent-encoding for AWS SigV4 URI segments. */
function encodeSegment(s: string): string {
  return encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

function encodeKey(key: string): string {
  return key.replace(/^\/+/, "").split("/").map(encodeSegment).join("/");
}

function sha256Hex(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

function hmac(key: string | Buffer, data: string): Buffer {
  return createHmac("sha256", key).update(data).digest();
}

function formatAmzDate(now: Date): string {
  return now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

/** Signed path-style S3 GET request (AWS Signature Version 4). */
async function s3Get(
  cfg: S3Config,
  key: string,
  options: { ifNoneMatch?: string | null; timeoutMs?: number } = {},
): Promise<{ status: number; etag: string | null; body: ReadableStream<Uint8Array> | null }> {
  const base = cfg.endpoint.replace(/\/+$/, "");
  const encodedBucket = encodeSegment(cfg.bucket);
  const encodedKey = encodeKey(key);
  const url = new URL(`${base}/${encodedBucket}/${encodedKey}`);

  const amzDate = formatAmzDate(new Date());
  const dateStamp = amzDate.slice(0, 8);
  const credentialScope = `${dateStamp}/${cfg.region}/s3/aws4_request`;

  // Path-style canonical URI: /<bucket>/<key> (plus any base path on custom endpoints).
  const canonicalUri = url.pathname;
  const canonicalQuery = [...url.searchParams.entries()]
    .sort(([a, av], [b, bv]) => (a < b ? -1 : a > b ? 1 : av < bv ? -1 : av > bv ? 1 : 0))
    .map(([k, v]) => `${encodeSegment(k)}=${encodeSegment(v)}`)
    .join("&");

  const signedHeaders = "host;x-amz-content-sha256;x-amz-date";
  const canonicalHeaders = `host:${url.host}\nx-amz-content-sha256:${EMPTY_SHA256}\nx-amz-date:${amzDate}\n`;
  const canonicalRequest = ["GET", canonicalUri, canonicalQuery, canonicalHeaders, signedHeaders, EMPTY_SHA256].join("\n");

  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, credentialScope, sha256Hex(canonicalRequest)].join("\n");
  const kDate = hmac(`AWS4${cfg.secretAccessKey}`, dateStamp);
  const kRegion = hmac(kDate, cfg.region);
  const kService = hmac(kRegion, "s3");
  const kSigning = hmac(kService, "aws4_request");
  const signature = createHmac("sha256", kSigning).update(stringToSign).digest("hex");

  const headers: Record<string, string> = {
    "x-amz-content-sha256": EMPTY_SHA256,
    "x-amz-date": amzDate,
    Authorization: `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
  if (options.ifNoneMatch) headers["If-None-Match"] = options.ifNoneMatch;

  const res = await fetch(url, {
    method: "GET",
    headers,
    signal: AbortSignal.timeout(options.timeoutMs ?? OBJECT_TIMEOUT_MS),
  });
  const etag = res.headers.get("etag");
  if (res.status === 304) {
    await res.body?.cancel().catch(() => undefined);
    return { status: 304, etag, body: null };
  }
  return { status: res.status, etag, body: res.body };
}

async function readStreamText(body: ReadableStream<Uint8Array>): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of Readable.fromWeb(body as unknown as WebReadableStream)) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

function quickCheck(filePath: string): void {
  const db = new DatabaseSync(filePath, { readOnly: true });
  try {
    const rows = db.prepare("PRAGMA quick_check").all() as { quick_check?: string }[];
    if (rows.length !== 1 || rows[0]?.quick_check !== "ok") {
      throw new Error(`PRAGMA quick_check failed for ${path.basename(filePath)}: ${JSON.stringify(rows)}`);
    }
  } finally {
    db.close();
  }
}

function cleanOrphanTmps(dir: string): void {
  try {
    for (const name of readdirSync(dir)) {
      if (name.startsWith(".") && name.endsWith(".tmp")) {
        try {
          unlinkSync(path.join(dir, name));
        } catch {
          // ignore race
        }
      }
    }
  } catch {
    // ignore unreadable dir
  }
}

async function downloadFormat(cfg: S3Config, dir: string, fmt: GameFormat, entry: ManifestFile): Promise<string> {
  const res = await s3Get(cfg, entry.key, { timeoutMs: OBJECT_TIMEOUT_MS });
  if (res.status !== 200 || !res.body) {
    await res.body?.cancel().catch(() => undefined);
    throw new Error(`S3 GET ${entry.key} failed: HTTP ${res.status}`);
  }

  const tmpPath = path.join(dir, `.${fmt}.${process.pid}.tmp`);
  const hash = createHash("sha256");
  const tap = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      hash.update(chunk);
      cb(null, chunk);
    },
  });

  try {
    await pipeline(
      Readable.fromWeb(res.body as unknown as WebReadableStream),
      createGunzip(),
      tap,
      createWriteStream(tmpPath, { mode: 0o600 }),
    );
    if (entry.sha256) {
      const digest = hash.digest("hex");
      if (digest !== entry.sha256.toLowerCase()) {
        throw new Error(`SHA-256 mismatch for ${entry.key}: expected ${entry.sha256}, got ${digest}`);
      }
    } else {
      // Only run synchronous quick_check when the manifest omitted an uncompressed SHA-256;
      // metasql already ran PRAGMA quick_check before hashing.
      quickCheck(tmpPath);
    }
    return tmpPath;
  } catch (err) {
    try {
      unlinkSync(tmpPath);
    } catch {
      // ignore missing tmp
    }
    throw err;
  }
}

interface SyncState {
  etag: string | null;
  inflight: Promise<{ updated: boolean; version: string | null }> | null;
}

const syncState = processSingleton<SyncState>("metaSyncState", () => ({
  etag: null,
  inflight: null,
}));

async function runSync(cfg: S3Config, dir: string, currentVersion: string | null): Promise<{ updated: boolean; version: string | null }> {
  mkdirSync(dir, { recursive: true });
  cleanOrphanTmps(dir);
  const premodernPath = path.join(dir, "premodern.sqlite");
  const hasLocal = existsSync(premodernPath);

  const manifestRes = await s3Get(cfg, "latest.json", {
    ifNoneMatch: hasLocal && currentVersion ? syncState.etag : null,
    timeoutMs: MANIFEST_TIMEOUT_MS,
  });
  if (manifestRes.status === 304) {
    return { updated: false, version: currentVersion };
  }
  if (manifestRes.status !== 200 || !manifestRes.body) {
    await manifestRes.body?.cancel().catch(() => undefined);
    throw new Error(`S3 GET latest.json failed: HTTP ${manifestRes.status}`);
  }

  const manifest = JSON.parse(await readStreamText(manifestRes.body)) as Manifest;
  if (!manifest || typeof manifest.version !== "string" || !manifest.files || typeof manifest.files !== "object") {
    throw new Error("Invalid latest.json manifest");
  }
  if (hasLocal && manifest.version === currentVersion) {
    if (manifestRes.etag) syncState.etag = manifestRes.etag;
    return { updated: false, version: currentVersion };
  }

  // Stage ALL formats to .tmp files before renaming ANY format, then commit oldschool and premodern
  // back-to-back (<1 ms window) so Old School never flips to v2 while Premodern is still on v1.
  const order: GameFormat[] = ["oldschool", "premodern"];
  const staged: { fmt: GameFormat; tmpPath: string }[] = [];
  try {
    for (const fmt of order) {
      const entry = manifest.files[fmt];
      if (entry) {
        const tmpPath = await downloadFormat(cfg, dir, fmt, entry);
        staged.push({ fmt, tmpPath });
      }
    }
    for (const { fmt, tmpPath } of staged) {
      renameSync(tmpPath, path.join(dir, `${fmt}.sqlite`));
    }
  } catch (err) {
    for (const { tmpPath } of staged) {
      try {
        unlinkSync(tmpPath);
      } catch {
        // ignore missing tmp
      }
    }
    throw err;
  }

  if (!manifest.files.oldschool) {
    const osPath = path.join(dir, "oldschool.sqlite");
    if (existsSync(osPath)) {
      try {
        unlinkSync(osPath);
      } catch {
        // ignore race
      }
    }
  }

  syncState.etag = manifestRes.etag;
  return { updated: true, version: manifest.version };
}

/**
 * Sync the local meta SQLite files in `dir` from Tigris/S3. Single-flight: concurrent calls share
 * one run. On S3/network error when a local `premodern.sqlite` already exists, logs a warning and
 * returns `{ updated: false, version: currentVersion }` so a transient outage never takes down a
 * live site; on cold start (no local `premodern.sqlite`), throws so callers know data isn't ready.
 */
export async function syncFromS3(dir: string, currentVersion: string | null): Promise<{ updated: boolean; version: string | null }> {
  const cfg = s3Config();
  if (!cfg) return { updated: false, version: currentVersion };
  if (syncState.inflight) return syncState.inflight;

  const p = runSync(cfg, dir, currentVersion).catch((err: unknown) => {
    if (existsSync(path.join(dir, "premodern.sqlite"))) {
      console.warn("meta-sync:", (err as Error)?.message ?? String(err));
      return { updated: false, version: currentVersion };
    }
    throw err;
  });

  syncState.inflight = p;
  try {
    return await p;
  } finally {
    if (syncState.inflight === p) syncState.inflight = null;
  }
}
