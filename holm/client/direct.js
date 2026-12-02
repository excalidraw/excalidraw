// Authoritative mailbox and speculative WebSocket delivery share one watermark.
// Missing sequence numbers are recovered by HTTP, never guessed or skipped by push.
export class OrderedDelivery {
  constructor(emit){this.emit=emit;this.last=0;this.tail=Promise.resolve();this.closed=false;}
  enqueue(fn){const next=this.tail.then(()=>!this.closed&&fn());this.tail=next.catch(()=>{});return next;}
  http(events,cursor){return this.enqueue(async()=>{for(const e of events){if(this.closed)return;if(e.n>this.last){await this.emit(e);this.last=e.n;}}this.last=Math.max(this.last,cursor);});}
  push(batch){return this.enqueue(async()=>{
    if(!Number.isSafeInteger(batch.first)||!Number.isSafeInteger(batch.last)||!Array.isArray(batch.events)||!batch.events.length||batch.events.length>12||batch.last-batch.first+1!==batch.events.length||batch.first!==this.last+1)return;
    for(const e of batch.events){if(this.closed)return;await this.emit(e);this.last++;}
  });}
  close(){this.closed=true;}
}
const bytes=s=>Uint8Array.from(s.match(/../g),x=>parseInt(x,16));
export function directSocket({channel,key},delivery){
  if(!/^[a-f0-9]{48}$/.test(channel)||!/^[a-f0-9]{64}$/.test(key))return;
  const url=new URL('/_ws',location.origin);url.protocol=url.protocol==='https:'?'wss:':'ws:';
  const ws=new WebSocket(url),aad=new TextEncoder().encode(channel);
  const aes=crypto.subtle.importKey('raw',bytes(key),{name:'AES-GCM'},false,['decrypt']);
  let inflight=0,chain=Promise.resolve();
  ws.onopen=()=>ws.send(JSON.stringify({type:'subscribe',channel}));
  ws.onmessage=e=>{if(typeof e.data!=='string'||e.data.length>65536)return;
    for(const line of e.data.split('\n').filter(Boolean)){let m;try{m=JSON.parse(line);}catch{continue;}
      if(m.type==='ping'){if(ws.readyState===1)ws.send(JSON.stringify({type:'pong'}));continue;}
      const f=m.data;if(m.type!=='message'||m.channel!==channel||f?.v!==1||typeof f.ct!=='string'||f.ct.length>8240||!/^([a-f0-9]{2})+$/.test(f.ct)||!/^[a-f0-9]{24}$/.test(f.iv)||inflight>=8)continue;
      inflight++;chain=chain.then(async()=>{if(delivery.closed)return;const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(f.iv),additionalData:aad},await aes,bytes(f.ct));await delivery.push(JSON.parse(new TextDecoder().decode(plain)));}).catch(()=>{}).finally(()=>{inflight--;});
    }
  };return ws;
}
