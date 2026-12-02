import {exchange} from './relay.js';
import {fastPath} from './direct.js';

// Test-install limits, in addition to node/Space quotas. Do not allocate on failed reads.
const MAX_ROOMS=32, MAX_FILE=4*1024*1024+2048, MAX_MEDIA=16*1024*1024;
const shaRE=/^[a-f0-9]{64}$/, fileRE=/^[a-zA-Z0-9_-]{1,80}$/;
const privacy={'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'};
const json=(status,data)=>Response.json(data,{status,headers:privacy});
const fail=(s,error)=>json(s,{error});
const bytes=(data,mime='application/octet-stream')=>new Response(data,{headers:{...privacy,'Content-Type':mime}});
const hash=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',typeof s==='string'?new TextEncoder().encode(s):s)),b=>b.toString(16).padStart(2,'0')).join('');
function equal(a,b){if(a.length!==b.length)return false;let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0;}
export function createRoom(input,env){
  if(!shaRE.test(input.reader)||!shaRE.test(input.writer)||!['room','share'].includes(input.kind)||
    (input.reader===input.writer)!==(input.kind==='room')) throw Error('Invalid allocation');
  return env.holm.app.ds.transaction(tx=>{
    if(tx.count('boards',{})>=MAX_ROOMS)return {id:''};
    const liveId=input.kind==='room'?tx.insert('live',{peers:[],ring:[],seq:0}):'';
    const sceneId=tx.insert('scenes',{revision:0,data:null});
    const id=tx.insert('boards',{kind:input.kind,reader:input.reader,writer:input.writer,liveId,sceneId});
    return {id};
  });
}
const denied=()=>fail(404,'Board not found');
async function body(req,max){if(Number(req.headers.get('Content-Length')||0)>max)return null;const buf=await req.arrayBuffer();return buf.byteLength<=max?buf:null;}
function session(h) {
  const m = h.auth.getMember();
  if (!m) return { member: false, login: h.auth.getLoginURL('/') };
  // Only suggest the user-facing Holm name. Never synthesize one from email,
  // phone, a member ID, or the identity provider's raw profile.
  const name = typeof m.name === 'string' ? m.name.trim().slice(0, 80) : '';
  const displayName = /^\S+@\S+$/.test(name) ? '' : name;
  return { member: true, displayName, picture: m.picture || null,
    account: h.auth.getAccountURL('/'), logout: h.auth.getLogoutURL() };
}
async function serve(req,env){
  const u=new URL(req.url),h=env.holm;
  if(req.method==='GET'&&u.pathname==='/api/session')return json(200,session(h));
  if(!u.pathname.startsWith('/api/v1/'))return h.web.fetch(req);
  if(req.method!=='POST')return fail(405,'POST required');
  if(req.headers.get('Origin')!==u.origin)return fail(403,'Same origin required');
  const route=u.pathname.match(/^\/api\/v1\/([\w-]{1,128})\/(scene|save|exchange|file|upload)(?:\/([\w-]{1,80}))?$/);
  const token=req.headers.get('X-Board-Capability');
  if(!route||!token||!shaRE.test(token))return denied();
  const [,id,op,file]=route, app=h.app;
  const board=app.ds.findOne('boards',id);const proof=await hash('holm-board-v1:'+token);
  if(!board)return denied();
  const writer=equal(board.writer,proof),reader=equal(board.reader,proof);
  if(!writer&&(!reader||!['scene','file'].includes(op)))return denied();
  if(op==='scene')return json(200,app.ds.findOne('scenes',board.sceneId).data||{revision:0});
  if(op==='file'||op==='upload'){
    if(!file || !fileRE.test(file))return denied();
    const path=`boards/${id}/${file}`;
    if(op==='file'){const f=app.s3.get(path);return f?bytes(f.data):denied();}
    const buf=await body(req,MAX_FILE);if(!buf||buf.byteLength<16)return fail(413,'Invalid file size');
    const digest=await hash(buf);
    // Atomically charge before S3. A retry of the same bytes repairs an interrupted put.
    const reservation=app.ds.transaction(tx=>{
      const found=tx.find('files',{path},{limit:1})[0];
      if(found)return found.ready?'done':found.digest===digest?found.id:null;
      let usage=tx.find('allocation',{label:'media'},{limit:1})[0];
      if((usage?.used||0)+buf.byteLength>MAX_MEDIA||tx.count('files',{board:id})>=32)return null;
      if(usage)tx.update('allocation',{id:usage.id},{$set:{used:usage.used+buf.byteLength}});
      else tx.insert('allocation',{label:'media',used:buf.byteLength});
      return tx.insert('files',{path,board:id,digest,ready:false});
    });
    if(!reservation)return fail(409,'File limit or pending upload');
    if(reservation!=='done'){app.s3.put(path,buf,'application/octet-stream');app.ds.update('files',{id:reservation},{$set:{ready:true}});}
    return json(200,{saved:true});
  }
  if(req.headers.get('Content-Type')!=='application/json')return fail(415,'JSON required');
  const buf=await body(req,op==='save'?700_000:400_000);if(!buf)return fail(413,'Request too large');
  let data;try{data=JSON.parse(new TextDecoder().decode(buf));}catch{return fail(400,'Invalid JSON');}
  if(!data||typeof data!=='object')return fail(400,'Invalid request');
  if(op==='exchange'){
    if(board.kind!=='room'||!shaRE.test(data.peer||''))return denied();
    const actor=(await hash('holm-peer-v1:'+id+':'+data.peer)).slice(0,32);
    const [status,result]=exchange(app.ds,board.liveId,actor,data);
    // Only authenticated room participants learn their own opaque wake channel.
    // A wake is not authority to read, write or join; never publish events, keys or IDs.
    let wakeChannel;
    if(data.wakePreview===true && status===200 && !data.leave){
      const channel=async peer=>(await hash('holm-wake-v1:'+proof+':'+id+':'+peer)).slice(0,48);
      wakeChannel=await channel(actor);
      if(data.events?.length && result.peers.length===2){
        const other=result.peers.find(p=>p.id!==actor);
        if(other)try{h.realtime.broadcast(await channel(other.id),{wake:true});}catch{} // Mailbox commit already succeeded.
      }
    }
    let fast;
    if(data.directProbe===true && !data.leave && status===200){
      try{fast=await fastPath(h,proof,id,actor,data,status,result);}catch{/* Mailbox transaction already committed. */}
    }
    return json(status,{...result,self:actor,revision:board.revision||0,wakeChannel,...fast});
  }
  if(op==='save'){
    const {revision,iv,ciphertext,sceneVersion}=data;
    if(!Number.isSafeInteger(revision)||revision<0||!Number.isSafeInteger(sceneVersion)||sceneVersion<0||typeof ciphertext!=='string'||!ciphertext.length||!/^[A-Za-z0-9+/]+={0,2}$/.test(ciphertext)||typeof iv!=='string'||!/^[A-Za-z0-9+/]{16}$/.test(iv))return fail(400,'Invalid snapshot');
    const ok=app.ds.transaction(tx=>{const r=tx.findOne('scenes',board.sceneId);if(r.revision!==revision||(board.kind==='share'&&revision!==0))return false;tx.update('scenes',{id:r.id},{$set:{revision:revision+1,data:{revision:revision+1,iv,ciphertext,sceneVersion}}});tx.update('boards',{id},{$set:{revision:revision+1}});return true;});
    return ok?json(200,{revision:revision+1}):fail(409,'Scene revision changed');
  }
  return denied();
}
export default {async fetch(req,env) {
  try { return await serve(req,env); }
  catch (err) {
    // Some runtime versions throw native transaction errors instead of
    // returning their documented retryable status to the browser.
    if (err?.name==='StorageBusyError' || /\b(?:SQLITE_BUSY|STORAGE_BUSY|DS_TRANSACTION_DEADLINE)\b/.test(`${err?.code} ${err?.message}`)) {
      return fail(503,'Storage temporarily busy');
    }
    throw err;
  }
}};
