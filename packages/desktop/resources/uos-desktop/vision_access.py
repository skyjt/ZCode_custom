"""One local X11 observation or action. No saved screen files or network transport."""
import base64
import fcntl
import json
import os
import signal
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from x11_input import XInput

LIMIT = 145 * 1024
COLS, ROWS = 192, 112
NAMES = {"click": "单击", "double_click": "双击", "right_click": "右键单击",
         "move": "移动鼠标", "drag": "拖动", "scroll": "滚动", "key": "按键", "type": "输入文字"}
DIRECTIONS = {"up": "向上", "down": "向下", "left": "向左", "right": "向右"}


def fit(pixels, max_width, max_height):
    width, height = pixels.get_width(), pixels.get_height()
    ratio = min(max_width / width, max_height / height, 1)
    if ratio == 1:
        return pixels.copy()
    return pixels.scale_simple(max(1, round(width * ratio)), max(1, round(height * ratio)),
                               GdkPixbuf.InterpType.BILINEAR)


def capture(action=None, need_preview=True):
    root = Gdk.get_default_root_window()
    width, height = root.get_width(), root.get_height()
    if root.get_scale_factor() != 1 or width * height > 16777216 or min(width, height) < 100:
        raise RuntimeError("unsupported_display")
    pixels = Gdk.pixbuf_get_from_window(root, 0, 0, width, height)
    if not pixels or (pixels.get_width(), pixels.get_height()) != (width, height):
        raise RuntimeError("capture_failed")
    # 在原图上完成唯一一次物理坐标采样，再生成可传输的等比例缩略图。
    sample = pixels.scale_simple(COLS, ROWS, GdkPixbuf.InterpType.BILINEAR)
    rgb, channels = sample.get_pixels(), sample.get_n_channels()
    values = bytes((rgb[i] + 2 * rgb[i+1] + rgb[i+2]) // 4 for i in range(0, len(rgb), channels))
    frame = dict(width=width, height=height, sample=base64.b64encode(values).decode("ascii"))
    if action:
        # 4K 下小按钮会被全屏摘要平均掉。在授权前后比较指针周边的原始颜色，
        # 仅在本进程保留局部像素，避免缩略图掩盖变化或等亮度的按钮变色。
        patches = []
        for x, y in points(action):
            left, top = max(0, x-20), max(0, y-20)
            area = pixels.new_subpixbuf(left, top, min(width, x+20)-left, min(height, y+20)-top)
            patches.append(area.copy().get_pixels())
        frame["patches"] = patches
    return (fit(pixels, 1440, 1080) if need_preview else None), frame


def encode(pixels):
    # 必须以实际发送的 JPEG 尺寸描述坐标，不能再让上层媒体预算二次缩放。
    for _ in range(4):
        for quality in ("88", "75", "58"):
            ok, data = pixels.save_to_bufferv("jpeg", ["quality"], [quality])
            if ok and len(data) <= LIMIT:
                return pixels, base64.b64encode(data).decode("ascii")
        pixels = fit(pixels, int(pixels.get_width() * .78), int(pixels.get_height() * .78))
    raise RuntimeError("image_too_large")


def project(request):
    frame = request["_frame"]
    action = dict(kind=request["action"])
    for key in ("x", "y", "end_x", "end_y"):
        if key in request:
            size = "width" if key.endswith("x") else "height"
            limit = frame["image_" + size]
            if type(request[key]) is not int or not 0 <= request[key] < limit:
                raise ValueError("invalid_point")
            action[key] = int((request[key] + .5) * frame[size] / limit)
    for key in ("text", "keys", "direction", "amount"):
        if key in request:
            action[key] = request[key]
    return action


def points(action):
    if "x" in action:
        yield action["x"], action["y"]
    if "end_x" in action:
        yield action["end_x"], action["end_y"]


def compatible(before, after, action):
    if any(before[key] != after[key] for key in ("width", "height")):
        return False
    if "patches" in before:
        for first, last in zip(before["patches"], after["patches"]):
            if sum(abs(a-b) > 32 for a, b in zip(first, last)) > len(first) * .04:
                return False
    old, new = (base64.b64decode(s["sample"]) for s in (before, after))
    diff = [abs(a-b) for a, b in zip(old, new)]
    if sum(diff) > 18 * COLS * ROWS:
        return False
    for x, y in points(action):
        col, row = x * COLS // before["width"], y * ROWS // before["height"]
        near = [diff[r * COLS + c] for r in range(max(0,row-2), min(row+3,ROWS))
                for c in range(max(0,col-2), min(col+3,COLS))]
        if max(near) > 75 or sum(near) > 14 * len(near):
            return False
    return True


def preview(pixels, frame, action):
    root = Gdk.get_default_root_window()
    image = fit(pixels, min(740, int(root.get_width() * .75)),
                int(root.get_height() * (.38 if action.get("text") else .52)))
    width, height = image.get_width(), image.get_height()
    for index, (x, y) in enumerate(points(action)):
        cx, cy = x * width // frame["width"], y * height // frame["height"]
        color = 0xef4136ff if index == 0 else 0x009dffff
        for dx, dy in ((0, 1), (1, 0)):
            for offset in range(-13, 14):
                if abs(offset) < 3:
                    continue
                for side in range(-2, 3):
                    ix, iy = cx + dx * offset + dy * side, cy + dy * offset + dx * side
                    if 0 <= ix < width and 0 <= iy < height:
                        image.new_subpixbuf(ix, iy, 1, 1).fill(color if abs(side) < 2 else 0xffffffff)
    return image


def describe(action):
    kind = action["kind"]
    if kind == "key":
        return "向当前焦点窗口发送按键    " + action["keys"]
    if kind == "type":
        return "向当前焦点窗口粘贴下方文字。将临时使用剪贴板，内容可能进入历史或替换原文本。"
    detail = "红色标记处" + NAMES[kind]
    if kind == "drag":
        detail = "从红色标记拖到蓝色标记"
    if kind == "scroll":
        detail += "    %s %d 格" % (DIRECTIONS[action["direction"]], action["amount"])
    return detail + "    " + " → ".join("(%s, %s)" % p for p in points(action))


def approve(pixels, frame, action, deadline, project=None):
    share = not action
    dialog = Gtk.Dialog(title="AIbuddy · 通用电脑操作", modal=True)
    dialog.set_keep_above(True)
    dialog.set_border_width(14)
    dialog.set_position(Gtk.WindowPosition.CENTER)
    dialog.add_button("拒绝", Gtk.ResponseType.CANCEL)
    if share:
        dialog.add_button("3 秒后重拍", Gtk.ResponseType.APPLY)
    dialog.add_button("仅发送这张图" if share else "仅执行这一次", Gtk.ResponseType.ACCEPT)
    if share and project:
        grant = dialog.add_button("允许本次任务", Gtk.ResponseType.YES)
        grant.get_style_context().add_class("suggested-action")
    dialog.set_default_response(Gtk.ResponseType.CANCEL)
    body = dialog.get_content_area()
    body.set_spacing(10)

    def label(value):
        widget = Gtk.Label(label=value, xalign=0)
        widget.set_max_width_chars(50)
        widget.set_line_wrap(True)
        widget.set_line_wrap_mode(2)
        body.add(widget)

    if share and project:
        # 项目名来自本机路径，不能让其中的换行或方向控制字符伪造授权说明。
        name = "".join(ch for ch in project if ch.isprintable())[:36]
        label("允许「" + name + "」的本次任务操作电脑？")
        label("允许后，当前模型可反复接收完整桌面截图，操作鼠标、键盘和剪贴板，不再逐次询问。请先隐藏敏感信息。")
    else:
        label("将这张完整桌面截图发送给当前模型？请检查其他窗口、通知和敏感信息。" if share
              else describe(action))
    body.add(Gtk.Image.new_from_pixbuf(preview(pixels, frame, action)))
    if action.get("text"):
        box = Gtk.ScrolledWindow()
        box.set_policy(Gtk.PolicyType.NEVER, Gtk.PolicyType.AUTOMATIC)
        box.set_min_content_height(82)
        text = Gtk.TextView(editable=False, cursor_visible=False)
        text.set_wrap_mode(Gtk.WrapMode.WORD_CHAR)
        text.get_buffer().set_text(action["text"])
        box.add(text)
        body.add(box)
    if share and project:
        label("在 AIbuddy 停止任务可撤销。任务结束自动失效。30 秒未确认将拒绝。")
    else:
        label("本机单次授权，30 秒内未确认将拒绝。" if share else "操作会立即生效。请检查目标，30 秒内未确认将拒绝。")
    dialog.show_all()
    timer = GLib.timeout_add(max(1, int(1000 * (deadline-time.monotonic()))),
                             lambda: dialog.response(Gtk.ResponseType.CANCEL))
    try:
        response = dialog.run()
        return response if time.monotonic() < deadline else Gtk.ResponseType.CANCEL
    finally:
        if GLib.MainContext.default().find_source_by_id(timer):
            GLib.source_remove(timer)
        dialog.destroy()
        Gdk.Display.get_default().sync()


def observe(device, request):
    project = request.get("_project") if request.get("_offer_task") else None
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        focus = device.focus()
        pixels, frame = capture()
        pixels, image = encode(pixels)
        frame.update(focus=focus, image_width=pixels.get_width(), image_height=pixels.get_height())
        response = (Gtk.ResponseType.ACCEPT if request.get("_authorized")
                    else approve(pixels, frame, {}, deadline, project))
        approved_task = bool(project) and response == Gtk.ResponseType.YES
        if approved_task or response == Gtk.ResponseType.ACCEPT:
            return dict(ok=True, width=pixels.get_width(), height=pixels.get_height(),
                        _frame=frame, _image=image, _approved_task=approved_task)
        if response != Gtk.ResponseType.APPLY or time.monotonic()+3 > deadline:
            break
        time.sleep(3)
    return dict(ok=False, error="denied")


def act(device, request):
    frame = request["_frame"]
    action = project(request)
    keyboard = action["kind"] in ("key", "type")
    targets = [device.at(x,y) for x,y in points(action)]
    stale = dict(ok=False, error="target_changed")
    if keyboard and (frame["focus"] <= 1 or device.focus() != frame["focus"]):
        return stale
    authorized = request.get("_authorized") is True
    pixels, current = capture(action, need_preview=not authorized)
    if not compatible(frame, current, action):
        return stale
    if not authorized:
        response = approve(pixels, current, action, time.monotonic()+30)
        if response != Gtk.ResponseType.ACCEPT:
            return dict(ok=False, error="denied")
        # 仅弹窗模式等待窗口管理器恢复焦点，任务授权下无需这段等待。
        time.sleep(.18)

    def recheck():
        # 授权弹窗关闭或驱动启动期间目标可能变化。要在最后一次发出输入前重新取样。
        _, checked = capture(action, need_preview=False)
        if time.monotonic() >= request["_expires"] or not compatible(current, checked, action):
            raise RuntimeError("target_changed")
        if request.get("_full_access"):
            from vision_tools import full_access_allowed
            if not full_access_allowed(*request["_full_access"]):
                raise RuntimeError("access_revoked")

    if keyboard:
        recheck()
        device.perform(action, expected_focus=frame["focus"])
    elif os.uname().machine == "x86_64":
        from cua_driver import perform_pointer
        perform_pointer(device, action, targets, recheck=recheck)
    else:
        # 旧架构没有 x64 可执行文件，保留原生 X11 输入路径，不对失败动作做回退重放。
        recheck()
        if targets != [device.at(x,y) for x,y in points(action)]:
            return stale
        device.perform(action, expected_top=targets[0])
    return dict(ok=True, status="input_sent", verify="Use a new screenshot to check the result. Never repeat blindly.")


def load_gtk():
    global Gdk, GdkPixbuf, GLib, Gtk
    # 只给 Debian 10 同 ABI 的缺包镜像提供应用私有绑定，不更改系统库搜索路径。
    private = os.path.join(os.path.dirname(os.path.abspath(__file__)), "gtk37")
    try:
        import gi
        gi.require_version("Gtk", "3.0")
    except (ImportError, ValueError):
        if (sys.version_info[:2] != (3, 7) or os.uname().machine != "x86_64"
                or not os.path.isdir(private)):
            raise RuntimeError("gtk_bindings_missing")
        import ctypes
        os.environ["GI_TYPELIB_PATH"] = os.path.join(private, "girepository-1.0")
        if "gi" not in sys.modules:
            ctypes.CDLL(os.path.join(private, "libgirepository-1.0.so.1"))
            sys.path.append(private)
        import gi
        gi.require_version("Gtk", "3.0")
    gi.require_version("Gdk", "3.0")
    gi.require_version("GdkPixbuf", "2.0")
    from gi.repository import Gdk, GdkPixbuf, GLib, Gtk
    if not Gtk.init_check(None)[0]:
        raise RuntimeError("x11_unavailable")
    return "gtk37" if os.path.abspath(gi.__file__).startswith(private + os.sep) else "system"


def execute(request):
    os.environ.update(GDK_BACKEND="x11", GDK_SCALE="1", NO_AT_BRIDGE="1")
    try:
        # 仅在执行期间互斥，避免并行项目相互截取授权窗口或同时注入按键。
        with open(__file__, "rb") as lock, XInput() as device:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            load_gtk()
            if request["action"] == "screenshot":
                return observe(device, request)
            return act(device, request)
    except BlockingIOError:
        return dict(ok=False, error="busy")
    except (RuntimeError, ValueError) as error:
        return dict(ok=False, error=str(error) if str(error).isidentifier() else "unavailable")
    except Exception:
        return dict(ok=False, error="unavailable")


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(1))
    print(json.dumps(execute(json.load(sys.stdin)), ensure_ascii=True))
