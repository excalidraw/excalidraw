"""Review the exact built package, including generated files, and save a private byte manifest."""
import argparse,hashlib,json,re,sys
from pathlib import Path
from html.parser import HTMLParser
p=argparse.ArgumentParser();p.add_argument('package',type=Path);p.add_argument('manifest',type=Path);p.add_argument('--forbid',action='append',default=[],help='Additional private string that must not appear in deployed text');a=p.parse_args();root=a.package.resolve(strict=True);repo=Path(__file__).resolve().parents[2];src=repo/'holm';sha=lambda b:hashlib.sha256(b).hexdigest()
assert {x.name for x in root.iterdir()}=={'api','web','holm.json','holm.symbol.svg','holm.generated.json'}
assert {x.name for x in (root/'api').iterdir()}=={'main.js','relay.js','direct.js','contract.json'}
for name in ['holm.json','holm.symbol.svg','api/main.js','api/relay.js','api/direct.js','api/contract.json']:assert (root/name).read_bytes()==(src/name).read_bytes(),name
assert (root/'web/EXCALIDRAW-LICENSE.txt').read_bytes()==(repo/'LICENSE').read_bytes()
for name in ['THIRD-PARTY-NOTICES.txt','NOTICES.txt']:assert (root/'web'/name).stat().st_size>1000
# Authored tab icons must be the upstream bytes, not Holm's generated identity.
class TabIcons(HTMLParser):
 def __init__(self): super().__init__(); self.icons=[]
 def handle_starttag(self,tag,attrs):
  a=dict(attrs)
  if tag=='link' and 'icon' in a.get('rel','').split(): self.icons.append(a)
head=TabIcons();head.feed((root/'web/index.html').read_text());assert len(head.icons)==2
assert {a.get('sizes') for a in head.icons}=={'16x16','32x32'}
for link in head.icons:
 href=link['href'];assert link.get('type')=='image/png' and re.fullmatch(r'/assets/[\w.-]+\.png',href),href
 assert (root/'web'/href[1:]).read_bytes()==(repo/'public'/f"favicon-{link['sizes']}.png").read_bytes(),href
identity=json.loads((root/'holm.generated.json').read_bytes());assert identity['generator']['id']=='holm app identity generate'
for f,h in identity['outputs'].items():assert h=='sha256:'+sha((root/f).read_bytes()),f
hashes={};size=0
for f in root.rglob('*'):
 assert not f.is_symlink();r=f.relative_to(root);assert all(not s.startswith('.') and s not in ['node_modules','tests','coverage'] for s in r.parts)
 if not f.is_file():continue
 assert f.suffix not in ['.map','.env','.db','.pem','.key','.log','.ts','.tsx','.py','.tgz','.gz'];b=f.read_bytes();size+=len(b);hashes[r.as_posix()]=sha(b)
 if f.suffix in ['.html','.json','.js','.css','.txt']:
  assert not re.search(rb'-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|AIza[A-Za-z0-9_-]{35}|gh[pousr]_[A-Za-z0-9]{36}',b),str(r)
  assert all(value.encode() not in b for value in [str(Path.home())+'/', *a.forbid] if value),str(r)
assert len(hashes)<=10000 and size<=256*2**20 and max(f.stat().st_size for f in root.rglob('*') if f.is_file())<=64*2**20
manifest={'fileCount':len(hashes),'bytes':size,'hashes':dict(sorted(hashes.items()))};out=json.dumps(manifest,sort_keys=True,indent=2)+'\n';a.manifest.write_text(out);print(f'{len(hashes)} files, {size} bytes; manifest SHA-256 {sha(out.encode())}')
