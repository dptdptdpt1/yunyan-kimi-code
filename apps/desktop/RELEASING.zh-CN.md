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

本工作流只发布 macOS 稳定版；Windows、Linux 和 Canary 尚未接入这条发布流水线。客户端当前仍使用 GitHub，下载失败会显示错误；GitCode 镜像完成真实发布验收前，不切换客户端更新来源。首次安装包发布前，“检查更新”可能因没有公开 Release 而报错，不能将它当作“已经是最新版”。

## GitCode 国内镜像

公开下载仓库为 [GitCode 镜像](https://gitcode.com/m0_66925868/yunyan-kimi-code)。GitCode 自带的代码同步不包含 Release 附件；**Yunyan GitCode mirror** 工作流负责同步已公开的 macOS 稳定版本。

1. 在 GitCode 创建具有目标仓库 Git 推送、Release 管理和附件上传权限的访问令牌。本仓库的镜像令牌按维护者选择设为长期有效，权限限定到镜像仓库。将其保存到本 GitHub 仓库的 Actions Secret `GITCODE_TOKEN`；令牌不进入源码、客户端或下载链接。
2. 将镜像工作流放到 GitHub 默认分支（本项目为 `yunyan/dev`）。首次配置后可手动运行并勾选 `verify-only`，不填版本号：检查公开仓库 API、Release 列表和 Git 推送认证，不上传文件或发布版本。取消勾选后需要填写稳定版本标签。人工发布稳定版 Release 后自动触发；也可以手动运行 **Yunyan GitCode mirror** 并填写 `v<版本号>`。通过另一个工作流的 `GITHUB_TOKEN` 发布 Release 不会触发这条工作流，此时需要手动运行。
3. 工作流验证下载文件的 GitHub SHA-256 摘要、更新清单中的版本、两种架构的 DMG/ZIP 及 SHA-512，然后同步发布提交到 GitCode 的 `main` 和原版本标签，不强制覆盖已有分支或标签。
4. 逐个上传原始附件并匿名下载校验，全部成功后更新固定标签 `desktop-updates` 下的 `latest-mac.yml`，最后将对应版本标记为 Latest。清单中的安装包地址指向 GitCode 版本标签，文件摘要保持不变。

固定更新目录：`https://gitcode.com/m0_66925868/yunyan-kimi-code/releases/download/desktop-updates/`。GitCode 不提供与 GitHub 相同的 `releases/latest/download` 文件入口。

缺少令牌、文件缺失、校验失败、错误的源提交或版本倒退都会明确失败。已有版本附件不会被覆盖；失败后可以手动重跑，已存在的附件仍须通过完整下载校验。GitCode 更新同名清单需要先删除旧附件再上传新附件，因此不是原子替换；如果这一步失败，入口可能暂时不可用，需要修复原因后重新运行。第一次真实发布还需验证令牌权限、上传接口、匿名下载，以及 macOS 客户端的实际升级流程；离线测试通过不代表镜像已经上线。

## 资源来源

保留上游 MIT 版权声明。导入看板资源的来源记录在 `src/renderer/yunyan/presets/sources.json`；这些资源来自 Kimi 应用，不能仅依据 Kimi Code 的 MIT 声明推断它们的授权范围。分发安装包前需核实相关资源的再分发授权。
