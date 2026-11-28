import { CONTENT_IDEAS, type ContentIdea, type SuggestionContext, type SuggestionReason } from "./contentIdeas";

export const FOOTAGE_SUGGESTION_STORAGE_KEY = "phoenix-footage-suggestions-v1";
export const FOOTAGE_SUGGESTION_COUNT = 6;
export const QUICK_TEMPLATE_COUNT = 5;
export const FOOTAGE_SUGGESTION_REFRESH_MS = 24 * 60 * 60 * 1000;
export const FOOTAGE_SUGGESTION_REFRESH_AT_KEY = "phoenix-footage-suggestion-next-refresh-v2";

type RefreshScheduler = {
  refresh: () => Promise<boolean>;
  storage: Pick<Storage, "getItem" | "setItem">;
  now: () => number;
  setTimeout: (callback: () => void, delay: number) => unknown;
  clearTimeout: (handle: unknown) => void;
  subscribeResume?: (listener: () => void) => () => void;
  key?: string;
  initialDue?: number;
};

/** One persisted due date per UI surface; failed refreshes retry in one minute. */
export function installFootageSuggestionRefresh({ refresh, storage, now, setTimeout, clearTimeout, subscribeResume, key, initialDue }: RefreshScheduler) {
  const storageKey = key ? `${FOOTAGE_SUGGESTION_REFRESH_AT_KEY}:${key}` : FOOTAGE_SUGGESTION_REFRESH_AT_KEY;
  let stopped = false, running = false, invalidated = false, timer: unknown;
  let due = now() + FOOTAGE_SUGGESTION_REFRESH_MS;
  try {
    const saved = Number(storage.getItem(storageKey));
    if (Number.isSafeInteger(saved) && saved > 0) due = saved;
  } catch { /* A memory-only deadline still keeps this visit on schedule. */ }
  if (initialDue !== undefined && Number.isSafeInteger(initialDue) && initialDue >= 0) due = Math.min(due, initialDue);
  const persist = () => { try { storage.setItem(storageKey, String(due)); } catch { /* Browser storage can be unavailable. */ } };
  persist();
  const schedule = (delay: number) => {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => { timer = undefined; void check(); }, Math.max(0, delay));
  };
  async function check() {
    if (stopped) return;
    const remaining = due - now();
    if (remaining > 0) { schedule(remaining); return; }
    if (running) return;
    invalidated = false;
    running = true;
    let succeeded = false;
    try { succeeded = await refresh(); } catch { succeeded = false; }
    running = false;
    if (stopped) return;
    if (invalidated) { schedule(0); return; }
    if (succeeded) { due = now() + FOOTAGE_SUGGESTION_REFRESH_MS; persist(); schedule(FOOTAGE_SUGGESTION_REFRESH_MS); }
    else schedule(60_000);
  }
  void check();
  const unsubscribe = subscribeResume?.(() => { if (timer !== undefined) clearTimeout(timer); timer = undefined; void check(); });
  function stop() {
    stopped = true;
    if (timer !== undefined) clearTimeout(timer);
    unsubscribe?.();
  }
  function refreshNow() {
    if (stopped) return;
    due = now();
    invalidated = true;
    persist();
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    void check();
  }
  return { stop, refreshNow };
}
// Keep the existing IDs/cursor order; append visual keywords rather than scripted premises.
const topics: Record<string, readonly [string, string]> = {
  "0-0": ["Nature", "nature"], "0-1": ["Ocean", "ocean"], "0-2": ["Birds", "birds"],
  "0-3": ["Forest", "forest"], "0-4": ["Butterflies", "butterflies"],
  "1-0": ["City streets", "city street"], "1-1": ["Mountains", "mountains"], "1-2": ["Rain", "rain"], "1-3": ["Train", "train"],
  "2-0": ["Baking", "baking"], "2-1": ["Pottery", "pottery"], "2-2": ["Coffee", "coffee"], "2-3": ["Drawing", "drawing"], "2-4": ["Markets", "market"],
  "3-0": ["Cats", "cat"], "3-1": ["Dogs", "dog"], "3-2": ["Horses", "horses"], "3-3": ["Gardens", "garden"],
  "8-0": ["Parks", "park"], "8-1": ["Cycling", "cycling"], "8-2": ["Climbing", "climbing"], "8-3": ["Skating", "skateboard"],
};
const extraTopics: Array<{ category: string; titles: string[] }> = [
  { category: "Places & travel", titles: ["Switzerland", "Norway", "Iceland", "Italy", "Japan", "Canada", "Scotland", "Austria", "New Zealand", "Alps", "Dolomites", "Fjords", "Glaciers", "Lighthouse", "Coastal road", "Countryside"] },
  { category: "Nature & wildlife", titles: ["Waterfall", "Lake", "River", "Beach", "Sunset", "Sunrise", "Aurora", "Desert", "Dunes", "Cliffs", "Island", "Meadow", "Snow", "Rainforest", "Tulips", "Lavender", "Autumn", "Spring",
    "Tidal pools", "Ocean waves", "Ferns", "Pine forest", "Rocky coast", "Snowfall", "Mountain stream", "Wildflowers", "Birch trees", "Sea stacks", "Coral reef", "Bamboo forest"] },
  { category: "Animals & everyday moments", titles: ["Dolphins", "Turtles", "Deer", "Foxes", "Owls", "Penguins", "Elephants", "Jellyfish", "Otters", "Whales", "Seals", "Giraffes", "Lions", "Pandas", "Rabbits", "Flamingos", "Parrots", "Squirrels", "Dragonflies", "Bees",
    "Bison", "Wolves", "Zebras", "Cheetahs", "Meerkats", "Hummingbirds", "Woodpeckers", "Swans", "Puffins", "Chameleons", "Starfish", "Manta rays"] },
  { category: "Movement & outdoors", titles: ["Steam train", "Railway", "Tram", "Sailing", "Kayaking", "Skiing", "Surfing", "Hiking"] },
  { category: "Architecture & design", titles: ["Architecture", "Bridges", "Castles", "Skyscrapers", "Libraries", "Museums", "Courtyards", "Staircases", "Town streets", "Stone streets", "Windmills", "Greenhouses", "Lighthouses", "City traffic", "Glass buildings", "Wooden houses"] },
];
// Country + one visible subject stays searchable; landlocked places do not
// receive invented coast/beach suggestions. These are not filming-location claims.
const countryTopics: Array<[string, string[]]> = [
  ["Switzerland", ["lakes", "mountains", "trains", "valleys", "villages", "waterfalls"]],
  ["Norway", ["fjords", "coast", "waterfalls", "mountains", "villages", "trains"]],
  ["Iceland", ["waterfalls", "glaciers", "coast", "volcanoes", "lagoons", "aurora"]],
  ["Italy", ["coast", "mountains", "villages", "lakes", "canals", "countryside"]],
  ["Japan", ["gardens", "trains", "forests", "mountains", "coast", "blossoms"]],
  ["Canada", ["lakes", "forests", "mountains", "coast", "trains", "snow"]],
  ["Scotland", ["lakes", "castles", "coast", "highlands", "villages", "trains"]],
  ["Austria", ["mountains", "lakes", "villages", "trains", "valleys", "forests"]],
  ["France", ["villages", "coast", "vineyards", "mountains", "lavender", "trains"]],
  ["Germany", ["castles", "forests", "lakes", "trains", "villages", "rivers"]],
  ["Portugal", ["coast", "cliffs", "villages", "trams", "vineyards", "waves"]],
  ["Spain", ["coast", "villages", "mountains", "fields", "cities", "trains"]],
  ["Greece", ["islands", "coast", "villages", "boats", "cliffs", "sunset"]],
  ["Croatia", ["coast", "islands", "waterfalls", "villages", "boats", "forests"]],
  ["Slovenia", ["lakes", "mountains", "forests", "rivers", "villages", "waterfalls"]],
  ["Finland", ["lakes", "forests", "snow", "aurora", "cabins", "coast"]],
  ["Sweden", ["lakes", "forests", "islands", "villages", "trains", "snow"]],
  ["Netherlands", ["canals", "windmills", "tulips", "cycling", "villages", "coast"]],
  ["Ireland", ["cliffs", "coast", "castles", "countryside", "villages", "rivers"]],
  ["Nepal", ["mountains", "valleys", "villages", "rivers", "forests", "trails"]],
  ["Indonesia", ["islands", "waterfalls", "forests", "volcanoes", "beaches", "terraces"]],
  ["Thailand", ["islands", "beaches", "forests", "waterfalls", "boats", "villages"]],
  ["Australia", ["coast", "beaches", "desert", "forests", "reefs", "wildlife"]],
  ["Chile", ["mountains", "glaciers", "desert", "lakes", "coast", "forests"]],
];
const ideas: ContentIdea[] = [...CONTENT_IDEAS.filter(idea => idea.workflow === "stock-reel").map(idea => {
  const title = topics[idea.id]?.[0] || idea.query.split(/\s+/).slice(0, 2).join(" ");
  // The selected chip must insert what it displays, not a hidden singular or
  // alternate keyword. Providers still receive the same broad topic.
  return { ...idea, title, query: title };
}), ...extraTopics.flatMap(({ category, titles }) => titles.map(title => ({ id: `footage-${title.toLowerCase().replace(/\s+/g, "-")}`, category, title, query: title, workflow: "stock-reel" as const }))),
...countryTopics.flatMap(([country, subjects]) => subjects.map(subject => {
  const title = `${country} ${subject}`;
  return { id: `footage-${country.toLowerCase()}-${subject}`, category: "Places & travel", title, query: title, workflow: "stock-reel" as const };
}))];
// Each title is also the catalog query the card submits. The angle describes
// the proposed edit, so it never turns an unverified action into a footage claim.
const templateMoments: Array<{ idea: ContentIdea; group: number; angle: string }> = ([
  [0, "Lion cubs", "Lead with the cubs interacting, then widen to their surroundings."],
  [0, "Cheetah walking", "Start where the cheetah's spotted coat and stride are easy to see."],
  [0, "Chameleon climbing", "Open close on the chameleon's grip as it moves along a branch."],
  [0, "Seal swimming", "Follow the seals through the water from the clearest opening view."],
  [0, "Squirrel eating", "Open close enough to see what the squirrel is doing with its paws."],
  [0, "Otter swimming", "Lead with the otter in motion and keep the following shots on the water."],
  [0, "Elephant bathing", "Start at water level with the elephants, then show the splashes."],
  [0, "Hummingbird feeding", "Open as the hummingbird hovers near a flower."],
  [0, "Zebra grazing", "Begin on the zebras and show their stripes as they move through the grass."],
  [0, "Penguin walking", "Open close enough to read the penguin's walk before widening out."],
  [0, "Panda eating", "Begin close on the panda handling its food."],
  [0, "Giraffe feeding", "Frame the giraffe's head and the leaves together in the opening."],
  [0, "Turtle swimming", "Lead with a clear underwater view of the turtle in motion."],
  [0, "Duck preening", "Open with the duck's beak and feathers filling the shot."],
  [0, "Flamingo feeding", "Frame the bird and the water together so the feeding movement reads immediately."],
  [0, "Butterfly feeding", "Start close on the butterfly at a flower and keep the surrounding scene consistent."],
  [0, "Bee pollinating", "Open close on the bee among the petals."],
  [0, "Fox walking", "Open with an unobstructed view of the fox as it moves."],
  [1, "Tidal pools", "Start at the water's edge and follow the change in one rocky pool."],
  [1, "Ocean waves", "Lead with one wave breaking and carry that movement through the reel."],
  [1, "Forest sunlight", "Begin with light through the trees and stay in the same woodland atmosphere."],
  [1, "Snowfall", "Make the falling flakes visible in the opening, then show their surroundings."],
  [1, "Mountain stream", "Start close to the current and follow the direction of the water."],
  [1, "Forest waterfall", "Put the falling water in the first shot and keep the rest around that landscape."],
  [1, "Coral reef", "Begin below the surface with the reef filling the frame."],
  [1, "Aurora", "Open with the brightest part of the sky and keep one night setting."],
  [1, "Wildflowers", "Start close enough to see the movement of the flowers, then reveal the field."],
  [1, "Sea stacks", "Begin with the rock formations visible and hold the same coastal setting."],
  [2, "Mountain lake", "Reveal the lake early, then move between the shoreline and surrounding peaks."],
  [2, "Coastal road", "Put the road and coastline in the same opening, then follow the route."],
  [2, "Swiss railway", "Open with the train in view and keep the journey tied to source-supported scenery."],
  [2, "Alpine village", "Show the village and mountain setting in the same opening."],
  [2, "Coastal cliffs", "Start with the cliff edge and water in one readable shot."],
  [3, "Steam train", "Open with a clear view of the engine and use shots from a consistent rail setting."],
  [3, "Forest train", "Place the train in the first shot and keep the wooded route consistent."],
] as const).map(([group, title, angle]) => {
  const category = ["Animals & everyday moments", "Nature & wildlife", "Places & travel", "Movement & outdoors"][group];
  const idea = ideas.find(candidate => candidate.title === title)
    ?? { id: `moment-${title.toLowerCase().replace(/\s+/g, "-")}`, category, title, query: title, workflow: "stock-reel" as const };
  return { idea, group, angle };
});
const momentsById = new Map(templateMoments.map(moment => [moment.idea.id, moment]));
const templateIdeas = templateMoments.map(moment => moment.idea);
const completedMomentWindow = 30 * FOOTAGE_SUGGESTION_REFRESH_MS;
// Balance each visible batch; a long country list must not crowd out wildlife.
const animals = new Set(["Birds", "Butterflies", "Cats", "Dogs", "Horses", ...extraTopics[2].titles]);
const places = new Set(extraTopics[0].titles);
const nature = new Set(["Nature", "Ocean", "Forest", "Mountains", "Rain", "Gardens", "Parks"]);
const pools: ContentIdea[][] = Array.from({ length: FOOTAGE_SUGGESTION_COUNT }, () => []);
for (const idea of ideas) {
  const group = animals.has(idea.title) ? 0
    : idea.category === "Nature & wildlife" || nature.has(idea.title) ? 1
    : places.has(idea.title) ? 2
    : idea.category === "Movement & outdoors" || idea.title === "Train" ? 3
    : idea.category === "Architecture & design" || idea.title === "Cities" || idea.title === "City streets" ? 4
    : countryTopics.some(([country]) => idea.title.startsWith(country + " ")) ? 2 : 5;
  pools[group].push(idea);
}
// Legacy IDs stay in `ideas` for saved history and manual lookup. The default
// suggestions stay within the visual subjects supported by this account.
const rejectedTopicWords = /\b(?:class\w*|english|skat(?:e\w*|ing)|draw\w*|sketch\w*)\b/gi;
const rejectedSuggestions = new RegExp(rejectedTopicWords.source, "i");
const suggestionPools = pools.slice(0, 5).map(pool => pool.filter(idea => !rejectedSuggestions.test(`${idea.title} ${idea.query}`)));
const gcd = (a: number, b: number): number => b ? gcd(b, a % b) : a;
const cursorLimit = suggestionPools.reduce((period, pool) => period / gcd(period, pool.length) * pool.length, 1) * FOOTAGE_SUGGESTION_COUNT;
function validCursor(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value < cursorLimit;
}
export function stockFootageSuggestions(cursor = 0): ContentIdea[] {
  const start = validCursor(cursor) ? cursor : 0;
  const batch = Math.floor(start / FOOTAGE_SUGGESTION_COUNT);
  const picked = suggestionPools.map(pool => pool[batch % pool.length]);
  const animalPool = suggestionPools[0];
  const adjacentBaseIds = new Set([...picked, ...suggestionPools.map(pool => pool[(batch + animalPool.length - 1) % pool.length])].map(idea => idea.id));
  const extra = Array.from({ length: animalPool.length }, (_, offset) => animalPool[(batch + 2 + offset) % animalPool.length])
    .find(idea => !adjacentBaseIds.has(idea.id));
  if (extra) picked.push(extra);
  return picked;
}
const byId = new Map([...ideas, ...templateIdeas].map(idea => [idea.id, idea]));
export function stockTopicPool(): ContentIdea[] { return [...byId.values()]; }
type SuggestionStorage = Pick<Storage, "getItem" | "setItem">;
function storedFootageSuggestions(storage: SuggestionStorage, fallbackCursor = 0) {
  let cursor = validCursor(fallbackCursor) ? fallbackCursor : 0;
  let seen: string[] = [], remembered = true;
  try {
    const raw = storage.getItem(FOOTAGE_SUGGESTION_STORAGE_KEY);
    if (raw && raw.length <= 8192) {
      const saved = JSON.parse(raw);
      if (saved?.version === 1 && validCursor(saved.cursor)) {
        cursor = saved.cursor;
        if (Array.isArray(saved.seen)) {
          const known: string[] = saved.seen.filter((id: unknown): id is string => typeof id === "string" && byId.has(id));
          seen = [...new Set(known)].slice(-48);
        }
      }
    }
  } catch { remembered = false; }
  return { cursor, seen, remembered };
}
export function nextStoredFootageSuggestions(storage: Pick<Storage, "getItem" | "setItem">, fallbackCursor = 0) {
  const { cursor, seen, remembered: loaded } = storedFootageSuggestions(storage, fallbackCursor);
  let remembered = loaded;
  const nextCursor = (cursor + FOOTAGE_SUGGESTION_COUNT) % cursorLimit;
  try { storage.setItem(FOOTAGE_SUGGESTION_STORAGE_KEY, JSON.stringify({ version: 1, cursor: nextCursor, seen })); }
  catch { remembered = false; }
  return { ideas: stockFootageSuggestions(cursor), cursor, nextCursor, seen, remembered };
}
/** Record the batch actually displayed; a pending request has shown no new topics. */
export function recordStoredFootageSuggestions(storage: SuggestionStorage, batch: Array<{ id: string } | string>, nextCursor: number) {
  const saved = storedFootageSuggestions(storage, nextCursor);
  const shown = batch.slice(0, FOOTAGE_SUGGESTION_COUNT).map(idea => typeof idea === "string" ? idea : idea.id).filter(id => byId.has(id));
  const seen = [...saved.seen.filter(id => !shown.includes(id)), ...new Set(shown)].slice(-48);
  const cursor = validCursor(nextCursor) ? nextCursor : saved.cursor;
  let remembered = saved.remembered;
  try { storage.setItem(FOOTAGE_SUGGESTION_STORAGE_KEY, JSON.stringify({ version: 1, cursor, seen })); }
  catch { remembered = false; }
  return { seen, cursor, remembered };
}

const subjectWords = (value: string) => value.normalize("NFKC").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const subjectPhrase = (value: string) => subjectWords(value).replace(/\b(?:bunny|bunnies)\b/g, "rabbit").replace(/\bbutterflies\b/g, "butterfly")
  .replace(/\bcities\b/g, "city").replace(/\bleaves\b/g, "leaf").replace(/\b([a-z]{3,})s\b/g, "$1");
const familyNames = ["wildlife", "nature", "travel", "outdoor movement", "architecture", "hands-on"];
const familyCues = [
  /\b(?:animals?|wildlife|birds?|butterfl(?:y|ies)|cats?|kittens?|dogs?|pupp(?:y|ies)|horses?|dolphins?|turtles?|deer|fox(?:es)?|owls?|penguins?|elephants?|jellyfish|otters?|whales?|seals?|giraffes?|lions?|pandas?|rabbits?|bunn(?:y|ies)|flamingos?|parrots?|squirrels?|dragonfl(?:y|ies)|bees?|bison|wolf|wolves|zebras?|cheetahs?|meerkats?|hummingbirds?|woodpeckers?|swans?|puffins?|chameleons?|starfish|manta rays?)\b/,
  /\b(?:nature|forests?|woodlands?|trees?|leaves|foliage|gardens?|parks?|waterfalls?|lakes?|rivers?|ocean|sea|beach(?:es)?|sunsets?|sunrises?|aurora|deserts?|dunes?|cliffs?|islands?|meadows?|snow(?:fall)?|rainforests?|tulips?|lavender|autumn|spring|mountains?|glaciers?|fjords?|landscapes?|tidal pools?|ferns?|wildflowers?|coral reefs?)\b/,
  /\b(?:travel|scenery|scenic|alps|dolomites|countryside|coastal|villages?|journey|switzerland|norway|iceland|italy|japan|canada|scotland|austria|zealand|france|germany|portugal|spain|greece|croatia|slovenia|finland|sweden|netherlands|ireland|nepal|indonesia|thailand|australia|chile)\b/,
  /\b(?:trains?|railway|trams?|sailing|sailboats?|kayak(?:ing)?|skiing|surfing|hiking|cycling|bicycle|climbing|skating|skateboard)\b/,
  /\b(?:architecture|bridges?|castles?|skyscrapers?|libraries|library|museums?|courtyards?|staircases?|town|streets?|windmills?|greenhouses?|lighthouses?|buildings?|houses?|city|cities)\b/,
  /\b(?:bak(?:e|ing)|bread|pottery|clay|coffee|drawing|sketch|markets?|craft|cooking|kitchen|weaving)\b/,
];
const countryNames = [...countryTopics.map(([name]) => name), "New Zealand"];
function subjectKey(value: string) {
  const text = subjectWords(value);
  const country = countryNames.find(name => new RegExp(`\\b${name.toLowerCase()}\\b`).test(text));
  if (country) return `country:${country.toLowerCase()}`;
  if (/\b(?:steam train|trains?|railway)\b/.test(text)) return "train";
  return subjectPhrase(text);
}
const ideaGroup = new Map(pools.flatMap((pool, group) => pool.map(idea => [idea.id, group] as const)));
const hash = (value: string) => [...value].reduce((result, character) => (result * 31 + character.charCodeAt(0)) >>> 0, 0);
function mentionedSubjects(value: string, choices: ContentIdea[], key: (value: string) => string) {
  const phrase = ` ${subjectPhrase(value)} `;
  return choices.filter(idea => phrase.includes(` ${subjectPhrase(idea.query)} `)).map(idea => key(idea.query));
}

/** Relevance comes from saved content, not a generic rotating country list or an extra model call. */
export function personalizedStockSuggestions(context: SuggestionContext, cursor = 0, seen: string[] = [], quickTemplates = false): { ideas: Array<ContentIdea & SuggestionReason>; nextCursor: number } {
  const safeCursor = Number.isSafeInteger(cursor) && cursor >= 0 && cursor < 1_000_000 ? cursor : 0;
  const period = Math.floor(context.now / FOOTAGE_SUGGESTION_REFRESH_MS);
  const recent = context.recent.filter(record => record.workflow === "stock-reel" && !record.news).slice(0, 120);
  const choices = quickTemplates ? templateIdeas : ideas;
  const key = quickTemplates ? subjectPhrase : subjectKey;
  const completed = quickTemplates ? recent.filter(record => context.now - Date.parse(record.createdAt) < completedMomentWindow) : recent;
  const blocked = new Set(completed.flatMap(record => [key(record.title), ...mentionedSubjects(quickTemplates ? record.title
    : `${record.title} ${record.observations.slice(0, 3).join(" ")}`, choices, key)]));
  const lastShown = new Map<string, number>();
  seen.slice(quickTemplates ? -15 : -48).forEach((id, index) => {
    const idea = byId.get(id);
    if (idea) lastShown.set(key(idea.query), index);
  });
  const feedback = new Map(context.feedback.slice(0, 120).map(record => [record.reviewId, record]));
  const rankingHistory = recent.some(record => record.posted)
    ? recent.filter(record => record.posted || feedback.get(record.reviewId)?.decision === "keep") : recent;
  const scores = familyNames.map(() => 0), kept = familyNames.map(() => 0), posted = familyNames.map(() => 0), measured = familyNames.map(() => 0);
  const topicScores = new Map<string, number>(), measuredTopics = new Set<string>();
  function addTopicEvidence(text: string, weight: number, measuredEvidence = false) {
    const words = new Set(subjectPhrase(text).split(" ").filter(Boolean));
    for (const idea of choices) {
      const topic = subjectPhrase(idea.query), parts = topic.split(" ").filter(Boolean);
      const coverage = parts.length ? parts.filter(part => words.has(part)).length / parts.length : 0;
      if (coverage < 1) continue;
      topicScores.set(topic, (topicScores.get(topic) || 0) + weight * coverage);
      if (measuredEvidence) measuredTopics.add(topic);
    }
  }
  for (const record of rankingHistory.slice(0, 30)) {
    const age = Math.max(0, (context.now - Date.parse(record.createdAt)) / 86_400_000);
    const weight = Number.isFinite(age) ? (record.posted ? 8 : 4) / (1 + age / 15) : 0;
    const literal = subjectWords(`${record.title} ${record.observations.slice(0, 3).join(" ")}`)
      .replace(rejectedTopicWords, " ");
    const review = feedback.get(record.reviewId);
    const approved = review?.decision === "keep" && review.storyRating >= 3 && review.visualRating >= 3;
    addTopicEvidence(`${record.title} ${record.observations.slice(0, 3).join(" ")}`, weight + (approved ? 4 : 0));
    familyCues.forEach((cue, group) => { if (cue.test(literal)) {
      scores[group] += weight + (approved ? 4 : 0);
      if (approved) kept[group]++;
      if (record.posted) posted[group]++;
    } });
  }
  for (const preference of context.strongerTopics.slice(0, 12)) {
    if (preference.workflow !== "stock-reel" || preference.evidenceCount < 2) continue;
    addTopicEvidence(preference.topic, Math.min(4, preference.evidenceCount), true);
    familyCues.forEach((cue, group) => { if (cue.test(subjectWords(preference.topic))) { scores[group] += Math.min(4, preference.evidenceCount); measured[group] += preference.evidenceCount; } });
  }
  if (quickTemplates) {
    const subjects = [...new Set((context.strongerStockSubjects || []).slice(0, 30).map(subjectPhrase))];
    for (const group of [0, 1]) {
      const positive = subjects.filter(subject => familyCues[group].test(subject)).length;
      if (positive < 2) continue;
      scores[group] += Math.min(4, positive);
      measured[group] = Math.max(measured[group], positive);
    }
  }
  const hasProfile = scores.some(score => score > 0);
  const affinity = scores.map((score, group) => score + (group === 1 ? scores[0] * .35 : group === 2 ? scores[1] * .15 : 0)
    + [0.006, 0.005, 0.003, 0.004, 0.002, 0.001][group]);
  const supportedGroups = new Set<number>(hasProfile
    ? scores.flatMap((score, group) => score > 0 ? [group] : [])
    : suggestionPools.flatMap((pool, group) => pool.length ? [group] : []));
  const groupFor = (idea: ContentIdea) => (quickTemplates ? momentsById.get(idea.id)?.group : ideaGroup.get(idea.id))!;
  const candidates = choices
    .filter(idea => !rejectedSuggestions.test(`${idea.title} ${idea.query}`)
      && supportedGroups.has(groupFor(idea))
      && (groupFor(idea) !== 5 || (topicScores.get(subjectPhrase(idea.query)) || 0) > 0))
    .filter(idea => !hasProfile || idea.title !== "Nature")
    .map(idea => ({ idea, subject: key(idea.query), topic: subjectPhrase(idea.query), group: groupFor(idea), tie: hash(`${period}:${safeCursor}:${idea.id}`) }))
    .sort((a, b) => Number(measuredTopics.has(b.topic)) - Number(measuredTopics.has(a.topic))
      || (hasProfile ? affinity[b.group] - affinity[a.group] : 0)
      || (topicScores.get(b.topic) || 0) - (topicScores.get(a.topic) || 0) || a.tie - b.tie || a.idea.id.localeCompare(b.idea.id));
  const selected: typeof candidates = [], usedGroups = new Map<number, number>(), usedSubjects = new Set<string>();
  const fresh = candidates.filter(candidate => !blocked.has(candidate.subject) && !lastShown.has(candidate.subject));
  const mainGroups = [...supportedGroups].sort((a, b) => affinity[b] - affinity[a]).slice(0, 2);
  const floor = (affinity[mainGroups[0]] ?? Infinity) * .5;
  const primaryGroups = hasProfile ? mainGroups.filter(group => affinity[group] >= floor) : [];
  let countryUsed = false;
  function pickFrom(available: typeof candidates, count = FOOTAGE_SUGGESTION_COUNT) {
    const variety = Math.min(6, new Set(available.map(candidate => candidate.group)).size);
    const perGroupLimit = Math.max(1, Math.ceil(FOOTAGE_SUGGESTION_COUNT / Math.max(1, variety)));
    while (selected.length < count) {
      const choice = available.find(candidate => {
        const limit = quickTemplates ? (candidate.group < 2 ? 3 : 1)
          : hasProfile ? (primaryGroups.includes(candidate.group) ? Math.max(perGroupLimit, 3) : 1) : perGroupLimit;
        return !usedSubjects.has(candidate.subject)
          && (usedGroups.get(candidate.group) || 0) < limit
          && (quickTemplates || usedGroups.size >= variety || !usedGroups.has(candidate.group))
          && (!countryUsed || !candidate.subject.startsWith("country:"));
      });
      if (!choice) break;
      selected.push(choice);
      usedSubjects.add(choice.subject);
      usedGroups.set(choice.group, (usedGroups.get(choice.group) || 0) + 1);
      countryUsed ||= choice.subject.startsWith("country:");
    }
  }
  if (quickTemplates) {
    const core = fresh.filter(candidate => candidate.group < 2);
    const leadGroup = core.some(candidate => candidate.group === 0) ? 0 : 1;
    pickFrom(core.filter(candidate => candidate.group === leadGroup), 2);
    pickFrom(core.filter(candidate => candidate.group !== leadGroup), 3);
    pickFrom(core, 3);
    const target = Math.min(QUICK_TEMPLATE_COUNT, selected.length + 2);
    pickFrom(fresh.filter(candidate => candidate.group >= 2), target);
    pickFrom(core.filter(candidate => candidate.group === 1), target);
  } else if (hasProfile) {
    // Start with areas the creator revisits; small incidental themes cannot
    // take half of the visible deck just to satisfy a variety quota.
    pickFrom(fresh.filter(candidate => primaryGroups.includes(candidate.group)), 3);
  }
  if (!quickTemplates) pickFrom(fresh);
  const exploration = ["A fresh wildlife subject with one consistent setting.", "Explore a different natural setting and visual thread.", "A new place to explore with source-supported footage.", "Follow one journey or outdoor activity to its natural ending.", "A visual change of pace using related buildings and details.", "A fresh subject from a visual theme in your recent reels."];
  return { ideas: selected.map(({ idea, topic, group }) => ({ ...idea,
    basis: measuredTopics.has(topic) || measured[group] ? "observed-response" as const : kept[group] ? "owner-feedback" as const : scores[group] > 0 ? "recent-content" as const : "explore" as const,
    reason: quickTemplates ? momentsById.get(idea.id)!.angle
      : measuredTopics.has(topic) ? "Related to subjects in your measured Instagram results, with a different filmable scene."
      : measured[group] ? `Try a new ${familyNames[group]} angle related to your measured Instagram results.`
      : kept[group] ? `Related to ${familyNames[group]} reels you kept, with a different subject.`
        : posted[group] ? `Related to your posted ${familyNames[group]} reels, with a fresh subject.`
          : scores[group] > 0 ? `Based on your recent ${familyNames[group]} reels, with a fresh subject.` : exploration[group],
  })), nextCursor: (safeCursor + FOOTAGE_SUGGESTION_COUNT) % 1_000_000 };
}
