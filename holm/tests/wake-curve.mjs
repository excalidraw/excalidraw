// Run only on disposable Holm nodes. Synthetic zigzag, hover and cold-reopen checks.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const origin=new URL(process.argv[2]);assert(origin.protocol==='http:'&&origin.hostname.endsWith('.holm.localhost')&&['/','/motion-test','/direct-test','/hover-test'].includes(origin.pathname)&&!origin.search&&!origin.hash&&!origin.username&&!origin.password);
const direct=process.argv[3]==='direct';
const wake=process.argv[3]==='wake',wait=n=>new Promise(r=>setTimeout(r,n));
const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,args:['--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows']});
async function page(name){
  const ctx=await browser.newContext({viewport:{width:1280,height:800},deviceScaleFactor:1,colorScheme:'light'});
  await ctx.addInitScript(name=>{
    delete window.showOpenFilePicker;delete window.showDirectoryPicker;delete window.showSaveFilePicker;
    localStorage.setItem('excalidraw-collab',JSON.stringify({username:name}));
    window.wakeCount=0;window.roomSockets=[];const Native=WebSocket;
    window.WebSocket=class extends Native{constructor(...args){super(...args);if(new URL(this.url).pathname!=='/_ws')return;window.roomSockets.push(this);this.addEventListener('message',({data})=>{for(const line of data.split('\n').filter(Boolean)){const m=JSON.parse(line);if(m.type==='message'&&(m.data?.wake===true||m.data?.v===1))window.wakeCount++;}});}};
    const fn=CanvasRenderingContext2D.prototype.fillText;window.samples=[];
    CanvasRenderingContext2D.prototype.fillText=function(text,x,y,...args){if(text==='Drawer'&&this.canvas.classList.contains('interactive')){const prev=window.samples.at(-1);if(!prev||x!==prev.x||y!==prev.y)window.samples.push({x,y,t:Date.now()});}return fn.call(this,text,x,y,...args);};
  },name);
  const p=await ctx.newPage(),session=await ctx.newCDPSession(p);await session.send('Network.enable');await session.send('Network.emulateNetworkConditions',{offline:false,latency:120,uploadThroughput:1000000,downloadThroughput:2000000});return p;
}
async function geometry(p){await p.bringToFront();await p.keyboard.press('Escape');const ready=p.waitForEvent('download',{timeout:8000});await p.keyboard.press('Control+Shift+s');const els=JSON.parse(await readFile(await(await ready).path(),'utf8')).elements;return els.filter(e=>!e.isDeleted).map(({id,type,x,y,points})=>[id,type,x,y,points]);}
try{
  const a=await page('Drawer'),b=await page('Observer');await a.goto(origin.href);await a.locator('button.collab-button').click();await a.getByRole('button',{name:'Start session',exact:true}).click();const copied=await a.locator('.ShareDialog__active__linkRow input').inputValue();const link=new URL(copied);assert(link.origin===origin.origin&&link.hash.startsWith('#room='));const invite=origin.pathname==='/'?copied:origin.href+link.hash;if(origin.pathname==='/')assert.equal(link.pathname,'/');await a.locator('.Modal__background').last().click({position:{x:10,y:10}});await b.goto(invite);
  for(const p of [a,b])await p.waitForFunction(()=>document.querySelector('.CollabButton-collaborators')?.textContent==='2');
  await a.getByTestId('toolbar-freedraw').click();await a.mouse.move(400,360);await wait(1200);
  const first=await b.evaluate(()=>window.samples.at(-1));assert(first,'no calibrated cursor');const start=Date.now();
  const move=async()=>{for(let i=1;i<=80;i++){await a.mouse.move(400+i*6,360+Math.round(25*Math.sin(i*Math.PI/10)));await wait(5);}};
  await move();const end=Date.now();const hover=await b.evaluate(([a,b])=>window.samples.filter(s=>s.t>=a&&s.t<=b),[start,end]);assert(hover.length>4);const maxGap=arr=>Math.max(...arr.slice(1).map((s,i)=>s.t-arr[i].t));
  await a.mouse.move(400,360);await wait(800);
  await b.evaluate(off=>{const c=document.querySelector('canvas.excalidraw__canvas.static'),box=c.getBoundingClientRect(),g=c.getContext('2d');window.ink=[];let prior=0;const frame=()=>{const pixels=g.getImageData(394-box.left,325-box.top,510,72).data;let x=0,y=0;for(let j=0;j<pixels.length;j+=4){if(pixels[j+3]>100&&Math.max(pixels[j],pixels[j+1],pixels[j+2])<130&&394+(j/4)%510>x){x=394+(j/4)%510;y=325+Math.floor(j/4/510);}}if(x&&x!==prior){prior=x;const ptr=window.samples.at(-1);window.ink.push({x,t:Date.now(),distance:Math.hypot(ptr.x-off.x-x,ptr.y-off.y-y)});}window.frame=requestAnimationFrame(frame);};frame();},{x:first.x-400,y:first.y-360});
  await a.mouse.down();await move();await a.mouse.up();const up=Date.now();await wait(1700);const rows=await b.evaluate(()=>{cancelAnimationFrame(window.frame);return window.ink;});const drawing=rows.filter(s=>s.t<up);assert(drawing.length>5&&rows.at(-1).x>850);const ds=drawing.map(s=>s.distance).sort((a,b)=>a-b);
  const signals=await b.evaluate(()=>window.wakeCount);if(wake||direct)assert(signals>0,'No realtime frame delivered to observer');
  console.log(JSON.stringify({wake,signals,hoverMaxPauseMs:maxGap(hover),strokeMaxPauseMs:maxGap(drawing),p95PointerToInkPx:Math.round(ds[Math.floor(ds.length*.95)]),paintAdvances:drawing.length}));
  if(direct){
    // Hold the receiver's mailbox AND checkpoint requests. A new small mark can
    // appear here only if the editor applied an authenticated WebSocket frame.
    let release,held;const hold=new Promise(ok=>release=ok),captured=new Promise(ok=>held=ok);
    const handler=async r=>{held();await hold;await r.continue();};await b.route('**/api/v1/**',handler);
    try{
      await Promise.race([captured,wait(3000).then(()=>{throw Error('No receiver exchange held');})]);
      await a.mouse.move(430,460);await a.mouse.down();await a.mouse.move(465,470,{steps:3});await a.mouse.up();
      let viaPush=false;for(let i=0;i<8&&!viaPush;i++){await wait(160);viaPush=(await geometry(b)).length===2;}
      assert(viaPush,'Editor did not receive drawing while HTTP held');console.log('PASS: observer drew the new stroke with its HTTP mailbox and checkpoint requests held.');
    }finally{release();} // Subsequent requests pass immediately; keep the handler until context close.
  }
  if(wake||direct){for(const p of [a,b])await p.evaluate(()=>window.roomSockets.forEach(s=>s.close()));}
  const count=await b.evaluate(()=>window.wakeCount);await a.mouse.move(500,440);await a.mouse.down();await a.mouse.move(780,555,{steps:20});await a.mouse.up();await wait(2500);const saved=await geometry(a);assert.equal(saved.length,direct?3:2);assert.deepEqual(await geometry(b),saved);if(wake||direct)assert.equal(await b.evaluate(()=>window.wakeCount),count);
  await a.context().close();await b.context().close();const cold=await page('Cold');await cold.goto(invite);await cold.waitForFunction(()=>document.querySelector('.CollabButton-collaborators')?.textContent==='1');await wait(600);assert.deepEqual(await geometry(cold),saved);console.log('PASS: all strokes and every point matched on receiver and cold reopen.');
}finally{await browser.close();}
