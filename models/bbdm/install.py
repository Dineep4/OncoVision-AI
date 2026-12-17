"""Restore the official BBDM source without altering existing checkouts."""
from pathlib import Path
import subprocess

URL = "https://github.com/xuekt98/BBDM.git"
REV = "02c3b13c9f9dfab0853e32123100680a0640c4ed"


def install():
    folder = Path("vendor/BBDM")
    git = ["git", "-C", str(folder)]
    if not folder.exists():
        folder.parent.mkdir(exist_ok=True)
        subprocess.run(["git", "init", str(folder)], check=True)
        subprocess.run(git + ["remote", "add", "origin", URL], check=True)
        subprocess.run(git + ["fetch", "--depth=1", "origin", REV], check=True)
        subprocess.run(git + ["checkout", "--detach", REV], check=True)
    def query(*args):
        return subprocess.check_output(git + list(args), text=True).strip()
    if (query("rev-parse", "HEAD") != REV or query("remote", "get-url", "origin") != URL
            or query("status", "--porcelain", "--untracked-files=no")):
        raise SystemExit("BBDM checkout differs. Inspect locally before continuing.")
    for name in ("BrownianBridge/LatentBrownianBridgeModel.py", "VQGAN/vqgan.py"):
        if not (folder / "model" / name).is_file():
            raise SystemExit("Incomplete BBDM checkout")
    print("Official BBDM and VQGAN verified:", REV)


if __name__ == "__main__":
    install()
