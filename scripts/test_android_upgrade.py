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
        for attempt in range(3):
            try:
                xml = device("exec-out", "uiautomator", "dump", "/dev/tty")
                root = ET.fromstring(xml[:xml.index("</hierarchy>") + len("</hierarchy>")])
                return [n.attrib for n in root.iter("node")]
            except (subprocess.CalledProcessError, ValueError, ET.ParseError):
                if attempt == 2:
                    raise
                time.sleep(0.5)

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

    def bounds(attrs):
        return tuple(map(int, re.findall(r"-?\d+", attrs["bounds"])))

    def tap(attrs):
        x1, y1, x2, y2 = bounds(attrs)
        if x2 <= x1 or y2 <= y1:
            raise RuntimeError("Control is off screen.")
        device("shell", "input", "tap", (x1+x2)//2, (y1+y2)//2)

    def enter(text):
        tap(node_for(lambda a: a.get("class") == "android.widget.EditText"))
        device("shell", "input", "text", text)
        node_for(lambda a: a.get("class") == "android.widget.EditText" and text in a.get("text", ""))
        if "mInputShown=true" in device("shell", "dumpsys", "input_method"):
            device("shell", "input", "keyevent", "4")

    def scroll_to(text):
        width, height = map(int, re.findall(r"(\d+)x(\d+)", device("shell", "wm", "size"))[-1])
        for _ in range(5):
            # WebView can expose nodes below the viewport with zero or inverted bounds.
            for item in nodes():
                if title(text)(item):
                    x1, y1, x2, y2 = bounds(item)
                    if x2 > x1 and y2 > y1:
                        return item
            device("shell", "input", "swipe", width//2, height*3//4, width//2, height//3, 350)
        raise RuntimeError("Missing control: " + text)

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
    for member in ("Alice", "Bob"):
        enter(member)
        tap(node_for(title("添加成员")))
        node_for(title("本次成员 · " + ("1" if member == "Alice" else "2")))
    tap(node_for(title("完成，查看活动")))
    tap(node_for(title("＋ 记一笔")))
    node_for(title("消费金额"))
    enter("128")
    tap(scroll_to("保存账单"))
    node_for(title("128.00"))
    device("shell", "am", "force-stop", PACKAGE)
    launch()
    node_for(title(marker))
    node_for(title("128.00"))
    print("Cold restart preserved the synthetic activity and amount.", flush=True)
    install(args.upgrade, upgrade=True)
    later_version = installed_version()
    if later_version <= early_version:
        raise RuntimeError("Expected the second APK to have a higher versionCode.")
    launch()
    tap(node_for(title(marker)))
    node_for(title("128.00"))
    node_for(title("活动成员 · 2"))
    tap(node_for(title("AA 结算")))
    node_for(title("最少转账 · 1 笔"))
    scroll_to("Bob → Alice")
    scroll_to("64.00")
    print(f"Upgraded {early_version} to {later_version}. Two members, 128.00 total, Bob to Alice 64.00 retained.")


if __name__ == "__main__":
    main()
