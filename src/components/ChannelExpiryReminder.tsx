"use client";

import { useEffect, useState } from "react";
import type { ChannelStatus } from "@/lib/channelConnections";
import { channelNames, channelRenewalNotice } from "@/lib/channelExpiry";

export default function ChannelExpiryReminder() {
  const [notices, setNotices] = useState<string[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    let checking = false;
    let lastChecked = 0;
    async function check() {
      if (document.hidden || checking || Date.now() - lastChecked < 60_000) return;
      checking = true;
      lastChecked = Date.now();
      try {
        const response = await fetch("/api/channels", { cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]) });
        if (!response.ok) return;
        const { channels }: { channels: ChannelStatus[] } = await response.json();
        if (controller.signal.aborted || !Array.isArray(channels)) return;
        const now = Date.now();
        setNotices(channels.flatMap(channel => {
          const notice = channelRenewalNotice(channel, now);
          return notice ? [`${channelNames[channel.platform]}${channel.name ? " · " + channel.name : ""} — ${notice}`] : [];
        }));
      } catch { /* Settings can still be opened if the status check is unavailable. */ }
      finally { checking = false; }
    }
    void check();
    const timer = window.setInterval(check, 15 * 60_000);
    window.addEventListener("focus", check);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", check);
    };
  }, []);

  if (!notices.length) return null;
  return <aside role="status" className="mb-4 rounded-xl border border-amber-400/30 bg-amber-950/30 p-3 text-sm text-amber-100">
    {notices.join(" ")} <a href="#settings" className="font-semibold underline">Open channel settings</a>
  </aside>;
}
