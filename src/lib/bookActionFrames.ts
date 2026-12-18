import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import type { BookScene } from "./bookAdaptation";
import { pitcherBackground, pitcherPose, pitcherView } from "./pitcherAnimation";
import { kidsAnimationSvg } from "./kidsAnimation";
import type { StorySoundEvent } from "./storySound";
import { writeAtomicJson } from "./atomicJson";

type Cue = {text:string;start:number;end:number};
type Input = {directory:string; scenes:BookScene[]; cues:Cue[]; duration:number; width:number; height:number; fps:number;
  onStage(stage:string):Promise<unknown>;
  encodeFrames(pattern:string,video:string,frames:number,sampleFps:number):Promise<void>;
  encodeActionShot?(clip:string,video:string,frames:number):Promise<void>};
const rate=12;
const digest=(v:unknown)=>createHash("sha256").update(JSON.stringify(v)).digest("hex");
const safeRead=async(p:string)=>fs.readFile(p,"utf8").then(t=>JSON.parse(t)).catch(error=>{
  if ((error as NodeJS.ErrnoException).code==="ENOENT" || error instanceof SyntaxError) return undefined;
  throw error;
});
export function actionSceneSlices(scene:BookScene, cue:Cue) {
  const p=scene.performance;
  if (p?.type!=="pitcher") return [];
  const total=cue.end-cue.start;
  // Repeated work needs more screen time than a quick look or a single pickup.
  const weights=p.actions.map(a=>a==="rise"?1.5:a==="drop"?1.25:1);
  const sum=weights.reduce((a,b)=>a+b,0);
  let start=cue.start;
  return p.actions.map((action,index)=>{
    const end=index===p.actions.length-1?cue.end:start+total*weights[index]/sum;
    const segment={action,start,end};start=end;return segment;
  });
}

/** Draw each motion frame, then encode sequentially. No image translation fallback. */
export async function prepareBookActionFrames(input:Input) {
  const {directory,scenes,cues,duration,width,height,fps,onStage,encodeFrames}=input;
  if (scenes.some(s=>!s.performance) || scenes.length!==cues.length) throw new Error("A book action is missing. Keep the saved draft.");
  const {default:sharp}=await import("sharp");
  sharp.concurrency(1);
  sharp.cache({memory:12,files:0,items:4});
  const portrait=height>width, background=pitcherBackground();
  const cuts=[0,...cues.slice(1).map(c=>Math.round(c.start*fps)),Math.ceil(duration*fps)];
  const playlist:string[]=[],effects:StorySoundEvent[]=[];
  let water=.13;
  try {
    for (const [index,scene] of scenes.entries()) {
      const performance=scene.performance!,frames=cuts[index+1]-cuts[index],seconds=frames/fps;
      const sourceStart=cuts[index]/fps, cue={...cues[index],start:sourceStart,end:cuts[index+1]/fps};
      const slices=actionSceneSlices(scene,cue);
      let plannedWater=water;
      const waterAt=slices.map(s=>{
        const before=plannedWater;
        if(s.action==="rise"||s.action==="drink") plannedWater=1;
        else if(s.action==="drop")plannedWater=Math.min(.9,plannedWater+.15);
        return before;
      });
      for(const s of slices) {
        const span=s.end-s.start;
        if(s.action==="drop") {
          effects.push({kind:"flutter",at:s.start+span*.18});
          effects.push({kind:"pebble",at:s.start+span*.6});
          effects.push({kind:"splash",at:Math.min(s.end-1/fps,s.start+span*.6+.4)});
        } else if(s.action==="rise") {
          const count=Math.max(1,Math.min(4,Math.floor(span/1.25)));
          for(let i=0;i<count;i++)effects.push({kind:"splash",at:s.start+span*(i+.85)/count});
        }
      }
      const file="book-action-"+(index+1)+".mp4",prefix="book-action-"+(index+1)+"-";
      if(performance.type==="hosted") {
        if(!performance.clip || !/^hosted-action-[0-9a-f]{32,64}\.mp4$/.test(performance.clip) || !input.encodeActionShot) throw new Error("This moving scene must be completed before recording.");
        await input.encodeActionShot(path.join(directory,performance.clip),file,frames);
        playlist.push("file '"+file+"'\nduration "+seconds.toFixed(9));
        continue;
      }
      const key=digest(["acted-v3",scene,cues[index],frames,width,height,water]);
      const marker=path.join(directory,file+".json"),saved=await safeRead(marker);
      const clipPath=path.join(directory,file);
      const clipSize=await fs.stat(clipPath).then(s=>s.size).catch(()=>0);
      const valid = saved?.key===key && typeof saved.sha==="string" && clipSize>2000 && clipSize<32*1024*1024
        && createHash("sha256").update(await fs.readFile(clipPath)).digest("hex")===saved.sha;
      if(!valid) {
        await onStage("Animating scene "+(index+1)+"/"+scenes.length+" · "+scene.title);
        const count=Math.ceil(seconds*rate);
        const bgCache=new Map<string,Buffer>();
        try { for(let f=0;f<count;f++) {
          const elapsed=f/rate,absolute=sourceStart+elapsed;
          let png:Buffer;
          if(performance.type==="pitcher") {
            const which=Math.max(0,slices.findIndex(s=>absolute<s.end));
            const s=slices[which],length=s.end-s.start;
            const pose=pitcherPose(s.action,Math.min(1,Math.max(0,(absolute-s.start)/length)),length,waterAt[which]);
            const view=pitcherView(s.action,portrait);
            let bg=bgCache.get(view);
            if(!bg) {
              bg=await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${view}">${background}</svg>`)).png().toBuffer();
              bgCache.set(view,bg);
            }
            png=await sharp(bg).composite([{input:Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${view}">${pose.art}</svg>`)}]).jpeg({quality:88}).toBuffer();
          } else {
            const t=Math.min(1,elapsed/Math.max(.1,seconds-1/rate));
            const svg=kidsAnimationSvg({topic:"",caption:scene.narration,index,frame:f,aspect:portrait?"9:16":"16:9",
              cast:performance.cast,scene:{...performance.pose,shot:"wide"},sceneProgress:t});
            png=await sharp(Buffer.from(svg)).resize(width,height).jpeg({quality:89}).toBuffer();
          }
          const name=prefix+String(f).padStart(5,"0")+".jpg";
          await fs.writeFile(path.join(directory,name),png);
          if(f%48===0 && f>0)await onStage("Animating scene "+(index+1)+"/"+scenes.length+" · "+Math.min(100,Math.round(f/count*100))+"%");
        }
        await encodeFrames(prefix+"%05d.jpg",file,frames,rate);
        await writeAtomicJson(marker,{key,sha:createHash("sha256").update(await fs.readFile(clipPath)).digest("hex"),frames,fps,source:performance.source,actions:performance.type==="pitcher"?performance.actions:[performance.pose.action]});
        } finally {
        // This exact generated frame run is no longer needed once its clip is encoded.
        for(let f=0;f<count;f++)await fs.rm(path.join(directory,prefix+String(f).padStart(5,"0")+".jpg"),{force:true});
        }
      }
      water=plannedWater;
      playlist.push("file '"+file+"'\nduration "+seconds.toFixed(9));
    }
    await fs.writeFile(path.join(directory,"scenes.txt"),playlist.join("\n")+"\n","utf8");
    return {shots:scenes.length,illustrations:scenes.length,acted:true,effects};
  } finally {sharp.cache(false);}
}
