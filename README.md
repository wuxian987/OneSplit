# 一块分账 · OneSplit

**多人垫付，智能分账，一键结算。** 一个手机就能记清整趟旅行或一桌聚餐的账。每笔消费可以由不同的人付款，也可以由不同的人分摊。应用完全离线，免登录，无广告，无云服务依赖。

OneSplit is an offline Android expense splitter. Record who paid and who participated, then settle the group with the fewest transfers for up to 16 nonzero balances.

**欢迎免费使用、修改和分享。** 当前主分支禁止利用软件或修改版牟利，包括倒卖安装包、植入广告赚取收入和包装成收费服务。社团、同学或同事按实际费用分账均可免费使用。[完整许可](LICENSE)

## 安装

[下载 Android 1.0.1](https://github.com/wuxian987/OneSplit/releases/download/v1.0.1/OneSplit-1.0.1-release.apk) · [更新说明和校验文件](https://github.com/wuxian987/OneSplit/releases/tag/v1.0.1) · [所有版本](https://github.com/wuxian987/OneSplit/releases)

支持 Android 8.0 或更高版本。核对 SHA256SUMS 后打开 APK，按系统提示允许当前文件来源安装。较旧设备请将 Android 系统 WebView 更新至 105 或更高版本。

从 1.0.0 升级时，建议先在「设置与备份」中导出全部备份，再打开新版 APK 覆盖安装。**请勿卸载旧版或清除应用数据**，否则可能丢失本机账本。

## 从一笔消费开始

1. 在首页创建「周末聚餐」，手动添加小雨、小安、小林。
2. 记录小雨垫付的 120 元餐费，三人全选。再记小安垫付的 30 元车费，分摊人选小安和小林。
3. 打开「AA 结算」。小雨净应收 80 元，小安应付 25 元，小林应付 55 元。两笔转账就能结清。可以分享文字、结算长图或某个人的收付明细。

## 功能

- 活动单独保存，可改名、归档、继续记账和删除。成员支持批量添加、改名、常用名单、跨活动挑选和错选后移出。
- 按日期、分类、付款人、分摊人和备注保存账单。分类图、个人垫付图、每日支出趋势及结算随账单更新。
- 使用整数分计算。净余额非零人数不超过 16 时保证全局最少转账。当前源码还支持先将等额收付配对，剩余不超过 16 人时也能保证最少。无法证明最优时会明确提示。[算法与边界](ALGORITHM.md)
- 可导出单个活动、全部活动及 CSV，恢复前预览，重复项自动识别。支持小程序本地 JSON 备份与原桌面 JSON 账单。清除应用数据或卸载前请先导出备份。
- 通过 Android 系统选择器保存或分享文字、图片及活动文件，接收人可自行导入并继续记账。

## 界面

![示例活动的分类图和个人垫付图](docs/screenshots/charts.png)

图中使用匿名露营账本，截图来自浏览器移动视口。更多界面见[活动首页](docs/screenshots/home.png)、[成员结算](docs/screenshots/settlement.png)和[深色记账表单](docs/screenshots/bill-dark.png)。

## 开发、许可与反馈

开发者可按本地指南运行测试、构建及验证 APK。反馈请在本仓库 Issues 提供应用版本与复现步骤。已发布的 v1.0.0 仍按其 [原 MIT 许可](docs/ONESPLIT-1.0.0-LICENSE.txt) 使用。示例使用匿名数据。[构建指南](BUILD_GUIDE.md) · [测试记录](TEST_REPORT.md) · [隐私说明](PRIVACY.md) · [发布指南](RELEASE_GUIDE.md)
