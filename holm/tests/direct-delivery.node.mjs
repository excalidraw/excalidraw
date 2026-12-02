import {test} from 'node:test';
import assert from 'node:assert/strict';
import {OrderedDelivery} from '../client/direct.js';
test('ignore future and replayed pushes, serialize overlapping HTTP, skip filtered mailbox slots',async()=>{
  const seen=[],d=new OrderedDelivery(async e=>{await Promise.resolve();seen.push(e.n);});
  const push=n=>d.push({first:n,last:n,events:[{n}]});
  await push(3);await Promise.all([push(1),d.http([{n:1},{n:3}],3),push(3),push(4)]);
  await d.http([{n:1},{n:3}],3);await push(5);d.close();await push(6);
  assert.deepEqual(seen,[1,3,4,5]);
});
