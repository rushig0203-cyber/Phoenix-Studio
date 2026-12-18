/** Public queue metadata. Never save credentials or provider response bodies here. */
export type CreationWait = {
  step: "writing" | "artwork" | "animation" | "verification" | "singing" | "resources" | "retry";
  provider?: "Cloudflare" | "Groq" | "Groq and Cloudflare" | "ACE-Step" | "Wan";
  reason?: "quota" | "rate-limit" | "resources" | "retry";
  scene?: number;
  /** Set only for a known reset. nextAttemptAt is the separate scheduler deadline. */
  resetAt?: string;
};

/** Each Cloudflare account shares one daily allowance across writing, art and verification. */
export function cloudflareWait(step: "writing" | "artwork" | "verification", dailyUntil = 0, now = Date.now()): CreationWait {
  const wait: CreationWait = { step, provider: "Cloudflare", reason: dailyUntil > now ? "quota" : "rate-limit" };
  const date = new Date(now);
  const reset = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1);
  if (dailyUntil >= reset) wait.resetAt = new Date(reset).toISOString();
  return wait;
}

/** Client-safe status, based only on persisted scheduling metadata. */
export function creationWaitLabel(wait: CreationWait | undefined, nextAttemptAt: string | undefined, now = Date.now()) {
  if (!nextAttemptAt || !Number.isFinite(Date.parse(nextAttemptAt))) return "";
  const next = Date.parse(nextAttemptAt), reset = Date.parse(wait?.resetAt || "");
  const left = Math.max(0, Math.ceil((next - now) / 1000));
  const countdown = left >= 3600 ? `${Math.floor(Math.ceil(left / 60) / 60)}h ${Math.ceil(left / 60) % 60}m`
    : left >= 60 ? `${Math.ceil(left / 60)} min` : `${left}s`;
  const step = wait?.scene ? `Scene ${wait.scene}` : wait?.step === "artwork" ? "Artwork"
    : wait?.step === "animation" ? "Animation" : wait?.step === "verification" ? "Scene check" : wait?.step === "writing" ? "Writing" : wait?.step === "singing" ? "Singing" : "Video";
  if (!left) return `${step} saved · Checking availability`;
  if (wait?.reason === "resources") return `${step} saved · Waiting for memory · Checking in ${countdown}`;
  const issue = wait?.reason === "quota" ? "Free quota used up" : wait?.reason === "rate-limit" ? "Service limit reached" : "Waiting";
  const resetKnown = Number.isFinite(reset) && reset > now;
  // A provider can require a longer retry than its daily reset. Honour both.
  if (resetKnown) {
    const at = new Date(reset).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", timeZoneName: "short" });
    if (Math.abs(next - reset) <= 1000) return `${step} saved · ${issue} · Resets in ${countdown} at ${at}`;
    return `${step} saved · ${issue} · Resets at ${at} · Checking again in ${countdown}`;
  }
  return `${step} saved · ${issue} · Checking again in ${countdown}`;
}
