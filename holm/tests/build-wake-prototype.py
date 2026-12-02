"""Build a disposable comparison from the generation-14 artifact. Never patches the input."""
import sys, shutil, tempfile
from pathlib import Path
src=Path(sys.argv[1]); out=Path(tempfile.mkdtemp(prefix='excalidraw-ws-wake.'))/'pkg'
sock='web/assets/holm-room-c1b0be331256.js'
assert (src/sock).is_file()
shutil.copytree(src,out)
def change(file,a,b):
    f=out/file;s=f.read_text();assert s.count(a)==1,a;f.write_text(s.replace(a,b))
shutil.copyfile(Path(__file__).with_name('realtime-wake-prototype.mjs'),out/'web/assets/wake-prototype.js')
change(sock,'const ACTIVE_MIN_REST=16;',"import {listenForWake} from './wake-prototype.js';\nconst ACTIVE_MIN_REST=16;")
change(sock,'observeSceneRevision(this.ref,data.revision);','''observeSceneRevision(this.ref,data.revision);
      if(data.wakeChannel && !this.wakeSocket && !this.closed){
        try{this.wakeSocket=listenForWake(data.wakeChannel,()=>{
          if(this.closed||this.failures||this.doc?.hidden)return;
          if(this.busy)this.wakePending=true;else this.schedule(ACTIVE_MIN_REST);
        });}catch{} // Poll never disabled. No reconnect storm on subscription denial.
      }''')
change(sock,'const pending=this.pendingElements','const woke=this.wakePending;this.wakePending=false;\n      const pending=this.pendingElements')
change(sock,'activePair && pending ?', 'activePair && woke ? ACTIVE_MIN_REST : activePair && pending ?')
change(sock,'close(){this.closed=true;', 'close(){this.closed=true;this.wakeSocket?.close();')
change('api/main.js',"const [status,result]=exchange(app.ds,board.liveId,actor,data);return json(status,{...result,self:actor,revision:board.revision||0});",'''const [status,result]=exchange(app.ds,board.liveId,actor,data);
    // Only authenticated room participants learn their own opaque wake channel.
    // A wake is not authority to read, write or join; never publish events, keys or IDs.
    let wakeChannel;
    if(status===200 && !data.leave){
      const channel=async peer=>(await hash('holm-wake-v1:'+proof+':'+id+':'+peer)).slice(0,48);
      wakeChannel=await channel(actor);
      if(data.events?.length && result.peers.length===2){
        const other=result.peers.find(p=>p.id!==actor);
        if(other)try{h.realtime.broadcast(await channel(other.id),{wake:true});}catch{} // Mailbox commit already succeeded.
      }
    }
    return json(status,{...result,self:actor,revision:board.revision||0,wakeChannel});''')
print(out)
