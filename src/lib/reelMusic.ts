import { z } from "zod";
import type { ReviewFile } from "./reviewFiles";
import { publicInstagramAudioDiscovery, type InstagramAudioDiscovery, type InstagramAudioTrack } from "./instagramAudio";

export const reelMusicBriefSchema = z.object({
  version: z.literal(1),
  mood: z.enum(["calm", "warm", "reflective", "uplifting", "energetic", "playful", "uncertain"]),
  energy: z.enum(["low", "medium", "high", "unknown"]),
  reason: z.string().trim().min(8).max(200).regex(/^[^\u0000-\u001f\u007f]+$/),
  evidenceFrames: z.array(z.number().int().min(1).max(3)).min(1).max(3),
});
export type ReelMusicBrief = z.infer<typeof reelMusicBriefSchema>;
export type CatalogInstagramAudio = InstagramAudioTrack & { discovery?: InstagramAudioDiscovery };
export type ReelMusicPreference = "english-and-instrumental" | "hindi-and-instrumental" | "instrumental-only";
type RecordingKind = "english-vocal" | "hindi-vocal" | "instrumental";
export type RecommendedInstagramAudio = InstagramAudioTrack & { recommendation?: { rank: number; kind: RecordingKind; reason: string; discovery?: InstagramAudioDiscovery } };
export type ReelMusicRecommendation = { preference: ReelMusicPreference; basis: "sampled-frames" | "saved-observations"; mood: ReelMusicBrief["mood"]; energy: ReelMusicBrief["energy"]; reason: string };
type Seed = { title: string; alternateTitle?: string; artist: string; aliases?: string[]; kind: RecordingKind; moods: ReelMusicBrief["mood"][]; energy: "low" | "medium" | "high"; character: string; source: string; explicitOnly?: true };

export function reelMusicPreference(value: unknown): ReelMusicPreference | undefined {
  return value === "english-and-instrumental" || value === "hindi-and-instrumental" || value === "instrumental-only" ? value : undefined;
}

// Verified original recordings, not a claim of Meta availability, current trends
// or measured tempo. Mood/footage fit is editorial; never download these songs.
export const REEL_MUSIC_SEEDS: readonly Seed[] = [
  { title: "Take Me Home", artist: "Giulio Cercato", kind: "english-vocal", moods: ["calm", "warm", "reflective"], energy: "low", character: "dreamy English vocals", source: "https://www.youtube.com/watch?v=N6CG9pz-lmA", explicitOnly: true },
  { title: "Summer Feeling", artist: "Giulio Cercato", kind: "english-vocal", moods: ["warm", "uplifting", "playful"], energy: "medium", character: "bright English vocals", source: "https://music.apple.com/us/song/1863697515", explicitOnly: true },
  { title: "Holocene", artist: "Bon Iver", kind: "english-vocal", moods: ["calm", "reflective"], energy: "low", character: "reflective acoustic vocals", source: "https://boniver.org/audio/bon-iver/" },
  { title: "Banana Pancakes", artist: "Jack Johnson", kind: "english-vocal", moods: ["warm", "calm", "playful"], energy: "low", character: "relaxed acoustic vocals", source: "https://jackjohnsonmusic.com/music/inbetweendreams/" },
  { title: "Take Me Home, Country Roads", artist: "John Denver", kind: "english-vocal", moods: ["warm", "uplifting", "reflective"], energy: "medium", character: "nostalgic folk vocals", source: "https://johndenver.com/tracks/take-me-home-country-roads/" },
  { title: "Adventure Of A Lifetime", artist: "Coldplay", kind: "english-vocal", moods: ["uplifting", "energetic"], energy: "high", character: "bright, lively English vocals", source: "https://www.coldplay.com/release/adventure-of-a-lifetime/" },
  { title: "Levitating", artist: "Dua Lipa", kind: "english-vocal", moods: ["energetic", "playful"], energy: "high", character: "bright dance-pop vocals", source: "https://www.youtube.com/watch?v=WHuBW3qKm9g" },
  { title: "Upside Down", artist: "Jack Johnson", kind: "english-vocal", moods: ["playful", "warm", "uplifting"], energy: "medium", character: "light, curious acoustic vocals", source: "https://jackjohnsonmusic.com/music/singalongsandlullabiesforthefilmcuriousgeorge/" },
  { title: "A Walk", artist: "Tycho", kind: "instrumental", moods: ["calm", "warm", "uplifting"], energy: "medium", character: "spacious ambient instrumental", source: "https://tycho.bandcamp.com/track/a-walk" },
  { title: "saman", artist: "Ólafur Arnalds", kind: "instrumental", moods: ["calm", "reflective", "warm"], energy: "low", character: "gentle piano instrumental", source: "https://olafurarnalds.com/works/" },
  { title: "Experience", artist: "Ludovico Einaudi", aliases: ["Ludovico Einaudi Daniel Hope I Virtuosi Italiani", "Ludovico Einaudi, Daniel Hope, I Virtuosi Italiani"], kind: "instrumental", moods: ["reflective", "uplifting", "energetic"], energy: "medium", character: "building cinematic instrumental", source: "https://ludovicoeinaudi.com/in-a-time-lapse/" },
  { title: "Carefree", artist: "Kevin MacLeod", kind: "instrumental", moods: ["playful", "warm", "uplifting"], energy: "medium", character: "light, bouncy ukulele instrumental", source: "https://incompetech.com/music/royalty-free/index.html?gt=&isrc=USUAN1400037" },
  { title: "Monkeys Spinning Monkeys", artist: "Kevin MacLeod", kind: "instrumental", moods: ["playful", "uplifting"], energy: "high", character: "comic flute and plucked-string instrumental", source: "https://incompetech.com/music/royalty-free/?isrc=USUAN1400011" },
  { title: "Lamha Ye", artist: "Prateek Gandhi", kind: "hindi-vocal", moods: ["calm", "warm", "reflective"], energy: "low", character: "reflective Hindi vocals", source: "https://www.youtube.com/watch?v=ygfNZmGyxu0" },
  { title: "Pyar Ka Kalma", artist: "Prateek Gandhi", kind: "hindi-vocal", moods: ["calm", "warm", "reflective"], energy: "low", character: "warm melodic Hindi vocals", source: "https://www.youtube.com/watch?v=TehAmx18pxg" },
  { title: "Pyar Ka Kalma (Instrumental)", artist: "Prateek Gandhi", kind: "instrumental", moods: ["calm", "warm", "reflective"], energy: "low", character: "warm melodic instrumental", source: "https://www.youtube.com/watch?v=TehAmx18pxg", explicitOnly: true },
  { title: "Iktara", alternateTitle: "Iktara (From \"Wake Up Sid\")", artist: "Amit Trivedi, Kavita Seth & Amitabh Bhattacharya", aliases: ["Kavita Seth & Amitabh Bhattacharya"], kind: "hindi-vocal", moods: ["calm", "warm", "reflective"], energy: "low", character: "gentle acoustic Hindi vocals", source: "https://www.youtube.com/watch?v=ZlOZktsODpA" },
  { title: "O Sanam", artist: "Lucky Ali", kind: "hindi-vocal", moods: ["calm", "warm", "reflective"], energy: "low", character: "soft acoustic Hindi vocals", source: "https://www.youtube.com/watch?v=wR3r0NX1PJE" },
  { title: "Ilahi", alternateTitle: "Ilahi (From \"Yeh Jawaani Hai Deewani\")", artist: "Arijit Singh", aliases: ["Pritam & Arijit Singh"], kind: "hindi-vocal", moods: ["warm", "uplifting", "playful"], energy: "medium", character: "light traveling Hindi vocals", source: "https://tseries.com/videos/tseries/PL095CA373D64B70C0/fdubeMFwuGs?page=8" },
  { title: "Badtameez Dil", alternateTitle: "Badtameez Dil (From \"Yeh Jawaani Hai Deewani\")", artist: "Benny Dayal & Shefali Alvares", aliases: ["Benny Dayal"], kind: "hindi-vocal", moods: ["energetic", "playful"], energy: "high", character: "lively big-band Hindi vocals", source: "https://www.tseries.com/videos/tseries/PL9bw4S5ePsEE6Mtelp3MHiXYLtrmu-TvF/fVkRKY2PhTQ" },
];
export const REEL_MUSIC_LOOKUP_LIMIT = 3;
const normalized = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
function originalTitle(title: string) {
  // Reissues preserve the recording identity. Covers, live versions, remixes
  // and arbitrary suffixes cannot inherit its verified vocal-language label.
  return normalized(title.replace(/\s*(?:\(|\[|[-–—])\s*(?:(?:\d{4}\s+)?remaster(?:ed)?(?:\s+\d{4})?|original (?:mix|version)|album version)\s*[)\]]?\s*$/i, ""));
}
function artistCredits(artist: string) {
  return artist.split(/\s*(?:,|&|\band\b)\s*/i).map(normalized).filter(Boolean).sort().join("|");
}
export function musicSeedMatches(track: InstagramAudioTrack, seed: Seed) {
  // A Latin/English-looking title does not establish vocal language. Accept
  // only the verified original title/artist, not covers, remixes or extra acts.
  const title = originalTitle(track.title);
  return (title === normalized(seed.title) || (seed.alternateTitle !== undefined && title === normalized(seed.alternateTitle)))
    && [seed.artist, ...(seed.aliases || [])].some(artist => normalized(track.display_artist) === normalized(artist)
      || (artist.includes(",") && artistCredits(track.display_artist) === artistCredits(artist)));
}
// The visual mood is a better music cue than an unmeasured energy estimate.
export function quietVisualMusic(brief: ReelMusicBrief) {
  return brief.mood === "calm" || brief.mood === "reflective"
    || brief.mood === "warm" && brief.energy !== "high";
}

const energyLevel = { low: 0, medium: 1, high: 2, unknown: 1 } as const;

function fittingSeed(seed: Seed, brief: ReelMusicBrief, preference?: ReelMusicPreference) {
  const quiet = quietVisualMusic(brief);
  const vocal = preference === "hindi-and-instrumental" ? "hindi-vocal" : "english-vocal";
  return seed.moods.includes(brief.mood) && (!seed.explicitOnly || preference !== undefined)
    && (seed.kind === "instrumental" || (seed.kind === vocal && preference !== "instrumental-only" && (!quiet || preference !== undefined)))
    && (!quiet || seed.energy === "low");
}

export function musicSeedsFor(brief: ReelMusicBrief, preference?: ReelMusicPreference) {
  if (brief.mood === "uncertain") return [];
  const quiet = quietVisualMusic(brief);
  const energy = quiet ? 0 : energyLevel[brief.energy];
  const candidates = REEL_MUSIC_SEEDS.filter(seed => fittingSeed(seed, brief, preference))
    .map((seed, index) => ({ seed, index, score: Math.abs(energyLevel[seed.energy] - energy) }))
    .sort((a, b) => a.score - b.score || a.index - b.index);
  const chosen = candidates.slice(0, REEL_MUSIC_LOOKUP_LIMIT).map(item => item.seed);
  if (chosen.length && !chosen.some(seed => seed.kind === "instrumental")) {
    const instrumental = candidates.find(item => item.seed.kind === "instrumental");
    if (instrumental) chosen[chosen.length - 1] = instrumental.seed;
  }
  if (chosen.length && !chosen.some(seed => seed.kind !== "instrumental")) {
    const vocal = candidates.find(item => item.seed.kind !== "instrumental");
    if (vocal) chosen[chosen.length - 1] = vocal.seed;
  }
  return chosen;
}

const moodCatalog = {
  calm: { query: "ambient", cues: /\b(?:calm|ambient|peaceful|quiet|gentle|soft|relaxing|relaxed|chill|dreamy|meditation|piano)\b/ },
  warm: { query: "acoustic", cues: /\b(?:warm|acoustic|sunset|sunshine|sunny|gentle|relaxed|folk|ukulele)\b/ },
  reflective: { query: "piano", cues: /\b(?:reflective|piano|cinematic|quiet|melancholy|nostalgic|rain|dreamy|ambient)\b/ },
  uplifting: { query: "uplifting", cues: /\b(?:uplifting|hopeful|inspiring|bright|happy|adventure|cinematic|acoustic)\b/ },
  energetic: { query: "upbeat", cues: /\b(?:energetic|upbeat|lively|dance|driving|electronic|funk|bright)\b/ },
  playful: { query: "playful", cues: /\b(?:playful|fun|cheerful|happy|bouncy|comic|ukulele|funk)\b/ },
} as const;

/** Meta documents a blank query as trending; keyword matches alone establish no trend. */
export function musicCatalogQueries(brief: ReelMusicBrief, videoSeed = "", preference?: ReelMusicPreference): string[] {
  if (brief.mood === "uncertain") return [];
  const quiet = quietVisualMusic(brief);
  const energy = quiet ? 0 : energyLevel[brief.energy];
  const candidates = musicSeedsFor(brief, preference);
  const distance = (seed: Seed) => Math.abs(energyLevel[seed.energy] - energy);
  const closest = candidates.filter(seed => distance(seed) === Math.min(...candidates.map(distance)));
  const rotation = [...videoSeed.slice(0, 100)].reduce((hash, letter) => (hash * 31 + letter.charCodeAt(0)) >>> 0, 0);
  if (preference) {
    const preferred = candidates.filter(seed => preference === "instrumental-only" || seed.kind !== "instrumental");
    const seeds = preferred.length ? preferred : candidates;
    const start = seeds.length ? rotation % seeds.length : 0;
    const exact = [...seeds.slice(start), ...seeds.slice(0, start)].slice(0, 2).map(seed => `${seed.title.replace(/ \(Instrumental\)$/i, "")} ${seed.artist}`);
    return [...exact, `${moodCatalog[brief.mood].query} instrumental`];
  }
  const seed = closest[rotation % closest.length];
  if (quiet) {
    return [seed ? `${seed.title} ${seed.artist}` : "gentle piano instrumental", `${moodCatalog[brief.mood].query} instrumental`, "gentle piano instrumental"]
      .filter((query, index, all) => all.indexOf(query) === index).slice(0, REEL_MUSIC_LOOKUP_LIMIT);
  }
  return ["", seed ? `${seed.title} ${seed.artist}` : `${moodCatalog[brief.mood].query} instrumental`, `${moodCatalog[brief.mood].query} instrumental`]
    .filter((query, index, all) => all.indexOf(query) === index).slice(0, REEL_MUSIC_LOOKUP_LIMIT);
}

/** Prefer known recordings or explicit catalog labels; titles in English alone prove no vocal language. */
export function rankMusicCatalog(tracks: readonly CatalogInstagramAudio[], brief: ReelMusicBrief, limit = 6, preference?: ReelMusicPreference, recentAudioIds: readonly string[] = []): RecommendedInstagramAudio[] {
  if (brief.mood === "uncertain") return [];
  const quiet = quietVisualMusic(brief);
  const energy = quiet ? 0 : energyLevel[brief.energy];
  const candidates = new Map<string, { track: InstagramAudioTrack; kind: RecordingKind; score: number; reason: string; order: number }>();
  const recent = recentAudioIds.slice(0, 12);
  const useAge = (id: string) => {
    const position = recent.indexOf(id);
    return position === -1 ? recent.length : position;
  };
  const discoveries = new Map<string, InstagramAudioDiscovery>();
  for (const [order, track] of tracks.entries()) {
    const discovery = publicInstagramAudioDiscovery(track.discovery), previousDiscovery = discoveries.get(track.audio_id);
    if (discovery && (!previousDiscovery || (discovery.source === "meta-trending" && (previousDiscovery.source !== "meta-trending" || discovery.position < previousDiscovery.position)))) {
      discoveries.set(track.audio_id, discovery);
    }
    const original = REEL_MUSIC_SEEDS.find(seed => musicSeedMatches(track, seed));
    let kind: RecordingKind, score: number, reason: string;
    if (original) {
      if (!fittingSeed(original, brief, preference)) continue;
      const energyGap = Math.abs(energyLevel[original.energy] - energy);
      if (brief.energy !== "unknown" && energyGap > 1) continue;
      kind = original.kind;
      score = 100 - 15 * energyGap;
      reason = `${original.character} fits the ${brief.mood} visual mood. Verified recording identity; editorial fit, not audio analysis.`;
    } else {
      const title = normalized(track.title);
      if (/\b(?:guided meditation|deep sleep|sleep (?:music|therapy|aid)|white noise|binaural|solfeggio)\b/.test(title)) continue;
      const instrumental = /\b(?:instrumental|no vocals|without vocals)\b/.test(title);
      // Explicit absence labels are allowed; any other vocal declaration,
      // including language-qualified singing, contradicts an instrumental.
      const remainingLabels = title.replace(/\b(?:no vocals|without vocals)\b/g, "");
      const conflictingVocals = /\b(?:vocal\w*|sing(?:ing|er|ers)?|sung|lyric\w*|chant\w*|choir|choral|rap(?:ping)?)\b/.test(remainingLabels);
      // Unknown vocal language, generic trends and keyword hits without a
      // matching descriptive title never become automatic recommendations.
      if (!instrumental || conflictingVocals || !moodCatalog[brief.mood].cues.test(title)
        || /\b(?:cover|remix|karaoke|tribute)\b/.test(title)
        || /\b(?:not|non)\s*(?:(?:an?|fully|purely)\s+)?instrumental\b/.test(title)) continue;
      kind = "instrumental";
      const low = /\b(?:gentle|soft|quiet|calm|peaceful|relaxing|ambient|meditation)\b/.test(title);
      const high = /\b(?:energetic|upbeat|dance|driving|lively)\b/.test(title);
      if (quiet && (!low || /\b(?:beats?|drums?|percussion|hip hop|hiphop|trap|techno|edm|rock|lofi|lo fi)\b/.test(title))) continue;
      if ((energy === 0 && high) || (energy === 2 && low)) continue;
      score = 65 + ((energy === 0 && low) || (energy === 2 && high) ? 10 : 0);
      reason = `Catalog title labels an instrumental and a style fitting the ${brief.mood} mood. Metadata fit; audio was not analyzed.`;
    }
    const previous = candidates.get(track.audio_id);
    if (!previous || previous.score < score) candidates.set(track.audio_id, { track, kind, score, reason, order: previous?.order ?? order });
  }
  return [...candidates.values()].map(candidate => ({ ...candidate, discovery: discoveries.get(candidate.track.audio_id) }))
    .sort((left, right) => Number(preference !== undefined && left.kind === "instrumental") - Number(preference !== undefined && right.kind === "instrumental")
    || useAge(right.track.audio_id) - useAge(left.track.audio_id)
    || right.score - left.score || Number(right.discovery?.source === "meta-trending") - Number(left.discovery?.source === "meta-trending")
    || (left.discovery?.position ?? left.order) - (right.discovery?.position ?? right.order) || normalized(left.track.title).localeCompare(normalized(right.track.title))
    || left.track.audio_id.localeCompare(right.track.audio_id)).slice(0, Math.min(6, Math.max(0, limit))).map((candidate, index) => ({
      audio_id: candidate.track.audio_id, title: candidate.track.title, display_artist: candidate.track.display_artist,
      ...(candidate.track.preview_url ? { preview_url: candidate.track.preview_url } : {}),
      recommendation: { rank: index + 1, kind: candidate.kind, reason: candidate.reason, ...(candidate.discovery ? { discovery: candidate.discovery } : {}) },
    }));
}

/** Uses actual saved frame observations, never a topic/title/hashtag template. */
export function musicBriefFromReview(file: ReviewFile): { brief: ReelMusicBrief; basis: ReelMusicRecommendation["basis"] } | null {
  if (file.quality.research || file.quality.subtitles?.decision === "speech" || file.artifacts?.narration
    || ["local-narration", "local-narration-music", "supplied-song"].includes(file.quality.audio)) return null;
  const analysis = file.quality.postingAnalysis;
  if (analysis?.status !== "COMPLETE" || !Array.isArray(analysis.observations) || !analysis.observations.length) return null;
  const observations = analysis.observations.slice(0, 6).filter(value => typeof value === "string").map(value => value.slice(0, 400));
  const evidenceFrames = [...new Set(observations.flatMap(value => { const frame = /^Frame ([1-3]):/.exec(value); return frame ? [Number(frame[1])] : []; }))];
  if (!evidenceFrames.length) return null;
  const evidence = observations.filter(value => /^Frame [1-3]:/.test(value)).join(" ").toLowerCase();
  // A visible animal, road or flower cannot establish a comic, adventurous or
  // devotional soundtrack. Keep the saved audio when context needs more than scenery.
  if (/\b(?:injur\w*|dead|death|funeral|memorial|victims?|police|soldiers?|protest\w*|courts?|courtrooms?|hospitals?|war|disaster\w*|krishna|arjuna|bhagavad|gita|deit\w*|religious|devotional|temples?|prayer|worship|scriptures?)\b|कृष्ण|अर्जुन|गीता/iu.test(evidence)
      || /\b(?:not|never|no|without)\b.{0,24}\b(?:play\w*|calm|peaceful|quiet|relax\w*|warm|golden|sunrise|sunset)\b/i.test(evidence)) return null;
  const profile = reelMusicBriefSchema.safeParse(analysis.musicBrief);
  if (profile.success && profile.data.evidenceFrames.every(frame => evidenceFrames.includes(frame))) return { brief: profile.data, basis: "sampled-frames" };
  const match: [RegExp, ReelMusicBrief["mood"], ReelMusicBrief["energy"]][] = [
    [/\b(?:play(?:s|ing|ful)|frolick\w*)\b/, "playful", "medium"],
    [/\b(?:sunset|sunrise|golden|orange light|warm light)\b/, "warm", "low"],
    [/\b(?:skateboard(?:ing)?|cycl(?:ing|ists?)|running|runners?)\b/, "energetic", "medium"],
    [/\b(?:rain|raindrops|fog|mist|snow)\b/, "reflective", "low"],
    [/\b(?:forest|trees|leaves|water|waves|sea|ocean|clouds|grass)\b/, "calm", "low"],
  ];
  const found = match.find(([cue]) => cue.test(evidence));
  if (!found) return null;
  return { basis: "saved-observations", brief: { version: 1, mood: found[1], energy: found[2], evidenceFrames,
    reason: `Saved sampled-frame observations suggest a ${found[1]} visual mood; this is an editorial music fit, not a full-video or audio review.` } };
}
