# 云研桌面版发布

这是基于 Kimi Code 的独立改造项目，不是 Moonshot AI 官方发行版。版本从本仓库的 GitHub Releases 发布，同步到 GitCode 供客户端更新，无需自建更新服务器。

## 发布前准备

本工作流不需要 Apple 开发者证书、公证凭证或 Windows 签名服务。macOS 使用本地 ad-hoc 签名，Windows 安装器不签名；它们不能证明发布者身份，首次安装可能被系统拦截或要求确认。macOS 可在系统设置 → 隐私与安全中查看应用提示；受管理电脑可能禁止安装。

国内镜像只需仓库中已有的 `GITCODE_TOKEN` Secret，客户端不会获得这个令牌。

## 发布一个版本

1. 更新 `apps/desktop/package.json` 的稳定版本号；必须高于上一版，且 `v<版本号>` 标签尚不存在。
2. 提交、推送经过验证的代码。工作流文件需要先进入默认分支，才能从 Actions 页面手动运行。
3. 运行 **Yunyan desktop release**，选择要发布的分支，填写中英文更新说明。勾选 `build-only` 时只构建、检查并上传构建产物，不创建 Release。
4. 工作流构建 Apple Silicon 和 Intel 的 ad-hoc 签名 DMG、ZIP，以及未签名的 Windows x64 NSIS EXE。检查 macOS 应用包完整性、Windows 可执行文件及 Bash 运行时，并附带 Bash 对应源码。合并 `latest-mac.yml`，连同 Windows `latest.yml` 创建完整草稿 Release；`build-only` 模式不创建草稿。
5. 检查草稿中的安装包、更新说明和源代码提交；在测试机器完成安装及旧版升级验收后，将 Release 发布并设为 Latest。草稿不会触发客户端更新。

安装包名称为 **Yunyan Work**，应用标识为 `com.yunyan.work.desktop`，不会覆盖官方 Kimi Code 应用。开发运行与正式安装包可能使用不同的 Electron 配置目录；本流程不自动迁移开发环境数据。

## 客户端更新行为

正式版统一使用内置 GitCode 国内镜像，无需选择或配置更新源。macOS 读取 `latest-mac.yml`，Windows 读取 `latest.yml`。点击“更新”后在应用内下载并显示进度，下载校验完成后按钮变成“重启更新”；只有点击该按钮才安装并重新打开应用。自动下载和普通退出时安装均关闭，旧版保存的偏好不会启用它们。Windows 使用 NSIS 安装器；Mac 先校验 ZIP 摘要、应用标识、版本、架构和 ad-hoc 签名，再交给等待应用退出的安装进程。Mac 应用必须位于可写目录，不能从挂载的磁盘镜像或 App Translocation 路径更新。

Mac 安装进程在应用旁边的同一文件系统准备新版，将旧版保留在私有的 `.yunyan-update-*` 目录中；替换失败时恢复旧版，错误记录在该目录的 `install.log`，下次启动显示安装错误。旧版备份不会自动删除，会占用磁盘空间。ad-hoc 签名只能校验应用包完整性，不能认证发布者；发布来源仍依赖 HTTPS 和 GitCode 仓库控制权，本流程不包含 Apple Developer ID 签名或公证。

更新说明读取同一来源、同一版本标签下的 `changelog.zh.md` 和 `changelog.en.md`。不再使用 GitHub 下载源、上游 CDN 或 KAP 的 `update_channel`。稳定版与 Canary 按安装版本隔离，禁止降级；开发版和 Preview 不检查更新。

本工作流发布 macOS Apple Silicon、macOS Intel 和 Windows x64 稳定版。Linux、Windows ARM64 和 Canary 的安装包尚未接入这条发布流水线。所选通道没有清单或连接失败时会显示检查错误，不会自动换源，也不会误报为最新版。首次安装包发布前，检查更新可能报错。

## GitCode 国内镜像

公开下载仓库为 [GitCode 镜像](https://gitcode.com/m0_66925868/yunyan-kimi-code)。GitCode 自带的代码同步不包含 Release 附件；**Yunyan GitCode mirror** 工作流负责同步已公开的 macOS 和 Windows 稳定版本。

1. 在 GitCode 创建具有目标仓库 Git 推送、Release 管理和附件上传权限的访问令牌。本仓库的镜像令牌按维护者选择设为长期有效，权限限定到镜像仓库。将其保存到本 GitHub 仓库的 Actions Secret `GITCODE_TOKEN`；令牌不进入源码、客户端或下载链接。
2. 将镜像工作流放到 GitHub 默认分支（本项目为 `yunyan/dev`）。首次配置后可手动运行并勾选 `verify-only`，不填版本号：检查公开仓库 API、Release 列表和 Git 推送认证，不上传文件或发布版本。取消勾选后需要填写稳定版本标签。人工发布稳定版 Release 后自动触发；也可以手动运行 **Yunyan GitCode mirror** 并填写 `v<版本号>`。通过另一个工作流的 `GITHUB_TOKEN` 发布 Release 不会触发这条工作流，此时需要手动运行。
3. 工作流验证下载文件的 GitHub SHA-256 摘要、更新清单中的版本、两种 macOS 架构的 DMG/ZIP、Windows x64 EXE、Bash 对应源码包及 SHA-512，然后同步发布提交到 GitCode 的 `main` 和原版本标签，不强制覆盖已有分支或标签。
4. 逐个上传原始附件并匿名下载校验，全部成功后更新固定标签 `desktop-updates` 下的 `latest-mac.yml` 和 `latest.yml`，最后将对应版本标记为 Latest。清单中的安装包地址指向 GitCode 版本标签，文件摘要保持不变。

固定更新目录：`https://gitcode.com/m0_66925868/yunyan-kimi-code/releases/download/desktop-updates/`。GitCode 不提供与 GitHub 相同的 `releases/latest/download` 文件入口。

缺少令牌、文件缺失、校验失败、错误的源提交或版本倒退都会明确失败。已有版本附件不会被覆盖；失败后可以手动重跑，已存在的附件仍须通过完整下载校验。GitCode 更新同名清单需要先删除旧附件再上传新附件，因此不是原子替换；如果这一步失败，入口可能暂时不可用，需要修复原因后重新运行。第一次真实发布还需验证令牌权限、上传接口、匿名下载，以及 macOS 和 Windows 客户端的实际升级流程；离线测试通过不代表镜像已经上线。

## 资源来源

保留上游 MIT 版权声明。导入看板资源的来源记录在 `src/renderer/yunyan/presets/sources.json`；这些资源来自 Kimi 应用，不能仅依据 Kimi Code 的 MIT 声明推断它们的授权范围。分发安装包前需核实相关资源的再分发授权。
