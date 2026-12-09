# 采集用 Chrome（CDP）配置

小红书、公众号、知识星球都用同一种方式接入：工作台通过一个**本机已登录的 Chrome** 只读读取你自己账号后台里本来就能看到的数据。不需要安装别的命令行工具。

## 它会做什么、不会做什么

- 只读：打开你自己账号的后台页面（临时标签页，用完即关），读取汇总数字、笔记列表和笔记详情。
- 不会发布、点赞、评论、改任何设置，也不保存订单、收款账户或聊天内容。
- 没有配置 `WORKBENCH_CDP_URL` 时，不会采集，也不会打开 Chrome。
- 只用你自己的账号；请保持低频，不要用它读别人的账号，也不要批量爬取。各平台对自动化访问有自己的规则，使用前请自行确认。
- **平台可能限制这类访问**：通过 CDP 读取后台属于自动化访问，平台可能要求重新登录、出现验证码、限制访问，严重时可能影响账号。是否使用、使用后果由你自行判断并承担；不想承担时不要配置 `WORKBENCH_CDP_URL`。

## 步骤

1. 启动采集用的 Chrome（独立资料目录，不影响你日常使用的 Chrome）：

   ```bash
   ./scripts/start-collect-chrome.sh        # 默认端口 9222
   ```

   脚本等价于：

   ```bash
   "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
     --remote-debugging-port=9222 --remote-debugging-address=127.0.0.1 \
     --user-data-dir="$HOME/.opc-chrome"
   ```

   较新版本的 Chrome 要求调试端口必须搭配非默认的 `--user-data-dir`，所以不能直接用日常 Chrome。

2. 在这个窗口里登录你要采集的平台后台（只需登录一次，登录态保存在 `~/.opc-chrome`）：

   | 平台 | 登录地址 | 读取的内容 |
   |---|---|---|
   | 小红书 | https://creator.xiaohongshu.com/ | 账号资料、7/30 天数据、笔记列表和单篇详情 |
   | 公众号 | https://mp.weixin.qq.com/ | 文章阅读数据、流量主结算 |
   | 知识星球 | https://wx.zsxq.com/ | 社群聚合数字、收入 |

3. 在 `backend/.env.local` 里配置并重启：

   ```bash
   WORKBENCH_CDP_URL=http://127.0.0.1:9222

   # 小红书：用来核对登录的是不是你的账号
   XHS_ACCOUNT_KEY=<你的公开主页 ID，主页网址 /user/profile/ 后面那串>
   XHS_DISPLAY_NAME=<账号名>

   # 知识星球
   ZSXQ_GROUP_ID=<社群群 ID，纯数字>
   ```

4. 验证：打开 `http://127.0.0.1:9222/json/version` 能看到 JSON；然后在工作台「设置 → 小红书账号连接」点「验证并同步」。

## 补充：OpenCLI

要读的平台工作台还没有内置采集器（比如 B 站、知乎）时，可以用 OpenCLI 作补充。它不替代上面的 CDP 采集，两者可以同时存在。

| | CDP 采集（工作台内置） | OpenCLI（补充） |
|---|---|---|
| 浏览器 | 独立资料目录的采集 Chrome | 你日常的 Chrome，经 Browser Bridge 扩展 |
| 覆盖 | 小红书、公众号、知识星球 | 大量站点适配器 |
| 数据进工作台 | 自动采集并展示 | 目前不会，工作台只检测它是否可用 |

连接步骤（也显示在「设置 → 平台连接」里）：

1. `npm install -g @jackwener/opencli`（需要 Node.js 20.18.1 以上；macOS 也可用官方的 OpenCLIApp）。
2. 在日常 Chrome 里安装 OpenCLI 的 Browser Bridge 扩展，并登录要读取的网站（见 OpenCLI 官方文档）。
3. 运行 `opencli doctor` 确认连通，`opencli list` 查看支持的站点。
4. 试一条只读命令，例如 `opencli bilibili hot -f json`。命令不在 PATH 里时，设置 `OPENCLI_BIN=完整路径`。

## 安全提醒

- 调试端口等于完全控制这个 Chrome，里面登录着你的各个后台。**只监听 127.0.0.1，不要转发到局域网或公网。**
- 只用这个独立资料目录登录采集用的账号，不要在里面登录银行、邮箱等无关网站。
- 不用时直接关闭这个 Chrome 窗口，采集就会停止。

## 常见问题

| 现象 | 处理 |
|---|---|
| 提示「无法连接采集用的 Chrome」 | Chrome 没在运行，或端口不是 9222；先运行 `./scripts/start-collect-chrome.sh` |
| 提示「登录态失效」 | 在采集用的 Chrome 里重新登录对应后台 |
| 提示「账号不匹配」 | 登录的不是 `XHS_DISPLAY_NAME` 对应的账号，切换账号后重试 |
| 提示「账号无法确认」 | 名称一致但核对不上归属：检查 `XHS_ACCOUNT_KEY` 是否是公开主页 ID，或公开主页暂时读不到，稍后重试 |
| 笔记只读到一部分 | 为避免数据残缺会放弃本次同步；等页面加载稳定后重试 |
| 平台改版后读不到数据 | 采集依赖网页后台的结构，需要更新采集代码 |
