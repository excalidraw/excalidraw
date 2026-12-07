// Local, signed-out, two-browser cursor measurement. No mouse buttons are pressed during the test.
import {chromium} from 'playwright';import assert from 'node:assert/strict';
const url=new URL(process.argv[2]);assert(url.protocol==='http:'&&url.hostname.endsWith('.holm.localhost')&&['/','/direct-test','/hover-test'].includes(url.pathname)&&!url.username&&!url.password&&!url.hash&&!url.search);
const sleep=n=>new Promise(r=>setTimeout(r,n));const b=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,args:['--disable-renderer-backgrounding','--disable-background-timer-throttling','--disable-backgrounding-occluded-windows']});
try{
async function page(name){const c=await b.newContext({viewport:{width:1280,height:800},deviceScaleFactor:1});await c.addInitScript(n=>{localStorage.setItem('excalidraw-collab',JSON.stringify({username:n}));window.samples=[];const orig=CanvasRenderingContext2D.prototype.fillText;CanvasRenderingContext2D.prototype.fillText=function(s,x,y,...args){if(s==='Arc guest'&&this.canvas.classList.contains('interactive')){const p=window.samples.at(-1);if(!p||p.x!==x||p.y!==y)window.samples.push({x,y,t:Date.now()});}return orig.call(this,s,x,y,...args);};},name);const p=await c.newPage(),cdp=await c.newCDPSession(p);await cdp.send('Network.enable');await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:120,uploadThroughput:1000000,downloadThroughput:2000000});return p;}
const a=await page('Arc guest'),r=await page('Watcher');await a.goto(url.href);await a.locator('button.collab-button').click();await a.getByRole('button',{name:'Start session',exact:true}).click();const invite=new URL(await a.locator('.ShareDialog__active__linkRow input').inputValue());assert(invite.origin===url.origin&&invite.hash.startsWith('#room='));await a.locator('.Modal__background').last().click({position:{x:10,y:10}});await r.goto(url.href+invite.hash);for(const p of [a,r])await p.waitForFunction(()=>document.querySelector('.CollabButton-collaborators')?.textContent==='2');
const center={x:650,y:480},radius=140;await a.getByTestId('toolbar-selection').click();await a.mouse.move(480,420);await sleep(750);await a.mouse.move(510,480,{steps:5});await r.waitForFunction(()=>window.samples.length>0,null,{timeout:6000});await sleep(900);const zero=await r.evaluate(()=>window.samples.at(-1));assert(zero);const ox=zero.x-510,oy=zero.y-480;
await a.mouse.move(550,450);await sleep(750);const cal=await r.evaluate(()=>window.samples.at(-1));assert(Math.hypot(cal.x-ox-550,cal.y-oy-450)<2);
// One move after rest, not a stream of small steps. Observe actual label paints
// on the receiving canvas, not just the final collaborator position in state.
await a.mouse.move(240,480);await sleep(1000);
await r.waitForFunction(x=>Math.abs(window.samples.at(-1)?.x-x)<2,ox+240);
await r.evaluate(()=>window.samples.length=0);
await a.mouse.move(1080,480,{steps:1});
await r.waitForFunction(x=>Math.abs(window.samples.at(-1)?.x-x)<2,ox+1080);
const flick=await r.evaluate(()=>window.samples);
assert(flick.some(p=>p.x>ox+260 && p.x<ox+1060 && Math.abs(p.y-oy-480)<2),'single flick snapped straight to endpoint');
console.log(`Single 840px flick: ${flick.length} distinct receiver paints, reached endpoint`);
for(let j=0;j<3;j++){
 await a.mouse.move(510,480);await sleep(850);await r.evaluate(()=>window.samples.length=0);const start=Date.now();for(let i=1;i<=20;i++){const ang=Math.PI-i*Math.PI/20;await a.mouse.move(Math.round(center.x+radius*Math.cos(ang)),Math.round(center.y-radius*Math.sin(ang)));await sleep(6);}const stop=Date.now();await sleep(900);const v=await r.evaluate(()=>window.samples);assert(v.length>=4);const end=v.at(-1);assert(Math.hypot(end.x-ox-790,end.y-oy-480)<2,'cursor did not end at target');const mid=v.filter(s=>Math.abs(s.x-ox-center.x)<radius*.95);assert(mid.length>=2);const errors=mid.map(s=>Math.abs(radius-Math.hypot(s.x-ox-center.x,s.y-oy-center.y))).sort((a,b)=>a-b);console.log(JSON.stringify({stroke:false,durationMs:stop-start,p95CurveErrorPx:Math.round(errors[Math.floor(errors.length*.95)]),apexMissPx:Math.round(radius-Math.max(...v.map(s=>center.y-(s.y-oy)))),stopDelayMs:end.t-stop,frames:v.length}));
}
}finally{await b.close();}
