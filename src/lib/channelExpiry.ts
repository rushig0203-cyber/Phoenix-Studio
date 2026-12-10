import type { ChannelStatus } from "./channelConnections";

export const channelNames = { youtube: "YouTube", instagram: "Instagram", facebook: "Facebook Page" };

export function channelRenewalNotice(channel: ChannelStatus, now: number) {
  if (channel.state === "not_connected") return;
  const deadlines = [channel.accessRenewsAutomatically ? undefined : channel.accessExpiresAt, channel.refreshExpiresAt, channel.dataAccessExpiresAt];
  const nearest = Math.min(...deadlines.flatMap(value => value && Number.isFinite(Date.parse(value)) ? [Date.parse(value)] : []));
  const remaining = nearest - now;
  if (remaining <= 0) return "A renewal deadline has passed.";
  if (channel.error || channel.state === "needs_attention" && !channel.accessRenewsAutomatically) return "The connection needs checking.";
  if (remaining <= 7 * 86400_000) {
    const days = Math.floor(remaining / 86400_000);
    return days ? `Renewal due in ${days} ${days === 1 ? "day" : "days"}.` : "Renewal due within 24 hours.";
  }
}
