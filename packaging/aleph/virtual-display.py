"""Private Linux display. Only the user's Aleph process can write to stdin.
X11 isolates input. Programs still run as the same OS user, not in a sandbox.
"""
import atexit
import base64
import ctypes as C
import ctypes.util
import json
import os
from pathlib import Path
import secrets
import signal
import struct
import subprocess as sp
import sys
import tempfile
import time

WIDTH, HEIGHT = 1280, 800
CHILDREN = []
APPS = {
    "browser": ("chromium", "google-chrome-stable", "brave-browser", "brave", "firefox"),
    "editor": ("mousepad", "gnome-text-editor", "xed", "geany"),
    "files": ("thunar", "nautilus", "pcmanfm"),
    "writer": ("libreoffice",),
    "calc": ("libreoffice",),
}


def binary(names):
    for name in names:
        # The packaged X server on a test host may sit outside /usr/bin.
        choices = [Path("/usr/bin") / name]
        if name == "Xvfb":
            choices.extend(Path(d) / name for d in os.environ["PATH"].split(":") if d.startswith("/"))
        for candidate in choices:
            if candidate.is_file() and os.access(candidate, os.X_OK):
                return str(candidate)
    return None


def spawn(argv):
    proc = sp.Popen(argv, stdin=sp.DEVNULL, stdout=sp.DEVNULL, stderr=sp.DEVNULL,
                    start_new_session=True, close_fds=True)
    CHILDREN.append(proc)
    return proc


def reply(data):
    print(json.dumps(data, ensure_ascii=True, separators=(",", ":")), flush=True)


def check_children():
    for proc in CHILDREN[:]:
        if proc.poll() is not None:
            CHILDREN.remove(proc)


def teardown():
    # A quit may arrive both through EOF and the process group's SIGTERM.
    # Do not let a second signal interrupt cleanup and orphan the X server.
    signal.signal(signal.SIGTERM, signal.SIG_IGN)
    signal.signal(signal.SIGINT, signal.SIG_IGN)
    for proc in reversed(CHILDREN):
        if proc.poll() is None:
            try:
                os.killpg(proc.pid, signal.SIGTERM)
            except ProcessLookupError:
                pass
    for proc in CHILDREN:
        try:
            proc.wait(timeout=0.6)
        except sp.TimeoutExpired:
            proc.kill()
            proc.wait()
    CHILDREN.clear()


def setup(root):
    xvfb = binary(["Xvfb"])
    if not xvfb or not binary(["dbus-daemon"]):
        raise RuntimeError("deps")
    for folder in ("runtime", "config", "cache", "data", "home"):
        (root / folder).mkdir(mode=0o700)
    number = 1100 + secrets.randbelow(14000)
    while Path("/tmp/.X11-unix/X" + str(number)).exists() or Path(f"/tmp/.X{number}-lock").exists():
        number = 1100 + secrets.randbelow(14000)
    auth = root / "auth"
    def field(buf):
        return struct.pack(">H", len(buf)) + buf
    auth.write_bytes(struct.pack(">H", 65535) + field(b"") + field(str(number).encode()) +
                     field(b"MIT-MAGIC-COOKIE-1") + field(secrets.token_bytes(16)))
    env = dict(DISPLAY=f":{number}", XAUTHORITY=str(auth), XDG_SESSION_TYPE="x11",
               XDG_RUNTIME_DIR=str(root / "runtime"), HOME=str(root / "home"),
               XDG_CONFIG_HOME=str(root / "config"), XDG_CACHE_HOME=str(root / "cache"),
               XDG_DATA_HOME=str(root / "data"), GDK_BACKEND="x11", QT_QPA_PLATFORM="xcb",
               MOZ_ENABLE_WAYLAND="0", GTK_A11Y="always",
               DBUS_SESSION_BUS_ADDRESS="unix:path=" + str(root / "bus"))
    os.environ.update(env)
    os.chdir(env["HOME"])
    server = spawn([xvfb, env["DISPLAY"], "-screen", "0", f"{WIDTH}x{HEIGHT}x24",
                    "-auth", str(auth), "-nolisten", "tcp", "-noreset", "-extension", "MIT-SHM"])
    spawn(["/usr/bin/dbus-daemon", "--session", "--nofork", "--nopidfile",
           "--address=" + env["DBUS_SESSION_BUS_ADDRESS"]])
    for _ in range(150):
        if server.poll() is not None:
            raise RuntimeError("display")
        if Path(f"/tmp/.X11-unix/X{number}").is_socket() and (root/"bus").is_socket():
            break
        time.sleep(0.02)
    else:
        raise RuntimeError("display")
    wm = binary(["openbox", "xfwm4", "fluxbox"])
    if wm:
        spawn([wm] + (["--sm-disable"] if wm.endswith("openbox") else []))
    return server, env


def run(root):
    server, env = setup(root)
    import gi
    gi.require_version("Gtk", "3.0")
    gi.require_version("Gdk", "3.0")
    from gi.repository import Gtk, Gdk, GLib
    x11 = C.CDLL("libX11.so.6")
    test = C.CDLL("libXtst.so.6")
    x11.XOpenDisplay.restype = C.c_void_p
    display = C.c_void_p(x11.XOpenDisplay(None))
    if not display.value or not Gdk.get_default_root_window():
        raise RuntimeError("display")
    # The Xvfb root belongs to this session. Keep an empty desktop neutral
    # even on minimal Omarchy installations without xsetroot.
    x11.XDefaultRootWindow.restype = C.c_ulong
    root_xid = C.c_ulong(x11.XDefaultRootWindow(display))
    x11.XSetWindowBackground(display, root_xid, C.c_ulong(0xE2E6EC))
    x11.XClearWindow(display, root_xid)
    x11.XFlush(display)
    x11.XStringToKeysym.restype = C.c_ulong
    x11.XKeysymToKeycode.restype = C.c_ubyte
    def key(name):
        sym = x11.XStringToKeysym(name.encode("ascii"))
        code = x11.XKeysymToKeycode(display, C.c_ulong(sym))
        if not code:
            raise ValueError()
        return code
    def chord(names):
        codes = [key(n) for n in names]
        for pressed, seq in [(1, codes), (0, reversed(codes))]:
            for code in seq:
                test.XTestFakeKeyEvent(display, code, pressed, 0)
        x11.XFlush(display)
    def grab(preview=False):
        pix = Gdk.pixbuf_get_from_window(Gdk.get_default_root_window(), 0, 0, WIDTH, HEIGHT)
        if pix is None:
            raise ValueError()
        if preview:
            from gi.repository import GdkPixbuf
            pix = pix.scale_simple(416, 260, GdkPixbuf.InterpType.BILINEAR)
        ok, data = pix.save_to_bufferv("jpeg", ["quality"], ["65" if preview else "78"])
        if not ok:
            raise ValueError()
        return base64.b64encode(data).decode("ascii")
    apps = {name: binary(options) for name, options in APPS.items()}
    def fit_new_window():
        # Only touch the first window on a new desktop, never a document the
        # owner has already placed. A WM without EWMH can simply ignore this.
        screen = Gdk.Screen.get_default()
        if not screen or screen.get_active_window() is not None:
            return
        attempts = 0
        def fit():
            nonlocal attempts
            attempts += 1
            active = screen.get_active_window()
            if active is None:
                return attempts < 25
            if active.get_width() > 320 and active.get_height() > 240:
                active.maximize()
            return False
        GLib.timeout_add(100, fit)
    # Resolve only the control a person demonstrated. No text value, window
    # title, URL, clipboard, document body, or raw key event goes into a lesson.
    def control(x, y):
        try:
            gi.require_version("Atspi", "2.0")
            from gi.repository import Atspi
            Atspi.set_timeout(90, 150)
            desktop = Atspi.get_desktop(0)
            for i in range(min(desktop.get_child_count(), 30)):
                app = desktop.get_child_at_index(i)
                for j in range(min(app.get_child_count(), 8)):
                    node = app.get_child_at_index(j)
                    if not node.get_state_set().contains(Atspi.StateType.ACTIVE):
                        continue
                    deadline = time.monotonic() + 0.18
                    for _ in range(18):
                        if time.monotonic() >= deadline:
                            break
                        comp = node.get_component_iface()
                        if not comp:
                            break
                        child = comp.get_accessible_at_point(x, y, Atspi.CoordType.SCREEN)
                        if child is None or child == node:
                            break
                        node = child
                    role = node.get_role_name()
                    if role in ("push button", "menu item", "check box", "radio button",
                                "toggle button", "page tab", "menu"):
                        return {"role": role, "label": " ".join((node.get_name() or "").split())[:80]}
                    if role in ("entry", "text", "password text", "editable text"):
                        return {"role": "field", "label": ""}
                    return None
        except Exception:
            # Applications without accessibility support still accept input.
            return None
        return None

    def handle(req):
        kind = req["kind"]
        if kind in ("frame", "preview"):
            return {"frame": grab(kind == "preview")}
        if kind == "launch":
            which = req["app"]
            exe = apps.get(which)
            if not exe:
                raise ValueError()
            cmd = [exe]
            if which == "browser":
                if exe.endswith("firefox"):
                    profile = root / "firefox"
                    profile.mkdir(exist_ok=True)
                    cmd += ["--no-remote", "--profile", str(profile), "about:blank"]
                else:
                    cmd += ["--ozone-platform=x11", "--no-first-run", "--no-default-browser-check",
                            "--disable-dev-shm-usage", "--disable-background-networking", "--disable-sync",
                            "--force-renderer-accessibility", "--password-store=basic",
                            "--user-data-dir=" + str(root/"browser"), "--start-maximized", "about:blank"]
            elif which in ("writer", "calc"):
                cmd += ["-env:UserInstallation=" + (root/"office").as_uri(), "--"+which]
            elif exe.endswith("mousepad"):
                cmd += ["--disable-server"]
            fit_new_window()
            proc = spawn(cmd)
            time.sleep(0.12)
            if proc.poll() not in (0, None):
                raise ValueError()
        elif kind == "click":
            x,y=int(req["x"]),int(req["y"])
            if not 0<=x<WIDTH or not 0<=y<HEIGHT:
                raise ValueError()
            target = control(x, y) if req.get("describe") and req["button"] in (1, 3) else None
            test.XTestFakeMotionEvent(display, 0, x, y, 0)
            for down in (1, 0):
                test.XTestFakeButtonEvent(display, int(req["button"]), down, 0)
            x11.XFlush(display)
            if target:
                return {"target": target}
        elif kind == "key":
            chord(req["keys"])
        elif kind == "paste":
            # Never touch the clipboard of the caller's display.
            Gtk.Clipboard.get(Gdk.SELECTION_CLIPBOARD).set_text(req["text"], -1)
            chord(["Control_L", "v"])
        else:
            raise ValueError()
        return {}
    loop = GLib.MainLoop()
    def stop():
        loop.quit()
        return False
    # Request a graceful exit from the GLib main thread, including during
    # a frame write. PyGObject may otherwise handle SystemExit in a callback.
    GLib.unix_signal_add(GLib.PRIORITY_HIGH, signal.SIGTERM, stop)
    GLib.unix_signal_add(GLib.PRIORITY_HIGH, signal.SIGINT, stop)
    def read(_fd, _condition):
        if _condition & (GLib.IO_HUP | GLib.IO_ERR | GLib.IO_NVAL):
            return stop()
        line = sys.stdin.readline(64000)
        if not line:
            loop.quit()
            return False
        try:
            reply({"ok": True, **handle(json.loads(line))})
        except (BrokenPipeError, ConnectionResetError):
            return stop()
        except Exception:
            try:
                reply({"ok": False})
            except OSError:
                return stop()
        return True
    def alive():
        check_children()
        if server.poll() is not None:
            loop.quit()
            return False
        return True
    GLib.io_add_watch(sys.stdin, GLib.IO_IN | GLib.IO_HUP, read)
    GLib.timeout_add_seconds(1, alive)
    reply({"ok": True, "env": env, "apps": [k for k,v in apps.items() if v]})
    loop.run()


def quit_session(*_):
    raise SystemExit(0)


if __name__ == "__main__":
    os.umask(0o077)
    atexit.register(teardown)
    signal.signal(signal.SIGTERM, quit_session)
    signal.signal(signal.SIGINT, quit_session)
    with tempfile.TemporaryDirectory(prefix="aleph-x-", dir="/tmp") as name:
        try:
            run(Path(name))
        except Exception:
            reply({"ok": False})
        finally:
            teardown()
