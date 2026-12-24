"""Run with /usr/bin/python3 -I -B scripts/test/uos-desktop-window.test.py /path/to/desktop_access.py."""
import importlib.util
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time

SCRIPT = str(Path(__file__).resolve())
PYTHON = "/usr/bin/python3"


def isolated(module):
    with tempfile.TemporaryDirectory() as home:
        env = dict(HOME=home, XDG_RUNTIME_DIR=home, PATH=os.environ["PATH"],
                   LANG="C.UTF-8", GDK_BACKEND="x11", XDG_SESSION_TYPE="x11",
                   NO_AT_BRIDGE="0", GTK_MODULES="gail:atk-bridge")
        subprocess.run(["dbus-run-session", "--", "xvfb-run", "-a", PYTHON, "-I", "-B", SCRIPT,
                        module, "test"], env=env, cwd=home, timeout=80, check=True)


def fixture():
    window = Gtk.Window(title="测试文档")
    box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL)
    window.add(box)
    button = Gtk.Button(label="Click <b>me</b>")
    button.connect("clicked", lambda _: Path("clicked").touch())
    box.add(button)
    for name in ("empty", "filled", "hidden"):
        field = Gtk.Entry()
        field.get_accessible().set_name(name)
        if name == "filled":
            field.set_text("kept")
        if name == "hidden":
            field.set_visibility(False)
        field.connect("changed", lambda w: Path("typed").write_text(w.get_text()))
        box.add(field)
    window.show_all()

    def update():
        if Path("change").exists():
            window.set_title("切换后的文档")
            Path("changed").touch()
            return False
        return True

    GLib.timeout_add(20, update)
    Path("ready").touch()
    Gtk.main()


def test(module, child):
    spec = importlib.util.spec_from_file_location("desktop_access", module)
    driver = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(driver)
    assert driver.execute({"action": "inspect"})["error"] == "no_supported_window"
    # 仅在独立测试进程允许自己的单个 GTK 夹具。正式模块没有任何放行参数。
    driver._ALLOWED = {os.path.realpath(PYTHON)}

    def send(allow=True, change=False, **request):
        def respond():
            for widget in Gtk.Window.list_toplevels():
                if isinstance(widget, Gtk.Dialog) and widget.get_title() == "AIbuddy · 本次电脑操作授权":
                    if change:
                        Path("change").touch()
                        wait_file("changed")
                    widget.response(Gtk.ResponseType.ACCEPT if allow else Gtk.ResponseType.CANCEL)
                    return False
            return True
        timer = GLib.timeout_add(50, respond)
        result = driver.execute(request)
        if GLib.MainContext.default().find_source_by_id(timer):
            GLib.source_remove(timer)
        return result

    assert send(action="inspect", allow=False)["error"] == "denied"
    result = send(action="inspect")
    assert result["ok"], result
    assert {item["name"] for item in result["elements"]} == {"empty", "Click <b>me</b>"}
    ids = {item["role"]: item["element_id"] for item in result["elements"]}
    click = dict(action="click", window_id=result["window_id"], element_id=ids["button"])
    write = dict(action="type", window_id=result["window_id"], element_id=ids["entry"])
    assert send(**write, text="")["error"] == "invalid_request"
    assert send(**write, text="x\n")["error"] == "invalid_request"
    assert send(**write, text="拒绝", allow=False)["error"] == "denied"
    assert not Path("typed").exists()
    assert send(**write, text="中文 Demo")["ok"]
    wait_file("typed")
    assert send(**write, text="replace")["error"] == "target_changed"
    assert Path("typed").read_text() == "中文 Demo"
    assert send(**click, allow=False)["error"] == "denied"
    assert not Path("clicked").exists()
    assert send(**click)["ok"]
    wait_file("clicked")
    Path("clicked").unlink()
    assert send(**click, change=True)["error"] == "target_changed"
    assert not Path("clicked").exists()
    assert send(**click)["error"] == "target_changed"
    assert child.poll() is None
    print("PASS: isolated GTK inspect, click, UTF-8, refusal, private fields and changed window", flush=True)
    assert driver.execute({"action": "inspect"})["error"] == "denied"
    print("PASS: GTK timeout")


def wait_file(name):
    for _ in range(150):
        if Path(name).exists():
            return
        time.sleep(0.02)
    raise TimeoutError(name)


if __name__ == "__main__":
    module = str(Path(sys.argv[1]).resolve())
    if len(sys.argv) == 2:
        isolated(module)
    else:
        display = os.environ["DISPLAY"].lstrip(":")
        pid = Path("/tmp/.X%s-lock" % display).read_text().strip()
        assert Path("/proc/%s/comm" % pid).read_text().strip() == "Xvfb"
        assert Path.cwd() == Path(os.environ["HOME"]) == Path(os.environ["XDG_RUNTIME_DIR"])
        import gi
        gi.require_version("Gtk", "3.0")
        from gi.repository import Gtk, GLib
        if sys.argv[2] == "fixture":
            fixture()
        else:
            proc = subprocess.Popen([PYTHON, "-I", "-B", SCRIPT, module, "fixture"])
            try:
                wait_file("ready")
                time.sleep(0.6)
                test(module, proc)
            finally:
                proc.terminate()
                proc.wait(timeout=3)
