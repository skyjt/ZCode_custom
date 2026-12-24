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
import json, sys
request = json.load(sys.stdin)
if request['action'] == 'screenshot':
    print(json.dumps(dict(ok=True, width=600, height=400, _image='cGl4ZWxz', _frame={'focus':17})))
else:
    assert request['_frame']['focus'] == 17
    print(json.dumps(dict(ok=True)))
""")
        self.proc = subprocess.Popen(['/usr/bin/python3', '-I', '-B', '-S', str(self.path / 'server.py'), '--vision'],
                                     stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
                                     env={'LANG': 'C.UTF-8'})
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

    def test_one_action(self):
        shot = self.call('screenshot')
        self.assertEqual(shot['width'], 600)
        args = dict(screenshot_id=shot['screenshot_id'], x=599, y=399)
        self.meta['session_id'] = 'other'
        self.assertFalse(self.call('click', **args)['ok'])
        self.meta['session_id'] = 'first'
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
