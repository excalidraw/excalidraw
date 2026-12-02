// Disposable loopback test ONLY. No production room IDs, keys or channel names in output.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
const origin=new URL(process.argv[2]);assert(origin.protocol==='http:'&&origin.hostname.endsWith('.holm.localhost')&&origin.href===origin.origin+'/');
const b=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH});
try{
  async function guest(){const c=await b.newContext();const p=await c.newPage();await p.goto(origin.href);assert.equal(await p.evaluate(async()=>(await(await fetch('/api/session')).json()).member),false);return p;}
  const sender=await guest(),receiver=await guest();
  const ref=await sender.evaluate(async()=>{const {allocate}=await import('/assets/transport-BmTMh7Lw.js');return (await allocate()).writer;});
  async function join(p){await p.evaluate(async ref=>{
    const {request,token}=await import('/assets/transport-BmTMh7Lw.js');const peer=token();window.exchange=async(events=[],cursor=0)=>{const r=await request(ref,'exchange',{peer,cursor,events,directProbe:true});if(!r.ok)throw Error('Authorized exchange failed: '+r.status);return r.json();};
    window.joined=await window.exchange();
  },ref);}
  await join(sender);await join(receiver);
  await receiver.evaluate(async()=>{
    const {channel}=window.joined.direct;const ws=new WebSocket(`ws://${location.host}/_ws`);window.ws=ws;
    await new Promise((ok,fail)=>{const timer=setTimeout(()=>fail(Error('No subscription acknowledgement')),5000);ws.onopen=()=>ws.send(JSON.stringify({type:'subscribe',channel}));ws.onmessage=e=>{for(const line of e.data.split('\n').filter(Boolean)){const m=JSON.parse(line);if(m.type==='ping')ws.send(JSON.stringify({type:'pong'}));if(m.type==='subscribed'){clearTimeout(timer);ok();}if(m.type==='message')window.received=m.data;}};});
  });
  // Model the upstream encrypted event envelope with a synthetic three-point stroke.
  const fixture=await sender.evaluate(async()=>{
    const key=await crypto.subtle.generateKey({name:'AES-GCM',length:128},true,['encrypt','decrypt']);
    const iv=crypto.getRandomValues(new Uint8Array(12));const data=new TextEncoder().encode(JSON.stringify({points:[[0,0],[40,20],[60,-10]]}));
    const ct=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,data);
    const b64=x=>btoa(String.fromCharCode(...new Uint8Array(x)));await window.exchange([{iv:b64(iv),c:b64(ct)}]);return crypto.subtle.exportKey('jwk',key);
  });
  await receiver.waitForFunction(()=>!!window.received,null,{timeout:6000});
  const checks=await receiver.evaluate(async fixture=>{
    const {iv,ct,v}=window.received,{key,channel}=window.joined.direct;
    const unhex=s=>Uint8Array.from(s.match(/../g),x=>parseInt(x,16));
    const open=async bytes=>{const aes=await crypto.subtle.importKey('raw',bytes,{name:'AES-GCM'},false,['decrypt']);return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:unhex(iv),additionalData:new TextEncoder().encode(channel)},aes,unhex(ct))));};
    const data=await open(unhex(key));let rejected=false;try{await open(crypto.getRandomValues(new Uint8Array(32)));}catch{rejected=true;}
    window.ws.close();window.last=data.last;
    const event=data.events[0],un64=s=>Uint8Array.from(atob(s),x=>x.charCodeAt(0));const roomKey=await crypto.subtle.importKey('jwk',fixture,{name:'AES-GCM'},false,['decrypt']);
    const drawing=JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:un64(event.iv)},roomKey,un64(event.c))));
    return {sealed:v===1&&Object.keys(window.received).sort().join(',')==='ct,iv,v',direct:data.first===1&&data.last===1&&JSON.stringify(drawing.points)==='[[0,0],[40,20],[60,-10]]',rejected};
  },fixture);assert.deepEqual(checks,{sealed:true,direct:true,rejected:true});
  await sender.evaluate(()=>window.exchange([{iv:'AAAAAAAAAAAAAAAA',c:'BQYHCA=='}]));
  assert(await receiver.evaluate(async()=>{const r=await window.exchange([],window.last);return r.events.length===1 && r.events[0].c==='BQYHCA==';}));
  console.log('PASS: two guests; actual encrypted event delivered via native Holm WebSocket with no receiver fetch; wrong key rejected; next event recovered via authorized HTTP.');
}finally{await b.close();}
