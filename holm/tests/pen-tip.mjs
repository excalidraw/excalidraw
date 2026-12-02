// Operator-run diagnostic against a disposable loopback app. Creates one room.
// Measure displayed positions on the receiver, not timestamps on different devices.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
const url=new URL(process.argv[2]);
assert(url.protocol==='http:' && url.hostname.endsWith('.holm.localhost') && ['/','/pen-test.html'].includes(url.pathname) && !url.search && !url.hash && !url.username && !url.password);
const latency=Number(process.argv[3]??120);
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,args:['--disable-renderer-backgrounding','--disable-background-timer-throttling','--disable-backgrounding-occluded-windows']});
try {
  async function device(name){
    const ctx=await browser.newContext({viewport:{width:1280,height:800},deviceScaleFactor:1,colorScheme:'light'});
    await ctx.addInitScript(n=>{
      localStorage.setItem('excalidraw-collab',JSON.stringify({username:n}));
      if(n!=='Observer')return;
      const orig=CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText=function(text,x,y,...rest){
        if(this.canvas.classList.contains('interactive') && text==='Drawer')window.labelX=x;
        return orig.call(this,text,x,y,...rest);
      };
    },name);
    const p=await ctx.newPage();const cdp=await ctx.newCDPSession(p);
    await cdp.send('Network.enable');await cdp.send('Network.emulateNetworkConditions',{offline:false,latency,downloadThroughput:2000000,uploadThroughput:1000000});return p;
  }
  const a=await device('Drawer'), b=await device('Observer');
  await a.goto(url.href);await a.locator('button.collab-button').click();await a.getByRole('button',{name:'Start session',exact:true}).click();
  const invite=await a.locator('.ShareDialog__active__linkRow input').inputValue();
  await a.locator('.Modal__background').last().click({position:{x:10,y:10}});await b.goto(invite);
  for(const p of [a,b])await p.waitForFunction(()=>document.querySelector('.CollabButton-collaborators')?.textContent==='2');
  await a.getByTestId('toolbar-freedraw').click();await a.mouse.move(400,360);await b.waitForFunction(()=>Number.isFinite(window.labelX));await wait(1000);
  // Calibrate the cursor-label offset at two known points before using it as
  // a proxy for the pointer tip. Only a horizontal left-to-right stroke is scored.
  const label=()=>b.evaluate(()=>window.labelX);
  const first=await label();await a.mouse.move(480,360);await wait(900);assert(Math.abs(await label()-first-80)<2,'cursor calibration failed');
  await a.mouse.move(400,360);await wait(900);assert(Math.abs(await label()-first)<2);
  await b.evaluate(offset=>{
    const cv=document.querySelector('canvas.excalidraw__canvas.static'),ctx=cv.getContext('2d'),box=cv.getBoundingClientRect();
    window.samples=[];function sample(){
      const pixels=ctx.getImageData(394-box.left,350-box.top,510,21).data;
      let ink=null;
      for(let i=0;i<pixels.length;i+=4)if(pixels[i+3]>100&&Math.max(pixels[i],pixels[i+1],pixels[i+2])<130)ink=Math.max(ink??0,394+(i/4)%510);
      window.samples.push({t:Date.now(),pointer:window.labelX-offset,ink});window.tipFrame=requestAnimationFrame(sample);
    }sample();
  },first-400);
  await a.mouse.down();const start=Date.now();
  const steps=Number(process.argv[4]??48);assert(Number.isInteger(steps)&&steps>=12&&steps<=120);
  for(let i=1;i<=steps;i++){await a.mouse.move(400+480*i/steps,360);await wait(6);}
  const up=Date.now();await a.mouse.up();await wait(1000);
  const rows=await b.evaluate(()=>{cancelAnimationFrame(window.tipFrame);return window.samples;});
  const localInk=await a.evaluate(()=>{
    const cv=document.querySelector('canvas.excalidraw__canvas.static'),box=cv.getBoundingClientRect();
    const pixels=cv.getContext('2d').getImageData(394-box.left,350-box.top,510,21).data;
    let x=0;for(let i=0;i<pixels.length;i+=4)if(pixels[i+3]>100&&Math.max(pixels[i],pixels[i+1],pixels[i+2])<130)x=Math.max(x,394+(i/4)%510);return x;
  });
  const last=rows.at(-1);assert(Math.abs(last.pointer-880)<3&&localInk>850&&Math.abs(last.ink-localInk)<3,`endpoint mismatch (pointer=${last.pointer}, received=${last.ink}, original=${localInk})`);
  const active=rows.filter(s=>s.t>=start&&s.t<=up&&s.ink!==null);assert(active.length>=8);
  const gaps=active.map(s=>s.pointer-s.ink).sort((a,b)=>a-b);
  console.log(JSON.stringify({latency,steps,strokeMs:up-start,preInkLeadPx:Math.max(0,...rows.filter(s=>s.t>=start&&s.ink===null).map(s=>s.pointer-400)),postUpPeakLagPx:Math.max(0,...rows.filter(s=>s.t>up&&s.ink!==null).map(s=>s.ink-s.pointer)),postUpWorstAbsPx:Math.max(0,...rows.filter(s=>s.t>up&&s.ink!==null).map(s=>Math.abs(s.pointer-s.ink))),postUpPeakLeadPx:Math.max(0,...rows.filter(s=>s.t>up&&s.ink!==null).map(s=>s.pointer-s.ink)),frames:active.length,medianLeadPx:gaps[Math.floor(gaps.length/2)],p95LeadPx:gaps[Math.floor(gaps.length*.95)],peakLeadPx:gaps.at(-1),peakLagPx:Math.max(0,-gaps[0]),framesOver10pxAhead:gaps.filter(x=>x>10).length,finalGapPx:last.pointer-last.ink}));
  await a.mouse.move(960,340);await wait(900);assert(Math.abs(await label()-first-560)<3,'hover after pen-up did not reach its destination');
}finally{await browser.close();}
