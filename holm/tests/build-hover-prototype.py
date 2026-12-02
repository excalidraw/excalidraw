"""Package the hover trial at /hover-test while preserving all generation-18 routes."""
from pathlib import Path
import sys, shutil, tempfile, hashlib, base64, json

source = Path(sys.argv[1])
sha=lambda blob:hashlib.sha256(blob).hexdigest()[:12]
entry = Path('web/assets/holm-direct-fa958f362460.js')
assert (source/entry).is_file(), 'Expected the generation-18 direct-push transport'
out = Path(tempfile.mkdtemp(prefix='holm-hover-curve.'))/'pkg'
shutil.copytree(source, out)
p = out/entry
s = p.read_text()
for old,new in [
    ('const ACTIVE_MIN_REST=16;', "import {HoverPath} from './hover-path.js';\nconst ACTIVE_MIN_REST=16;"),
    ("if(DIRECT)this.delivery=new OrderedDelivery(m=>this.fire('client-broadcast',decode(m.c).buffer,decode(m.iv)));", "this.hover=new HoverPath();if(DIRECT)this.delivery=new OrderedDelivery(m=>this.hover.show(m,e=>this.fire('client-broadcast',decode(e.c).buffer,decode(e.iv))));"),
    ('this.lastPointerSeq=seq;this.pointer=event;', 'this.lastPointerSeq=seq;this.pointer=event;this.hover.remember(event);'),
    ('sentPointer=this.pointer;batch.push(sentPointer);size+=sentPointer.c.length;this.pointer=null;', 'sentPointer=this.pointer;this.pointer=null;const packet=await this.hover.packet(sentPointer);if(this.closed)return;const outgoing=size+packet.c.length<300000?packet:sentPointer;batch.push(outgoing);size+=outgoing.c.length;'),
    ('close(){this.closed=true;', 'close(){this.closed=true;this.hover.close();'),
]:
    assert s.count(old)==1,old
    s=s.replace(old,new)
helper=Path(__file__).with_name('hover-path-prototype.mjs').read_text().replace("'./transport.js'","'./transport-BmTMh7Lw.js'").encode()
helpername='hover-path-'+sha(helper)+'.js'
(p.parent/helpername).write_bytes(helper)
assert s.count("['/direct-test','/direct-test.html']")==1
s=s.replace("['/direct-test','/direct-test.html']","['/hover-test','/hover-test.html']").replace("'./hover-path.js'",repr('./'+helpername)).encode()
name='holm-hover-'+sha(s)+'.js';(p.parent/name).write_bytes(s)
web=out/'web';html=(web/'direct-test.html').read_text()
old=json.dumps({'imports':{'/assets/holm-wake-894e03b765c6.js':'/assets/'+entry.name}},separators=(',',':'))
new=old.replace(entry.name,name);assert html.count(old)==1
(web/'hover-test.html').write_text(html.replace(old,new))
f=out/'holm.json';policy=f.read_text();oldhash=base64.b64encode(hashlib.sha256(old.encode()).digest()).decode();newhash=base64.b64encode(hashlib.sha256(new.encode()).digest()).decode();key="'sha256-"+oldhash+"'";assert policy.count(key)==1
f.write_text(policy.replace(key,key+" 'sha256-"+newhash+"'"))
print(out)
