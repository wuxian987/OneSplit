# 本地开发与构建

需要 Python 3.11 或更高、Node.js 24、JDK 17、Android SDK Platform 35 和 Build Tools 35.0.0。默认在工程根目录执行命令。SDK Manager 安装命令为 `sdkmanager "platforms;android-35" "build-tools;35.0.0" "platform-tools"`。设置 `ANDROID_HOME` 和 `JAVA_HOME` 指向相应工具目录。

```sh
python scripts/check_source.py
node --test tests/*.test.mjs
node --expose-gc scripts/benchmark.mjs
python scripts/build_android.py --debug
```

`web/index.html` 是界面入口。开发时可运行 `python -m http.server 8000 --bind 127.0.0.1 --directory web` 并在本机浏览器打开。Android 分享选择器、存储事务和文件授权应在 Android 上验证。

## 正式包

Windows 可通过 `scripts/Build-LocalRelease.ps1` 重用本机当前用户的签名身份。首次执行会在用户配置目录创建私有 PKCS12 及受 Windows DPAPI 保护的口令文件。换机前应按发布指南另存可恢复的加密备份。

构建时设置四个环境变量 `ONESPLIT_KEYSTORE`、`ONESPLIT_KEY_ALIAS`、`ONESPLIT_STORE_PASSWORD`、`ONESPLIT_KEY_PASSWORD`。凭据保存在项目外。运行 `python scripts/build_android.py --release`。用 SDK 中的 `apksigner verify --verbose --print-certs build/OneSplit-1.0.0-release.apk` 检查签名。核对包名、版本和签名后，用 `adb install -r build/OneSplit-1.0.0-release.apk` 安装或升级。覆盖安装需要包名及签名身份匹配，并且版本码符合平台规则。[官方签名验证工具](https://developer.android.com/tools/apksigner)
