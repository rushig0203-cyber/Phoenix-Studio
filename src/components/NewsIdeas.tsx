"use client";
import { useEffect, useRef, useState } from "react";
import type { NewsIdea } from "@/lib/newsResearch";
export default function NewsIdeas({ onChoose, selectedId, disabled = false }: { onChoose: (idea: NewsIdea) => void; selectedId?: string; disabled?: boolean }) {
  const [items, setItems] = useState<NewsIdea[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const lock = useRef(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  async function load() {
    if (lock.current) return; lock.current = true; setBusy(true); setError(""); setNotice("");
    const controller = new AbortController(); pending.current = controller;
    try {
      const response = await fetch(`/api/news-ideas${items.length ? "?refresh=1" : ""}`, { cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]) });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error || "News unavailable. Check that Phoenix is running, then try again.");
      if (!Array.isArray(data?.items) || !data.items.length) throw new Error("No recent usable reports were returned. Try again later; no headlines were invented.");
      if (controller.signal.aborted) return;
      const previous = new Set(items.map(item => item.id));
      const other = data.items.filter((item: NewsIdea) => !previous.has(item.id));
      setItems([...other, ...data.items.filter((item: NewsIdea) => previous.has(item.id))].slice(0, 8));
      if (items.length && !other.length) setNotice("The source returned no other recent reports. These are the available reports; no headlines were invented.");
    } catch (e) { if (!controller.signal.aborted) setError(e instanceof Error && e.name !== "TimeoutError" ? e.message : "News lookup timed out. Try again; your selected idea is kept."); }
    finally {
      if (pending.current === controller) { pending.current = null; lock.current = false; }
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return <section aria-label="World news suggestions" className="mt-3 rounded-xl border p-4">
    <div className="flex items-center justify-between gap-3"><h4 className="text-sm font-semibold">Recent world news</h4><button type="button" disabled={busy || disabled} onClick={() => void load()} className="rounded-lg border px-3 py-2 text-xs">{busy ? "Checking reports…" : items.length ? "Refresh reports" : "Find recent reports"}</button></div>
    <p className="mt-2 text-xs text-muted-foreground">Your writer reads the chosen BBC News report and credits it in the narration. Phoenix uses matching stock or labeled original illustrations.</p>
    {error ? <p role="alert" className="mt-2 text-sm text-red-800">{error}</p> : null}
    {notice ? <p role="status" className="mt-2 text-xs text-[#657153]">{notice}</p> : null}
    <div className="mt-3 grid gap-3 sm:grid-cols-2">{items.map(item => <article key={item.id} className="rounded-lg border p-3 text-sm"><h5 className="font-medium">{item.title}</h5><p className="mt-1 text-xs">{item.summary}</p><a className="mt-2 block text-xs underline" href={item.url} target="_blank" rel="noreferrer">BBC News · {new Date(item.publishedAt).toLocaleDateString()}</a><button type="button" disabled={disabled} aria-pressed={item.id === selectedId} onClick={() => onChoose(item)} className="mt-2 rounded-lg bg-primary px-3 py-2 text-xs text-primary-foreground">{item.id === selectedId ? "Selected" : "Use this report"}</button></article>)}</div>
  </section>;
}
