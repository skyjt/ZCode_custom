"""可选诊断。普通用户在本地终端运行 /usr/bin/python3 -I -B probe-uos-desktop.py。"""
import os
import platform
import re
import sys
from pathlib import Path


def report(title, ok):
    print("[通过]" if ok else "[缺失]", title)
    return bool(ok)


def main():
    local = (os.getuid() != 0 and os.environ.get("XDG_SESSION_TYPE") == "x11"
             and re.fullmatch(r":[0-9]+(?:\.[0-9]+)?", os.getenv("DISPLAY", ""))
             and not any(os.getenv(k) for k in ("WAYLAND_DISPLAY", "SSH_CLIENT", "SSH_CONNECTION", "SSH_TTY")))
    base = Path("/opt/AIbuddy/resources/uos-desktop")
    print("系统", platform.machine(), *platform.libc_ver(), "Python", platform.python_version())
    resources = ("server.py", "vision_tools.py", "vision_access.py", "cua_driver.py", "x11_input.py", "vision.json")
    ready = [
        report("Linux x64", sys.platform == "linux" and platform.machine() == "x86_64"),
        report("系统 Python 3.7 或以上", sys.version_info >= (3, 7) and sys.executable == "/usr/bin/python3"),
        report("通用电脑操作资源", all((base / name).is_file() for name in resources)),
        report("随包 Cua Driver", os.access(str(base / "cua/cua-driver"), os.X_OK)),
        report("普通用户本地 X11", local),
    ]
    if not all(ready):
        return False
    os.environ.update(GDK_BACKEND="x11", GDK_SCALE="1", NO_AT_BRIDGE="1")
    sys.path.insert(0, str(base))
    try:
        from vision_access import load_gtk, XInput
        with XInput():
            report("X11 和 XTEST 扩展", True)
        bindings = load_gtk()
        report("GTK 3 随包绑定" if bindings == "gtk37" else "GTK 3 系统绑定", True)
    except (RuntimeError, ValueError, ImportError, OSError):
        return report("X11、XTEST 或 GTK 3 绑定不可用", False)
    print("通用电脑操作的基础条件已通过。此检查不截图、不发送输入、不调用模型。")
    print("以下检查仅适用于独立的控件模式，不影响上面的结果。")
    if bindings != "system" or not os.getenv("DBUS_SESSION_BUS_ADDRESS", "").startswith("unix:"):
        report("系统 GTK 绑定和本地会话总线", False)
        return True
    try:
        from gi.repository import Gio
        bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
        address, = bus.call_sync("org.a11y.Bus", "/org/a11y/bus", "org.a11y.Bus",
                                 "GetAddress", None, None, 0, 2000, None)
        report("本地 AT-SPI 总线地址", address.startswith("unix:"))
    except Exception:
        report("AT-SPI 总线", False)
    return True


if __name__ == "__main__":
    sys.exit(0 if main() else 1)
