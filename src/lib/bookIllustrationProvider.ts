import path from "node:path";
import { readCloudflareWriterSettings, type WritingSettings } from "./writingSettings";
import { WritingConfigurationError, WritingWaitError } from "./groqWriter";
import { cloudflareDailyQuotaDelay, saveCloudflareDailyQuota } from "./providerQuota";
import { cloudflareWait } from "./creationWait";
import { withFileLock } from "./fileLock";

const model = "@cf/black-forest-labs/flux-2-klein-4b";
const width = 576, height = 1024;
const maximumImageBytes = 4 * 1024 * 1024;

function assertSettings(settings: WritingSettings) {
  if (settings.provider !== "cloudflare" || settings.model !== model || settings.freePlanConfirmed !== true
    || !settings.apiKey || settings.apiKey.startsWith("gsk_") || !/^[A-Za-z0-9_-]{20,250}$/.test(settings.apiKey)
    || !settings.accountId || !/^[a-fA-F0-9]{32}$/.test(settings.accountId)) {
    throw new WritingConfigurationError("Book illustrations need a saved Cloudflare Workers AI token, Account ID and Free-plan confirmation in Writing settings. Phoenix cannot verify billing tier; no paid or replacement provider is used.");
  }
}

/** Server-only: a saved Cloudflare connection can coexist with another preferred text writer. */
export function requireBookIllustrationSettings(): WritingSettings {
  const settings = { ...readCloudflareWriterSettings(), model };
  assertSettings(settings);
  return settings;
}

async function boundedBody(response: Response, maximumBytes: number) {
  if (!response.body || Number(response.headers.get("content-length")) > maximumBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error("Cloudflare returned an empty or oversized illustration response. The saved story is retained.");
  }
  const reader = response.body.getReader(), chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > maximumBytes) throw new Error("Cloudflare illustration exceeded the bounded image size. No partial image was accepted.");
      chunks.push(part.value);
    }
    return Buffer.concat(chunks, size);
  } catch (error) { await reader.cancel().catch(() => undefined); throw error; }
  finally { reader.releaseLock(); }
}

function errorCode(value: unknown) {
  const data = value as { errors?: Array<{ code?: unknown }>; error?: { code?: unknown } } | null;
  const code = data?.errors?.[0]?.code ?? data?.error?.code;
  return typeof code === "number" || typeof code === "string" && /^\d{1,6}$/.test(code) ? Number(code) : undefined;
}

async function rejectResponse(settings: WritingSettings, response: Response, code?: number): Promise<never> {
  if (response.status === 402 || code === 5035) throw new WritingConfigurationError("Cloudflare requested billing or a paid plan for illustrations. Phoenix stopped; do not upgrade or add payment details. The saved story is retained.");
  if (response.status === 429 || code === 3036 || code === 3040) {
    const now = Date.now(), raw = response.headers.get("retry-after");
    const parsed = raw && /^\d+(?:\.\d+)?$/.test(raw.trim()) ? Number(raw) * 1000
      : raw && Number.isFinite(Date.parse(raw)) ? Date.parse(raw) - now : 60_000;
    const retry = Math.ceil(Math.max(5_000, Math.min(86_400_000, Number.isFinite(parsed) ? parsed : 60_000)));
    const date = new Date(now), reset = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1);
    const until = code === 3036 ? Math.max(reset, now + retry) : now + retry;
    if (code === 3036) await saveCloudflareDailyQuota(settings, until);
    throw new WritingWaitError(code === 3036
      ? "Cloudflare's daily Free allocation is exhausted. Book illustrations will wait for the UTC reset; saved artwork and narration are retained."
      : "Cloudflare illustrations are temporarily rate-limited. Saved artwork and narration will resume after the wait.", Math.min(86_400_000, until - now), cloudflareWait("artwork", code === 3036 ? until : 0, now));
  }
  if (response.status === 401 || response.status === 403) throw new WritingConfigurationError("Cloudflare rejected illustration access. Check the saved token, Workers AI permissions and Account ID; no other provider was contacted.");
  if (response.status === 404) throw new WritingConfigurationError("The exact Cloudflare illustration model is unavailable. No replacement or paid model was selected.");
  throw new Error(`Cloudflare could not generate this illustration (HTTP ${response.status}${code === undefined ? "" : `, code ${code}`}). Retry the saved story; completed artwork is retained.`);
}

async function verifiedImage(bytes: Buffer, reference = false): Promise<Buffer> {
  if (!Buffer.isBuffer(bytes) || bytes.length < 16 || bytes.length > maximumImageBytes) throw new Error("The illustration is empty or exceeds its bounded image size.");
  const { default: sharp } = await import("sharp");
  sharp.concurrency(1);
  try {
    const image = sharp(bytes, { limitInputPixels: 1024 * 1024, failOn: "warning" }).timeout({ seconds: 15 });
    const metadata = await image.metadata();
    if (!["jpeg", "png", "webp"].includes(metadata.format || "") || (metadata.pages || 1) !== 1
      || !metadata.width || !metadata.height || !reference && (metadata.width !== width || metadata.height !== height)) throw new Error();
    if (reference) {
      // Only prior generated artwork belongs here; the caller must not pass owner uploads.
      const jpeg = await image.rotate().resize(510, 510, { fit: "inside", withoutEnlargement: true }).flatten({ background: "#ffffff" }).jpeg({ quality: 85 }).toBuffer();
      if (jpeg.length > 256 * 1024) throw new Error();
      return jpeg;
    }
    // Metadata alone cannot establish that all pixel data is decodable.
    await image.raw().toBuffer();
    return bytes;
  } catch {
    throw new Error(reference ? "The saved generated-art reference is not a valid bounded JPEG, PNG or WebP. No reference was sent."
      : "Cloudflare did not return a complete, single-frame 576×1024 JPEG, PNG or WebP. No substitute artwork was accepted.");
  }
}

/** One fixed-model request; the job owns retries and persists each completed scene. */
export async function generateBookIllustration(settings: WritingSettings, input: { prompt: string; seed: number; reference?: Buffer }): Promise<Buffer> {
  assertSettings(settings);
  if (!input || typeof input.prompt !== "string" || !input.prompt.trim() || input.prompt.length > 6_000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(input.prompt)
    || !Number.isSafeInteger(input.seed) || input.seed < 0 || input.seed > 0xffffffff) throw new Error("Book illustrations require a bounded prompt and a valid saved seed. No request was sent.");
  return withFileLock(path.join(process.cwd(), "storage", "private", "cloudflare-book-illustrations.lock"), async () => {
    const delay = await cloudflareDailyQuotaDelay(settings);
    if (delay > 0) throw new WritingWaitError("Cloudflare's daily Free allocation is waiting for reset. Saved book artwork and narration are retained.", delay, cloudflareWait("artwork", Date.now() + delay));
    const current = requireBookIllustrationSettings();
    if (current.apiKey !== settings.apiKey || current.accountId !== settings.accountId) throw new WritingConfigurationError("Cloudflare illustration settings changed. Retry the saved story with the current connection; no request was sent.");
    const form = new FormData();
    form.set("prompt", input.prompt.trim());
    form.set("width", String(width)); form.set("height", String(height)); form.set("seed", String(input.seed));
    if (input.reference !== undefined) {
      const reference = await verifiedImage(input.reference, true);
      form.set("input_image_0", new Blob([new Uint8Array(reference)], { type: "image/jpeg" }), "generated-reference.jpg");
    }
    // REST requires multipart, even without references; fetch supplies its boundary.
    const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${settings.accountId}/ai/run/${model}`, {
      method: "POST", headers: { Authorization: `Bearer ${settings.apiKey}` }, body: form,
      redirect: "error", cache: "no-store", signal: AbortSignal.timeout(120_000),
    }).catch(() => { throw new Error("Cloudflare illustration generation was interrupted or timed out. Retry the saved story; no other provider was contacted."); });
    if (!response.ok) {
      const data = await boundedBody(response, 64 * 1024).then(bytes => JSON.parse(bytes.toString("utf8"))).catch(() => undefined);
      return rejectResponse(settings, response, errorCode(data));
    }
    const contentType = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    if (["image/jpeg", "image/png", "image/webp"].includes(contentType || "")) return verifiedImage(await boundedBody(response, maximumImageBytes));
    if (contentType !== "application/json") {
      await response.body?.cancel().catch(() => undefined);
      throw new Error("Cloudflare returned an unsupported illustration response. No remote URL or substitute artwork was followed.");
    }
    let data: { success?: boolean; result?: { image?: unknown } };
    try { data = JSON.parse((await boundedBody(response, 6 * 1024 * 1024)).toString("utf8")); }
    catch { throw new Error("Cloudflare returned unreadable illustration data. The saved story is retained."); }
    if (!data || data.success !== true) return rejectResponse(settings, response, errorCode(data));
    const encoded = data.result?.image;
    if (typeof encoded !== "string" || !encoded.length || encoded.length % 4 !== 0 || encoded.length > Math.ceil(maximumImageBytes / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) throw new Error("Cloudflare returned invalid illustration image data. No URL or partial image was accepted.");
    return verifiedImage(Buffer.from(encoded, "base64"));
  }, { timeoutMs: 1_000, staleMs: 180_000 }).catch(error => {
    if (error instanceof Error && error.message === "Timed out waiting for local store lock: cloudflare-book-illustrations.lock") throw new WritingWaitError("Another book illustration is finishing. Saved work will resume automatically.", 15_000, { step: "artwork" });
    throw error;
  });
}
