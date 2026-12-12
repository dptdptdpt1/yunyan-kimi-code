## 安装说明

安装包暂未购买代码签名证书，第一次安装时系统会拦一下，按下面的步骤放行即可。只需放行一次，之后应用内自动更新不需要再操作。

### macOS

1. Apple 芯片的 Mac 下载 `YunyanWork-版本号-mac-arm64.dmg`，Intel 芯片下载 `YunyanWork-版本号-mac-x64.dmg`。
2. 打开 dmg，把 Yunyan Work 拖进「应用程序」。
3. 第一次打开时，系统会提示无法验证这个 App（应用尚未经过苹果公证）。点「完成」后，打开「系统设置 › 隐私与安全性」，在「安全性」一栏找到 Yunyan Work，点「仍要打开」并输入登录密码。这个按钮在尝试打开后一小时内有效。
4. 也可以在「终端」里执行下面这行，再正常打开：

   ```bash
   xattr -dr com.apple.quarantine "/Applications/Yunyan Work.app"
   ```

### Windows

1. 下载 `YunyanWork-版本号-win-x64.exe`，双击安装。
2. 出现「Windows 已保护你的电脑」时，点「更多信息」，再点「仍要运行」。
3. 如果提示「智能应用控制已阻止此应用」，系统不提供单独放行一个应用的办法，需要先在「Windows 安全中心 › 应用和浏览器控制 › 智能应用控制设置」里关闭智能应用控制，再安装。公司电脑请先确认 IT 的安全要求。
4. 杀毒软件提示风险时，可以选择允许或信任后继续。

国内下载较慢时，可以到 GitCode 镜像下载同样的文件：https://gitcode.com/m0_66925868/yunyan-kimi-code/releases
