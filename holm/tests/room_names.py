"""Browser asset/name smoke for a local preview or an explicitly selected HTTPS deployment.
Sessions, room calls and logout are intercepted; this is not a real provider login.
"""
import argparse
import hashlib
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--origin', default='http://127.0.0.1:8421')
origin = parser.parse_args().origin.rstrip('/')
u = urlsplit(origin)
assert origin == 'http://127.0.0.1:8421' or (u.scheme == 'https' and u.hostname and not u.username and not u.password and not u.path and not u.query and not u.fragment)
public = Path(__file__).resolve().parents[2] / 'public'
member = ['Casey Example']
counts = {'create': 0, 'exchange': 0}
frames = []


def fixture(route):
    path = urlsplit(route.request.url).path
    if path == '/api/session':
        data = ({'member': True, 'displayName': member[0], 'picture': None,
                 'account': '/auth/account', 'logout': '/auth/logout'} if member[0] is not None
                else {'member': False, 'login': '/auth/login'})
    elif path == '/auth/logout':
        assert route.request.method == 'POST'
        member[0] = None
        data = {}
    elif path == '/api/room.create':
        counts['create'] += 1
        data = {'id': 'test-board'}
    elif path.endswith('/exchange'):
        counts['exchange'] += 1
        frames.extend(route.request.post_data_json.get('events', []))
        data = {'self': '1'*32, 'peers': [{'id': '1'*32, 'following': None}],
                'cursor': 0, 'revision': 0, 'events': [], 'gap': False}
    elif path.endswith('/scene'):
        data = {'revision': 0}
    elif path.endswith('/save'):
        data = {'revision': 1}
    else:
        return route.abort()
    route.fulfill(json=data, headers={'Cache-Control': 'no-store'})


def alias(page):
    return page.evaluate("JSON.parse(localStorage.getItem('excalidraw-collab'))?.username")


def presence_name(page, expected):
    frames.clear()
    page.get_by_test_id('toolbar-rectangle').wait_for()
    for attempt in range(35):
        page.mouse.move(530 + attempt, 385)
        page.wait_for_timeout(200)
        if frames:
            names = page.evaluate('''async events => {
              const key = await crypto.subtle.importKey('jwk', {kty:'oct', alg:'A128GCM', k:location.hash.split(',')[1]}, 'AES-GCM', false, ['decrypt']);
              const dec = x => Uint8Array.from(atob(x), c => c.charCodeAt(0));
              return Promise.all(events.map(async e => {
                const b = await crypto.subtle.decrypt({name:'AES-GCM',iv:dec(e.iv)}, key, dec(e.c));
                return JSON.parse(new TextDecoder().decode(b)).payload.username ?? null;
              }));
            }''', frames[:])
            assert all(n in [None, expected] for n in names)
            if expected in names:
                return
    raise AssertionError('Expected the confirmed room label in encrypted presence')


with sync_playwright() as pw:
    browser = pw.chromium.launch()
    c = browser.new_context(viewport={'width': 1280, 'height': 800}, service_workers='block')
    c.route('**/*', lambda r: r.continue_() if r.request.method == 'GET' and r.request.url.startswith((origin+'/', 'data:', 'blob:')) else r.abort())
    c.route(origin+'/api/**', fixture)
    c.route(origin+'/auth/logout', fixture)
    p = c.new_page(); p.goto(origin+'/'); p.locator('.collab-button').wait_for()
    icons = p.locator('head link[rel="icon"]').evaluate_all('''async links => Promise.all(links.map(async l=>{
      const blob=await (await fetch(l.href)).blob(), bitmap=await createImageBitmap(blob);
      const digest=await crypto.subtle.digest('SHA-256',await blob.arrayBuffer());
      return [bitmap.width,bitmap.height,l.type,new URL(l.href).origin,[...new Uint8Array(digest)].map(n=>n.toString(16).padStart(2,'0')).join('')];
    }))''')
    assert sorted(icons) == [[n,n,'image/png',origin,hashlib.sha256((public/f'favicon-{n}x{n}.png').read_bytes()).hexdigest()] for n in (16,32)]
    print('PASS: both same-origin browser-tab icons decode at the correct size and exactly match upstream bytes.')
    p.evaluate("localStorage.setItem('excalidraw-collab', JSON.stringify({username:'Guest Finch'}))")
    p.locator('.collab-button').click(); start=p.get_by_role('button',name='Start session',exact=True); start.click()
    dialog=p.get_by_role('dialog',name='Choose your room name'); field=dialog.get_by_role('textbox',name='Your name');field.wait_for()
    assert field.input_value()=='Casey Example' and counts=={'create':0,'exchange':0}
    dialog.get_by_role('button',name='Cancel').click();dialog.wait_for(state='hidden');assert alias(p)=='Guest Finch' and counts['create']==0
    start.click();field.fill('Aster');dialog.get_by_role('button',name='Start session').click();p.locator('.ShareDialog__active__linkRow input').wait_for()
    assert counts['create']==1 and p.get_by_placeholder('Your name').input_value()=='Aster' and alias(p)=='Guest Finch'
    p.get_by_placeholder('Your name').fill('Night Owl');p.locator('.Modal__background').last.click(position={'x':10,'y':10});p.locator('.ShareDialog').wait_for(state='hidden');presence_name(p,'Night Owl');assert alias(p)=='Guest Finch';invite=p.url
    print('PASS: signed-in creator can cancel or choose a nickname. Only the chosen label is shared; saved guest name untouched.')
    # Same browser, different member opening the invite. Do not reuse the previous member's name.
    member[0]='Rowan Example';p.reload();field.wait_for();assert field.input_value()=='Rowan Example';dialog.get_by_role('button',name='Cancel').click();p.wait_for_function('!location.hash');assert alias(p)=='Guest Finch'
    p.goto('about:blank');p.goto(invite);field.wait_for();assert field.input_value()=='Rowan Example';dialog.get_by_role('button',name='Join room').click();dialog.wait_for(state='hidden');presence_name(p,'Rowan Example');assert alias(p)=='Guest Finch'
    print('PASS: invite join uses the new account, cancel leaves the room, confirmed profile name reaches presence.')
    p.evaluate("sessionStorage.setItem('holm-auth-return', JSON.stringify([Date.now(), location.hash]))")
    p.get_by_role('button',name='Holm account').click()
    p.evaluate('window.__beforeTestLogout = true')
    with p.expect_response(lambda r:r.request.is_navigation_request() and r.url==origin+'/'):
        p.get_by_role('button',name='Sign out').click()
    p.wait_for_function('!window.__beforeTestLogout')
    p.get_by_role('button',name='Holm account').wait_for()
    assert p.url == origin+'/' and not dialog.count()
    assert p.evaluate("sessionStorage.getItem('holm-auth-return')") is None
    assert alias(p)=='Guest Finch' and p.locator('.CollabButton-collaborators').count()==0
    p.get_by_test_id('toolbar-rectangle').wait_for()
    assert p.evaluate("(JSON.parse(localStorage.getItem('excalidraw')) || []).length") == 0
    print('PASS: sign-out removes both invite paths, returns to the empty local canvas, and preserves the guest nickname.')
    p.goto(invite);presence_name(p,'Guest Finch');assert not dialog.count()
    print('PASS: deliberately reopening the invite still works as a guest.')
    member[0]='';p.reload();field.wait_for();assert field.input_value().strip() not in ('','Rowan Example','Guest Finch','Casey Example');p.keyboard.press('Escape');dialog.wait_for(state='hidden');assert alias(p)=='Guest Finch'
    print('PASS: nameless member is offered an editable pseudonym; Escape cancels.')
    browser.close()
