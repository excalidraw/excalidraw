import test from 'node:test';
import assert from 'node:assert/strict';
import {Bytes,getDoc,openSceneCache,observeSceneRevision,runTransaction} from '../client/storage.js';
import {encode,decode} from '../client/transport.js';

const ref=`board_${'a'.repeat(64)}`;
const bytes=Bytes.fromUint8Array(new Uint8Array(12));
function fixture(t){
  let row={revision:0},reads=0,writes=0,conflicts=0;
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    if(url.endsWith('/scene')){reads++;return Response.json(row);}
    const wire=JSON.parse(init.body);writes++;
    if(row.revision!==wire.revision){conflicts++;return Response.json({error:'Scene revision changed'},{status:409});}
    row={...wire,revision:row.revision+1};return Response.json({revision:row.revision});
  });
  return {stats:()=>({reads,writes,conflicts}), remote(){row={...row,revision:row.revision+1,sceneVersion:99};}};
}
function save(id=ref){return runTransaction({},async tx=>{
  const doc=await tx.get(id),old=doc.exists()?doc.data().sceneVersion:0;
  tx.set(id,{sceneVersion:old+1,iv:bytes,ciphertext:bytes});return old;
});}

test('only the first consecutive checkpoint downloads a base; explicit reads stay fresh',async t=>{
  const f=fixture(t),close=openSceneCache(ref);t.after(close);
  for(let n=0;n<20;n++)assert.equal(await save(),n);
  assert.deepEqual(f.stats(),{reads:1,writes:20,conflicts:0});
  f.remote();assert.equal((await getDoc(ref)).data().sceneVersion,99);
});
test('a stale cached base cannot overwrite a peer: retry reads and merges the new revision',async t=>{
  const f=fixture(t),close=openSceneCache(ref);t.after(close);
  await save();f.remote();assert.equal(await save(),99);
  assert.deepEqual(f.stats(),{reads:2,writes:3,conflicts:1});
});
test('peer revision hints invalidate proactively; reopening the same invite starts empty',async t=>{
  const f=fixture(t),close=openSceneCache(ref);await save();f.remote();observeSceneRevision(ref,2);
  assert.equal(await save(),99);assert.deepEqual(f.stats(),{reads:2,writes:2,conflicts:0});
  const next=openSceneCache(ref);t.after(next);close();await save();await save();
  assert.deepEqual(f.stats(),{reads:3,writes:4,conflicts:0});
});
test('ambiguous acknowledgement forces a fresh base before another write',async t=>{
  let reads=0,writes=0;const close=openSceneCache(ref);t.after(close);
  t.mock.method(globalThis,'fetch',async url=>{
    if(url.endsWith('/scene')){reads++;return Response.json({revision:writes});}
    writes++;return Response.json({revision:writes===2?0:writes});
  });
  await save();await assert.rejects(save(),/acknowledgement/);await save();assert.equal(reads,2);
});
for(const legacy of [false,true])test(`standard base64 round-trips byte views (legacy=${legacy})`,t=>{
  if(legacy){
    for(const [obj,key] of [[Uint8Array,'fromBase64'],[Uint8Array.prototype,'toBase64']]){
      const prior=Object.getOwnPropertyDescriptor(obj,key);if(!prior)continue;
      Object.defineProperty(obj,key,{...prior,value:undefined});t.after(()=>Object.defineProperty(obj,key,prior));
    }
  }
  const buf=Uint8Array.from({length:260},(_,i)=>i);
  for(const n of [0,1,2,3,255,256]){
    const view=buf.subarray(1,1+n),encoded=encode(view);assert.equal(encoded,Buffer.from(view).toString('base64'));assert.deepEqual(decode(encoded),view);
  }
});
