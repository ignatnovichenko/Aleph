"""Private Linux display. Only the user's Aleph process can write to stdin.
X11 isolates input. Programs still run as the same OS user, not in a sandbox.
"""
import atexit
import base64
import ctypes as C
import ctypes.util
import json
import hashlib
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
    def grab(preview=False, regions=()):
        pix = Gdk.pixbuf_get_from_window(Gdk.get_default_root_window(), 0, 0, WIDTH, HEIGHT)
        if pix is None:
            raise ValueError()
        # Remove private pixels before scaling, encoding, or leaving this process.
        for region in regions:
            x, y, w, h = (region[k] for k in ("x", "y", "width", "height"))
            if not (0 <= x < x+w <= WIDTH and 0 <= y < y+h <= HEIGHT):
                raise ValueError()
            pix.new_subpixbuf(x, y, w, h).fill(0x171719ff)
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

    # A narrowly typed program, evaluated here on the display where the
    # demonstration took place. Never execute strings, send Enter, follow a
    # recorded coordinate or put a parameter in the system clipboard.
    ticket = None

    def active_frame():
        gi.require_version("Atspi", "2.0")
        from gi.repository import Atspi
        Atspi.set_timeout(160, 200)
        desktop = Atspi.get_desktop(0)
        for i in range(min(desktop.get_child_count(), 32)):
            app = desktop.get_child_at_index(i)
            for k in range(min(app.get_child_count(), 12)):
                window = app.get_child_at_index(k)
                if not window or not window.get_state_set().contains(Atspi.StateType.ACTIVE):
                    continue
                pid = app.get_process_id()
                program = Path(os.readlink(f"/proc/{pid}/exe")).name
                allowed = APPS["editor"] + ("soffice.bin", "chromium", "chrome", "firefox", "brave", "firefox-esr")
                if program not in allowed:
                    continue
                # Live window identity is held only for the two-step confirmation.
                return Atspi, window, program, (pid, k, window.get_name())
        raise ValueError("window")

    # A user may open another blank tab before reusing a routine. Resolve the
    # currently focused editor body on this pass, then pin that exact node for
    # the operator's confirmation. Never fall back to a nearby field by position.
    editor_body = [4096]
    def address(frame, route):
        api, window, program, _ = frame
        if route == editor_body:
            found = probe(frame)
            if not found or found[1]["route"] != editor_body:
                raise ValueError("editor")
            return found
        node = window
        signature = [program, route]
        web = False
        for index in route:
            if index < 0 or index >= node.get_child_count():
                raise ValueError("path")
            node = node.get_child_at_index(index)
            role = node.get_role_name()
            signature.append(role)
            if role in ("document web", "document frame"):
                doc = node.get_document_iface()
                url = doc.get_document_attribute_value("DocURL") if doc else None
                if not url or not url.startswith(("https://", "http://localhost:", "http://127.0.0.1:")):
                    raise ValueError("origin")
                web = True
                signature.append(url.split("#")[0].split("?")[0])
        if program in ("chromium", "chrome", "firefox", "brave", "firefox-esr") and not web:
            raise ValueError("origin")
        role = node.get_role_name()
        attrs = node.get_attributes() or {}
        if role not in ("entry", "text", "editable text", "paragraph") or str(attrs.get("text-input-type","")).lower() in ("password","hidden"):
            raise ValueError("role")
        states = node.get_state_set()
        if not all(states.contains(s) for s in (api.StateType.VISIBLE, api.StateType.SHOWING,
                                                    api.StateType.ENABLED, api.StateType.EDITABLE)):
            raise ValueError("state")
        if not node.get_editable_text_iface() or not node.get_text_iface():
            raise ValueError("inaccessible")
        if web:
            # No browser chrome, unnamed fields or saved credentials.
            name = node.get_name() or ""
            if not name or len(name)>240:
                raise ValueError("unlabelled")
            signature.append(name)
        elif (program in APPS["editor"] and role == "text" and states.contains(api.StateType.MULTI_LINE)
              and states.contains(api.StateType.FOCUSED) and "dialog" not in signature):
            route = editor_body
            signature = [program, "focused-editor-body", role]
        elif node.get_name():
            # Include the accessible label in the digest, never the saved recipe.
            signature.append(node.get_name())
        digest = hashlib.sha256(json.dumps(signature, sort_keys=True).encode()).hexdigest()
        return node, {"app": program, "role": role, "route": route, "signature": digest}

    def bounds(frame, node):
        rect = node.get_component_iface().get_extents(frame[0].CoordType.SCREEN)
        x, y = max(0, rect.x), max(0, rect.y)
        right, bottom = min(WIDTH, rect.x + rect.width), min(HEIGHT, rect.y + rect.height)
        if x >= right or y >= bottom:
            raise ValueError("offscreen")
        return {"x": x, "y": y, "width": right - x, "height": bottom - y}

    def probe(frame):
        api, window = frame[:2]
        stack = [(window, [])]
        end = time.monotonic() + 0.42
        for _ in range(500):
            if not stack or time.monotonic() > end:
                break
            node, route = stack.pop()
            if not node:
                continue
            if route and node.get_state_set().contains(api.StateType.FOCUSED):
                try:
                    return address(frame, route)
                except Exception:
                    pass
            if len(route) < 32:
                for i in range(min(node.get_child_count(), 64)-1, -1, -1):
                    stack.append((node.get_child_at_index(i), route+[i]))
        return None

    def run_recipe(req):
        nonlocal ticket
        previous, ticket = ticket, None
        steps = req["steps"]
        fingerprint = hashlib.sha256(json.dumps(steps, sort_keys=True).encode()).digest()
        written, index = 0, 0
        def report(status, **extra):
            return {"recipe": {"status": status, "written": written, "position": index, **extra}}
        if (not 1 <= len(steps) <= 8 or any(step["op"]!="fill-empty" or not step["value"]
                or len(step["value"]) > 2000 or "\x00" in step["value"] for step in steps)):
            return report("unsupported")
        mutating = "token" in req
        if mutating and (not previous or req["token"] != previous[0] or time.monotonic()>previous[1]
                         or previous[2] != fingerprint):
            return report("stale")
        attempted = False
        try:
            frame = active_frame()
            if mutating and frame[3] != previous[3]:
                return report("wrong-window")
            visited, targets, boxes = set(), [], []
            for index, step in enumerate(steps):
                node, selector = address(frame, step["target"]["route"])
                if selector != step["target"] or selector["signature"] in visited:
                    return report("wrong-window")
                visited.add(selector["signature"])
                targets.append(node)
                boxes.append(bounds(frame, node))
                if node.get_text_iface().get_character_count() != 0:
                    return report("not-empty")
            if not mutating:
                token = secrets.token_urlsafe(24)
                ticket = (token, time.monotonic()+60, fingerprint, frame[3], targets, boxes)
                return {**report("ready", token=token, boxes=boxes), "frame": grab()}
            if targets != previous[4] or boxes != previous[5]:
                return report("wrong-window")
            for index, step in enumerate(steps):
                # Stop if a first write caused a navigation, focus change or
                # autofill, even if the remaining form looks similar.
                live = active_frame()
                if live[3] != frame[3] or live[1] != frame[1]:
                    return report("partial" if written else "wrong-window")
                node, selector = address(live,step["target"]["route"])
                if node != targets[index] or bounds(live, node) != boxes[index] or selector != step["target"]:
                    return report("partial" if written else "wrong-window")
                if node.get_text_iface().get_character_count() != 0:
                    return report("partial" if written else "not-empty")
                attempted = True
                if not node.get_editable_text_iface().set_text_contents(step["value"]):
                    return report("unverified")
                if live[0].Text.get_text(node, 0, -1) != step["value"]:
                    return report("unverified")
                written += 1
                attempted = False
            return report("done")
        except Exception:
            return report("unverified" if attempted else "partial" if written else "wrong-window")

    def handle(req):
        nonlocal ticket
        kind = req["kind"]
        if kind == "recipe":
            return run_recipe(req)
        if kind == "probe":
            try:
                found = probe(active_frame())
                return {"address": found[1]} if found else {}
            except Exception:
                return {}
        if kind not in ("frame", "preview"):
            ticket = None
        if kind in ("frame", "preview"):
            packet = {"frame": grab(kind == "preview", req.get("regions", ()))}
            # Query only this isolated display. Never send text, an AX path or a
            # window name; an unsupported control produces no position at all.
            if not req.get("regions"):
                try:
                    if req.get("sample") == "point":
                        device = Gdk.Display.get_default().get_default_seat().get_pointer()
                        _, x, y = device.get_position()
                        if 0 <= x < WIDTH and 0 <= y < HEIGHT:
                            packet["point"] = {"x": x, "y": y}
                    elif req.get("sample") == "field":
                        frame = active_frame()
                        found = probe(frame)
                        if found:
                            packet["box"] = bounds(frame, found[0])
                except Exception:
                    pass
            return packet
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
        # Eight escaped Unicode strings with 2,000 characters, plus their
        # selectors. Do not treat the suffix of an oversized line as a command.
        line = sys.stdin.readline(262144)
        if line and not line.endswith("\n"):
            return stop()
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
