# 技术架构

桌面程序使用 Python、Tkinter、Matplotlib 和本地 JSON。小程序 1.0.4 将金额改为整数分，增加独立成员 ID、活动版本、确定性的余分归属、离线备份与精确结算。移动端从这版的领域逻辑迁移。桌面和小程序各自保留独立工程与历史版本。

## 技术选择

评估过 Flutter 和 Dart。Flutter 有 Android 和 iOS 宿主，但本次迁移需要用 Dart 重写输入校验、旧备份解释和子集算法，再验证逐分一致性。采用系统 WebView 与 Java 原生宿主可以复用 JavaScript 业务逻辑、测试向量和移动界面设计。App 安装包内包含网页、样式、图标和脚本。版本升级通过安装签名 APK 完成。[Flutter 架构](https://docs.flutter.dev/resources/architectural-overview)

## 运行边界

Android Activity 提供系统文件选择器、剪贴板、文件分享和 SQLite。网页从应用资产加载，结算逻辑在本机执行。按成员 ID 关联账单，成员称呼仅用于显示和选取。修改账本时使用版本检测，导入文件前先显示预览。用户确定接收方后，由设备上的系统分享组件传递文本、图片或活动文件。

纯 JavaScript 逻辑和移动界面可以在浏览器执行。iOS 可通过 WKWebView 包装相同资产，需对接本地存储和系统文件接口，本阶段交付平台为 Android。
