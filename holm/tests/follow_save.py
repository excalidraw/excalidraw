"""Local disposable node only. Run: python3 holm/tests/follow_save.py http://APP.holm.localhost:PORT"""
import json
import os
import sys
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright

origin = sys.argv[1].rstrip('/')
u = urlsplit(origin)
assert u.scheme == 'http' and u.hostname.endswith('.holm.localhost') and not (u.username or u.password or u.query or u.fragment or u.path)


def device(browser):
    ctx = browser.new_context(viewport={'width': 1280, 'height': 800}, accept_downloads=True)
    ctx.add_init_script('delete window.showOpenFilePicker; delete window.showSaveFilePicker; delete window.showDirectoryPicker;')
    return ctx.new_page()


def strokes(page):
    page.bring_to_front()
    page.keyboard.press('Escape')
    with page.expect_download(timeout=8000) as download:
        page.keyboard.press('Control+Shift+s')
    elements = json.loads(Path(download.value.path()).read_bytes())['elements']
    return [(e['id'], e['x'], e['y'], e['points']) for e in elements if e['type'] == 'freedraw' and not e['isDeleted']]


def run(browser):
    a, b = device(browser), device(browser)
    a.goto(origin)
    a.locator('button.collab-button').click()
    a.get_by_role('button', name='Start session', exact=True).click()
    invite = a.locator('.ShareDialog__active__linkRow input').input_value()
    assert invite.startswith(origin + '/#room=')
    a.locator('.Modal__background').last.click(position={'x': 10, 'y': 10})
    b.goto(invite)
    for p in [a, b]:
        expect(p.locator('.CollabButton-collaborators')).to_have_text('2', timeout=25000)
    # Let the initial empty-room checkpoint settle before arming the failure.
    a.wait_for_timeout(2500)
    held, trace = [], []
    def intercept(route):
        if not held:
            held.append(route)
        else:
            route.continue_()
    a.route('**/api/v1/*/save', intercept)
    a.on('response', lambda r: trace.append((urlsplit(r.url).path.split('/')[-1], r.status)) if '/api/v1/' in r.url else None)
    a.get_by_test_id('toolbar-freedraw').click()
    a.mouse.move(400, 360)
    a.mouse.down()
    a.mouse.move(690, 470, steps=24)
    a.mouse.up()
    for _ in range(120):
        if held:
            break
        a.wait_for_timeout(100)
    assert held, 'Drawer did not attempt a checkpoint'
    peer = b.locator('.UserList__collaborator--avatar-only:not(.is-current-user) .Avatar').first
    peer.click()
    expect(b.locator('.UserList__collaborator.is-followed').first).to_be_visible()
    trace.clear()
    held[0].fulfill(status=500, json={'error': 'Temporary test failure'})
    for _ in range(120):
        if ('save', 500) in trace and ('scene', 200) in trace[trace.index(('save', 500))+1:]:
            break
        a.wait_for_timeout(100)
    assert ('save', 500) in trace and ('scene', 200) in trace[trace.index(('save', 500))+1:], 'No authoritative reread after HTTP 500'
    a.wait_for_timeout(1600)
    for p in [a, b]:
        expect(p.get_by_text("Couldn't save to the backend database", exact=False)).not_to_be_visible()
    expected = strokes(a)
    assert len(expected) == 1 and len(expected[0][3]) > 3
    a.context.close()
    b.context.close()
    cold = device(browser)
    cold.goto(invite)
    expect(cold.locator('.CollabButton-collaborators')).to_have_text('1', timeout=30000)
    for _ in range(6):
        if strokes(cold) == expected:
            break
        cold.wait_for_timeout(400)
    else:
        raise AssertionError('Cold reopen did not match original stroke points')
    print('PASS: Follow during a failed checkpoint; drawer saw 500 then reread scene; no save dialog; cold reopen matched every stroke point.')


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get('PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH'))
    try:
        run(browser)
    finally:
        browser.close()
