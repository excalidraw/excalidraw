import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import api,{createRoom} from '../api/main.js';
import {exchange} from '../api/relay.js';

const origin='https://board.example.test', token='a'.repeat(64), reader='b'.repeat(64);
const hash=t=>createHash('sha256').update('holm-board-v1:'+t).digest('hex');
function fixture(kind='room') {
 const tables=new Map(),objects=new Map();
 const rows=c=>{if(!tables.has(c))tables.set(c,new Map());return tables.get(c);};
 const match=(o,q)=>Object.entries(q).every(([k,v])=>o[k]===v);
 const tx={insert(c,d){const id=randomUUID();rows(c).set(id,structuredClone({...d,id}));return id;},find(c,q,{limit}){assert.ok(limit>0);return structuredClone([...rows(c).values()].filter(x=>match(x,q)).slice(0,limit));},findOne:(c,id)=>structuredClone(rows(c).get(id)||null),count:(c,q)=>[...rows(c).values()].filter(x=>match(x,q)).length,update(c,q,v){for(const x of rows(c).values())if(match(x,q))Object.assign(x,structuredClone(v.$set));}};
 const ds={...tx,transaction(fn){const result=fn(tx);assert.ok(!(result instanceof Promise));return result;}};
 const env={holm:{app:{ds,s3:{put:(k,data,mime)=>objects.set(k,{data,mime}),get:k=>objects.get(k)}},auth:{getMember:()=>null,getLoginURL:()=>'/auth/login'},web:{fetch:()=>new Response('missing',{status:404})}}};
 const {id}=createRoom({kind,reader:hash(kind==='room'?token:reader),writer:hash(token)},env);
 const request=(op,body={},credential=token,headers={})=>api.fetch(new Request(`${origin}/api/v1/${id}/${op}`,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','X-Board-Capability':credential,...headers},body:body instanceof Uint8Array?body:JSON.stringify(body)}),env);
 return {id,env,request,tx,objects};
}
test('session projects only the Holm display name, never contact details or provider metadata', async () => {
 const f=fixture(), req=new Request(origin+'/api/session');
 const guest=await api.fetch(req,f.env);assert.equal(guest.headers.get('cache-control'),'no-store');assert.deepEqual(await guest.json(),{member:false,login:'/auth/login'});
 for(const [name,expected] of [['  Casey Test  ','Casey Test'],[undefined,''],['mail@example.test','']]){
  f.env.holm.auth={getMember:()=>({name,email:'mail@example.test',phone_number:'+15555550123',id:'private-id',picture:null}),getAccountURL:()=>'/auth/account',getLogoutURL:()=>'/auth/logout'};
  const r=await api.fetch(req,f.env);assert.equal(r.headers.get('cache-control'),'no-store');assert.deepEqual(await r.json(),{member:true,displayName:expected,picture:null,account:'/auth/account',logout:'/auth/logout'});
 }
});
test('idle poll avoids the writer; lease renewal and expiry still use transactions',()=>{
 const {id,tx,env}=fixture(), live=tx.findOne('boards',id).liveId, ds=env.holm.app.ds;
 let writes=0;const orig=ds.transaction;ds.transaction=fn=>{writes++;return orig(fn);};
 const a='a'.repeat(32),b='b'.repeat(32);
 exchange(ds,live,a,{cursor:0},0);exchange(ds,live,b,{cursor:0,events:[{c:'AAAA',iv:'A'.repeat(16)}]},1);
 assert.equal(exchange(ds,live,a,{cursor:0},2)[1].events.length,1);assert.equal(writes,2);
 exchange(ds,live,a,{cursor:1},8000);assert.equal(writes,3);
 assert.deepEqual(exchange(ds,live,a,{cursor:1},15002)[1].peers,[{id:a,following:null}]);assert.equal(writes,4);
});
test('temporary transaction failures return a retryable status without acknowledging a write',async()=>{
 const f=fixture();for(const message of ['DS_TRANSACTION_DEADLINE: ds transaction deadline exceeded','database is locked (SQLITE_BUSY)']){
   f.env.holm.app.ds.transaction=()=>{throw Error(message);};
   const res=await f.request('save',snap);assert.equal(res.status,503);assert.deepEqual(await res.json(),{error:'Storage temporarily busy'});
   assert.equal((await(await f.request('scene')).json()).revision,0);
 }
});
const snap={revision:0,sceneVersion:2,iv:'A'.repeat(16),ciphertext:'A'.repeat(80)};
test('room ID does not authorize any data; Origin required even with write capability',async()=>{const f=fixture();for(const op of ['scene','save','exchange','file/image','upload/image'])assert.equal((await f.request(op,{},reader)).status,404);assert.equal((await f.request('save',snap,token,{Origin:'https://other.example.test'})).status,403);assert.equal((await f.request('scene')).headers.get('cache-control'),'no-store');});
test('snapshot readers cannot overwrite snapshots or their files; writer cannot replace sealed scene',async()=>{const f=fixture('share');assert.equal((await f.request('save',snap)).status,200);assert.equal((await f.request('scene',{},reader)).status,200);for(const op of ['save','exchange','upload/image'])assert.equal((await f.request(op,snap,reader)).status,404);assert.equal((await f.request('save',{...snap,revision:1})).status,409);});
test('two writes at the same revision do not lose an edit silently',async()=>{const f=fixture();const result=await Promise.all([f.request('save',snap),f.request('save',{...snap,sceneVersion:3})]);assert.deepEqual(result.map(x=>x.status).sort(),[200,409]);assert.equal((await(await f.request('scene')).json()).revision,1);});
test('blob reservation is idempotent for repeated upload and confined to board',async()=>{const f=fixture();const bytes=new Uint8Array(96).fill(7);assert.equal((await f.request('upload/sw',bytes)).status,200);assert.equal((await f.request('upload/sw',bytes)).status,200);assert.equal(f.tx.count('files',{board:f.id}),1);assert.equal(f.tx.find('allocation',{label:'media'},{limit:1})[0].used,96);assert.deepEqual(new Uint8Array(await(await f.request('file/sw')).arrayBuffer()),bytes);assert.equal((await f.request('upload/sw',new Uint8Array(12))).status,413);});
test('relay expires leases; reports a missed window; unrelated follower does not receive directed ciphertext',()=>{const {env,tx,id}=fixture(),ds=env.holm.app.ds,l=tx.findOne('boards',id).liveId,a='a'.repeat(32),b='b'.repeat(32),c='c'.repeat(32);for(let j=0;j<5;j++)exchange(ds,l,a,{cursor:0,events:Array.from({length:12},()=>({c:'AAAA',iv:'A'.repeat(16),to:a}))},j);const data=exchange(ds,l,b,{cursor:0,following:a},6)[1];assert.equal(data.events.length,48);assert.equal(data.gap,true);assert.equal(exchange(ds,l,c,{cursor:0},7)[1].events.length,0);assert.deepEqual(exchange(ds,l,c,{cursor:60},16000)[1].peers,[{id:c,following:null}]);});
test('relay bounds event batches, peers and data retained by each room',()=>{const {id,env,tx}=fixture(),l=tx.findOne('boards',id).liveId;for(let n=0;n<8;n++)assert.equal(exchange(env.holm.app.ds,l,String(n).repeat(32),{cursor:0},1)[0],200);assert.equal(exchange(env.holm.app.ds,l,'e'.repeat(32),{cursor:0},2)[0],429);assert.equal(exchange(env.holm.app.ds,l,'0'.repeat(32),{cursor:0,events:Array(13).fill({})},3)[0],400);});
