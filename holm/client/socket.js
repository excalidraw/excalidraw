import {openSceneCache,observeSceneRevision} from './storage.js';
import {token,request,encode,decode} from './transport.js';
// Only one room exchange is in flight. While two visible collaborators are
// sending or receiving updates, count the last exchange toward the poll delay.
// A small rest still leaves time for input batching after a slow round trip.
import {listenForWake} from './wake.js';
import {OrderedDelivery,directSocket} from './direct.js';
// Read the original navigation, not the URL after the editor installs its room fragment.
import {HoverPath} from './hover.js';
const route=typeof window==='undefined'?'':new URL(performance.getEntriesByType('navigation')[0]?.name||location.href).pathname;
const HOVER=['/','/index.html','/hover-test','/hover-test.html'].includes(route);
const DIRECT=HOVER||['/direct-test','/direct-test.html'].includes(route);
const ACTIVE_MIN_REST=16;
const SEND_MS=50, ACTIVE_MS=90, PAIR_IDLE_MS=150, GROUP_IDLE_MS=350, QUIET_MS=800, ACTIVE_WINDOW=1200;
export default function connect(_url,options){return new RoomTransport(options?.ownerDocument);}
class RoomTransport {
  constructor(doc){
    this.doc=doc;
    this.receivingUntil=0;
    if(HOVER)this.hover=new HoverPath();
    const emit=m=>this.fire('client-broadcast',decode(m.c).buffer,decode(m.iv));
    if(DIRECT)this.delivery=new OrderedDelivery(m=>this.hover?this.hover.show(m,emit):emit(m));
    this.onVisibility=()=>{
      // Shorten a background wait on return, but never interrupt a request
      // or override outage backoff. On hide the next poll uses the quiet rate.
      if(this.ref && !doc.hidden && !this.failures && !this.busy)this.schedule(this.receiveDelay());
    };
    doc?.addEventListener('visibilitychange',this.onVisibility);
    this.listeners=new Map();this.secret=token();this.cursor=0;this.known=[];this.queue=[];this.volatile=null;this.pointer=null;this.lastPointerSeq=0;this.following=null;this.closed=false;this.initial=true;this.revision=-1;this.pendingElements=new Map();this.activeUntil=0;this.failures=0;this.busy=false;this.due=0;this.timer=setTimeout(()=>this.fire('init-room'),0);}
  on(name,fn){const list=this.listeners.get(name)||[];list.push(fn);this.listeners.set(name,list);return this;}
  once(name,fn){const cb=(...args)=>{this.off(name,cb);return fn(...args);};return this.on(name,cb);}
  off(name,fn){this.listeners.set(name,(this.listeners.get(name)||[]).filter(f=>f!==fn));return this;}
  async fire(name,...args){for(const fn of this.listeners.get(name)||[])await fn(...args);}
  schedule(ms){
    if(this.closed||!this.ref||this.busy)return;
    const due=Date.now()+ms;if(this.due && this.due<=due)return;
    clearTimeout(this.timer);this.due=due;this.timer=setTimeout(()=>this.tick(),ms);
  }
  receiveDelay(elapsed=0){
    if(this.known.length<2 || this.doc?.hidden)return QUIET_MS;
    if(Date.now()<this.activeUntil){
      if(this.known.length===2 && Date.now()<this.receivingUntil)return Math.max(ACTIVE_MIN_REST,ACTIVE_MS-elapsed);
      return ACTIVE_MS;
    }
    return this.known.length===2 ? PAIR_IDLE_MS : GROUP_IDLE_MS;
  }
  wake(){this.activeUntil=Date.now()+ACTIVE_WINDOW;if(!this.failures)this.schedule(SEND_MS);}
  // Freehand updates contain the full points for each changed element. Keep
  // its latest version, not every pointer sample; retain other IDs and deletes.
  queueSceneUpdate(elements,send){
    if(this.closed||!elements.length)return;
    for(const el of elements)this.pendingElements.set(el.id,el);
    this.sendScene=send;this.wake();
  }
  queuePointerUpdate(send){
    if (this.closed)return;
    // Inputs arrive faster than exchanges. Encrypt just the newest window,
    // once per existing exchange, not once per raw mouse movement.
    this.sendPointer=send;
    if(this.known.length>1 && !this.doc?.hidden)this.wake();
  }
  emit(name,...args){
    if(this.closed)return;
    if(name==='join-room'){if(!this.ref){this.ref=args[0];this.releaseCache=openSceneCache(this.ref);this.schedule(0);}return;}
    if(name==='user-follow'){this.following=args[0].action==='FOLLOW'?args[0].userToFollow.socketId:null;this.wake();return;}
    if(name!=='server-broadcast'&&name!=='server-volatile-broadcast')return;
    const [target,payload,iv]=args;const event={c:encode(new Uint8Array(payload)),iv:encode(new Uint8Array(iv)),to:target.startsWith('follow@')?target.slice(7):null};
    if(name==='server-volatile-broadcast'){
      if(event.c.length>185000)return;
      const seq=args[3];
      if(Number.isSafeInteger(seq)){
        if(seq<=this.lastPointerSeq)return;
        this.lastPointerSeq=seq;this.pointer=event;this.hover?.remember(event);
      }else this.volatile=event;
      if(this.known.length>1 && !this.doc?.hidden)this.wake();return;
    }
    if(event.c.length>185000 || this.queue.length>=24){this.fire('holm-flush');return;}
    this.queue.push(event);this.wake();
  }
  // An ordinary checkpoint read is a recovery aid, not a prerequisite for
  // showing the next pen packet. Coalesce revision hints behind one read.
  // Gaps, reconnects, and a failed background read still require a fresh,
  // ordered recovery before the exchange cursor can advance.
  reconcileInBackground(){
    if(this.reconcileTask || !this.revisionPending || this.closed)return;
    this.revisionPending=false;
    this.reconcileTask=this.fire('holm-reconcile',true)
      .catch(()=>{this.recoveryRequired=true;})
      .finally(()=>{this.reconcileTask=null;});
  }
  async tick(){
    this.due=0;if(this.closed||this.busy)return;this.busy=true;
    const start=Date.now();
    let hadScene=false, sentPointer=null;const batch=[];
    try{
      if(this.pendingElements.size){
        const elements=Array.from(this.pendingElements.values());this.pendingElements.clear();
        hadScene=true;await this.sendScene(elements);if(this.closed)return;
      }
      const sendPointer=this.sendPointer;this.sendPointer=null;
      if(sendPointer){await sendPointer();if(this.closed)return;}
      let size=0;while(this.queue.length&&batch.length<10&&size+this.queue[0].c.length<300000){const e=this.queue.shift();size+=e.c.length;batch.push(e);}
      // A follow/idle update must not displace the last mouse position.
      if(this.pointer && size+this.pointer.c.length<300000){sentPointer=this.pointer;this.pointer=null;const packet=this.hover?await this.hover.packet(sentPointer):sentPointer;if(this.closed)return;const outgoing=size+packet.c.length<300000?packet:sentPointer;batch.push(outgoing);size+=outgoing.c.length;}
      if(this.volatile && size+this.volatile.c.length<300000){batch.push(this.volatile);this.volatile=null;}
      const r=await request(this.ref,'exchange',{peer:this.secret,cursor:this.cursor,events:batch,following:this.following,wakePreview:!DIRECT,...(DIRECT?{directProbe:true}:{})});
      if(!r.ok)throw Error(`Room unavailable (${r.status})`);
      const data=await r.json();if(this.closed)return;const old=this.known;this.id=data.self;
      observeSceneRevision(this.ref,data.revision);
      if(data.wakeChannel && !this.wakeSocket && !this.closed){
        try{this.wakeSocket=listenForWake(data.wakeChannel,()=>{
          if(this.closed||this.failures||this.doc?.hidden)return;
          if(this.busy)this.wakePending=true;else this.schedule(ACTIVE_MIN_REST);
        });}catch{} // Poll never disabled. No reconnect storm on subscription denial.
      }
      const ids=data.peers.map(p=>p.id);this.known=ids;
      if(this.initial&&ids.length===1)await this.fire('first-in-room');
      if(this.initial||ids.join()!==old.join())await this.fire('room-user-change',ids);
      for(const id of ids){if(id!==this.id&&!old.includes(id))await this.fire('new-user',id);}
      const followers=data.peers.filter(p=>p.following===this.id).map(p=>p.id);
      if(followers.join()!==this.followers){this.followers=followers.join();await this.fire('user-follow-room-change',followers);}
      if(this.following&&!ids.includes(this.following)){this.following=null;await this.fire('broadcast-unfollow');}
      if(data.events.length)this.receivingUntil=this.activeUntil=Date.now()+ACTIVE_WINDOW;
      if(this.delivery){
        await this.delivery.http(data.events,data.cursor);
        if(!this.closed && !this.directWs && data.direct){try{this.directWs=directSocket(data.direct,this.delivery);}catch{/* HTTP stays active */}}
      }else for(const m of data.events)await this.fire('client-broadcast',decode(m.c).buffer,decode(m.iv));
      if(!this.initial){
        if(data.gap || this.failures || this.recoveryRequired){
          await this.reconcileTask;
          if(this.closed)return;
          this.revisionPending=false;
          await this.fire('holm-reconcile',false);
          this.recoveryRequired=false;
        }else{
          if(data.revision!==this.revision)this.revisionPending=true;
          this.reconcileInBackground();
        }
      }
      if(this.closed)return;
      this.cursor=data.cursor;this.revision=data.revision;this.initial=false;
      if(this.failures>=2)await this.fire('holm-connection',true);
      this.failures=0;
    }catch(err){
      if(this.closed)return;this.failures++;
      if(sentPointer && !this.pointer)this.pointer=sentPointer;
      if(hadScene||batch.length)this.fire('holm-flush');
      if(this.failures===2)await this.fire('holm-connection',false);
      if(this.initial)await this.fire('connect_error',err);
    }finally{
      this.busy=false;
      const activePair=this.known.length===2 && !this.doc?.hidden;
      const woke=this.wakePending;this.wakePending=false;
      const pending=this.pendingElements.size || this.queue.length || this.pointer || this.sendPointer;
      const elapsed=Date.now()-start;
      this.schedule(this.failures ? Math.min(4000,800*2**Math.min(3,this.failures-1)) :
        activePair && woke ? ACTIVE_MIN_REST : activePair && pending ? Math.max(ACTIVE_MIN_REST,SEND_MS-elapsed) :
        this.pendingElements.size||this.queue.length ? SEND_MS : this.receiveDelay(elapsed));
    }
  }
  close(){this.closed=true;this.hover?.close();this.delivery?.close();this.directWs?.close();this.wakeSocket?.close();this.doc?.removeEventListener('visibilitychange',this.onVisibility);this.releaseCache?.();clearTimeout(this.timer);this.listeners.clear();this.pendingElements.clear();this.sendScene=null;this.sendPointer=null;this.queue=[];this.volatile=null;this.pointer=null;if(this.ref)request(this.ref,'exchange',{cursor:this.cursor,peer:this.secret,leave:true},{keepalive:true}).catch(()=>{});}
}
