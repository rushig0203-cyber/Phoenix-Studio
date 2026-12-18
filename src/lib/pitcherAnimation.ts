import type { PitcherAction } from "./bookPerformance";

// All coordinates are in one stage. The beak, toes, rim, falling stones and
// water share contact points. Only the framing changes between shots.
const lerp = (a:number,b:number,p:number)=>a+(b-a)*p;
const clamp = (n:number)=>Math.min(1,Math.max(0,n));
const ease = (t:number,a:number,b:number)=>{const x=clamp((t-a)/(b-a));return x*x*(3-2*x);};
const sin = Math.sin, pi = Math.PI;
const oval=(x:number,y:number,rx:number,ry:number,color:string)=>`<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${color}"/>`;
const many=(n:number,fn:(i:number)=>string)=>Array.from({length:n},(_,i)=>fn(i)).join("");
const path=(d:string,fill:string)=>`<path d="${d}" fill="${fill}"/>`;
const stroke=(d:string,c:string,w:number)=>`<path d="${d}" stroke="${c}" stroke-width="${w}" stroke-linecap="round" fill="none"/>`;
const grad=(name:string,colors:string[],up=false)=>`<linearGradient id="${name}" x2="${up?0:1}" y2="${up?1:0}">${colors.map((c,i)=>`<stop offset="${i/(colors.length-1)}" stop-color="${c}"/>`).join("")}</linearGradient>`;
const stone=(x:number,y:number,r:number)=>`<g transform="translate(${x} ${y}) rotate(-17) scale(${r/17})">${path("M-17 4Q-18-12-5-14 Q8-17 16-6 Q22 8 9 13 Q-12 18-17 4","url(#stone)") + stroke("M-12 -3 Q-5 -14 6 -9","#e2ddd0",2.8)}</g>`;
export function pitcherBackground() {
  let seed=434;
  const rand=()=>((seed=(1664525*seed+1013904223)>>>0)/4294967296);
  const f=(a:number,b:number)=>Math.round(lerp(a,b,rand()));
  const leaves=["#443f2c","#666439","#86934d","#b8b650","#e1bc4c","#8c8e43"];
  const tree=(x:number,y:number,s:number)=>`<g transform="translate(${x} ${y}) scale(${s})">${path("M-5 0L-3-32Q-24-87 0-139Q23-88 5-30L5 0Z","#5e7560") + path("M-3-37 Q-24-87 0-139L-3-66","#879566")}</g>`;
  return `<defs>${grad("sky",["#639cb1","#acd2d4","#ffe8ae","#efc267"],true)}${grad("land",["#f0cc78","#f9d58b","#be793b","#58342c"],true)}
    ${grad("bark",["#463736","#976340","#77513b","#3b3132"])}</defs>
    <rect x="-500" y="-150" width="1780" height="1490" fill="url(#sky)"/>
    ${oval(496,342,121,121,"#fff7ce") + oval(496,342,160,160,"#fffde326")}
    ${many(33,()=>oval(f(-20,735),f(300,492),f(20,180),f(2,10),"#fff5d845"))}
    ${path("M-500 550L-200 441L-54 491L65 407L220 498L344 426L379 463L524 378L643 476L767 410L1200 514V840H-500Z","#9ba9a2")}
    ${path("M-500 630Q-100 375 190 521T695 492L1200 570V767H-500Z","#899573")}
    ${path("M-500 660Q50 635 317 547Q616 455 1200 576V739H-500Z","#d8ad5d")}
    ${many(12,i=>tree(i<7?282+i*29:510+i*13,i<7?564-i*6:565,f(3,8)/10))}
    ${path("M-500 508Q117 525 330 622L745 700L1200 800V930H-500Z","#e6bf63")}
    ${many(90,()=>oval(f(-90,835),f(623,726),f(9,40),f(6,26),["#a49346","#d4ad45","#dfb444","#938640"][f(0,3)]))}
    ${path("M-500 710Q195 669 1200 731V1400H-500Z","url(#land)")}
    ${many(660,()=>oval(f(-220,926),f(710,1255),f(2,16),f(1,3),rand()>.48?"#fff2b148":"#75332135"))}
    ${path("M-221 924Q-58 870-105 606T-20 141L139 52C121 171 34 226 29 302Q180 167 411 158Q114 247 68 371C-11 646 92 793 42 847L163 894L26 885L132 930Z","url(#bark)")}
    ${many(12,i=>stroke(`M${-50+i*8} 840 Q${45-i*15} 594 ${i*4-20} ${f(260,469)}`,i%2?"#4e312b68":"#ba895553",f(2,10)))}
    ${many(8,i=>stroke(`M-10 265 Q${90+i*35} ${100-i*25} ${144+i*96} ${f(-40,198)}`,"#66472e",f(5,21)))}
    ${many(700,()=>{const x=f(-139,863),y=f(-123,160)+Math.round(55*sin(x/99));return `<g transform="translate(${x} ${y}) rotate(${f(-73,72)})">${oval(0,0,f(7,18),f(19,63),leaves[f(0,5)]) + stroke("M0 -20V24","#fffdd333",1.3)}</g>`;})}
    ${many(150,()=>{const x=f(-80,793),y=f(1083,1342);return stroke(`M${x} ${y}q${f(-8,15)} -80 ${f(-65,60)} ${f(-142,-23)}`,leaves[f(0,4)],f(3,8));})}
    ${many(25,()=>oval(f(12,713),f(213,826),f(1,4),f(1,4),"#fff49b96"))}`;
}

const outline="M424 606Q449 661 397 716 C315 816 391 931 442 941 H601C679 916 706 781 645 716Q598 664 617 606Z";
function pitcher(level:number,rocks:number,ripple:number,cutaway:boolean) {
  const surface=837-232*level;
  const ripples=many(3,i=>`<ellipse cx="530" cy="${surface}" rx="${14+68*ripple+i*7}" ry="${4+16*ripple+i*1.5}" fill="none" stroke="#fffce1" stroke-width="3" opacity="${clamp(1-ripple)*.82}"/>`);
  return `<defs>
    ${grad("pot",["#8f3926","#df753a","#ffb65d","#ee9251","#af4c2e","#662d29"])}
    ${grad("inside",["#391f25","#703323","#b76231"],true)}
    ${grad("water",["#9ee4d4","#42a3aa","#176984","#194052"],true)}
    ${grad("stone",["#c3b598","#797b7c","#464459","#332739"],true)}
    <clipPath id="walls"><path d="${outline}"/></clipPath></defs>
    ${oval(512,942,192,31,"#793e2d61")}
    ${stroke("M605 658C730 595 726 788 650 806","#8a4228",33)+stroke("M605 651C730 595 722 780 647 797","#e88c48",16)}
    ${path(outline,"url(#pot)")}
    <g clip-path="url(#walls)">
    ${many(45,i=>stroke(`M363 ${620+i*7}q125 32 320 -5`,"#6c271824",i%2?1:2.4))}
    ${many(3,i=>stroke(`M362 ${743+i*13}q163 41 320 -1`,"#703126",6))}
    ${many(16,i=>path(`M${355+i*23} ${773-(i-7)**2*.38} l12 21 12-21 -12 8Z`,"#ffe0a0"))}
    ${stroke("M390 884Q520 922 663 883","#753128",9)+stroke("M390 895Q520 933 663 894","#f1bc77",6)}
    ${cutaway?`<path d="M447 585H596L587 677Q696 857 574 925H465Q365 843 461 677Z" fill="url(#inside)" stroke="#ffc585" stroke-width="7"/>
    <clipPath id="cavity"><path d="M447 585H596L587 677Q696 857 574 925H465Q365 843 461 677Z"/></clipPath>
    <g clip-path="url(#cavity)"><rect x="360" y="${surface}" width="350" height="345" fill="url(#water)"/>
    ${many(rocks,i=>stone(456+(i%5)*32+(Math.floor(i/5)%2)*12,911-26*Math.floor(i/5),17))}
    ${oval(520,surface,114,18,"#76c9c0") + ripples}</g>`:""}
    </g>
    ${oval(519,607,108,37,"#9f472a")+oval(519,599,110,34,"#ffc479")+oval(519,600,91,24,"url(#inside)")}
    ${level>.87?oval(519,607,87,21,"#56a7af")+oval(519,603,85,16,"#8fd8cf")+ripples:""}`;
}

// The upper and lower bill pivot independently. Each primary feather rotates
// about the shoulder; the neck joins the moving skull to the breast.
function raven(x:number,y:number,bend:number,tilt:number,flap:number,gap:number,t:number,flying:number){
  const shoulderY=y-156+48*bend+3*sin(2*pi*t), headX=x+87+bend*42, headY=shoulderY-89+154*bend;
  const angle=tilt*pi/180,tipX=headX+119*Math.cos(angle)-4*Math.sin(angle),tipY=headY+119*Math.sin(angle)+4*Math.cos(angle);
  const wing=`<g transform="translate(-2 -34) rotate(${flap*85+12*bend})">
    ${many(8,i=>`<g transform="rotate(${5+i*(2.7+flap*5.6)})">${path(`M0 9Q-99 -69 ${-235+i*9} 71Q-176 91 -28 54Z`,i%2?"#182635":"#29394b")+stroke(`M-40 20L${-205+i*9} 65`,"#4e6b85",2)}</g>`)}
    ${path("M16 3Q-64-45-170 66Q-119 111 -8 72Q25 44 16 3Z","url(#plume)")}
    ${many(12,i=>stroke(`M${-14-(i%4)*22} ${4+Math.floor(i/4)*18}q-27 2-51 27`,i%3?"#4a6685":"#101d34",3))}</g>`;
  const drawing=`<defs>${grad("body",["#132033","#304258","#12182a","#090f1d"],true)}
    ${grad("plume",["#162335","#456185","#172842","#0c1220"],true)}
    ${grad("head",["#344a6c","#142337","#101725","#202f49"],true)}</defs>
    ${many(2,i=>{const toe=x-19+i*44,base=y-(i?0:4)-flying*59;
      return stroke(`M${x-11+i*33} ${shoulderY+48}L${toe-17-26*bend} ${shoulderY+93}L${toe} ${base}`,"#282131",11)+many(3,z=>stroke(`M${toe} ${base}q${-8+z*15} -9 ${-24+z*25} 6`,"#1d1c28",5))})}
    <g transform="translate(${x} ${shoulderY})">
    ${many(4,i=>path(`M-48 2 L-253 ${47+18*i-bend*130}Q-258 ${65+18*i-bend*130} -224 ${66+18*i-bend*130} L-12 53Z`,i%2?"#232e46":"#101829"))}
    ${path("M-122 22C-119-46-14-89 57-56C110-38 95 68 28 84C-21 101-90 65-122 22Z","url(#body)")}
    ${many(8,i=>stroke(`M${27+i*5} ${28-i*7}q4 19 -11 34`,"#43526b",2))}
    </g>
    ${path(`M${x-28} ${shoulderY-43} Q${headX-64} ${headY-43} ${headX+6} ${headY-39} L${headX+32} ${headY+35} Q${x+91} ${shoulderY+110} ${x-5} ${shoulderY+74}Z`,"url(#body)")}
    <g transform="translate(${x} ${shoulderY})">${wing}</g>
    <g transform="translate(${headX} ${headY}) rotate(${tilt})">
    ${path("M-70 14Q-53 -65 8-58 Q63-50 61 2 Q49 55 2 58L-58 67L-38 43 L-68 55L-53 20Z","url(#head)")}
    ${many(10,i=>stroke(`M${-4-i*3} ${-48+i*7}l-23 12`,"#4d627d",2))}
    ${path("M36-17Q108 -30 124 7Q96 0 40 6Z","#090d17")+stroke("M48 -15Q98 -18 115 -1","#62778c",3)}
    <g transform="rotate(${gap} 44 6)">${path("M38 6L120 5Q87 33 44 25Z","#171624")+stroke("M46 8L112 6","#697382",2)}</g>
    ${oval(19,-9,17,17,"#050e1b")+oval(19,-9,13,13,"#ce9450")+oval(22,-10,10,10,"#111425")+oval(25,-15,4,4,"#fff")}
    ${t>.8&&t<.85?stroke("M2-10Q20 -4 36-10","#253047",19):""}
    </g>`;
  return {drawing,tipX,tipY};
}

export function pitcherPose(action:PitcherAction,t:number, seconds:number, startLevel:number) {
  const picking=action==="pick", rising=action==="rise", drinking=action==="drink", inspect=action==="inspect";
  const travel=action==="drop"?ease(t,.04,.42):1;
  const hop=action==="drop"?4*travel*(1-travel):0;
  const repetitions=rising ? Math.max(1,Math.min(4,Math.floor(seconds/1.25))) : 1;
  const phase = Math.min(.9999,t)*repetitions % 1,round=Math.floor(Math.min(.9999,t)*repetitions);
  const pulse=(a:number,b:number,c:number,d:number)=>ease(phase,a,b)-ease(phase,c,d);
  const bend=picking?pulse(.14,.54,.63,.94):drinking?pulse(.05,.36,.68,.94):inspect?pulse(.04,.42,.69,.97):pulse(.3,.58,.72,.98);
  const flap=hop*(.7+.3*sin(pi*5*travel));
  const footX=lerp(186,408,travel),footY=lerp(948,609,travel)-hop*143;
  const x=picking?186:footX,y=picking?948:footY;
  const tilt=picking?lerp(9,52,bend):drinking?lerp(16,94,bend):inspect?lerp(13,83,bend):lerp(14,91,bend*.66);
  const reach=picking?.97:drinking?.63:inspect?.56:.35;
  const release=.60;
  const opening=picking?pulse(.22,.45,.54,.6)*22+7*ease(t,.52,.59):drinking?pulse(.25,.39,.72,.83)*7:
    inspect?3:7+15*pulse(.5,.61,.71,.86);
  const bird=raven(x,y,bend*reach,tilt,flap,opening,phase,hop);
  const onGround=raven(186,948,.97,52,0,7,.54,0);
  const fallTime=Math.min(.28,.44*repetitions/seconds);
  const hit=release+fallTime;
  const fall=clamp((phase-release)/fallTime);
  const level = drinking ? 1 : rising ? lerp(startLevel,1,(round+ease(phase,hit-.04,.99))/repetitions) :
    action==="drop"?lerp(startLevel,Math.min(1,startLevel+.15),ease(phase,hit-.03,.98)):startLevel;
  const atWater=837-232*level;
  const impact=clamp((phase-hit)/.14);
  const released=(action==="drop"||rising)&&phase>=release;
  const atRelease=raven(408,609,.35,lerp(14,91,.66),0,22,.6,0);
  const pebbleX=picking&&phase<.54 ? onGround.tipX : released?lerp(atRelease.tipX,515,fall):bird.tipX;
  const pebbleY=picking&&phase<.54 ? onGround.tipY : released?lerp(atRelease.tipY,atWater,fall*fall)+impact*65:bird.tipY;
  const rocks=Math.min(48,Math.round(level*40));
  const art=oval(256,947,188,23,"#50371c46")+pitcher(level,rocks,drinking?phase*3%1:phase<hit?1:impact,action==="drop"||rising||inspect)+
    many(6,i=>stone(100+i*59,971+sin(i*7)*15,10+i%3*5))+bird.drawing+
    (!drinking&&!inspect&&(!released||impact<.95)?stone(pebbleX,pebbleY,14):"")+
    (impact>0&&impact<1&&released?many(7,i=>oval(515+sin(i*8)*67*impact,atWater-135*impact*(1-impact)*(1+i%3),4,7,"#92e8e1")):"")+
    (drinking&&phase>.66&&phase<.89?oval(bird.tipX,bird.tipY+12+((phase-.66)*40)**2,4,7,"#97e0ed"):"");
  return {art,level,pebbleX,pebbleY,tipY:bird.tipY,repetitions,hit};
}

export function pitcherView(action:PitcherAction,portrait:boolean) {
  if (!portrait) return "-136 292 1024 576";
  return action==="pick"?"10 273 518.4 921.6":action==="drink"?"146 34 495 880":action==="rise"?"178 145 522 928":"0 0 720 1280";
}
