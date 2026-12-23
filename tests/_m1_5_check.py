#!/usr/bin/env python3
"""M1.5 交互冒烟（临时脚本）：今日任务卡 / #/plan / #/ops/<id> / 仅选择题模考。

用法：python tests/_m1_5_check.py http://127.0.0.1:8791/index.html
"""
import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cdp_flow import CDP, find_chrome, free_port  # noqa: E402
import subprocess  # noqa: E402
import tempfile  # noqa: E402
import urllib.request  # noqa: E402


def wait_for(cdp, expr, timeout=20, label=""):
    end = time.time() + timeout
    while time.time() < end:
        try:
            if cdp.eval(expr):
                return True
        except RuntimeError:
            pass
        time.sleep(0.15)
    raise RuntimeError("超时等待: " + (label or expr))


def set_fake_today(cdp, y, m, d):
    """在页面脚本执行前注入伪造的 Date（用 CDP addScriptToEvaluateOnNewDocument）。"""
    if getattr(cdp, "_fake_id", None):
        cdp.cmd("Page.removeScriptToEvaluateOnNewDocument", identifier=cdp._fake_id)
    cdp._fake_id = cdp.cmd("Page.addScriptToEvaluateOnNewDocument", source="""
      (function(){
        var RealDate = Date;
        var fixed = new RealDate(%d, %d, %d, 12, 0, 0).getTime();
        function FakeDate(a){
          if (this instanceof FakeDate) {
            if (arguments.length === 0) return new RealDate(fixed);
            if (arguments.length === 1) return new RealDate(a);
            return new RealDate(a, arguments[1], arguments[2], arguments[3]||0,
              arguments[4]||0, arguments[5]||0, arguments[6]||0);
          }
          return new RealDate(fixed).toString();
        }
        FakeDate.prototype = RealDate.prototype;
        FakeDate.now = function(){ return fixed; };
        FakeDate.parse = RealDate.parse;
        FakeDate.UTC = RealDate.UTC;
        window.Date = FakeDate;
      })();
    """ % (y, m - 1, d))["identifier"]


def main():
    chrome = find_chrome()
    if not chrome:
        print("SKIP: 未找到 Chrome")
        return 0
    port = free_port()
    profile = tempfile.mkdtemp(prefix="ncre2-m15-")
    proc = subprocess.Popen([
        chrome, "--headless=new", "--disable-gpu", "--no-sandbox",
        "--remote-debugging-port=%d" % port, "--user-data-dir=" + profile,
        "about:blank",
    ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    fails = []
    try:
        base = "http://127.0.0.1:%d" % port
        info = None
        for _ in range(80):
            try:
                info = json.loads(urllib.request.urlopen(base + "/json/list", timeout=2).read())
                if info:
                    break
            except Exception:
                time.sleep(0.2)
        page = [t for t in info if t.get("type") == "page"][0]
        cdp = CDP(page["webSocketDebuggerUrl"])
        cdp.cmd("Page.enable")
        cdp.cmd("Runtime.enable")
        cdp.cmd("Emulation.setDeviceMetricsOverride", width=390, height=844,
                deviceScaleFactor=2, mobile=True)
        url = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8791/index.html"

        nav = {"n": 0}

        def go(hash_, label):
            # 每次强制整页重载（否则只改 hash 不会重新执行文档脚本）
            nav["n"] += 1
            cdp.cmd("Page.navigate", url=url + "?_m15=" + str(nav["n"]) + hash_)
            time.sleep(0.6)

        # ---- 伪造“今天”= 计划第 1 天
        set_fake_today(cdp, 2027, 1, 11)
        go("#/learn", "learn")
        wait_for(cdp, "!!document.querySelector('.today-card')", 20, "今日任务卡")
        info = cdp.eval("""(function(){
          var c=document.querySelector('.today-card');
          return { text:c.innerText, tasks:c.querySelectorAll('.task-row').length,
                   checks:c.querySelectorAll('.task-check').length,
                   jumps:[].map.call(c.querySelectorAll('.task-jump'),function(a){return a.getAttribute('href')}) };
        })()""")
        print("  今日卡片:", json.dumps(info, ensure_ascii=False)[:400])
        if "第 1 天" not in info["text"] or "共 75 天" not in info["text"]:
            fails.append("今日卡片缺少「第 1 天 / 共 75 天」")
        if "第 1 阶段" not in info["text"]:
            fails.append("今日卡片缺少阶段名")
        if "今日判据" not in info["text"]:
            fails.append("今日卡片缺少「今日判据」")
        if info["tasks"] != 2 or info["checks"] != 2:
            fails.append("今日任务行数 %s / 勾选框 %s，期望 2/2" % (info["tasks"], info["checks"]))
        if "#/learn/py-basic" not in info["jumps"] or "#/practice/py-basic" not in info["jumps"]:
            fails.append("今日任务跳转链接不对: %s" % info["jumps"])

        # 勾选第一项 -> localStorage
        cdp.eval("document.querySelectorAll('.today-card .task-check')[0].click()")
        time.sleep(0.2)
        stored = cdp.eval("localStorage.getItem('ncre2.v1.day.2027-01-11')")
        print("  勾选后 localStorage:", stored)
        if not stored or '"0"' not in stored:
            fails.append("勾选没有写入 ncre2.v1.day.2027-01-11")
        if "已勾 1/2" not in cdp.eval("document.querySelector('.today-card').innerText"):
            fails.append("勾选后没有更新「已勾」计数")

        # 未开始：伪造今天 = 2026-12-23
        set_fake_today(cdp, 2026, 12, 23)
        go("#/learn", "learn-notstarted")
        txt = cdp.eval("document.querySelector('.today-card').innerText")
        print("  未开始卡片:", txt.replace("\n", " | ")[:200])
        if "还有 19 天" not in txt or "计划 1月11日 开始" not in txt:
            fails.append("未开始状态文案不对: %r" % txt)
        cdp.eval("""[].filter.call(document.querySelectorAll('.today-card button'),function(b){
          return b.textContent.indexOf('预览第 1 天')>=0;})[0].click()""")
        time.sleep(0.2)
        if cdp.eval("document.querySelectorAll('.today-card .task-row').length") < 1:
            fails.append("预览第 1 天任务没有展开")

        # ---- #/plan
        go("#/plan", "plan")
        wait_for(cdp, "document.querySelectorAll('.phase-card').length===4", 20, "4 个阶段卡")
        pinfo = cdp.eval("""(function(){
          return { phases:document.querySelectorAll('.phase-card').length,
                   days:document.querySelectorAll('.plan-day').length,
                   weeks:document.querySelectorAll('.plan-day-head').length,
                   title:document.getElementById('pageTitle').textContent,
                   active:document.querySelectorAll('.tab-link.active').length };
        })()""")
        print("  #/plan:", json.dumps(pinfo, ensure_ascii=False))
        if pinfo["days"] != 75:
            fails.append("#/plan 天数行 %d，期望 75" % pinfo["days"])
        if pinfo["active"] != 1:
            fails.append("#/plan 时底部 tab 没有高亮「我的」")
        cdp.eval("document.querySelectorAll('.plan-day-head')[0].click()")
        time.sleep(0.2)
        if cdp.eval("document.querySelectorAll('.plan-day-body .task-check').length") < 1:
            fails.append("展开某一天后没有任务勾选框")

        # ---- #/ops/<id>
        go("#/ops/op-basic-01", "ops")
        wait_for(cdp, "!!document.querySelector('.op-editor')", 20, "操作题编辑器")
        oinfo = cdp.eval("""(function(){
          return { hasPrompt:!!document.querySelector('.panel .md'),
                   hasRef:document.body.innerText.indexOf('查看参考答案')>=0,
                   hasStdin:document.body.innerText.indexOf('自定义输入')>=0 };
        })()""")
        print("  #/ops:", json.dumps(oinfo, ensure_ascii=False))
        if not (oinfo["hasPrompt"] and oinfo["hasRef"] and oinfo["hasStdin"]):
            fails.append("#/ops 页面结构不完整: %s" % oinfo)
        cdp.eval("document.querySelector('.op-editor').value='print(1)'")
        cdp.eval("document.querySelector('.op-editor').dispatchEvent(new Event('input',{bubbles:true}))")
        time.sleep(0.6)
        if not cdp.eval("!!JSON.parse(localStorage.getItem('ncre2.v1.opCode.op-basic-01')||'null')"):
            fails.append("#/ops 编辑内容没有存 localStorage")

        # ---- 仅选择题模考
        go("#/exam/start/sample-1/choice", "exam-choice")
        wait_for(cdp, "document.body.innerText.indexOf('仅选择题')>=0", 20, "仅选择题标记")
        einfo = cdp.eval("""(function(){ return {
          timer:document.querySelector('.exam-timer').textContent,
          text:document.body.innerText.slice(0,200) }; })()""")
        print("  模考:", json.dumps(einfo, ensure_ascii=False)[:300])
        m = einfo["timer"]
        mins = int(m.split("剩余")[-1].strip().split(":")[0])
        if not (44 <= mins <= 45):
            fails.append("仅选择题倒计时不是 45 分钟: %s" % einfo["timer"])
        if cdp.eval("document.body.innerText.indexOf('操作题')>=0 && document.querySelectorAll('.op-editor').length>0"):
            fails.append("仅选择题模式不应出现操作题编辑器")

        # 交卷 -> 历史里应有 choiceOnly:true，结果页显示「仅选择题」
        cdp.eval("[].forEach.call(document.querySelectorAll('.opt'),function(o){o.click()});true")
        cdp.eval("[].filter.call(document.querySelectorAll('button'),function(b){return b.textContent==='交卷';})[0].click()")
        time.sleep(0.3)
        cdp.eval("document.querySelector('.modal [data-act=\"ok\"]').click()")
        time.sleep(0.8)
        rinfo = cdp.eval("""(function(){
          var h=JSON.parse(localStorage.getItem('ncre2.v1.exams')||'[]');
          return { n:h.length, last:h[0]||null, page:document.body.innerText.slice(0,300) };
        })()""")
        print("  交卷后:", json.dumps(rinfo, ensure_ascii=False)[:300])
        if not rinfo["last"] or not rinfo["last"].get("choiceOnly"):
            fails.append("仅选择题交卷没有写入 choiceOnly 历史")
        if "仅选择题" not in rinfo["page"]:
            fails.append("结果页没有标注「仅选择题」")
        # ---- #/ops 真跑 Pyodide 判分（用 ops.json 参考答案，应全过）
        go("#/ops/op-basic-01", "ops-run")
        wait_for(cdp, "!!document.querySelector('.op-editor')", 20, "操作题编辑器")
        ref = json.dumps("import sys\n\nlines = [line.strip() for line in sys.stdin if line.strip() != \"\"]\n"
                         "nums = [float(x) for x in lines]\navg = sum(nums) / len(nums)\n"
                         "print(format(avg, \".2f\"))")
        cdp.eval("document.querySelector('.op-editor').value=" + ref)
        cdp.eval("document.querySelector('.op-editor').dispatchEvent(new Event('input',{bubbles:true}))")
        cdp.eval("[].filter.call(document.querySelectorAll('button'),function(b){"
                 "return b.textContent==='运行判分';})[0].click()")
        ok = False
        for _ in range(120):
            time.sleep(0.5)
            t = cdp.eval("document.querySelector('.ops-result').innerText")
            if "测试通过" in t:
                ok = True
                break
        print("  Pyodide 判分:", "OK" if ok else "超时", "|",
              cdp.eval("document.querySelector('.ops-result').innerText")[:80].replace("\n", " "))
        if not ok:
            fails.append("#/ops 运行判分没有完成（若为首次加载超时请重跑）")

        print("")
        if fails:
            print("FAIL:")
            for f in fails:
                print("  - " + f)
            return 1
        print("M1.5 CDP OK")
        return 0
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()


if __name__ == "__main__":
    sys.exit(main())
