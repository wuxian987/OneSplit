# 版本发布

使用包名 `app.onesplit.offline`。记录新版本号、递增 Android 版本码，运行测试、构建 Release、对照上次签名的 SHA-256 指纹。用保留测试账本的设备做覆盖安装，核对账单与历史活动。公开材料只使用虚构或脱敏示例。发布后续版本时，随安装包提供根目录 LICENSE、v1.0.0 的 MIT 声明及桌面版 MIT 声明，并在发布页标明适用许可。

## 签名和备份

维护者首次生成稳定身份时，可在仓库外运行以下命令。由命令交互读取口令，保证私钥库、口令和恢复副本位于有访问控制的位置。已签发首版后，应从原私钥库签署更新。

```sh
keytool -genkeypair -storetype PKCS12 -keystore OneSplit-release.p12 -alias onesplit -keyalg RSA -keysize 3072 -validity 10000
keytool -list -v -keystore OneSplit-release.p12
```

另存一份加密的离线私钥库，在密码管理器中保存库口令和别名。恢复时将备份放到受控目录，使用 `keytool -list -v` 核对证书指纹，再在临时测试设备上验证同签名覆盖安装。密钥丢失会影响未来升级。

若使用 Windows 自动签名脚本，默认别名为 `onesplit-release`。在创建密钥的 Windows 账户下运行 `./scripts/Backup-ReleaseKey.ps1 -BackupPath <项目之外的备份文件.p12>`，在提示中输入独立的备份口令。脚本用该口令重新保护私钥，并比较新旧证书。将生成的文件与口令分开保存。换机后可在新账户尚无签名身份时，使用相同命令加 `-Restore` 恢复，并对照首次交付的证书指纹。直接复制旧机器的 DPAPI 文件只能在具备相应 Windows 密钥的环境中解密。

## GitHub Actions 和 Releases

提交及外部分支的合并请求会触发静态检查、单元测试、历史回归和 Android 调试构建。版本标签会额外触发正式模式编译。维护者在自己的设备用稳定私钥签名，公开证书指纹保存在 docs/release-cert.sha256。

经主办者授权后，推送与版本号匹配的标签并创建草稿 Release，向草稿上传本地签好的 APK。可以在 Actions 中选择同一标签并勾选发布，工作流会核验签名、公钥指纹、APK 权限和内置网页内容，生成 SHA256SUMS，再将草稿设为公开。可为 github-release 环境设置审批人。也可在同样的本地验证通过后由维护者发布签名 APK 和校验文件。创建公开仓库、推送和发布之前，应检查提交历史、截图和依赖的公开分发权。[分发说明](docs/RELEASE_COMPLIANCE.md) [GitHub 工作流触发](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows)
