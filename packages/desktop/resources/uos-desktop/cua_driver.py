"""One consented X11 pointer gesture through the bundled Cua Driver 0.85.0."""
from contextlib import contextmanager
import json
import os
import select
import subprocess
import time

_BINARY = os.path.join(os.path.dirname(os.path.abspath(__file__)), "cua", "cua-driver")
_TIMEOUT = 8
_PROTOCOL = "2025-06-18"


def _command(action):
    kind = action.get("kind")
    fields = {"kind", "x", "y"}
    if kind == "scroll":
        fields.update(("direction", "amount"))
    elif kind == "drag":
        fields.update(("end_x", "end_y"))
    if action.keys() != fields:
        raise ValueError("invalid_action")
    x, y = action["x"], action["y"]
    points = [(x, y)]
    args = dict(scope="desktop", x=x, y=y)
    if kind in ("click", "right_click", "double_click"):
        args.update(button="right" if kind == "right_click" else "left",
                    count=2 if kind == "double_click" else 1)
        return "click", args, points
    if kind == "move":
        return "move_cursor", args, points
    if kind == "scroll":
        direction, amount = action["direction"], action["amount"]
        if direction not in ("up", "down", "left", "right") or type(amount) is not int or not 1 <= amount <= 8:
            raise ValueError("invalid_scroll")
        args.update(direction=direction, amount=amount)
        return "scroll", args, points
    if kind == "drag":
        end_x, end_y = action["end_x"], action["end_y"]
        points.append((end_x, end_y))
        return "drag", dict(scope="desktop", from_x=x, from_y=y, to_x=end_x, to_y=end_y,
                            duration_ms=144, steps=12), points
    raise ValueError("invalid_action")


@contextmanager
def _driver():
    # 不继承项目配置、代理、凭据或驱动覆盖项。只用本地 X11，不启动服务或浏览器。
    env = {k: os.environ[k] for k in ("DISPLAY", "XAUTHORITY", "LANG") if k in os.environ}
    if not env.get("XAUTHORITY") and os.environ.get("HOME"):
        env["XAUTHORITY"] = os.path.join(os.environ["HOME"], ".Xauthority")
    env.update(HOME="/", XDG_SESSION_TYPE="x11", DO_NOT_TRACK="1", CUA_TELEMETRY="0",
               CUA_DRIVER_RS_UPDATE_CHECK="false", CUA_DRIVER_RS_TELEMETRY_ENABLED="false",
               TOKIO_WORKER_THREADS="1", MALLOC_ARENA_MAX="2")
    try:
        proc = subprocess.Popen([_BINARY, "mcp", "--direct", "--legacy-mcp", "--no-overlay", "--text-only"],
                                stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                bufsize=0, cwd="/", env=env)
    except OSError as exc:
        raise RuntimeError("cua_unavailable") from exc
    try:
        yield proc
    finally:
        # 直接模式在 EOF 后结束。取消时留出时间让已发送的短拖动配对释放鼠标。
        proc.stdin.close()
        try:
            proc.wait(timeout=.4)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()
        finally:
            proc.stdout.close()


def _rpc(proc, rid, method, params):
    request = dict(jsonrpc="2.0", method=method, params=params)
    if rid is not None:
        request["id"] = rid
    failure = "cua_outcome_unknown" if method == "tools/call" else "cua_unavailable"
    try:
        payload = json.dumps(request).encode("ascii") + b"\n"
        if proc.stdin.write(payload) != len(payload):
            raise RuntimeError(failure)
        if rid is None:
            return
        # 上游直接模式对每个请求返回一行，不返回通知。限制超时和结果大小。
        deadline = time.monotonic() + _TIMEOUT
        line = bytearray()
        while len(line) < 32768:
            left = deadline - time.monotonic()
            if left <= 0 or not select.select([proc.stdout], [], [], left)[0]:
                break
            chunk = os.read(proc.stdout.fileno(), 4096)
            if not chunk:
                break
            line.extend(chunk)
            if line.endswith(b"\n"):
                reply = json.loads(line)
                if (isinstance(reply, dict) and reply.get("jsonrpc") == "2.0"
                        and reply.get("id") == rid and "error" not in reply
                        and isinstance(reply.get("result"), dict)):
                    return reply["result"]
                break
    except (OSError, ValueError, RecursionError) as exc:
        raise RuntimeError(failure) from exc
    raise RuntimeError(failure)


def perform_pointer(device, action, targets, recheck=None):
    name, args, points = _command(action)

    def check():
        if [device.at(x, y) for x, y in points] != targets:
            raise RuntimeError("target_changed")
        device._idle()

    check()
    with _driver() as proc:
        result = _rpc(proc, 1, "initialize", dict(protocolVersion=_PROTOCOL, capabilities={},
                                                 clientInfo=dict(name="AIbuddy", version="4.2.0")))
        info = result.get("serverInfo")
        if (result.get("protocolVersion") != _PROTOCOL or not isinstance(info, dict)
                or info.get("name") != "cua-driver" or info.get("version") != "0.85.0"):
            raise RuntimeError("cua_unavailable")
        _rpc(proc, None, "notifications/initialized", {})
        # 冷启动期间画面、窗口和键鼠状态仍可能变化。此处之后只发送一个动作，永不重试。
        if recheck is not None and recheck() is False:
            raise RuntimeError("target_changed")
        check()
        result = _rpc(proc, 2, "tools/call", dict(name=name, arguments=args))
        if result.get("isError", False) is not False or not result.get("content"):
            raise RuntimeError("cua_outcome_unknown")
