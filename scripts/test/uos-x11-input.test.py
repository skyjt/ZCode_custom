"""Run /usr/bin/python3 -I -B scripts/test/uos-x11-input.test.py. Only a private Xvfb is used."""
import importlib.util
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import time

SCRIPT = Path(__file__).resolve()
MODULE = SCRIPT.parents[2] / "packages/desktop/resources/uos-desktop/x11_input.py"
PYTHON = "/usr/bin/python3"


def isolate(mode):
    with tempfile.TemporaryDirectory() as home:
        env = dict(HOME=home, XDG_RUNTIME_DIR=home, PATH=os.environ["PATH"], LANG="C.UTF-8",
                   GDK_BACKEND="x11", XDG_SESSION_TYPE="x11", NO_AT_BRIDGE="1")
        args = "-screen 0 800x600x24 -nolisten tcp"
        if mode == "disabled":
            args += " -extension XTEST"
        subprocess.run(["dbus-run-session", "--", "xvfb-run", "-a", "-s", args, PYTHON,
                        "-I", "-B", str(SCRIPT), mode], cwd=home, env=env, check=True, timeout=30)


def guard():
    display = os.environ["DISPLAY"].lstrip(":")
    pid = Path("/tmp/.X%s-lock" % display).read_text().strip()
    process = Path("/proc", pid)
    home = Path(os.environ["HOME"])
    if (not display.isdigit() or process.joinpath("comm").read_text().strip() != "Xvfb"
            or process.joinpath("cwd").resolve() != home or Path.cwd() != home
            or Path(os.environ["XDG_RUNTIME_DIR"]) != home):
        raise RuntimeError("Refusing to run outside the isolated test server")


def fixture():
    window = Gtk.Window(title="X11 isolated target")
    window.set_default_size(480, 360)
    window.move(20, 20)
    box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL)
    window.add(box)
    area = Gtk.DrawingArea()
    area.set_size_request(480, 180)
    area.add_events(Gdk.EventMask.BUTTON_PRESS_MASK | Gdk.EventMask.BUTTON_RELEASE_MASK |
                    Gdk.EventMask.POINTER_MOTION_MASK | Gdk.EventMask.SCROLL_MASK)
    box.pack_start(area, False, False, 0)
    editor = Gtk.TextView()
    box.pack_start(editor, True, True, 0)
    buf = editor.get_buffer()

    def log(_widget, event):
        if event.type in (Gdk.EventType.BUTTON_PRESS, Gdk.EventType.BUTTON_RELEASE,
                          Gdk.EventType.DOUBLE_BUTTON_PRESS):
            label = "%s-%s" % (event.type.value_nick, event.get_button()[1])
        elif event.type == Gdk.EventType.MOTION_NOTIFY:
            label = "drag" if event.get_state()[1] & Gdk.ModifierType.BUTTON1_MASK else "move"
        elif event.type == Gdk.EventType.SCROLL:
            label = "scroll-" + event.get_scroll_direction()[1].value_nick
        else:
            return False
        with Path("events").open("a") as fp:
            print(label, file=fp)
        return True

    def changed(_):
        Path("text.tmp").write_text(buf.get_text(*buf.get_bounds(), True))
        Path("text.tmp").replace("text")

    area.connect("event", log)
    editor.get_buffer().connect("changed", changed)
    window.show_all()
    editor.grab_focus()
    window.get_window().focus(Gdk.CURRENT_TIME)
    Gdk.Display.get_default().sync()
    Path("ready.tmp").write_text(json.dumps(window.get_window().get_xid()))
    Path("ready.tmp").replace("ready")
    Gtk.main()


def wait(check):
    until = time.monotonic() + 3
    while not check():
        if time.monotonic() >= until:
            raise AssertionError("Expected event missing " + (Path("events").read_text() if Path("events").exists() else "none"))
        time.sleep(0.01)


def reject(function, *args, **kwargs):
    try:
        function(*args, **kwargs)
    except (ValueError, RuntimeError):
        return
    raise AssertionError("Unexpectedly accepted " + str(args))


def check_release(device):
    # 第二次移动或第二个组合键失败时，模拟此前按下的鼠标或 Ctrl 仍需释放。
    original = device.xt

    class FailDuringInput:
        XTestFakeButtonEvent = original.XTestFakeButtonEvent

        @staticmethod
        def XTestFakeMotionEvent(display, screen, x, y, delay):
            if delay:
                return 0
            return original.XTestFakeMotionEvent(display, screen, x, y, delay)

        @staticmethod
        def XTestFakeKeyEvent(display, code, down, delay):
            if down and code == device.x.XKeysymToKeycode(display, device.x.XStringToKeysym(b"s")):
                return 0
            return original.XTestFakeKeyEvent(display, code, down, delay)

    ctrl = device.x.XKeysymToKeycode(device.d, device.x.XStringToKeysym(b"Control_L"))
    assert original.XTestFakeKeyEvent(device.d, ctrl, True, 0)
    try:
        reject(device.perform, dict(kind="click", x=120, y=50))
        reject(device.perform, dict(kind="key", keys="a"))
    finally:
        original.XTestFakeKeyEvent(device.d, ctrl, False, 0)
        device.x.XSync(device.d, False)
    device.xt = FailDuringInput()
    try:
        reject(device.perform, dict(kind="key", keys="ctrl+s"))
        device._idle()
        reject(device.perform, dict(kind="drag", x=160, y=80, end_x=280, end_y=120))
        device._idle()
    finally:
        device.xt = original


def check_cancel(device):
    original = device.xt

    class CancelDuringPress:
        XTestFakeMotionEvent = original.XTestFakeMotionEvent

        @staticmethod
        def XTestFakeKeyEvent(display, code, down, delay):
            result = original.XTestFakeKeyEvent(display, code, down, delay)
            if down:
                os.kill(os.getpid(), signal.SIGTERM)
            return result

        @staticmethod
        def XTestFakeButtonEvent(display, button, down, delay):
            result = original.XTestFakeButtonEvent(display, button, down, delay)
            if down:
                os.kill(os.getpid(), signal.SIGTERM)
            return result

    def cancelled(*_):
        raise SystemExit(1)

    prior = signal.signal(signal.SIGTERM, cancelled)
    device.xt = CancelDuringPress()
    try:
        for action in (dict(kind="key", keys="shift+a"), dict(kind="click", x=190, y=80)):
            try:
                device.perform(action)
            except SystemExit:
                device._idle()
            else:
                raise AssertionError("Cancellation not observed")
    finally:
        device.xt = original
        signal.signal(signal.SIGTERM, prior)


def run(driver):
    wait(lambda: Path("ready").exists())
    xid = json.loads(Path("ready").read_text())
    with driver.XInput() as device:
        wait(lambda: device.focused_top() == xid)
        assert device.focus() == xid and device.at(100, 100) == xid
        assert device.at(600, 500) == 0
        for action in [
            dict(kind="click", x=-1, y=0), dict(kind="move", x=800, y=599),
            dict(kind="scroll", x=0, y=1, direction="left", amount=9),
            dict(kind="drag", x=10, y=15, end_x=10, end_y=600),
            dict(kind="key", keys="ctrl+alt+delete"), dict(kind="type", text="\0"),
            dict(kind="unknown"), dict(kind="click", x=True, y=4),
        ]:
            reject(device.perform, action)
        reject(device.perform, dict(kind="click", x=100, y=80), expected_top=xid + 1)
        reject(device.perform, dict(kind="key", keys="a"), expected_focus=xid + 1)
        assert not Path("events").exists() and not Path("text").exists()

        def events():
            return Path("events").read_text().splitlines() if Path("events").exists() else []

        for kind, x, event in [
            ("move", 70, "move"), ("click", 90, "button-release-1"),
            ("right_click", 130, "button-release-3"), ("double_click", 190, "2button-press-1"),
        ]:
            device.perform(dict(kind=kind, x=x, y=90), expected_top=xid)
            wait(lambda: event in events())
        device.perform(dict(kind="drag", x=240, y=90, end_x=300, end_y=120))
        wait(lambda: "drag" in events() and events().count("button-release-1") == 4)
        for direction in ("down", "up", "left", "right"):
            device.perform(dict(kind="scroll", x=90, y=100, direction=direction, amount=2))
            wait(lambda: events().count("scroll-" + direction) == 2)
        check_release(device)
        device.perform(dict(kind="key", keys="shift+a"))
        wait(lambda: Path("text").exists() and Path("text").read_text() == "A")
        device.perform(dict(kind="key", keys="ctrl+a"))
        clipboard = Gtk.Clipboard.get(Gdk.SELECTION_CLIPBOARD)
        clipboard.set_text("已有纯文本", -1)
        text = "多模态输入\n测试中文 2"
        device.perform(dict(kind="type", text=text), expected_focus=xid)
        wait(lambda: Path("text").read_text() == text)
        assert clipboard.wait_for_text() == "已有纯文本"
        image = GdkPixbuf.Pixbuf.new(GdkPixbuf.Colorspace.RGB, False, 8, 2, 2)
        image.fill(0x443322ff)
        clipboard.set_image(image)
        reject(device.perform, dict(kind="type", text="blocked"))
        assert clipboard.wait_is_image_available() and Path("text").read_text() == text
        clipboard.clear()
        device.perform(dict(kind="type", text="！"))
        wait(lambda: Path("text").read_text() == text + "！")
        check_cancel(device)
    print("PASS isolated X11 window identity, actions, modifiers, clipboard and multiline Chinese")


def test(mode):
    spec = importlib.util.spec_from_file_location("x11_input", MODULE)
    driver = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(driver)
    assert all(driver.validate_keys(k) for k in ("Ctrl+F", "Ctrl+Shift+s", "alt+tab", "Enter", "f5"))
    assert not any(driver.validate_keys(k) for k in ("", "Ctrl", "super+r", "alt+f2", "ctrl+alt+f1",
                                                      "Ctrl+Ctrl+a", "a b", "F13", "enter\nx", 1))
    assert all(driver.validate_text(t) for t in ("单行", "a\n\tb", "a" * 4096))
    assert not any(driver.validate_text(t) for t in ("", None, "\0", "\u202e", "a" * 4097))
    if mode == "disabled":
        reject(driver.XInput)
        print("PASS XTEST disabled")
        return
    child = subprocess.Popen([PYTHON, "-I", "-B", str(SCRIPT), "fixture"])
    try:
        run(driver)
    finally:
        child.terminate()
        child.wait(timeout=3)


if __name__ == "__main__":
    if len(sys.argv) == 1:
        isolate("test")
        isolate("disabled")
    else:
        guard()
        import gi
        gi.require_version("Gtk", "3.0")
        gi.require_version("Gdk", "3.0")
        gi.require_version("GdkX11", "3.0")
        from gi.repository import Gdk, GdkPixbuf, GdkX11, Gtk
        if sys.argv[1] == "fixture":
            fixture()
        else:
            test(sys.argv[1])
