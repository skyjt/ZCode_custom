"""在普通用户的 UOS 桌面终端运行 /usr/bin/python3 -I -B probe-uos-desktop.py。"""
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
             and os.getenv("DBUS_SESSION_BUS_ADDRESS", "").startswith("unix:")
             and not any(os.getenv(key) for key in ("WAYLAND_DISPLAY", "SSH_CLIENT", "SSH_CONNECTION", "SSH_TTY")))
    base = Path("/opt/AIbuddy/resources/uos-desktop")
    print("系统", platform.machine(), *platform.libc_ver(), "Python", platform.python_version())
    ready = [
        report("Linux x64", sys.platform == "linux" and platform.machine() == "x86_64"),
        report("系统 Python 3.7 或以上", sys.version_info >= (3, 7) and sys.executable == "/usr/bin/python3"),
        report("AIbuddy 电脑控制资源", all((base / name).is_file() for name in
                                       ("server.py", "desktop_access.py", "mcp.json"))),
        report("普通用户本地 X11 和会话总线", local),
    ]
    if not local:
        return False
    os.environ.update(GDK_BACKEND="x11", NO_AT_BRIDGE="1")
    try:
        import gi
        gi.require_version("Gtk", "3.0")
        from gi.repository import Gio, Gtk
    except (ImportError, ValueError):
        return report("系统 PyGObject、GTK 3 和 Gio", False)
    ready.append(report("GTK 3 可连接显示器", Gtk.init_check(None)[0]))
    try:
        bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
        address, = bus.call_sync("org.a11y.Bus", "/org/a11y/bus", "org.a11y.Bus",
                                 "GetAddress", None, None, 0, 2000, None)
        ready.append(report("本地 AT-SPI 总线地址", address.startswith("unix:")))
    except Exception:
        return report("AT-SPI 总线", False)
    return all(ready)


if __name__ == "__main__":
    if not main():
        sys.exit(1)
    print("基础条件通过。具体应用能提供哪些控件，需在空白测试文档中验证。")
