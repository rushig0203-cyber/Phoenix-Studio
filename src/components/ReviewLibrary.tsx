"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { FolderOpen, Info, Play, RotateCcw, Search, Trash2 } from "lucide-react";
import type { ReviewFile } from "@/lib/reviewFiles";
import { reviewEpisode } from "@/lib/reviewEpisode";
import { REVIEW_POSTER_POLICY } from "@/lib/reviewPosterPolicy";
import ReviewPlayer, { reviewTarget } from "./ReviewPlayer";
import PostingActions from "./PostingActions";
import ReviewStorageSummary from "./ReviewStorageSummary";
import StudioActivity from "./StudioActivity";
import { STOCK_PROVIDER_NAMES, stockPostingCredits } from "@/lib/stockProviders";

const pageSize = 6;
const stockSource = (file: ReviewFile) => file.source.kind !== "upload" || file.source.filename.startsWith("stock-");
const footageReview = (file: ReviewFile) => stockSource(file) && !file.delivery?.creationType?.startsWith("children") && !file.audience.startsWith("kids");
const category = (file: ReviewFile) => file.editedFrom ? "edited" : file.delivery?.creationType?.startsWith("children") || file.audience.startsWith("kids") ? "children" : stockSource(file) ? "stock" : "source";
const categoryNames: Record<string, string> = { children: "Children’s animation", stock: "Stock video", source: "Source clip", edited: "Edited copy" };
type LibraryView = "generated" | "posted" | "episodes";
const viewNames: Record<LibraryView, string> = { generated: "Generated", posted: "Posted", episodes: "Episode clips" };
const searchText = (file: ReviewFile) => `${file.title} ${file.quality.hashtags.join(" ")} ${file.quality.postCopy || ""}`.toLowerCase();

const seconds = (value?: number) => {
  if (value === undefined || !Number.isFinite(value)) return "";
  const rounded = Math.max(0, Math.round(value));
  return `${Math.floor(rounded / 60)}:${String(rounded % 60).padStart(2, "0")}`;
};

function Poster({ file, onPlay }: { file: ReviewFile; onPlay: () => void }) {
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const output = file.outputs[reviewTarget(file)];
  const validDimensions = typeof output?.width === "number" && Number.isFinite(output.width) && output.width > 0
    && typeof output.height === "number" && Number.isFinite(output.height) && output.height > 0;
  const portrait = validDimensions && output.height > output.width;
  const identity = `${file.id}:${reviewTarget(file)}:${file.updatedAt}:${REVIEW_POSTER_POLICY}`;
  useEffect(() => { setFailed(false); setAttempt(0); }, [identity]);
  useEffect(() => {
    if (!failed || attempt >= 3) return;
    // A deferred decoder is not a permanently broken video. Bound retries and
    // clean the timer on navigation; never mount a hidden video as a fallback.
    let retried = false;
    const retry = () => {
      if (retried || document.hidden) return;
      retried = true;
      setAttempt(value => value + 1); setFailed(false);
    };
    const timer = window.setTimeout(retry, [10_000, 30_000, 60_000][attempt]);
    document.addEventListener("visibilitychange", retry);
    return () => { window.clearTimeout(timer); document.removeEventListener("visibilitychange", retry); };
  }, [failed, attempt, identity]);
  return <button type="button" onClick={onPlay} aria-label={`Preview ${file.title}`} className={`group relative flex w-full items-center justify-center overflow-hidden rounded-xl bg-[#26331f] text-white ${portrait ? "mx-auto max-w-[9rem]" : "mx-auto max-w-lg"}`} style={{ aspectRatio: validDimensions ? `${output.width} / ${output.height}` : "16 / 9" }}>
    {!failed ? <Image unoptimized src={`/api/review-files/${file.id}/poster?target=${reviewTarget(file)}&v=${encodeURIComponent(file.updatedAt)}&attempt=${attempt}&policy=${REVIEW_POSTER_POLICY}`} alt="" fill sizes={portrait ? "144px" : "(max-width: 767px) calc(100vw - 40px), 384px"} className="object-contain" loading="lazy" onError={() => setFailed(true)} /> : null}
    <span className={`flex items-center gap-2 rounded-full bg-black/65 text-xs font-semibold transition group-hover:bg-black/85 ${failed ? "relative px-4 py-2" : "absolute bottom-2.5 right-2.5 p-2.5"}`}><Play className="h-4 w-4" /><span className={failed ? "" : "sr-only"}>{failed ? "Open video preview" : "Play preview"}</span></span>
  </button>;
}

export default function ReviewLibrary({ files, loading, onRefresh }: { files: ReviewFile[]; loading: boolean; onRefresh: () => Promise<void> }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [view, setView] = useState<LibraryView>("generated");
  const [episodeId, setEpisodeId] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [trashOpen, setTrashOpen] = useState(false);
  const [trash, setTrash] = useState<ReviewFile[]>([]);
  const [trashLoading, setTrashLoading] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [undoId, setUndoId] = useState<string | null>(null);
  const [locallyTrashed, setLocallyTrashed] = useState<Set<string>>(() => new Set());
  const inFlight = useRef(false);

  async function loadTrash() {
    setTrashLoading(true);
    try {
      const response = await fetch("/api/review-files?trash=1", { cache: "no-store" });
      if (!response.ok) throw new Error("Could not load Trash. Try opening it again.");
      setTrash(await response.json());
    } catch (error) { setError(error instanceof Error ? error.message : "Could not reach Trash."); }
    finally { setTrashLoading(false); }
  }

  async function move(file: ReviewFile, restore = false) {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(file.id); setError("");
    try {
      // Only this click handler confirms. The API never opens another prompt.
      if (!restore && !window.confirm(`Move “${file.title}” to Trash? You can restore it later.`)) return;
      const response = await fetch(`/api/review-files/${file.id}`, restore
        ? { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "restore" }) }
        : { method: "DELETE" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not update the review file.");
      if (restore) { setLocallyTrashed(ids => { const next = new Set(ids); next.delete(file.id); return next; }); setTrash(items => items.filter(item => item.id !== file.id)); setUndoId(null); }
      else { setLocallyTrashed(ids => new Set(ids).add(file.id)); setPreviewId(current => current === file.id ? null : current); setUndoId(file.id); setTrash(items => [file, ...items.filter(item => item.id !== file.id)]); }
      setNotice(restore ? `Restored “${file.title}”.` : `Moved “${file.title}” to Trash. The MP4 and editing files are retained on disk.`);
      await onRefresh();
    } catch (error) { setError(error instanceof Error ? error.message : "Could not reach the local server."); }
    finally { inFlight.current = false; setBusy(null); }
  }

  async function shortcut() {
    try {
      const response = await fetch("/api/review-files/shortcut", { method: "POST" });
      if (!response.ok) throw new Error("Could not create the Desktop shortcut.");
      setNotice("Review Files shortcut created on your Desktop.");
    } catch (error) { setError(error instanceof Error ? error.message : "Could not reach the local server."); }
  }

  // An older in-flight poll must not briefly bring a just-deleted card back.
  const available = files.filter(file => !locallyTrashed.has(file.id));
  const byId = new Map(files.map(file => [file.id, file]));
  const episodes = new Map<string, { title: string; clips: Array<{ file: ReviewFile; start: number }> }>();
  const posted: ReviewFile[] = [], generated: ReviewFile[] = [];
  for (const file of available) {
    const episode = reviewEpisode(file, byId);
    if (episode) {
      const folder = episodes.get(episode.id) ?? { title: episode.title, clips: [] };
      folder.clips.push({ file, start: episode.start });
      if (file.episode) folder.title = file.episode.title;
      episodes.set(episode.id, folder);
    } else {
      (file.publication?.status === "POSTED" && file.publication.postedTo.length ? posted : generated).push(file);
    }
  }
  const search = query.trim().toLowerCase();
  const filtered = search !== "" || filter !== "all";
  const episodeView = !trashOpen && view === "episodes";
  const openEpisode = episodeView && episodeId ? episodes.get(episodeId) : undefined;
  const showFolders = episodeView && !openEpisode;
  const folders = showFolders ? [...episodes].filter(([, folder]) => folder.title.toLowerCase().includes(search) || folder.clips.some(({ file }) => searchText(file).includes(search))) : [];
  const episodeClips = openEpisode?.clips.sort((a, b) => a.start - b.start).map(clip => clip.file) ?? [];
  const currentFiles = trashOpen ? trash : episodeView ? episodeClips : view === "posted" ? posted : generated;
  const visible = currentFiles.filter(file => (filter === "all" || category(file) === filter) && searchText(file).includes(search));
  const resultCount = showFolders ? folders.length : visible.length;
  const pages = Math.max(1, Math.ceil(resultCount / pageSize));
  const currentPage = Math.min(page, pages);
  const displayed = visible.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const preview = !trashOpen && available.find(file => file.id === previewId);
  const undoFile = trash.find(file => file.id === undoId);
  const viewCounts = { generated: generated.length, posted: posted.length, episodes: episodes.size };

  function openFolder(id: string | null) {
    setEpisodeId(id); setQuery(""); setFilter("all"); setPage(1); setPreviewId(null);
  }

  return <section id="library" aria-label="Review library" className="mt-8 scroll-mt-5 rounded-2xl border border-[#bfcaa6] bg-[#fffdf7] p-5 sm:p-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="relative flex items-center gap-2"><h2 className="text-2xl font-semibold">{trashOpen ? "Recoverable Trash" : "Your videos"} <span className="text-base font-normal text-[#687657]">· {trashOpen ? trash.length : available.length}</span></h2>
        <details className="text-[#687657]">
          <summary aria-label="About your video library" title="About your video library" className="flex cursor-pointer list-none rounded-full p-1 hover:bg-[#edf1e5] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#394a2a] [&::-webkit-details-marker]:hidden"><Info aria-hidden="true" className="h-4 w-4" /></summary>
          <div className="absolute left-0 top-8 z-10 w-64 max-w-[calc(100vw-3rem)] space-y-2 rounded-xl border border-[#bdc7a5] bg-[#fffdf7] p-3 text-xs leading-5 shadow-lg">
            <p>Preview, edit, then post. Completed rendering still needs your visual and listening review.</p>
            <p>{view === "episodes" ? "Open an episode folder to see its uploaded-source clips in timeline order." : view === "posted" ? "Confirmed Instagram Reels, Facebook Page Reels or YouTube uploads made through Phoenix. Queued, failed and Story-only uploads are not counted." : "Videos without a confirmed Phoenix post. Downloading or posting outside Phoenix does not move a video to Posted automatically."}</p>
            <p>Only this page’s previews load; paging keeps every saved video available.</p>
          </div>
        </details>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm font-semibold"><button type="button" onClick={() => void shortcut()} className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[#cbd6dc] px-3 hover:bg-[#ebf1f3]"><FolderOpen className="h-4 w-4" />Desktop shortcut</button><button type="button" aria-pressed={trashOpen} onClick={() => { if (!trashOpen) void loadTrash(); setTrashOpen(value => !value); setQuery(""); setFilter("all"); setPage(1); setPreviewId(null); }} className={`inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[#cbd6dc] px-3 hover:bg-[#ebf1f3] ${trashOpen ? "bg-[#dde7e8]" : ""}`}><Trash2 className="h-4 w-4" />{trashOpen ? "Back to videos" : "Trash"}</button></div>
    </div>
    {!trashOpen ? <>
      <nav aria-label="Library views" className="mt-4 flex flex-wrap gap-2">
        {(["generated", "posted", "episodes"] as const).map(tab => <button key={tab} type="button" aria-pressed={view === tab} onClick={() => { setView(tab); openFolder(null); }} className={`min-h-10 rounded-full border border-[#cbd6dc] px-4 py-2 text-sm font-semibold ${view === tab ? "bg-primary text-primary-foreground" : "bg-white text-[#315264] hover:bg-[#ebf1f3]"}`}>{viewNames[tab]} · {viewCounts[tab]}</button>)}
      </nav>
    </> : null}
    <ReviewStorageSummary />
    {trashOpen ? <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Trash is recoverable. These files still use disk space; nothing here is permanently erased.</p> : null}
    {openEpisode ? <div className="mt-5">
      <button type="button" onClick={() => openFolder(null)} className="text-sm font-semibold underline">Back to episode folders</button>
      <h3 className="mt-2 break-words text-xl font-semibold">{openEpisode.title}</h3>
    </div> : null}
    <div className="mt-4 flex flex-wrap gap-3">
      <label className="flex min-w-0 flex-[1_1_14rem] items-center gap-2 rounded-xl border border-[#cbd6dc] bg-white px-3 text-[#315264] focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[#315f7b]"><Search aria-hidden="true" className="h-4 w-4 shrink-0" /><input aria-label={showFolders ? "Search episode folders" : "Search videos"} type="search" value={query} onChange={event => { setQuery(event.target.value); setPage(1); }} placeholder={showFolders ? "Search episode or clip titles" : "Search titles or hashtags"} className="w-full min-w-0 bg-transparent py-2.5 text-sm outline-none" /></label>
      {!episodeView ? <select aria-label="Video category" value={filter} onChange={event => { setFilter(event.target.value); setPage(1); }} className="min-h-10 rounded-xl border border-[#cbd6dc] bg-white px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#315f7b]"><option value="all">All video types</option>{Object.entries(categoryNames).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select> : null}
      {filtered ? <button type="button" onClick={() => { setQuery(""); setFilter("all"); setPage(1); }} className="rounded-lg border border-[#bdc7a5] px-3 py-2 text-sm">Clear filters</button> : null}
    </div>
    {resultCount ? <p className="mt-3 text-xs text-[#687657]">Showing {(currentPage - 1) * pageSize + 1}–{Math.min(currentPage * pageSize, resultCount)} of {resultCount}{filtered ? " matching" : ""} {showFolders ? "folders" : episodeView ? "clips" : "videos"}.</p> : null}
    {notice ? <div role="status" className="mt-3 rounded-lg bg-[#edf3de] p-3 text-sm">{notice} {undoFile ? <button type="button" disabled={busy !== null} onClick={() => void move(undoFile, true)} className="ml-2 font-bold underline">Undo</button> : null}</div> : null}
    {error ? <p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p> : null}
    {!resultCount ? loading || trashLoading ? <StudioActivity label="Loading videos…" /> : <p className="mt-5 text-sm text-[#687657]">{filtered ? showFolders ? "No episode folders match this search." : "No videos match these filters. Clear filters to see videos in this view." : trashOpen ? "Trash is empty." : episodeView ? "No episode clips yet. Process an uploaded video to create a folder here." : view === "posted" ? "No confirmed posts yet." : posted.length ? "Open Posted to find your posted videos." : episodes.size ? "Open Episode clips to find your clips." : "No finished videos yet."}</p> : showFolders ? <ul className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
      {folders.slice((currentPage - 1) * pageSize, currentPage * pageSize).map(([id, folder]) => <li key={id}>
        <button type="button" onClick={() => openFolder(id)} className="flex w-full items-center gap-3 rounded-xl border border-[#d3dfe3] bg-[#f3f6f6] p-4 text-left hover:bg-[#e7eff1] focus-visible:outline-2 focus-visible:outline-[#315f7b]">
          <FolderOpen aria-hidden="true" className="h-5 w-5 shrink-0 text-[#315f7b]" />
          <span className="min-w-0 break-words text-sm font-semibold">{folder.title}<span className="block text-xs font-normal text-[#687657]">{folder.clips.length} {folder.clips.length === 1 ? "clip" : "clips"}</span></span>
        </button>
      </li>)}
    </ul> : <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {displayed.map(file => {
        const output = file.outputs[reviewTarget(file)];
        const format = file.delivery?.aspect || file.processing?.format || "Original";
        const mediaInfo = [seconds(output?.duration), format].filter(Boolean).join(" · ");
        return <article key={file.id} className="review-library-card flex min-w-0 flex-col rounded-xl border border-[#d5ddbe] bg-[#fafbf3] p-3">
          {!trashOpen ? <div className="grid min-h-40 min-w-0 place-items-center rounded-2xl border border-[#d8e2e6] bg-[#e9eff1] p-2.5 sm:min-h-[17.5rem]"><Poster file={file} onPlay={() => setPreviewId(file.id)} /></div> : null}
          <h3 className="mt-3 break-words text-base font-semibold leading-snug text-[#233743]">{file.title}</h3>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#52616a]">
            <span className="rounded-full bg-[#e8eef0] px-2 py-0.5 font-medium text-[#315264]">{categoryNames[category(file)]}</span>
            <span className="tabular-nums">{mediaInfo}</span>
          </div>
          {file.publication?.status === "POSTED" && file.publication.postedTo.length ? <p className="mt-2 text-xs font-semibold text-[#394a2a]">Posted to {file.publication.postedTo.map((post, index) => <span key={`${post.platform}:${post.remoteId}`}>{index ? " · " : ""}{post.remoteUrl ? <a href={post.remoteUrl} target="_blank" rel="noreferrer" className="underline">{post.platform === "instagram" ? "Instagram" : post.platform === "facebook" ? "Facebook Page" : "YouTube"} ↗</a> : post.platform === "instagram" ? "Instagram" : post.platform === "facebook" ? "Facebook Page" : "YouTube"}</span>)}</p> : file.publication?.previouslyPostedTo?.length ? <p className="mt-2 text-xs text-amber-800">An earlier version was posted; this output is new or changed.</p> : null}
          {file.publication?.inspectionIssue ? <p className="mt-2 text-xs text-amber-800">Posting history could not be confirmed. Check the channel before posting again.</p> : null}
          {file.series ? <p className="mt-1 text-xs text-[#687657]">Part {file.series.episodeNumber} of {file.series.episodeCount}</p> : null}
          {file.monetizationReview?.status === "NEEDS_CHANGES" || file.audience.startsWith("kids") ? <p className="mt-2 text-xs text-[#a06b29]">{file.monetizationReview?.status === "NEEDS_CHANGES" ? "Needs changes" : ""}{file.audience.startsWith("kids") ? `${file.monetizationReview?.status === "NEEDS_CHANGES" ? " · " : ""}Made for kids` : ""}</p> : null}
          {!trashOpen ? <>
            <div className="mt-3 flex flex-wrap gap-2 text-xs font-bold"><Link href={`/dashboard/edit/${file.id}`} className="inline-flex min-h-9 items-center rounded-full bg-primary px-3 py-2 text-primary-foreground">Edit video</Link>{file.publication?.status === "POSTED" && file.publication.postedTo.length > 0 ? <a href={`#insights?review=${encodeURIComponent(file.id)}`} aria-label={`Insights for ${file.title}`} className="inline-flex min-h-9 items-center rounded-full border border-[#cbd6dc] px-3 py-2 text-[#315264] hover:bg-[#ebf1f3]">Insights</a> : null}</div>
            {file.publication?.status === "POSTED" ? <details className="mt-3 text-xs"><summary className="cursor-pointer font-semibold">Posting tools</summary><PostingActions file={file} /></details> : <PostingActions file={file} />}
            {stockPostingCredits(file).length ? <details className="mt-3 text-xs text-[#526044]"><summary className="cursor-pointer font-semibold">Required footage credits</summary><p className="mt-2">Include these credits whenever you upload the downloaded video. Phoenix includes them in its posting copy.</p>{stockPostingCredits(file).map(credit => <p key={credit} className="mt-2 break-words">{credit}</p>)}</details> : null}
            <details className="mt-3 border-t border-[#dbe1cc] pt-3 text-xs text-[#526044]"><summary className="cursor-pointer font-semibold">Posting details & quality notes</summary><div className="mt-3 space-y-3 leading-5">
              <p>{file.quality.captions[0] || "No caption text recorded."}</p>
              {file.quality.storyboard?.length ? <div><p className="font-semibold">Narration-timed visual plan</p><ol className="mt-2 space-y-3">{file.quality.storyboard.map((shot, index) => <li key={index}>
                <p className="font-medium">{shot.start.toFixed(1)}–{shot.end.toFixed(1)}s · {shot.query}</p>
                <p>{shot.narration}</p>
                {shot.timing === "within-caption-estimate" ? <p className="text-amber-800">Timing estimated within a caption line.</p> : null}
                {shot.still ? <p><a href={shot.still.sourcePage} target="_blank" rel="noreferrer" className="underline">Reference photo ↗</a> · {shot.still.creator} · {shot.still.licence}</p>
                  : shot.sourcePage ? <a href={shot.sourcePage} target="_blank" rel="noreferrer" className="underline">Original stock footage ↗</a> : null}
              </li>)}</ol></div> : file.quality.visualBrief?.length ? <div><p className="font-semibold">Legacy visual search brief · not timed to narration</p><ol className="list-inside list-decimal">{file.quality.visualBrief.map((term, index) => <li key={`${index}-${term}`}>{term}</li>)}</ol></div> : null}
              {file.processing && !footageReview(file) ? <p>{file.processing.scoreKind === "script-checks" || file.source.filename.startsWith("local-cartoon-") ? "Text checks only—not animation or singing quality." : "Manager recommendation—not a prediction of views."} {file.processing.reason}</p> : null}
              {file.quality.visualSources?.map(source => <a key={`${source.provider}:${source.providerMediaId}`} className="mr-2 inline-block underline" href={source.providerUrl} target="_blank" rel="noreferrer">{STOCK_PROVIDER_NAMES[source.provider]} #{source.providerMediaId}</a>)}
              {file.quality.warning ? <p className="text-amber-800">{file.quality.warning}</p> : null}
              {file.delivery?.creationType === "children-song" && file.quality.audio === "local-narration-music" ? <p className="text-amber-800">Older speech-only song: narration is not singing. Use a sung recording for a new version.</p> : null}
              <p>{file.monetizationReview?.warning || "Review the full video and rights before posting. Earnings are not guaranteed."}</p>
              {!footageReview(file) ? <Link href={`/dashboard/manager?review=${file.id}`} className="block font-bold underline">Rate this video / guide the manager</Link> : null}
            </div></details>
          </> : null}
          <div className="mt-auto flex justify-end pt-3"><button type="button" disabled={busy !== null} aria-label={`${trashOpen ? "Restore" : "Move to Trash"}: ${file.title}`} onClick={() => void move(file, trashOpen)} className="inline-flex min-h-9 items-center gap-1.5 rounded-full px-2 text-xs font-semibold text-[#8b4a32] hover:bg-[#f4e9e2] disabled:opacity-50">{trashOpen ? <RotateCcw className="h-3.5 w-3.5" /> : <Trash2 className="h-3.5 w-3.5" />}{busy === file.id ? "Saving…" : trashOpen ? "Restore video" : "Move to Trash"}</button></div>
        </article>;
      })}
    </div>}
    {pages > 1 ? <nav aria-label="Video pages" className="mt-5 flex items-center justify-center gap-4 text-sm"><button type="button" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)} className="rounded-lg border px-3 py-2 disabled:opacity-40">Previous</button><span>Page {currentPage} of {pages}</span><button type="button" disabled={currentPage >= pages} onClick={() => setPage(currentPage + 1)} className="rounded-lg border px-3 py-2 disabled:opacity-40">Next</button></nav> : null}
    {preview ? <ReviewPlayer key={preview.id} file={preview} onClose={() => setPreviewId(null)} /> : null}
  </section>;
}
