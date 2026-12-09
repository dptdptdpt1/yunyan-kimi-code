# 云研桌面版发布

这是基于 Kimi Code 的独立改造项目，不是 Moonshot AI 官方发行版。更新文件托管在本仓库的 GitHub Releases，无需自建更新服务器。

## 发布前准备

在仓库 Settings → Secrets and variables → Actions 配置：

| Secret | 内容 |
| --- | --- |
| `APPLE_CERTIFICATE_P12` | Developer ID Application 证书及私钥导出的 P12，使用 Base64 编码 |
| `APPLE_CERTIFICATE_PASSWORD` | P12 导出密码 |
| `APPLE_NOTARIZATION_KEY_P8` | App Store Connect API 的 P8 私钥，使用 Base64 编码 |
| `APPLE_NOTARIZATION_KEY_ID` | 公证 API Key ID |
| `APPLE_NOTARIZATION_ISSUER_ID` | 公证 API Issuer ID |

密钥只存 GitHub Secrets，不提交到仓库。没有签名配置时，工作流会明确失败，不会发布未签名的更新包。

## 发布一个版本

1. 更新 `apps/desktop/package.json` 的稳定版本号；必须高于上一版，且 `v<版本号>` 标签尚不存在。
2. 提交、推送经过验证的代码。工作流文件需要先进入默认分支，才能从 Actions 页面手动运行。
3. 运行 **Yunyan desktop release**，选择要发布的分支，填写中英文更新说明。
4. 工作流分别构建 Apple Silicon 和 Intel 的 DMG、ZIP，执行签名、公证及安装包检查，合并 `latest-mac.yml`，然后创建包含全部文件的草稿 Release。
5. 检查草稿中的安装包、更新说明和源代码提交；在测试机器完成安装及旧版升级验收后，将 Release 发布并设为 Latest。草稿不会触发客户端更新。

安装包名称为 **Yunyan Work**，应用标识为 `com.yunyan.work.desktop`，不会覆盖官方 Kimi Code 应用。开发运行与正式安装包可能使用不同的 Electron 配置目录；本流程不自动迁移开发环境数据。

## 客户端更新行为

正式版从本仓库 Releases 检查更新，下载对应架构的安装包并使用现有 Electron 更新流程安装。更新说明读取同一版本标签下的 `changelog.zh.md` 和 `changelog.en.md`。不再使用上游 CDN，也不再由 KAP 的 `update_channel` 决定桌面更新来源；稳定版与 Canary 按安装版本隔离，禁止降级。开发版和 Preview 不检查更新。

本工作流只发布 macOS 稳定版；Windows、Linux 和 Canary 尚未接入这条发布流水线。GitHub 下载失败会显示错误，当前没有配置国内镜像。首次安装包发布前，“检查更新”可能因没有公开 Release 而报错，不能将它当作“已经是最新版”。

## 资源来源

保留上游 MIT 版权声明。导入看板资源的来源记录在 `src/renderer/yunyan/presets/sources.json`；这些资源来自 Kimi 应用，不能仅依据 Kimi Code 的 MIT 声明推断它们的授权范围。分发安装包前需核实相关资源的再分发授权。
