// Opt-in path: broadcast committed, undirected ciphertext only within two-peer rooms.
// a two-peer room. HTTP remains authoritative and is the fallback for larger frames.
const hex = b => Array.from(new Uint8Array(b), x => x.toString(16).padStart(2,'0')).join('');
const digest = s => crypto.subtle.digest('SHA-256',new TextEncoder().encode(s));
export async function fastPath(h,proof,id,actor,input,status,result){
  if(status!==200 || input.leave || input.directProbe!==true)return {};
  const material = async peer => {
    const base = `holm-direct-v1:${id}:${peer}:${proof}`;
    return {channel:hex(await digest('channel:'+base)).slice(0,48),key:hex(await digest('key:'+base))};
  };
  const subscription=await material(actor);
  const events=input.events || [];
  if(result.peers.length===2 && events.length && !events.some(e=>e.to)) {
    const batch=JSON.stringify({first:result.cursor-events.length+1,last:result.cursor,events:events.map(({c,iv})=>({c,iv}))});
    if(batch.length<=4096){
      const recipient=result.peers.find(p=>p.id!==actor);
      if(recipient)try{
        const {channel,key}=await material(recipient.id);
        const aes=await crypto.subtle.importKey('raw',Uint8Array.from(key.match(/../g),x=>parseInt(x,16)),{name:'AES-GCM'},false,['encrypt']);
        const iv=crypto.getRandomValues(new Uint8Array(12));
        const ct=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:new TextEncoder().encode(channel)},aes,new TextEncoder().encode(batch));
        h.realtime.broadcast(channel,{v:1,iv:hex(iv),ct:hex(ct)});
      }catch{ /* Never turn a committed exchange into a failed write. */ }
    }
  }
  return {direct:subscription};
}
