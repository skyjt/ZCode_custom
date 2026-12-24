"""Only synthetic protocol requests. The worker must not open a real desktop."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import time
import unittest

BASE = Path(__file__).resolve().parents[2] / 'packages/desktop/resources/uos-desktop'


class StdioTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.directory = Path(temp.name)
        for name in ('server.py', 'desktop_access.py'):
            shutil.copy(BASE / name, self.directory / name)
        self.process = subprocess.Popen(
            ['/usr/bin/python3', '-I', '-B', '-S', str(self.directory / 'server.py')],
            env={'LANG': 'C.UTF-8', 'XDG_SESSION_TYPE': 'wayland'},
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
        self.meta = dict(session_id='test', workspace_path=os.getcwd(), runtime_scope='main',
                         client_mode='desktop-continuous', delivery_kind='desktop-continuous')

    def tearDown(self):
        self.process.stdin.close()
        self.process.wait(timeout=5)
        self.process.stdout.close()
        self.assertEqual(self.process.returncode, 0)

    def rpc(self, method, **params):
        self.process.stdin.write(json.dumps(dict(jsonrpc='2.0', id=1, method=method, params=params))+'\n')
        self.process.stdin.flush()
        return json.loads(self.process.stdout.readline())

    def tool(self, name='inspect', **args):
        result = self.rpc('tools/call', name=name, arguments=args, _meta={'com.zcode/request-context': self.meta})['result']
        self.assertTrue(result['isError'])
        return json.loads(result['content'][0]['text'])['error']

    def test_tools(self):
        result = self.rpc('initialize', protocolVersion='2025-06-18')['result']
        self.assertEqual(result['protocolVersion'], '2025-06-18')
        tools = self.rpc('tools/list')['result']['tools']
        self.assertEqual([t['name'] for t in tools], ['inspect', 'click', 'type'])
        self.assertTrue(all(t['inputSchema']['additionalProperties'] is False for t in tools))
        self.assertEqual(self.rpc('unknown')['error']['code'], -32601)

    def test_invalid(self):
        self.assertEqual(self.tool('shell'), 'invalid_request')
        self.assertEqual(self.tool('inspect', cmd='invalid'), 'invalid_request')
        self.assertEqual(self.tool('type', text='x'), 'invalid_request')
        self.assertEqual(self.tool('click',window_id='0'*32,element_id='0'*32), 'inspect_first')

    def test_no_desktop(self):
        self.assertEqual(self.tool(), 'unavailable')

    def test_single_use_and_scope(self):
        (self.directory / 'desktop_access.py').write_text("""
import json, sys
request = json.load(sys.stdin)
data = dict(ok=True)
if request['action'] == 'inspect':
    data.update(window_id='a'*32, elements=[dict(element_id='b'*32, role='button', name='New')])
print(json.dumps(data))
""")
        target = dict(window_id='a'*32, element_id='b'*32)
        meta = {'com.zcode/request-context': self.meta}
        self.assertFalse(self.rpc('tools/call', name='inspect', _meta=meta)['result']['isError'])
        for key in ('workspace_identity', 'session_id'):
            old = self.meta.copy()
            self.meta[key] = 'another'
            self.assertEqual(self.tool('click', **target), 'inspect_first')
            self.meta.clear()
            self.meta.update(old)
        self.assertEqual(self.tool('type', **target, text='test'), 'inspect_first')
        self.assertFalse(self.rpc('tools/call', name='click', arguments=target, _meta=meta)['result']['isError'])
        self.assertEqual(self.tool('click', **target), 'inspect_first')

    def start_waiting(self):
        (self.directory / 'desktop_access.py').write_text("""
import os, pathlib, time
pathlib.Path(__file__).with_name('worker').write_text(str(os.getpid()))
time.sleep(15)
""")
        params = dict(name='inspect', _meta={'com.zcode/request-context': self.meta})
        self.process.stdin.write(json.dumps(dict(id=42, method='tools/call', params=params)) + '\n')
        self.process.stdin.flush()
        pidfile = self.directory / 'worker'
        for _ in range(200):
            if pidfile.exists() and pidfile.read_text():
                return int(pidfile.read_text())
            time.sleep(0.01)
        self.fail('No test worker')

    def test_cancel(self):
        pid = self.start_waiting()
        self.assertEqual(self.tool(), 'busy')
        self.process.stdin.write(json.dumps(dict(method='notifications/cancelled', params={'requestId': 42})) + '\n')
        self.assertEqual(self.rpc('ping')['result'], {})
        with self.assertRaises(ProcessLookupError):
            os.kill(pid, 0)

    def test_disconnect(self):
        pid = self.start_waiting()
        self.process.stdin.close()
        self.process.wait(timeout=3)
        with self.assertRaises(ProcessLookupError):
            os.kill(pid, 0)

    def test_scope(self):
        for key, value in [('remote_session_id','remote'),('runtime_scope','subagent'),
                           ('client_mode','mobile'),('workspace_path','/different'),
                           ('delivery_kind','mobile-replayable'),('session_id','')]:
            original = self.meta.copy()
            self.meta[key] = value
            self.assertEqual(self.tool(), 'unsupported_context')
            self.meta = original


if __name__ == '__main__':
    unittest.main()
