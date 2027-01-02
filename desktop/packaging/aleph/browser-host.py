#!/usr/bin/python3 -I
"""Linux native messaging transport. No browser data is stored or logged."""
import json
import os
import select
import socket
import stat
import sys
import tempfile
from pathlib import Path

ORIGIN = "chrome-extension://emkdpdcblbhaejhjnkabbgcllnhhglph/"
HOST = "one.lab.aleph"
HERE = Path(__file__).absolute()


def register(remove):
    """Only invoked by the owner's explicit setup action in the desktop app."""
    home = Path.home()
    base = Path(os.environ.get("XDG_CONFIG_HOME") or home / ".config")
    if not base.is_absolute():
        raise ValueError("Invalid browser configuration path")
    data = Path(os.environ.get("XDG_DATA_HOME") or home / ".local/share")
    stable = data / "aleph/current/resources" / HERE.name
    target = stable if stable.is_absolute() and stable.resolve() == HERE.resolve() else HERE
    manifest = dict(name=HOST, type="stdio", path=str(target),
                    allowed_origins=[ORIGIN], description="Aleph tab bridge")
    for browser in ["chromium", "google-chrome"]:
        folder = base / browser / "NativeMessagingHosts"
        path = folder / (HOST + ".json")
        if path.is_symlink():
            raise ValueError("Unexpected manifest path")
        if path.exists():
            old = json.loads(path.read_text())
            if old.get("allowed_origins") != [ORIGIN] or old.get("name") != HOST:
                raise ValueError("Existing registration is not Aleph")
            if remove:
                path.unlink()
        if remove:
            continue
        folder.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(mode="w", dir=folder, delete=False) as tmp:
            json.dump(manifest, tmp)
        Path(tmp.name).replace(path)
    print(target.parent / "chromium")


def relay():
    # Let Chromium do native framing. Pass bounded chunks directly to Electron.
    parent = Path.home() / ".cache" / "aleph-tabs"
    info = parent.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
        raise ValueError("Insecure runtime folder")
    with socket.socket(socket.AF_UNIX) as link:
        link.settimeout(4)
        link.connect(str(parent / "bridge.sock"))
        while True:
            ready, _, _ = select.select([link, 0], [], [], 950)
            if not ready:
                return
            for source in ready:
                if source == 0:
                    data = os.read(0, 65536)
                    if not data:
                        return
                    link.sendall(data)
                else:
                    data = link.recv(65536)
                    if not data:
                        return
                    sys.stdout.buffer.write(data)
                    sys.stdout.buffer.flush()


if __name__ == "__main__":
    os.umask(0o077)
    if sys.argv[1:2] == [ORIGIN]:
        try:
            relay()
        except (ValueError, OSError):
            sys.exit(1)
    elif sys.argv[1:] in (["--register"], ["--remove"]):
        register(sys.argv[1] == "--remove")
    else:
        sys.exit(1)
