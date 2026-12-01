#!/usr/bin/env python3
"""Explicit operator-run real-browser journey; synthetic scene and a bounded room on a test origin. No keys in evidence."""
import sys,base64,json,time,struct,zlib,hashlib,re
from collections import Counter
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright
origin=sys.argv[1].rstrip('/'); out=Path(sys.argv[2]);out.mkdir(mode=0o700,exist_ok=False)
u=urlsplit(origin);assert not u.path and not u.username and not u.query and not u.fragment and (u.scheme=='https' or u.hostname.endswith('.holm.localhost'))
w,h=64,48;rgba=bytes(c for y in range(h) for x in range(w) for c in [(252,42,64,255),(14,202,255,255),(255,205,0,255),(74,29,200,255)][2*(y>=24)+(x>=32)])
def chunk(t,b):return struct.pack('>I',len(b))+t+b+struct.pack('>I',zlib.crc32(t+b))
png=b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',w,h,8,6,0,0,0))+chunk(b'IDAT',zlib.compress(b''.join(b'\0'+rgba[i*w*4:(i+1)*w*4] for i in range(h))))+chunk(b'IEND',b'')
result={'passed':[],'statuses':Counter(),'blockedHosts':Counter(),'scriptErrors':[]};state={'drop':False,'key':'','cap':'','leaked':False};stage='boot'; marker=hashlib.sha256(rgba).hexdigest()
def ok(s):result['passed'].append(s);print('PASS',s,flush=True)
def context(browser,label,size=(1280,800)):
 c=browser.new_context(viewport={'width':size[0],'height':size[1]},color_scheme='light',locale='en-US',permissions=['clipboard-read','clipboard-write'],service_workers='block',accept_downloads=True);c.add_init_script('delete window.showOpenFilePicker;delete window.showSaveFilePicker;delete window.showDirectoryPicker;');p=c.new_page();p.set_default_timeout(16000)
 def route(r):
  url=r.request.url
  if url.startswith(('blob:','data:')):return r.continue_()
  if not url.startswith(origin+'/'):result['blockedHosts'][urlsplit(url).hostname]+=1;return r.abort()
  if state['key'] and (state['key'] in url.split('#')[0] or state['cap'] in url.split('#')[0] or (r.request.post_data_buffer and state['key'].encode() in r.request.post_data_buffer)):state['leaked']=True
  if label=='B' and state['drop'] and '/api/v1/' in url:return r.abort('internetdisconnected')
  return r.continue_()
 c.route('**/*',route);p.on('pageerror',lambda e:result['scriptErrors'].append(re.sub(r'[\w-]{20,}','…',str(e))[:160]));p.on('response',lambda r:result['statuses'].update([f'{r.status} '+('API' if '/api/' in r.url else 'asset')]));return c,p

def ready(p,url):p.goto(url,wait_until='domcontentloaded');p.get_by_role('button',name='Holm account').wait_for(timeout=40000)
def presence(p,n):expect(p.locator('.CollabButton-collaborators')).to_have_text(str(n),timeout=28000)
def draw(p,tool,start,end):p.bring_to_front();p.get_by_test_id('toolbar-'+tool).click();p.mouse.move(*start);p.mouse.down();p.mouse.move(*end,steps=5);p.mouse.up();p.keyboard.press('Escape')
def exported(p):
 p.bring_to_front();p.keyboard.press('Escape')
 with p.expect_download(timeout=7000) as ev:p.keyboard.press('Control+Shift+s')
 f=ev.value;return json.loads(Path(f.path()).read_bytes())
def scene(p,types,timeout=22):
 end=time.monotonic()+timeout
 while time.monotonic()<end:
  d=exported(p);es=[e for e in d['elements'] if not e['isDeleted']];k=sorted(e['type'] for e in es)
  if k==sorted(types) and ('image' not in k or d.get('files')):return d
  p.wait_for_timeout(380)
 raise AssertionError('scene did not converge: '+','.join(k))
def geom(d):return sorted((e['id'],e['type'],e['x'],e['y'],e['width'],e['height']) for e in d['elements'] if not e['isDeleted'])
def pixels(p,d):
 i=next(e for e in d['elements'] if e['type']=='image' and not e['isDeleted']);url=d['files'][i['fileId']]['dataURL'];return p.evaluate('''async u=>{const im=new Image();im.src=u;await im.decode();const c=document.createElement('canvas');c.width=im.width;c.height=im.height;const g=c.getContext('2d');g.drawImage(im,0,0);return [...new Uint8Array(await crypto.subtle.digest('SHA-256',g.getImageData(0,0,c.width,c.height).data))].map(b=>b.toString(16).padStart(2,'0')).join('')}''',url)
def shot(p,name):assert not p.locator('.ShareDialog__active__linkRow').count();p.screenshot(path=out/(name+'.png'))

def run(browser):
 global stage
 ca,a=context(browser,'A');ready(a,origin+'/');shot(a,'desktop');a.get_by_role('button',name='Holm account').click();login=a.get_by_role('link',name='Sign in',exact=True);login.wait_for();assert urlsplit(login.get_attribute('href')).path=='/auth/login';a.keyboard.press('Escape');ok('Guest account menu and hosted sign-in URL');
 stage='mobile layout';cm,m=context(browser,'mobile',(375,812));ready(m,origin+'/');m.get_by_role('button',name='Holm account').click();m.get_by_role('link',name='Sign in',exact=True).wait_for();shot(m,'phone-account');cm.close()
 stage='create';a.get_by_role('button',name=re.compile('Live collaboration')).first.click();a.get_by_role('button',name='Start session').click();a.locator('.ShareDialog__active__linkRow input').wait_for();invite=a.locator('.ShareDialog__active__linkRow input').input_value();ref,key=urlsplit(invite).fragment[5:].split(',');rid,cap=ref.rsplit('_',1);state.update(cap=cap,key=key);assert invite.startswith(origin+'/#room=');a.locator('.Modal__background').last.click(position={'x':10,'y':10});presence(a,1)
 stage='join';cb,b=context(browser,'B');ready(b,invite);presence(a,2);presence(b,2);ok('Two signed-out participants in a room');stage='draw';draw(a,'rectangle',(465,310),(690,470));s=scene(b,['rectangle']);assert geom(scene(a,['rectangle']))==geom(s);ok('A rectangle delivered to B, verified from native file export')
 stage='paste';b.bring_to_front();b.mouse.click(760,455);b.evaluate('''async src=>{const blob=new Blob([Uint8Array.from(atob(src),c=>c.charCodeAt(0))],{type:'image/png'});await navigator.clipboard.write([new ClipboardItem({'image/png':blob})])}''',base64.b64encode(png).decode());b.keyboard.press('Control+v');types=['rectangle','image'];ds=scene(a,types);assert pixels(a,ds)==marker;ok('B image delivered to A, all decoded pixels match');shot(a,'shared')
 stage='interruption';state['drop']=True;presence(a,1);draw(a,'diamond',(830,245),(925,345));assert geom(scene(b,types))==geom(ds);state['drop']=False;presence(a,2);types.append('diamond');assert geom(scene(b,types))==geom(scene(a,types));ok('B reconnect caught up edit missed during transport interruption')
 stage='cold restore';cb.close();presence(a,1);draw(a,'ellipse',(415,500),(560,615));types.append('ellipse');end=scene(a,types);a.wait_for_timeout(2400);ca.close();cc,c=context(browser,'cold');ready(c,invite);presence(c,1);reopened=scene(c,types);assert geom(reopened)==geom(end) and pixels(c,reopened)==marker;shot(c,'cold');ok('First participant in an empty room restored all four elements and exact image')
 stage='uninvited';cx,x=context(browser,'outsider');ready(x,origin+'/');file=next(iter(reopened['files']));codes=x.evaluate('''async ([id,f])=>Promise.all(['scene','save','exchange','file/'+f,'upload/'+f].map(async op=>(await fetch('/api/v1/'+id+'/'+op,{method:'POST',headers:{'X-Board-Capability':'0'.repeat(64),'Content-Type':'application/json'},body:'{}'})).status))''',[rid,file]);assert codes==[404]*5,codes;ok('Uninvited guest with public room ID denied all five endpoints');assert not state['leaked'];ok('No observed API body or request URL carried the drawing key');cc.close();cx.close()

def verify_links(browser):
 global stage
 stage='publish read-only snapshot';ca,a=context(browser,'snapshot');ready(a,origin+'/');draw(a,'rectangle',(420,290),(610,430));a.mouse.click(745,460)
 a.evaluate('''async s=>{const blob=new Blob([Uint8Array.from(atob(s),c=>c.charCodeAt(0))],{type:'image/png'});await navigator.clipboard.write([new ClipboardItem({'image/png':blob})])}''',base64.b64encode(png).decode());a.keyboard.press('Control+v');expected=scene(a,['rectangle','image']);a.locator('button.collab-button').click();a.get_by_role('button',name='Export to Link').click();field=a.locator('.ShareableLinkDialog__linkRow input');field.wait_for();link=field.input_value();assert link.startswith(origin+'/#json=');ref,key=urlsplit(link).fragment[5:].split(',');rid,cap=ref.rsplit('_',1);state.update(cap=cap,key=key);ca.close()
 stage='recover read-only snapshot';cb,b=context(browser,'snapshot-reader');ready(b,link);loaded=scene(b,['rectangle','image']);assert geom(loaded)==geom(expected) and pixels(b,loaded)==marker;ok('Read-only share link reopened with identical geometry and PNG pixels')
 file=next(iter(loaded['files']));codes=b.evaluate('''async ([id,cap,f])=>Promise.all(['save','upload/'+f,'exchange'].map(async op=>(await fetch('/api/v1/'+id+'/'+op,{method:'POST',headers:{'Content-Type':'application/json','X-Board-Capability':cap},body:'{}'})).status))''',[rid,cap,file]);assert codes==[404]*3;assert not state['leaked'];ok('Reader cannot write, upload or join relay');cb.close()

def verify_room_exit(browser):
 """Real editor/room APIs; only A's Holm account and logout response are fixtures."""
 global stage
 stage='sign-out setup';ca,a=context(browser,'member');cb,b=context(browser,'peer')
 member={'member':True,'displayName':'Member Finch','picture':None,'account':'/auth/account','logout':'/auth/logout'}
 posts=[];confirmations=[];accept_loss=[False];hold=[False];pending=[];exchanges=[]
 def logout(r):
  posts.append(r.request.method)
  if len(posts)==1:return r.fulfill(status=503,json={})
  member.clear();member.update(member=False,login='/auth/login');return r.fulfill(json={})
 def on_dialog(d):
  assert d.type=='confirm' and 'still syncing' in d.message
  confirmations.append(accept_loss[0]);d.accept() if accept_loss[0] else d.dismiss()
 def save_route(r):
  if hold[0]:pending.append(r)
  else:r.continue_()
 ca.route(origin+'/api/session',lambda r:r.fulfill(json=member,headers={'Cache-Control':'no-store'}));ca.route(origin+'/auth/logout',logout);ca.route('**/api/v1/*/save',save_route);a.on('dialog',on_dialog)
 a.on('request',lambda r:exchanges.append(1) if r.url.endswith('/exchange') and not r.post_data_json.get('leave') else None)
 ready(a,origin+'/');draw(a,'ellipse',(425,310),(555,435));draft=geom(scene(a,['ellipse']))
 deadline=time.monotonic()+12
 while not a.evaluate("() => JSON.parse(localStorage.getItem('excalidraw')||'[]').some(e=>e.type==='ellipse')"):
  if time.monotonic()>=deadline: raise AssertionError('Local draft did not persist before the room invite')
  a.wait_for_timeout(100)
 ready(b,origin+'/');b.locator('.collab-button').click();b.get_by_role('button',name='Start session',exact=True).click();invite=b.locator('.ShareDialog__active__linkRow input').input_value();ref,state['key']=urlsplit(invite).fragment[5:].split(',');state['cap']=ref.rsplit('_',1)[1];b.locator('.Modal__background').last.click(position={'x':10,'y':10});presence(b,1);draw(b,'rectangle',(440,310),(650,448))
 ready(a,invite);a.get_by_role('dialog',name='Choose your room name').get_by_role('button',name='Join room').click();presence(b,2);scene(a,['rectangle']);a.evaluate("sessionStorage.setItem('holm-auth-return', JSON.stringify([Date.now(),location.hash]))")
 stage='pending edits';hold[0]=True;draw(a,'diamond',(730,360),(820,480));a.get_by_role('button',name='Holm account').click();signout=a.get_by_role('button',name='Sign out',exact=True);signout.click();assert confirmations==[False] and not posts and a.url==invite;ok('Unsynced edits: cancel keeps the account and room, no logout POST')
 stage='logout failure';accept_loss[0]=True;signout.click();a.get_by_role('status').filter(has_text='Sign out failed').wait_for();assert posts==['POST'] and a.url==invite and a.evaluate("sessionStorage.getItem('holm-auth-return')!==null");presence(b,2);ok('Failed logout did not disconnect, clear the invite or alter the draft')
 hold[0]=False
 for r in pending:r.continue_()
 room=geom(scene(b,['rectangle','diamond']));stage='logout success'
 with a.expect_response(lambda r:r.request.is_navigation_request() and r.url==origin+'/'), a.expect_event('domcontentloaded'):
  signout.click()
 a.get_by_role('button',name='Holm account').wait_for()
 assert posts==['POST','POST'] and a.url==origin+'/' and a.evaluate("sessionStorage.getItem('holm-auth-return')===null");count=len(exchanges);presence(b,1)
 assert geom(scene(a,['ellipse']))==draft and not a.locator('.CollabButton-collaborators').count();ok('Successful logout left only this tab, removed invite and restored the original local drawing')
 stage='remaining peer edits';draw(b,'ellipse',(820,495),(910,600));remaining=geom(scene(b,['rectangle','diamond','ellipse']));assert all(item in remaining for item in room)
 stage='guest reload';a.reload(wait_until='networkidle');a.get_by_test_id('toolbar-selection').wait_for();assert a.url==origin+'/' and geom(scene(a,['ellipse']))==draft and len(exchanges)==count;assert not state['leaked'];ok('Other peer kept editing; signed-out tab did not poll or rejoin after reload');ca.close();cb.close()

def verify_account_fixture(browser):
 global stage
 stage='account UI fixture';c,p=context(browser,'account-ui');session={'member':True,'picture':'/favicon.png','account':'/auth/account','logout':'/auth/logout'};logout=[]
 c.route(origin+'/api/session',lambda r:r.fulfill(json=session,headers={'Cache-Control':'no-store'}));
 def signout(r):
  logout.append(r.request.method);assert r.request.headers.get('accept')=='application/json'
  if len(logout)==1:return r.fulfill(status=503,json={})
  session.clear();session.update(member=False,login='/auth/login');return r.fulfill(json={})
 c.route(origin+'/auth/logout',signout);ready(p,origin+'/');toggle=p.get_by_role('button',name='Holm account');toggle.click();assert p.get_by_role('link',name='Account',exact=True).get_attribute('href')==origin+'/auth/account';p.get_by_role('button',name='Sign out').click();p.get_by_role('status').filter(has_text='Sign out failed').wait_for();p.get_by_role('button',name='Sign out').click();p.wait_for_load_state('domcontentloaded');toggle.wait_for();toggle.click();p.get_by_role('link',name='Sign in',exact=True).wait_for();assert logout==['POST','POST'];p.keyboard.press('Escape');assert toggle.evaluate('(e)=>document.activeElement===e');ok('Fixture only: member Account link, failed then successful POST logout, guest state and keyboard focus return');c.close()

with sync_playwright() as pw:
 browser=pw.chromium.launch();result['chromium']=browser.version
 try:
  if '--signout' in sys.argv[3:]: verify_room_exit(browser)
  elif '--links' in sys.argv[3:]: verify_links(browser);verify_account_fixture(browser)
  else: run(browser)
  assert not result['scriptErrors'] and not result['blockedHosts'];result['ok']=True
 except Exception as e:
  err=str(e);err=re.sub(r'#(?:room|json)=[^\s\"\']+','#[invite redacted]',err)
  for secret in (state['cap'],state['key']):
   if secret:err=err.replace(secret,'[redacted]')
  result.update(ok=False,stage=stage,error=err[:600]);print('FAIL',stage,err[:250]);sys.exit(1)
 finally:(out/'results.json').write_text(json.dumps(result,indent=2)+'\n');browser.close()
