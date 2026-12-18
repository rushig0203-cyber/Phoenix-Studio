import { createHash } from "node:crypto";
import type { NewsResearch } from "./newsResearch";
import type { StockBeat } from "./stockStoryboard";

export const NEWS_ACTION_PROTOCOL = "illustrated-action-v1";
export type NewsAction = { version: 1; kind: "applications" | "calendar" | "jewellery" | "conveyor" | "rainfall" | "network"; count: number; phase: number; evidence: string; digest: string };
const numberWords: Record<string,number> = { one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,eleven:11,twelve:12 };
const hash = (s:string)=>createHash("sha256").update(s).digest("hex");
export function newsAction(research: NewsResearch, beat: StockBeat, index=0): NewsAction | undefined {
  const speech=beat.narration, text=research.text;
  let kind: NewsAction["kind"] | undefined, count=1, evidence="";
  const find=(pattern:RegExp)=>text.split(/(?<=[.!?])\s+|\n/u).find(s=>pattern.test(s));
  const months=speech.match(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d{1,2})[- ]months?\b/i);
  if (months && /\b(?:claim|wait|deadline|period|months?)\b/i.test(speech)) {
    count=numberWords[months[1].toLowerCase()]||Number(months[1]);
    evidence=text.split(/(?<=[.!?])\s+|\n/u).find(line=>[...line.matchAll(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d{1,2})[- ]months?\b/gi)].some(m=>(numberWords[m[1].toLowerCase()]||Number(m[1]))===count))||"";
    if(count<1||count>24||!evidence)return;
    kind="calendar";
  }
  else if (/\b(?:apply|applied|applications?|jobs?|work|rejections?|employment|offers?)\b/i.test(speech) && (evidence=find(/\b(?:job applications?|applied|jobs?|employment)\b/i)||"")) {
    kind="applications"; const n=text.match(/\b(\d{2,4})\s+(?:job )?applications?\b/i); count=n?Number(n[1]):1;
  } else if (/\b(?:jewell?ery|gold|rings?|valuables?|jar|claim|owner|kept|keep)\b/i.test(speech) && (evidence=find(/\b(?:gold rings|jewell?ery|bracelets|necklaces)\b/i)||"")) kind="jewellery";
  else if (/\b(?:electronics?|circuit|manufactur|factory|production|assembly|chip)\w*\b/i.test(speech) && (evidence=find(/\b(?:electronics?|factory|manufactur\w*|production|assembly|chip)\b/i)||"")) kind="conveyor";
  else if (/\b(?:rain|flood|storm|water|river|weather)\w*\b/i.test(speech) && (evidence=find(/\b(?:rain\w*|flood\w*|storm\w*)\b/i)||"")) kind="rainfall";
  else if (/\b(?:network|internet|cyber|server|computer|outage|online|data)\w*\b/i.test(speech) && (evidence=find(/\b(?:network\w*|internet|cyber\w*|server\w*|outage|computer\w*)\b/i)||"")) kind="network";
  if(!kind) return;
  evidence=evidence.trim().slice(0,700);
  const value={version:1 as const,kind,count,phase:index,evidence};
  return {...value,digest:hash(JSON.stringify(value))};
}

/** Cut only optional unsupported context. The outcome and material caveats survive. */
export function retainedNewsActions<T extends StockBeat>(research:NewsResearch, scenes:T[]):T[] {
  const retained=scenes.filter((scene,index)=>newsAction(research,scene,index));
  return assertRetainedNewsScenes(scenes,retained);
}

export function assertRetainedNewsScenes<T extends StockBeat>(scenes:T[], retained:T[]):T[] {
  if(retained.length===scenes.length)return scenes;
  const omitted=scenes.filter(scene=>!retained.includes(scene));
  if(retained.length<2 || !retained.includes(scenes[0]) || !retained.includes(scenes.at(-1)!)
    || omitted.some(scene=>/\b(?:but|however|deni\w*|alleg\w*|not|no longer|has yet|disput\w*|pending|unconfirmed|instead)\b/i.test(scene.narration))) {
    throw new Error("This report needs a supported opening, outcome and important qualifications. Unsupported scenes were excluded; the source and draft remain saved.");
  }
  return retained;
}
