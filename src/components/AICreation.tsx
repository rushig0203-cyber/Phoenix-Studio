"use client";

import { useEffect, useRef, useState } from "react";
import { ShieldCheck, WandSparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import RecommendedIdeas from "@/components/RecommendedIdeas";
import NewsIdeas from "@/components/NewsIdeas";
import StudioActivity from "./StudioActivity";
import type { NewsIdea } from "@/lib/newsResearch";
import { applyRecommendationToForm, resolveCreationRecommendation, type CreationKind, type CreationRecommendation } from "@/lib/creationRecommendations";
import { BOOK_EXCERPT_MAX_CHARS } from "@/lib/bookLimits";
import { creationIntent } from "@/lib/creationIntent";
import { krishnaStoryPreset } from "@/lib/krishnaStory";
import {
  publishingProfile,
  type PublishingFormat,
} from "@/lib/publishingFormats";

type Kind = CreationKind;

function defaultFormat(kind: Kind): PublishingFormat {
  return kind === "Children's song" ? "youtube-full" : "youtube-short";
}

export default function AICreation({ onClose, onStarted, initialKind = "General video", initialTopic, initialSuggestionsOpen = false, creationActivityAt, active = true }: { onClose: () => void; onStarted: (message?: string) => void; initialKind?: Kind; initialTopic?: string; initialSuggestionsOpen?: boolean; creationActivityAt?: number; active?: boolean }) {
  const [kind, setKind] = useState<Kind>(initialKind);
  const [topic, setTopic] = useState<string>(initialTopic || "");
  const [autoIdea, setAutoIdea] = useState(false);
  const [publishingFormat, setPublishingFormat] = useState<PublishingFormat>(defaultFormat(initialKind));
  const [duration, setDuration] = useState<number>(publishingProfile(defaultFormat(initialKind)).defaultDuration);
  const [batchCount, setBatchCount] = useState<1 | 10>(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [songAudio, setSongAudio] = useState<{id:string;filename:string;duration:number}|null>(null);
  const [lyrics, setLyrics] = useState("");
  const [songMode, setSongMode] = useState<"recording" | "local-ace" | "hosted-ace">("hosted-ace");
  const [hostedSongConsent, setHostedSongConsent] = useState(false);
  const [songLanguage, setSongLanguage] = useState<"English" | "Hindi">("English");
  const [singing, setSinging] = useState<{ available: boolean; reason: string } | null>(null);
  const [songStyle, setSongStyle] = useState("");
  const [narration, setNarration] = useState("");
  const [visualBrief, setVisualBrief] = useState("");
  const [activeWriting, setActiveWriting] = useState({ narration: true, visualBrief: true, lyrics: true });
  const [uploadingSong, setUploadingSong] = useState(false);
  const [recommendationNotice, setRecommendationNotice] = useState("");
  const [selectedRecommendationId, setSelectedRecommendationId] = useState<string | null>(null);
  const selectedCreateButton = useRef<HTMLButtonElement>(null);
  const [suggestionsOpen, setSuggestionsOpen] = useState(initialSuggestionsOpen);
  const [ideaOpen, setIdeaOpen] = useState(!initialTopic?.trim() && !initialSuggestionsOpen);
  const [selectedNews, setSelectedNews] = useState<NewsIdea | null>(null);
  const [fromBook, setFromBook] = useState(false);
  const [bookTitle, setBookTitle] = useState("");
  const [bookExcerpt, setBookExcerpt] = useState("");
  const [readingBook, setReadingBook] = useState(false);
  const submitInFlight = useRef(false);
  const requestId = useRef(crypto.randomUUID());
  const submittedIdea = useRef("");
  const children = kind.startsWith("Children");
  const activeNarration = activeWriting.narration ? narration : "";
  const activeVisualBrief = activeWriting.visualBrief ? visualBrief : "";
  const activeLyrics = activeWriting.lyrics ? lyrics : "";
  const savedWriting = !!(narration.trim() && !activeWriting.narration || visualBrief.trim() && !activeWriting.visualBrief || lyrics.trim() && !activeWriting.lyrics);
  const explicitStarter = krishnaStoryPreset(topic);
  const selectedRecommendation = selectedRecommendationId ? resolveCreationRecommendation(selectedRecommendationId) : null;
  const bookExcerptTooLong = bookExcerpt.trim().length > BOOK_EXCERPT_MAX_CHARS;
  const bookExcerptLimit = BOOK_EXCERPT_MAX_CHARS.toLocaleString("en-US");
  const excerptSizeError = `Choose a complete passage of up to ${bookExcerptLimit} characters, with its opening and ending.`;
  const createDisabled = busy || (fromBook ? readingBook || bookExcerptTooLong : uploadingSong || (kind === "Children's song" && (songMode === "recording" ? !songAudio || !activeLyrics.trim() : songMode === "hosted-ace" ? !hostedSongConsent : !singing?.available)));
  useEffect(() => {
    if (selectedRecommendationId) selectedCreateButton.current?.focus();
  }, [selectedRecommendationId]);
  useEffect(() => {
    if (kind !== "Children's song") return;
    const controller = new AbortController();
    void fetch("/api/singing/status", { signal: controller.signal }).then(r => r.json()).then(setSinging).catch(() => undefined);
    return () => controller.abort();
  }, [kind]);

  function changeTopic(value: string) {
    setSelectedRecommendationId(null);
    if (value.trim() !== topic.trim()) setActiveWriting({ narration: false, visualBrief: false, lyrics: false });
    setSelectedNews(null);
    setTopic(value);
    const nextKind = creationIntent(value);
    if (nextKind !== kind) {
      setKind(nextKind);
      setBatchCount(1);
      setAutoIdea(false);
      if (nextKind === "Children's song" || publishingFormat === "youtube-full") {
        const format = defaultFormat(nextKind);
        setPublishingFormat(format);
        setDuration(publishingProfile(format).defaultDuration);
      }
    }
    setRecommendationNotice("");
  }

  function chooseRecommendation(idea: CreationRecommendation) {
    const resolved = resolveCreationRecommendation(idea.id);
    if (!resolved || idea.title !== resolved.title || idea.kind !== resolved.kind) return;
    setSelectedNews(null);
    const next = applyRecommendationToForm({ kind, topic, autoIdea, publishingFormat, duration, batchCount, narration: idea.title.trim() === topic.trim() ? activeNarration : "", visualBrief, lyrics, songMode, songAudio }, idea);
    if (next.topic.trim() !== topic.trim()) setActiveWriting({ narration: false, visualBrief: false, lyrics: false });
    setKind(next.kind);
    setTopic(next.topic);
    setSelectedRecommendationId(idea.id);
    setAutoIdea(next.autoIdea);
    setPublishingFormat(next.publishingFormat);
    setDuration(next.duration);
    setBatchCount(next.batchCount);
    setSuggestionsOpen(false);
    setIdeaOpen(false);
    // Choosing inspiration must not discard owner writing or switch a saved
    // recording to a generator. These fields remain under the owner's control.
    setRecommendationNotice("");
  }

  function chooseNews(idea: NewsIdea) {
    setSelectedRecommendationId(null);
    if (idea.title.trim() !== topic.trim()) setActiveWriting({ narration: false, visualBrief: false, lyrics: false });
    setSelectedNews(idea); setTopic(idea.title); setKind("General video");
    setAutoIdea(false); setBatchCount(1); setPublishingFormat("youtube-short"); setDuration(60);
    setSuggestionsOpen(false);
    setIdeaOpen(false);
    setRecommendationNotice("News report selected. Phoenix will read the report and attribute its claims; footage is illustrative. Review the final video and verify developments before posting.");
  }

  async function create(event: React.FormEvent) {
    event.preventDefault();
    if (submitInFlight.current || (fromBook && (readingBook || bookExcerptTooLong))) return;
    if (fromBook && (bookTitle.trim().length < 3 || !bookExcerpt.trim())) {
      setError("Add the book title and paste at least 25 words from one passage.");
      return;
    }
    if (!fromBook && !(children && autoIdea) && topic.trim().length < 3) {
      setError("Describe your video or choose an idea/report first (at least 3 characters).");
      setIdeaOpen(true);
      return;
    }
    if (!fromBook && selectedRecommendationId && (!selectedRecommendation || selectedRecommendation.title !== topic || selectedRecommendation.kind !== kind)) {
      setError("The selected idea changed. Choose it again or edit your idea before creating the video.");
      return;
    }
    submitInFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const creationType = kind === "Children's short story"
        ? "children-story"
        : kind === "Children's song"
          ? "children-song"
          : kind === "Business video"
            ? "business"
            : "general";
      const payload = fromBook ? { topic: bookTitle.trim(), bookExcerpt: bookExcerpt.trim() } : {
          recommendationId: selectedRecommendationId || undefined,
          newsId: selectedNews?.id,
          planOnly: false,
          songMode,
          hostedSongConsent: songMode === "hosted-ace" && hostedSongConsent,
          songStyle,
          songAudioId: kind === "Children's song" && songMode === "recording" ? songAudio?.id : undefined,
          script: selectedNews ? undefined : kind === "Children's song" ? activeLyrics : (batchCount === 1 && activeNarration.trim()) ? activeNarration : undefined,
          visualTerms: !selectedNews && !children && activeVisualBrief.trim() ? activeVisualBrief.split("\n").map(term => term.trim()).filter(Boolean) : undefined,
          topic,
          autoIdea: children && autoIdea,
          duration,
          autoDuration: true,
          publishingFormat,
          batchCount,
          visualSource: children ? "local-ai" : "stock",
          creationType,
          language: kind === "Children's song" ? songLanguage : "English",
          voice: "local-windows-voice",
          subtitleStyle: "clear-bold",
          audienceAge: children ? "3-6" : undefined,
        };
      const identity = JSON.stringify(payload);
      if (submittedIdea.current && submittedIdea.current !== identity) requestId.current = crypto.randomUUID();
      submittedIdea.current = identity;
      const response = await fetch("/api/generations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(60000),
        body: JSON.stringify({ ...payload, requestId: requestId.current }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        setError(data?.error || "Creation could not be queued.");
        return;
      }
      if (!Array.isArray(data?.draftIds) || !data.draftIds.length || !data.draftIds.every((id: unknown) => typeof id === "string" && /^[a-f0-9-]{36}$/i.test(id))) {
        setError("The creation confirmation was unreadable. Check Jobs before retrying; the same request ID is kept.");
        return;
      }
      requestId.current = crypto.randomUUID();
      onStarted(data?.count === 10
        ? "10 videos queued. Follow progress in Jobs."
        : "Video queued. Follow progress in Jobs.");
      onClose();
    } catch (cause) {
      setError(cause instanceof Error && cause.name === "TimeoutError"
        ? "Creation took too long to confirm. Check Jobs before trying again; Phoenix keeps the same request ID to avoid duplicate submissions."
        : "Phoenix could not reach a required service. Check Studio health for the selected writer and local renderer; your saved jobs are retained.");
    } finally {
      submitInFlight.current = false;
      setBusy(false);
    }
  }

  async function uploadSong(file:File|undefined){
    if(!file)return;setUploadingSong(true);setError("");setSongAudio(null);
    try{const response=await fetch('/api/song-audio',{method:'POST',headers:{'Content-Type':file.type||'application/octet-stream','x-phoenix-filename':encodeURIComponent(file.name)},body:file});const data=await response.json();if(!response.ok)throw new Error(data.error);setSongAudio(data);}
    catch(e){setError(e instanceof Error?e.message:'Could not upload song.');}finally{setUploadingSong(false);}
  }

  async function readExcerpt(file: File | undefined) {
    if (!file || readingBook || busy) return;
    setError("");
    if (!/\.(?:txt|md)$/i.test(file.name)) {
      setError("Choose a .txt or .md excerpt, or paste a passage below.");
      return;
    }
    if (file.size > BOOK_EXCERPT_MAX_CHARS * 3) {
      setError(excerptSizeError);
      return;
    }
    setReadingBook(true);
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer()).trim();
      if (text.length > BOOK_EXCERPT_MAX_CHARS) {
        setError(excerptSizeError);
        return;
      }
      if (!text || text.includes("\0")) throw new Error();
      setBookExcerpt(text);
      setBookTitle(title => title.trim() ? title : file.name.replace(/\.(?:txt|md)$/i, "").slice(0, 120));
    } catch {
      setError("Use a UTF-8 text file containing one passage.");
    } finally {
      setReadingBook(false);
    }
  }

  return (
    <section data-video-creation className="py-1">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-lg font-semibold">Create a Video</h3>
        </div>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>Close</Button>
      </div>

      <form noValidate onSubmit={(event) => void create(event)} className="mt-4 space-y-4">
        <div className="flex flex-wrap gap-2" role="group" aria-label="What to start from">
          <Button type="button" size="sm" variant={fromBook ? "outline" : "default"} aria-pressed={!fromBook} disabled={busy} onClick={() => { setFromBook(false); setError(""); }}>From an idea</Button>
          <Button type="button" size="sm" variant={fromBook ? "default" : "outline"} aria-pressed={fromBook} disabled={busy} onClick={() => { setFromBook(true); setError(""); }}>From a book</Button>
        </div>
        {fromBook ? <div className="space-y-3">
          <label className="block text-sm font-semibold">Book or story title<input className="mt-1 w-full rounded-xl border bg-background p-2 font-normal" value={bookTitle} maxLength={120} onChange={event => setBookTitle(event.target.value)} /></label>
          <label className="block text-sm font-semibold">Add a text file <span className="font-normal text-muted-foreground">(.txt or .md)</span><input className="mt-1 block w-full text-sm font-normal" type="file" accept=".txt,.md,text/plain,text/markdown" disabled={readingBook || busy} onChange={event => { void readExcerpt(event.currentTarget.files?.[0]); event.currentTarget.value = ""; }} /></label>
          <label className="block text-sm font-semibold">Or paste an excerpt
            <textarea className="mt-1 w-full rounded-xl border bg-background p-2 font-normal" rows={6} value={bookExcerpt} disabled={readingBook} aria-invalid={bookExcerptTooLong || undefined} onChange={event => { setBookExcerpt(event.target.value); setError(""); }} />
          </label>
          {bookExcerptTooLong ? <p role="status" className="text-sm font-medium">{excerptSizeError}</p> : null}
          <p className="text-xs text-muted-foreground">Use one passage, up to {bookExcerptLimit} characters. Include the opening and ending you want Phoenix to illustrate. The video length follows its narration. Your configured writing providers receive the title and excerpt. Your Cloudflare Workers AI Free account receives scene descriptions and generated reference art.</p>
        </div> : <>
        {kind === "Children's song" ? <section className="space-y-3 border-b border-border pb-4">
          <h4 className="font-semibold">Real singing + music</h4>
          <label className="block text-sm font-semibold">Song source<select value={songMode} onChange={event => setSongMode(event.target.value as typeof songMode)} className="mt-1 w-full rounded-lg border bg-white p-2">
            <option value="recording">Use my sung recording · free</option>
            <option value="hosted-ace">Generate with free hosted ACE-Step · limited daily quota</option>
            <option value="local-ace" disabled={!singing?.available}>Generate with local ACE-Step · {singing?.available ? "ready" : "unavailable on this PC"}</option>
          </select></label>
          <label className="block text-sm font-semibold">Song language<select value={songLanguage} onChange={event => setSongLanguage(event.target.value as typeof songLanguage)} className="mt-1 w-full rounded-lg border bg-white p-2"><option>English</option><option>Hindi</option></select></label>
          {songMode === "hosted-ace" ? <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={hostedSongConsent} onChange={event => setHostedSongConsent(event.target.checked)} className="mt-1"/><span>Allow this song&apos;s description and lyrics to be sent to official hosted ACE-Step on Hugging Face. Video files and recordings stay on this PC. No account, token or paid plan is used.</span></label> : null}
          {songMode === "recording" ? <><label className="block text-sm font-semibold">Sung audio with accompaniment<input className="mt-2 block w-full text-sm" type="file" accept=".mp3,.wav,.m4a,.flac,.ogg,.aac" disabled={uploadingSong||busy} onChange={e=>void uploadSong(e.target.files?.[0])}/></label>{uploadingSong?<StudioActivity label="Checking recording" />:songAudio?<p className="text-sm">{songAudio.filename} · {Math.floor(songAudio.duration)} seconds</p>:null}
            <label className="block text-sm font-semibold">Lyrics, one line at a time<textarea rows={6} className="mt-1 w-full rounded-xl border p-2 font-normal" value={lyrics} maxLength={20000} onChange={e=>{setLyrics(e.target.value);setActiveWriting(current=>({...current,lyrics:true}));}} placeholder="Paste the exact words sung in your recording" required /></label>
          </> : <details className="text-sm"><summary className="cursor-pointer font-semibold">Your lyrics · optional</summary><label className="mt-2 block text-sm font-semibold">Lyrics, one line at a time<textarea rows={6} className="mt-1 w-full rounded-xl border p-2 font-normal" value={lyrics} maxLength={20000} onChange={e=>{setLyrics(e.target.value);setActiveWriting(current=>({...current,lyrics:true}));}} placeholder="Write original lyrics, or leave blank for a new song in your selected language" /></label></details>}
          {songMode === "local-ace" && !singing ? <StudioActivity label="Checking singing engine" /> : null}
          {songMode === "local-ace" && singing && !singing.available ? <p role="alert" className="text-sm text-destructive">{singing.reason}</p> : null}
          <details className="text-xs leading-5 text-[#647451]"><summary className="cursor-pointer font-semibold">Song options & engine details</summary>
            {songMode !== "recording" ? <label className="mt-3 block text-sm font-semibold">Musical direction · optional<textarea rows={3} value={songStyle} onChange={event => setSongStyle(event.target.value)} placeholder="Mood, instruments or style" maxLength={500} className="mt-1 w-full rounded-lg border p-2" /></label> : null}
            <p className="mt-2">{songMode === "hosted-ace" ? "Singing and accompaniment run on the official Hugging Face shared GPU, without loading a music model into this laptop. Anonymous free quota and queues apply; quota exhaustion waits without payment or a local-model fallback." : singing?.reason} Phoenix never substitutes spoken narration for singing. <a className="underline" href={songMode === "hosted-ace" ? "https://huggingface.co/spaces/ACE-Step/ACE-Step" : "https://github.com/ace-step/ACE-Step-1.5"} target="_blank" rel="noreferrer">Free engine documentation</a></p>
          </details>
          <p className="text-xs text-[#647451]">Listen to the complete finished video before posting. Caption timing is an estimate; adjust it in Edit video if needed. Use only audio and lyrics you have permission to publish.</p>
        </section> : null}

        {children && kind !== "Children's song" ? (
          <label className="flex cursor-pointer items-start gap-3 py-2 text-sm">
            <input
              type="checkbox"
              checked={autoIdea}
              onChange={(event) => { setAutoIdea(event.target.checked); if (event.target.checked) { setSelectedRecommendationId(null); setActiveWriting({ narration: false, visualBrief: false, lyrics: false }); } }}
              className="mt-1"
            />
            <span>
              <strong className="flex items-center gap-1"><WandSparkles className="h-4 w-4" />Choose a story idea for me</strong>
              <span className="mt-1 block text-xs text-[#687657]">Phoenix picks a new premise for its existing 2D style.</span>
            </span>
          </label>
        ) : null}

        {!children || !autoIdea ? (
          <>
            <details open={suggestionsOpen} onToggle={event => setSuggestionsOpen(event.currentTarget.open)} className="py-1">
              <summary className="cursor-pointer text-sm font-semibold">Explore suggestions</summary>
              {suggestionsOpen ? <>
                <RecommendedIdeas kind={kind} active={active} creationActivityAt={creationActivityAt} onChoose={chooseRecommendation} />
                <details className="mt-3 text-sm">
                  <summary className="cursor-pointer font-semibold">News reports</summary>
                  <NewsIdeas onChoose={chooseNews} />
                </details>
              </> : null}
            </details>
            {selectedRecommendation ? <section aria-label="Selected idea" className="border-l-2 border-primary py-2 pl-4">
              <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
                <div>
                  <h4 className="text-sm font-semibold">Selected idea</h4>
                  <p className="mt-1 font-semibold">{selectedRecommendation.title}</p>
                  <p className="mt-2 text-sm leading-5 text-[#59634d]">{selectedRecommendation.premise}</p>
                </div>
                <Button ref={selectedCreateButton} type="submit" disabled={createDisabled} className="bg-[#26331f] px-5 text-white">
                  {busy ? "Preparing…" : batchCount === 10 ? "Create 10 story videos" : "Create video"}
                </Button>
              </div>
            </section> : null}
            {recommendationNotice ? <p role="status" className="text-xs text-[#657153]">{recommendationNotice}</p> : null}
            {savedWriting ? <p role="status" className="text-xs text-[#657153]">Previous custom writing is saved but not used for this idea; edit a field to reuse that writing.</p> : null}
            {selectedNews ? <p className="text-xs"><a href={selectedNews.url} target="_blank" rel="noreferrer" className="underline">Source: BBC News · {new Date(selectedNews.publishedAt).toLocaleDateString()}</a> · Single-source report, not independently verified.</p> : null}
            <details className="border-t border-border pt-4" open={ideaOpen} onToggle={event => setIdeaOpen(event.currentTarget.open)}>
              <summary className="cursor-pointer text-sm font-semibold">{topic.trim() ? "Edit your idea" : "Describe your video"}{topic.trim() && !selectedRecommendation ? <span className="mt-1 block line-clamp-2 text-xs font-normal text-[#59634d]">{topic}</span> : null}</summary>
              <label className="mt-2 block text-sm font-semibold">Your idea
              <textarea
                value={topic}
                onChange={(event) => changeTopic(event.target.value)}
                onInvalid={() => setIdeaOpen(true)}
                rows={3}
                placeholder="What should the viewer see or learn?"
                className="mt-1 w-full rounded-xl border p-2 font-normal"
                maxLength={500}
                required
              />
            </label>
            </details>
          </>
        ) : (
          <p className="rounded-xl border border-dashed border-[#bfcaa6] p-3 text-sm text-[#687657]">
            You do not need to type a prompt. Phoenix will create a new concept by itself.
          </p>
        )}

        {selectedNews ? <p className="text-xs text-[#657153]">Report mode uses source-based narration and illustrative footage. Your custom narration and visual brief are kept for other ideas, but are not used for this report. Edit the idea above to leave report mode.</p> : !children ? <details className="space-y-3 border-t border-border pt-4">
          <summary className="cursor-pointer font-semibold">Narration & visual brief (optional)</summary>
          <label className="block text-sm font-semibold">Your narration (optional)<textarea rows={5} maxLength={20000} value={narration} onChange={event => {setNarration(event.target.value);setActiveWriting(current=>({...current,narration:true}));}} placeholder="Leave blank for your selected writer, or write the exact narration you want." className="mt-1 w-full rounded-lg border bg-white p-2 font-normal" /></label>
          <p className="text-xs text-[#647451]">Phoenix estimates the length from your complete narration. Your words are kept, not rewritten or stretched to fill time.</p>
          <label className="block text-sm font-semibold">Visual search brief (optional, one scene per line)<textarea rows={4} maxLength={650} value={visualBrief} onChange={event => {setVisualBrief(event.target.value);setActiveWriting(current=>({...current,visualBrief:true}));}} placeholder={kind === "Business video" ? "customer speaking to shop assistant\nshop assistant listening\ncustomer collecting purchase" : "person opening bedroom curtains\npouring water into glass\nwriting a morning plan"} className="mt-1 w-full rounded-lg border bg-white p-2 font-normal" /></label>
          <p className="text-xs text-[#647451]">Up to 8 short, concrete searches in story order. Use a consistent setting and subject. Leave blank for automatic shot planning. Selection checks catalog metadata, not the actual frames; judge visual relevance in the final review.</p>
        </details> : null}
        {kind === "Children's short story" && batchCount === 1 ? <details className="rounded-xl border p-3"><summary className="cursor-pointer text-sm font-semibold">Your story (optional)</summary><label className="block text-sm font-semibold">Story text<textarea rows={5} maxLength={20000} value={narration} onChange={event => {setNarration(event.target.value);setActiveWriting(current=>({...current,narration:true}));}} className="mt-1 w-full rounded-lg border p-2 font-normal" placeholder={explicitStarter ? "Leave blank for this starter story, or write your own." : "Write your own story, or leave blank for a new story."} /></label></details> : null}

        {kind === "Children's short story" && publishingFormat !== "youtube-full" ? (
          <label className="block rounded-xl border border-[#cad7a4] bg-[#f7faef] p-4 text-sm font-semibold">
            Output quantity
            <select
              value={batchCount}
              onChange={(event) => setBatchCount(Number(event.target.value) as 1 | 10)}
              className="mt-2 w-full rounded-xl border bg-white p-2 font-normal"
            >
              <option value={10}>10-part story series · 10 distinct videos</option>
              <option value={1}>One standalone video</option>
            </select>
            {batchCount === 10 ? (
              <span className="mt-2 block text-xs font-normal leading-5 text-[#647451]">
                Phoenix keeps the same original characters and world, gives every part its own hook and ending, and renders the ten files one at a time for laptop stability.
              </span>
            ) : null}
          </label>
        ) : null}

        <details className="border-t border-border pt-4 text-muted-foreground">
          <summary className="cursor-pointer text-xs font-semibold">How Phoenix will make this</summary>
          <p className="mt-3 flex items-center gap-2 text-sm font-semibold text-foreground">
            <ShieldCheck className="h-4 w-4" />
            {children ? "Original illustrated animation" : "Real stock footage with narration"}
          </p>
          <p className="mt-1 text-xs leading-5">
            {children
              ? "Include the audience and style in your idea. Phoenix makes the narration or song and renders the illustrated video for review."
              : "Phoenix writes a short narration, finds matching visuals, and renders the video for review."}
          </p>
        </details>
        <p className="text-xs text-muted-foreground">Review the finished video before posting.</p>
        </>}

        {error ? <p role="alert" className="rounded-xl bg-[#fff1e8] p-3 text-sm text-[#a74c2c]">{error}</p> : null}
        {busy ? <StudioActivity label={!fromBook && selectedNews ? "Preparing report" : "Preparing video"} /> : null}
        {fromBook || !selectedRecommendation ? <Button type="submit" disabled={createDisabled} className="bg-[#26331f] px-5 text-white">
          {busy ? "Preparing…" : fromBook ? "Create book video" : batchCount === 10 ? "Create 10 story videos" : "Create video"}
        </Button> : null}
      </form>
    </section>
  );
}
