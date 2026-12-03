# 版本发布

使用包名 `app.onesplit.offline`。记录新版本号、递增 Android 版本码，运行测试、构建 Release、对照上次签名的 SHA-256 指纹。用保留测试账本的设备做覆盖安装，核对账单与历史活动。公开材料只使用虚构或脱敏示例。

## 签名和备份

维护者首次生成稳定身份时，可在仓库外运行以下命令。由命令交互读取口令，保证私钥库、口令和恢复副本位于有访问控制的位置。已签发首版后，应从原私钥库签署更新。

```sh
keytool -genkeypair -storetype PKCS12 -keystore OneSplit-release.p12 -alias onesplit -keyalg RSA -keysize 3072 -validity 10000
keytool -list -v -keystore OneSplit-release.p12
```

另存一份加密的离线私钥库，在密码管理器中保存库口令和别名。恢复时将备份放到受控目录，使用 `keytool -list -v` 核对证书指纹，再在临时测试设备上验证同签名覆盖安装。密钥丢失会影响未来升级。

若使用 Windows 自动签名脚本，默认别名为 `onesplit-release`。在创建密钥的 Windows 账户下运行 `./scripts/Backup-ReleaseKey.ps1 -BackupPath <项目之外的备份文件.p12>`，在提示中输入独立的备份口令。脚本用该口令重新保护私钥，并比较新旧证书。将生成的文件与口令分开保存。换机后可在新账户尚无签名身份时，使用相同命令加 `-Restore` 恢复，并对照首次交付的证书指纹。直接复制旧机器的 DPAPI 文件只能在具备相应 Windows 密钥的环境中解密。

## GitHub Actions 和 Releases

提交代码后运行静态检查、单元测试、历史对照回归和 Android 调试构建。推送与版本一致的 `vX.Y.Z` 标签后运行正式签名构建。首次配置 `android-signing` environment 时，将构建所需的私钥库放入加密 secret `ONESPLIT_KEYSTORE_BASE64`，再设置别名、库口令和密钥口令（同构建指南中的变量名），将可信签名证书的 SHA-256 指纹存入变量 `ONESPLIT_CERT_SHA256`，使用不带分隔符的十六进制。Base64 仅用于传输二进制。在环境保护规则中限制可读取凭据的版本标签。

经主办者授权后，在 Actions 中选择对应标签，手动运行 Android 工作流并勾选发布。工作流通过 `github-release` 环境发布 APK 及 SHA256SUMS，可为该环境设置审批人。推送前检查本地暂存文件、历史和截图。首次公开时同时核对分发地区的适用要求。[分发适用范围](docs/RELEASE_COMPLIANCE.md) [GitHub 工作流触发](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows)
