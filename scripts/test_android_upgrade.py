"""Exercise first install, cold restart and same-signer version upgrade on a fresh emulator."""
import argparse
import os
from pathlib import Path
import re
import subprocess
import time
import xml.etree.ElementTree as ET

PACKAGE = "app.onesplit.offline"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--serial", required=True)
    parser.add_argument("--initial", type=Path, required=True)
    parser.add_argument("--upgrade", type=Path, required=True)
    args = parser.parse_args()
    if not re.fullmatch(r"emulator-[0-9]+", args.serial):
        raise SystemExit("This synthetic-data test requires an Android Emulator.")
    sdk = Path(os.environ["ANDROID_HOME"])
    adb = sdk / "platform-tools" / ("adb.exe" if os.name == "nt" else "adb")

    def device(*command):
        return subprocess.check_output([str(adb), "-s", args.serial, *map(str, command)],
                                       encoding="utf-8", errors="replace", timeout=120).strip()

    if device("shell", "getprop", "ro.kernel.qemu") != "1":
        raise SystemExit("Unexpected device; run only on a dedicated emulator.")
    if "package:" + PACKAGE in device("shell", "pm", "list", "packages", PACKAGE).splitlines():
        raise SystemExit("Use an empty emulator. An existing installation was found.")

    def nodes():
        device("shell", "uiautomator", "dump", "/data/local/tmp/onesplit-ui.xml")
        root = ET.fromstring(device("exec-out", "cat", "/data/local/tmp/onesplit-ui.xml"))
        return [n.attrib for n in root.iter("node")]

    def node_for(test):
        expires = time.monotonic() + 50
        while time.monotonic() < expires:
            visible = nodes()
            # AOSP's keyboard may show its own first-use contact permission dialog.
            # Dismiss it using Back. OneSplit itself has no Android permissions.
            if any("Android Keyboard" in n.get("text", "") and "contacts" in n.get("text", "") for n in visible):
                device("shell", "input", "keyevent", "4")
                continue
            match = next((n for n in visible if test(n)), None)
            if match is not None:
                return match
            time.sleep(0.4)
        raise RuntimeError("The expected application control did not appear.")

    def title(text):
        return lambda attrs: any(text in attrs.get(field, "") for field in ("text", "content-desc"))

    def tap(attrs):
        x1, y1, x2, y2 = map(int, re.findall(r"-?\d+", attrs["bounds"]))
        device("shell", "input", "tap", (x1+x2)//2, (y1+y2)//2)

    def launch():
        device("shell", "am", "start", "-W", "-n", PACKAGE + "/.MainActivity")

    def installed_version():
        info = device("shell", "dumpsys", "package", PACKAGE)
        return int(re.search(r"\bversionCode=(\d+)", info)[1])

    def install(apk, upgrade=False):
        flags = ["-r"] if upgrade else []
        result = device("install", *flags, apk.resolve())
        if "Success" not in result:
            raise RuntimeError(result)

    install(args.initial)
    early_version = installed_version()
    launch()
    node_for(title("我的活动"))
    tap(node_for(title("＋ 创建活动")))
    tap(node_for(lambda a: a.get("class") == "android.widget.EditText"))
    marker = "UpgradeWitness"
    device("shell", "input", "text", marker)
    node_for(lambda a: a.get("class") == "android.widget.EditText" and a.get("text") == marker)
    tap(node_for(title("保存")))
    node_for(title("手动添加"))
    device("shell", "am", "force-stop", PACKAGE)
    launch()
    node_for(title(marker))
    print("Cold restart preserved the synthetic activity.", flush=True)
    install(args.upgrade, upgrade=True)
    later_version = installed_version()
    if later_version <= early_version:
        raise RuntimeError("Expected the second APK to have a higher versionCode.")
    launch()
    node_for(title(marker))
    print(f"Installed {early_version}, created data, restarted, upgraded to {later_version}; activity retained.")


if __name__ == "__main__":
    main()
