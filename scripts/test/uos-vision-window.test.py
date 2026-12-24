"""End-to-end visual checks only in a fresh, private Xvfb and DBus session."""
import base64
import shutil
import tarfile
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time

PYTHON = '/usr/bin/python3'
SCRIPT = Path(__file__).resolve()
BASE = SCRIPT.parents[2] / 'packages/desktop/resources/uos-desktop'


def wait(path):
    for _ in range(180):
        if Path(path).exists():
            return
        time.sleep(.03)
    raise AssertionError(path)


def fixture():
    window = Gtk.Window(title="隔离桌面")
    window.set_decorated(False)
    window.move(0, 0)
    window.set_default_size(WIDTH, HEIGHT)
    box = Gtk.Fixed()
    target = Gtk.EventBox()
    target.set_size_request(42, 36)
    css = Gtk.CssProvider()
    css.load_from_data(b'* { background-color: #09ed44; }')
    target.get_style_context().add_provider(css, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION)
    target.connect('button-press-event', lambda *_: Path('clicked').touch())
    box.put(target, WIDTH-215, HEIGHT-120)
    field = Gtk.Entry()
    field.set_size_request(340, 48)
    field.connect('changed', lambda w: Path('input').write_text(w.get_text()))
    box.put(field, 450, 390)
    window.add(box)
    window.show_all()
    window.get_window().focus(Gdk.CURRENT_TIME)
    field.grab_focus()

    def change():
        if Path('change').exists():
            css.load_from_data(b'* { background-color: #000000; }')
            GLib.timeout_add(110, lambda: Path('changed').touch())
            return False
        return True

    GLib.timeout_add(30, change)
    GLib.timeout_add(200, lambda: Path('ready').touch())
    Gtk.main()


def check():
    # 与成包一致的本机 x64 驱动副本，禁止从 PATH 或用户目录寻找可执行文件。
    runtime = Path.cwd() / 'package'
    runtime.mkdir()
    for script in BASE.glob('*.py'):
        shutil.copy(script, runtime)
    archive = BASE.parent / 'uos-runtime' / 'cua-driver-0.85.0-linux-x64.tar.gz'
    with tarfile.open(archive) as tf:
        member = tf.getmember('cua/cua-driver')
        assert member.isfile()
        path = runtime / member.name
        path.parent.mkdir()
        with tf.extractfile(member) as binary, path.open('wb') as output:
            shutil.copyfileobj(binary, output)
        path.chmod(0o755)
    sys.path.insert(0, str(runtime))
    import vision_access as driver

    prompts = []

    def run(name, frame=None, allow=True, change=False, **kwargs):
        def consent():
            for window in Gtk.Window.list_toplevels():
                if isinstance(window, Gtk.Dialog) and window.get_title() == 'AIbuddy · 通用电脑操作':
                    prompts.append(name)
                    if kwargs.get('_offer_task'):
                        assert window.get_widget_for_response(Gtk.ResponseType.YES).get_label() == '允许本次任务'
                    if change:
                        Path('change').touch()
                        wait('changed')
                    window.response(Gtk.ResponseType.YES if allow == 'task' else
                                    Gtk.ResponseType.ACCEPT if allow else Gtk.ResponseType.CANCEL)
                    return False
            return True
        handle = GLib.timeout_add(95, consent)
        request = dict(kwargs, action=name, _expires=time.monotonic()+120, _frame=frame)
        result = driver.execute(request)
        if GLib.MainContext.default().find_source_by_id(handle):
            GLib.source_remove(handle)
        return result

    assert run("screenshot", allow=False) == dict(ok=False, error="denied")
    snap = run("screenshot")
    assert snap['ok'], snap.get('error')
    raw = base64.b64decode(snap['_image'])
    assert raw.startswith(b'\xff\xd8') and len(raw) <= driver.LIMIT
    loader = GdkPixbuf.PixbufLoader.new_with_type("jpeg")
    loader.write(raw)
    loader.close()
    pixels = loader.get_pixbuf()
    w, h = pixels.get_width(), pixels.get_height()
    assert (w,h) == (snap['width'],snap['height']) and w == min(WIDTH, 1440)
    rgb = pixels.get_pixels()
    # 仅由收到的缩略图找绿色目标，不把夹具物理坐标交给执行器。
    targets = [(x,y) for y in range(0,h,3) for x in range(0,w,3)
               if rgb[y*pixels.get_rowstride()+3*x] < 40 and rgb[y*pixels.get_rowstride()+3*x+1] > 200]
    assert targets
    point = dict(x=sum(x for x,_ in targets)//len(targets), y=sum(y for _,y in targets)//len(targets))
    frame = snap['_frame']
    assert run('click', frame, allow=False, **point)['error'] == 'denied'
    assert not Path('clicked').exists()
    out = run('click', frame, **point)
    assert out['ok'], out
    wait('clicked')
    print('PASS private JPEG, denied action and scaled click', w, h, point, flush=True)
    shot = run('screenshot')
    out = run('type', shot['_frame'], text="内网测试 OK")
    assert out['ok'], out
    wait('input')
    assert Path('input').read_text() == "内网测试 OK"
    shot = run('screenshot', allow='task', _offer_task=True, _project="隔离项目")
    assert shot.get('_approved_task')
    prompts.clear()
    Path('clicked').unlink()
    # 首次检查后撤销的完全访问不能继续发送鼠标或按键。该临时 HOME 没有授权记录。
    out = run('click', shot['_frame'], _authorized=True, _full_access=[os.getcwd(), os.getcwd()], **point)
    assert out.get('error') == 'access_revoked' and not Path('clicked').exists(), out
    out = run('click', shot['_frame'], _authorized=True, **point)
    assert out['ok'], out
    wait('clicked')
    shot = run('screenshot', _authorized=True)
    assert shot['ok'] and not prompts, prompts
    Path('clicked').unlink()
    out = run('click', shot['_frame'], change=True, **point)
    assert out.get('error') == "target_changed", out
    assert not Path('clicked').exists()
    assert run('click', shot['_frame'], **point).get("error") == "target_changed"
    print('PASS Chinese input and changed target refused', WIDTH, HEIGHT)


if __name__ == '__main__':
    if len(sys.argv) == 1:
        for resolution in ('1366x768', '1920x1080', '2560x1440', '3840x2160'):
            with tempfile.TemporaryDirectory() as home:
                subprocess.run(['dbus-run-session','--','xvfb-run','-a','-s','-screen 0 '+resolution+'x24 -nolisten tcp',
                            PYTHON,'-I','-B',str(SCRIPT),'test'], cwd=home, check=True, timeout=90,
                           env=dict(HOME=home, XDG_RUNTIME_DIR=home, PATH=os.environ['PATH'], LANG='C.UTF-8',
                                    GDK_BACKEND='x11', NO_AT_BRIDGE='1', XDG_SESSION_TYPE='x11'))
    else:
        pid = Path('/tmp/.X%s-lock' % os.environ['DISPLAY'].lstrip(':')).read_text().strip()
        assert Path('/proc/%s/comm' % pid).read_text().strip() == 'Xvfb'
        assert Path.cwd() == Path(os.environ['HOME']) == Path(os.environ['XDG_RUNTIME_DIR'])
        import gi
        gi.require_version("Gtk","3.0")
        from gi.repository import Gtk, Gdk, GLib, GdkPixbuf
        root = Gdk.get_default_root_window()
        WIDTH, HEIGHT = root.get_width(), root.get_height()
        if sys.argv[1] == 'fixture':
            fixture()
        else:
            proc = subprocess.Popen([PYTHON,'-I','-B',str(SCRIPT),'fixture'])
            try:
                wait('ready')
                check()
            finally:
                proc.terminate()
                proc.wait(timeout=5)
