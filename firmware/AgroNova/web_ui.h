// The robot's own control panel, served at http://agronova.local
// Works with no internet: it talks to the robot over a WebSocket on port 81.
#pragma once

const char PANEL_HTML[] PROGMEM = R"rawliteral(<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>AgroNova Panel</title>
<style>
:root{--g:#d7fa57;--bg:#101611;--card:#172219;--line:#3f5441;--txt:#eef3e9;--mut:#a9bba6}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--txt);font:14px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
header{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:12px 16px;border-bottom:1px solid var(--line);position:sticky;top:0;background:var(--bg);z-index:2}
h1{margin:0;font-size:22px;letter-spacing:.04em}h1 b{color:var(--g)}h2{margin:0 0 10px;font-size:17px}
#st{font:12px monospace;padding:5px 8px;border:1px solid var(--line)}#st.on{color:var(--g);border-color:var(--g)}
main{max-width:1180px;margin:auto;padding:12px;display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(min(100%,330px),1fr))}
section{background:var(--card);border:1px solid var(--line);padding:14px}
.wide{grid-column:1/-1}.row{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0}
button{min-height:42px;padding:8px 12px;border:1px solid #6d876d;background:#22352a;color:var(--txt);font-weight:700;font-size:13px;touch-action:manipulation;user-select:none}
button:active,button.on{background:var(--g);color:#18200f;border-color:var(--g)}
.p{background:var(--g);color:#18200f;border-color:var(--g)}
#estop{width:100%;min-height:56px;background:#b32912;border:2px solid #ff6b4a;font-size:18px;color:#fff;margin-top:8px}#estop.on{background:#ffd2c4;color:#7c1505}
.pad{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;max-width:260px;margin:auto}.pad button{min-height:56px;font-size:20px}
.sen{display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:6px}
.sen div{border:1px solid var(--line);padding:8px;background:#121b14}.sen span{display:block;color:var(--mut);font:10px monospace;text-transform:uppercase}.sen b{font-size:22px}
label{display:block;color:var(--mut);font:11px monospace;text-transform:uppercase;margin-top:8px}input[type=range]{width:100%;accent-color:var(--g)}
input[type=text]{width:100%;min-height:40px;padding:8px;background:#0f1a12;border:1px solid #5c755f;color:var(--txt);font:13px monospace}
.cam{aspect-ratio:16/9;background:#000;border:1px solid var(--line);display:grid;place-items:center;color:var(--mut);overflow:hidden}
.cam img,.cam iframe{width:100%;height:100%;border:0;object-fit:contain}
code{color:var(--g);word-break:break-all}.mut{color:var(--mut);font-size:12px}
.bar{height:8px;border:1px solid var(--line);background:#0b120c}.bar i{display:block;height:100%;background:var(--g);width:0}
a{color:var(--g)}
</style></head><body>
<header><h1>AGRO<b>NOVA</b> panel</h1><span id="st">Connecting…</span></header>
<main>
<section class="wide"><h2>Online dashboard</h2>
<p class="mut">Open this link once on your phone and bookmark it. It controls the robot from anywhere, even on mobile data.</p>
<div class="row"><a id="link" class="p" style="padding:11px 14px;text-decoration:none;font-weight:700" target="_blank" rel="noopener">Online dashboard link</a>
<button id="copy">Copy link</button></div>
<p class="mut">Robot ID <code id="rid">…</code> · Robot key <code id="rkey">…</code> · Cloud <code id="cloud">…</code></p></section>

<section><h2>Camera</h2><div class="cam" id="cam">No camera address saved</div>
<label>Camera address (MJPEG, go2rtc or snapshot URL)</label><input type="text" id="camurl" placeholder="http://192.168.1.60:1984">
<div class="row"><button id="camshow">Show</button><button id="camsave">Save on robot</button></div></section>

<section><h2>Drive</h2>
<div class="pad"><span></span><button data-d="0,1">▲</button><span></span><button data-d="-1,0">◀</button><button data-d="0,0">■</button><button data-d="1,0">▶</button><span></span><button data-d="0,-1">▼</button><span></span></div>
<label>Speed <span id="spv">60%</span></label><input type="range" id="sp" min="20" max="100" value="60">
<button id="estop">EMERGENCY STOP</button></section>

<section class="wide"><h2>Sensors</h2><div class="sen" id="sen"></div></section>

<section><h2>Drill &amp; seeding</h2><div class="bar"><i id="dbar"></i></div><p class="mut" id="dtxt">Idle</p>
<div class="row"><button data-c='{"c":"drill","a":"down"}'>Drill down</button><button data-c='{"c":"drill","a":"up"}'>Drill up</button><button data-c='{"c":"drill","a":"stop"}'>Stop</button></div>
<div class="row"><button data-t="auger">Auger</button><button data-c='{"c":"seed","n":1}'>Drop seed</button><button class="p" data-c='{"c":"plant"}'>Plant here</button></div></section>

<section><h2>Water, spray &amp; brushes</h2>
<div class="row"><button data-t="pump">Pump</button><button data-c='{"c":"pump","on":true,"ms":3000}'>Spray 3 s</button><button data-t="brush">Brushes</button></div>
<label><input type="checkbox" id="auto"> Auto-water below <span id="thv">35%</span></label><input type="range" id="th" min="10" max="80" value="35">
<div class="row"><button data-c='{"c":"stop"}'>Stop all tools</button></div></section>

<section><h2>Arm</h2><div id="arm"></div>
<div class="row"><button data-c='{"c":"armPose","pose":"home"}'>Home</button><button data-c='{"c":"armPose","pose":"reach"}'>Reach</button><button data-c='{"c":"armPose","pose":"pick"}'>Pick</button><button data-c='{"c":"armPose","pose":"drop"}'>Drop</button></div></section>

<section><h2>Wi-Fi</h2><p class="mut">Robot hotspot <code id="hs">…</code> · Internet Wi-Fi <code id="inet">…</code></p>
<p class="mut" id="inethelp">The website needs the robot to have internet. Give it your router or phone-hotspot Wi-Fi once.</p>
<div class="row"><a id="setwifi" class="p" href="/wifi" style="padding:11px 14px;text-decoration:none;font-weight:700" hidden>Set internet Wi-Fi</a><button id="wifireset">Forget internet Wi-Fi</button></div><p class="mut" id="log"></p></section>
</main>
<script>
const $=id=>document.getElementById(id);let ws,st={},seq=0;
const S=[["soilMoisture","Soil moisture","%",1],["soilTemp","Soil temp","°C",1],["soilPH","Soil pH","",1],["soilEC","Soil EC","µS/cm",0],["n","Nitrogen","mg/kg",0],["p","Phosphorus","mg/kg",0],["k","Potassium","mg/kg",0],["airTemp","Air temp","°C",1],["humidity","Humidity","%",0],["distance","Obstacle","cm",0],["battery","Battery","V",2]];
$("sen").innerHTML=S.map(s=>`<div><span>${s[1]}</span><b id="s_${s[0]}">—</b></div>`).join("");
const J=["base","shoulder","elbow","grip"];
$("arm").innerHTML=J.map(j=>`<label>${j} <span id="av_${j}">90°</span></label><input type="range" min="0" max="180" id="a_${j}">`).join("");
function send(o){if(ws&&ws.readyState==1){o.seq=Date.now()+(++seq);o.id=String(seq);ws.send(JSON.stringify(o))}}
function connect(){ws=new WebSocket(`ws://${location.hostname}:81/`);
ws.onopen=()=>{$("st").textContent="Connected";$("st").className="on"};
ws.onclose=()=>{$("st").textContent="Reconnecting…";$("st").className="";setTimeout(connect,2000)};
ws.onmessage=e=>{const d=JSON.parse(e.data);if(d.ack){$("log").textContent=(d.ack.c||"")+": "+d.ack.msg;return}st=d;render(d)}}
function render(d){const s=d.s||{},a=d.a||{};
for(const[k,,u,n]of S){$("s_"+k).textContent=Number.isFinite(s[k])?s[k].toFixed(n)+(u?" "+u:""):"—"}
document.querySelectorAll("[data-t]").forEach(b=>b.classList.toggle("on",!!a[b.dataset.t]));
$("estop").classList.toggle("on",!!a.estop);$("estop").textContent=a.estop?"E-STOP ON · tap to release":"EMERGENCY STOP";
$("dbar").style.width=(a.drillPos||0)+"%";$("dtxt").textContent=(a.busy?"Planting… ":a.drill)+" · depth "+(a.drillPos||0)+"% · seeds "+(a.seedCount||0);
if(a.arm)for(const j of J){const i=$("a_"+j);if(document.activeElement!==i){i.value=a.arm[j];$("av_"+j).textContent=a.arm[j]+"°"}}
if(a.auto&&document.activeElement!==$("th")){$("auto").checked=a.auto.irrigate;$("th").value=a.auto.threshold;$("thv").textContent=a.auto.threshold+"%"}
const cam=(d.cam&&(d.cam.local||d.cam.public))||"";if(cam&&!$("camurl").value){$("camurl").value=cam;showCam()}}
function showCam(){let u=$("camurl").value.trim();if(!u)return;
if(/^https?:\/\/[^/]+\/?$/.test(u))u=u.replace(/\/?$/,"/stream.html?src=agronova&mode=webrtc,mse,mjpeg");
$("cam").innerHTML=/mjpe?g|snapshot|\.jpg|capture|cgi/i.test(u)?`<img src="${u}" alt="camera">`:`<iframe src="${u}" allow="autoplay;fullscreen"></iframe>`}
$("camshow").onclick=showCam;$("camsave").onclick=()=>send({c:"camera",url:$("camurl").value.trim()});
document.addEventListener("click",e=>{const b=e.target.closest("[data-c]");if(b)send(JSON.parse(b.dataset.c));const t=e.target.closest("[data-t]");if(t)send({c:t.dataset.t,on:!(st.a&&st.a[t.dataset.t])})});
$("estop").onclick=()=>send({c:"estop",on:!(st.a&&st.a.estop)});
let dv=[0,0],dt=0;function drive(){const sp=$("sp").value/100,[x,y]=dv;let l=y+x,r=y-x;const m=Math.max(1,Math.abs(l),Math.abs(r));send({c:"drive",l:Math.round(l/m*sp*100)/100,r:Math.round(r/m*sp*100)/100})}
function setD(x,y){dv=[x,y];if(x||y){if(!dt){drive();dt=setInterval(drive,200)}}else{clearInterval(dt);dt=0;drive()}}
document.querySelectorAll("[data-d]").forEach(b=>{const[x,y]=b.dataset.d.split(",").map(Number);
b.addEventListener("pointerdown",e=>{b.setPointerCapture(e.pointerId);setD(x,y)});["pointerup","pointercancel","lostpointercapture"].forEach(t=>b.addEventListener(t,()=>setD(0,0)))});
$("sp").oninput=()=>$("spv").textContent=$("sp").value+"%";
for(const j of J){const i=$("a_"+j);i.oninput=()=>{$("av_"+j).textContent=i.value+"°";send({c:"arm",j,v:+i.value})}}
const auto=()=>send({c:"auto",irrigate:$("auto").checked,threshold:+$("th").value});$("auto").onchange=auto;$("th").onchange=auto;$("th").oninput=()=>$("thv").textContent=$("th").value+"%";
$("wifireset").onclick=()=>{if(confirm("Forget the internet Wi-Fi and restart? The robot hotspot stays on."))fetch("/api/wifi-reset",{method:"POST"}).then(r=>r.text()).then(t=>$("log").textContent=t)};
fetch("/api/info").then(r=>r.json()).then(i=>{$("rid").textContent=i.id;$("rkey").textContent=i.key;$("cloud").textContent=i.mqtt?"online":"offline";$("link").href=i.link;
$("hs").textContent=i.hotspot;$("inet").textContent=i.internet?i.wifi:"not connected";$("setwifi").hidden=!!i.internet;$("inethelp").hidden=!!i.internet;
if(!i.internet){$("link").textContent="Online dashboard link (needs internet Wi-Fi first)"}
$("copy").onclick=()=>{navigator.clipboard?navigator.clipboard.writeText(i.link).then(()=>$("copy").textContent="Copied"):prompt("Copy this link",i.link)}});
connect();
</script></body></html>)rawliteral";
