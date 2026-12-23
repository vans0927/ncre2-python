# ncre2-python — 计算机二级 Python 手机学习站

纯静态前端（无 npm / 无构建 / 无后端）。本目录就是站点根目录，直接丢到静态服务器即可运行。

## 运行 / 本地预览
- 目录已通过 junction 挂在 `C:\Users\vans0\Documents\hermes-share\ncre`，dufs 8090/8010 直接对外：
  - 手机（同 WiFi）: http://192.168.1.24:8010/ncre/
  - 本机: http://127.0.0.1:8010/ncre/
- 也可以在本目录起：`python -m http.server 8791` 访问 http://127.0.0.1:8791/
- 必须走 http(s)，不要用 file:// 打开（fetch data/*.json 会被拦）

## 约定
- 只用原生 HTML/CSS/ES2017 JS。**不引入任何框架/CDN/构建工具/后端**。
- Python 引擎（Pyodide）**优先用仓库自带的 `vendor/pyodide/`**（pyodide.js / pyodide.asm.js / pyodide.asm.wasm / python_stdlib.zip / pyodide-lock.json，约 2s 就绪），按需懒加载；本地失败依次回退 `https://gcore.jsdelivr.net/pyodide/v0.27.2/full/` → `https://unpkg.com/pyodide@0.27.2/`，全失败提示「Python 引擎加载失败：检查网络后重试」。禁止用 `cdn.jsdelivr.net`（国内不通）。**不要动 vendor/pyodide/ 里的文件内容**，`.gitignore` 不得排除 `vendor/`。
- 唯一外部请求仍是按需加载的 Python 引擎（仅点「运行 / 判分」时才发生），首屏零外部请求。
- 数据文件在 `data/*.json`，运行时 fetch；改内容只改 data。
- 用户学习数据存 localStorage，键前缀 `ncre2.v1.`；「我的」页提供导出/导入 JSON。
- 行尾 LF，UTF-8 无 BOM。中文界面。
- 考试日期常量：2027-03-27（倒计时基准）。

## 文件
- index.html / css/app.css / js/app.js（路由+状态）/ js/pyodide-run.js（Pyodide 封装）/ js/md.js（轻量 markdown 渲染）
- data/learn.json  data/questions.json  data/ops.json  data/exams.json  data/schedule.json（75 天计划，只读）
- tests/smoke_check.py（本机验收脚本，起 http.server 抓页面 + 校验数据 JSON schema）
- tests/_m1_5_check.py（可选交互冒烟：今日任务卡 / #/plan / #/ops/<id> / 仅选择题模考，需 Chrome + websocket-client）
