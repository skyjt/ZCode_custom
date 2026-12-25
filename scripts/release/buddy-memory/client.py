"""Small per-call entry point. Only the elected worker imports Hindsight."""
import fcntl
import hashlib
import json
import os
from pathlib import Path
import socket
import struct
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parent
STATE = Path(os.environ.get("AIBUDDY_DATA_BASE_DIR") or Path.home()).resolve() / ".aibuddy" / "buddy-hindsight"
ADDRESS = b"\0aibuddy-memory-" + hashlib.sha256(f"{os.getuid()}:{STATE}".encode()).hexdigest().encode()
LIMIT = 2 * 1024 * 1024


def check_owner(conn):
    _, uid, _ = struct.unpack("3i", conn.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12))
    if uid != os.getuid():
        raise PermissionError("Invalid peer")


def deliver(line):
    if len(line) > LIMIT or not line.endswith(b"\n"):
        return {"status": "format"}
    request = json.loads(line)
    if request.get("op") == "recall" and request.get("documents") == [] and not (STATE/"data").exists():
        return {"status": "ok", "ids": []}
    STATE.mkdir(mode=0o700, parents=True, exist_ok=True)
    if STATE.is_symlink() or STATE.stat().st_uid != os.getuid():
        return {"status": "storage"}
    STATE.chmod(0o700)
    # 同一个用户的多个窗口共享数据库；锁跨越启动和关闭阶段，不抢占已有服务。
    deadline = time.monotonic() + 85
    child = None
    while time.monotonic() < deadline:
        with socket.socket(socket.AF_UNIX) as conn:
            conn.settimeout(max(.1, deadline - time.monotonic()))
            try:
                conn.connect(ADDRESS)
            except ConnectionRefusedError:
                if child and child.poll() is not None:
                    return {"status": "unavailable"}
                if not child:
                    with (STATE/"owner.lock").open("a") as lock:
                        try:
                            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                        except BlockingIOError:
                            pass
                        else:
                            child = subprocess.Popen(
                                [sys.executable, "-I", "-B", str(ROOT/"client.py"), "--worker"],
                                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                start_new_session=True, cwd=STATE, pass_fds=(lock.fileno(),),
                            )
                time.sleep(.05)
                continue
            check_owner(conn)
            conn.sendall(line)
            response = conn.makefile("rb").readline(32768)
            if response:
                return json.loads(response)
            return {"status": "unavailable"}
    return {"status": "timeout"}


def worker():
    import asyncio
    import logging
    logging.disable(logging.CRITICAL)
    # 固定应用路径。隔离模式下不加载用户的 Python 模块或工作区脚本。
    sys.path.insert(0, str(ROOT))
    from indexer import MemoryIndex, ModelError

    async def serve():
        index = MemoryIndex(STATE, ROOT/"pg0/bin")
        marker = STATE/"worker.pid"
        with socket.socket(socket.AF_UNIX) as listener:
            listener.bind(ADDRESS)
            listener.listen(4)
            listener.settimeout(3 if os.environ.get("BUDDY_SMOKE_IDLE") == "3" else 90)
            marker.write_text(str(os.getpid()))
            try:
                while True:
                    try:
                        conn, _ = await asyncio.to_thread(listener.accept)
                    except TimeoutError:
                        return
                    with conn:
                        try:
                            check_owner(conn)
                            conn.settimeout(4)
                            message = json.loads(conn.makefile("rb").readline(LIMIT+1))
                            try:
                                async with asyncio.timeout(78):
                                    response = await index.execute(message)
                            except ModelError as error:
                                response = {"status": error.status}
                            except TimeoutError:
                                response = {"status": "timeout"}
                            except Exception:
                                response = {"status": "storage"}
                            finally:
                                index.clear_providers()
                                del message
                            conn.sendall(json.dumps(response).encode()+b"\n")
                        except (OSError, ValueError):
                            continue
            finally:
                await index.close()
                marker.unlink(missing_ok=True)

    asyncio.run(serve())


if __name__ == "__main__":
    os.umask(0o077)
    if sys.argv[1:2] == ["--database"]:
        import ctypes
        import signal
        # 父进程意外退出时通知本次数据库快速刷盘退出，避免孤儿进程常驻。
        if ctypes.CDLL(None).prctl(1, signal.SIGINT, 0, 0, 0) or os.getppid() != int(sys.argv[2]):
            sys.exit(1)
        postgres = ROOT/"pg0/bin/postgres"
        os.execv(postgres, [str(postgres), *sys.argv[3:]])
    elif sys.argv[1:] == ["--worker"]:
        worker()
    else:
        try:
            result = deliver(sys.stdin.buffer.readline(LIMIT+1))
        except TimeoutError:
            result = {"status": "timeout"}
        except Exception:
            result = {"status": "unavailable"}
        print(json.dumps(result), flush=True)
