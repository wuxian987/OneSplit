"""Check the sources and packaged assets before local and CI builds."""
from pathlib import Path
import re
import subprocess
import sys
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "web"


def main():
    errors = []
    for script in sorted(WEB.rglob("*.js")):
        subprocess.run(["node", "--check", str(script)], check=True)
    manifest = ROOT / "android/app/src/main/AndroidManifest.xml"
    tree = ET.parse(manifest)
    declared = [el for el in tree.getroot() if el.tag.startswith("uses-permission")]
    if declared:
        errors.append("Review Android permissions before shipping an offline build.")
    for xml in (ROOT / "android/app/src/main/res").rglob("*.xml"):
        ET.parse(xml)
    external_resource = re.compile(r"""(?:src|href)\s*=\s*["'](?:https?:)?//""", re.I)
    for html in WEB.rglob("*.html"):
        if external_resource.search(html.read_text(encoding="utf-8")):
            errors.append(f"Remote page asset in {html.name}")
    tracked = subprocess.check_output(["git", "ls-files", "-z"], cwd=ROOT).decode().split("\0")
    for name in filter(None, tracked):
        path = ROOT / name
        if path.suffix.lower() in {".jks",".keystore",".p12",".pem",".db",".sqlite",".apk"} or path.name in {"local.properties",".env","signing.properties"}:
            errors.append(f"Private or generated file tracked: {name}")
        if path.is_file() and b"\x00" not in (content := path.read_bytes()):
            if re.search(rb"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|gh[pousr]_[a-zA-Z0-9]{30,}|github_pat_[a-zA-Z0-9_]{40,}",content):
                errors.append(f"Potential credential in {name}")
            if re.search(rb"(?i)(?:[a-z]:[\\/](?:users|codexprojects|pycharm program)[\\/]|/Users/[^ /]+/)",content):
                errors.append(f"Machine path in {name}")
    if errors:
        sys.exit("\n".join(errors))
    print("Source, asset, Android permission and tracked-file checks passed.")


if __name__ == "__main__":
    main()
