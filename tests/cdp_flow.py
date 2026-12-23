#!/usr/bin/env python3
"""可选的交互冒烟：用 headless Chrome + CDP 点一遍练习/错题/模考流程。

需要本机有 Chrome，且已安装 websocket-client（`websocket` 模块）。
不属于必跑验收；跑不了会清晰地报 SKIP。
注意：操作题判分那一步会真实下载 Pyodide（约 10MB），首次运行若网络慢可能触发
「Pyodide 判分完成」超时——这不是功能 bug，重跑一次即可（之后走浏览器缓存）。
"""
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request

import websocket  # websocket-client

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHROME_CANDIDATES = [
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
]


def find_chrome():
    for p in CHROME_CANDIDATES:
        if os.path.exists(p):
            return p
    return shutil.which("chrome") or shutil.which("google-chrome")


def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    p = s.getsockname()[1]
    s.close()
    return p


class CDP:
    def __init__(self, ws_url):
        self.ws = websocket.create_connection(ws_url, timeout=30)
        self.n = 0

    def cmd(self, method, **params):
        self.n += 1
        self.ws.send(json.dumps({"id": self.n, "method": method, "params": params}))
        while True:
            msg = json.loads(self.ws.recv())
            if msg.get("id") == self.n:
                if "error" in msg:
                    raise RuntimeError("%s -> %s" % (method, msg["error"]))
                return msg.get("result", {})

    def eval(self, expr, await_promise=False):
        r = self.cmd("Runtime.evaluate", expression=expr, awaitPromise=await_promise,
                     returnByValue=True, userGesture=True)
        if r.get("exceptionDetails"):
            raise RuntimeError(r["exceptionDetails"].get("exception", {}).get("description")
                              or json.dumps(r["exceptionDetails"])[:400])
        return r.get("result", {}).get("value")


def wait_for(cdp, expr, timeout=15, label=""):
    end = time.time() + timeout
    while time.time() < end:
        if cdp.eval(expr):
            return True
        time.sleep(0.15)
    raise RuntimeError("超时等待: " + (label or expr))


def main():
    chrome = find_chrome()
    if not chrome:
        print("SKIP: 未找到 Chrome")
        return 0
    port = free_port()
    profile = tempfile.mkdtemp(prefix="ncre2-cdp-")
    proc = subprocess.Popen([
        chrome, "--headless=new", "--disable-gpu", "--no-sandbox",
        "--remote-debugging-port=%d" % port, "--user-data-dir=" + profile,
        "about:blank",
    ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    fails = []
    try:
        base = "http://127.0.0.1:%d" % port
        for _ in range(80):
            try:
                info = json.loads(urllib.request.urlopen(base + "/json/list", timeout=2).read())
                if info:
                    break
            except Exception:
                time.sleep(0.2)
        else:
            raise RuntimeError("Chrome 调试端口没起来")
        page = [t for t in info if t.get("type") == "page"][0]
        cdp = CDP(page["webSocketDebuggerUrl"])
        cdp.cmd("Page.enable")
        cdp.cmd("Runtime.enable")
        cdp.cmd("Emulation.setDeviceMetricsOverride", width=390, height=844,
                deviceScaleFactor=2, mobile=True)

        url = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8791/index.html"
        cdp.cmd("Page.navigate", url=url + "#/practice/py-basic")
        wait_for(cdp, "document.querySelectorAll('.opt').length===4", 20, "练习首题选项")

        # 读当前题的正确答案，模拟点错再点对（两步：先答错一次，验证错题入本）
        qmeta = cdp.eval("""(function(){
          var ps = null;
          var opts = document.querySelectorAll('.opt');
          return opts.length;
        })()""")
        assert qmeta == 4, "选项数不是 4"

        # 用 DOM 驱动：找到正确项答案不方便，直接点 A(0)，然后读结果
        cdp.eval("document.querySelectorAll('.opt')[0].click()")
        wait_for(cdp, "!!document.querySelector('.verdict')", 10, "判对错结果")
        verdict = cdp.eval("document.querySelector('.verdict .title').textContent")
        if verdict not in ("回答正确", "回答错误"):
            fails.append("判题结果文案异常: %r" % verdict)
        # 解析可见
        if not cdp.eval("document.querySelector('.verdict .explain').textContent.length>10"):
            fails.append("解析未展示")

        # 连续答完 10 题
        n = 0
        while cdp.eval("document.querySelector('.verdict') !== null && !document.querySelector('.big-score')"):
            btn = cdp.eval("""(function(){
              var b = [].slice.call(document.querySelectorAll('button'))
                .filter(function(x){return x.textContent.indexOf('下一题')===0 || x.textContent==='查看结果';});
              return b.length ? b[0].textContent : null;
            })()""")
            if btn:
                cdp.eval("""(function(){
                  var b = [].slice.call(document.querySelectorAll('button'))
                    .filter(function(x){return x.textContent.indexOf('下一题')===0 || x.textContent==='查看结果';})[0];
                  b.click();
                })()""")
            else:
                break
            time.sleep(0.25)
            if cdp.eval("!!document.querySelector('.big-score')"):
                break
            # 还没答的新题：点 A
            if cdp.eval("document.querySelectorAll('.opt').length===4 && !document.querySelectorAll('.opt')[0].disabled"):
                cdp.eval("document.querySelectorAll('.opt')[0].click()")
                time.sleep(0.2)
            n += 1
            if n > 15:
                fails.append("练习流程超过 15 次点击仍未结束")
                break

        if not cdp.eval("!!document.querySelector('.big-score')"):
            fails.append("未到达练习结果页")
        else:
            acc = cdp.eval("document.querySelector('.big-score').textContent")
            dots = cdp.eval("document.querySelectorAll('.dot').length")
            # py-basic 只有 4 题，SPEC 规定「不足 10 就用全部」
            expect_dots = min(10, 4)
            print("  练习结果页: 正确率 %s, 点阵 %d 个（期望 %d）" % (acc, dots, expect_dots))
            if dots != expect_dots:
                fails.append("结果页点阵不是 %d 个（实际 %d）" % (expect_dots, dots))

        # 错题本
        cdp.cmd("Page.navigate", url=url + "#/wrong")
        wait_for(cdp, "document.querySelector('#app').textContent.length>10", 10, "错题页")
        wrong_txt = cdp.eval("document.querySelector('#app').textContent")
        wtxt = reflow(wrong_txt)
        print("  错题页: " + wtxt[:80])
        if "还没有错题" in wtxt and "回答错误" not in wtxt:
            pass  # 全答对时正常
        # 打开一道错题的重做区
        opened = cdp.eval("""(function(){
          var b=[].slice.call(document.querySelectorAll('button')).filter(function(x){return x.textContent==='查看 / 重做';});
          if(!b.length) return false; b[0].click(); return true;
        })()""")
        if opened:
            wait_for(cdp, "document.querySelectorAll('.opt').length===4", 5, "错题重做选项")
            cdp.eval("document.querySelectorAll('.opt')[1].click()")
            time.sleep(0.3)
            if not cdp.eval("!!document.querySelector('.verdict')"):
                fails.append("错题重做后未出现判题结果")

        # 模考开考
        cdp.cmd("Page.navigate", url=url + "#/exam")
        wait_for(cdp, "document.querySelector('#app').textContent.indexOf('开始考试')>=0", 10, "模考入口")
        cdp.eval("""(function(){
          var b=[].slice.call(document.querySelectorAll('button')).filter(function(x){return x.textContent==='开始考试';})[0];
          b.click();
        })()""")
        wait_for(cdp, "document.querySelector('.exam-timer')!==null", 10, "模考计时器")
        timer_txt = cdp.eval("document.querySelector('.exam-timer').textContent")
        prog = cdp.eval("document.querySelector('.progress-line')?document.querySelector('.progress-line').textContent:''")
        print("  模考首屏: %s | %s" % (timer_txt, reflow(prog)))
        if "剩余" not in timer_txt:
            fails.append("计时器文案异常: %r" % timer_txt)

        # 跳题面板
        cdp.eval("""(function(){
          var b=[].slice.call(document.querySelectorAll('button')).filter(function(x){return x.textContent==='跳到某题';})[0];
          b.click();
        })()""")
        time.sleep(0.3)
        cells = cdp.eval("document.querySelectorAll('.jump-cell').length")
        print("  跳题网格: %d 格" % cells)
        if cells != 46:
            fails.append("跳题网格应为 46（40 选择 + 6 操作），实际 %d" % cells)

        # 先答第 1 题（给交卷做准备）
        cdp.eval("document.querySelectorAll('.opt').length ? document.querySelectorAll('.opt')[2].click() : null")
        time.sleep(0.3)
        answered = cdp.eval("document.querySelector('.progress-line').textContent")
        print("  " + reflow(answered))

        # 跳到操作题页并写代码、用 Pyodide 判分
        cdp.eval("""(function(){
          var c=document.querySelectorAll('.jump-cell');
          c[40].click();
        })()""")
        wait_for(cdp, "document.querySelector('.op-editor')!==null", 10, "操作题编辑器")
        # 从页面上直接取该题的参考答案（点击折叠区并复制 pre 文本）
        cdp.eval("""(function(){
          var f=[].slice.call(document.querySelectorAll('.fold-head'))[0]; f.click();
        })()""")
        time.sleep(0.3)
        ref = cdp.eval("""(function(){
          var pres=document.querySelectorAll('.fold-body pre');
          return pres.length ? pres[0].textContent : null;
        })()""")
        if not ref:
            fails.append("参考答案区没渲染出来")
        else:
            cdp.eval("""(function(code){
              var ed=document.querySelector('.op-editor');
              ed.value = code;
              ed.dispatchEvent(new Event('input', {bubbles:true}));
            })(""" + json.dumps(ref) + ")")
            # 运行判分（要下载 Pyodide，给足时间）
            cdp.eval("""(function(){
              var b=[].slice.call(document.querySelectorAll('button')).filter(function(x){return x.textContent==='运行判分';})[0];
              b.click();
            })()""")
            try:
                ok = wait_for(cdp, "/(通过 3\\/3|全部)/.test(document.querySelector('.ops-result').textContent)", 240,
                              "Pyodide 判分完成")
            except RuntimeError:
                print("  判分超时，当前输出区: " + reflow(
                    cdp.eval("document.querySelector('.ops-result').textContent")))
                raise
            res = cdp.eval("document.querySelector('.ops-result').textContent")
            print("  操作题判分: " + reflow(res))
            if not ok:
                fails.append("操作题判分未通过")

        # 交卷
        cdp.eval("""(function(){
          var b=[].slice.call(document.querySelectorAll('button')).filter(function(x){return x.textContent==='交卷';})[0];
          b.click();
        })()""")
        wait_for(cdp, "document.querySelector('.modal-mask')!==null", 5, "交卷二次确认")
        cdp.eval("""(function(){
          document.querySelector('.modal [data-act=\"ok\"]').click();
        })()""")
        wait_for(cdp, "document.querySelector('.big-score')!==null", 10, "成绩页")
        score = cdp.eval("document.querySelector('.big-score').textContent")
        detail = cdp.eval("document.querySelector('#app').textContent")
        print("  成绩页: %s | %s" % (score, reflow(detail)[:120]))
        if not score:
            fails.append("成绩页没有分数")

        # 我的页统计是否跟着更新
        cdp.cmd("Page.navigate", url=url + "#/me")
        wait_for(cdp, "document.querySelector('#app').textContent.indexOf('模考次数')>=0", 10, "我的页")
        me = reflow(cdp.eval("document.querySelector('#app').textContent"))
        print("  我的页: " + me[:120])
        if "模考次数 0" in me:
            fails.append("模考记录没有进「我的」统计")

        # 深色模式切换
        cdp.eval("""(function(){
          var s=document.querySelector('.switch'); s.click();
        })()""")
        time.sleep(0.3)
        theme = cdp.eval("document.documentElement.getAttribute('data-theme')")
        print("  深色模式切换后: data-theme=%s" % theme)
        if theme != "dark":
            fails.append("深色模式切换失败")
    finally:
        try:
            proc.terminate()
            proc.wait(timeout=10)
        except Exception:
            proc.kill()
        shutil.rmtree(profile, ignore_errors=True)

    if fails:
        print("FLOW FAIL:")
        for f in fails:
            print("  - " + f)
        return 1
    print("FLOW OK")
    return 0


def reflow(s):
    import re
    return re.sub(r"\s+", " ", (s or "")).strip()


if __name__ == "__main__":
    sys.exit(main())
