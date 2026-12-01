import {token,request,encode,decode} from './transport.js';
// Translate only the known events used by the pinned Portal. Each poll is authorized;
// no anonymous subscription grants, plaintext routing secrets or service-side scene merge.
export default function connect(){return new RoomTransport();}
class RoomTransport {
  constructor(){this.listeners=new Map();this.secret=token();this.cursor=0;this.known=[];this.queue=[];this.volatile=null;this.following=null;this.closed=false;this.delay=350;this.initial=true;this.revision=-1;this.timer=setTimeout(()=>this.fire('init-room'),0);}
  on(name,fn){const list=this.listeners.get(name)||[];list.push(fn);this.listeners.set(name,list);return this;}
  once(name,fn){const cb=(...args)=>{this.off(name,cb);return fn(...args);};return this.on(name,cb);}
  off(name,fn){this.listeners.set(name,(this.listeners.get(name)||[]).filter(f=>f!==fn));return this;}
  async fire(name,...args){for(const fn of this.listeners.get(name)||[])await fn(...args);}
  emit(name,...args){
    if(this.closed)return;
    if(name==='join-room'){this.ref=args[0];this.tick();return;}
    if(name==='user-follow'){this.following=args[0].action==='FOLLOW'?args[0].userToFollow.socketId:null;return;}
    if(name!=='server-broadcast'&&name!=='server-volatile-broadcast')return;
    const [target,payload,iv]=args;const event={c:encode(new Uint8Array(payload)),iv:encode(new Uint8Array(iv)),to:target.startsWith('follow@')?target.slice(7):null};
    if(name==='server-volatile-broadcast'){this.volatile=event;return;}
    // Oversize/live backlog is recovered from the separate versioned snapshot.
    if(event.c.length>185000 || this.queue.length>=24){this.fire('holm-flush');return;}
    this.queue.push(event);
  }
  async tick(){
    if(this.closed)return;
    const batch=[];let size=0;while(this.queue.length&&batch.length<10&&size+this.queue[0].c.length<300000){const e=this.queue.shift();size+=e.c.length;batch.push(e);}
    if(this.volatile){batch.push(this.volatile);this.volatile=null;}
    try{
      const r=await request(this.ref,'exchange',{peer:this.secret,cursor:this.cursor,events:batch,following:this.following});
      if(!r.ok)throw Error(`Room unavailable (${r.status})`);
      const data=await r.json();if(this.closed)return;const old=this.known;this.id=data.self;
      const ids=data.peers.map(p=>p.id);this.known=ids;
      if(this.initial&&ids.length===1)await this.fire('first-in-room');
      if(this.initial||ids.join()!==old.join())await this.fire('room-user-change',ids);
      for(const id of ids){if(id!==this.id&&!old.includes(id))await this.fire('new-user',id);}
      const followers=data.peers.filter(p=>p.following===this.id).map(p=>p.id);
      if(followers.join()!==this.followers){this.followers=followers.join();await this.fire('user-follow-room-change',followers);}
      if(this.following&&!ids.includes(this.following)){this.following=null;await this.fire('broadcast-unfollow');}
      for(const m of data.events)await this.fire('client-broadcast',decode(m.c).buffer,decode(m.iv));
      if(!this.initial&&(data.gap||this.disconnected||data.revision!==this.revision))await this.fire('holm-reconcile');
      this.cursor=data.cursor;this.revision=data.revision;this.initial=false;this.disconnected=false;this.delay=ids.length>1?350:800;
    }catch(err){
      if(this.closed)return;this.disconnected=true;this.delay=Math.min(4000,Math.max(800,this.delay*2));
      if(batch.length)this.fire('holm-flush');
      if(this.initial)await this.fire('connect_error',err);
    }finally{if(!this.closed)this.timer=setTimeout(()=>this.tick(),this.delay);}
  }
  close(){this.closed=true;clearTimeout(this.timer);this.listeners.clear();if(this.ref)request(this.ref,'exchange',{cursor:this.cursor,peer:this.secret,leave:true},{keepalive:true}).catch(()=>{});}
}
