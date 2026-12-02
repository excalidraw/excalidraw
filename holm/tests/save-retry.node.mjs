import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Bytes,runTransaction} from '../client/storage.js';

const ref=`test_${'1'.repeat(64)}`, bytes=Bytes.fromUint8Array(new Uint8Array(12));
const save=(tx)=>tx.get(ref).then(doc=>{
  tx.set(ref,{sceneVersion:7,iv:bytes,ciphertext:bytes});
  return doc.revision;
});

test('busy storage retries the entire scene transaction against the latest revision',async t=>{
  const revisions=[];let reads=0;
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    if(url.endsWith('/scene'))return ++reads===1 ? new Response(null,{status:503}) : Response.json({revision:reads});
    revisions.push(JSON.parse(init.body).revision);
    return new Response(null,{status:revisions.length===1?503:200});
  });
  assert.equal(await runTransaction({},save),3);
  assert.deepEqual(revisions,[2,3]);
});
test('an ambiguous gateway error after commit re-reads the saved scene instead of writing it twice',async t=>{
  let row={revision:0},reads=0,writes=0;
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    if(url.endsWith('/scene')){reads++;return Response.json(row);}
    writes++;row={...JSON.parse(init.body),revision:1};
    return new Response(null,{status:502});
  });
  const version=await runTransaction({},async tx=>{
    const scene=await tx.get(ref);
    if(scene.exists())return scene.data().sceneVersion;
    tx.set(ref,{sceneVersion:7,iv:bytes,ciphertext:bytes});return 7;
  });
  assert.deepEqual({version,reads,writes},{version:7,reads:2,writes:1});
});

test('recovers from a transient scene read and a failed snapshot write before acknowledging',async t=>{
  let reads=0;const writes=[];
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    if(url.endsWith('/scene'))return ++reads===1?new Response(null,{status:504}):Response.json({revision:reads});
    writes.push(JSON.parse(init.body).revision);
    return writes.length===1?new Response(null,{status:500}):Response.json({revision:reads+1});
  });
  assert.equal(await runTransaction({},save),3);
  assert.deepEqual(writes,[2,3]);
});
for (const [status,expected] of [[413,1],[403,1],[404,1],[409,1],[500,4],[503,4]]) {
  test(`HTTP ${status} does not acknowledge the save (${expected} attempts)`,async t=>{
    let writes=0;
    t.mock.method(globalThis,'fetch',async url=>{
      if(url.endsWith('/scene'))return Response.json({revision:0});
      writes++;return new Response(null,{status});
    });
    await assert.rejects(runTransaction({},save),err=>err.status===status);
    assert.equal(writes,expected);
  });
}
