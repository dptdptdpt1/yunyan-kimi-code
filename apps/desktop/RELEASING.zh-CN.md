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

更新说明读取同一来源、同一版本标签下的 `changelog.zh.md` 和 `changelog.en.md`。稳定版发布时，工作流会用 `scripts/build-yunyan-release-history.mjs` 汇总所有已发布正式版的说明，生成 `release-history.json` 并随版本上传（GitCode 同步时为必需附件）；客户端按「当前版本之后到目标版本」逐版合并显示，目标版本没有该文件时只显示单版说明。不再使用 GitHub 下载源、上游 CDN 或 KAP 的 `update_channel`。稳定版与 Canary 按安装版本隔离，禁止降级；开发版和 Preview 不检查更新。

本工作流发布 macOS Apple Silicon、macOS Intel 和 Windows x64 稳定版。Linux、Windows ARM64 和 Canary 的安装包尚未接入这条发布流水线。所选通道没有清单或连接失败时会显示检查错误，不会自动换源，也不会误报为最新版。首次安装包发布前，检查更新可能报错。

## GitCode 国内镜像

公开下载仓库为 [GitCode 镜像](https://gitcode.com/m0_66925868/yunyan-kimi-code)。GitCode 自带的代码同步不包含 Release 附件；**Yunyan GitCode mirror** 工作流负责同步已公开的 macOS 和 Windows 稳定版本。

1. 在 GitCode 创建具有目标仓库 Git 推送、Release 管理和附件上传权限的访问令牌。本仓库的镜像令牌按维护者选择设为长期有效，权限限定到镜像仓库。将其保存到本 GitHub 仓库的 Actions Secret `GITCODE_TOKEN`；令牌不进入源码、客户端或下载链接。
2. 将镜像工作流放到 GitHub 默认分支（本项目为 `yunyan/dev`）。首次配置后可手动运行并勾选 `verify-only`，不填版本号：检查公开仓库 API、Release 列表和 Git 推送认证，不上传文件或发布版本。取消勾选后需要填写稳定版本标签。人工发布稳定版 Release 后自动触发；也可以手动运行 **Yunyan GitCode mirror** 并填写 `v<版本号>`。通过另一个工作流的 `GITHUB_TOKEN` 发布 Release 不会触发这条工作流，此时需要手动运行。
3. 工作流验证下载文件的 GitHub SHA-256 摘要、更新清单中的版本、两种 macOS 架构的 DMG/ZIP、Windows x64 EXE、Bash 对应源码包及 SHA-512，然后同步发布提交到 GitCode 的 `main` 和原版本标签，不强制覆盖已有分支或标签。
4. 逐个上传原始附件并匿名下载校验，全部成功后更新固定标签 `desktop-updates` 下的 `latest-mac.yml` 和 `latest.yml`，最后将对应版本标记为 Latest。清单中的安装包地址指向 GitCode 版本标签，文件摘要保持不变。

固定更新目录：`https://gitcode.com/m0_66925868/yunyan-kimi-code/releases/download/desktop-updates/`。GitCode 不提供与 GitHub 相同的 `releases/latest/download` 文件入口。

每个附件的上传和匿名下载校验单次最长 30 分钟；下载校验遇到网络错误或超时会自动重试，最多 3 次，内容或摘要不一致则立即失败、不重试；整个同步任务最长 4 小时。缺少令牌、文件缺失、校验失败、错误的源提交或版本倒退都会明确失败。已有版本附件不会被覆盖；失败后可以手动重跑，已存在的附件仍须通过完整下载校验。GitCode 更新同名清单需要先删除旧附件再上传新附件，因此不是原子替换；如果这一步失败，入口可能暂时不可用，需要修复原因后重新运行。每次发布都应分别验证上传、匿名下载和正式客户端的检查更新；离线测试或重定向验收不能替代真实 GitCode 请求。

排查传输速度时，填写已发布的稳定版本标签并勾选 `transfer-check`，不要同时勾选 `verify-only`。工作流从 GitHub 下载并校验发布文件，再使用正式上传路径将其中最大的安装包或源码包临时上传到 `desktop-updates`，完整匿名下载核对 SHA-256 和大小后删除测试附件。此模式不推送源码、不替换更新清单、不改变版本发布状态。上传与下载校验分别记录开始、耗时和错误，每 30 秒输出仍在执行的提示；提示不代表已传输字节数。上传或校验失败仍尝试清理本次测试附件；工作流被取消时需检查并清理对应 `transfer-check-<run-id>-<attempt>-...` 附件。

若需区分客户端和网络问题，改选 `diagnose-transfer`，与其他检查模式互斥。它在同一 Ubuntu runner 上分别用 Node fetch 和预装 curl 上传 1 MiB、16 MiB 的临时样本，每次上传最多 120 秒，完整回读校验后清理。Node 诊断记录客户端写出的字节数、请求体完成状态和响应状态；curl 记录发送量、速度和连接阶段耗时。客户端写出字节不代表远端已确认保存。日志不输出签名 URL 或上传凭证，任一样本失败会使诊断失败；不改正式上传方式及更新入口。

## v1.6.1 发布验收记录（2026-12-09）

发布提交为 `5f6c002c3163aa3fe8e23b7c5fb6560cebe11ae7`。[GitHub Release](https://github.com/dptdptdpt1/yunyan-kimi-code/releases/tag/v1.6.1) 和 [GitCode Release](https://gitcode.com/m0_66925868/yunyan-kimi-code/releases/v1.6.1) 已发布。

- [构建与升级验收](https://github.com/dptdptdpt1/yunyan-kimi-code/actions/runs/48232468414)：macOS arm64、macOS x64、Windows x64 的真实安装包从 1.6.0 升到 1.6.1，完成下载、按钮切换、安装替换、自动重启和启动完成检查；同一数据目录的主题、引导状态及测试标记保留。未验证完整真实用户历史迁移。
- 上述升级测试把生产 GitCode 请求重定向到暂存的原始发布文件，因此只能证明安装流程，不能证明真实 GitCode 请求成功。
- [国内镜像校验与发布](https://github.com/dptdptdpt1/yunyan-kimi-code/actions/runs/48240961031)：15 个附件通过完整匿名下载及摘要、大小校验，两个通道清单均指向 1.6.1。三个安装包另做了本机完整下载校验。
- 首次源码同步经 GitCode Pull mirror 完成后关闭该同步开关。后续源码由工作流推送。本次 GitHub runner 向 GitCode 上传大文件过慢，中止后由本机补传，最后工作流校验并发布。**尚未完成大文件无人值守上传验收，不能保证以后无需人工介入。**
- 发布后发现正式 1.6.1 的检查更新失败：更新库在清单地址追加 `?noCache=…`，GitCode 返回 404；相同地址不带查询参数返回 200，Mac 和 Windows 清单均复现。源码修复改为无查询参数请求，并使用 `Cache-Control: no-cache` 和 `Pragma: no-cache` 请求头。**已发布的 1.6.1 安装包仍含此问题；源码修复不等于已安装应用修复，需另行发布并手动安装修正版。** 后续验收必须包含未经重定向的正式下载源检查。修复源码已在 Mac 上通过真实 Electron 更新检查，两种平台清单均正确返回最新版 1.6.1；当时未重跑修正版安装包及 Windows 实机验收；后续结果见下方 v1.6.2 记录。

安装包 SHA-256：

| 安装包 | SHA-256 |
| --- | --- |
| [Mac Apple Silicon](https://gitcode.com/m0_66925868/yunyan-kimi-code/releases/download/v1.6.1/YunyanWork-1.6.1-mac-arm64.dmg) | `144ba9f7d13bbc5f4cdb5f0d9edcd5e7947451bd0d68736e2e2d4d5c4fc19e3d` |
| [Mac Intel](https://gitcode.com/m0_66925868/yunyan-kimi-code/releases/download/v1.6.1/YunyanWork-1.6.1-mac-x64.dmg) | `412634d8c2122d966360add4cfa567089c412b36c123febebb179a8e38e270a7` |
| [Windows x64](https://gitcode.com/m0_66925868/yunyan-kimi-code/releases/download/v1.6.1/YunyanWork-1.6.1-win-x64.exe) | `97f88198b284460461c6c4d795efb9f48d684704ab340a8c9fa561509f63e29e` |

流水线产物包含验收报告、应用日志和三阶段截图，有保留期限；发布维护者应保存下载副本。不要将原始用户日志或凭证提交到公开仓库。

## v1.6.2 修正版验收（2026-12-09）

发布提交为 `5db7b3cde3834da40c2e3250dc96bc0f3d813f02`。[GitHub Release](https://github.com/dptdptdpt1/yunyan-kimi-code/releases/tag/v1.6.2) 和 [GitCode Release](https://gitcode.com/m0_66925868/yunyan-kimi-code/releases/v1.6.2) 已发布。**1.6.1 用户需下载对应安装包覆盖安装一次，修复检查更新失败；以后仍通过应用内下载和“重启更新”升级。**

- [构建与升级验收](https://github.com/dptdptdpt1/yunyan-kimi-code/actions/runs/48244985802)：macOS arm64、macOS x64、Windows x64 均完成真实安装包从 1.6.1 到 1.6.2 的下载、按钮切换、安装、自动重启和启动完成检查，并验证同一数据目录中的主题、引导状态及测试标记保留。未验证完整真实用户历史迁移。
- 升级下载使用暂存的原始发布文件；升级完成后，在各平台的新进程中额外检查真实 GitCode 通道，不重定向请求。三个平台均成功返回 `latest`，请求 URL 不含 `noCache` 查询参数。该检查发生在通道仍为 1.6.1 时，验证的是实际网络连通性和新版客户端不会降级。
- [国内镜像校验与发布，第 2 次执行](https://github.com/dptdptdpt1/yunyan-kimi-code/actions/runs/48246506189/attempts/2)：15 个附件全部通过完整匿名下载、摘要及大小校验，随后两个通道清单切换为 1.6.2，版本标记为 Latest。该校验及发布步骤耗时约 119 秒。三个安装包随后在本机完整匿名下载，SHA-256 与大小均匹配。
- 本次首轮自动同步已完成源码、标签和小文件；大文件阶段在约 6 分半时被主动取消，没有等到上传成功或超时结论。大文件由本机补传后完成上述校验，因此此发布结果本身不能证明大文件已实现无人值守上传。正式工作流继续使用 GitHub → GitCode 直接同步。
- [大文件直传专项验收](https://github.com/dptdptdpt1/yunyan-kimi-code/actions/runs/48249901946)：GitHub Ubuntu runner 使用正式上传路径上传 317,843,968 字节（约 303 MiB）的原始源码包，在 1200.0 秒时以 `TimeoutError` 失败，未进入回读校验。测试结束后确认没有残留测试附件，两个客户端清单仍为 1.6.2。
- [客户端对照诊断与 TCP BBR 修复](https://github.com/dptdptdpt1/yunyan-kimi-code/actions/runs/48254156195)：在默认 CUBIC 拥塞控制下，Node 和 curl 上传 16 MiB 均在 120 秒超时（速率约 45–100 KB/s），确认为高 RTT（~220 ms）跨境丢包引发的 TCP CUBIC 拥塞坍缩。在镜像工作流中启用 `fq` + `bbr` 后，[对照复测](https://github.com/dptdptdpt1/yunyan-kimi-code/actions/runs/48255772581) 16 MiB 上传降至 6.1 秒（Node）/ 7.2 秒（curl）。
- [BBR 修复后的大文件直传验收](https://github.com/dptdptdpt1/yunyan-kimi-code/actions/runs/48256680251/attempts/2)：317,843,968 字节（约 303 MiB）的 `Windows-Bash-Sources.tar` 上传耗时 **28.8 秒**（约 11.0 MB/s），匿名回读 SHA-256 校验耗时 **36.2 秒**，并自动清理临时测试附件。GitHub → GitCode 大文件自动直传已验收通过。

安装包 SHA-256：

| 安装包 | SHA-256 |
| --- | --- |
| [Mac Apple Silicon](https://gitcode.com/m0_66925868/yunyan-kimi-code/releases/download/v1.6.2/YunyanWork-1.6.2-mac-arm64.dmg) | `1163419c5c25898a86cd48538254ace7a15c742768bea6d1e60b81987d817926` |
| [Mac Intel](https://gitcode.com/m0_66925868/yunyan-kimi-code/releases/download/v1.6.2/YunyanWork-1.6.2-mac-x64.dmg) | `2fe094850a86750983722cb79d53ce923644b25e9a0eb21d3f800fe19a766eb3` |
| [Windows x64](https://gitcode.com/m0_66925868/yunyan-kimi-code/releases/download/v1.6.2/YunyanWork-1.6.2-win-x64.exe) | `0fab5faa78516a00cf5e31003bcd8cc4306ac40627cfc883ad653abaa3075ba8` |

## 资源来源

保留上游 MIT 版权声明。导入看板资源的来源记录在 `src/renderer/yunyan/presets/sources.json`；这些资源来自 Kimi 应用，不能仅依据 Kimi Code 的 MIT 声明推断它们的授权范围。分发安装包前需核实相关资源的再分发授权。
