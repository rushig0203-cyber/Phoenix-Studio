import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { ChannelPlatform } from "./channelConnections";
import { withFileLock } from "./fileLock";

export const publicationStoreRoot = () => process.env.PHOENIX_PUBLISH_STORAGE || path.join(process.cwd(), "storage", "private", "review-publications");
export const publicationAccountScope = (accountId: string) => createHash("sha256").update(accountId).digest("hex").slice(0, 32);
export type PublicationDestination = { reviewId: string; platform: ChannelPlatform; kind?: "story"; scope?: string };
export const publicationJobPath = (reviewId: string, platform: ChannelPlatform, kind?: "story", scope?: string) =>
  path.join(publicationStoreRoot(), `${reviewId}-${platform}${kind === "story" ? "-story" : ""}${scope ? "-acct-" + scope : ""}.json`);
export function publicationEntry(filename: string): PublicationDestination | null {
  const match = /^([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})-(youtube|instagram|facebook)(-story)?(?:-acct-([a-f0-9]{32}))?\.json$/i.exec(filename);
  if (!match || (match[3] && match[2] !== "instagram")) return null;
  return { reviewId: match[1], platform: match[2] as ChannelPlatform, kind: match[3] ? "story" : undefined, scope: match[4] };
}
export const publicationPairLock = (reviewId: string, platform: ChannelPlatform, kind?: "story") =>
  `${publicationJobPath(reviewId, platform, kind)}.lock`;

/** Give accepted or concurrent posting requests priority over edit retention. */
export async function withUnpublishedReview(reviewId: string, archive: () => Promise<boolean>): Promise<boolean> {
  if (!/^[a-f0-9-]{36}$/i.test(reviewId)) return false;
  const destinations: [ChannelPlatform, "story"?][] = [["youtube"], ["facebook"], ["instagram"], ["instagram", "story"]];
  async function lock(index: number): Promise<boolean> {
    if (index < destinations.length) {
      const [platform, kind] = destinations[index];
      return withFileLock(publicationPairLock(reviewId, platform, kind), () => lock(index + 1), { timeoutMs: 250 });
    }
    try {
      const names = await fs.readdir(publicationStoreRoot());
      if (names.some(filename => publicationEntry(filename)?.reviewId.toLowerCase() === reviewId.toLowerCase())) return false;
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    try {
      const history = await fs.readdir(path.join(publicationStoreRoot(), "history"));
      if (history.some(filename => filename.toLowerCase().startsWith(`${reviewId.toLowerCase()}-`))) return false;
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    return archive();
  }
  return lock(0);
}
