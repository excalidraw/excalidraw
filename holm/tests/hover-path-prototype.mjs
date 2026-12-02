// Opt-in hover-path experiment. Never sends a request for an individual sample.
// Samples use scene coordinates from Excalidraw, not potentially zoomed DOM pixels.
import {encode,decode} from './transport.js';
const valid=p=>p?.button==='up' && p.pointer?.tool==='pointer' && Number.isFinite(p.pointer.x) && Number.isFinite(p.pointer.y);
export class HoverPath {
  constructor(){this.samples=[];this.timers=new Map();this.targets=new Map();this.closed=false;}
  remember(event,t=performance.now()){this.samples.push({event,t});this.samples=this.samples.filter(s=>t-s.t<=155).slice(-5);}
  async key(){if(!this.roomKey){const k=location.hash.match(/^#room=[^,]+,([\w-]+)$/)?.[1];if(!k)throw Error('No room key');this.roomKey=crypto.subtle.importKey('jwk',{kty:'oct',alg:'A128GCM',k,ext:true},{name:'AES-GCM'},false,['decrypt','encrypt']);}return this.roomKey;}
  async read(e){return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:decode(e.iv)},await this.key(),decode(e.c))));}
  async seal(m){const iv=crypto.getRandomValues(new Uint8Array(12));return {c:encode(new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv},await this.key(),new TextEncoder().encode(JSON.stringify(m))))),iv:encode(iv),to:null};}
  async packet(latest){const samples=this.samples;this.samples=[];
    if(samples.length<2 || samples.at(-1).event!==latest || samples.some(s=>s.event.c.length>1600))return latest;
    try{const ms=await Promise.all(samples.map(s=>this.read(s.event)));const last=ms.at(-1);
      if(!ms.every(m=>m.type==='MOUSE_LOCATION' && valid(m.payload) && m.payload.socketId===last.payload.socketId))return latest;
      return await this.seal({...last,payload:{...last.payload,holmHover:ms.map((m,i)=>[Math.round(samples[i].t-samples[0].t),m.payload.pointer.x,m.payload.pointer.y])}});
    }catch{return latest;}
  }
  cancel(id){const t=this.timers.get(id);if(t)t.forEach(clearTimeout);this.timers.delete(id);}
  async show(e,emit){if(this.closed)return;let m;
    if(e.c.length<=3000){try{m=await this.read(e);}catch{}}
    if(this.closed)return;
    if(m?.type!=='MOUSE_LOCATION')return emit(e);
    const p=m.payload,id=p?.socketId;if(typeof id!=='string'||!/^[a-f0-9]{32}$/.test(id))return emit(e);
    this.cancel(id);let path=p?.holmHover;const prior=this.targets.get(id);
    if(!prior&&this.targets.size>=8){const oldest=this.targets.keys().next().value;this.cancel(oldest);this.targets.delete(oldest);}
    if(valid(p))this.targets.set(id,p.pointer);else this.targets.delete(id);
    if(!valid(p)||!Array.isArray(path)||path.length<2||path.length>5||!path.every((s,i)=>Array.isArray(s)&&s.length===3&&s.every(Number.isFinite)&&s[0]>=0&&s[0]<=155&&(i?s[0]>=path[i-1][0]:s[0]===0))||path.at(-1)[1]!==p.pointer.x||path.at(-1)[2]!==p.pointer.y)return emit(e);
    // Avoid repeatedly interrupting the stock renderer's own cursor animation.
    // Keep the sample that best distinguishes this bend from a straight chord.
    if(prior){const end=path.at(-1),dx=end[1]-prior.x,dy=end[2]-prior.y,len=dx*dx+dy*dy;let best=null,dist=2;
      for(const s of path.slice(0,-1)){const t=len?Math.max(0,Math.min(1,((s[1]-prior.x)*dx+(s[2]-prior.y)*dy)/len)):0;const d=Math.hypot(prior.x+t*dx-s[1],prior.y+t*dy-s[2]);if(d>dist){best=s;dist=d;}}
      if(!best)return emit(e);path=[[0,best[1],best[2]],[Math.max(50,Math.min(75,end[0]-best[0])),end[1],end[2]]];
    }
    const {holmHover,...rest}=p;const packets=await Promise.all(path.map(([,x,y],i)=>i===path.length-1?e:this.seal({...m,payload:{...rest,pointer:{...rest.pointer,x,y}}})));
    if(this.closed)return;await emit(packets[0]);if(this.closed)return;
    const timers=[],scale=Math.min(1,85/Math.max(1,path.at(-1)[0]));this.timers.set(id,timers);
    packets.slice(1).forEach((event,i)=>timers.push(setTimeout(()=>{if(this.closed||this.timers.get(id)!==timers)return;if(i+2===packets.length)this.timers.delete(id);Promise.resolve(emit(event)).catch(()=>{});},Math.round(path[i+1][0]*scale))));
  }
  close(){this.closed=true;for(const id of this.timers.keys())this.cancel(id);this.samples=[];this.targets.clear();this.roomKey=null;}
}
