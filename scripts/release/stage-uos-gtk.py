"""Stage private Linux x64 PyGObject bindings from an authenticated Debian 10 cache."""
import hashlib
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[2]
DEST = ROOT / "packages/desktop/bundled-tools/linux-x64/uos-gtk"
PACKAGES = {
    "python3-gi_3.30.4-1_amd64.deb": "539d7f81bc80152194b2dccdc4559ccf637eb692b260e0e522bb77240f30fd3a",
    "gir1.2-gtk-3.0_3.24.5-1_amd64.deb": "e5168d6d46991d26ff101923f18953a51d34e8f14aa904f12680910a831c3ca6",
    "gir1.2-atk-1.0_2.30.0-2_amd64.deb": "1c606506d2f73c4f933c231f724f0cd4cf6135fabe00f369f93717ccce435eb4",
    "gir1.2-freedesktop_1.58.3-2_amd64.deb": "d7decfe38fa1401f0ab54eb7923882316d71d537da0be3eb1438c6f06e726071",
    "gir1.2-gdkpixbuf-2.0_2.38.1+dfsg-1_amd64.deb": "64d9e66e272541f790eafeb2a3ddea9868f9e7987e048d290f323cce3aaaa9ed",
    "gir1.2-glib-2.0_1.58.3-2_amd64.deb": "21843844415a72bda1f3f524dfcff94550128b082f31b850f5149552ae171264",
    "gir1.2-pango-1.0_1.42.4-8~deb10u1_amd64.deb": "36e4f995659cc24f73104042736e7a20a3d2c353385b2e702db44dfb804e5d32",
    "libgirepository-1.0-1_1.58.3-2_amd64.deb": "6db170195856b430d580e6ecf528b2efaf66233a98884368658fbef5abe4eaa5",
}


def stage(cache):
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        for name, expected in PACKAGES.items():
            source = cache / name
            if hashlib.sha256(source.read_bytes()).hexdigest() != expected:
                raise ValueError("Invalid Debian package digest: " + name)
            subprocess.run(["dpkg-deb", "-x", str(source), tmp], check=True)
        DEST.mkdir(exist_ok=True, parents=True)
        lib = root / "usr/lib/x86_64-linux-gnu"
        for source in (root / "usr/lib/python3/dist-packages/gi", lib / "girepository-1.0"):
            shutil.copytree(source, DEST / source.name, dirs_exist_ok=True)
        shutil.copy2(lib / "libgirepository-1.0.so.1", DEST / "libgirepository-1.0.so.1")
        licenses = DEST / "licenses"
        licenses.mkdir(exist_ok=True)
        for name in PACKAGES:
            package = name.split("_")[0]
            shutil.copy2(root / "usr/share/doc" / package / "copyright", licenses / (package + ".txt"))
        for name in ("LGPL-2", "LGPL-2.1", "GPL-2", "GPL-3"):
            shutil.copy2(Path("/usr/share/common-licenses") / name, licenses / name)
        (licenses / "SHA256SUMS").write_text("".join(
            "%s  %s\n" % (digest, name) for name, digest in PACKAGES.items()))


if __name__ == "__main__":
    stage(Path(sys.argv[1]).resolve())
