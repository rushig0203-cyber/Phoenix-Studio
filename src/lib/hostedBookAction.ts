import {createHash} from "node:crypto";
import {execFile} from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import {promisify} from "node:util";
import {writeAtomicJson} from "./atomicJson";
import {withFileLock} from "./fileLock";
import {WritingConfigurationError,WritingWaitError} from "./groqWriter";
import type {CreationWait} from "./creationWait";

// Public Gradio API, verified with an anonymous scene on Dec 18. Send only
// generated scene imagery and the action prompt, without account or cookies.
export const HOSTED_BOOK_ACTION_ORIGIN="https://zerogpu-aoti-wan2-2-fp8da-aoti-faster.hf.space";
const endpoint="/gradio_api/call/generate_video",maxText=131072,maxVideo=31457280;
const eventPattern=/^[a-f0-9]{32}$/;
const hash=(data:string|Buffer)=>createHash("sha256").update(data).digest("hex");
const negative="zoom, pan, camera movement, still subject, sliding cutout, drifting background, warped face, duplicate subject, extra limbs, subtitles, text";

/** A confirmed failed task can be repaired with a new scene prompt. */
export class HostedBookActionUnsupportedError extends Error {
 readonly code="PHOENIX_ACTION_UNSUPPORTED";
}
type Input={directory:string;sceneIndex:number;image:Buffer;prompt:string;seed:number;desiredSeconds?:number};
type State={version:1;identity:string;status:"submitting"|"pending"|"complete"|"waiting"|"unavailable"|"failed";eventId?:string;outputUrl?:string;sha256?:string;bytes?:number;nextAt?:number;wait?:CreationWait};
const flights=new Map<string,Promise<string>>();
const remote=(route:string,init:RequestInit={},timeout=20000)=>fetch(new URL(route,HOSTED_BOOK_ACTION_ORIGIN),{...init,credentials:"omit",redirect:"error",signal:AbortSignal.timeout(timeout)});
async function body(r:Response,cap:number){
 if(!r.body||Number(r.headers.get("content-length"))>cap){await r.body?.cancel();throw Error("Animation response is empty or too large.");}
 const reader=r.body.getReader(),parts:Uint8Array[]=[];let size=0;
 try{for(;;){const p=await reader.read();if(p.done)break;size+=p.value.length;if(size>cap)throw Error("Animation response exceeded its bounded size.");parts.push(p.value);}return Buffer.concat(parts);}
 finally{await reader.cancel().catch(()=>undefined);reader.releaseLock();}
}
export function assertHostedBookActionSchema(value:unknown){
 const data=value as {named_endpoints?:Record<string,{api_visibility?:string;parameters?:{parameter_name:string}[];returns?:{component:string}[]}>};
 const api=data?.named_endpoints?.["/generate_video"],names=["input_image","prompt","steps","negative_prompt","duration_seconds","guidance_scale","guidance_scale_2","seed","randomize_seed"];
 if(!api||api.api_visibility!=="public"||api.parameters?.length!==names.length||api.parameters.some((p,i)=>p.parameter_name!==names[i])
   ||JSON.stringify(api.returns?.map(r=>r.component))!==JSON.stringify(["Video","Slider"]))throw new WritingConfigurationError("The free animation service changed its public interface. The scene draft is saved.");
}
export function hostedBookActionUrl(value:unknown):URL{
 const data=value as {path?:unknown;url?:unknown;is_stream?:unknown};
 if(!data||typeof data.path!=="string"||data.is_stream===true)throw Error("Animation output has invalid MP4 metadata.");
 const url=new URL(typeof data.url==="string"?data.url:"/gradio_api/file="+data.path,HOSTED_BOOK_ACTION_ORIGIN);
 let decoded:string;try{decoded=decodeURIComponent(url.pathname);}catch{throw Error("Unsafe animation file metadata.");}
 if(url.origin!==HOSTED_BOOK_ACTION_ORIGIN||url.username||url.password||url.search||url.hash
  ||!/^\/(?:gradio_api\/)?file=\/tmp\/gradio\/[a-f0-9]{32,128}\/[A-Za-z0-9_.-]+\.mp4$/.test(decoded)
  ||decoded.replace(/^\/(?:gradio_api\/)?file=/,"")!==data.path)throw Error("Unsafe animation file location.");
 return url;
}
export function hostedBookActionWait(text:string,headers:Headers,scene:number,now=Date.now()){
 const quota=/quota|runs limit|daily (?:limit|allowance)|rate.limit|too many requests/i.test(text);
 const wait:CreationWait={step:"animation",provider:"Wan",scene:scene+1,reason:quota?"quota":"retry"};
 const raw=headers.get("retry-after")?.trim();
 let ms=raw&&/^\d+(?:\.\d+)?$/.test(raw)?Number(raw)*1000:raw?Date.parse(raw)-now:NaN;
 const time=/\b(?:retry|try again|try|resets?)\s+(?:again\s+)?(?:in|after)\s+(\d{1,2}):(\d{2}):(\d{2})/i.exec(text);
 if(!Number.isFinite(ms)&&time)ms=(+time[1]*3600+ +time[2]*60+ +time[3])*1000;
 const unit=/\b(?:retry|try again|try|resets?)\s+(?:again\s+)?(?:in|after)\s+(\d+(?:\.\d+)?)\s*(seconds?|minutes?|hours?)/i.exec(text);
 if(!Number.isFinite(ms)&&unit)ms=+unit[1]*(/^hour/i.test(unit[2])?3600000:/^minute/i.test(unit[2])?60000:1000);
 const known=Number.isFinite(ms)&&ms>0,delay=known?Math.max(5000,Math.min(86400000,ms)):60000;
 // A server retry deadline is not proof of a daily allowance reset.
 if(quota&&known&&/(?:quota|daily (?:limit|allowance)|runs limit).*?(?:resets?|try again|retry|try)/i.test(text))wait.resetAt=new Date(now+delay).toISOString();
 return new WritingWaitError(quota?"The free animation allowance is used up. Accepted scenes are saved for the next availability check."
  :"The accepted animation is waiting on the free service. Its task is saved and will be checked again.",delay,wait);
}
async function validateVideo(filename:string){
 const exe=process.env.PHOENIX_FFPROBE_PATH?.trim()||path.join(process.cwd(),"node_modules","@ffprobe-installer",`${process.platform}-${process.arch}`,process.platform==="win32"?"ffprobe.exe":"ffprobe");
 const {stdout}=await promisify(execFile)(exe,["-v","error","-count_frames","-select_streams","v:0","-show_entries","stream=codec_name,width,height,nb_read_frames","-show_entries","format=duration","-of","json",filename],{windowsHide:true,timeout:45000,maxBuffer:65536});
 const d=JSON.parse(stdout),v=d.streams?.[0],sec=Number(d.format?.duration);
 if(d.streams?.length!==1||v.codec_name!=="h264"||!(v.width>=256&&v.width<=1920&&v.height>=256&&v.height<=1920)||!Number.isFinite(sec)||sec<1||sec>6.1||!(Number(v.nb_read_frames)>=8))throw Error("The generated scene failed its decoded video check.");
}
async function read(filename:string,identity:string):Promise<State|undefined>{
 try{if((await fs.stat(filename)).size>8192)throw Error("Animation state is too large.");
 const s=JSON.parse(await fs.readFile(filename,"utf8")) as State;
 if(s.version!==1||s.identity!==identity||!["submitting","pending","complete","waiting","unavailable","failed"].includes(s.status)||s.eventId!==undefined&&!eventPattern.test(s.eventId))throw Error("Saved animation does not match this scene.");
 return s;}catch(e){if((e as NodeJS.ErrnoException).code!=="ENOENT")throw e;}
}
async function generate(input:Input,identity:string,file:string,video:string):Promise<string>{
 await fs.mkdir(input.directory,{recursive:true});
 let s=await read(file,identity);
 const save=async(value:State)=>{await writeAtomicJson(file,value);s=value;};
 const check=()=>{
  if(s?.status==="unavailable")throw new WritingConfigurationError("The free animation service needs access or is unavailable. The scene is saved.");
  if(s?.status==="failed")throw new HostedBookActionUnsupportedError("The animation service could not perform this scene. Its original task is retained.");
  if(s?.status==="submitting")throw Error("Animation submission was not confirmed. Its saved request will not be repeated automatically.");
  if(s?.status==="waiting"&&Number.isFinite(s.nextAt)&&s.nextAt!>Date.now())throw new WritingWaitError("Waiting for the free animation allowance. Accepted scenes are saved.",s.nextAt!-Date.now(),s.wait);
 };
 check();const target=path.join(input.directory,video);
 if(s?.status==="complete"&&/^[a-f0-9]{64}$/.test(s.sha256||"")){
  const old=await fs.readFile(target).catch(e=>{if(e.code!=="ENOENT")throw e;return undefined;});
  if(old&&old.length===s.bytes&&hash(old)===s.sha256){await validateVideo(target);return video;}
  if(!s.outputUrl||!s.eventId)throw Error("Accepted animation is missing. Its original task is retained.");
  s={...s,status:"pending"};
 }
 const reject=async(text:string,headers:Headers,status?:number,certain=true,terminalTask=false):Promise<never>=>{
  if([401,402,403,404].includes(status||0)||/(?:authentication required|unauthorized|login required|must (?:sign|log) in|requires? (?:an? )?(?:HF )?token)/i.test(text)){
   await save({version:1,identity,status:"unavailable",eventId:s?.eventId});
   throw new WritingConfigurationError("The free animation service requires access or is unavailable. No account, upgrade or paid fallback was used.");
  }
  if([408,425,500,502,503,504].includes(status||0)||/no GPU|GPU[^\n]*(?:busy|unavailable|not available)|queue[^\n]*full|capacity|overload|service unavailable|temporarily unavailable/i.test(text)){
   const error=hostedBookActionWait("",headers,input.sceneIndex);
   await save({version:1,identity,status:"waiting",eventId:terminalTask?undefined:s?.eventId,outputUrl:terminalTask?undefined:s?.outputUrl,nextAt:error.retryAt,wait:error.wait});
   throw error;
  }
  if(status===429||/quota|runs limit|too many requests|rate.limit/i.test(text)){
   const error=hostedBookActionWait(text,headers,input.sceneIndex);
   await save({version:1,identity,status:"waiting",eventId:terminalTask?undefined:s?.eventId,outputUrl:terminalTask?undefined:s?.outputUrl,nextAt:error.retryAt,wait:error.wait});throw error;
  }
  if(certain)await save({version:1,identity,status:"failed",eventId:s?.eventId});
  if(certain)throw new HostedBookActionUnsupportedError("The free animation service could not complete this scene. Its draft is saved.");
  throw Error("Animation submission response was uncertain. Phoenix kept the request and will not submit it twice.");
 };
 if(!s?.eventId){
  const response=await remote("/gradio_api/info"),text=(await body(response,maxText)).toString("utf8");
  if(!response.ok)await reject(text,response.headers,response.status);assertHostedBookActionSchema(JSON.parse(text));
  const name=`book-scene-${input.sceneIndex+1}.jpg`,form=new FormData();
  form.append("files",new Blob([new Uint8Array(input.image)],{type:"image/jpeg"}),name);
  const upload=await remote("/gradio_api/upload",{method:"POST",body:form}),textUpload=(await body(upload,maxText)).toString("utf8");
  if(!upload.ok)await reject(textUpload,upload.headers,upload.status);const files=JSON.parse(textUpload);
  if(!Array.isArray(files)||files.length!==1||typeof files[0]!=="string"||!new RegExp("^/tmp/gradio/[a-f0-9]{32,128}/book-scene-"+(input.sceneIndex+1)+"\\.jpg$").test(files[0]))throw Error("Animation upload did not confirm its generated scene.");
  const claim=await withFileLock(file+".lock",async()=>{const latest=await read(file,identity);
   if(latest?.status==="pending"||latest?.status==="complete"){s=latest;return false;}s=latest;check();
   await save({version:1,identity,status:"submitting"});return true;});
  if(claim){
   const data=[{path:files[0],orig_name:name,meta:{_type:"gradio.FileData"}},input.prompt,4,negative,input.desiredSeconds??5,1,1,input.seed,false];
   const accepted=await remote(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({data})});
   const raw=(await body(accepted,maxText)).toString("utf8");if(!accepted.ok)await reject(raw,accepted.headers,accepted.status,false);
   const id=JSON.parse(raw)?.event_id;if(typeof id!=="string"||!eventPattern.test(id))throw Error("Animation task was not confirmed. Its saved request will not be sent twice.");
   await save({version:1,identity,status:"pending",eventId:id});
  }
 }
 if(!s?.outputUrl){
  let response:Response;try{response=await remote(endpoint+"/"+s!.eventId,{},110000);}catch{throw hostedBookActionWait("",new Headers(),input.sceneIndex);}
  if(!response.ok)await reject((await body(response,maxText)).toString("utf8"),response.headers,response.status);
  let raw:string;try{raw=(await body(response,maxText)).toString("utf8");}
  catch(e){if(e instanceof Error&&/abort|timeout|terminated/i.test(e.name+" "+e.message))throw hostedBookActionWait("",response.headers,input.sceneIndex);throw e;}
  const complete=/^event: complete\s*\r?\ndata: (.+)$/m.exec(raw);
  if(!complete){const error=/^event: (?:error|unexpected_error)\s*\r?\ndata: (.+)$/m.exec(raw);if(error)await reject(error[1],response.headers,undefined,true,true);throw hostedBookActionWait("",response.headers,input.sceneIndex);}
  const result=JSON.parse(complete[1]);if(!Array.isArray(result)||result.length!==2||result[1]!==input.seed)throw Error("Animation seed did not match the accepted scene.");
  await save({...s!,status:"pending",outputUrl:hostedBookActionUrl(result[0]?.video??result[0]).href});
 }
 const url=hostedBookActionUrl({url:s!.outputUrl,path:decodeURIComponent(new URL(s!.outputUrl!).pathname).replace(/^\/(?:gradio_api\/)?file=/,"")});
 const download=await remote(url.pathname,{},45000);if(!download.ok)throw Error("Completed animation could not be downloaded. Its exact saved task will be reused.");
 const mp4=await body(download,maxVideo);if(mp4.length<20000||mp4.toString("ascii",4,8)!=="ftyp")throw Error("Animation service did not return a complete MP4.");
 const part=target+".part";await fs.writeFile(part,mp4);
 try{await validateVideo(part);await fs.rename(part,target);}finally{await fs.rm(part,{force:true}).catch(()=>undefined);}
 await save({...s!,status:"complete",sha256:hash(mp4),bytes:mp4.length});return video;
}
export async function generateHostedBookAction(input:Input):Promise<string>{
 if(!path.isAbsolute(input.directory)||/^[\\/]{2}/.test(input.directory)||!Number.isInteger(input.sceneIndex)||input.sceneIndex<0||input.sceneIndex>7
  ||!Buffer.isBuffer(input.image)||input.image.length<1000||input.image.length>2097152||input.image[0]!==255||input.image[1]!==216
  ||typeof input.prompt!=="string"||!input.prompt.trim()||input.prompt.length>4000||/[\u0000-\u001f\u007f]/u.test(input.prompt)
  ||!Number.isInteger(input.seed)||input.seed<0||input.seed>2147483647||!Number.isFinite(input.desiredSeconds??5)||(input.desiredSeconds??5)<2.7||(input.desiredSeconds??5)>5)throw Error("Animation needs one bounded generated JPEG and its saved action prompt.");
 const sharp=(await import("sharp")).default;sharp.concurrency(1);
 const image=sharp(input.image,{limitInputPixels:4000000,failOn:"warning"}),m=await image.metadata();
 if(m.format!=="jpeg"||(m.pages||1)!==1||!m.width||!m.height||m.width<256||m.height<256)throw Error("Animation input must be a complete generated JPEG scene.");
 await image.raw().toBuffer();
 const identity=hash(JSON.stringify(["wan-public-action-v1",hash(input.image),input.prompt,input.seed,input.desiredSeconds??5]));
 const video=`hosted-action-${identity}.mp4`,file=path.join(input.directory,video+".json");
 const previous=flights.get(file);if(previous)return previous;
 const pending=generate(input,identity,file,video);flights.set(file,pending);
 try{return await pending;}finally{if(flights.get(file)===pending)flights.delete(file);}
}
