import test from 'node:test';
import assert from 'node:assert/strict';
import {createCheckpointQueue} from '../client/checkpointQueue.js';
const turn=()=>new Promise(ok=>setImmediate(ok));
function clock(t){t.mock.timers.enable({apis:['Date','setTimeout'],now:100});return async ms=>{t.mock.timers.tick(ms);await turn();};}
test('continuous local edits checkpoint periodically and again after pen-up; passive peers wait',async t=>{
  const advance=clock(t),writes=[],fallback=[];
  const writer=createCheckpointQueue(()=>writes.push(Date.now()),()=>0),peer=createCheckpointQueue(()=>fallback.push(Date.now()),()=>0);
  for(let i=0;i<30;i++){writer.request();peer.request(true);await advance(100);}
  assert.equal(writes.length,1);assert.equal(fallback.length,0);
  await advance(450);assert.equal(writes.length,2);await advance(2000);assert.equal(fallback.length,1);
});
test('a temporary busy result retries after pen-up with the latest scene, never overlapping saves',async t=>{
  const advance=clock(t);let value=1,release;const writes=[];
  const q=createCheckpointQueue(async retry=>{writes.push([value,retry]);if(writes.length===1){await new Promise(ok=>release=ok);return 'busy';}},()=>0);
  q.request();await advance(450);value++;q.request();await advance(3000);assert.equal(writes.length,1);
  release();await turn();await advance(1999);assert.equal(writes.length,1);await advance(1);
  assert.deepEqual(writes,[[1,false],[2,true]]);await advance(10000);assert.equal(writes.length,2);
});
test('persistent busy result stops autonomous retry; leaving cancels pending recovery',async t=>{
  const advance=clock(t),attempts=[];const q=createCheckpointQueue(retry=>{attempts.push(retry);return 'busy';},()=>0);
  q.request();await advance(450);await advance(2000);await advance(30000);assert.deepEqual(attempts,[false,true]);
  q.request();q.close();await advance(5000);assert.equal(attempts.length,2);
});
