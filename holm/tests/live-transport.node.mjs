import test from 'node:test';
import assert from 'node:assert/strict';
import connect from '../client/socket.js';

const turn = () => new Promise(resolve => setImmediate(resolve));
async function setup(t, doc) {
  t.mock.timers.enable({apis:['Date','setTimeout'],now:1000});
  const calls=[], replies=[];
  t.mock.method(globalThis,'fetch',async (_url,init)=>{
    calls.push(JSON.parse(init.body));
    return replies.length ? await replies.shift() : Response.json({self:'a',peers:[{id:'a'},{id:'b'}],events:[],cursor:1,revision:1});
  });
  const room=connect(null,{ownerDocument:doc});t.after(()=>room.close());room.emit('join-room',`test_${'f'.repeat(64)}`);
  async function advance(ms){t.mock.timers.tick(ms);await turn();}
  await advance(0);
  return {room,calls,replies,advance};
}
test('only a visible pair receiving events discounts the completed exchange time',async t=>{
  const doc=new EventTarget();doc.hidden=false;
  const {room,replies,calls,advance}=await setup(t,doc);
  let release;replies.push(new Promise(ok=>{release=ok;}));await advance(150);
  await advance(120);assert.equal(calls.length,2);
  release(Response.json({self:'a',peers:[{id:'a'},{id:'b'}],events:[{c:'AQ==',iv:'AAAAAAAAAAAAAAAA'}],cursor:2,revision:1}));await turn();
  await advance(15);assert.equal(calls.length,2);await advance(1);assert.equal(calls.length,3);
  assert.equal(room.receiveDelay(30),60);doc.hidden=true;assert.equal(room.receiveDelay(120),800);
  doc.hidden=false;await advance(1300);assert.equal(room.receiveDelay(120),150);
});
test('a visible pair flushes new pen and pointer samples after a slow exchange with a bounded rest',async t=>{
  const {room,calls,replies,advance}=await setup(t);
  let finish;replies.push(new Promise(ok=>{finish=ok;}));await advance(150);
  room.queueSceneUpdate([{id:'ink'}],async()=>room.emit('server-broadcast','board',Uint8Array.of(1),new Uint8Array(12)));
  room.emit('server-volatile-broadcast','board',Uint8Array.of(2),new Uint8Array(12),1);
  await advance(120);assert.equal(calls.length,2);
  finish(Response.json({self:'a',peers:[{id:'a'},{id:'b'}],events:[],cursor:1,revision:1}));await turn();
  await advance(15);assert.equal(calls.length,2);await advance(1);assert.equal(calls.length,3);
  assert.deepEqual(calls[2].events.map(e=>e.c),['AQ==','Ag==']);
});
test('fast idle receives are limited to visible pairs; hidden tabs, solo rooms and larger groups do not accelerate',async t=>{
  const doc=new EventTarget();doc.hidden=false;
  const {room,calls,replies,advance}=await setup(t,doc);
  await advance(149);assert.equal(calls.length,1);await advance(1);assert.equal(calls.length,2);
  doc.hidden=true;doc.dispatchEvent(new Event('visibilitychange'));
  await advance(150);assert.equal(calls.length,3);
  room.emit('server-volatile-broadcast','board',Uint8Array.of(1),new Uint8Array(12),1);
  await advance(799);assert.equal(calls.length,3);await advance(1);assert.equal(calls.length,4);
  doc.hidden=false;doc.dispatchEvent(new Event('visibilitychange'));
  const peers=ids=>Response.json({self:'a',peers:ids.map(id=>({id})),events:[],cursor:1,revision:1});
  replies.push(peers(['a','b','c']));await advance(150);assert.equal(calls.length,5);
  replies.push(peers(['a']));await advance(349);assert.equal(calls.length,5);await advance(1);assert.equal(calls.length,6);
  await advance(799);assert.equal(calls.length,6);await advance(1);assert.equal(calls.length,7);
});
test('a stroke wakes an idle poll, coalesces by element ID and never overlaps exchanges',async t=>{
  const {room,calls,replies,advance}=await setup(t);const batches=[];
  const send=async elements=>{batches.push(elements);room.emit('server-broadcast','board',new Uint8Array(2),new Uint8Array(12));};
  room.queueSceneUpdate([{id:'a',points:1},{id:'b',deleted:true}],send);
  for(let points=2;points<=40;points++)room.queueSceneUpdate([{id:'a',points}],send);
  let release;replies.push(new Promise(ok=>release=ok));await advance(50);
  assert.equal(calls.length,2);assert.deepEqual(batches,[[{id:'a',points:40},{id:'b',deleted:true}]]);
  assert.equal(calls[1].events.length,1);
  room.queueSceneUpdate([{id:'a',points:41}],send);await advance(800);assert.equal(calls.length,2);
  release(Response.json({self:'a',peers:[{id:'a'},{id:'b'}],events:[],cursor:2,revision:1}));await turn();await advance(50);
  assert.deepEqual(batches[1],[{id:'a',points:41}]);assert.equal(calls[2].cursor,2);
});
test('raw pointer movements coalesce before encryption without adding exchange requests',async t=>{
  const {room,calls,advance}=await setup(t);const encrypted=[];
  for(let n=0;n<30;n++)room.queuePointerUpdate(async()=>{encrypted.push(n);room.emit('server-volatile-broadcast','board',Uint8Array.of(n),new Uint8Array(12),n+1);});
  assert.deepEqual(encrypted,[]);await advance(50);
  assert.deepEqual(encrypted,[29]);assert.equal(calls.length,2);assert.equal(calls[1].events.length,1);
});
test('the final pointer survives late encryption and unrelated presence updates',async t=>{
  const {room,calls,advance}=await setup(t);
  const emit=(value,seq)=>room.emit('server-volatile-broadcast','board',Uint8Array.of(value),new Uint8Array(12),seq);
  emit(2,2);emit(3);emit(1,1);await advance(50);
  assert.deepEqual(calls.at(-1).events.map(e=>e.c),['Ag==','Aw==']);
  emit(1,1);await advance(90);assert.equal(calls.at(-1).events.length,0);
});
test('slow checkpoint reads do not block live ink; newer revision hints coalesce',async t=>{
  const {room,replies,advance}=await setup(t);const modes=[],ink=[];let finish;
  room.on('holm-reconcile',live=>{modes.push(live);return new Promise(ok=>{finish=ok;});});
  room.on('client-broadcast',()=>ink.push(true));
  const response=revision=>Response.json({self:'a',peers:[{id:'a'},{id:'b'}],events:[{c:'AQ==',iv:'AAAAAAAAAAAAAAAA'}],cursor:revision,revision});
  for(const revision of [2,3,4]){replies.push(response(revision));await advance(350);}
  assert.equal(ink.length,3);assert.deepEqual(modes,[true]);
  finish();await turn();replies.push(response(4));await advance(90);
  assert.deepEqual(modes,[true,true]);finish();await turn();
});
test('failed background read requires ordered recovery before advancing the cursor',async t=>{
  const {room,replies,advance}=await setup(t);const modes=[];let finish;
  room.on('holm-reconcile',live=>{modes.push(live);if(live)throw Error('unavailable');return new Promise(ok=>{finish=ok;});});
  const response=cursor=>Response.json({self:'a',peers:[{id:'a'},{id:'b'}],events:[],cursor,revision:2});
  replies.push(response(4));await advance(350);
  replies.push(response(5));await advance(350);
  assert.deepEqual(modes,[true,false]);assert.equal(room.cursor,4);
  finish();await turn();assert.equal(room.cursor,5);
});
test('drawing cannot bypass outage backoff; recovery reconciles before announcing live updates',async t=>{
  const doc=new EventTarget();doc.hidden=false;
  const {room,replies,calls,advance}=await setup(t,doc);const notices=[];
  room.on('holm-connection',up=>notices.push(up));room.on('holm-reconcile',()=>notices.push('reconcile'));
  replies.push(new Response(null,{status:503}),new Response(null,{status:503}));
  await advance(350);doc.dispatchEvent(new Event('visibilitychange'));room.queueSceneUpdate([{id:'a'}],async()=>{});await advance(50);assert.equal(calls.length,2);
  await advance(750);assert.deepEqual(notices,[false]);await advance(1600);assert.deepEqual(notices,[false,'reconcile',true]);
});
