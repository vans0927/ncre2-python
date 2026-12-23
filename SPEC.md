# SPEC — ncre2-python M1（骨架 + 学 / 练 / 错题 / 模考 / 我的）

## 目标用户与场景
零基础的中职一年级学生，**手机浏览器为主**（4~6 寸竖屏，触控），电脑也能用。
考试：全国计算机等级考试二级 Python 语言程序设计，2027-03-27 上机。满分 100，60 及格。
题型：单选 40 题 40 分（公共基础 10 + Python 30）；操作题 60 分（基本操作 3 题 15 分、简单应用 2 题 25 分、综合应用 1 题 20 分）。

## 硬约束（不许违反）
1. 纯静态原生 HTML/CSS/JS，单目录即可跑。**不许** npm、构建、打包、任何前端框架、任何 CDN 脚本、后端、登录。
2. 唯一外部请求 = Pyodide，且**只在真正点「运行」时才懒加载**；首屏加载不得请求任何外部域名。Pyodide 只允许从 `https://fastly.jsdelivr.net/pyodide/v0.27.2/full/` 加载（URL 写成一个常量方便以后换源）。加载失败要显示可读提示，不能白屏或卡死。
3. 所有用户数据只在 localStorage（键前缀 `ncre2.v1.`），无账号无上传。「我的」页提供导出/导入 JSON。
4. 中文界面；移动端优先：viewport meta、`-webkit-text-size-adjust`、底部 tab bar 固定（含 `env(safe-area-inset-bottom)` 适配）、所有可点区域 ≥44px 高、正文字号 ≥16px、代码块横向滚动不撑破页面。
5. 不写任何真实考试题库原文的爬取/盗用；题目自己编写，风格贴近真题。
6. 代码块里 Python 示例必须真能跑通并和标注的输出一致。

## 交互结构（hash 路由，5 个底部 tab）
`#/learn`（学）· `#/practice`（练）· `#/wrong`（错题）· `#/exam`（模考）· `#/me`（我的）
顶部 header：页面标题 + 距 2027-03-27 剩余天数（`examCountdown()`，用本地日期算整天数）。刷新/前进后退要能恢复当前页与子页面（hash 变化驱动渲染）。
整体浅色主题 + 一个深色开关（`prefers-color-scheme` 自动跟随，选择存 localStorage），配色稳重不花哨，字体用系统字体栈。禁止用 emoji 当唯一图标。

## 1) 学 `#/learn`
数据 `data/learn.json`（12 个模块：8 个 Python 模块 + 4 个公共基础模块，见 schema）。
- 列表页：按 group 分组（Python 基础 / 公共基础）展示模块卡片，显示每模块「已读 x/y」。
- 点模块进 `#/learn/<moduleId>`：纵向卡片列表，每张卡 = 标题 + 正文 + 可选示例代码块。
- 正文渲染（js/md.js，自写轻量渲染器）：空行分段、`### ` 小标题、`- ` 无序列表、`1. ` 有序列表、行内 `` `code` ``、`**粗体**`、结尾 ``` 围栏代码块（含语言标注则忽略）。**必须转义 HTML**（先转义再替换标记，防 XSS，也防代码里的 `<` `>` 被当标签）。
- 每张卡底部：「标记已读 / 已读」切换（写 localStorage）；已读状态在列表页计数。
- 代码块右上角两个按钮：「复制」（navigator.clipboard，降级用 textarea+execCommand）和「运行」。「运行」调 Pyodide 跑该代码并把 stdout 显示在代码块下方的输出区；同时检查代码里有没有 `input(`，有就用每行 `<code>` 底部输入的「测试输入」文本框内容作为 stdin（按行喂）。输出区标 `输出` / `错误(红色)`，超过 20 行折叠。
- 待确认：页面底部留「上一个 / 下一个模块」导航。

### learn.json schema
```json
{"modules":[{"id":"py-basic","name":"Python 语言基础语法元素","group":"python",
  "cards":[{"id":"py-basic-1","title":"变量与赋值","body":"markdown-lite 文本","code":"可选，字符串或省略"}]}]}
```
内容要求（M1）：12 个模块齐全，每模块 ≥2 张卡，覆盖 2025 版大纲要点：
Python：① 基本语法元素（缩进/注释/变量/输入输出/数字与字符串/类型转换/eval）② 基本数据类型（int/float/complex/bool/str 方法/切片/format）③ 程序控制结构（if/for/while/break/continue/else 子句/异常 try-except）④ 函数与代码复用（def/参数默认值/关键字参数/可变参数/lambda/作用域/递归）⑤ 组合数据类型（list/tuple/dict/set 常用方法与推导式）⑥ 文件与数据格式化（open 模式/read/readline/readlines/write/csv/json）⑦ 程序设计方法（pip/模块导入/标准库 random/time/turtle 概念）⑧ 计算生态（jieba/PyInstaller 等第三方库常识、第三方库获取方式）。
公共基础：⑨ 计算机系统基础 ⑩ 基本数据结构与算法 ⑪ 程序设计基础与软件工程 ⑫ 数据库设计基础。
每张卡正文 150~400 字，讲人话、配 1 个能跑的小例子，不要抄教材。

## 2) 练 `#/practice`
- 章节选择页：列出 12 个模块 + 「全部模块」，每项显示该模块题数与历史正确率。
- 进入 `#/practice/<module|all>`：一次 10 题（不足 10 就用全部），单选 4 选项，选完**立即**判对错：
  - 对：选项绿色 + 「回答正确」+ 解析；
  - 错：所选红色、正确项绿色 + 「回答错误」+ 解析（解析始终展示）；
  - 「下一题」按钮；最后一题给结果页：10 题对错点阵、正确率、「错题已自动收进错题本」、按钮「重做本组 / 返回章节」。
- 选项 A/B/C/D 标注。题干里用 ``` 围栏的代码段要按代码块渲染。
- 每题做题记录（对/错）累计进统计；错题写入错题本。

### questions.json schema（数组）
```json
[{"id":"q-pyb-001","module":"py-basic","stem":"题干（可含 ```代码``` 围栏）",
  "options":["A 内容","B 内容","C 内容","D 内容"],"answer":1,"explain":"解析文字"}]
```
`answer` 是 0..3 的下标。M1 至少 30 题（Python 各模块 ≥3 题，公共基础 ≥8 题），**答案必须正确**：凡是带代码的题，先自己把代码推一遍，保证标注答案与 Python 实际行为一致（按 Python 3.8 语义）。

## 3) 错题本 `#/wrong`
- 列表：题干摘要 + 所属模块 + 错了几次 + 上次错的时间；点开可看完整题 + 解析。
- 「重做」：原地重做该题，答对则 `rightStreak+1`，**连对 2 次自动移出错题本**（`localStorage` 记录），答错重置 streak。也允许手动「移除」。
- 空态文案：「还没有错题，去练几题吧」+ 跳转按钮。
- 错题本记录结构 `ncre2.v1.wrong = {qid: {count, streak, lastTs}}`。

## 4) 模考 `#/exam`
- 入口页：显示试卷列表（MP1 只有 1 张样卷 `data/exams.json`）+ 历史考次（最近 5 次：时间 / 选择得分 / 操作得分 / 总分）。
- 开考：建议全屏；**120 分钟倒计时**（存开始时间戳，刷新页面要能续考；超时自动交卷）。
- 答题界面：一页一题 + 顶部进度「3/46」+ 右上倒计时 mm:ss；可「跳到某题」（题号网格，已答/未答/当前不同态）；「交卷」需二次确认。
- 交卷后：选择题自动判分（每题 1 分 × 40）；操作题区域每题一个代码编辑器（`<textarea>` + 等宽字体 + Tab 插入 4 空格不跳焦点）、「运行判分」按钮（走 Pyodide，按 `ops.json` 的 `tests` 逐条喂 stdin 比 stdout，trim 尾空白后逐行比较；全过得分，部分过给一半并显示通过数）、以及「查看参考答案/解析」折叠区。
- 总分 = 选择得分 + 操作得分（满分 100）；显示是否达 60 分线。
- 试卷记录写 `ncre2.v1.exams`（历史 5 条）。

### ops.json schema（数组）
```json
[{"id":"op-sample-01","title":"基本操作题：计算平均分","type":"basic","score":5,
  "prompt":"markdown 题干，说明从 stdin 读什么、输出什么格式",
  "tests":[{"stdin":"90\n80\n70\n","expect":"80.00"}],
  "reference":"参考答案代码（字符串）","explain":"可选"}]}
```
`type`: basic（基本操作，≤5 分）| simple（简单应用，10~15 分）| comprehensive（综合应用，20 分）。
判分口径：运行用户代码、stdin 喂 `tests[i].stdin`、stdout 与 `expect` 做 `.strip()` 后按行比较（忽略每行尾随空格）。**不要**要求 turtle 画图题（无法程序判分）。M1 至少 6 题（3 basic + 2 simple + 1 comprehensive），每题的 `reference` 必须真能通过自己写的 `tests`（按 Python 3.8 语义心算确认，或者你没法直接跑就逐行推演并在报告里声明）。

### exams.json schema
```json
{"papers":[{"id":"sample-1","title":"样卷 1（2027 版大纲）","durationSec":7200,
  "choiceRule":{"count":40},"opIds":["op-sample-01","..."]}]}
```
选择题从 questions.json 抽（不足 40 题就按现有题数，界面显示「样卷 N/40」），抽题用可复现的洗牌（按 paperId 做种子的确定性顺序）。

## 5) 我的 `#/me`
- 统计卡：距考试天数、已读知识点 x/总数、累计做题数、总正确率、错题数、模考次数与最高分。
- 深色模式开关。
- 「导出备份」下载 `ncre2-backup-YYYYMMDD.json`（全部 `ncre2.v1.*` 键）；「导入备份」选文件读回校验后覆盖（二次确认）；「重置学习数据」（二次确认，清 `ncre2.v1.*`）。

## 运行环境与兼容
- 目标：iOS Safari 15+ / Android Chrome 100+ / 桌面 Chrome。ES2017 语法（不用可选链以外的实验特性；可以用 `?.` `??`）。
- 静态资源路径全部相对（站点挂在 `/ncre/` 子路径下，**不能用 `/` 开头的绝对路径**——除 hash 路由外）。
- 首屏 JS 总量控制在 ~60KB 内；无图（用 CSS/SVG 内联）。

## 验收（你可以自己跑的都跑，跑不了的由主代理跑）
1. `python tests/smoke_check.py` → 起 http.server、GET `/` 返回 200 且含 5 个 tab 文案、`data/*.json` 全部 JSON 可解析且满足上面 schema 与数量下限（12 模块/每模块 ≥2 卡/≥30 题/≥6 ops/1 卷）、所有 questions 的 answer 在 0..3、每题 4 个选项、id 唯一、module 在 learn.json 里存在；输出 `SMOKE OK`。
2. 每个 `ops.json` 的 `reference` 能在本机 Python 3.8+ 语义下通过自己的 `tests`（能跑就真跑，写进 smoke_check 里；如果 python 执行被审批门拦住，就在报告里声明为未执行项，由主代理跑）。
3. `node --check js/app.js js/pyodide-run.js js/md.js` 语法通过（若 node 可用）。
4. 报告里逐条申报：哪些验证真跑了、哪些没跑、内容里你自己拿不准的地方（比如某题答案）。不许写「无偏离」。

## 本轮不做（下轮）
PWA / service worker / manifest；题库扩到 400 题；全真模拟卷多套；排行榜/多用户；任何后端。
