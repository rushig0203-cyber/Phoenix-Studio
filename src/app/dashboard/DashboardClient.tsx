"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FileVideo, RefreshCw, RotateCcw, Sparkles, Plus, FolderOpen, Settings, Film, Info, BarChart3 } from "lucide-react";
import SourceProcessor from "@/components/SourceProcessor";
import AICreation from "@/components/AICreation";
import { Button } from "@/components/ui/button";
import type { ReviewFile } from "@/lib/reviewFiles";
import { socialHandle } from "@/lib/socialAccounts";
import Link from "next/link";
import ChannelConnections from "@/components/ChannelConnections";
import ChannelExpiryReminder from "@/components/ChannelExpiryReminder";
import ReviewLibrary from "@/components/ReviewLibrary";
import ChannelInsights from "@/components/ChannelInsights";
import CreationDrafts from "@/components/CreationDrafts";
import JobProgress from "@/components/JobProgress";
import { creationWaitLabel, type CreationWait } from "@/lib/creationWait";
import StockReels from "@/components/StockReels";
import QuickTemplates from "@/components/QuickTemplates";
import { QUICK_TEMPLATE_STORAGE_KEY, parseQuickTemplateRequest, quickTemplateReview, type QuickTemplateRequest } from "@/lib/quickTemplates";
import { CONTENT_IDEAS, type ContentIdea } from "@/lib/contentIdeas";
import type { ReviewEditJob } from "@/lib/reviewEditTypes";
import type { CreationDraft } from "@/lib/creationDraftTypes";
import { creationWorkspace, insightReviewId, studioSection, type CreationWorkspace, type StudioSection } from "@/lib/studioNavigation";
import StudioActivity from "@/components/StudioActivity";
import StudioHealth, { type StudioHealthState } from "@/components/StudioHealth";
import ReviewPlayer from "@/components/ReviewPlayer";
import { completedTransitions } from "@/lib/creationIntent";
import PostingActions from "@/components/PostingActions";
import { dashboardHasPendingWork, dashboardMonitorReport, fetchDashboardSnapshot, startDashboardPolling } from "@/lib/dashboardMonitor";
import { refreshInstalledRelease } from "@/lib/releaseRefresh";
import { JOB_PAGE_SIZE, RECENT_FINISHED_JOBS, jobQueuePage, type JobFilter } from "@/lib/dashboardJobs";
import styles from "./studio.module.css";


const BOOK_REVIEW_SESSION_KEY = "phoenix-book-review";

type SourceJob = {
  id: string;
  title: string;
  status: string;
  progress: number;
  stage: string;
  completedClips?: number;
  totalClips?: number;
  attempts?: number;
  error?: string;
  createdAt: string;
  finishedAt?: string;
  stockSource?: { requestId: string };
  elapsedSeconds?: number;
  estimatedRemainingSeconds?: number;
};
type AiJob = {
  id: string;
  status: string;
  progress: number;
  stage?: string;
  nextAttemptAt?: string;
  wait?: CreationWait;
  error?: string;
  retryCount: number;
  manualRetryCount?: number;
  createdAt: string;
  finishedAt?: string;
  elapsedSeconds?: number;
  estimatedRemainingSeconds?: number;
  project: { title: string };
};
type DisplayJob = {
  id: string;
  reviewId?: string;
  outputId?: string;
  kind: "source" | "ai" | "edit";
  title: string;
  status: string;
  progress: number;
  detail: string;
  stage?: string;
  nextAttemptAt?: string;
  wait?: CreationWait;
  completedClips?: number;
  totalClips?: number;
  error?: string;
  createdAt: string;
  elapsedSeconds?: number;
  estimatedRemainingSeconds?: number;
};

function formatTime(totalSeconds: number) {
  const seconds = Math.max(0, Math.round(totalSeconds));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainder = seconds % 60;
  if (hours) return `${hours}h ${minutes}m`;
  if (minutes) return `${minutes}m ${remainder}s`;
  return `${remainder}s`;
}

function timing(job: DisplayJob) {
  if (job.status === "QUEUED") return creationWaitLabel(job.wait, job.nextAttemptAt) || "Waiting for the local worker";
  if (!job.elapsedSeconds) return "";
  const elapsed = `${formatTime(job.elapsedSeconds)} elapsed`;
  if (["RUNNING", "PROCESSING"].includes(job.status) && job.estimatedRemainingSeconds) {
    return `${elapsed} · about ${formatTime(job.estimatedRemainingSeconds)} remaining`;
  }
  return elapsed;
}

export default function DashboardClient() {
  const [section, setSection] = useState<StudioSection>("create");
  const [workspace, setWorkspace] = useState<CreationWorkspace>("reels");
  const [sourceOpen, setSourceOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [stockOpen, setStockOpen] = useState(false);
  const [insightReview, setInsightReview] = useState<string | undefined>();
  const [drafts, setDrafts] = useState<CreationDraft[]>([]);
  const navigate = useCallback((value: StudioSection) => { setSection(value); window.location.hash = value; }, []);
  useEffect(() => {
    const sync = () => {
      setSection(studioSection(window.location.hash));
      const mode = creationWorkspace(window.location.hash);
      setWorkspace(mode);
      if (mode === "clips") setSourceOpen(true);
      if (mode === "video") setAiOpen(true);
      setInsightReview(insightReviewId(window.location.hash));
      if (["#jobs", "#storyboards"].includes(window.location.hash)) document.getElementById("jobs")?.scrollIntoView({ block: "start" });
      else window.scrollTo(0, 0);
    };
    sync(); window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  useEffect(() => {
    if (section === "create" && ["#jobs", "#storyboards"].includes(window.location.hash)) {
      document.getElementById("jobs")?.scrollIntoView({ block: "start" });
    }
  }, [section]);
  const openWorkspace = useCallback((value: CreationWorkspace) => {
    setWorkspace(value); setSection("create");
    if (value === "clips") setSourceOpen(true);
    if (value === "video") setAiOpen(true);
    window.location.hash = value === "reels" ? "create" : `create?mode=${value}`;
  }, []);
  const closeWorkspace = useCallback((value: "clips" | "video") => {
    if (value === "clips") setSourceOpen(false); else setAiOpen(false);
    if (studioSection(window.location.hash) === "create" && creationWorkspace(window.location.hash) === value) openWorkspace("reels");
  }, [openWorkspace]);
  const [stockQuery, setStockQuery] = useState("");
  const [idea, setIdea] = useState<ContentIdea | null>(null);
  useEffect(() => {
    const value = CONTENT_IDEAS.find(item => item.id === new URLSearchParams(window.location.search).get("ideaId"));
    if (value?.workflow === "stock-reel") { setStockQuery(value.query); setStockOpen(true); openWorkspace("reels"); }
    else if (value) { setIdea(value); openWorkspace("video"); }
  }, [openWorkspace]);
  const [files, setFiles] = useState<ReviewFile[]>([]);
  const [preview, setPreview] = useState<ReviewFile | null>(null);
  const previewFile = preview ? files.find(file => file.id === preview.id) ?? preview : null;
  const previousJobs = useRef(new Map<string, string>());
  const [sourceJobs, setSourceJobs] = useState<SourceJob[]>([]);
  const reelActivityAt = useMemo(() => sourceJobs.reduce((latest, job) => {
    if (!job.stockSource || !["QUEUED", "PROCESSING", "COMPLETED"].includes(job.status)) return latest;
    const timestamp = job.status === "COMPLETED" ? job.finishedAt || job.createdAt : job.createdAt;
    return Math.max(latest, Date.parse(timestamp) || 0);
  }, 0), [sourceJobs]);
  const [aiJobs, setAiJobs] = useState<AiJob[]>([]);
  const [bookDraftId, setBookDraftId] = useState<string | null>(null);
  const bookDraft = drafts.find(draft => draft.id === bookDraftId);
  const bookJob = aiJobs.find(job => job.id === bookDraft?.approvedJobId);
  const bookNeedsAttention = bookDraft?.status === "FAILED" || bookJob?.status === "FAILED";
  const rememberBookDraft = useCallback((id: string | null) => {
    setBookDraftId(id);
    try {
      if (id) window.sessionStorage.setItem(BOOK_REVIEW_SESSION_KEY, id);
      else window.sessionStorage.removeItem(BOOK_REVIEW_SESSION_KEY);
    } catch { /* The accepted book still opens for review in this dashboard. */ }
  }, []);
  useEffect(() => {
    try {
      const id = window.sessionStorage.getItem(BOOK_REVIEW_SESSION_KEY);
      if (id && /^[a-f0-9-]{36}$/i.test(id)) setBookDraftId(id);
    } catch { /* The book remains accessible in the saved queue. */ }
  }, []);
  const [editJobs, setEditJobs] = useState<ReviewEditJob[]>([]);
  const [removingJob, setRemovingJob] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [monitorError, setMonitorError] = useState("");
  const [offline, setOffline] = useState(false);
  const offlineRef = useRef(false);
  const pendingWork = useRef(true);
  const monitorRequest = useRef<AbortController | null>(null);
  const [health, setHealth] = useState<StudioHealthState | null>(null);
  const [templateRequest, setTemplateRequest] = useState<QuickTemplateRequest | null>(null);
  const updateTemplateRequest = useCallback((value: QuickTemplateRequest | null) => {
    setTemplateRequest(value);
    try {
      if (value) localStorage.setItem(QUICK_TEMPLATE_STORAGE_KEY, JSON.stringify(value));
      else localStorage.removeItem(QUICK_TEMPLATE_STORAGE_KEY);
    } catch { /* The current visit still keeps the exact request and job. */ }
  }, []);
  useEffect(() => {
    try { setTemplateRequest(parseQuickTemplateRequest(localStorage.getItem(QUICK_TEMPLATE_STORAGE_KEY))); } catch { /* Storage can be disabled. */ }
  }, []);
  const [loading, setLoading] = useState(true);
  const [jobFilter, setJobFilter] = useState<JobFilter | null>(null);
  const [jobPage, setJobPage] = useState(1);
  const [showOlderFinished, setShowOlderFinished] = useState(false);
  const [retrying, setRetrying] = useState<string | null>(null);
  const jobActionInFlight = useRef(false);
  const refreshInFlight = useRef<Promise<void> | null>(null);
  const monitorMounted = useRef(true);

  const load = useCallback(async (silent = false) => {
    if (silent && document.hidden) return;
    if (!silent) setLoading(true);
    if (refreshInFlight.current) {
      try {
        await refreshInFlight.current;
      } finally {
        if (!silent && monitorMounted.current) setLoading(false);
      }
      return;
    }

    const controller = new AbortController(); monitorRequest.current = controller;
    const request = (async () => {
    try {
      // A failed edit-queue poll must not blank the independent video library.
      const results = await fetchDashboardSnapshot(controller.signal);
      if (!monitorMounted.current || controller.signal.aborted) return;
      const [review, source, ai, edits, preparation, studio] = results;
      pendingWork.current = dashboardHasPendingWork(results);
      if (review.status === "fulfilled") setFiles(Array.isArray(review.value) ? review.value.filter((file: ReviewFile) => file.status === "READY") : []);
      if (source.status === "fulfilled") setSourceJobs(source.value.jobs || []);
      if (ai.status === "fulfilled") setAiJobs(Array.isArray(ai.value) ? ai.value : []);
      if (edits.status === "fulfilled") setEditJobs(Array.isArray(edits.value) ? edits.value : []);
      if (preparation.status === "fulfilled") setDrafts(Array.isArray(preparation.value) ? preparation.value : []);
      setHealth(studio.status === "fulfilled" ? studio.value : null);
      const report = dashboardMonitorReport(results);
      offlineRef.current = report.offline; setOffline(report.offline); setMonitorError(report.message);
    } catch (error) {
      if (monitorMounted.current && !controller.signal.aborted) {
        setMonitorError(error instanceof Error ? error.message : "Could not refresh Workflow Manager.");
      }
    }
    })();
    refreshInFlight.current = request;
    try {
      await request;
    } finally {
      if (monitorRequest.current === controller) monitorRequest.current = null;
      if (refreshInFlight.current === request) refreshInFlight.current = null;
      if (!silent && monitorMounted.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    monitorMounted.current = true;
    let firstPoll = true;
    const polling = startDashboardPolling({ refresh: () => { const silent = !firstPoll; firstPoll = false; return load(silent); }, offline: () => offlineRef.current, visible: () => !document.hidden, active: () => pendingWork.current });
    const resume = () => { if (!document.hidden) void polling.retry(); };
    window.addEventListener("focus", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      polling.stop();
      window.removeEventListener("focus", resume);
      document.removeEventListener("visibilitychange", resume);
      monitorMounted.current = false;
      monitorRequest.current?.abort();
    };
  }, [load]);

  useEffect(() => {
    // Settings/library can contain unsaved nested editors. Do not replace them
    // or a playing preview; a fresh tab always gets the installed server build.
    const defer = section !== "create" || sourceOpen || aiOpen || stockOpen || !!preview || !!templateRequest || document.hidden;
    if (!health?.build || defer) return;
    try {
      refreshInstalledRelease({ loaded: process.env.NEXT_PUBLIC_PHOENIX_RELEASE, serving: health.build, defer,
        storage: window.sessionStorage, reload: () => window.location.reload() });
    } catch { /* A disabled session store must never trigger a reload loop. */ }
  }, [health?.build, section, sourceOpen, aiOpen, stockOpen, preview, templateRequest]);

  async function retry(job: DisplayJob, regenerate = false) {
    if (offlineRef.current) { setNotice("Reconnect Phoenix before retrying a job."); return; }
    if (jobActionInFlight.current) return;
    jobActionInFlight.current = true;
    setRetrying(`${job.kind}-${job.id}`);
    try {
      const response = job.kind === "source"
        ? await fetch("/api/source-processing/run", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: job.id }),
          })
        : await fetch("/api/generations", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: job.id, regenerate }),
          });
      const data = await response.json().catch(() => null);
      setNotice(response.ok
        ? data?.message || (regenerate ? "New copy queued. Your original video is retained." : "Failed job queued again.")
        : data?.error || "Could not queue the job.");
      if (response.ok) { setJobFilter("active"); setJobPage(1); }
      await load();
    } catch {
      setNotice("Could not reach the local retry queue.");
    } finally {
      jobActionInFlight.current = false;
      setRetrying(null);
    }
  }

  async function removeJob(job: DisplayJob) {
    if (offlineRef.current) { setNotice("Reconnect Phoenix before changing job history."); return; }
    if (jobActionInFlight.current) return;
    jobActionInFlight.current = true;
    setRemovingJob(`${job.kind}-${job.id}`);
    try {
      const endpoint = job.kind === "ai" ? "/api/generations" : job.kind === "source" ? "/api/source-processing" : "/api/review-edits";
      const response = await fetch(`${endpoint}?id=${encodeURIComponent(job.id)}`, { method: "DELETE" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not remove job.");
      if (templateRequest?.jobId === job.id) updateTemplateRequest(null);
      setNotice(job.status === "QUEUED" ? "Queued job cancelled and removed." : "Job removed from history. Finished review files are still available.");
      await load();
    } catch(error) { setNotice(error instanceof Error ? error.message : "Could not reach the queue."); }
    finally { jobActionInFlight.current = false; setRemovingJob(null); }
  }
  const jobs = useMemo<DisplayJob[]>(() => [
    ...editJobs.map(job => ({ id:job.id,reviewId:job.reviewId,outputId:job.outputId,kind:"edit" as const,title:job.title,status:job.status,progress:job.progress,stage:job.stage,detail:`Manual edit · ${job.stage}`,error:job.error,createdAt:job.createdAt,elapsedSeconds:job.elapsedSeconds,estimatedRemainingSeconds:job.estimatedRemainingSeconds ?? undefined })),
    ...sourceJobs.map((job) => ({
      id: job.id,
      kind: "source" as const,
      title: job.title,
      status: job.status,
      progress: job.progress,
      completedClips: job.completedClips,
      stage: job.stage,
      totalClips: job.totalClips,
      detail: `Source video · ${job.stage}${job.totalClips ? ` · ${job.completedClips || 0}/${job.totalClips} clips` : ""}${job.attempts ? ` · attempt ${job.attempts}` : ""}`,
      error: job.error,
      createdAt: job.createdAt,
      elapsedSeconds: job.elapsedSeconds,
      estimatedRemainingSeconds: job.estimatedRemainingSeconds,
    })),
    ...aiJobs.map((job) => ({
      id: job.id,
      kind: "ai" as const,
      title: job.project.title,
      stage: job.stage,
      nextAttemptAt: job.nextAttemptAt,
      wait: job.wait,
      status: job.status,
      progress: job.progress,
      detail: `AI Creation · ${job.stage?.trim() || (job.status === "COMPLETED" ? "Completed · legacy stage details unavailable" : job.status === "FAILED" ? "Failed" : "Queued")}${job.retryCount ? ` · automatic retry ${job.retryCount}/3` : ""}${job.manualRetryCount ? ` · manual retry ${job.manualRetryCount}` : ""}`,
      error: job.error,
      createdAt: job.createdAt,
      elapsedSeconds: job.elapsedSeconds,
      estimatedRemainingSeconds: job.estimatedRemainingSeconds,
    })),
  ].sort((left, right) => new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime()), [sourceJobs, aiJobs, editJobs]);

  useEffect(() => {
    const finished = completedTransitions(previousJobs.current, jobs);
    previousJobs.current = new Map(jobs.map(job => [`${job.kind}:${job.id}`, job.status]));
    if (!finished.length) return; // Opening the app must not redirect for old videos.
    setNotice(`${finished.length === 1 ? finished[0].title : `${finished.length} videos`} finished. Choose Watch video below to review the result.`);
    // Keep the owner in Create with the finished result directly below its
    // controls. A playing preview or Library activity must not be interrupted.
    if (section === "library" || section === "insights" || preview) return;
    setJobFilter("completed");
    setJobPage(1);
    if (section !== "create") navigate("create");
  }, [jobs, navigate, section, preview]);

  useEffect(() => {
    if (section !== "create" || workspace !== "reels" || preview || document.hidden) return;
    const completed = quickTemplateReview(files, templateRequest?.jobId);
    if (!completed) return;
    setPreview(completed);
    setNotice(`“${completed.title}” is ready. Review your video and choose where to post.`);
    updateTemplateRequest(null);
  }, [files, templateRequest, section, workspace, preview, updateTemplateRequest]);

  useEffect(() => {
    if (section !== "create" || workspace !== "video" || preview || document.hidden) return;
    const completed = quickTemplateReview(files, bookDraft?.approvedJobId);
    if (!completed) return;
    setPreview(completed);
    setNotice("“" + completed.title + "” is ready for review.");
    rememberBookDraft(null);
  }, [files, bookDraft, section, workspace, preview, rememberBookDraft]);

  function started(message: string, workflow: "source" | "stock" | "creation", bookId?: string) {
    if (bookId) rememberBookDraft(bookId);
    setNotice(message); setJobFilter("active"); setJobPage(1);
    if (workflow === "source") setSourceOpen(false);
    else if (workflow === "stock") setStockOpen(false);
    else setAiOpen(false);
    // Successful acceptance is enough to close this form; the saved queue is
    // read below. Failed submissions stay in their own form for correction.
    void load();
  }

  const queue = useMemo(() => jobQueuePage([
    ...jobs.map(job => ({ ...job, phase: "render" as const, job })),
    ...drafts.map(draft => ({ id: draft.id, status: draft.status, createdAt: draft.createdAt, phase: "preparation" as const, draft })),
  ], jobFilter, jobPage, showOlderFinished), [jobs, drafts, jobFilter, jobPage, showOlderFinished]);
  const activeCount = queue.counts.active;
  const failedCount = queue.counts.failed;
  const openingStudio = loading && !health && !monitorError;
  const queueState = openingStudio ? "loading" : activeCount ? "active" : failedCount ? "attention" : "idle";
  const queueLabel = openingStudio ? "Opening studio…" : activeCount
    ? `${activeCount} in progress${failedCount ? ` · ${failedCount} need attention` : ""}`
    : failedCount ? `${failedCount} need attention` : "Queue is clear";
  const sections = [
    { id: "create" as const, label: "Create", icon: Plus },
    { id: "library" as const, label: "Library", icon: FolderOpen },
    { id: "insights" as const, label: "Insights", icon: BarChart3 },
    { id: "settings" as const, label: "Settings", icon: Settings },
  ];
  const artworkOnly = section === "create" && workspace === "reels";
  const queueLink = <a href="#jobs" className={styles.queueBadge} data-queue-state={queueState}><span aria-hidden="true" className={styles.queueDot} />{queueLabel}</a>;
  const pageCopy = { create: ["Create", ""], library: ["Your video library", ""], insights: ["Channel insights", ""], settings: ["Your studio settings", "Manage channel connections and local studio preferences."] };
  return (
    <div className={`${styles.shell} min-h-screen`} data-studio-theme="night">
      <header className={styles.topbar} data-studio-topbar>
        <div className={styles.topbarContent}>
          <a href="#create" className={styles.brand}><span aria-hidden="true" className="studio-brand-mark">P</span>Phoenix Studio</a>
          <nav aria-label="Studio sections">{sections.map(({ id, label, icon: Icon }) => <a key={id} href={`#${id}`} aria-current={section === id ? "page" : undefined} className={styles.navLink}><Icon aria-hidden="true" className="h-4 w-4" />{label}</a>)}</nav>
          {queueLink}
        </div>
      </header>
      <main className={styles.main}>
        <header className={styles.header} data-studio-hero={section} data-artwork-only={artworkOnly ? "" : undefined}>
          <div className={artworkOnly ? "sr-only" : styles.heroCopy}><h1 className={styles.heading}>{section === "create" && workspace !== "reels" ? workspace === "clips" ? "Clip your video" : "Create a video" : pageCopy[section][0]}</h1>{pageCopy[section][1] ? <p className={styles.heroSubtitle}>{pageCopy[section][1]}</p> : null}</div>
          {section === "create" ? <nav aria-label="Creation workflows" className="studio-workspaces">
            <a href="#create" aria-current={workspace === "reels" ? "page" : undefined}><Film aria-hidden="true" />Make a Reel</a>
            <a href="#create?mode=clips" aria-current={workspace === "clips" ? "page" : undefined}><FileVideo aria-hidden="true" />Clip a Video</a>
            <a href="#create?mode=video" aria-current={workspace === "video" ? "page" : undefined}><Sparkles aria-hidden="true" />Create a Video</a>
          </nav> : null}
        </header>
        {monitorError ? <div role="alert" className="mb-4 rounded-xl bg-[#ffe1d3] p-3 text-sm text-[#914527]">
          <p className="font-semibold">{offline ? "Phoenix is disconnected" : "Studio data needs a refresh"}</p>
          <p className="mt-1">{offline ? "The local server is not responding. Open the Phoenix Studio shortcut on your Desktop, then retry the connection. Displayed lists are last received snapshots; previews, downloads and jobs need the server. Phoenix checks again every 15 seconds." : monitorError}</p>
          <Button type="button" variant="outline" className="mt-2" disabled={loading} onClick={() => void load()}>{loading ? "Checking connection…" : "Retry connection"}</Button>
        </div> : null}
        {!offline && !openingStudio ? <StudioHealth health={health} detailed={section === "settings"} /> : null}
        {!offline && !openingStudio && section !== "settings" ? <ChannelExpiryReminder /> : null}
        <fieldset disabled={offline} hidden={section !== "create"} data-studio-screen="create" className="min-w-0 border-0 p-0">
        <div hidden={workspace !== "reels"} data-creation-workspace="reels">
        <QuickTemplates request={templateRequest} job={sourceJobs.find(job => job.id === templateRequest?.jobId)} reelActivityAt={reelActivityAt} disabled={offline || retrying !== null} onRequest={updateTemplateRequest} onStarted={message => started(message, "stock")} onRetry={() => { const job = jobs.find(job => job.kind === "source" && job.id === templateRequest?.jobId); if (job) void retry(job); }}
          customTopicAction={<button type="button" className={styles.topAction} aria-expanded={stockOpen} onClick={() => setStockOpen(value => !value)}>{stockOpen ? "Close custom reel" : "Your own topic"}</button>} />
        {stockOpen ? <div className={styles.workArea}><StockReels initialQuery={stockQuery} onClose={() => setStockOpen(false)} onStarted={message => started(message, "stock")} /></div> : null}
        </div>
        <div hidden={workspace !== "clips"} data-creation-workspace="clips" className={styles.workArea}>
          {sourceOpen ? <SourceProcessor active={section === "create" && workspace === "clips" && !offline} onClose={() => closeWorkspace("clips")} onStarted={() => started("Video queued. Follow its progress below.", "source")} /> : workspace === "clips" ? <Button onClick={() => setSourceOpen(true)}>Clip another video</Button> : null}
        </div>
        <div hidden={workspace !== "video"} data-creation-workspace="video" className={styles.videoArea}>
          {aiOpen ? <AICreation key={idea?.id || "custom"} initialKind={idea?.workflow === "business" ? "Business video" : idea?.workflow === "children-story" ? "Children's short story" : "General video"} initialTopic={idea?.title} onClose={() => closeWorkspace("video")} onStarted={(message, bookId) => started(message || "Video queued. Follow its progress below.", "creation", bookId)} /> : workspace === "video" ? (
            bookDraftId && (bookDraft || loading) && bookJob?.status !== "CANCELLED" && !bookNeedsAttention
              ? <div className="space-y-3">
                <StudioActivity label={bookJob?.stage || bookDraft?.stage || "Preparing your video"} percent={bookJob?.progress} />
                <Button size="sm" variant="outline" onClick={() => { setIdea(null); setAiOpen(true); }}>Create another video</Button>
              </div>
              : <div className="space-y-3">
                {bookNeedsAttention ? <p role="status" className="text-sm">
                  {bookJob?.error || bookDraft?.error || "This video needs attention."}{" "}
                  <a className="underline" href="#jobs" onClick={() => { setJobFilter("failed"); setJobPage(1); }}>See failed job</a>
                </p> : null}
                <Button onClick={() => { setIdea(null); setAiOpen(true); }}>Create another video</Button>
              </div>
          ) : null}
        </div>
        </fieldset>
        {section === "library" ? <div className={styles.workArea}><ReviewLibrary files={files} loading={loading} onRefresh={load} /></div> : null}
        {section === "insights" ? <div className={`${styles.workArea} ${styles.insightsArea}`}><ChannelInsights key={insightReview || "all-videos"} review={files.find(file => file.id === insightReview)} requestedReviewId={insightReview} /></div> : null}
        {section === "create" ? <>
        <section id="jobs" aria-label="Jobs and progress" data-studio-screen="jobs" className={styles.jobs}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex items-center gap-2">
              <h2 className="text-base font-semibold">Jobs</h2>
              <details className="text-[#687657]">
                <summary aria-label="About job progress and filters" title="About job progress and filters" className="flex cursor-pointer list-none rounded-full p-1 hover:bg-[#edf1e5] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#394a2a] [&::-webkit-details-marker]:hidden"><Info aria-hidden="true" className="h-4 w-4" /></summary>
                <div className="absolute left-0 top-8 z-10 w-64 max-w-[calc(100vw-3rem)] space-y-2 rounded-xl border border-[#bdc7a5] bg-[#fffdf7] p-3 text-xs leading-5 shadow-lg">
                  <p>{offline ? "Connection unavailable; displaying the last received job status." : "Updates every three seconds during work, every fifteen seconds when idle, and pauses while this window is hidden."}</p>
                  <p>Active includes preparation and rendering in one list. Needs attention shows saved failures; Completed shows finished jobs. History is newest first. Click a name for details and finished video controls.</p>
                  <p>Delete removes history, not saved videos; queued jobs are cancelled. Retry runs a failed job only when you click it.</p>
                  <p>Failed preparation and render history is archived after seven days while the manager is running. Saved videos remain; active and uncertain uploads are kept.</p>
                </div>
              </details>
            </div>
            <div className="flex items-center gap-2">
              <select aria-label="Job status filter" value={queue.filter} onChange={event => { setJobFilter(event.target.value as JobFilter); setShowOlderFinished(false); setJobPage(1); }} className="rounded-lg border px-2.5 py-2 text-xs font-medium">
                {([["active", "Active"], ["failed", "Needs attention"], ["completed", "Completed"], ["all", "All jobs"]] as const).map(([value, label]) => <option key={value} value={value}>{label} · {queue.counts[value]}</option>)}
              </select>
              <Button type="button" variant="ghost" size="icon" aria-label="Refresh jobs" title="Refresh jobs" onClick={() => void load()} disabled={loading}>
                <RefreshCw aria-hidden="true" className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
              </Button>
            </div>
          </div>
          {notice ? <p role="status" className="mt-2 text-xs text-[#4f5c31]">{notice}</p> : null}
          {queue.pages > 1 || queue.filter === "completed" && queue.counts.completed > RECENT_FINISHED_JOBS ? <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <p>{queue.filter === "completed" && !showOlderFinished ? `Latest ${queue.total} of ${queue.counts.completed} finished jobs` : `Showing ${(queue.page - 1) * JOB_PAGE_SIZE + 1}–${Math.min(queue.page * JOB_PAGE_SIZE, queue.total)} of ${queue.total} ${queue.filter === "active" ? "active jobs" : "saved jobs"}.`}</p>
            {queue.filter === "completed" && queue.counts.completed > RECENT_FINISHED_JOBS ? <button type="button" className="rounded px-2 py-1 font-semibold text-primary underline underline-offset-4" onClick={() => { setShowOlderFinished(value => !value); setJobPage(1); }}>{showOlderFinished ? "Show latest five" : "Show older finished jobs"}</button> : null}
          </div> : null}
          <fieldset disabled={offline} aria-label="Job controls" className="min-w-0 border-0 p-0">
          {queue.total === 0 ? (
            loading ? <StudioActivity label="Loading jobs…" /> : <p className="mt-5 text-sm text-[#778269]">{queue.filter === "active" ? "No active jobs." : queue.filter === "failed" ? "No jobs need attention." : queue.filter === "completed" ? "No finished jobs yet." : "No saved jobs yet."}</p>
          ) : (
            <div aria-label="Job list" className="mt-3 divide-y divide-border">
              {queue.displayed.map((entry) => {
                if ("draft" in entry) return <CreationDrafts key={`preparation-${entry.id}`} drafts={[entry.draft]} onRefresh={load} onRequeued={draft => { setJobFilter("active"); setJobPage(1); setNotice(`“${draft.input.topic}” queued again. Follow its progress in Active.`); }} />;
                const job = entry.job;
                const failed = job.status === "FAILED" || job.status === "BLOCKED";
                const completed = job.status === "COMPLETED";
                const retryKey = `${job.kind}-${job.id}`;
                const outputFiles = completed ? files.filter(file => job.kind === "edit" ? file.id === job.outputId : file.id === job.id || file.processing?.jobId === job.id) : [];
                const durationSeconds = outputFiles.reduce((total, file) => {
                  const durations = Object.values(file.outputs || {}).map(output => output?.duration).filter((duration): duration is number => typeof duration === "number" && Number.isFinite(duration) && duration > 0);
                  return total + (durations.length ? Math.max(...durations) : 0);
                }, 0);
                const clipCount = job.kind === "source" ? job.completedClips ?? job.totalClips ?? outputFiles.length : outputFiles.length || 1;
                const dated = Number.isFinite(Date.parse(job.createdAt));
                const active = ["RUNNING", "PROCESSING"].includes(job.status);
                return (
                  <article key={retryKey} data-job-row>
                    <details className="min-w-0">
                      <summary title="Show job details" data-job-summary>
                        <span className="min-w-0">
                          <span data-job-title>{job.title}</span>
                          <span data-job-meta><time dateTime={dated ? job.createdAt : undefined}>{dated ? new Date(job.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "Date unavailable"}</time>
                            {failed ? <span data-job-attention>Needs attention</span> : completed ? <span>Completed</span> : job.status === "CANCELLED" ? <span>Cancelled</span> : null}
                          </span>
                          {!completed && !failed && job.status !== "CANCELLED" ? <JobProgress status={job.status} progress={job.progress} label={`${job.title} progress`} /> : null}
                          {job.status === "QUEUED" && job.nextAttemptAt ? <span data-job-wait className="mt-1 block text-xs text-muted-foreground">{creationWaitLabel(job.wait, job.nextAttemptAt)}</span> : null}
                        </span>
                      </summary>
                      <div className={`${styles.jobDetails} mt-3 space-y-1 rounded-lg border border-border bg-card p-3 text-xs text-muted-foreground`}>
                    <p className={failed ? "font-semibold text-destructive" : "font-semibold text-foreground"}>{completed ? "Completed · 100%" : failed ? "Needs attention" : `${job.status} · ${job.progress}%`}</p>
                    {completed ? <p className="mt-1">{clipCount} {clipCount === 1 ? "clip" : "clips"} · {durationSeconds > 0 ? formatTime(durationSeconds) : "Duration unavailable"}</p> : null}
                    {!completed && timing(job) ? <p className="mt-1 font-medium">{timing(job)}</p> : null}
                    {!completed && !failed && job.stage ? <p className="mt-1">{job.stage}</p> : null}
                    {job.error ? <p className="mt-2 text-sm break-words text-destructive">{job.error}</p> : null}
                      <p className="mt-1">{job.detail}</p>
                      {completed && timing(job) ? <p className="mt-1">{timing(job)}</p> : null}
                      {completed && !outputFiles.length ? <p className="mt-1">The finished file is not in this Library snapshot. It may be in Trash; history remains saved.</p> : null}
                    {completed ? <div className="mt-2 flex flex-wrap items-start gap-2">{outputFiles.slice(0, 3).map((file, index) => <div key={file.id} className="flex flex-wrap items-start gap-2"><Button type="button" variant="outline" size="sm" onClick={() => setPreview(file)}>Watch video{job.kind === "source" ? ` ${index + 1}` : ""}</Button><details className="text-xs"><summary className="cursor-pointer rounded-lg border border-[#bdc7a5] px-3 py-2 font-semibold">Posting tools{outputFiles.length > 1 ? ` ${index + 1}` : ""}</summary><PostingActions file={file} /></details></div>)}{outputFiles.length > 3 ? <a href="#library" className="text-xs font-semibold underline">All {outputFiles.length} clips are in Library</a> : null}</div> : null}
                    {job.kind === "ai" && job.status === "COMPLETED" ? (
                      <Button type="button" variant="outline" size="sm" disabled={offline || retrying !== null || removingJob !== null} onClick={() => void retry(job, true)} className="mt-3">
                        <RotateCcw className="mr-1 h-3.5 w-3.5" />{retrying === retryKey ? "Queueing…" : "Regenerate"}
                      </Button>
                    ) : null}
                      </div>
                    </details>
                    <div data-job-actions>
                      {failed && job.kind !== "edit" ? <Button type="button" variant="ghost" size="sm" disabled={offline || retrying !== null || removingJob !== null} aria-label={`Retry failed job: ${job.title}`} title="Retry this failed job" onClick={() => void retry(job)}>{retrying === retryKey ? "Queueing…" : "Retry"}</Button> : null}
                      {failed && job.kind === "edit" && !offline ? <Link href={job.reviewId ? `/dashboard/edit/${job.reviewId}` : "/dashboard#library"} aria-label={`Retry failed edit: ${job.title}`} title="Open the saved edit to export again" className="inline-flex h-7 items-center rounded-md px-2.5 text-[0.8rem] font-medium hover:bg-[#edf1e5] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#394a2a]">Retry</Link> : null}
                      <Button type="button" variant="ghost" size="sm" disabled={offline || active || removingJob !== null || retrying !== null} onClick={() => void removeJob(job)} aria-label={`${job.status === "QUEUED" ? "Cancel queued job and delete history" : "Delete job history"}: ${job.title}`} title={active ? "Available when this render finishes" : job.status === "QUEUED" ? "Cancel this queued job and remove its history; saved videos are kept" : "Remove history only; saved videos are kept"}>{removingJob === retryKey ? "Removing…" : "Delete"}</Button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
          </fieldset>
          {queue.pages > 1 ? <nav aria-label="Job pages" className="mt-5 flex items-center justify-center gap-4 text-sm"><button type="button" disabled={queue.page <= 1} onClick={() => setJobPage(queue.page - 1)} className="rounded-lg border px-3 py-2 disabled:opacity-40">Previous</button><span>Page {queue.page} of {queue.pages}</span><button type="button" disabled={queue.page >= queue.pages} onClick={() => setJobPage(queue.page + 1)} className="rounded-lg border px-3 py-2 disabled:opacity-40">Next</button></nav> : null}
        </section>

        </> : null}
        {section === "settings" ? <div className={`${styles.workArea} space-y-6`}><div className="rounded-2xl border border-[#d3dbc5] bg-[#fffdf7] p-5"><h2 className="text-lg font-semibold">Studio preferences</h2><p className="mt-2 text-sm text-[#687657]">Instagram destination: {socialHandle("instagram")} · Free local processing</p><div className="mt-4 flex flex-wrap gap-3"><Link href="/dashboard/manager" className="rounded-lg border px-4 py-2 text-sm font-semibold">Content quality manager</Link><Link href="/dashboard/settings" className="rounded-lg border px-4 py-2 text-sm font-semibold">Publishing settings</Link><a href="#insights" className="rounded-lg border px-4 py-2 text-sm font-semibold">Channel insights</a></div></div><ChannelConnections /></div> : null}
      </main>
      {previewFile ? <ReviewPlayer key={previewFile.id} file={previewFile} onClose={() => setPreview(null)} /> : null}
    </div>
  );
}
