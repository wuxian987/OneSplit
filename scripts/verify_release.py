"""Verify the distributable against the working sources and a trusted certificate fingerprint."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import zipfile
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]


def checked(*args):
    return subprocess.check_output([str(arg) for arg in args], encoding="utf-8", errors="replace")


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("apk", type=Path)
    parser.add_argument("--cert", required=True, help="Trusted SHA-256 of the release signer")
    options = parser.parse_args()
    cert = options.cert.replace(":", "").lower()
    require(re.fullmatch(r"[0-9a-f]{64}", cert), "Expected a full SHA-256 fingerprint")
    version = json.loads((ROOT / "package.json").read_text(encoding="utf8"))["version"]
    manifest = ET.parse(ROOT / "android/app/src/main/AndroidManifest.xml").getroot()
    version_code = manifest.attrib["{http://schemas.android.com/apk/res/android}versionCode"]
    sdk = os.environ.get("ANDROID_HOME") or os.environ.get("ANDROID_SDK_ROOT")
    require(sdk, "Set ANDROID_HOME")
    bt = Path(sdk) / "build-tools/35.0.0"
    exe = ".exe" if os.name == "nt" else ""
    java_home = os.environ.get("JAVA_HOME")
    java = str(Path(java_home) / "bin" / ("java"+exe)) if java_home else shutil.which("java")
    require(java, "Set JAVA_HOME")
    signing = checked(java, "-jar", bt / "lib/apksigner.jar", "verify", "--verbose", "--print-certs", options.apk)
    fingerprints = re.findall(r"Signer #\d+ certificate SHA-256 digest: ([a-f0-9]+)", signing)
    require(fingerprints == [cert], "Unexpected signing identity")
    require(re.search(r"Verified using v[23] scheme[^\n]*: true", signing), "Missing modern APK signature")
    badging = checked(bt / ("aapt2"+exe), "dump", "badging", options.apk)
    require("name='app.onesplit.offline'" in badging and f"versionName='{version}'" in badging, "Package/version mismatch")
    require(f"versionCode='{version_code}'" in badging, "Android version code mismatch")
    require(re.search(r"^(?:minSdkVersion|sdkVersion):'26'$", badging, re.M) and "targetSdkVersion:'35'" in badging, "Unexpected Android SDK levels")
    require("application-debuggable" not in badging and "uses-permission" not in badging, "Debuggable or requests permissions")
    checked(bt / ("zipalign"+exe), "-c", "4", options.apk)
    with zipfile.ZipFile(options.apk) as archive:
        require(len(archive.namelist()) == len(set(archive.namelist())), "Duplicate APK entries")
        for notice in ("LICENSE", "docs/ONESPLIT-1.0.0-LICENSE.txt", "docs/DESKTOP-LICENSE.txt"):
            require(archive.read("META-INF/onesplit/" + notice) == (ROOT / notice).read_bytes(),
                    f"License mismatch: {notice}")
        assets = {n for n in archive.namelist() if n.startswith("assets/") and not n.endswith("/")}
        sources = {"assets/" + p.relative_to(ROOT/"web").as_posix():p for p in (ROOT/"web").rglob("*") if p.is_file()}
        require(assets == sources.keys(), "Asset inventory mismatch")
        for name, path in sources.items():
            require(archive.read(name) == path.read_bytes(), f"Stale asset: {name}")
        require(archive.testzip() is None, "Bad archive CRC")
    print(f"Verified {version}: {len(assets)} matching web assets; release certificate {cert}")
    print(hashlib.sha256(options.apk.read_bytes()).hexdigest(), options.apk.name)


if __name__ == "__main__":
    main()
