// The narrow SDK boundary used by upstream data/firebase.ts; all crypto, restore and
// element reconciliation above this boundary stay upstream. No Firebase dependency here.
import {checked,request,encode,decode} from './transport.js';
export const initializeApp=()=>({}),getFirestore=()=>({}),getStorage=()=>({});
export const doc=(_db,_collection,id)=>id;
export const Bytes={fromUint8Array:b=>({toUint8Array:()=>b})};
export async function getDoc(id){
 const value=await (await checked(id,'scene')).json();
 return {revision:value.revision,exists:()=>typeof value.ciphertext==='string',data:()=>({sceneVersion:value.sceneVersion,iv:Bytes.fromUint8Array(decode(value.iv)),ciphertext:Bytes.fromUint8Array(decode(value.ciphertext))})};
}
export async function runTransaction(_db,fn){
 for(let attempt=0;attempt<4;attempt++){
  let revision,ref,update;
  const set=(id,v)=>{if(id!==ref)throw Error('Unexpected scene reference');update=v;};
  const result=await fn({get:async id=>{ref=id;const doc=await getDoc(id);revision=doc.revision;return doc;},set,update:set});
  if(!update)return result;
  const r=await request(ref,'save',{revision,sceneVersion:update.sceneVersion,iv:encode(update.iv.toUint8Array()),ciphertext:encode(update.ciphertext.toUint8Array())});
  if(r.ok)return result;if(r.status!==409)throw Error(`Snapshot not saved (${r.status}).`);
 }
 throw Error('Board changed during save; retry required.');
}
export const ref=(_s,path)=>path;
export async function uploadBytes(path,data){const m=/^\/?files\/rooms\/([\w-]+)\/([\w-]{1,80})$/.exec(path);if(!m)throw Error('Unsupported file destination.');await checked(m[1],`upload/${m[2]}`,data);}
