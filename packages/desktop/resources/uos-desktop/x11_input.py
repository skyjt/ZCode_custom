"""One locally approved X11 action. Importing only the validators never opens a display."""
from contextlib import contextmanager
import ctypes as c
import os
import re
import signal
import unicodedata

_MODIFIERS = {"ctrl": "Control_L", "shift": "Shift_L", "alt": "Alt_L"}
_KEYS = {ch: ch for ch in "abcdefghijklmnopqrstuvwxyz0123456789"}
_KEYS.update({"f%d" % n: "F%d" % n for n in range(1, 13)})
_KEYS.update({
    "enter": "Return", "return": "Return", "space": "space", "tab": "Tab",
    "escape": "Escape", "esc": "Escape", "backspace": "BackSpace", "delete": "Delete",
    "insert": "Insert", "left": "Left", "right": "Right", "up": "Up", "down": "Down",
    "home": "Home", "end": "End", "pageup": "Prior", "pagedown": "Next",
    "-": "minus", "=": "equal", "/": "slash", ".": "period", ",": "comma",
    "[": "bracketleft", "]": "bracketright", ";": "semicolon",
})
_SCROLL = {"up": 4, "down": 5, "left": 6, "right": 7}
_POINTER = ("move", "click", "double_click", "right_click", "drag", "scroll")


def validate_keys(keys):
    if not isinstance(keys, str) or not keys.isascii() or len(keys) > 24:
        return False
    *mods, key = keys.lower().split("+")
    if key not in _KEYS or len(set(mods)) != len(mods) or not set(mods) <= _MODIFIERS.keys():
        return False
    if "alt" in mods and ("ctrl" in mods or re.fullmatch(r"f\d+", key)):
        return False
    return not (set(mods) == {"ctrl", "shift"} and key in ("escape", "esc"))


def validate_text(text):
    return (isinstance(text, str) and 0 < len(text) <= 4096
            and all(ch in "\n\t" or (unicodedata.category(ch)[0] != "C"
                                       and ch not in "\u2028\u2029") for ch in text))


def _bind(lib, name, result, *args):
    fn = getattr(lib, name)
    fn.argtypes, fn.restype = args, result


def _libraries():
    try:
        x = c.CDLL("libX11.so.6")
        xt = c.CDLL("libXtst.so.6")
    except OSError as exc:
        raise RuntimeError("x11_unavailable") from exc
    display, xid, integer = c.c_void_p, c.c_ulong, c.c_int
    i_ptr, w_ptr, u_ptr = c.POINTER(integer), c.POINTER(xid), c.POINTER(c.c_uint)
    _bind(x, "XOpenDisplay", display, c.c_char_p)
    _bind(x, "XCloseDisplay", integer, display)
    _bind(x, "XDefaultScreen", integer, display)
    _bind(x, "XDefaultRootWindow", xid, display)
    _bind(x, "XDisplayWidth", integer, display, integer)
    _bind(x, "XDisplayHeight", integer, display, integer)
    _bind(x, "XSync", integer, display, integer)
    _bind(x, "XGetInputFocus", integer, display, w_ptr, i_ptr)
    _bind(x, "XTranslateCoordinates", integer, display, xid, xid, integer, integer, i_ptr, i_ptr, w_ptr)
    _bind(x, "XQueryTree", integer, display, xid, w_ptr, w_ptr, c.POINTER(w_ptr), u_ptr)
    _bind(x, "XFree", integer, display)
    _bind(x, "XQueryKeymap", integer, display, c.POINTER(c.c_char))
    _bind(x, "XQueryPointer", integer, display, xid, w_ptr, w_ptr, i_ptr, i_ptr, i_ptr, i_ptr, u_ptr)
    _bind(x, "XStringToKeysym", xid, c.c_char_p)
    _bind(x, "XKeysymToKeycode", c.c_ubyte, display, xid)
    _bind(xt, "XTestQueryExtension", integer, display, i_ptr, i_ptr, i_ptr, i_ptr)
    _bind(xt, "XTestFakeMotionEvent", integer, display, integer, integer, integer, c.c_ulong)
    _bind(xt, "XTestFakeButtonEvent", integer, display, c.c_uint, integer, c.c_ulong)
    _bind(xt, "XTestFakeKeyEvent", integer, display, c.c_uint, integer, c.c_ulong)
    return x, xt


class XInput:
    def __init__(self):
        display = os.environ.get("DISPLAY", "")
        if (os.getuid() == 0 or os.geteuid() != os.getuid() or os.getenv("XDG_SESSION_TYPE") != "x11"
                or not re.fullmatch(r":[0-9]+(?:\.[0-9]+)?", display)
                or any(os.getenv(k) for k in ("WAYLAND_DISPLAY", "SSH_CONNECTION", "SSH_CLIENT", "SSH_TTY"))):
            raise RuntimeError("not_local_x11")
        self.x, self.xt = _libraries()
        self.d = self.x.XOpenDisplay(display.encode("ascii"))
        if not self.d:
            raise RuntimeError("x11_unavailable")
        if not self.xt.XTestQueryExtension(self.d, c.c_int(), c.c_int(), c.c_int(), c.c_int()):
            self.close()
            raise RuntimeError("xtest_unavailable")
        self.root = self.x.XDefaultRootWindow(self.d)
        self.screen = self.x.XDefaultScreen(self.d)

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()

    def close(self):
        if self.d:
            self.x.XCloseDisplay(self.d)
            self.d = None

    def focus(self):
        focus = c.c_ulong()
        if not self.d or not self.x.XGetInputFocus(self.d, focus, c.c_int()):
            raise RuntimeError("missing_focus")
        return focus.value

    def focused_top(self):
        child = self.focus()
        for _ in range(64):
            if child <= 1 or child == self.root:
                return 0
            parent, children = c.c_ulong(), c.POINTER(c.c_ulong)()
            if not self.x.XQueryTree(self.d, child, c.c_ulong(), parent, c.byref(children), c.c_uint()):
                return 0
            if children:
                self.x.XFree(children)
            if parent.value == self.root:
                return child
            child = parent.value
        return 0

    def _point(self, x, y):
        if (not self.d or type(x) is not int or type(y) is not int
                or not 0 <= x < min(32768, self.x.XDisplayWidth(self.d, self.screen))
                or not 0 <= y < min(32768, self.x.XDisplayHeight(self.d, self.screen))):
            raise ValueError("invalid_point")

    def at(self, x, y):
        self._point(x, y)
        window = c.c_ulong()
        if not self.x.XTranslateCoordinates(self.d, self.root, self.root, x, y,
                                             c.c_int(), c.c_int(), window):
            raise RuntimeError("target_changed")
        return window.value

    def _idle(self):
        keys, mask = c.create_string_buffer(32), c.c_uint()
        # 鼠标或粘滞的 Shift、Ctrl、Alt、Super 会改变动作语义；保留正常的大小写和数字锁定。
        blocked = 0x1f00 | 0x01 | 0x04 | 0x08 | 0x40
        if (not self.x.XQueryPointer(self.d, self.root, c.c_ulong(), c.c_ulong(), c.c_int(),
                                     c.c_int(), c.c_int(), c.c_int(), mask)
                or not self.x.XQueryKeymap(self.d, keys) or any(keys.raw) or mask.value & blocked):
            raise RuntimeError("input_busy")

    @contextmanager
    def _paired(self):
        # SIGTERM 若恰在按下和登记清理之间送达，会留下按键卡住。只延后这一小段成对请求。
        previous = signal.pthread_sigmask(signal.SIG_BLOCK, (signal.SIGTERM, signal.SIGINT))
        try:
            yield
        finally:
            try:
                self.x.XSync(self.d, False)
            finally:
                signal.pthread_sigmask(signal.SIG_SETMASK, previous)

    def _key(self, keys, focus):
        *mods, key = keys.lower().split("+")
        names = [_MODIFIERS[m] for m in mods] + [_KEYS[key]]
        codes = [self.x.XKeysymToKeycode(self.d, self.x.XStringToKeysym(name.encode("ascii")))
                 for name in names]
        if not all(codes):
            raise RuntimeError("key_unavailable")
        self._idle()
        if focus <= 1 or self.focus() != focus:
            raise RuntimeError("target_changed")
        with self._paired():
            pressed = []
            try:
                for code in codes:
                    if not self.xt.XTestFakeKeyEvent(self.d, code, True, 0):
                        raise RuntimeError("input_failed")
                    pressed.append(code)
            finally:
                for code in reversed(pressed):
                    self.xt.XTestFakeKeyEvent(self.d, code, False, 0)

    def _move(self, x, y, delay=0):
        if not self.xt.XTestFakeMotionEvent(self.d, self.screen, x, y, delay):
            raise RuntimeError("input_failed")

    def perform(self, action, expected_focus=None, expected_top=None):
        if not self.d or not isinstance(action, dict):
            raise ValueError("invalid_action")
        kind = action.get("kind")
        if kind in ("key", "type"):
            focus = self.focus() if expected_focus is None else expected_focus
            if focus <= 1 or self.focus() != focus:
                raise RuntimeError("target_changed")
            if kind == "key" and validate_keys(action.get("keys")):
                return self._key(action["keys"], focus)
            if kind == "type" and validate_text(action.get("text")):
                self._idle()
                return _paste(action["text"], lambda: self._key("ctrl+v", focus))
            raise ValueError("invalid_keyboard_action")
        if kind not in _POINTER:
            raise ValueError("invalid_action")
        x, y = action.get("x"), action.get("y")
        self._point(x, y)
        button, count = (3 if kind == "right_click" else 1), (2 if kind == "double_click" else 1)
        if kind == "scroll":
            direction, count = action.get("direction"), action.get("amount")
            if (not isinstance(direction, str) or direction not in _SCROLL
                    or type(count) is not int or not 1 <= count <= 8):
                raise ValueError("invalid_scroll")
            button = _SCROLL[direction]
        if kind == "drag":
            end_x, end_y = action.get("end_x"), action.get("end_y")
            self._point(end_x, end_y)
        top = self.at(x, y) if expected_top is None else expected_top
        self._idle()
        if self.at(x, y) != top:
            raise RuntimeError("target_changed")
        # 按下与释放成对写入同一 X 请求缓冲区。拖动间隔由 XTEST 处理，不在按住期间休眠。
        with self._paired():
            self._move(x, y)
            if kind == "move":
                return
            for index in range(count):
                if not self.xt.XTestFakeButtonEvent(self.d, button, True, 35 if index else 0):
                    raise RuntimeError("input_failed")
                try:
                    if kind == "drag":
                        for i in range(1, 13):
                            self._move(x + (end_x - x) * i // 12, y + (end_y - y) * i // 12, 12)
                finally:
                    self.xt.XTestFakeButtonEvent(self.d, button, False, 10)


def _paste(text, send):
    from gi.repository import Gdk, GLib, Gtk

    selection = Gdk.SELECTION_CLIPBOARD
    clipboard = Gtk.Clipboard.get(selection)
    original = Gdk.selection_owner_get(selection)
    previous = None
    if original:
        ok, targets = clipboard.wait_for_targets()
        allowed = {"TIMESTAMP", "TARGETS", "MULTIPLE", "SAVE_TARGETS", "UTF8_STRING", "STRING",
                   "TEXT", "COMPOUND_TEXT", "text/plain", "text/plain;charset=utf-8"}
        if not ok or any(target.name() not in allowed for target in targets):
            raise RuntimeError("clipboard_not_plain_text")
        previous = clipboard.wait_for_text()
        if previous is None or len(previous) > 262144:
            raise RuntimeError("clipboard_not_plain_text")

    # 仅为本次粘贴响应文本请求；剪贴板已经被用户改写时不得覆盖新的内容。
    source = Gtk.Invisible.new()
    source.realize()
    loop = GLib.MainLoop()
    requested = False

    def supply(_, data, *_args):
        nonlocal requested
        if data.set_text(text, -1):
            requested = True
            loop.quit()

    source.connect("selection-get", supply)
    for name in ("UTF8_STRING", "text/plain;charset=utf-8", "TEXT", "STRING"):
        Gtk.selection_add_target(source, selection, Gdk.Atom.intern(name, False), 0)
    try:
        if (Gdk.selection_owner_get(selection) != original
                or not Gtk.selection_owner_set(source, selection, Gdk.CURRENT_TIME)):
            raise RuntimeError("clipboard_changed")
        send()
        timer = GLib.timeout_add(1500, loop.quit)
        try:
            loop.run()
        finally:
            if GLib.MainContext.default().find_source_by_id(timer):
                GLib.source_remove(timer)
        if not requested:
            raise RuntimeError("paste_unconfirmed")
    finally:
        if Gdk.selection_owner_get(selection) == source.get_window():
            if previous is not None:
                clipboard.set_text(previous, -1)
                clipboard.store()
            else:
                Gtk.selection_owner_set(None, selection, Gdk.CURRENT_TIME)
        source.destroy()
