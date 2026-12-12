"""Build a universal APK with the official SDK tools and the Python standard library."""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import xml.etree.ElementTree as ET
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "android/app/src/main"
ANDROID_NS = "http://schemas.android.com/apk/res/android"


def run(*args, env=None, cwd=None):
    subprocess.run([str(arg) for arg in args], check=True, env=env, cwd=cwd)


def executable(name, directory=None):
    suffix = ".exe" if os.name == "nt" else ""
    full = directory / (name + suffix) if directory else shutil.which(name)
    if not full or not Path(full).is_file():
        raise SystemExit(f"Missing executable: {name}")
    return Path(full)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    variant = parser.add_mutually_exclusive_group(required=True)
    variant.add_argument("--release", action="store_true")
    variant.add_argument("--debug", action="store_true")
    variant.add_argument("--unsigned-release", action="store_true", help="Internal CI artifact; cannot be installed as a release")
    parser.add_argument("--output", type=Path, help="Optional output APK path")
    args = parser.parse_args()
    sdk_home = os.environ.get("ANDROID_HOME") or os.environ.get("ANDROID_SDK_ROOT")
    if not sdk_home:
        raise SystemExit("Set ANDROID_HOME to an SDK with platform 35 and Build Tools 35.0.0.")
    sdk = Path(sdk_home)
    build_tools = sdk / "build-tools/35.0.0"
    android = sdk / "platforms/android-35/android.jar"
    jdk = Path(os.environ["JAVA_HOME"]) / "bin" if os.environ.get("JAVA_HOME") else None
    java, javac, keytool = (executable(name, jdk) for name in ("java", "javac", "keytool"))
    aapt, zipalign = (executable(name, build_tools) for name in ("aapt2", "zipalign"))
    env = os.environ.copy()
    if args.release:
        names = ["ONESPLIT_KEYSTORE", "ONESPLIT_KEY_ALIAS", "ONESPLIT_STORE_PASSWORD", "ONESPLIT_KEY_PASSWORD"]
        missing = [name for name in names if not env.get(name)]
        if missing:
            raise SystemExit("Release signing requires: " + ", ".join(missing))
        signer = Path(env["ONESPLIT_KEYSTORE"]).resolve(strict=True)
        if signer.is_relative_to(ROOT):
            raise SystemExit("Keep the release keystore outside the repository.")
        alias = env["ONESPLIT_KEY_ALIAS"]
    elif args.debug:
        signer = Path.home() / ".android/onesplit-development.p12"
        signer.parent.mkdir(parents=True, exist_ok=True)
        alias = "development"
        env["ONESPLIT_STORE_PASSWORD"] = env["ONESPLIT_KEY_PASSWORD"] = "android"
        if not signer.exists():
            run(keytool, "-genkeypair", "-keystore", signer, "-storetype", "PKCS12", "-alias", alias,
                "-storepass:env", "ONESPLIT_STORE_PASSWORD", "-keypass:env", "ONESPLIT_KEY_PASSWORD",
                "-keyalg", "RSA", "-keysize", "2048", "-validity", "3650", "-dname", "CN=OneSplit Debug", env=env)
    manifest = ET.parse(SRC / "AndroidManifest.xml")
    version = manifest.getroot().get(f"{{{ANDROID_NS}}}versionName")
    variant_name = "unsigned" if args.unsigned_release else ("release" if args.release else "debug")
    output = args.output or ROOT / "build" / f"OneSplit-{version}-{variant_name}.apk"
    output = output.resolve()
    output.parent.mkdir(parents=True, exist_ok=True)
    if not (ROOT / "web/index.html").is_file():
        raise SystemExit("Missing web/index.html")
    with tempfile.TemporaryDirectory(prefix="onesplit-", dir=output.parent) as tmp:
        work = Path(tmp)
        classes, dex = work / "classes", work / "dex"
        classes.mkdir()
        dex.mkdir()
        ET.register_namespace("android", ANDROID_NS)
        if args.debug:
            manifest.find("application").set(f"{{{ANDROID_NS}}}debuggable", "true")
        mf = work / "AndroidManifest.xml"
        manifest.write(mf, encoding="utf-8", xml_declaration=True)
        # The native Windows SDK tools do not reliably accept absolute non-ASCII
        # operands. Keep arguments relative to an isolated working directory.
        shutil.copytree(SRC / "res", work / "res")
        try:
            os.link(android, work / "android.jar")
        except OSError:
            shutil.copyfile(android, work / "android.jar")
        run(aapt, "compile", "--dir", "res", "-o", "resources.zip", cwd=work)
        run(aapt, "link", "-I", "android.jar", "--manifest", "AndroidManifest.xml",
            "-o", "app.apk", "resources.zip", cwd=work)
        sources = sorted((SRC / "java").rglob("*.java"))
        bootclasspath = os.pathsep.join(map(str, [android, build_tools / "core-lambda-stubs.jar"]))
        run(javac, "-encoding", "UTF-8", "-source", "8", "-target", "8", "-bootclasspath", bootclasspath,
            "-g" if args.debug else "-g:none", "-d", classes, *sources)
        jar = work / "classes.jar"
        with ZipFile(jar, "w", compression=ZIP_DEFLATED) as z:
            for file in sorted(classes.rglob("*.class")):
                z.write(file, file.relative_to(classes))
        run(java, "-cp", build_tools / "lib/d8.jar", "com.android.tools.r8.D8",
            "--debug" if args.debug else "--release", "--min-api", "26", "--lib", android, "--output", dex, jar)
        # Windows aapt2 uses backslashes in nested asset headers. Write assets
        # and DEX together so local headers and the ZIP directory agree.
        assets = {}
        for file in sorted((ROOT / "web").rglob("*")):
            relative = file.relative_to(ROOT / "web")
            if not file.is_file():
                continue
            if any(part.startswith(".") for part in relative.parts) or file.suffix not in {
                    ".html", ".css", ".js", ".svg", ".png"}:
                raise SystemExit(f"Unexpected web asset: {relative}")
            assets["assets/" + relative.as_posix()] = file
        with ZipFile(work / "app.apk", "a", compression=ZIP_DEFLATED) as z:
            # Keep the distribution terms with the APK even when shared on its own.
            for notice in ("LICENSE", "docs/ONESPLIT-1.0.0-LICENSE.txt", "docs/DESKTOP-LICENSE.txt"):
                z.write(ROOT / notice, "META-INF/onesplit/" + notice)
            for name, file in assets.items():
                z.write(file, name)
            for file in sorted(dex.glob("*.dex")):
                z.write(file, file.name)
        run(zipalign, "-p", "-f", "4", "app.apk", "aligned.apk", cwd=work)
        apk_signer = build_tools / "lib/apksigner.jar"
        artifact = work / "aligned.apk"
        if not args.unsigned_release:
            artifact = work / "signed.apk"
            run(java, "-jar", apk_signer, "sign", "--ks", signer, "--ks-key-alias", alias,
                "--ks-pass", "env:ONESPLIT_STORE_PASSWORD", "--key-pass", "env:ONESPLIT_KEY_PASSWORD",
                "--v1-signing-enabled", "true", "--v2-signing-enabled", "true", "--v3-signing-enabled", "true",
                "--v4-signing-enabled", "false", "--out", artifact, work / "aligned.apk", env=env)
            run(java, "-jar", apk_signer, "verify", "--verbose", "--print-certs", artifact)
        run(zipalign, "-c", "4", artifact.name, cwd=work)
        with ZipFile(artifact) as z:
            contents = set(z.namelist())
            required = {"classes.dex", "AndroidManifest.xml", "resources.arsc"}
            required.update(assets)
            if required - contents:
                raise SystemExit("Incomplete APK: " + ", ".join(sorted(required - contents)))
            damaged = z.testzip()
            if damaged is not None:
                raise SystemExit(f"Damaged APK entry: {damaged}")
            for name, file in assets.items():
                if z.read(name) != file.read_bytes():
                    raise SystemExit(f"Packaged asset differs from source: {name}")
        artifact.replace(output)
    print(f"{output} ({output.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
