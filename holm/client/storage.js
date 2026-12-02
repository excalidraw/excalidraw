// The narrow SDK boundary used by upstream data/firebase.ts; all crypto, restore and
// element reconciliation above this boundary stay upstream. No Firebase dependency here.
import {checked,request,encode,decode} from './transport.js';
export const initializeApp=()=>({}),getFirestore=()=>({}),getStorage=()=>({});
export const doc=(_db,_collection,id)=>id;
export const Bytes={fromUint8Array:b=>({toUint8Array:()=>b})};
function documentView(value){
 return {revision:value.revision,exists:()=>typeof value.ciphertext==='string',data:()=>({sceneVersion:value.sceneVersion,iv:Bytes.fromUint8Array(decode(value.iv)),ciphertext:Bytes.fromUint8Array(decode(value.ciphertext))})};
}
// A tab has one active room. Keep only the last acknowledged encrypted base,
// never a plaintext scene or an entry in browser storage. Explicit reads for
// join, reconnect and reconciliation always fetch the authoritative document.
let active;
export function openSceneCache(ref){
 const slot={ref,value:null};
 if(active)active.value=null;
 active=slot;
 return ()=>{slot.value=null;if(active===slot)active=undefined;};
}
export function observeSceneRevision(ref,revision){
 if(active?.ref===ref && active.value && revision>active.value.revision)active.value=null;
}
export async function getDoc(id){return documentView(await (await checked(id,'scene')).json());}
// A node or proxy may return a generic 5xx instead of the handler's 503.
// Treat its outcome as unknown; retry the scene transaction, never the POST alone.
const transientSnapshotStatus=status=>[500,502,503,504].includes(status);
export async function runTransaction(_db,fn){
 const slot=active;
 for(let attempt=0;attempt<4;attempt++){
  let revision,ref,update;
  const set=(id,v)=>{if(id!==ref)throw Error('Unexpected scene reference');update=v;};
  try {
    let usedCache=false;
    const result=await fn({get:async id=>{
      ref=id;
      usedCache=attempt===0 && !!slot && slot===active && slot.ref===id && !!slot.value;
      const doc=usedCache?documentView(slot.value):await getDoc(id);
      revision=doc.revision;return doc;
    },set,update:set});
    if(!update){
      // Read-only transactions have no conditional write to validate a cache hit.
      if(usedCache)continue;
      return result;
    }
    const wire={revision,sceneVersion:update.sceneVersion,iv:encode(update.iv.toUint8Array()),ciphertext:encode(update.ciphertext.toUint8Array())};
    const r=await request(ref,'save',wire);
    if(r.ok){
      if(slot && slot===active && slot.ref===ref){
        const ack=await r.json();
        if(ack.revision!==revision+1)throw Error('Snapshot acknowledgement did not match its revision.');
        if(slot===active && (!slot.value || slot.value.revision<ack.revision))slot.value={...wire,revision:ack.revision};
      }
      return result;
    }
    // A quota/policy refusal can also be a 409. Only a revision mismatch
    // means that re-reading and trying the same merge again can help.
    const retryable = transientSnapshotStatus(r.status) || (r.status === 409 && (await r.json().catch(()=>null))?.error === 'Scene revision changed');
    throw Object.assign(Error(`Snapshot not saved (${r.status}).`),{status:r.status,retryable});
  } catch(err) {
    if(slot && slot.ref===ref)slot.value=null;
    if(attempt===3 || !(err.retryable ?? transientSnapshotStatus(err.status)))throw err;
    // Re-read and reconcile the current encrypted scene on every retry;
    // never replay a stale write or mark it saved before acknowledgement.
    await new Promise(resolve=>setTimeout(resolve,150*2**attempt+Math.random()*100));
  }
 }
 throw Error('Board changed during save; retry required.');
}
export const ref=(_s,path)=>path;
export async function uploadBytes(path,data){const m=/^\/?files\/rooms\/([\w-]+)\/([\w-]{1,80})$/.exec(path);if(!m)throw Error('Unsupported file destination.');await checked(m[1],`upload/${m[2]}`,data);}
