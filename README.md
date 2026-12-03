# dsh-session-finder

给 DeepSeek Harness（DSH）用的**会话全文搜索浮窗**：`Ctrl+F` 一按，搜遍本机所有历史会话的正文，中文任意子串都能命中，点结果直接跳到那句话。

> 包名仍为 `dsh-search-plus`，这是为了能直接替换安装、不改变现有 profile 里的依赖名。仓库名 `dsh-session-finder` 表示这是**改进分支**，不是上游原样镜像。

## 三份代码，各自是谁写的

这个仓库站在两个项目上面，功劳按层分清楚：

| 层 | 谁 | 做了什么 | 在哪 |
| --- | --- | --- | --- |
| ① 原始插件 | **Changye Pan**（pcysanji） | 整套搜索：自建语料 + 偏移表、字节级子串扫描、浮窗 UI、`Ctrl+F`、分组列表 | [pcysanji/dsh-search-plus](https://github.com/pcysanji/dsh-search-plus)（MIT，v0.1.0） |
| ② 定位重写 | **小蓝书**（zyl33687） | 「点结果之后怎么跳」整段重写：逐条评分、`loadThrough`、全量高亮、折叠轮扩圈、提示框配色 | [zyl33687/dsh-session-finder](https://gitee.com/zyl33687/dsh-session-finder)（Gitee，MIT，v0.2.1） |
| ③ 本仓库 | **maliyang**（hentai-joshu） | 宿主半边的索引性能：同步解压改为逐帧让出事件循环，建立索引时不再卡住整个 DSH | 本仓库 `index.js` |

②③ 都是在 ① 的基础上改，不是另起炉灶。三份都是 MIT，版权声明逐层保留在 [LICENSE](./LICENSE) 里。

本仓库相对 ② 只改了**宿主半边 `index.js`**，客户端 `client.js` 与 ② 的 v0.2.1 一致；② 相对 ① 只改了 `client.js`，宿主半边与 ① 一致。所以三份代码的差异是可以逐层对上的。

## 为什么会有这个分支

搜索本身很好用：上游不用分词索引，而是自建「正文语料 + 偏移表」（`corpus.bin` / `docs.jsonl` / `state.json`），查询时做字节级子串扫描。所以 DSH 内置 SQLite FTS5 搜不出来的东西它都能搜到——内置 `unicode61` 分词器会把一整串汉字当成**一个 token**，搜「富集」能中、搜「集到」必 0；换 `trigram` 又要求查询 ≥3 字，两字中文词全废。

实测本机 346 个会话、25 MB 语料，任意中文子串查询 **40 ms** 左右返回。

问题出在**跳转定位**：能搜到，但点进去经常落在错误的位置。

## 本分支修了什么

| 问题 | 上游行为 | 本分支 |
| --- | --- | --- |
| 同一句话在对话里出现多次 | 在全屏扁平文本里取 `indexOf` 的**第一个**命中 → 跳到别人那一条 | 按 `[data-chat-flow-kind]` **逐条消息**评分，取匹配窗口最长的一条 |
| 目标消息还没加载 | 每 0.7 s 把 `scrollTop` 归零，"赌"分页触发加载，28 s 后放弃 | 用宿主 API **`ISession.loadThrough(seq)`** 确定地把目标事件加载进来（15 s 上限） |
| 匹配不上时的兜底 | 退化成"所有消息里第一个含关键词的" → 看起来永远跳同一条 | **不再乱跳**；轮内匹配不上就停在正确的那一轮并如实说明 |
| markdown 渲染差异导致匹配失败 | 只做精确窗口匹配，符号/空白一变就整体失效 | 精确匹配失败后按 **Dice 系数（bigram 重合率）** 逐处算相似度，挑最像的那处 |
| 多处命中时无法判断 | 直接放弃并弹"无法确定是哪一处" | **全部命中涂淡黄**，点中的那一处涂实心琥珀 + 深色字，并在提示里报总数 |
| 滚动后被"自动跟随尾部"抢走 | 只滚一次，不校验 | 滚动后**复核**位置，跑偏自动纠正（最多 10 次） |
| 提示框黑底低对比 | 用了 `--dsw-alias-tooltip-bg` / `--dsw-alias-tooltip-label` | 换成本版本真实存在的 `--dsw-alias-bg-overlay` / `label-primary` / `border-l2` |

另外加了一条定位链路：`seq → turnOutline 投影 → data-chat-turn`，理论上可以把范围收到"命中所在的那一轮"。但当前 DSH 客户端的投影存储里拿不到 `turnOutline`（连接诊断里 `turn: null`），所以实际生效的是上表里的逐条评分 + 相似度兜底；一旦哪天投影可读，这条链路会自动接管。

## 安装

插件市场里搜不到本仓库，用 git 地址装（macOS / Linux）：

```sh
dsh plugin --profile desktop add git+https://github.com/hentai-joshu/dsh-session-finder.git
```

Windows 桌面版的 `dsh` 通常不在 PATH 里，用完整路径：

```powershell
& "$env:LOCALAPPDATA\Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd" plugin --profile desktop add git+https://github.com/hentai-joshu/dsh-session-finder.git
```

也可以用本地目录（开发时更方便，改完刷新页面就生效）：

```sh
dsh plugin --profile desktop add "link:/path/to/dsh-session-finder"
```

装完**重启 DSH**（宿主半边在进程启动时注册 HTTP 路由），然后刷新页面。

卸载：

```powershell
& "...\dsh.cmd" plugin --profile desktop remove dsh-search-plus
```

## 用法

在任意对话里按 `Ctrl+F`（或点会话标题栏右侧的放大镜）：

- **范围**：`所有会话` / `仅此对话` / `仅标题`
- **过滤**：时间范围、工作区
- `↑` `↓` 选择，`Enter` 打开并定位，`Esc` 关闭
- 定位后：**所有命中淡黄**，你点的那处实心琥珀，8 秒后自动清除
- 标题命中时只打开会话、停在正文，不做文本定位

## 索引性能（本仓库唯一的改动）

DSH 的会话日志是**多帧 zstd**（`session.v4.jsonl.zstd`）。上游解压是同步的：一个大会话几十 MB、上千帧，连续解压期间宿主的 Node 事件循环被完全占住，界面在这段时间里不响应。

实测（本机 141 个会话日志，取最大的 12 个共 119 MB，跑 3 轮）：

| 版本 | 总耗时 | 事件循环最长阻塞 |
| --- | --- | --- |
| 上游同步解压 | 4.7 s | **4.7 s（整段占满，探针 0 次触发）** |
| 改成 libuv 线程池异步 zstd | 15.8 s | 114 ms |
| **本仓库：同步解压 + 每 2 帧让出** | **5.1 s** | **367 ms** |

异步 zstd 虽然不卡了，但每帧都要跨线程调度，总耗时变成 3 倍多，建库反而更慢；每帧 `setImmediate` 让出只多 8% 的时间，阻塞从「整段卡死」降到几百毫秒，是这三者里最划算的。

同时解析改成**按帧流式**：不再把几百 MB 的日志拼成一个大字符串再 `split('\n')`，跨帧的半行用 `carry` 兜住。141 个会话日志逐字节比对，解析结果与上游完全一致（docs 数量、标题、正文全等）。

## 兼容性

- 在 **DSH 0.2.0-rc.2**（Windows 桌面版，Node 24）上开发与实测
- 依赖的 DOM 契约：`[data-conversation-scroll]`、`[data-conversation-session]`、`[data-chat-flow-kind]`、`[data-chat-turn]`
- 依赖的宿主服务：`ctx.sessions.binding(id).session.loadThrough(seq)`、`ctx.webServer.register`
- 宿主半边 `index.js` 与上游 0.1.0 **完全一致**，未做改动
- 会话日志格式为 `session.v4.jsonl.zstd`（多帧 zstd，逐帧解析）。DSH 若升级日志格式，宿主半边需要跟着改

## 已知限制

- 只索引**用户消息 + 助手正文**，不含工具调用、工具输出、推理过程
- 定位靠文本匹配而非真正的 DOM 锚点：很老的会话需要 `loadThrough` 加载，超时则只切会话
- 同一轮里若有多个高度相似的段落，仍可能选到相邻那一处（有全量高亮兜底，能一眼看出）
- 只索引本机 `$DSH_HOME/sessions`，不含远程设备
- 索引全部在本地：只读会话日志，产物写在 `$DSH_HOME/cache/session-search-panel/`，不发起任何网络请求

## 目录

```
index.js            宿主半边：HTTP 路由 + 语料索引（本仓库改了逐帧让出）
client.js           客户端半边：浮窗、快捷键、分组列表、定位与高亮（小蓝书重写，与 v0.2.1 一致）
cordis.patch.yml    插件注册
README.upstream.md  上游原始说明
CHANGELOG.md        本分支的改动记录
```

## 许可

MIT。原始版权归 **Changye Pan**（上游作者），定位重写归 **zyl33687**，本仓库的索引性能改动归 **maliyang**。三层修改同样以 MIT 发布。见 [LICENSE](./LICENSE)。
