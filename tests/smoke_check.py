#!/usr/bin/env python3
"""本机验收脚本：起 http.server 抓页面 + 校验 data/*.json schema + 跑 ops 参考答案。

用法：python tests/smoke_check.py
成功时最后一行输出 SMOKE OK。
"""
import json
import os
import re
import socket
import subprocess
import sys
import threading
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.chdir(ROOT)

failures = []
checks = 0


def check(cond, msg):
    global checks
    checks += 1
    if not cond:
        failures.append(msg)
    return cond


def load_json(name):
    path = os.path.join(ROOT, "data", name)
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def load_json_optional(name):
    path = os.path.join(ROOT, "data", name)
    if not os.path.isfile(path):
        return None
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


# ---------------------------------------------------------------- 0. schedule.json（75 天计划）
TASK_TYPES = {"learn", "practice", "wrong", "ops", "manual", "exam"}


def check_schedule(data, module_ids, op_ids, paper_ids):
    if not check(isinstance(data, dict), "schedule.json: 缺失或顶层不是对象"):
        return
    days = data.get("days")
    if not check(isinstance(days, list), "schedule.json: days 不是数组"):
        return
    check(len(days) == 75, "schedule.json: 天数 %d，期望 75" % len(days))
    check(data.get("startDate") == "2027-01-11",
          "schedule.json: startDate %r，期望 2027-01-11" % data.get("startDate"))
    check(data.get("endDate") == "2027-03-26",
          "schedule.json: endDate %r，期望 2027-03-26" % data.get("endDate"))

    import datetime
    def to_date(s):
        try:
            return datetime.date.fromisoformat(s)
        except (TypeError, ValueError):
            return None

    if days:
        check(days[0].get("date") == "2027-01-11",
              "schedule.json: 第一天是 %r，期望 2027-01-11" % days[0].get("date"))
        check(days[-1].get("date") == "2027-03-26",
              "schedule.json: 最后一天是 %r，期望 2027-03-26" % days[-1].get("date"))

    prev = None
    for i, d in enumerate(days):
        ds = to_date(d.get("date"))
        if not check(ds is not None, "schedule.json: 第 %d 个元素 date %r 非法" % (i + 1, d.get("date"))):
            prev = None
            continue
        if prev is not None:
            check((ds - prev).days == 1,
                  "schedule.json: 日期不连续，%s 之后是 %s" % (prev.isoformat(), ds.isoformat()))
        prev = ds
        check(d.get("day") == i + 1, "schedule.json: %s 的 day 是 %r，期望 %d"
              % (d.get("date"), d.get("day"), i + 1))

        tasks = d.get("tasks")
        if not check(isinstance(tasks, list) and len(tasks) >= 1,
                     "schedule.json: %s 没有任何 task" % d.get("date")):
            continue
        for j, t in enumerate(tasks):
            where = "schedule.json: %s 第 %d 个 task" % (d.get("date"), j + 1)
            check(isinstance(t, dict), where + " 不是对象")
            if not isinstance(t, dict):
                continue
            check(bool(t.get("text")), where + " 缺少 text")
            typ = t.get("type")
            check(typ in TASK_TYPES, where + " 的 type %r 不在 %s 内" % (typ, sorted(TASK_TYPES)))
            mid = t.get("moduleId")
            if mid is not None:
                check(mid == "all" or mid in module_ids,
                      where + " 的 moduleId %r 不在 learn.json 中" % mid)
            if typ == "learn":
                check(bool(mid), where + " 是 learn 但缺少 moduleId")
            if typ == "practice":
                check(mid == "all" or mid in module_ids,
                      where + " 的 moduleId %r 不存在" % mid)
                cnt = t.get("count")
                check(isinstance(cnt, int) and cnt > 0, where + " 的 count %r 非法" % cnt)
            if typ == "ops":
                check(t.get("opId") in op_ids,
                      where + " 的 opId %r 不在 ops.json 中" % t.get("opId"))
            if typ == "exam":
                check(t.get("paperId") in paper_ids,
                      where + " 的 paperId %r 不在 exams.json 中" % t.get("paperId"))

    phases = data.get("phases")
    if not check(isinstance(phases, list) and len(phases) >= 1, "schedule.json: phases 缺失"):
        return
    for ph in phases:
        pid = ph.get("id")
        frm, to = to_date(ph.get("from")), to_date(ph.get("to"))
        if not check(frm is not None and to is not None,
                     "schedule.json: phase %r 的 from/to 非法" % pid):
            continue
        counted = [d for d in days
                   if to_date(d.get("date")) is not None
                   and frm <= to_date(d.get("date")) <= to
                   and d.get("phase") == pid]
        check(len(counted) == ph.get("days"),
              "schedule.json: phase %s 实际 %d 天，phases[].days 写的是 %r"
              % (pid, len(counted), ph.get("days")))
        check(sum(1 for d in days
                  if to_date(d.get("date")) is not None and frm <= to_date(d.get("date")) <= to) == ph.get("days"),
              "schedule.json: phase %s 的 from/to 区间天数与 phases[].days 不一致" % pid)
    total_phase_days = sum(p.get("days") or 0 for p in phases)
    check(total_phase_days == len(days),
          "schedule.json: 各 phase 天数合计 %d，与 days 总数 %d 不一致" % (total_phase_days, len(days)))


# ---------------------------------------------------------------- 1. 静态服务
class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def start_server():
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    sock.close()
    srv = ThreadingHTTPServer(("127.0.0.1", port), QuietHandler)
    srv.daemon_threads = True
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    return srv, port


def http_get(port, path):
    url = "http://127.0.0.1:%d%s" % (port, path)
    with urllib.request.urlopen(url, timeout=10) as r:
        return r.status, r.read().decode("utf-8", "replace")


def check_pages(port):
    status, html = http_get(port, "/index.html")
    check(status == 200, "GET /index.html 返回 %s，期望 200" % status)
    for tab in ("learn", "practice", "wrong", "exam", "me"):
        check('data-tab="%s"' % tab in html, "index.html 缺少 tab: %s" % tab)
    for label in ("学", "练", "错题", "模考", "我的"):
        check(">%s<" % label in html, "index.html 缺少底部 tab 文案: %s" % label)
    for name in ("css/app.css", "js/app.js", "js/pyodide-run.js", "js/md.js"):
        check(name in html, "index.html 未引用 %s" % name)
    check('src="/' not in html and 'href="/' not in html,
          "index.html 含以 / 开头的绝对路径（站点挂在子路径 /ncre/ 下）")
    check('name="viewport"' in html, "index.html 缺少 viewport meta")

    for asset in ("css/app.css", "js/app.js", "js/pyodide-run.js", "js/md.js", "data/schedule.json"):
        st, _ = http_get(port, "/" + asset)
        check(st == 200, "GET /%s 返回 %s" % (asset, st))

    # 内置 Pyodide（vendor 目录必须随站点一起发布，且 pyodide-run.js 首选它）
    for asset in ("vendor/pyodide/pyodide.js", "vendor/pyodide/pyodide.asm.wasm",
                  "vendor/pyodide/python_stdlib.zip", "vendor/pyodide/pyodide-lock.json"):
        if check(os.path.isfile(os.path.join(ROOT, asset)), "缺少内置 Pyodide 文件 %s" % asset):
            st, _ = http_get(port, "/" + asset)
            check(st == 200, "GET /%s 返回 %s" % (asset, st))
    try:
        with open(os.path.join(ROOT, "js", "pyodide-run.js"), "r", encoding="utf-8") as f:
            src = f.read()
        check("'vendor/pyodide/'" in src, "pyodide-run.js 没有把 vendor/pyodide/ 作为首选源")
        check("gcore.jsdelivr.net" in src and "unpkg.com" in src,
              "pyodide-run.js 缺少 CDN 回退源（gcore / unpkg）")
        # 国内镜像必须排在本地 vendor 源之前，且标准库走 stdLibURL 指向 unpkg
        check("registry.npmmirror.com" in src and
              src.index("registry.npmmirror.com") < src.index("index: PYODIDE_INDEX_URL"),
              "pyodide-run.js 未把 registry.npmmirror.com 国内镜像排在 vendor/pyodide/ 之前")
        check("stdLibURL" in src and "https://unpkg.com/pyodide@0.27.2/python_stdlib.zip" in src,
              "pyodide-run.js 缺少 stdLibURL（应指向 unpkg 上的 python_stdlib.zip）")
    except OSError as e:
        check(False, "读取 js/pyodide-run.js 失败: %s" % e)


# ---------------------------------------------------------------- 2. learn.json
def check_learn(data):
    modules = data.get("modules")
    check(isinstance(modules, list), "learn.json: modules 不是数组")
    check(len(modules) == 12, "learn.json: 模块数 %d，期望 12" % len(modules))
    ids = set()
    groups = {"python": 0, "public": 0}
    for m in modules:
        mid = m.get("id")
        check(bool(mid), "learn.json: 模块缺少 id")
        check(mid not in ids, "learn.json: 模块 id 重复 %s" % mid)
        ids.add(mid)
        check(m.get("group") in ("python", "public"),
              "learn.json: 模块 %s 的 group 非法: %r" % (mid, m.get("group")))
        groups[m.get("group")] = groups.get(m.get("group"), 0) + 1
        cards = m.get("cards")
        check(isinstance(cards, list) and len(cards) >= 2,
              "learn.json: 模块 %s 卡片数少于 2" % mid)
        card_ids = set()
        for c in cards or []:
            cid = c.get("id")
            check(bool(cid), "learn.json: %s 有卡片缺少 id" % mid)
            check(cid not in card_ids, "learn.json: %s 卡片 id 重复 %s" % (mid, cid))
            card_ids.add(cid)
            check(bool(c.get("title")), "learn.json: 卡片 %s 缺少 title" % cid)
            body = c.get("body") or ""
            check(len(body) >= 60, "learn.json: 卡片 %s 正文过短(%d 字)" % (cid, len(body)))
            if c.get("code") is not None:
                check(isinstance(c["code"], str), "learn.json: 卡片 %s 的 code 不是字符串" % cid)
    check(groups.get("python") == 8, "learn.json: Python 模块数 %d，期望 8" % groups.get("python"))
    check(groups.get("public") == 4, "learn.json: 公共基础模块数 %d，期望 4" % groups.get("public"))
    return {m["id"] for m in modules}


# ---------------------------------------------------------------- 3. questions.json
def check_questions(data, module_ids):
    check(isinstance(data, list), "questions.json: 顶层不是数组")
    check(len(data) >= 220, "questions.json: 题数 %d，期望 >=220" % len(data))
    ids = set()
    per_module = {}
    for q in data:
        qid = q.get("id")
        check(bool(qid), "questions.json: 有题缺少 id")
        check(qid not in ids, "questions.json: id 重复 %s" % qid)
        ids.add(qid)
        mid = q.get("module")
        check(mid in module_ids, "questions.json: %s 的 module %r 不在 learn.json 中" % (qid, mid))
        per_module[mid] = per_module.get(mid, 0) + 1
        opts = q.get("options")
        check(isinstance(opts, list) and len(opts) == 4, "questions.json: %s 选项数不是 4" % qid)
        ans = q.get("answer")
        check(isinstance(ans, int) and 0 <= ans <= 3,
              "questions.json: %s 的 answer 非法: %r" % (qid, ans))
        check(bool(q.get("stem")), "questions.json: %s 缺少 stem" % qid)
        check(bool(q.get("explain")), "questions.json: %s 缺少 explain" % qid)
    for m in ("py-basic", "py-datatype", "py-control", "py-func",
              "py-composite", "py-file", "py-design", "py-eco"):
        check(per_module.get(m, 0) >= 20,
              "questions.json: Python 模块 %s 只有 %d 题，期望 >=20" % (m, per_module.get(m, 0)))
    for m in ("pub-system", "pub-ds", "pub-se", "pub-db"):
        check(per_module.get(m, 0) >= 10,
              "questions.json: 公共基础模块 %s 只有 %d 题，期望 >=10" % (m, per_module.get(m, 0)))
    pub = sum(per_module.get(m, 0) for m in
              ("pub-system", "pub-ds", "pub-se", "pub-db"))
    check(pub >= 40, "questions.json: 公共基础 %d 题，期望 >=40" % pub)
    levels = {}
    for q in data:
        lv = q.get("level")
        if lv is not None:
            check(lv in (1, 2, 3), "questions.json: %s 的 level 非法 %r" % (q.get("id"), lv))
            levels[lv] = levels.get(lv, 0) + 1
    print("      题库分布（共 %d 题）：" % len(data))
    for m in sorted(per_module):
        print("        %-14s %d" % (m, per_module[m]))
    print("      level 分层：%s（未标注 %d 题）"
          % (", ".join("%d=%d" % (k, levels[k]) for k in sorted(levels)), len(data) - sum(levels.values())))
    return ids



# ---------------------------------------------------------------- 3b. 带代码的题实际跑一遍
STEM_CODE_RE = re.compile(r"```[a-z]*\n(.*?)```", re.S)
NO_OUTPUT_OPT = "什么都不输出"


def check_stem_code_runs(data):
    """题干里带围栏代码的题：实际执行代码，核对 answer 下标对应的选项。

    比对口径：
      - 选项文本与实跑 stdout 逐字一致（或空白折叠后一致）；
      - 选项是字面串「什么都不输出」且实跑 stdout 为空；
      - 选项是「A、C 两行」「输出 6 行」这类纯描述文本 -> 计入 skipped，打印出来供人工复核。
    其余不一致一律判失败。
    """
    ran = 0
    skipped = []
    for q in data:
        m = STEM_CODE_RE.search(q.get("stem") or "")
        if not m:
            continue
        code = m.group(1)
        if "input(" in code:
            skipped.append(q["id"] + "(需要 stdin)")
            continue
        proc = subprocess.run([sys.executable, "-X", "utf8", "-c", code],
                              input="", capture_output=True, text=True,
                              encoding="utf-8", timeout=20,
                              cwd=os.path.join(ROOT, "tests"))
        if proc.returncode != 0:
            check(False, "questions.json: %s 题干代码本身跑不通: %s"
                  % (q["id"], (proc.stderr or "")[-200:]))
            continue
        got = proc.stdout.strip()
        opt = (q["options"][q["answer"]] or "").strip()
        ran += 1
        if got == opt:
            continue
        squashed = re.sub(r"\s+", " ", got).strip()
        opt_norm = re.sub(r"\s+", " ", opt).strip()
        if squashed == opt_norm or squashed.replace("\n", " ").strip() == opt_norm:
            continue
        if got == "" and opt == NO_OUTPUT_OPT:
            continue
        # 选项里用字面量 \n 表示换行、其余字符逐字一致，也算通过
        if opt.replace("\\n", "\n") == got:
            continue
        if re.search(r"\d+\s*[行次]", opt) or "、" in opt or "两行" in opt:
            skipped.append(q["id"] + "(描述性选项，需人工复核)")
            continue
        check(False, "questions.json: %s 标注答案与实跑不符\n  实际输出: %r\n  选项文本: %r"
              % (q["id"], got, opt))
    print("      题干代码实跑 %d 题，描述性/需 stdin 跳过 %d 题：%s"
          % (ran, len(skipped), ", ".join(skipped) if skipped else "无"))


# ---------------------------------------------------------------- 4. ops.json
def norm(text):
    text = (text or "").replace("\r\n", "\n").replace("\r", "\n")
    lines = [ln.rstrip(" \t") for ln in text.split("\n")]
    return "\n".join(lines).strip("\n").strip()


def run_reference(ref, stdin_text):
    env = dict(os.environ)
    env["PYTHONIOENCODING"] = "utf-8"
    env["PYTHONUTF8"] = "1"
    proc = subprocess.run(
        [sys.executable, "-X", "utf8", "-c", ref],
        input=stdin_text,
        capture_output=True,
        text=True,
        encoding="utf-8",
        env=env,
        timeout=20,
    )
    return proc


def check_ops(data, exec_refs=True):
    check(isinstance(data, list), "ops.json: 顶层不是数组")
    check(len(data) >= 6, "ops.json: 题数 %d，期望 >=6" % len(data))
    ids = set()
    kinds = {"basic": 0, "simple": 0, "comprehensive": 0}
    for op in data:
        oid = op.get("id")
        check(bool(oid), "ops.json: 有题缺少 id")
        check(oid not in ids, "ops.json: id 重复 %s" % oid)
        ids.add(oid)
        t = op.get("type")
        check(t in kinds, "ops.json: %s 的 type 非法 %r" % (oid, t))
        kinds[t] = kinds.get(t, 0) + 1
        score = op.get("score")
        if t == "basic":
            check(isinstance(score, (int, float)) and score <= 5,
                  "ops.json: %s basic 题分值 %r 超过 5" % (oid, score))
        elif t == "simple":
            check(isinstance(score, (int, float)) and 10 <= score <= 15,
                  "ops.json: %s simple 题分值 %r 不在 10~15" % (oid, score))
        elif t == "comprehensive":
            check(score == 20, "ops.json: %s comprehensive 题分值 %r 不是 20" % (oid, score))
        tests = op.get("tests")
        check(isinstance(tests, list) and len(tests) >= 1, "ops.json: %s 没有测试用例" % oid)
        check(bool(op.get("prompt")), "ops.json: %s 缺少 prompt" % oid)
        ref = op.get("reference")
        check(isinstance(ref, str) and len(ref) > 0, "ops.json: %s 缺少 reference" % oid)
        for tc in tests or []:
            check("stdin" in tc and "expect" in tc, "ops.json: %s 测试用例缺少 stdin/expect" % oid)
        if exec_refs and isinstance(ref, str) and ref:
            for i, tc in enumerate(tests or []):
                proc = run_reference(ref, tc.get("stdin", ""))
                if proc.returncode != 0:
                    check(False, "ops.json: %s 参考答案第 %d 组崩溃 rc=%s: %s"
                          % (oid, i + 1, proc.returncode, (proc.stderr or "")[-300:]))
                    continue
                got = norm(proc.stdout)
                want = norm(tc.get("expect", ""))
                check(got == want, "ops.json: %s 第 %d 组输出不符\n  期望: %r\n  实际: %r"
                      % (oid, i + 1, want, got))
    check(kinds.get("basic", 0) >= 6, "ops.json: basic 题 %d，期望 >=6" % kinds.get("basic", 0))
    check(kinds.get("simple", 0) >= 6, "ops.json: simple 题 %d，期望 >=6" % kinds.get("simple", 0))
    check(kinds.get("comprehensive", 0) >= 6,
          "ops.json: comprehensive 题 %d，期望 >=6" % kinds.get("comprehensive", 0))
    check(len(data) >= 18, "ops.json: 题数 %d，期望 >=18" % len(data))
    # 每题至少 2 组测试（1 正常 + 1 边界）
    for op in data:
        check(len(op.get("tests") or []) >= 2,
              "ops.json: %s 测试用例只有 %d 组，期望 >=2" % (op.get("id"), len(op.get("tests") or [])))
        check(op.get("type") != "turtle" and "turtle" not in (op.get("title") or ""),
              "ops.json: %s 是 turtle 画图题，无法自动判分" % op.get("id"))
    return ids


# ---------------------------------------------------------------- 5. exams.json
def check_exams(data, op_ids, ops_by_id=None):
    papers = data.get("papers")
    check(isinstance(papers, list) and len(papers) >= 4, "exams.json: 试卷 %d 张，期望 >=4" % len(papers or []))
    ops_by_id = ops_by_id or {}
    seen_sets = []
    for p in papers or []:
        pid = p.get("id")
        check(bool(pid), "exams.json: 试卷缺少 id")
        if pid and pid != "sample-1":
            check(p.get("durationSec") == 7200,
                  "exams.json: %s 的 durationSec 是 %r，期望 7200" % (pid, p.get("durationSec")))
            title = p.get("title") or ""
            check("押题" not in title and "真题" not in title,
                  "exams.json: %s 的 title 自称真题/押题：%r" % (pid, title))
        check(isinstance(p.get("durationSec"), int) and p["durationSec"] > 0,
              "exams.json: %s 的 durationSec 非法" % pid)
        rule = p.get("choiceRule") or {}
        check(isinstance(rule.get("count"), int) and 15 <= rule["count"] <= 60,
              "exams.json: %s 的 choiceRule.count 非法" % pid)
        if pid and pid != "sample-1":
            check(rule.get("count") == 40, "exams.json: %s 的 choiceRule.count 不是 40" % pid)
        oids = p.get("opIds") or []
        check(len(oids) == 6, "exams.json: %s 的操作题 %d 道，期望 6" % (pid, len(oids)))
        check(len(set(oids)) == len(oids), "exams.json: %s 的 opIds 有重复" % pid)
        for oid in oids:
            check(oid in op_ids, "exams.json: %s 引用了不存在的 opId %s" % (pid, oid))
        if pid and pid != "sample-1":
            # 每卷至少 3 basic + 2 simple + 1 comprehensive，且合计 60 分
            got_types = [ops_by_id[o].get("type") for o in oids if o in ops_by_id]
            total = sum(ops_by_id[o].get("score", 0) for o in oids if o in ops_by_id)
            check(got_types.count("basic") >= 3, "exams.json: %s 的 basic 题只有 %d 道" % (pid, got_types.count("basic")))
            check(got_types.count("simple") >= 2, "exams.json: %s 的 simple 题只有 %d 道" % (pid, got_types.count("simple")))
            check(got_types.count("comprehensive") >= 1, "exams.json: %s 的 comprehensive 题只有 %d 道" % (pid, got_types.count("comprehensive")))
            check(total == 60, "exams.json: %s 的操作题分值合计 %s，期望 60" % (pid, total))
        seen_sets.append(frozenset(oids))
    # 不同卷的 op 组合不能完全相同
    if len(seen_sets) > 1:
        check(len(set(seen_sets)) == len(seen_sets),
              "exams.json: 存在完全相同的 opIds 组合")


def exam_paper_ids(data):
    return {p.get("id") for p in (data.get("papers") or []) if p.get("id")}


# ---------------------------------------------------------------- 6. node --check
def check_js():
    import shutil
    node = shutil.which("node")
    if not node:
        print("  [跳过] 未找到 node，跳过语法检查")
        return
    for f in ("js/app.js", "js/pyodide-run.js", "js/md.js"):
        proc = subprocess.run([node, "--check", f], capture_output=True, text=True)
        check(proc.returncode == 0, "node --check %s 失败:\n%s" % (f, proc.stderr.strip()))


# ---------------------------------------------------------------- main
def main():
    print("== ncre2-python smoke check ==")
    srv, port = start_server()
    try:
        check_pages(port)
        print("[1/6] 静态页面与资源  OK" if not failures else "[1/6] 静态页面与资源  失败")

        schedule = load_json_optional("schedule.json")
        if not check(schedule is not None, "data/schedule.json 不存在"):
            schedule = {}
        learn = load_json("learn.json")
        module_ids = check_learn(learn)
        print("[2/6] learn.json  schema 检查完成")

        questions = load_json("questions.json")
        check_questions(questions, module_ids)
        check_stem_code_runs(questions)
        print("[3/6] questions.json schema + 题干代码实跑完成（%d 题）" % len(questions))

        ops = load_json("ops.json")
        op_ids = check_ops(ops, exec_refs=True)
        # 每题都得回了真结果：12 道新题 + 原有 6 道，reference 必须全部跑通自己的 tests
        print("      操作题分类：basic=%d simple=%d comprehensive=%d"
              % (sum(1 for o in ops if o.get("type") == "basic"),
                 sum(1 for o in ops if o.get("type") == "simple"),
                 sum(1 for o in ops if o.get("type") == "comprehensive")))
        print("[4/6] ops.json schema + 参考答案自测完成（%d 题）" % len(ops))

        exams = load_json("exams.json")
        check_exams(exams, op_ids, {o["id"]: o for o in ops})
        check_schedule(schedule, module_ids, op_ids, exam_paper_ids(exams))
        print("[5/6] exams.json + schedule.json（75 天计划）schema 检查完成")

        before = len(failures)
        check_js()
        print("[6/6] JS 语法检查完成" if len(failures) == before else "[6/6] JS 语法检查  失败")
    finally:
        srv.shutdown()

    print("")
    if failures:
        print("失败 %d 项 / 共 %d 项检查:" % (len(failures), checks))
        for f in failures:
            print("  - " + f)
        return 1
    print("SMOKE OK（%d 项检查全部通过）" % checks)
    return 0


if __name__ == "__main__":
    sys.exit(main())
