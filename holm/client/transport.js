// An invite encodes a public board ID and a separate high-entropy access capability.
// Only the ID enters an HTTP path. The second fragment component is Excalidraw's AES key.
export const token = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), x=>x.toString(16).padStart(2,'0')).join('');
const proof = async s => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('holm-board-v1:'+s))),x=>x.toString(16).padStart(2,'0')).join('');
// Use native codecs on modern browsers: cursor traffic and encrypted scene
// checkpoints shouldn't allocate a JS string/array element for every byte.
export function encode(bytes){
  if(typeof bytes.toBase64==='function')return bytes.toBase64();
  let str='';for(let i=0;i<bytes.length;i+=8192)str+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(str);
}
export function decode(value){
  if(typeof Uint8Array.fromBase64==='function')return Uint8Array.fromBase64(value);
  const str=atob(value),out=new Uint8Array(str.length);
  for(let i=0;i<str.length;i++)out[i]=str.charCodeAt(i);
  return out;
}
export async function allocate(kind='room'){
  const read=token(),write=kind==='room'?read:token();
  const response=await fetch('/api/room.create',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':crypto.randomUUID()},body:JSON.stringify({kind,reader:await proof(read),writer:await proof(write)}),signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw Error(`Room creation refused (${response.status}). Please try again later.`);
  const {id}=await response.json();if(!id||!/^[-\w]{1,128}$/.test(id))throw Error('This installation has reached its board limit.');
  return {reader:`${id}_${read}`,writer:`${id}_${write}`};
}
export async function request(ref,action,data,options={}){
  const m=/^([\w-]{1,128})_([a-f0-9]{64})$/.exec(ref);if(!m)throw Error('This invite does not belong to this installation.');
  const binary=data instanceof Uint8Array || data instanceof ArrayBuffer || data instanceof Blob;
  return fetch(`/api/v1/${m[1]}/${action}`,{method:'POST',cache:'no-store',headers:{'X-Board-Capability':m[2],'Content-Type':binary?'application/octet-stream':'application/json'},body:binary?data:JSON.stringify(data??{}),signal:AbortSignal.timeout(10000),...options});
}
export async function checked(ref,action,data){const r=await request(ref,action,data);if(!r.ok)throw Object.assign(Error(`Board operation refused (${r.status}).`),{status:r.status});return r;}
export async function readFile(prefix,file){const ref=prefix.split('/').filter(Boolean).pop();return request(ref,`file/${encodeURIComponent(file)}`);}
export async function exportSnapshot(payload,files){
 const {reader,writer}=await allocate('share');
 for(const {id,buffer} of files)await checked(writer,`upload/${encodeURIComponent(id)}`,buffer);
 // payload already contains the upstream encrypted/deflated share envelope, including its IV.
 await checked(writer,'save',{revision:0,sceneVersion:0,iv:'AAAAAAAAAAAAAAAA',ciphertext:encode(new Uint8Array(payload))});
 return reader;
}
export async function importSnapshot(ref){const {ciphertext}=await (await checked(ref,'scene')).json();if(!ciphertext)throw Error('Shared snapshot is unavailable.');return new Response(decode(ciphertext));}
