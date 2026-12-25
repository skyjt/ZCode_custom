"""Protocol tests use an isolated fake worker and cannot connect to the user's display."""
import base64
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

BASE = Path(__file__).resolve().parents[2] / 'packages/desktop/resources/uos-desktop'


class VisionTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name)
        for name in ('server.py', 'vision_tools.py', 'x11_input.py'):
            shutil.copy(BASE / name, self.path)
        (self.path / 'vision_access.py').write_text("""
import json, sys, time
from pathlib import Path
root = Path(__file__).parent
request = json.load(sys.stdin)
with (root/'calls').open('a') as log:
    print(json.dumps(request), file=log)
if (root/'hold').is_file():
    (root/'started').touch()
    time.sleep(10)
if (root/'reject').is_file():
    print(json.dumps(dict(ok=False, error='denied')))
    sys.exit()
if request['action'] == 'screenshot':
    print(json.dumps(dict(ok=True, width=600, height=400, _approved_task=(root/'grant').is_file(), _image='cGl4ZWxz', _frame={'focus':17})))
else:
    assert request['_frame']['focus'] == 17
    print(json.dumps(dict(ok=True)))
""")
        # 只在夹具中拨动服务的单调时钟，避免真实等待 15 分钟。
        server = self.path/'server.py'
        server.write_text(server.read_text().replace('import time', """import time
_now = time.monotonic
time.monotonic = lambda: _now() + (901 if os.path.isfile(os.path.join(BASE,'expired')) else 0)"""))
        self.proc = subprocess.Popen(['/usr/bin/python3', '-I', '-B', '-S', str(self.path / 'server.py'), '--vision'],
                                     stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
                                     env={'LANG': 'C.UTF-8', 'HOME': str(self.path)})
        self.meta = dict(session_id='first', workspace_path=os.getcwd(), runtime_scope='main',
                         client_mode='desktop-continuous', delivery_kind='desktop-continuous')

    def tearDown(self):
        self.proc.stdin.close()
        self.proc.wait(timeout=4)
        self.proc.stdout.close()
        self.assertEqual(self.proc.returncode, 0)

    def rpc(self, method, **args):
        self.proc.stdin.write(json.dumps(dict(id=1, method=method, params=args)) + '\n')
        self.proc.stdin.flush()
        return json.loads(self.proc.stdout.readline())['result']

    def call(self, name, **args):
        result = self.rpc('tools/call', name=name, arguments=args, _meta={'com.zcode/request-context': self.meta})
        items = result['content']
        data = json.loads(items[-1]['text'])
        self.assertEqual(result['isError'], not data['ok'])
        self.assertFalse(any(k.startswith('_') for k in data))
        if name == 'screenshot' and data['ok']:
            self.assertEqual(items[0]['mimeType'], 'image/jpeg')
            self.assertEqual(base64.b64decode(items[0]['data']), b'pixels')
        else:
            self.assertEqual(len(items), 1)
        return data

    def test_tools(self):
        tools = self.rpc('tools/list')['tools']
        self.assertEqual({t['name'] for t in tools},
                         {'screenshot','click','move','drag','double_click','right_click','scroll','key','type'})
        self.assertTrue(all(t['inputSchema']['additionalProperties'] is False for t in tools))

    def last(self):
        return json.loads((self.path / 'calls').read_text().splitlines()[-1])

    def authorize(self):
        self.meta['turn_id'] = 'turn-1'
        (self.path / 'grant').touch()
        shot = self.call('screenshot')
        (self.path / 'grant').unlink()
        self.assertTrue(self.last().get('_offer_task'))
        self.assertFalse(self.last().get('_authorized'))
        return shot['screenshot_id']

    def test_task_grant_does_not_replace_single_use_ticket(self):
        shot = self.authorize()
        for i in range(3):
            args = dict(screenshot_id=shot, x=1, y=9)
            self.assertTrue(self.call('click', **args)['ok'])
            self.assertTrue(self.last().get('_authorized'))
            self.assertFalse(self.call('click', **args)['ok'])
            shot = self.call('screenshot')['screenshot_id']
            self.assertTrue(self.last().get('_authorized'))
        self.assertFalse(self.call('screenshot', _authorized=True)['ok'])

    def test_scope_changes_revoke_grant_and_old_image(self):
        for key in ('session_id', 'turn_id', 'workspace_identity'):
            shot = self.authorize()
            old = self.meta.get(key)
            self.meta[key] = 'different'
            self.assertFalse(self.call('key', screenshot_id=shot, keys='a')['ok'])
            self.meta[key] = old
            self.assertFalse(self.call('key', screenshot_id=shot, keys='a')['ok'])
            self.call('screenshot')
            self.assertFalse(self.last().get('_authorized'))

    def test_older_clients_and_single_shots_never_inherit(self):
        (self.path/'grant').touch()
        for turn in (None, '', 1, '   '):
            self.meta['turn_id'] = turn
            shot = self.call('screenshot')
            self.assertFalse(self.last().get('_offer_task'))
            self.call('key', screenshot_id=shot['screenshot_id'], keys='b')
            self.assertFalse(self.last().get('_authorized'))
        (self.path/'grant').unlink()
        self.meta['turn_id'] = 'turn'
        shot = self.call('screenshot')
        self.call('click', screenshot_id=shot['screenshot_id'], x=1,y=1)
        self.assertFalse(self.last().get('_authorized'))

    def test_cancel_worker_drops_grant(self):
        import time
        self.authorize()
        (self.path/'hold').touch()
        self.proc.stdin.write(json.dumps(dict(id=8, method='tools/call',
            params={'name':'screenshot','_meta':{'com.zcode/request-context':self.meta}}))+'\n')
        self.proc.stdin.flush()
        for _ in range(100):
            if (self.path/'started').exists():
                break
            time.sleep(.02)
        self.assertTrue((self.path/'started').exists())
        self.proc.stdin.write(json.dumps(dict(method='notifications/cancelled',params={'requestId':8}))+'\n')
        self.rpc('ping')
        (self.path/'hold').unlink()
        self.call('screenshot')
        self.assertFalse(self.last().get('_authorized'))

    def full_access(self):
        self.meta.update(turn_id='turn', uos_desktop_full_access_eligible=True)
        directory = self.path/'.aibuddy'/'uos-full-access'
        directory.mkdir(mode=0o700, parents=True)
        grant = directory/'desktop.json'
        grant.write_text(json.dumps(dict(version=2, mode='full', scope='local-desktop')))
        grant.chmod(0o600)
        return grant

    def test_persistent_grant_crosses_projects_but_not_screenshot_tickets(self):
        self.meta['workspace_identity'] = '目录甲'
        grant = self.full_access()
        for turn in ('turn1','turn2'):
            self.meta['turn_id'] = turn
            shot = self.call('screenshot')
            self.assertTrue(self.last().get('_authorized'))
            self.assertFalse(self.last().get('_offer_task'))
            self.call('click', screenshot_id=shot['screenshot_id'], x=0,y=0)
            self.assertTrue(self.last().get('_authorized'))
        old = self.call('screenshot')
        self.meta['workspace_identity'] = '目录乙'
        self.assertFalse(self.call('click', screenshot_id=old['screenshot_id'], x=0,y=0)['ok'])
        self.call('screenshot')
        self.assertTrue(self.last().get('_authorized'))
        self.meta['workspace_identity'] = ' remote:broken '
        self.assertEqual(self.call('screenshot')['error'], 'unsupported_context')
        self.meta['workspace_identity'] = '目录甲'
        shot = self.call('screenshot')
        grant.unlink()
        self.assertFalse(self.call('click', screenshot_id=shot['screenshot_id'], x=0,y=0)['ok'])
        self.call('screenshot')
        self.assertTrue(self.last().get('_offer_task'))
        self.assertFalse(self.last().get('_authorized'))

    def test_full_access_requires_trusted_origin_and_private_regular_file(self):
        grant = self.full_access()
        self.call('screenshot')
        self.assertTrue(self.last().get('_authorized'))
        self.meta['uos_full_access_eligible'] = True  # 旧客户端项目级标记不能替代本机全局授权。
        for key, value in [('uos_desktop_full_access_eligible', False), ('uos_desktop_full_access_eligible','true'),
                           ('turn_id','')]:
            old = self.meta[key]
            self.meta[key] = value
            self.call('screenshot')
            self.assertFalse(self.last().get('_authorized'))
            self.meta[key] = old
        self.assertFalse(self.call('screenshot', uos_desktop_full_access_eligible=True)['ok'])
        grant.chmod(0o644)
        self.call('screenshot')
        self.assertFalse(self.last().get('_authorized'))
        grant.chmod(0o600)
        target = grant.rename(grant.with_suffix('.other'))
        grant.symlink_to(target)
        self.call('screenshot')
        self.assertFalse(self.last().get('_authorized'))
        grant.unlink()
        target.rename(grant)
        grant.write_text('{"enabled":true}')
        self.call('screenshot')
        self.assertFalse(self.last().get('_authorized'))

    def test_idle_expiry_invalidates_grant(self):
        self.authorize()
        (self.path/'expired').touch()
        self.call('screenshot')
        self.assertTrue(self.last().get('_offer_task'))
        self.assertFalse(self.last().get('_authorized'))

    def test_reject_never_creates_a_grant(self):
        self.meta['turn_id'] = 'turn'
        (self.path/'reject').touch()
        self.assertEqual(self.call('screenshot')['error'],'denied')
        (self.path/'reject').unlink()
        self.call('screenshot')
        self.assertFalse(self.last().get('_authorized'))

    def test_one_action(self):
        shot = self.call('screenshot')
        self.assertEqual(shot['width'], 600)
        args = dict(screenshot_id=shot['screenshot_id'], x=599, y=399)
        self.meta['session_id'] = 'other'
        self.assertFalse(self.call('click', **args)['ok'])
        self.meta['session_id'] = 'first'
        self.assertFalse(self.call('click', **args)['ok'])
        args['screenshot_id'] = self.call('screenshot')['screenshot_id']
        self.assertTrue(self.call('click', **args)['ok'])
        self.assertFalse(self.call('click', **args)['ok'])
        other = self.call('screenshot')['screenshot_id']
        self.call('screenshot')
        self.assertFalse(self.call('key', screenshot_id=other, keys='ctrl+f')['ok'])

    def test_validation(self):
        for name, args in [
            ('click', dict(x=600,y=200)), ('click', dict(x=True,y=10)),
            ('drag', dict(x=5,y=1,end_x=50,end_y=400)), ('key', dict(keys='ctrl+alt+delete')),
            ('type', dict(text='x\x00')), ('scroll', dict(x=1,y=1,amount=10,direction='up')),
            ('screenshot', dict(path='/tmp')), ('move', dict(x=1,y=2,kind='click')),
        ]:
            args['screenshot_id'] = self.call('screenshot')['screenshot_id']
            self.assertFalse(self.call(name, **args)['ok'])
        for key, value in [('remote_session_id','remote'),('client_mode','mobile'),('runtime_scope','subagent')]:
            self.meta[key] = value
            self.assertEqual(self.call('screenshot')['error'], 'unsupported_context')
            self.meta.pop(key)


if __name__ == '__main__':
    unittest.main()
