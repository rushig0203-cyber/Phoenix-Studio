"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ExternalLink, Camera, Link2, RefreshCw, Play } from "lucide-react";
import type { ChannelPlatform, ChannelStatus } from "@/lib/channelConnections";
import { socialHandle } from "@/lib/socialAccounts";
import { channelNames as names, channelRenewalNotice } from "@/lib/channelExpiry";
import StudioActivity from "./StudioActivity";

const button = "inline-flex items-center justify-center gap-2 rounded-lg border border-[#a9b88f] bg-[#fffdf7] px-3 py-2 text-xs font-semibold text-[#26331f] hover:bg-[#e7eedb] disabled:cursor-wait disabled:opacity-50";
const field = "mt-1 w-full rounded-lg border border-[#a9b88f] bg-[#fffdf7] px-3 py-2 text-sm text-[#26331f] outline-none focus:ring-2 focus:ring-[#718758]";
const reconnectSteps = {
  youtube: "Select Check connection to try renewal. If it fails, open Connection setup, select Authorize YouTube uploads and sign in to the same channel.",
  instagram: "Open Connection setup. Use Graph API Explorer to get a fresh token for the same Meta app and linked Page, then select Verify and connect Instagram.",
  facebook: "Check the linked Instagram connection first. In Connection setup, paste a fresh Facebook User token from the same Meta app and select Verify and connect linked Page.",
};
const channelKey = (channel: Pick<ChannelStatus, "platform" | "slot">) =>
  channel.slot === "secondary" ? `${channel.platform}:secondary` : channel.platform;

function ExpiryDate({ label, value }: { label: string; value?: string }) {
  const date = value ? new Date(value) : undefined;
  return <div className="flex flex-wrap gap-x-2"><dt className="font-medium">{label}</dt><dd>{date && Number.isFinite(date.getTime())
    ? <time dateTime={value}>{date.toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit", timeZoneName: "short" })}</time>
    : "Date unavailable"}</dd></div>;
}

export default function ChannelConnections({ compact = false }: { compact?: boolean }) {
  const [channels, setChannels] = useState<ChannelStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [checkedAt, setCheckedAt] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [busyLabel, setBusyLabel] = useState("");
  const actionInFlight = useRef(false);
  const statusRevision = useRef(0);
  const [notice, setNotice] = useState("");
  const [setup, setSetup] = useState<string | null>(null);
  const [credentials, setCredentials] = useState({ clientId: "", clientSecret: "", accessToken: "", pageId: "" });
  const load = useCallback(async () => {
    const revision = ++statusRevision.current;
    setLoading(true);
    try {
      const response = await fetch("/api/channels", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load channel connections.");
      if (revision === statusRevision.current) { setChannels(data.channels); setCheckedAt(Date.now()); }
    } catch (error) { if (revision === statusRevision.current) setNotice(error instanceof Error ? error.message : "Channel connections are unavailable."); }
    finally { if (revision === statusRevision.current) setLoading(false); }
  }, []);
  useEffect(() => {
    void load();
    const query = new URLSearchParams(window.location.search);
    if (query.has("channelError")) setNotice(query.get("channelError") || "Channel connection failed.");
    else if (query.has("channelConnected")) setNotice("Account verified. Check upload access below.");
    const clock = window.setInterval(() => setCheckedAt(Date.now()), 60_000);
    return () => window.clearInterval(clock);
  }, [load]);

  function showSetup(channel: ChannelStatus) {
    const key = channelKey(channel);
    setSetup(setup === key ? null : key);
    setCredentials({ clientId: channel.clientId, clientSecret: "", accessToken: "", pageId: channel.pageId || "" });
    setNotice("");
  }
  function connectInstagram(channel: ChannelStatus) {
    if (!credentials.accessToken.trim()) { setNotice("Paste your Instagram access token into the private input first."); return; }
    const pageId = credentials.pageId.trim();
    if (pageId && !/^\d{5,30}$/.test(pageId)) {
      setNotice("Use the numeric Page ID from Meta Business Suite → Business assets → your Page → Summary, not a Facebook profile URL."); return;
    }
    // The backend normalizes quoted tokens and Authorization/Bearer headers.
    void action(channel, { action: "instagram-token", accessToken: credentials.accessToken, ...(pageId ? { pageId } : {}) });
  }
  async function action(channel: Pick<ChannelStatus, "platform" | "slot">, data: Record<string, string>, method = "POST") {
    if (actionInFlight.current) return;
    const { platform, slot } = channel;
    actionInFlight.current = true;
    statusRevision.current++;
    setLoading(false); setBusy(channelKey(channel)); setNotice("");
    setBusyLabel(`${method === "DELETE" ? "Disconnecting" : data.action === "verify" ? "Checking" : data.action === "configure" ? "Saving" : "Connecting"} ${names[platform]}…`);
    try {
      const endpoint = `/api/channels/${platform}${method === "DELETE" && slot ? "?slot=secondary" : ""}`;
      const response = await fetch(endpoint, { method, headers: { "Content-Type": "application/json" },
        ...(method === "POST" ? { body: JSON.stringify(slot ? { ...data, slot } : data) } : {}) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "The channel action failed.");
      if (result.authorizationUrl) { window.location.assign(result.authorizationUrl); return; }
      statusRevision.current++;
      setChannels(result.channels);
      setCredentials((current) => ({ ...current, clientSecret: "", accessToken: "", pageId: "" }));
      setNotice(method === "DELETE" ? "Disconnected from Phoenix. You can also remove Phoenix access in your platform account settings." : data.action === "configure"
        ? platform === "instagram" ? result.channels?.find((item: ChannelStatus) => item.platform === "instagram" && !item.slot)?.connected
          ? "App credentials saved. Your Instagram token connection is retained."
          : "App credentials saved. Connect Instagram with a token from the same app."
        : "App credentials saved. Enable YouTube uploads to authorize your channel."
        : "Connection verified successfully.");
      if (data.action === "instagram-token" || data.action === "facebook-page" || method === "DELETE") setSetup(null);
    } catch (error) { setNotice(error instanceof Error ? error.message : "The channel action failed."); await load(); }
    finally { actionInFlight.current = false; setBusy(null); }
  }

  function secondInstagram(channel: ChannelStatus): ChannelStatus {
    return { platform: "instagram", slot: "secondary", configured: channel.configured,
      hasClientSecret: channel.hasClientSecret, clientId: channel.clientId, redirectUri: channel.redirectUri,
      oauthAvailable: false, connected: false, state: "not_connected", publishReady: false,
      publishReason: "Connect the Facebook Page linked to your second professional Instagram account." };
  }
  const primaryInstagram = channels.find(item => item.platform === "instagram" && !item.slot);
  const cards = setup === "instagram:secondary" && primaryInstagram && !channels.some(item => channelKey(item) === setup)
    ? [...channels, secondInstagram(primaryInstagram)] : channels;

  return <section id="channels" className="scroll-mt-5 rounded-2xl border border-[#c4cfb5] bg-[#fffdf7] p-5 text-[#1e2719]">
    <div className="flex items-start justify-between gap-3"><div><h2 className="flex items-center gap-2 font-semibold"><Link2 className="h-4 w-4 text-[#365122]"/>Your channels</h2><p className="mt-1 text-xs leading-5 text-[#59634d]">Connect your channels for reviewed uploads.</p></div><button className={button} onClick={() => void load()} disabled={loading || Boolean(busy)} aria-label="Refresh channel status"><RefreshCw className="h-3.5 w-3.5"/></button></div>
    <p className="mt-1 text-xs leading-5 text-[#59634d]">Phoenix shows reminders while the app is open, starting seven days before a known renewal date.</p>
    {notice && <p role="status" className="mt-3 rounded-lg border border-[#b6c4a3] bg-[#edf1e5] p-3 text-xs leading-5 text-[#365122]">{notice}</p>}
    {loading ? <div className="mt-4"><StudioActivity label="Loading channels…" /></div> : <div className={`mt-4 grid gap-3 ${compact ? "" : "xl:grid-cols-2"}`}>
      {cards.map((channel) => {
        const platform = channel.platform, Icon = platform === "youtube" ? Play : platform === "facebook" ? Link2 : Camera;
        const key = channelKey(channel);
        const secondary = channel.slot === "secondary";
        const canAdd = !secondary && (platform === "youtube" || platform === "instagram") && (channel.connected || channel.state === "needs_attention")
          && !cards.some(item => item.platform === platform && item.slot === "secondary");
        const reminder = channelRenewalNotice(channel, checkedAt);
        return <div key={key} data-channel-card={key} className="rounded-xl border border-[#c4cfb5] bg-[#f5f7ef] p-4">
          <div className="flex items-center justify-between gap-2"><span className="flex items-center gap-2 text-sm font-semibold"><Icon className={`h-4 w-4 ${platform === "youtube" ? "text-[#b32c24]" : "text-[#a72f69]"}`}/>{names[platform]}{secondary && " · second channel"}</span><span className={`rounded-full px-2 py-1 text-[10px] font-semibold ${channel.connected ? "bg-[#e0f0df] text-[#245b2e]" : "bg-[#fff0ce] text-[#80571b]"}`}>{channel.connected ? "Connected" : channel.publishReady ? "Renew on Post" : channel.state === "needs_attention" ? "Reconnect needed" : "Not connected"}</span></div>
          <p className="mt-2 text-xs text-[#59634d]">{channel.name || (secondary ? "Choose your second account" : platform === "instagram" ? `Intended account: ${socialHandle("instagram")}` : platform === "facebook" ? "Connect the Page linked to your verified Instagram account" : "Choose your YouTube channel")}</p>
          {channel.error && <p className="mt-2 text-xs text-[#80571b]">{channel.error}</p>}
          <p className={`mt-2 text-xs ${channel.publishReady ? "text-[#245b2e]" : "text-[#59634d]"}`}>{channel.publishReason || (channel.publishReady ? "Ready for confirmed uploads" : "Uploading is not authorized yet.")}</p>
          {channel.state !== "not_connected" && <div className="mt-3 space-y-2 text-xs leading-5 text-[#59634d]">
            <dl><ExpiryDate label={platform === "facebook" ? "Facebook User token expires" : "Access token expires"} value={channel.accessExpiresAt} />
              {platform === "youtube" && channel.accessRenewsAutomatically ? <ExpiryDate label="Google authorization expires" value={channel.refreshExpiresAt} /> : null}
              {platform !== "youtube" && channel.loginType === "facebook" ? <ExpiryDate label="Meta data access expires" value={channel.dataAccessExpiresAt} /> : null}
            </dl>
            {platform === "youtube" && channel.accessRenewsAutomatically && <p>Phoenix renews short-lived access when you check the connection or use a feature that needs fresh access. Google may revoke access before a reported deadline.</p>}
            {platform !== "youtube" && channel.loginType === "facebook" && (!channel.accessExpiresAt || !channel.dataAccessExpiresAt) && <p>{channel.configured ? "Use Check connection to look for expiry dates from Meta." : "Save the same Meta app ID and secret in Connection setup, then use Check connection to look for expiry dates."}</p>}
            {reminder ? <p role="status" className="rounded-lg border border-[#d8b871] bg-[#fff0ce] p-2 text-[#714917]"><strong>{reminder}</strong> {reconnectSteps[platform]}</p>
              : <details><summary className="cursor-pointer font-medium">How to renew</summary><p className="mt-1">{reconnectSteps[platform]}</p></details>}
          </div>}
          {busy === key && <StudioActivity label={busyLabel} />}
          <div className="mt-3 flex flex-wrap gap-2">
            {(channel.connected || channel.state === "needs_attention") && <><button className={button} disabled={Boolean(busy)} onClick={() => void action(channel, { action: "verify" })}><RefreshCw className="h-3 w-3"/>Check connection</button><button className={button} disabled={Boolean(busy)} onClick={() => void action(channel, {}, "DELETE")}>Disconnect</button></>}
            {!channel.connected && !(secondary && setup === key) && <button className={button} disabled={Boolean(busy)} onClick={() => channel.configured && channel.oauthAvailable ? void action(channel, { action: "connect", ...(secondary && platform === "youtube" ? { intent: "upload" } : {}) }) : showSetup(channel)}>{platform === "facebook" ? "Connect linked Facebook Page" : `Connect ${names[platform]}`}</button>}
            {platform === "youtube" && !channel.publishReady && <button className={button} disabled={Boolean(busy)} onClick={() => channel.configured ? void action(channel, { action: "connect", intent: "upload" }) : showSetup(channel)}>Enable YouTube uploads</button>}
            {canAdd && <button type="button" className={button} disabled={Boolean(busy)} onClick={() => {
              if (platform === "instagram") showSetup(secondInstagram(channel));
              else if (channel.configured) void action({ platform, slot: "secondary" }, { action: "connect", intent: "upload" });
              else showSetup(channel);
            }}>{platform === "youtube" ? "Add another YouTube channel" : "Add another Instagram account"}</button>}
            <a className={button} href={platform === "youtube" ? "https://www.youtube.com/upload" : platform === "facebook" ? "https://business.facebook.com/" : "https://www.instagram.com/"} target="_blank" rel="noopener noreferrer">{platform === "youtube" ? "Open YouTube upload" : platform === "facebook" ? "Open Meta Business Suite" : "Open Instagram · Create"}<ExternalLink className="h-3 w-3"/></a>
            <button className={button} disabled={Boolean(busy)} onClick={() => showSetup(channel)}>{setup === key ? "Close setup" : "Connection setup"}</button>
          </div>
          {setup === key && <div className="mt-4 space-y-3 border-t border-[#c4cfb5] pt-4">
            {channel.verifiedAt && <p className="text-[10px] text-[#59634d]">Last verified {new Date(channel.verifiedAt).toLocaleString()}</p>}
            {platform === "facebook" ? <>
              <p className="text-xs leading-5 text-[#59634d]">Phoenix verifies only the Facebook Page already linked to your connected Instagram account. Personal profiles and other Pages cannot be selected. Connecting does not publish a video.</p>
              <p className="text-xs leading-5 text-[#59634d]">The Facebook User token needs pages_show_list, pages_read_engagement and pages_manage_posts for that Page, plus permission to create content. Identity verification alone does not enable posting. If the saved Instagram token lacks these permissions, authorize them in the same Meta app and paste a fresh User token below.</p>
              <p className="text-xs leading-5 text-[#59634d]">Phoenix uses the Meta app ID and App Secret saved with Instagram to request up to 60 days of Facebook User access. Meta decides the actual lifetime; Phoenix verifies the returned expiry before saving the linked Page connection.</p>
              {!channel.configured && <div className="space-y-2"><p className="text-xs leading-5 text-[#59634d]">Save the same app&apos;s ID and App Secret in Instagram → Connection setup → Meta app credentials first.</p>{channels.some(item => item.platform === "instagram") && <button type="button" className={button} disabled={Boolean(busy)} onClick={() => { const instagram = channels.find(item => item.platform === "instagram"); if (instagram) showSetup(instagram); }}>Open Instagram Meta app credentials</button>}</div>}
              <a className="inline-flex items-center gap-1 text-xs text-[#365122] underline" href="https://developers.facebook.com/tools/explorer/" target="_blank" rel="noopener noreferrer">Open Graph API Explorer · Facebook User token<ExternalLink className="h-3 w-3"/></a>
              <form className="space-y-3" onSubmit={event => { event.preventDefault(); if (!busy) void action(channel, { action: "facebook-page", ...(credentials.accessToken.trim() ? { accessToken: credentials.accessToken } : {}) }); }}>
                <label className="block text-xs">Fresh Facebook User token (optional)<input type="password" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={16000} className={field} value={credentials.accessToken} onChange={event => setCredentials({ ...credentials, accessToken: event.target.value })} placeholder="Leave blank to check the saved linked-account token"/></label>
                <button type="submit" className={button} disabled={Boolean(busy)}>Verify and connect linked Page</button>
              </form>
            </> : platform === "youtube" ? <><p className="text-xs leading-5 text-[#59634d]">For first-time setup, enable YouTube Data API v3 and create a Web application OAuth client in Google Cloud. Google grants for external apps in Testing typically expire after seven days. For renewal, use Authorize YouTube uploads with the account that owns your channel. For a new client, register the redirect URI below.</p><code className="block break-all rounded-lg bg-[#edf1e5] p-2 text-[11px] text-[#59634d]">{channel.redirectUri}</code><a className="inline-flex items-center gap-1 text-xs text-[#365122] underline" href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noopener noreferrer">Open Google credentials<ExternalLink className="h-3 w-3"/></a><p className="text-xs text-[#59634d]">Connect verifies your channel with read-only access. Enable YouTube uploads requests separate upload consent; connecting alone never publishes anything or enables a paid AI service.</p></> : <>
              <p className="text-xs leading-5 text-[#59634d]">Use a Creator or Business account. An Instagram Login token connects directly without a Facebook Page, but this local-file uploader currently supports Facebook Login. Link your professional Instagram account to its Facebook Page and authorize that Page.</p>
              <p className="text-xs leading-5 text-[#59634d]">For uploading from Graph API Explorer, grant instagram_basic, instagram_content_publish, pages_show_list and pages_read_engagement. Add instagram_manage_insights for automatic video performance feedback. Page roles granted through Business Manager may additionally require ads_read. An accepted identity-only token is not publishing permission.</p>
              <a className="inline-flex items-center gap-1 text-xs text-[#365122] underline" href="https://developers.facebook.com/tools/explorer/" target="_blank" rel="noopener noreferrer">Open Graph API Explorer · Facebook Login tokens<ExternalLink className="h-3 w-3"/></a>
              <form onSubmit={(event) => { event.preventDefault(); if (!busy) connectInstagram(channel); }} className="space-y-3">
                <label className="block text-xs">Instagram access token<input type="password" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={16000} className={field} value={credentials.accessToken} onChange={(event) => setCredentials({ ...credentials, accessToken: event.target.value })} placeholder="Paste token or Authorization: Bearer header"/></label>
                <label className="block text-xs">Facebook Page ID (optional)<input type="text" inputMode="numeric" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={30} pattern="[0-9]{5,30}" className={field} value={credentials.pageId} onChange={(event) => setCredentials({ ...credentials, pageId: event.target.value })} placeholder="For a Page missing from Meta’s automatic list"/></label>
                <p className="text-xs leading-5 text-[#59634d]">Find the actual Page ID in Meta Business Suite → Settings → Business assets → your Page → Summary. The ID in a Facebook profile URL may be different. Phoenix verifies the Page and its linked Instagram account before saving.</p>
                <button type="submit" className={button} disabled={Boolean(busy)}>Verify and connect Instagram</button>
              </form>
              <p className="text-xs text-[#59634d]">Local HTTP is supported for token verification. No token is displayed in connection status and nothing is posted by connecting.</p>
            </>}
            {platform === "instagram" && !secondary && <div className="space-y-2"><h3 className="text-xs font-semibold">Meta app credentials · location search and linked Page</h3><p className="text-xs leading-5 text-[#59634d]">Use App settings → Basic in the same Meta app that issued your saved Facebook Login token. These fields work on localhost; adding the app for the first time retains that token connection. Facebook also uses these credentials to request and verify its User token lifetime. Name lookup also needs Meta&apos;s Pages Search access. No ads, payment or publishing happens here.</p><a className="inline-flex items-center gap-1 text-xs text-[#365122] underline" href="https://developers.facebook.com/apps/" target="_blank" rel="noopener noreferrer">Open Meta app settings<ExternalLink className="h-3 w-3"/></a></div>}
            {platform !== "facebook" && !secondary && <form onSubmit={(event) => { event.preventDefault(); if (!busy) void action(channel, { action: "configure", clientId: credentials.clientId, clientSecret: credentials.clientSecret }); }} className="space-y-3">
              <label className="block text-xs">{platform === "youtube" ? "OAuth client ID" : "Meta app ID"}<input className={field} value={credentials.clientId} onChange={(event) => setCredentials({ ...credentials, clientId: event.target.value })} autoComplete="off" maxLength={500} required/></label>
              <label className="block text-xs">{platform === "youtube" ? "OAuth client secret" : "Meta app secret"}<input type="password" className={field} value={credentials.clientSecret} onChange={(event) => setCredentials({ ...credentials, clientSecret: event.target.value })} autoComplete="off" maxLength={2000} placeholder={channel.hasClientSecret ? "Saved · leave blank to keep" : "Enter the app secret"} required={!channel.hasClientSecret}/></label>
              {channel.clientId && credentials.clientId.trim() !== channel.clientId && <p className="text-xs text-[#80571b]">{platform === "instagram"
                ? "Changing the Meta app ID disconnects the saved Instagram accounts and linked Facebook Page."
                : "Changing the OAuth client ID disconnects the saved YouTube channels."} Reconnect after saving.</p>}
              <div className="flex flex-wrap gap-2"><button type="submit" className={button} disabled={Boolean(busy) || !credentials.clientId.trim()}>Save app credentials</button>{channel.configured && channel.oauthAvailable && <button type="button" className={button} disabled={Boolean(busy)} onClick={() => void action(channel, { action: "connect", ...(platform === "youtube" ? { intent: "upload" } : {}) })}>{platform === "youtube" ? "Authorize YouTube uploads" : `Connect ${names[platform]}`}</button>}</div>
            </form>}
            <p className="text-[10px] leading-4 text-[#59634d]">Secrets are encrypted in this computer&apos;s private storage. Each finished video asks for your final approval before any upload. Manual download and posting links remain available.</p>
          </div>}
        </div>;
      })}
    </div>}
  </section>;
}
