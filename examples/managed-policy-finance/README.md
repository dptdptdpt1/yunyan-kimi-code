# 金融投研托管策略演示包

面向金融机构的最小演示：限定 Kimi / 托管模型、仅人工审批、限制外部检索与非托管扩展，并记录工具生命周期。示例不包含凭证、真实客户数据或机构服务地址。

## 配置内容

| 文件 | 作用 |
| --- | --- |
| `policy.toml` | 约束模型、权限模式、Hook、工具、MCP 和插件。保留本地工具，禁用 `WebSearch` / `FetchURL`。 |
| `hooks-audit.json` | 托管配置源：默认模型、权限规则与四类审计 Hook。需要转换为 TOML，KCD 不直接加载此 JSON。 |

默认模型为 `kimi-code/kimi-for-coding`，需先完成 Kimi 登录。使用机构模型时，管理员在生成的托管配置中改 `default_model` 并配置对应 provider；模型须同时满足 provider 与 model 白名单。白名单不会自动安装或授权任何模型、MCP、插件。MCP 名称白名单也不保证远端实际只读，需在服务端落实只读凭证与权限。

## 部署（macOS / Linux 演示环境）

1. 使用独立演示设备，确保 KCD 的 Hook 子进程能在 `PATH` 找到 Node.js 24.23.0。以下从仓库根目录运行，先生成配置，不覆盖已有托管文件：

```sh
mise exec node@24.23.0 -- node --input-type=module <<'NODE'
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const config = JSON.parse(fs.readFileSync('examples/managed-policy-finance/hooks-audit.json', 'utf8'));
const scalar = (value) => JSON.stringify(value);
const sections = Object.entries(config).filter(([key]) => !['hooks', 'permission'].includes(key)).map(([key, value]) => `${key} = ${scalar(value)}`);
for (const rule of config.permission.rules) sections.push('\n[[permission.rules]]\n' + Object.entries(rule).map(([key, value]) => `${key} = ${scalar(value)}`).join('\n'));
for (const hook of config.hooks) sections.push('\n[[hooks]]\n' + Object.entries(hook).map(([key, value]) => `${key} = ${scalar(value)}`).join('\n'));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'finance-policy-'));
fs.writeFileSync(path.join(dir, '20-finance.toml'), sections.join('\n') + '\n');
console.log(dir);
NODE
```

2. 管理员审核生成内容，将 `policy.toml` 放到操作系统托管根目录，将生成的 `20-finance.toml` 放到该目录的 `config.d/` 下。已有配置时先备份并合并审核，不直接覆盖。目录与文件应为管理员所有、普通用户不可写，不使用符号链接。

| 系统 | 托管根目录 |
| --- | --- |
| macOS | `/Library/Application Support/Kimi/Code` |
| Linux | `/etc/kimi/code` |
| Windows | `C:\Program Files\Kimi\Code` |

JSON 中内联命令使用 POSIX Shell 引号，适用于上述 macOS / Linux 流程。Windows 部署需先按实际 Hook Shell 调整 `command` 的引号并单独验证，不能原样套用。

3. 完全退出并重启 KCD，建立新会话，检查启动日志是否有未知字段、无效规则或 Hook 启动失败。确认默认模型、人工审批和扩展限制实际生效。

## 演示验收

- 读取本地演示财报，观察 `PreToolUse` / `PostToolUse` 审计。执行普通 Bash 或写文件时应出现人工确认；取消一次以观察 `PermissionRequest`。该事件仅表示发起审批，不表示已批准。
- 请求执行 `curl https://example.com` 应被拒绝；含网络传输命令的复合 Bash 还会受到 `PreToolUse` 检查。不要使用真实敏感文件做验证。规则直接拒绝的调用可能在 Hook 前结束，因此不保证产生工具审计。
- 尝试选择非白名单模型、公共 MCP 或非托管插件，确认不可用。会话真正关闭时记录 `SessionEnd`；回合结束不等同于会话关闭，进程崩溃也不保证写出此事件。
- 审计文件为运行 KCD 用户的 `~/.kimi-code/finance-audit/events.jsonl`。每行包含时间、事件、会话/工具调用 ID、工具名与策略决策，不收集命令原文、工具输入或财报结果。

`PreToolUse` 的 JSON `permissionDecision` 仅 `deny` 会阻止执行，`ask` 由托管 `permission.rules` 触发；日志中的 `ask` 是规则意图。`PermissionRequest`、`PostToolUse`、`SessionEnd` 用于审计，不能通过返回值批准或拒绝操作。删除用户侧 Hook 不能绕过托管 Hook。

## 使用范围

这是配置与交互演示，不是完整 DLP 或合规认证。正则只覆盖列举的命令，脚本解释器、混淆命令和工具内部网络仍需出口控制。日志为用户可写文件，无轮转、集中留存或防篡改保证，不应无限期保留。脚本检测到审计写入失败会以退出码 2 报错；但引擎对进程启动失败和超时可能告警后放行，不能视为强制审计屏障。生产部署需机构审核模型出口、服务端权限、执行隔离与集中审计。

撤回演示时，由管理员恢复部署前备份，移除本次新增的托管片段，再重启 KCD；日志按机构留存要求处理。
