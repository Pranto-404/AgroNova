import "./page.js";
import "@fontsource-variable/noto-sans-bengali/wght.css";
import "./plant-doctor.css";
import { tr, getLang } from "./i18n.js";
import { playLive, captureFrame } from "./live-video.js";
import { watchCameraAddress } from "./camera-feed.js";
import "./plant-cloud.css";
import { cloudStatus, cloudName, cloudCheck, renderCloud } from "./plant-cloud.js";
import { startDetect } from "./detect.js";
import { hydrateIcons, setLabel, icon } from "./icons.js";

hydrateIcons();

// AgroNova Plant Doctor: a quick colour analysis in the browser, then a cloud
// check through /api/plant (Pl@ntNet species + disease, Gemini report in the site language
// with spot and person boxes; keys stay on the server), live person detection
// on the camera, and a local scan history.

const $=id=>document.getElementById(id);
const S=192; let stream=null;
const L=pair=>tr(pair[1],pair[0]); // tables below are [Bangla, English]
const CROP_EN=["Potato","Tomato","Chili","Rice","Maize","Wheat","Soybean","Mustard"];
const cropName=()=>{const v=$("crop").value;return v==="auto"?"Any crop":CROP_EN[+v];};
const loc=()=>getLang()==="bn"?"bn-BD":"en-GB";
// [blight, spot, rust, yellow] names per crop: Potato,Tomato,Chili,Rice,Maize,Wheat,Soybean,Mustard
const NAMES=[
 ["Late Blight","Early Blight","Rust-like spots","Leaf Roll / Virus"],
 ["Late Blight","Septoria / Bacterial Spot","Rust-like spots","Leaf Curl / Yellow Virus"],
 ["Anthracnose / Blight","Cercospora Leaf Spot","Rust-like spots","Leaf Curl Virus"],
 ["Bacterial Leaf Blight","Brown Spot","Rust-like spots","Tungro / Nutrient deficiency"],
 ["Northern Leaf Blight","Gray Leaf Spot","Common Rust","Nutrient deficiency / Streak virus"],
 ["Leaf Blight","Septoria Leaf Blotch","Leaf / Stripe Rust","Yellow dwarf / Nutrient deficiency"],
 ["Bacterial Blight","Frogeye Leaf Spot","Soybean Rust","Mosaic virus / Chlorosis"],
 ["Alternaria Blight","Alternaria Leaf Spot","White rust-like","Chlorosis"]];
const GEN=["Leaf Blight","Leaf Spot disease","Rust","Yellowing (virus / nutrient deficiency)"];
const ADV={
 healthy:["গাছ সুস্থ আছে। নিয়মিত সেচ, সুষম সার ও সপ্তাহে একবার পর্যবেক্ষণ করুন।","Plant looks healthy. Keep regular watering, balanced fertilizer and weekly checks."],
 blight:["আক্রান্ত পাতা তুলে পুড়িয়ে ফেলুন। ম্যানকোজেব/কপার ছত্রাকনাশক স্প্রে করুন। পাতা ভেজা রাখবেন না।","Remove infected leaves, spray mancozeb/copper fungicide, avoid overhead watering."],
 spot:["আক্রান্ত পাতা কেটে ফেলুন, গাছের ফাঁক রাখুন যাতে বাতাস চলে, কপার ছত্রাকনাশক দিন।","Prune infected leaves, improve air flow, apply copper fungicide."],
 rust:["আক্রান্ত পাতা সরান। প্রোপিকোনাজল জাতীয় ছত্রাকনাশক দিন। প্রতিরোধী জাত লাগান।","Remove infected leaves, apply propiconazole-type fungicide, use resistant varieties."],
 yellow:["সার (নাইট্রোজেন/আয়রন) ঘাটতি অথবা ভাইরাস হতে পারে। সাদা মাছি/জাব পোকা দমন করুন, ভাইরাস হলে গাছ তুলে ফেলুন।","Could be nutrient deficiency or virus. Control whitefly/aphids, uproot virus-infected plants."],
 other:["স্থানীয় কৃষি অফিসারের পরামর্শ নিন। আক্রান্ত গাছ আলাদা করুন।","Consult your local agriculture officer. Isolate affected plants."]};


// Generic active ingredients only. Dose = follow the product label.
const MED={
 healthy:[["ওষুধ দরকার নেই। প্রতিরোধে: নিম তেল স্প্রে, মাটিতে ট্রাইকোডার্মা জৈব সার।","No chemical needed. Prevention: neem oil spray, Trichoderma in soil."]],
 blight:[["ম্যানকোজেব (Mancozeb) — শুরুতে ও প্রতিরোধে","Mancozeb — early stage / protective"],
  ["কপার অক্সিক্লোরাইড (Copper oxychloride)","Copper oxychloride"],
  ["বেশি আক্রমণে (আলু/টমেটোর লেইট ব্লাইট): মেটালাক্সিল + ম্যানকোজেব, বা সাইমোক্সানিল + ম্যানকোজেব","Severe (potato/tomato late blight): Metalaxyl+Mancozeb or Cymoxanil+Mancozeb"]],
 spot:[["ম্যানকোজেব বা ক্লোরোথ্যালোনিল (Chlorothalonil)","Mancozeb or Chlorothalonil"],
  ["কপার অক্সিক্লোরাইড — ব্যাকটেরিয়াজনিত দাগে","Copper oxychloride — for bacterial spots"],
  ["বেশি আক্রমণে: অ্যাজক্সিস্ট্রবিন বা ডাইফেনোকোনাজল","Severe: Azoxystrobin or Difenoconazole"],
  ["জৈব বিকল্প: নিম তেল, ট্রাইকোডার্মা","Organic: neem oil, Trichoderma"]],
 rust:[["প্রোপিকোনাজল (Propiconazole)","Propiconazole"],["টেবুকোনাজল (Tebuconazole) বা হেক্সাকোনাজল","Tebuconazole or Hexaconazole"],
  ["হালকা আক্রমণে: সালফার (গন্ধক) স্প্রে","Light attack: sulfur spray"]],
 yellow:[["ভাইরাসের কোনো ওষুধ নেই — আক্রান্ত গাছ তুলে পুড়িয়ে ফেলুন","No cure for virus — uproot and burn infected plants"],
  ["বাহক পোকা (সাদা মাছি/জাব) দমনে: ইমিডাক্লোপ্রিড বা থায়ামেথক্সাম; হলুদ আঠালো ফাঁদ","Vector control (whitefly/aphid): Imidacloprid or Thiamethoxam; yellow sticky traps"],
  ["পুষ্টি ঘাটতি হলে: মাটি পরীক্ষা করে নাইট্রোজেন/আয়রন/জিংক/ম্যাগনেসিয়াম সার","If nutrient deficiency: soil test, then N / Fe / Zn / Mg fertilizer"]],
 other:[["রোগ স্পষ্ট না হলে ওষুধ দেবেন না। আগে উপজেলা কৃষি অফিসে ছবি/নমুনা দেখান।","If unsure, do not spray yet. Show photo/sample to your local agriculture office."]]};
const EXTRA={"3":{blight:[["ধান: ব্যাকটেরিয়াল ব্লাইটে ইউরিয়া কমান, পটাশ বাড়ান; কপার স্প্রে","Rice BLB: reduce urea, add potash; copper spray"]],
  spot:[["ধান ব্রাউন স্পট/ব্লাস্ট: ট্রাইসাইক্লাজোল (Tricyclazole) বা আইসোপ্রোথায়োলেন; পটাশ সার","Rice brown spot/blast: Tricyclazole or Isoprothiolane; potash fertilizer"]],
  yellow:[["ধান টুংরো: সবুজ পাতা ফড়িং দমনে ইমিডাক্লোপ্রিড","Rice tungro: control green leafhopper with Imidacloprid"]]}};
function fillMed(key,crop){
 const ul=$("med");ul.textContent="";
 const ex=(EXTRA[crop]&&EXTRA[crop][key])?EXTRA[crop][key]:[];const items=MED[key].concat(ex);
 for(let i=0;i<items.length;i++){const li=document.createElement("li");li.textContent=L(items[i]);ul.appendChild(li);}
 $("medn").textContent=key==="healthy"?"":tr("Follow the dose on the product label. Wear a mask and gloves, spray in the late afternoon, respect the waiting time before harvest and rotate products. Results are an estimate, so confirm with an agriculture officer before spraying.","ডোজ/মাত্রা প্যাকেটের লেবেল অনুযায়ী দিন। স্প্রের সময় মাস্ক-গ্লাভস পরুন, বিকেলে স্প্রে করুন, ফসল তোলার আগে অপেক্ষার সময় মানুন, একই ওষুধ বারবার না দিয়ে পাল্টে দিন। ফলাফল আনুমানিক, তাই স্প্রের আগে কৃষি অফিসারের সাথে নিশ্চিত হোন।");}

function hsv(r,g,b){const mx=Math.max(r,g,b),mn=Math.min(r,g,b),d=mx-mn;let h=0;
 if(d>0){if(mx===r){h=((g-b)/d)%6;}else if(mx===g){h=(b-r)/d+2;}else{h=(r-g)/d+4;}h*=60;if(h<0){h+=360;}}
 return [h,mx?d/mx:0,mx/255];}

function analyze(src){
 const c=document.createElement("canvas");c.width=c.height=S;const x=c.getContext("2d",{willReadFrequently:true});
 const w=src.videoWidth||src.naturalWidth||src.width,h=src.videoHeight||src.naturalHeight||src.height,m=Math.min(w,h);
 x.drawImage(src,(w-m)/2,(h-m)/2,m,m,0,0,S,S);
 const sc=$("snap");sc.width=sc.height=S;sc.getContext("2d").drawImage(c,0,0);
 const img=x.getImageData(0,0,S,S),d=img.data,N=S*S;
 const kind=new Uint8Array(N);const cnt=[0,0,0,0,0]; // 1 green 2 yellow 3 brown 4 rust
 for(let i=0;i<N;i++){
  const p=hsv(d[i*4],d[i*4+1],d[i*4+2]),H=p[0],Sa=p[1],V=p[2];let k=0;
  if(H>=62&&H<=165&&Sa>0.2&&V>0.15){k=1;}
  else if(H>=40&&H<62&&Sa>0.45&&V>0.4){k=2;}
  else if(H>=12&&H<40&&Sa>0.6&&V>0.55){k=4;}
  else if(H>=5&&H<45&&Sa>0.25&&V>0.12){k=3;}
  kind[i]=k;cnt[k]++;}
 const leaf=cnt[1]+cnt[2]+cnt[3]+cnt[4];
 if(leaf<N*0.06){return null;}
 const les=0.4*cnt[2]+cnt[3]+cnt[4],lp=100*les/leaf; // yellow counts less
 // connected spots (brown + rust) by flood fill
 const seen=new Uint8Array(N),stack=new Int32Array(N);let comps=0,big=0;
 for(let i=0;i<N;i++){
  if(seen[i]||(kind[i]!==3&&kind[i]!==4)){continue;}
  let sp=0,size=0;stack[sp++]=i;seen[i]=1;
  while(sp>0){const j=stack[--sp];size++;const px=j%S,py=(j-px)/S;
   const nb=[px>0?j-1:-1,px<S-1?j+1:-1,py>0?j-S:-1,py<S-1?j+S:-1];
   for(let q=0;q<4;q++){const n=nb[q];if(n>=0&&!seen[n]&&(kind[n]===3||kind[n]===4)){seen[n]=1;stack[sp++]=n;}}}
  if(size>=6){comps++;if(size>big){big=size;}}}
 let t="other";
 if(lp<4){t="healthy";}
 else if(cnt[4]>0.35*les){t="rust";}
 else if(0.4*cnt[2]>0.6*les&&comps<6){t="yellow";}
 else if(big/leaf>0.12){t="blight";}
 else if(comps>=5){t="spot";}
 // lesion map
 const mp=$("map");mp.width=mp.height=S;const mc=mp.getContext("2d");
 for(let i=0;i<N;i++){const k=kind[i];
  if(k>=2){d[i*4]=k===2?255:230;d[i*4+1]=k===2?220:30;d[i*4+2]=k===4?0:40;}
  else if(k===1){d[i*4]*=0.5;d[i*4+1]=Math.min(255,d[i*4+1]*1.1);d[i*4+2]*=0.5;}
  else{d[i*4]=d[i*4+1]=d[i*4+2]=30;}}
 mc.putImageData(img,0,0);
 return {t:t,lp:lp,health:Math.max(0,100-lp),comps:comps,canvas:c};}

function stopCam(){stopRobot();detectOff();if(stream){const tr=stream.getTracks();for(let i=0;i<tr.length;i++){tr[i].stop();}stream=null;}
 $("cam").classList.add("hide");$("pair").classList.remove("hide");$("bsnap").classList.add("hide");setLabel($("bcam"),"video",tr("Start camera","ক্যামেরা চালু"));}
$("bcam").onclick=async()=>{
 if(stream){stopCam();return;}
 try{stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:"environment"},audio:false});
  $("cam").srcObject=stream;$("cam").classList.remove("hide");$("pair").classList.add("hide");$("bsnap").classList.remove("hide");setLabel($("bcam"),"stop",tr("Stop camera","ক্যামেরা বন্ধ"));detectOn($("cam"));
 }catch(e){$("msg").textContent=tr("The camera did not start. Allow camera access, or use the Phone camera button.","ক্যামেরা চালু হয়নি। অনুমতি দিন, অথবা 'ফোন ক্যামেরা' বাটন ব্যবহার করুন।");}};
$("bsnap").onclick=()=>{if(robotLive){snapRobot();return;}const v=$("cam");const f=document.createElement("canvas");f.width=v.videoWidth;f.height=v.videoHeight;
 f.getContext("2d").drawImage(v,0,0);stopCam();run(f);};
function pick(e){const f=e.target.files[0];if(!f){return;}stopCam();const im=new Image();
 im.onload=()=>{run(im);URL.revokeObjectURL(im.src);};im.onerror=()=>{$("msg").textContent=tr("Could not open that image.","ছবি খোলা যায়নি।");};im.src=URL.createObjectURL(f);e.target.value="";}
$("file").onchange=pick;$("file2").onchange=pick;


async function badge(){const st=await cloudStatus(),n=cloudName(st);$("mode").textContent=n?"Cloud: "+n:"Offline";
 $("mode").dataset.ai=String(!!n);}
function big(src){const w=src.videoWidth||src.naturalWidth||src.width,h=src.videoHeight||src.naturalHeight||src.height,k=Math.min(1,800/Math.max(w,h));
 const c=document.createElement("canvas");c.width=Math.round(w*k);c.height=Math.round(h*k);c.getContext("2d").drawImage(src,0,0,c.width,c.height);return c;}
function lst(id,a){const u=$(id);u.textContent="";const x=Array.isArray(a)?a:[];
 for(let i=0;i<x.length;i++){const l=document.createElement("li");l.textContent=String(x[i]);u.appendChild(l);}
 u.parentNode.classList.toggle("hide",x.length===0);}
function fillGem(g){lst("g1",g.symptoms);$("g2").textContent=g.cause||"";$("g2").parentNode.classList.toggle("hide",!g.cause);
 lst("g3",g.chemical);lst("g4",g.organic);lst("g5",g.cultural);lst("g6",g.prevention);}
function setSev(lv){const s=$("sev");s.textContent="";const tg=document.createElement("span");tg.className="pd-tag "+lv;
 tg.textContent={low:tr("Low risk","ঝুঁকি কম"),medium:tr("Medium risk","মাঝারি ঝুঁকি"),high:tr("High risk","উচ্চ ঝুঁকি")}[lv];s.appendChild(tg);}
function setHealth(v){$("hp").textContent=Math.round(v);const hb=$("hb");hb.style.width=v+"%";hb.style.background=v>85?"#2e7d32":v>65?"#f9a825":"#c62828";}
function showLocal(on){const a=["mh","med","medn"];for(let i=0;i<a.length;i++){$(a[i]).classList.toggle("hide",!on);}}

// One scan = local colour check + cloud check. The result is kept in `last`
// so it can be drawn again when the site language changes.
let last=null;
async function run(src){
 $("msg").textContent=tr("Analysing...","বিশ্লেষণ চলছে...");$("res").classList.add("hide");$("mst").textContent="";
 const r=analyze(src),st=await cloudStatus(),useCloud=st.plantnet||st.gemini;
 if(!r&&!useCloud){$("msg").textContent=tr("No leaf found. Take a close photo of a leaf in good light.","পাতা পাওয়া যায়নি। কাছ থেকে, ভালো আলোতে পাতার ছবি তুলুন।");return;}
 const photo=big(src);let cloud=null,cloudErr="";
 if(useCloud){$("mst").textContent=tr("Checking in the cloud ("+cloudName(st)+")...","ক্লাউডে যাচাই হচ্ছে ("+cloudName(st)+")...");
  try{cloud=await cloudCheck(photo,cropName(),getLang());}
  catch(e){cloud=null;cloudErr=String(e.message||e);}}
 last={r,st,cloud,cloudErr,photo,crop:$("crop").value,cropText:cropName()};
 render(last,true);}

function render(R,save){
 const {r,st,cloud,photo,crop}=R,names=crop==="auto"?GEN:NAMES[+crop],ti={blight:0,spot:1,rust:2,yellow:3};
 $("mst").textContent=R.cloudErr?tr("Cloud check failed ("+R.cloudErr+"). Showing the on-device check.","ক্লাউড যাচাই হয়নি ("+R.cloudErr+")। ফোনের ভেতরের বিশ্লেষণ দেখানো হচ্ছে।"):"";
 const g=cloud&&cloud.report,sp=cloud&&cloud.species,dz=cloud&&cloud.diseases;
 if(cloud){renderCloud(cloud,photo);}else{$("cloud").classList.add("hide");}
 const noPlant=(g&&g.is_plant===false)||(!g&&sp&&!sp.found)||(!r&&!g);
 if(noPlant){$("msg").textContent=(g&&g.advice_bn)||tr("This does not look like a plant leaf. Take a close photo of a leaf.","এটি গাছের পাতার ছবি মনে হচ্ছে না। কাছ থেকে পাতার ছবি তুলুন।");
  if(cloud){for(const id of ["dis","sev","abn","aen","cf","top"]){$(id).textContent="";}
   $("gem").classList.add("hide");showLocal(false);$("res").classList.remove("hide");}
  return;}
 const pdz=dz&&dz.results&&dz.results[0]&&dz.results[0].score>=25?dz.results[0]:null;
 let medKey="other",dis,health=r?r.health:100,lp=r?r.lp:0,lv=lp<5?"low":(lp<20?"medium":"high"),abn,cf;
 if(g){const dn=g.disease_bn||g.disease_en||"",pn=g.plant_bn||g.plant_en||"";
  dis=(pn?pn+": ":"")+dn+(g.disease_en&&g.disease_en!==dn?" / "+g.disease_en:"");
  const h2=Number(g.health_percent);if(isFinite(h2)){health=h2;}
  if(["low","medium","high"].indexOf(g.severity)>=0){lv=g.severity;}
  abn=g.advice_bn||g.advice_en||"";
  cf=tr("Gemini confidence: ","Gemini নিশ্চয়তা: ")+g.confidence+"%"+(r?tr(" | spots found on device: "," | স্থানীয় দাগ: ")+r.comps:"");}
 else{let t=r?r.t:"other";
  if(pdz){const n=pdz.name;t=/blight|rot/i.test(n)?"blight":/rust/i.test(n)?"rust":/virus|mosaic|curl/i.test(n)?"yellow":/spot|mould|mold|mildew|blotch/i.test(n)?"spot":"other";}
  dis=pdz?pdz.name:(t==="healthy"?tr("Healthy","সুস্থ"):(t==="other"?tr("Possible disease","সম্ভাব্য রোগ"):names[ti[t]]));
  medKey=t;abn=L(ADV[t]);
  if(pdz&&lv==="low"){lv="medium";}
  cf=(pdz?tr("Pl@ntNet match: ","Pl@ntNet মিল: ")+pdz.score+"%. ":tr("Estimate from leaf colour and spots. ","আনুমানিক (রং ও দাগ বিশ্লেষণ)। "))+(st.gemini?tr("Gemini was busy; try again shortly for the full report.","Gemini এখন ব্যস্ত ছিল, পুরো রিপোর্টের জন্য একটু পরে আবার চেষ্টা করুন।"):"");}
 $("msg").textContent=(!g&&!pdz&&r&&r.t==="other")?tr("The disease type is unclear. Take another photo.","রোগের ধরন স্পষ্ট নয়, আরেকটি ছবি তুলুন।"):"";
 $("dis").textContent=dis;setSev(lv);setHealth(health);$("cf").textContent=cf;$("abn").textContent=abn;$("aen").textContent="";
 $("top").textContent=g&&g.model?"Gemini: "+g.model:"";
 if(g){fillGem(g);$("gem").classList.remove("hide");showLocal(false);}else{$("gem").classList.add("hide");showLocal(true);fillMed(medKey,crop);}
 $("res").classList.remove("hide");
 if(save){saveHist(photo,dis,health,lv,abn,R.cropText);}}

// ---- History (saved in this browser) ----
function loadHist(){try{return JSON.parse(localStorage.getItem("pd_hist")||"[]");}catch(e){return [];}}
function putHist(a){try{localStorage.setItem("pd_hist",JSON.stringify(a));}catch(e){}}
function saveHist(pic,dis,health,lv,abn,cropText){
 const t=document.createElement("canvas");t.width=t.height=96;const m=Math.min(pic.width,pic.height);
 t.getContext("2d").drawImage(pic,(pic.width-m)/2,(pic.height-m)/2,m,m,0,0,96,96);
 const a=loadHist();a.unshift({t:Date.now(),th:t.toDataURL("image/jpeg",0.6),crop:cropText,dis:dis,h:Math.round(health),lv:lv,a:abn});
 while(a.length>30){a.pop();}putHist(a);renderHist();}
function renderHist(){const a=loadHist(),box=$("hist");box.textContent="";$("hn").textContent=a.length?tr("Click a scan to see its result again.","ক্লিক করলে ফলাফল আবার দেখাবে।"):tr("No scans yet.","এখনো কোনো স্ক্যান নেই।");
 for(let i=0;i<a.length;i++){const d=document.createElement("div");d.className="pd-hi";
  const im=document.createElement("img");im.src=a[i].th;
  const p=document.createElement("div");p.textContent=a[i].dis;p.style.cssText="font-weight:600;font-size:.85rem;margin-top:4px";
  const q=document.createElement("small");q.textContent=a[i].crop+" • "+a[i].h+"% • "+new Date(a[i].t).toLocaleDateString(loc());
  const x=document.createElement("button");x.type="button";x.innerHTML=icon("close");x.setAttribute("aria-label",tr("Delete","মুছুন"));
  x.onclick=(ev)=>{ev.stopPropagation();const b=loadHist();b.splice(i,1);putHist(b);renderHist();};
  d.onclick=()=>showHist(i);d.appendChild(im);d.appendChild(p);d.appendChild(q);d.appendChild(x);box.appendChild(d);}}
function showHist(i){const e=loadHist()[i];if(!e){return;}
 last=null;$("msg").textContent=tr("From history","ইতিহাস থেকে");$("dis").textContent=e.dis;setSev(e.lv);setHealth(e.h);
 $("cf").textContent=e.crop+" • "+new Date(e.t).toLocaleString(loc());$("abn").textContent=e.a;$("aen").textContent="";$("top").textContent="";
 $("gem").classList.add("hide");$("cloud").classList.add("hide");showLocal(false);$("res").classList.remove("hide");}
$("hclr").onclick=()=>{if(confirm(tr("Delete all history?","সব ইতিহাস মুছে ফেলবেন?"))){putHist([]);renderHist();}};

function idleMsg(){$("msg").textContent=tr("Upload a photo or start a camera.","ছবি দিন অথবা ক্যামেরা চালু করুন।");}
idleMsg();badge();renderHist();

// ---- Live person / animal detection on whichever camera is showing ----
let stopDet=null;
function detectOff(){if(stopDet){stopDet();stopDet=null;}$("dst").textContent="";}
function detectOn(v){detectOff();
 stopDet=startDetect(v,$("ov"),u=>{
  if(u.state==="loading"){$("dst").textContent=tr("Starting person and animal detection...","মানুষ ও প্রাণী শনাক্তকরণ চালু হচ্ছে...");}
  else if(u.state==="error"){$("dst").textContent=tr("Detection did not load (check the internet).","শনাক্তকরণ লোড হয়নি (ইন্টারনেট দেখুন)।");}
  else{const k=Object.keys(u.counts);
   $("dst").textContent=k.length?tr("In view: ","এখন দেখা যাচ্ছে: ")+k.map(n=>n+" "+u.counts[n].toLocaleString(loc())).join(", "):tr("No people or animals in view.","কোনো মানুষ বা প্রাণী দেখা যাচ্ছে না।");}});}

// ---- Auto scan: check the robot camera in the cloud every 2 minutes ----
let autoT=0,autoBusy=false;
function autoOff(){clearInterval(autoT);autoT=0;const b=$("bauto");b.setAttribute("aria-pressed","false");setLabel(b,"history",tr("Start auto scan","অটো স্ক্যান চালু"));}
async function autoShot(){if(!robotLive||autoBusy){return;}autoBusy=true;const v=$("rcam");
 try{const c=await captureFrame(v.dataset.base,v);await run(c);}catch(e){$("mst").textContent=tr("Auto scan got no picture; it will try again in 2 minutes.","অটো স্ক্যানে ছবি আসেনি, ২ মিনিট পরে আবার চেষ্টা হবে।");}
 finally{autoBusy=false;}}
$("bauto").onclick=()=>{if(autoT){autoOff();return;}
 autoT=setInterval(autoShot,120000);const b=$("bauto");b.setAttribute("aria-pressed","true");setLabel(b,"stop",tr("Stop auto scan (every 2 min)","অটো স্ক্যান বন্ধ (প্রতি ২ মিনিটে চলছে)"));autoShot();};

// ---- Robot camera (live capture through the AgroNova camera bridge) ----
let robotLive=false, stopLive=null;
function camBase(){
 const read=k=>{try{return JSON.parse(localStorage.getItem(k)||"null");}catch(e){return null;}};
 const raw=new URLSearchParams(location.search).get("cam")||read("agronova.cameraLive")||read("agronova.camera")||"";
 try{return raw?new URL(raw).origin:"";}catch(e){return "";}}
function stopRobot(){if(!robotLive){return;}robotLive=false;detectOff();autoOff();$("bauto").classList.add("hide");if(stopLive){stopLive();stopLive=null;}$("rcam").classList.add("hide");
 $("pair").classList.remove("hide");$("bsnap").classList.add("hide");setLabel($("brobot"),"rover",tr("Robot camera","রোবট ক্যামেরা"));}
function startRobot(base){
 if(location.protocol==="https:"&&base.startsWith("http:")){$("mst").textContent=tr("http:// addresses do not work here. Enter the camera bridge's https://… address.","http:// ঠিকানা এখানে চলে না। ক্যামেরা ব্রিজের https://… ঠিকানাটা দিন।");return;}
 if(stream){stopCam();}
 robotLive=true;$("rform").classList.add("hide");$("mst").textContent="";
 const v=$("rcam");v.dataset.base=base;
 stopLive=playLive(v,base,{onError:()=>{if(robotLive){stopRobot();$("mst").textContent=tr("Robot camera not found. Check that the camera bridge is running; if you restarted it, enter the new address below.","রোবট ক্যামেরা পাওয়া যায়নি। ক্যামেরা ব্রিজ চালু আছে কিনা দেখুন। ব্রিজ নতুন করে চালু করলে নতুন ঠিকানাটা নিচে দিন।");$("rurl").value=base;$("rform").classList.remove("hide");}}});
 v.classList.remove("hide");$("pair").classList.add("hide");$("bsnap").classList.remove("hide");setLabel($("brobot"),"stop",tr("Stop robot camera","রোবট ক্যামেরা বন্ধ"));
 $("bauto").classList.remove("hide");detectOn(v);
 try{localStorage.setItem("agronova.cameraLive",JSON.stringify(base));}catch(e){}}
function saveCam(base){try{localStorage.setItem("agronova.camera",JSON.stringify(base));}catch(e){}}
async function snapRobot(){
 const v=$("rcam");$("msg").textContent=tr("Taking a picture from the robot camera...","রোবট ক্যামেরা থেকে ছবি নেওয়া হচ্ছে...");
 try{const c=await captureFrame(v.dataset.base,v);stopRobot();run(c);}
 catch(e){$("msg").textContent=tr("No picture from the robot camera ("+(e.message||e)+"). Press again once the video is playing.","রোবট ক্যামেরা থেকে ছবি আসেনি ("+(e.message||e)+")। ভিডিও চলা শুরু হলে আবার চাপুন।");}}
$("brobot").onclick=()=>{
 if(robotLive){stopRobot();return;}
 const base=camBase();
 if(base){startRobot(base);}else{$("rform").classList.toggle("hide");$("rurl").focus();}};
$("rform").onsubmit=e=>{e.preventDefault();let base="";try{base=new URL($("rurl").value.trim()).origin;}catch(err){}
 if(!base){$("mst").textContent=tr("Enter the full address, e.g. https://abc.trycloudflare.com","পুরো ঠিকানা দিন, যেমন https://abc.trycloudflare.com");return;}saveCam(base);startRobot(base);};
// The camera starts only when a camera button is pressed. The launcher shares
// each new bridge address over MQTT: remember it, and switch to it if the
// robot camera is already on.
watchCameraAddress(origin=>{saveCam(origin);const v=$("rcam");if(!robotLive||v.dataset.base===origin){return;}stopRobot();startRobot(origin);});

// Language switch: redraw labels and the result on screen.
window.addEventListener("langchange",()=>{
 if(stream){setLabel($("bcam"),"stop",tr("Stop camera","ক্যামেরা বন্ধ"));}else{setLabel($("bcam"),"video",tr("Start camera","ক্যামেরা চালু"));}
 if(robotLive){setLabel($("brobot"),"stop",tr("Stop robot camera","রোবট ক্যামেরা বন্ধ"));}else{setLabel($("brobot"),"rover",tr("Robot camera","রোবট ক্যামেরা"));}
 if(autoT){setLabel($("bauto"),"stop",tr("Stop auto scan (every 2 min)","অটো স্ক্যান বন্ধ (প্রতি ২ মিনিটে চলছে)"));}else{setLabel($("bauto"),"history",tr("Start auto scan","অটো স্ক্যান চালু"));}
 renderHist();badge();
 if(!last&&$("res").classList.contains("hide")){idleMsg();}
 if(last&&!$("res").classList.contains("hide")){render(last,false);}});
