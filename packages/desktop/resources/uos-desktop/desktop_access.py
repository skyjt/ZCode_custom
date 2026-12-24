"""一次性 UOS X11 辅助操作。仅供受信任的本地 MCP 启动器在独立进程中调用。"""
import hashlib
import os
import re
import time
import unicodedata
from collections import Counter, deque

_ALLOWED = {
    "/usr/bin/gedit", "/usr/bin/mousepad", "/usr/bin/deepin-editor",
    "/usr/lib/libreoffice/program/soffice.bin",
    "/opt/kingsoft/wps-office/office6/wps",
    "/opt/kingsoft/wps-office/office6/et",
    "/opt/kingsoft/wps-office/office6/wpp",
}
_NS = "org.a11y.atspi."
_ROOT = ("org.a11y.atspi.Registry", "/org/a11y/atspi/accessible/root")
_DBUS = "org.freedesktop.DBus"
_DENY = re.compile(r"密码|口令|解锁|认证|授权|权限|终端|登录|安全|设置|AIbuddy|password|permission|authentication|terminal|unlock|sign in|login|security|settings", re.I)


def _plain(value, limit=96):
    # 拒绝换行、双向覆盖等可伪造授权内容的字符，不折叠或截断标识。
    return (isinstance(value, str) and bool(value.strip()) and len(value) <= limit
            and all(unicodedata.category(c)[0] != "C" and c not in "\u2028\u2029" for c in value))


def _id(*parts):
    return hashlib.sha256(repr(parts).encode("utf8")).hexdigest()[:32]


class _Session:
    def __init__(self):
        import gi
        gi.require_version("Gtk", "3.0")
        from gi.repository import Gio, GLib, Gtk

        self.glib, self.gtk = GLib, Gtk
        if not Gtk.init_check(None)[0]:
            raise RuntimeError()
        self.reset()
        session = Gio.bus_get_sync(Gio.BusType.SESSION, None)
        address, = session.call_sync("org.a11y.Bus", "/org/a11y/bus", "org.a11y.Bus",
                                     "GetAddress", None, None, 0, 1500, None)
        if not address.startswith("unix:"):
            raise RuntimeError()
        flags = Gio.DBusConnectionFlags
        self.bus = Gio.DBusConnection.new_for_address_sync(
            address, flags.AUTHENTICATION_CLIENT | flags.MESSAGE_BUS_CONNECTION, None, None)

    def reset(self):
        self.deadline = time.monotonic() + 5

    def call(self, node, method, args=(), interface="Accessible", signature=""):
        if time.monotonic() > self.deadline:
            raise TimeoutError()
        iface = interface if interface.startswith("org.") else _NS + interface
        data = self.glib.Variant("(" + signature + ")", args) if args else None
        return self.bus.call_sync(node[0], node[1], iface, method, data,
                                  None, 0, 750, None).unpack()[0]

    def prop(self, node, key, interface="Accessible"):
        return self.call(node, "Get", (_NS + interface, key), _DBUS + ".Properties", "ss")

    def children(self, node, count=48):
        # 绝不跟随应用指向其他进程的可访问对象。
        for child in self.call(node, "GetChildren")[:count]:
            if child[0].startswith(":") and (node == _ROOT or child[0] == node[0]):
                yield child

    def identity(self, app):
        bus = (_DBUS, "/org/freedesktop/DBus")
        pid = self.call(bus, "GetConnectionUnixProcessID", (app[0],), _DBUS, "s")
        uid = self.call(bus, "GetConnectionUnixUser", (app[0],), _DBUS, "s")
        if uid != os.getuid():
            return None
        path = os.readlink("/proc/%d/exe" % pid)
        if path in _ALLOWED and os.stat(path).st_uid == 0 and not os.access(path, os.W_OK):
            return path, pid
        return None

    def windows(self):
        windows = {}
        for app in self.children(_ROOT, 80):
            try:
                identity = self.identity(app)
                if not identity:
                    continue
                for window in self.children(app, 12):
                    if self.call(window, "GetRoleName") != "frame":
                        continue
                    flags = self.call(window, "GetState")[0]
                    title = self.prop(window, "Name")
                    if not (_visible(flags) and _plain(title) and not _DENY.search(title)):
                        continue
                    key = _id(identity, window, title)
                    label = "%s  ·  %s  ·  PID %s  ·  %s" % (
                        os.path.basename(identity[0]), title, identity[1], key[:6])
                    windows[key] = (window, label)
            except (OSError, self.glib.Error):
                continue
        return windows

    def controls(self, window_id, window):
        queue = deque(self.children(window))
        result = {}
        seen = set()
        while queue and len(seen) < 180 and len(result) < 32:
            node = queue.popleft()
            if node in seen:
                continue
            seen.add(node)
            role = self.call(node, "GetRoleName")
            if role in ("password text", "terminal", "dialog", "alert", "embedded", "document web"):
                continue
            flags = self.call(node, "GetState")[0]
            if not _visible(flags):
                continue
            if role in ("button", "push button"):
                verb = self.call(node, "GetName", (0,), "Action", "i")
                if verb not in ("click", "press", "activate"):
                    continue
                kind = "button"
            elif role in ("text", "entry"):
                if not (flags & (1 << 26) and flags & (1 << 7)):
                    continue
                if self.prop(node, "CharacterCount", "Text") != 0:
                    continue
                kind, verb = "entry", "insert"
            else:
                queue.extend(self.children(node, max(0, 180 - len(seen) - len(queue))))
                continue
            name = self.prop(node, "Name")
            if not _plain(name, 64) or _DENY.search(name):
                continue
            key = _id(window_id, node, role, name, verb)
            result[key] = (node, {"role": kind, "name": name, "element_id": key})
        # 名称完全相同的多个按钮无法让用户辨别目标，保守地排除歧义。
        counts = Counter((v["role"], v["name"]) for _, v in result.values())
        return {key: (node, v) for key, (node, v) in result.items()
                if counts[v["role"], v["name"]] == 1}

    def approve(self, windows, action, details):
        gtk, glib = self.gtk, self.glib
        dialog = gtk.Dialog(title="AIbuddy · 本次电脑操作授权", modal=True)
        dialog.set_border_width(14)
        dialog.set_keep_above(True)
        dialog.add_button("拒绝", gtk.ResponseType.CANCEL)
        allow = dialog.add_button("仅允许这一次", gtk.ResponseType.ACCEPT)
        dialog.set_default_response(gtk.ResponseType.CANCEL)
        content = dialog.get_content_area()
        content.set_spacing(12)

        def label(text):
            widget = gtk.Label(label=text, xalign=0)
            widget.set_line_wrap(True)
            widget.set_line_wrap_mode(2)
            widget.set_max_width_chars(45)
            content.add(widget)

        label({"inspect": "读取控件", "click": "点击按钮", "type": "输入文字"}[action])
        if len(windows) == 1:
            selected = next(iter(windows))
            label(windows[selected][1])
        else:
            selected = None
            label("请选择要共享的一个窗口")
            selector = gtk.ComboBoxText()
            for key, (_, name) in windows.items():
                selector.append(key, name)
            allow.set_sensitive(False)
            selector.connect("changed", lambda box: allow.set_sensitive(bool(box.get_active_id())))
            content.add(selector)
        label(details)
        label("仅本次有效，30 秒未选择将拒绝。")
        dialog.show_all()
        started = time.monotonic()
        timer = glib.timeout_add(30000, lambda: dialog.response(gtk.ResponseType.CANCEL))
        try:
            if dialog.run() != gtk.ResponseType.ACCEPT or time.monotonic() - started >= 30:
                return None
            return selected or selector.get_active_id()
        finally:
            if time.monotonic() - started < 30:
                glib.source_remove(timer)
            dialog.destroy()


def _visible(flags):
    # AT-SPI ENABLED、SENSITIVE、SHOWING、VISIBLE；排除已销毁、最小化和模态控件。
    return (all(flags & (1 << n) for n in (8, 24, 25, 30))
            and not any(flags & (1 << n) for n in (6, 15, 16)))


def execute(request):
    bad = {"ok": False, "error": "invalid_request"}
    unavailable = {"ok": False, "error": "unavailable"}
    stale = {"ok": False, "error": "target_changed"}
    if not isinstance(request, dict):
        return bad
    action, window_id, element_id, text = (request.get(k) for k in ("action","window_id","element_id","text"))
    if action not in ("inspect", "click", "type"):
        return bad
    if any(value is not None and (not isinstance(value, str) or not re.fullmatch("[a-f0-9]{32}", value))
           for value in (window_id, element_id)):
        return bad
    if action != "inspect" and not (window_id and element_id):
        return bad
    if action == "type" and not _plain(text, 160):
        return bad
    if os.getuid() == 0 or os.environ.get("XDG_SESSION_TYPE") != "x11" or not re.fullmatch(
            r":[0-9]+(?:\.[0-9]+)?", os.environ.get("DISPLAY", "")):
        return unavailable
    if os.environ.get("WAYLAND_DISPLAY") or not os.environ.get("DBUS_SESSION_BUS_ADDRESS", "").startswith("unix:"):
        return unavailable
    # 普通系统 GTK 授权弹窗不暴露给辅助操作总线，模型不能通过当前工具为自己授权。
    os.environ.update(GDK_BACKEND="x11", NO_AT_BRIDGE="1")
    try:
        session = _Session()
        windows = session.windows()
        if window_id:
            if window_id not in windows:
                return stale
            windows = {window_id: windows[window_id]}
        if not windows:
            return {"ok": False, "error": "no_supported_window"}
        details = "仅向当前会话共享此窗口最多 32 个按钮与空白单行输入框的名称、类型及标识。不会共享窗口截图、正文和已有输入。"
        if action != "inspect":
            match = session.controls(window_id, windows[window_id][0]).get(element_id)
            if not match or match[1]["role"] != ("button" if action == "click" else "entry"):
                return stale
            details = "目标控件「%s」" % match[1]["name"]
            if action == "type":
                details += "\n将输入以下完整内容\n" + text
            else:
                details += "\n按钮操作会立即生效。"
        key = session.approve(windows, action, details)
        if not key:
            return {"ok": False, "error": "denied"}
        session.reset()
        if key not in windows or session.windows().get(key) != windows[key]:
            return stale
        controls = session.controls(key, windows[key][0])
        if action == "inspect":
            return {"ok": True, "window_id": key, "elements": [v[1] for v in controls.values()]}
        if controls.get(element_id) != match:
            return stale
        node = match[0]
        # 遍历控件需要多次 IPC，动作前重读所选窗口与目标，拒绝中途变化的对象。
        if session.windows().get(key) != windows[key]:
            return stale
        role = session.call(node, "GetRoleName")
        flags = session.call(node, "GetState")[0]
        name = session.prop(node, "Name")
        verb = session.call(node, "GetName", (0,), "Action", "i") if action == "click" else "insert"
        if not _visible(flags) or _id(key, node, role, name, verb) != element_id:
            return stale
        if action == "click":
            success = session.call(node, "DoAction", (0,), "Action", "i")
        else:
            if not (flags & (1 << 26) and flags & (1 << 7)) or session.prop(node, "CharacterCount", "Text") != 0:
                return stale
            # GTK ATK 桥要求 UTF-8 字节数，按 Python 字符数会截短中文。
            success = session.call(node, "InsertText", (0, text, len(text.encode("utf8"))), "EditableText", "isi")
        return {"ok": True} if success else {"ok": False, "error": "action_failed"}
    except Exception:
        return unavailable


if __name__ == "__main__":
    import json
    import sys

    print(json.dumps(execute(json.load(sys.stdin)), ensure_ascii=True))
