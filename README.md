# dsh-session-finder

**给 DeepSeek Harness 用的跨会话全文搜索浮窗。**

`Ctrl+F` 一按，搜遍本机所有历史会话的正文——中文任意子串都能命中，点结果直接跳到那句话，并高亮出来。

> 包名仍为 `dsh-search-plus`，这样可以直接替换安装、不改现有 profile 里的依赖名。
> 仓库名 `dsh-session-finder` 最初表示**定位逻辑重写过的改进分支**；本仓库又在这条分支上只加了一处性能补丁。

- 原始插件：[pcysanji/dsh-search-plus](https://github.com/pcysanji/dsh-search-plus)（MIT，0.1.0）
- 定位重写：[zyl33687/dsh-session-finder](https://gitee.com/zyl33687/dsh-session-finder)（MIT，v1.0.1）
- 本仓库：[hentai-joshu/dsh-session-finder](https://github.com/hentai-joshu/dsh-session-finder)，只改索引解压的让出节奏，见下一节

---

## 为什么不用 DSH 内置搜索

DSH 内置的 SQLite FTS5 对中文不友好：

| 分词器 | 问题 |
| --- | --- |
| `unicode61`（默认） | 把一整串汉字当成**一个 token**：搜「富集」能中，搜「集到」必 0 |
| `trigram` | 要求查询 ≥ 3 字，两字中文词全废 |

本插件不用分词索引，而是自建「正文语料 + 偏移表」（`corpus.bin` / `docs.jsonl` / `state.json`），
查询时做**字节级子串扫描**。代价是每次全量扫一遍，收益是中文任意子串都能命中。

上游作者实测本机 347 个会话（79 主会话 + 268 子智能体）、15.8 MB 语料：单次查询 **30 ms** 上下。

---

## 这个 fork 改了什么

**只有一处：建索引时不再长时间占住事件循环。**

上游 `decompressFrames()` 一次性同步解压整包，一个 22 MB 的会话日志就能让界面僵住两秒多。
本仓库改成每解 2 帧 `await setImmediate(...)`，把控制权还给宿主，索引内容与产物不变。

| | 最长连续卡顿 | 全量重建总耗时 |
| --- | --- | --- |
| 上游 v1.0.1 | 841–877 ms | 11.5–16.7 s |
| 本仓库 | **318–437 ms** | 12.0–14.1 s |

macOS，155 个会话 / 311 MB 日志，同一份快照交错跑三轮，5 ms 定时器探针测最长事件循环间隔；
总耗时落在噪声里，没有变慢。

产物逐字节相同：同一份快照分别用两版建库，`corpus.bin`（16,088,803 B）与
`docs.jsonl`（2,700,638 B）用 `cmp` 比对完全一致。

没有采用的方案：换 libuv 异步 zstd——实测总耗时 15.8 s，比同步还慢三倍。

---

## 功能

### 搜索

| 维度 | 选项 |
| --- | --- |
| 范围 | `所有会话` / `仅此对话` / `仅标题` |
| 层级 | 主会话（默认）/ 勾选后含**子智能体** |
| 过滤 | 时间范围（全部时间 / 近 7 天 / 自定义…）、工作区 |

- 结果按**会话分组**，组头显示 `会话标题`（子智能体显示 `父会话 / 子智能体名`）
- 每个会话组默认露**时间最近的 6 条**，底部「展开其余 N 条」按了才铺开
- 搜索侧**不做条数截断**（每会话也不截）；上限 500 条只是防极端查询撑爆响应的硬保护，
  真触及时顶部显示 `返回 / 共 N 条`
- 结果行标注：`[用户|助手] 会话标题 · 时间 · 第 N 条消息 · ×N（同一条消息里的命中处数）`

### 定位与高亮

点一条结果，会依次做：

1. **切会话**（跨工作区会自动连接目标工作区）
2. 用 `seq → turnOutline 投影 → data-chat-turn` 把范围收窄到**命中所在的那一轮**
3. 宿主 API **`ISession.loadThrough(seq)`** 把目标事件确定地加载进来（不再靠"把滚动条拉到底赌分页"）
4. 按 `[data-chat-flow-kind]` **逐条消息**评分，取匹配窗口最长的一条；精确匹配失败时按
   **Dice 系数（bigram 重合率）** 找最像的那一处，相似度低于阈值就**不乱跳**，如实说明
5. 目标被折叠时自动展开——包括 DSH 的「过程区」（`hidden="until-found"`）
6. **全部命中涂淡黄**，你点的那一处涂实心琥珀 + 深色字，8 秒后自动清除
7. 展开会撑开布局，所以滚到中央后**持续复核 4 秒**，跑偏就纠正，高亮始终停在视口中央

### 子智能体

- 索引里区分主会话 / 子智能体，勾选开关即可把子智能体的对话也纳入搜索
- 子智能体条目显示自己的名字（取自会话日志 `subagent/descriptor` 的 `label`）；
  早期没有名字的会话显示短 id（与 DSH 面包屑里的 uuid 前 8 位一致）
- **在子智能体会话内部搜索**时，「仅此对话」正常工作：原地定位、展开、高亮
- 但在父会话里搜到子智能体的命中时，**只会跳到父会话**并提示是哪个子智能体——
  DSH 不允许从外部直接打开子会话（`openSession` 只返回只读视图，提示「父会话当前不在线」），
  需要用它顶部的「N 个子智能体」菜单进入

---

## 搜什么：白名单

只索引**两类内容**：你打的字（`user`）和助手说出口的回复（`reply`）。

|  | user 消息 | 助手回复 |
| --- | --- | --- |
| **主会话** | 默认开 | 默认开 |
| **子智能体** | 勾「子智能体」才搜 | 勾「子智能体」才搜 |

默认 = 主会话 × (user + reply)，也就是**「我看过的」**。

**思考（`reasoning`）不进索引**——它是模型的内心过程，不是对话内容。

以下来源即使混在 `user/message` 里也一律丢弃：

`time-context`（时间快照）、`agent-instructions`（AGENTS.md 注入）、`runtime-context`（沙箱/权限）、
`skill-catalog` / `skill`（技能目录）、`agent-message`（子代理通知）、`subagent-settled`、
`model-selection`、`compact-checkpoint`（上下文压缩包），以及 `tool/call`、`tool/result`、
`command/*`、`assistant/message` 里的 `reasoning` 与 `tool-call` 块。

**未来新增的未知 kind 也默认丢弃**——这是白名单，不会跟着 DSH 版本漂。

---

## 安装

插件市场里搜不到本仓库，用 git 地址装：

```sh
dsh plugin --profile <你的 profile> add git+https://github.com/hentai-joshu/dsh-session-finder.git
```

国内网络也可以从 Gitee 镜像装（内容与 GitHub 同步）：

```sh
dsh plugin --profile <你的 profile> add git+https://gitee.com/mly0213/dsh-session-finder.git
```

Windows 桌面版的 `dsh` 通常不在 PATH 里，用完整路径：

```powershell
& "$env:LOCALAPPDATA\Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd" plugin --profile desktop add git+https://github.com/hentai-joshu/dsh-session-finder.git
```

开发时用本地目录更方便（改客户端半边后刷新页面即生效）：

```powershell
& "...\dsh.cmd" plugin --profile desktop add "link:C:\path\to\dsh-session-finder"
```

- 装完**重启 DSH**：宿主半边在进程启动时注册 HTTP 路由
- 之后改 `client.js` 只要**刷新页面**；改 `index.js` 必须重启

卸载：

```powershell
& "...\dsh.cmd" plugin --profile desktop remove dsh-search-plus
```

---

## 用法

在任意对话里按 `Ctrl+F`，或点会话标题栏右侧的放大镜。快捷键可点搜索框右侧的键位按钮改写（存在 localStorage）。

| 按键 | 作用 |
| --- | --- |
| `↑` `↓` | 选择结果 |
| `Enter` | 打开并定位 |
| `Esc` | 关闭浮窗 |
| `Ctrl+F` | 开 / 关 |

---

## 首屏与索引

首次启动会在后台建索引（本机 347 个会话约 9 秒），期间按 `Ctrl+F` 会显示「正在建索引」。

索引产物在 `$DSH_HOME/cache/session-search-panel/`：

| 文件 | 内容 |
| --- | --- |
| `corpus.bin` | 所有命中候选正文的拼接字节流 |
| `docs.jsonl` | 每条正文的会话 / 序号 / 类型 / 偏移 |
| `state.json` | 会话元信息（标题、工作区、父子关系、块统计） |
| `diag.log` | 定位诊断（上限 512 KB，超出自动轮转为 `diag.log.1`） |

增量更新：只重建**文件大小或修改时间变化**的会话日志；`INDEX_VERSION` 变化时全量重建。

---

## 兼容性

- 开发与实测环境：**DSH 0.2.0-rc.2**，Windows 桌面版，Node 24
- 本仓库补丁在 macOS 15.8 / DSH 0.2.2-rc.5（Node 24.21）上实测：155 个会话建库正常，五套测试全过（测试跑在 Node 25.9）
- 依赖的 DOM 契约：`[data-conversation-scroll]`、`[data-conversation-session]`、
  `[data-chat-flow-kind]`、`[data-chat-turn]`、`[data-turn-process-hidden]`
- 依赖的宿主服务：`ctx.webServer.register`、`ctx.sessions.binding(id).session.loadThrough(seq)`、
  `ctx.uiWorkspace.openSession`
- 会话日志格式：`session.v4.jsonl.zstd`（多帧 zstd，逐帧解析）。
  DSH 若升级日志格式，宿主半边需要跟着改

---

## 已知限制

- 不含工具调用、工具输出、命令输出（按设计丢弃）
- 定位靠文本匹配而非 DOM 锚点：很老的会话需要 `loadThrough` 加载，超时则只切会话并提示
- 同一轮里若有多个高度相似的段落，仍可能选到相邻那一处（有全量高亮兜底，能一眼看出）
- 子智能体会话无法从外部直接打开，只能跳父会话（宿主限制）
- 只索引本机 `$DSH_HOME/sessions`，不含远程设备
- 全程本地：只读会话日志，不发起任何网络请求

---

## 开发与测试

```sh
npm test
```

macOS 上 `test/locate.test.mjs`、`test/toast.test.mjs`、`test/settle.test.mjs` 需要 Chrome：

```sh
CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" npm test
```

前三个测试都不复制实现，而是按内容标记从源文件切片，改代码测试跟着变；
剪枝测试用临时目录跑真实建库流程；`settle` 测滚动稳定后高亮是否仍在视口内。

| 文件 | 覆盖 |
| --- | --- |
| `test/extract.test.mjs` | 切出 `index.js` 的 `extractDocs`：白名单只收 user/reply、8 种注入 + 未知 kind 全丢弃、工具结果不入库、子会话头字段与 `label`/`mode` 解析正确（8 条断言） |
| `test/locate.test.mjs` | 切出 `client.js` 的定位实现，在 Chrome headless 里跑：不误跳、噪声被拒、折叠展开后命中、精确命中、不跨轮取候选、`hidden="until-found"` 展开（6 条断言） |
| `test/toast.test.mjs` | 切出 `toast` / `ensureToastStyle`，断言提示条真的 `position:fixed` 且落在视口内——防止"弹窗创建了但看不见"（6 条断言） |
| `test/prune.test.mjs` | 用临时 `DSH_HOME` 造两个真会话，删掉一个再增量刷新：断言残留索引被剪掉、其关键词搜不到、另一个会话不受影响 |
| `test/settle.test.mjs` | 高亮落位后布局继续变化（图片加载/折叠展开），断言 4 秒复核期内高亮始终停在视口中央（7 条断言） |

Chrome 不在默认位置时用 `CHROME_PATH` 指定。

---

## 目录

```
index.js             宿主半边：HTTP 路由 + 语料索引（本地全文扫描）
client.js            客户端半边：浮窗、快捷键、分组列表、定位与高亮
cordis.patch.yml     插件注册
package.json         插件清单（dsh.bundle / dsh.client）
test/                四套回归测试（抽取 / 定位 / 提示条 / 剪枝）
docs/                上游界面截图
README.upstream.md   上游原始说明
CHANGELOG.md         改动记录
```

---

## 许可

MIT。原始版权归 **Changye Pan**（上游作者），定位重写归 **zyl33687**，
本仓库的索引让出补丁归 **maliyang**，同样以 MIT 发布。见 [LICENSE](./LICENSE)。
