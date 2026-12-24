"""Protocol and process checks. The fake driver never opens a display."""
import json
import os
from pathlib import Path
import signal
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "packages/desktop/resources/uos-desktop"))
import cua_driver


FAKE = r'''#!/usr/bin/python3 -I
import json, os, signal, sys, time
from pathlib import Path
root = Path(__file__).parent
mode = (root / "mode").read_text()
assert sys.argv[1:] == ["mcp", "--direct", "--legacy-mcp", "--no-overlay", "--text-only"]
assert os.environ["DO_NOT_TRACK"] == "1" and os.environ["CUA_DRIVER_RS_UPDATE_CHECK"] == "false"
assert "TEST_SECRET" not in os.environ and "CUA_DRIVER_MCP_ENVELOPES" not in os.environ
assert Path.cwd() == Path("/")
(root / "pid").write_text(str(os.getpid()))
for line in sys.stdin:
    message = json.loads(line)
    with (root / "requests").open("a") as out:
        out.write(line)
    if message["method"] == "notifications/initialized":
        continue
    if message["method"] == "initialize":
        version = "other" if mode == "mismatch" else "0.85.0"
        result = dict(protocolVersion="2025-06-18", serverInfo=dict(name="cua-driver", version=version))
    else:
        assert message["method"] == "tools/call"
        if mode == "disconnect":
            sys.exit(1)
        if mode == "cancel":
            os.kill(os.getppid(), signal.SIGTERM)
            continue
        if mode == "malformed":
            print("not JSON", flush=True)
            continue
        if mode == "hang":
            time.sleep(30)
        result = dict(content=[dict(type="text", text="sent")], isError=mode == "reject")
    print(json.dumps(dict(jsonrpc="2.0", id=message["id"], result=result)), flush=True)
'''


class Device:
    top = 41

    def at(self, x, y):
        if not (type(x) is int and type(y) is int and 0 <= x < 800 and 0 <= y < 600):
            raise ValueError("invalid_point")
        return self.top if x < 400 else 42

    def _idle(self):
        pass


class DriverTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.binary = self.root / "cua-driver"
        self.binary.write_text(FAKE)
        self.binary.chmod(0o700)
        (self.root / "mode").write_text("normal")
        driver = patch.object(cua_driver, "_BINARY", str(self.binary))
        env = patch.dict(os.environ, TEST_SECRET="not-a-key", CUA_DRIVER_MCP_ENVELOPES="1")
        driver.start()
        env.start()
        self.addCleanup(driver.stop)
        self.addCleanup(env.stop)
        self.device = Device()

    def calls(self):
        return [m["params"] for m in map(json.loads, (self.root / "requests").read_text().splitlines())
                if m["method"] == "tools/call"]

    def check_exit(self):
        with self.assertRaises(ProcessLookupError):
            os.kill(int((self.root / "pid").read_text()), 0)

    def run_action(self, kind="click", recheck=None, **extra):
        targets = [41, 42] if kind == "drag" else [41]
        cua_driver.perform_pointer(self.device, dict(kind=kind, x=120, y=92, **extra), targets, recheck)

    def test_mapping(self):
        for kind, tool, extra, params in [
            ("click", "click", {}, {"count": 1, "button": "left"}),
            ("double_click", "click", {}, {"count": 2, "button": "left"}),
            ("right_click", "click", {}, {"count": 1, "button": "right"}),
            ("move", "move_cursor", {}, {}),
            ("scroll", "scroll", dict(direction="right", amount=8), dict(direction="right", amount=8)),
            ("drag", "drag", dict(end_x=520, end_y=87),
             dict(from_x=120, from_y=92, to_x=520, to_y=87, duration_ms=144, steps=12)),
        ]:
            self.run_action(kind, **extra)
            if kind != "drag":
                params.update(x=120, y=92)
            params["scope"] = "desktop"
            self.assertEqual(self.calls()[-1], dict(name=tool, arguments=params))
            self.check_exit()
        self.assertEqual(len(self.calls()), 6)

    def test_invalid_does_not_start(self):
        for kind, extra in [("launch_app", {}), ("click", dict(pid=1)), ("drag", dict(end_x=800, end_y=5)),
                            ("scroll", dict(direction="left", amount=True)), ("scroll", dict(direction="down", amount=9))]:
            with self.assertRaises(ValueError):
                self.run_action(kind, **extra)
        self.assertFalse((self.root / "pid").exists())

    def test_changed_after_start(self):
        def moved():
            self.device.top = 55

        def expired():
            raise RuntimeError("expired")

        for func, err in [(expired, "expired"), (moved, "target_changed")]:
            with self.assertRaisesRegex(RuntimeError, err):
                self.run_action(recheck=func)
            self.check_exit()
            self.assertFalse(self.calls())

    def test_input_becomes_busy(self):
        with patch.object(self.device, "_idle", side_effect=[None, RuntimeError("input_busy")]):
            with self.assertRaisesRegex(RuntimeError, "input_busy"):
                self.run_action()
        self.check_exit()
        self.assertFalse(self.calls())

    def test_missing(self):
        self.binary.unlink()
        with self.assertRaisesRegex(RuntimeError, "cua_unavailable"):
            self.run_action()

    def test_other_version(self):
        (self.root / "mode").write_text("mismatch")
        with self.assertRaisesRegex(RuntimeError, "cua_unavailable"):
            self.run_action()
        self.assertFalse(self.calls())
        self.check_exit()

    def test_never_replay(self):
        for count, mode in enumerate(["disconnect", "reject", "malformed", "hang"], 1):
            (self.root / "mode").write_text(mode)
            with patch.object(cua_driver, "_TIMEOUT", 1), self.assertRaisesRegex(RuntimeError, "cua_outcome_unknown"):
                self.run_action()
            self.check_exit()
            self.assertEqual(len(self.calls()), count)

    def test_cancel(self):
        def exit_worker(*_):
            raise SystemExit(1)

        previous = signal.signal(signal.SIGTERM, exit_worker)
        self.addCleanup(signal.signal, signal.SIGTERM, previous)
        (self.root / "mode").write_text("cancel")
        with self.assertRaises(SystemExit):
            self.run_action()
        self.check_exit()
        self.assertEqual(len(self.calls()), 1)


if __name__ == "__main__":
    unittest.main()
