import type { BookScene } from "./bookAdaptation";
import { planKidsAnimationScene, type KidsAnimationKind, type KidsAnimationScene } from "./kidsAnimation";

export type PitcherAction = "inspect" | "pick" | "drop" | "rise" | "drink";
export type Performance =
  | { type: "pitcher"; actions: PitcherAction[]; source: number }
  | { type: "cast"; cast: [KidsAnimationKind, KidsAnimationKind]; pose: KidsAnimationScene; source: number }
  | { type: "hosted"; source: number; clip?: string; sha256?: string; seconds?: number };

const crow = /\bcrows?\b|कौव[ेा]/iu;
const jug = /\b(?:pitcher|jug|jar|pot)\b|घड़|घड|मटक/iu;
const stone = /\b(?:pebbles?|stones?|rocks?)\b|कंकड़|कंकर|पत्थर/iu;
const actors: [RegExp, KidsAnimationKind][] = [
  [/\b(?:rabbit|bunny|hare)\b|खरगोश/iu, "bunny"], [/\b(?:dog|puppy)\b|कुत्त/iu, "dog"],
  [/\b(?:cat|kitten)\b|बिल्ली/iu, "cat"], [/\bfox\b|लोमड़ी/iu, "fox"],
  [/\bbear\b|भालू/iu, "bear"], [/\b(?:bird|chick|sparrow)\b|चिड़िया/iu, "bird"],
  [/\bfish\b|मछली/iu, "fish"],
];

function pitcherActions(text: string): PitcherAction[] {
  if (/\b(?:drove|drives?|driving|cars?|trucks?|fought|fights?|danced|dances|cooked|repaired|repairs?|wrote|writes?|painted|sang|sings?|built|builds?|swords?|guns?|magic|spells?|chased|scared|swam|swims?|read|reads|rescued)\b/iu.test(text)) return [];
  if (/\b(?:never|did not|could not|couldn't|unable to)\s+(?:lift|drop|drink|pick)\b/i.test(text)) return [];
  const matches: [PitcherAction,RegExp][] = [
    ["inspect", /\b(?:thirsty|peered|looked into|too (?:far|low|deep)|out of reach|could(?: not|n't) reach)\b|प्यास|नीचे था|नहीं पहुँच/iu],
    ["pick", /\b(?:pick(?:ed|s|ing)?|grabb?ed|gripped|lifted|scooped|took|collect(?:ed|s)|held|gathered up)\b|उठा|चोंच में लिया/iu],
    ["drop", /\b(?:drop(?:ped|s|ping)?|let (?:it|one|go)|released|tossed|fell (?:in|into)|plopped|put .*in)\b|डाल|गिरा|छोड़/iu],
    ["rise", /\b(?:rose|rises?|rising|climbed|higher|more pebbles|one (?:by one|after another)|kept dropping)\b|ऊपर|बढ़|उठने लगा/iu],
    ["drink", /\b(?:drank|drinks?|drinking|sipped|quenched|sips?)\b|पिया|पीने|पी लिया|बुझा/iu],
  ];
  const found = matches.map(([a, re]) => ({a,i:text.search(re)})).filter(m=>m.i>=0).sort((a,b)=>a.i-b.i);
  return found.map(m=>m.a);
}

function characterNames(text: string) {
  return actors.map(([pattern,kind])=>({kind,at:text.search(pattern)})).filter(a=>a.at>=0).sort((a,b)=>a.at-b.at).map(a=>a.kind);
}

const problem = "This passage needs more supported action to keep its meaning. The original draft is saved.";
const unresolved = /\b(?:but|until|suddenly|something|about to|began to|was going to)\s*[.!?…]*$/i;

/** Decide once, before recording. Never remove media independently of its source line. */
export function directBookScenes(scenes: BookScene[], automaticId?: string, generateMissing = false): BookScene[] {
  if (automaticId === "lion-mouse-animated") return scenes;
  const source = scenes.map(s=>s.narration).join(" ");
  const pitcher = crow.test(source) && jug.test(source) && stone.test(source);
  const cast = characterNames(source);
  let previous: KidsAnimationScene | undefined;
  const result: BookScene[] = [];
  for (const [index,s] of scenes.entries()) {
    const line=s.narration;
    const sourceIndex = s.performance?.source ?? index;
    let performance: Performance | undefined;
    if (pitcher) {
      const actions = pitcherActions(line);
      if (actions.length) performance = { type: "pitcher", actions, source:sourceIndex };
    } else if (cast.length === 2) {
      const lineActors = characterNames(line);
      const pose = planKidsAnimationScene("",line,index,previous);
      if (pose.action !== "sway" && pose.action !== "listen" && (pose.action !== "reach" || pose.prop !== "none")
        && !/\b(?:didn't|did not|never|couldn't|could not|refused to|pretended to)\b/i.test(line)
        && (lineActors.length || previous)) {
        performance = { type:"cast",cast:[cast[0],cast[1]],pose,source:sourceIndex };
        previous = pose;
      }
    }
    if (!performance && generateMissing) performance = {type:"hosted",source:sourceIndex};
    if (performance) result.push({...s,performance});
  }
  const first = result[0]?.narration || "", end = result.at(-1)?.narration || "";
  if (result.length < 2 || unresolved.test(end)
      || result.some((s,i)=>i>0 && s.performance!.source > result[i-1].performance!.source + 1
          && /^(?:because of that|that's why|therefore|as a result|after that)\b/i.test(s.narration))) throw new Error(problem);
  if (pitcher) {
    const steps=result.flatMap(s=>s.performance?.type==="pitcher"?s.performance.actions:[]);
    if (!crow.test(first) || !steps.includes("drop") || !steps.includes("drink")
      || steps.indexOf("drink") < steps.indexOf("drop") || steps.at(-1)!=="drink") throw new Error(problem);
  } else {
    const retained = characterNames(result.map(s=>s.narration).join(" "));
    if (!result.some(scene=>scene.performance?.type==="hosted") && (!characterNames(first).length || retained.length !== 2 || (result.at(-1)!.performance!.source !== (scenes.at(-1)?.performance?.source ?? scenes.length-1) &&
        !/\b(?:together|finally|at last|safe|smiled|slept|home|goodbye|cheered|clapped|rested)\b/i.test(end)))) throw new Error(problem);
  }
  return result;
}

/** A literal, short passage with known actions needs neither a remote rewrite nor a painting. */
export function localBookScenes(passage: string): BookScene[] | undefined {
  const lines = [...new Intl.Segmenter("en",{granularity:"sentence"}).segment(passage)].map(entry=>entry.segment.trim().replace(/\s+/gu," "));
  if (lines.length < 2 || lines.length > 8 || !lines.every(line=>line.length<=380 && /[.!?।]["'”’)]*$/u.test(line))) return;
  if (!(crow.test(passage) && jug.test(passage) && stone.test(passage)) && characterNames(passage).length!==2) return;
  const scenes=lines.map((narration,index)=>({
    title:"Scene "+(index+1), narration,
    visualPrompt:"Original animated action in scene "+(index+1)+". "+narration.replace(/[<>]/g,"").replace(/https?:\S+/gi,""),
  }));
  try {
    const ready=directBookScenes(scenes);
    if (ready.some(s=>s.narration.length<15 || s.performance?.type==="hosted")) return;
    return ready;
  } catch { return; }
}
