/* app.js — 路由 / 状态 / 渲染（学 · 练 · 错题 · 模考 · 我的）
 * 纯 ES2017、无框架、无构建。数据全部来自 data/*.json，用户数据在 localStorage。
 */
(function () {
  'use strict';

  var PREFIX = 'ncre2.v1.';
  var EXAM_DATE = new Date(2027, 2, 27); // 2027-03-27
  var PASS_SCORE = 60;

  var appEl = document.getElementById('app');
  var titleEl = document.getElementById('pageTitle');
  var countdownEl = document.getElementById('countdown');

  var DATA = { learn: null, questions: null, ops: null, papers: null, schedule: null };
  var dataReady = false;
  var activeTimer = null;
  var practiceState = null;
  var examState = null; // 当前模考（内存对象，镜像在 localStorage）

  // ---------------------------------------------------------------- 工具
  function esc(s) { return MD.escapeHtml(s); }

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function read(key, dflt) {
    try {
      var raw = localStorage.getItem(PREFIX + key);
      if (raw == null) return dflt;
      return JSON.parse(raw);
    } catch (e) { return dflt; }
  }
  function write(key, val) {
    try { localStorage.setItem(PREFIX + key, JSON.stringify(val)); return true; }
    catch (e) { toast('本地存储写入失败，可能空间不足'); return false; }
  }
  function removeKey(key) { try { localStorage.removeItem(PREFIX + key); } catch (e) {} }

  function toast(msg) {
    var t = document.getElementById('toast');
    if (!t) {
      t = el('div', 'toast');
      t.id = 'toast';
      document.body.appendChild(t);
    }
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(t._timer);
    t._timer = setTimeout(function () { t.classList.remove('show'); }, 2200);
  }

  function confirmBox(title, message, okText) {
    return new Promise(function (resolve) {
      var mask = el('div', 'modal-mask');
      mask.innerHTML =
        '<div class="modal" role="dialog" aria-modal="true">' +
        '<h3>' + esc(title) + '</h3>' +
        '<p>' + esc(message) + '</p>' +
        '<div class="btn-row">' +
        '<button class="btn" data-act="cancel">取消</button>' +
        '<button class="btn btn-primary" data-act="ok">' + esc(okText || '确定') + '</button>' +
        '</div></div>';
      function close(result) {
        mask.remove();
        resolve(result);
      }
      mask.addEventListener('click', function (ev) {
        var act = ev.target.getAttribute('data-act');
        if (act === 'cancel') close(false);
        else if (act === 'ok') close(true);
        else if (ev.target === mask) close(false);
      });
      document.body.appendChild(mask);
      var okBtn = $('[data-act="ok"]', mask);
      if (okBtn) okBtn.focus();
    });
  }

  function examCountdown() {
    var now = new Date();
    var a = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    var b = new Date(EXAM_DATE.getFullYear(), EXAM_DATE.getMonth(), EXAM_DATE.getDate());
    return Math.round((b.getTime() - a.getTime()) / 86400000);
  }

  function fmtDate(ts) {
    var d = new Date(ts);
    function p(n) { return n < 10 ? '0' + n : '' + n; }
    return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function fmtScore(n) {
    var r = Math.round(n * 100) / 100;
    return String(r);
  }

  // 倒计时统一显示 mm:ss（分钟不折成小时，120 分钟就是 120:00）
  function fmtTime(sec) {
    if (sec < 0) sec = 0;
    var m = Math.floor(sec / 60);
    var s = Math.floor(sec % 60);
    function p(n) { return n < 10 ? '0' + n : '' + n; }
    return m + ':' + p(s);
  }

  function moduleById(id) {
    var m = DATA.learn.modules;
    for (var i = 0; i < m.length; i++) if (m[i].id === id) return m[i];
    return null;
  }
  function moduleName(id) {
    var m = moduleById(id);
    return m ? m.name : id;
  }
  function allCards() {
    var out = [];
    DATA.learn.modules.forEach(function (m) {
      m.cards.forEach(function (c) { out.push({ module: m, card: c }); });
    });
    return out;
  }
  function cardKey(moduleId, cardId) { return moduleId + '/' + cardId; }

  function readMap() { return read('read', {}); }
  function isRead(moduleId, cardId) { return !!readMap()[cardKey(moduleId, cardId)]; }
  function readCount(moduleId) {
    var m = moduleById(moduleId);
    if (!m) return 0;
    var map = readMap();
    return m.cards.filter(function (c) { return map[cardKey(moduleId, c.id)]; }).length;
  }
  function totalRead() {
    var map = readMap();
    return allCards().filter(function (x) { return map[cardKey(x.module.id, x.card.id)]; }).length;
  }

  function stats() { return read('stats', {}); }
  function recordAnswer(qid, correct) {
    var s = stats();
    var e = s[qid] || { ok: 0, bad: 0 };
    if (correct) e.ok += 1; else e.bad += 1;
    s[qid] = e;
    write('stats', s);
    if (!correct) addWrong(qid);
  }
  function moduleAccuracy(mid) {
    var s = stats();
    var ok = 0, total = 0;
    DATA.questions.forEach(function (q) {
      if (mid !== 'all' && q.module !== mid) return;
      var e = s[q.id];
      if (!e) return;
      ok += e.ok;
      total += e.ok + e.bad;
    });
    return total ? Math.round((ok / total) * 100) : null;
  }
  function overallStats() {
    var s = stats();
    var ok = 0, total = 0, attempted = 0;
    DATA.questions.forEach(function (q) {
      var e = s[q.id];
      if (!e) return;
      ok += e.ok; total += e.ok + e.bad;
      if (e.ok + e.bad > 0) attempted += 1;
    });
    return { ok: ok, total: total, attempted: attempted };
  }

  function wrongBook() { return read('wrong', {}); }
  function addWrong(qid) {
    var w = wrongBook();
    var e = w[qid] || { count: 0, streak: 0, lastTs: 0 };
    e.count += 1;
    e.streak = 0;
    e.lastTs = Date.now();
    w[qid] = e;
    write('wrong', w);
  }
  function questionById(qid) {
    for (var i = 0; i < DATA.questions.length; i++) if (DATA.questions[i].id === qid) return DATA.questions[i];
    return null;
  }
  function opById(id) {
    for (var i = 0; i < DATA.ops.length; i++) if (DATA.ops[i].id === id) return DATA.ops[i];
    return null;
  }

  // ---------------------------------------------------------------- markdown 与代码块
  function makeCodeBlock(code, runnable) {
    var wrap = el('div', 'codeblock');
    var head = el('div', 'code-head');
    head.appendChild(el('span', 'code-lang', 'python'));

    var actions = el('div', 'code-actions');
    var copyBtn = el('button', null, '复制');
    copyBtn.type = 'button';
    var runBtn = null;
    if (runnable) {
      runBtn = el('button', null, '运行');
      runBtn.type = 'button';
    }
    actions.appendChild(copyBtn);
    if (runBtn) actions.appendChild(runBtn);
    head.appendChild(actions);
    wrap.appendChild(head);

    var output = el('div', 'code-output');
    output.hidden = true;

    var hasInput = /\binput\s*\(/.test(code);
    var inputBox = null;
    if (runnable && hasInput) {
      var ib = el('div', 'code-run-input');
      ib.appendChild(el('label', null, '测试输入（每行一次 input()，可留空）'));
      inputBox = el('textarea');
      inputBox.rows = 2;
      inputBox.placeholder = '例如：\n张三\n90';
      ib.appendChild(inputBox);
      wrap.appendChild(ib);
    }

    var pre = el('pre');
    var codeEl = el('code', null, code);
    pre.appendChild(codeEl);
    wrap.appendChild(pre);
    wrap.appendChild(output);

    copyBtn.addEventListener('click', function () {
      copyText(code).then(function () {
        toast('已复制');
        copyBtn.textContent = '已复制';
        setTimeout(function () { copyBtn.textContent = '复制'; }, 1600);
      }).catch(function () { toast('复制失败，请长按选中代码'); });
    });

    if (runBtn) {
      runBtn.addEventListener('click', function () {
        var stdin = inputBox ? inputBox.value : '';
        runBtn.disabled = true;
        output.hidden = false;
        output.className = 'code-output';
        output.textContent = '正在准备运行环境…';
        PyRunner.run(code, stdin, function (msg) { output.textContent = msg; })
          .then(function (res) { renderRunResult(output, res); })
          .catch(function (err) {
            output.hidden = false;
            output.className = 'code-output is-error';
            output.textContent = '运行失败：' + ((err && err.message) ? err.message : String(err));
          })
          .then(function () { runBtn.disabled = false; });
      });
    }
    return wrap;
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text);
    }
    return new Promise(function (resolve, reject) {
      var ta = el('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        var ok = document.execCommand('copy');
        ta.remove();
        if (ok) resolve(); else reject(new Error('execCommand copy failed'));
      } catch (e) {
        ta.remove();
        reject(e);
      }
    });
  }

  function renderRunResult(outEl, res) {
    while (outEl.firstChild) outEl.removeChild(outEl.firstChild);
    var isErr = !res.ok || (res.stderr && res.stderr.trim());
    outEl.className = 'code-output' + (isErr ? ' is-error' : '');

    var head = el('span', 'out-head', isErr ? '错误' : '输出');
    outEl.appendChild(head);

    var txt = res.stdout || '';
    if (isErr) txt += (txt && !txt.endsWith('\n') ? '\n' : '') + (res.stderr || '');
    if (!txt) txt = isErr ? '（Python 返回了错误，但错误信息为空）' : '（无输出）';

    var lines = txt.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n');
    if (lines.length > 20) {
      var body = el('pre', 'out-body', lines.slice(0, 20).join('\n'));
      outEl.appendChild(body);
      var more = el('button', 'more-btn', '展开全部（共 ' + lines.length + ' 行）');
      more.type = 'button';
      more.addEventListener('click', function () {
        body.textContent = lines.join('\n');
        more.remove();
      });
      outEl.appendChild(more);
    } else {
      outEl.appendChild(el('pre', 'out-body', lines.join('\n')));
    }
  }

  function renderMdInto(container, text, opts) {
    opts = opts || {};
    var parsed = MD.parse(text);
    container.innerHTML = parsed.html;
    var slots = $$('[data-code-slot]', container);
    slots.forEach(function (slot) {
      var idx = Number(slot.getAttribute('data-code-slot'));
      var code = parsed.codes[idx] != null ? parsed.codes[idx] : '';
      var block = makeCodeBlock(code, !!opts.runnable);
      slot.parentNode.replaceChild(block, slot);
    });
  }

  // ---------------------------------------------------------------- 路由
  function currentRoute() {
    var raw = (location.hash || '#/learn').replace(/^#/, '');
    if (raw.charAt(0) === '/') raw = raw.slice(1);
    var parts = raw.split('/').filter(function (p) { return p !== ''; });
    return { tab: parts[0] || 'learn', sub: parts.slice(1) };
  }

  var TAB_TITLES = { learn: '学', practice: '练', wrong: '错题', exam: '模考', me: '我的', plan: '备考计划' };

  function setActiveTab(tab) {
    $$('.tab-link').forEach(function (a) {
      a.classList.toggle('active', a.getAttribute('data-tab') === tab);
    });
  }

  function refitCountdown() {
    var d = examCountdown();
    countdownEl.textContent = d >= 0 ? '距考试 ' + d + ' 天' : '考试已结束';
  }

  function applyRoute(navigate) {
    if (!dataReady) return;
    var route = currentRoute();
    if (route.tab === 'learn' || route.tab === 'practice' || route.tab === 'wrong' || route.tab === 'exam' ||
        route.tab === 'me' || route.tab === 'plan' || route.tab === 'ops') {
      // ok
    } else {
      location.hash = '#/learn';
      return;
    }
    if (activeTimer) { clearInterval(activeTimer); activeTimer = null; }
    // #/plan 与 #/ops/<id> 是子页面：plan 归在「我的」下，ops 不点亮任何 tab
    setActiveTab(route.tab === 'plan' ? 'me' : (route.tab === 'ops' ? '' : route.tab));
    countdownEl.textContent = examCountdown() >= 0 ? '距考试 ' + examCountdown() + ' 天' : '考试已结束';
    appEl.innerHTML = '';

    if (route.tab === 'learn') renderLearn(route, navigate);
    else if (route.tab === 'practice') renderPracticeRoute(route, navigate);
    else if (route.tab === 'wrong') renderWrong();
    else if (route.tab === 'exam') renderExamRoute(route, navigate);
    else if (route.tab === 'me') renderMe();
    else if (route.tab === 'plan') renderPlanList();
    else if (route.tab === 'ops') renderOpsPage(route.sub[0]);
  }

  // ---------------------------------------------------------------- 备考计划（75 天）
  var TASK_TYPE_LABEL = {
    learn: '学', practice: '练', wrong: '错题', ops: '操作题', exam: '模考', manual: '自己完成'
  };

  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function dateKeyOf(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function todayKey() { return dateKeyOf(new Date()); }
  function dateFromKey(key) {
    var p = String(key).split('-');
    return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
  }
  function daysBetween(fromKey, toKey) {
    var a = dateFromKey(fromKey);
    var b = dateFromKey(toKey);
    return Math.round((b.getTime() - a.getTime()) / 86400000);
  }
  function mdDate(key) {
    var p = String(key).split('-');
    return Number(p[1]) + '月' + Number(p[2]) + '日';
  }

  function scheduleDays() { return (DATA.schedule && DATA.schedule.days) || []; }
  function dayByDate(key) {
    var ds = scheduleDays();
    for (var i = 0; i < ds.length; i++) if (ds[i].date === key) return ds[i];
    return null;
  }
  function phaseById(id) {
    var ps = (DATA.schedule && DATA.schedule.phases) || [];
    for (var i = 0; i < ps.length; i++) if (ps[i].id === id) return ps[i];
    return null;
  }
  function phaseOfDay(day) {
    var ph = phaseById(day.phase);
    if (ph) return ph;
    var ps = (DATA.schedule && DATA.schedule.phases) || [];
    for (var i = 0; i < ps.length; i++) {
      if (day.date >= ps[i].from && day.date <= ps[i].to) return ps[i];
    }
    return null;
  }
  function phaseDays(ph) {
    return scheduleDays().filter(function (d) { return d.date >= ph.from && d.date <= ph.to; });
  }
  function currentPhase() {
    var ps = (DATA.schedule && DATA.schedule.phases) || [];
    var key = todayKey();
    for (var i = 0; i < ps.length; i++) if (key >= ps[i].from && key <= ps[i].to) return ps[i];
    if (key < ps[0].from) return ps[0];
    return ps[ps.length - 1];
  }

  // 勾选状态：ncre2.v1.day.<日期> = {"<taskIndex>": true, ...}
  function dayTaskMap(date) {
    var m = read('day.' + date, {});
    return (m && typeof m === 'object' && !Array.isArray(m)) ? m : {};
  }
  function isTaskChecked(date, idx) { return !!dayTaskMap(date)[String(idx)]; }
  function setTaskChecked(date, idx, on) {
    var m = dayTaskMap(date);
    if (on) m[String(idx)] = true; else delete m[String(idx)];
    write('day.' + date, m);
  }
  function dayCheckedCount(day) {
    var m = dayTaskMap(day.date);
    var n = 0;
    day.tasks.forEach(function (t, i) { if (m[String(i)]) n += 1; });
    return n;
  }
  function isDayDone(day) {
    return day.tasks.length > 0 && dayCheckedCount(day) === day.tasks.length;
  }
  function planTotals() {
    var doneDays = 0, doneTasks = 0, totalTasks = 0, doneDaysAll = 0;
    scheduleDays().forEach(function (d) {
      var c = dayCheckedCount(d);
      totalTasks += d.tasks.length;
      doneTasks += c;
      if (isDayDone(d)) { doneDaysAll += 1; if (d.date <= todayKey()) doneDays += 1; }
    });
    return { doneDays: doneDays, doneDaysAll: doneDaysAll, doneTasks: doneTasks, totalTasks: totalTasks };
  }
  function phaseDoneRate(ph) {
    var ds = phaseDays(ph);
    var done = 0;
    ds.forEach(function (d) { if (isDayDone(d)) done += 1; });
    return { done: done, total: ds.length, pct: ds.length ? Math.round((done / ds.length) * 100) : 0 };
  }

  function makeCheckBtn(checked, onToggle) {
    var b = el('button', 'task-check');
    b.type = 'button';
    b.setAttribute('role', 'checkbox');
    b.setAttribute('aria-checked', checked ? 'true' : 'false');
    b.setAttribute('aria-label', checked ? '已完成，点击取消' : '未完成，点击勾选');
    b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 12.5l4.5 4.5L19 7"/></svg>';
    b.addEventListener('click', function () {
      var next = b.getAttribute('aria-checked') !== 'true';
      b.setAttribute('aria-checked', next ? 'true' : 'false');
      b.setAttribute('aria-label', next ? '已完成，点击取消' : '未完成，点击勾选');
      onToggle(next);
    });
    return b;
  }

  function taskActionEl(task) {
    var link = null, label = '';
    if (task.type === 'learn' && task.moduleId) { label = '去学'; link = '#/learn/' + task.moduleId; }
    else if (task.type === 'practice' && task.moduleId) {
      label = '去练 ' + (task.count || 0) + ' 题';
      link = '#/practice/' + task.moduleId;
    }
    else if (task.type === 'wrong') { label = '去错题本'; link = '#/wrong'; }
    else if (task.type === 'ops' && task.opId) { label = '去做题'; link = '#/ops/' + task.opId; }
    else if (task.type === 'exam' && task.paperId) {
      label = task.choiceOnly ? '仅选择题模考' : '去开考';
      link = '#/exam/start/' + task.paperId + (task.choiceOnly ? '/choice' : '');
    }
    if (!link) return null;
    var a = el('a', 'btn btn-sm task-jump', label);
    a.href = link;
    return a;
  }

  function taskListEl(day, opts) {
    opts = opts || {};
    var list = el('div', 'task-list');
    var preview = !!opts.preview;
    day.tasks.forEach(function (t, i) {
      var row = el('div', 'task-row' + (isTaskChecked(day.date, i) ? ' done' : ''));
      var check = makeCheckBtn(isTaskChecked(day.date, i), function (on) {
        setTaskChecked(day.date, i, on);
        row.classList.toggle('done', on);
        if (opts.onChange) opts.onChange();
      });
      check.setAttribute('aria-label', '任务：' + t.text);
      row.appendChild(check);
      var main = el('div', 'task-main');
      var head = el('div', 'task-text');
      head.appendChild(el('span', 'pill neutral task-type', TASK_TYPE_LABEL[t.type] || t.type));
      var txt = el('span', 'task-desc', t.text);
      head.appendChild(txt);
      main.appendChild(head);
      if (t.type === 'practice' && t.count) {
        main.appendChild(el('div', 'explain', '本组 ' + t.count + ' 题' +
          (t.moduleId === 'all' ? '（全部模块混合）' : '（' + moduleName(t.moduleId) + '）')));
      }
      row.appendChild(main);
      var act = preview ? null : taskActionEl(t);
      if (!preview && !act) row.appendChild(el('span', 'task-note', '无需跳转'));
      if (act) row.appendChild(act);
      list.appendChild(row);
    });
    return list;
  }

  function renderTodayCard() {
    var sched = DATA.schedule;
    var key = todayKey();
    var box = el('div', 'panel today-card');
    var ds = scheduleDays();
    var startKey = sched.startDate || (ds[0] && ds[0].date);
    var endKey = sched.endDate || (ds[ds.length - 1] && ds[ds.length - 1].date);
    var today = dayByDate(key);

    var head = el('div', 'today-head');
    head.appendChild(el('div', 'section-title today-title', '今日任务'));
    box.appendChild(head);

    if (!today && key < startKey) {
      // 计划未开始：预览第 1 天
      var first = ds[0];
      var wait = daysBetween(key, startKey);
      box.appendChild(el('div', 'today-meta', '计划 ' + mdDate(startKey) + ' 开始，还有 ' + wait + ' 天'));
      var row = el('div', 'btn-row');
      row.style.margin = '10px 0 0';
      var prevBtn = el('button', 'btn btn-sm', '预览第 1 天任务');
      prevBtn.type = 'button';
      box.appendChild(row);
      row.appendChild(prevBtn);
      var holder = el('div');
      holder.hidden = true;
      var built = false;
      prevBtn.addEventListener('click', function () {
        holder.hidden = !holder.hidden;
        prevBtn.textContent = holder.hidden ? '预览第 1 天任务' : '收起预览';
        if (!holder.hidden && !built && first) {
          built = true;
          holder.appendChild(el('div', 'explain preview-note', '以下为第 1 天的只读预览（勾选会记录下来，正式开始后继续沿用）。'));
          holder.appendChild(dayHeadLine(first));
          holder.appendChild(taskListEl(first, { preview: true }));
        }
      });
      box.appendChild(holder);
      return box;
    }

    if (!today) {
      // 已结束
      box.appendChild(el('div', 'today-meta', '计划已结束（' + mdDate(endKey) + ' 结束）'));
      var erow = el('div', 'btn-row');
      erow.style.marginTop = '10px';
      var ea = el('a', 'btn btn-sm', '看完整计划');
      ea.href = '#/plan';
      erow.appendChild(ea);
      box.appendChild(erow);
      return box;
    }

    box.appendChild(dayHeadLine(today));
    var refresh = function () {
      var c = dayCheckedCount(today);
      var badge = $('.today-count', box);
      if (badge) badge.textContent = '已勾 ' + c + '/' + today.tasks.length;
      if (badge) badge.classList.toggle('ok', c === today.tasks.length);
    };
    box.appendChild(taskListEl(today, { onChange: refresh }));
    var foot = el('div', 'today-foot');
    var badge = el('span', 'pill today-count', '已勾 ' + dayCheckedCount(today) + '/' + today.tasks.length);
    if (isDayDone(today)) badge.classList.add('ok');
    foot.appendChild(badge);
    var planLink = el('a', 'plan-link', '完整计划 ›');
    planLink.href = '#/plan';
    foot.appendChild(planLink);
    box.appendChild(foot);
    var checkLine = el('div', 'today-check');
    checkLine.appendChild(el('span', 'today-check-tag', '今日判据'));
    checkLine.appendChild(el('span', null, today.check || '（无）'));
    box.appendChild(checkLine);
    // 操作题任务可直接在卡片里打开行内练习（也保留跳转按钮）
    return box;
  }

  function dayHeadLine(day) {
    var ph = phaseOfDay(day);
    var top = el('div', 'today-top');
    var left = el('div');
    var line1 = el('div', 'today-day');
    line1.appendChild(el('span', 'today-daynum', '第 ' + day.day + ' 天'));
    line1.appendChild(el('span', 'today-total', ' / 共 ' + scheduleDays().length + ' 天'));
    left.appendChild(line1);
    if (ph) left.appendChild(el('span', 'pill', ph.name));
    left.appendChild(el('div', 'today-theme', day.theme));
    var meta = el('div', 'today-meta');
    meta.textContent = mdDate(day.date) + ' ' + day.weekday + ' · 预计 ' + day.minutes + ' 分钟';
    left.appendChild(meta);
    top.appendChild(left);
    return top;
  }

  function renderLearn(route, navigate) {
    if (route.sub[0]) return renderLearnModule(route.sub[0]);
    titleEl.textContent = TAB_TITLES.learn;
    var wrap = el('div');
    if (DATA.schedule && scheduleDays().length) wrap.appendChild(renderTodayCard());
    ['python', 'public'].forEach(function (g) {
      var mods = DATA.learn.modules.filter(function (m) { return m.group === g; });
      wrap.appendChild(el('div', 'section-title', g === 'python' ? 'Python 基础（8 模块）' : '公共基础（4 模块）'));
      mods.forEach(function (m) {
        var read = readCount(m.id);
        var row = el('a', 'nav-row');
        row.href = '#/learn/' + m.id;
        var main = el('div', 'main');
        main.appendChild(el('span', 'name', m.name));
        main.appendChild(el('span', 'meta', '已读 ' + read + '/' + m.cards.length + ' 张卡片'));
        var bar = el('div', 'progress');
        var fill = el('i');
        fill.style.width = (m.cards.length ? (read / m.cards.length) * 100 : 0) + '%';
        bar.appendChild(fill);
        main.appendChild(bar);
        row.appendChild(main);
        row.appendChild(el('span', 'chev', '›'));
        wrap.appendChild(row);
      });
    });
    appEl.appendChild(wrap);
  }

  function renderLearnModule(moduleId) {
    var m = moduleById(moduleId);
    if (!m) { location.hash = '#/learn'; return; }
    titleEl.textContent = m.name;
    var read = readCount(m.id);

    var head = el('div', 'panel');
    head.innerHTML =
      '<div class="row-between"><div><span class="pill">' + (m.group === 'public' ? '公共基础' : 'Python') +
      '</span> <span style="color:var(--fg-dim);font-size:13px">共 ' + m.cards.length + ' 张卡片 · 已读 ' + read + '</span></div>' +
      '<div style="font-size:13px;color:var(--fg-dim)">' + Math.round(m.cards.length ? (read / m.cards.length) * 100 : 0) + '%</div></div>';
    appEl.appendChild(head);

    m.cards.forEach(function (c, idx) {
      var card = el('div', 'card');
      card.id = 'card-' + c.id;
      var top = el('div', 'card-head');
      var h = el('h2', null, (idx + 1) + '. ' + c.title);
      top.appendChild(h);
      card.appendChild(top);

      var body = el('div', 'md');
      renderMdInto(body, c.body, { runnable: false });
      card.appendChild(body);

      if (typeof c.code === 'string' && c.code) {
        var cb = makeCodeBlock(c.code, true);
        body.appendChild(cb);
      }

      var foot = el('div', 'card-foot');
      var btn = el('button', 'read-btn');
      btn.type = 'button';
      btn.setAttribute('aria-pressed', isRead(m.id, c.id) ? 'true' : 'false');
      btn.textContent = isRead(m.id, c.id) ? '已读' : '标记已读';
      btn.addEventListener('click', function () {
        var map = readMap();
        var key = cardKey(m.id, c.id);
        if (map[key]) delete map[key]; else map[key] = true;
        write('read', map);
        var nowRead = !!map[key];
        btn.setAttribute('aria-pressed', nowRead ? 'true' : 'false');
        btn.textContent = nowRead ? '已读' : '标记已读';
        toast(nowRead ? '已标记已读' : '已取消已读');
      });
      foot.appendChild(btn);
      card.appendChild(foot);
      appEl.appendChild(card);
    });

    // 上一个 / 下一个模块
    var idx = DATA.learn.modules.indexOf(m);
    var prev = idx > 0 ? DATA.learn.modules[idx - 1] : null;
    var next = idx < DATA.learn.modules.length - 1 ? DATA.learn.modules[idx + 1] : null;
    var nav = el('div', 'btn-row');
    if (prev) {
      var pa = el('a', 'btn', '‹ ' + prev.name);
      pa.href = '#/learn/' + prev.id;
      pa.style.flex = '1';
      nav.appendChild(pa);
    }
    if (next) {
      var na = el('a', 'btn', next.name + ' ›');
      na.href = '#/learn/' + next.id;
      na.style.flex = '1';
      nav.appendChild(na);
    }
    appEl.appendChild(nav);

    var back = el('div', 'btn-row');
    var b = el('a', 'btn btn-block', '返回模块列表');
    b.href = '#/learn';
    back.appendChild(b);
    appEl.appendChild(back);
  }

  // ---------------------------------------------------------------- 练
  function shuffle(arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  function renderPracticeRoute(route, navigate) {
    var mode = route.sub[0];
    if (!mode) {
      // 回到章节页视为放弃本组，下次进入章节重新抽题
      titleEl.textContent = TAB_TITLES.practice;
      practiceState = null;
      appEl.innerHTML = '';
      renderPracticeIndex();
      return;
    }
    if (mode !== 'all' && !moduleById(mode)) { location.hash = '#/practice'; return; }
    titleEl.textContent = mode === 'all' ? '综合练习' : moduleName(mode);
    if (!practiceState || practiceState.mode !== mode) {
      startPractice(mode);
    }
    appEl.innerHTML = '';
    renderPracticeQuestion();
  }

  function renderPracticeIndex() {
    var wrap = el('div');
    wrap.appendChild(el('div', 'section-title', '选择章节'));
    var all = questionStatsFor('all');
    var allRow = practiceRow('all', '全部模块', all.count, all.acc);
    wrap.appendChild(allRow);
    DATA.learn.modules.forEach(function (m) {
      var st = questionStatsFor(m.id);
      if (!st.count) return;
      wrap.appendChild(practiceRow(m.id, m.name, st.count, st.acc));
    });
    appEl.appendChild(wrap);
  }

  function questionStatsFor(mid) {
    var count = 0;
    DATA.questions.forEach(function (q) { if (mid === 'all' || q.module === mid) count += 1; });
    return { count: count, acc: moduleAccuracy(mid) };
  }

  function practiceRow(mode, name, count, acc) {
    var row = el('a', 'nav-row');
    row.href = '#/practice/' + mode;
    var main = el('div', 'main');
    main.appendChild(el('span', 'name', name));
    var metaText = count + ' 题';
    if (acc != null) metaText += ' · 历史正确率 ' + acc + '%';
    else metaText += ' · 尚未练习';
    main.appendChild(el('span', 'meta', metaText));
    row.appendChild(main);
    var pill = el('span', 'pill' + (acc == null ? '' : (acc >= 60 ? ' ok' : ' bad')), acc == null ? '新' : acc + '%');
    row.appendChild(pill);
    row.appendChild(el('span', 'chev', '›'));
    return row;
  }

  function startPractice(mode) {
    var pool = DATA.questions.filter(function (q) { return mode === 'all' || q.module === mode; });
    pool = shuffle(pool).slice(0, 10);
    practiceState = { mode: mode, questions: pool, index: 0, results: [] };
  }

  function renderPracticeQuestion() {
    appEl.innerHTML = '';
    var ps = practiceState;
    if (!ps) { location.hash = '#/practice'; return; }
    if (!ps.questions.length) {
      appEl.innerHTML = '<div class="panel empty">这个章节还没有题目。</div>';
      return;
    }
    if (ps.index >= ps.questions.length) return renderPracticeResult();

    var q = ps.questions[ps.index];
    var current = ps.results[ps.index];
    var box = el('div', 'panel');
    var head = el('div', 'quiz-head');
    head.appendChild(el('span', 'qno', '第 ' + (ps.index + 1) + ' / ' + ps.questions.length + ' 题'));
    head.appendChild(el('span', 'modname', moduleName(q.module)));
    box.appendChild(head);

    var stem = el('div', 'stem');
    var mdBox = el('div', 'md');
    renderMdInto(mdBox, q.stem, { runnable: true });
    stem.appendChild(mdBox);
    box.appendChild(stem);

    var opts = el('div', 'opts');
    q.options.forEach(function (text, i) {
      var b = el('button', 'opt');
      b.type = 'button';
      b.appendChild(el('span', 'key', 'ABCD'.charAt(i)));
      var t = el('span', 'txt');
      if (text.indexOf('```') !== -1 || text.indexOf('`') !== -1) {
        var md2 = el('div', 'md');
        renderMdInto(md2, text, { runnable: false });
        t.appendChild(md2);
      } else {
        t.textContent = text;
      }
      b.appendChild(t);
      if (current) {
        b.disabled = true;
        if (i === q.answer) b.classList.add('reveal');
        if (i === current.pick && !current.correct) b.classList.add('picked-wrong');
        if (i === current.pick && current.correct) {
          b.classList.remove('reveal');
          b.classList.add('picked-right');
        }
      } else {
        b.addEventListener('click', function () { pickOption(i); });
      }
      opts.appendChild(b);
    });
    box.appendChild(opts);

    if (current) {
      var verdict = el('div', 'verdict ' + (current.correct ? 'right' : 'wrong'));
      verdict.appendChild(el('div', 'title', current.correct ? '回答正确' : '回答错误'));
      if (!current.correct) verdict.appendChild(el('div', null, '正确答案：' + 'ABCD'.charAt(q.answer)));
      var ex = el('div', 'explain');
      renderMdInto(ex, q.explain || '（暂无解析）', { runnable: false });
      verdict.appendChild(ex);
      box.appendChild(verdict);

      var next = el('button', 'btn btn-primary btn-block', ps.index === ps.questions.length - 1 ? '查看结果' : '下一题');
      next.type = 'button';
      next.style.marginTop = '14px';
      next.addEventListener('click', function () {
        ps.index += 1;
        renderPracticeQuestion();
      });
      box.appendChild(next);
      appEl.appendChild(box);
      setTimeout(function () { if (next) next.scrollIntoView({ block: 'nearest' }); }, 30);
      return;
    }

    appEl.appendChild(box);
  }

  function pickOption(i) {
    var ps = practiceState;
    var q = ps.questions[ps.index];
    if (ps.results[ps.index]) return;
    var correct = i === q.answer;
    ps.results[ps.index] = { pick: i, correct: correct };
    recordAnswer(q.id, correct);
    renderPracticeQuestion();
    var verdictEls = $$('.verdict', appEl);
    if (verdictEls.length) {
      var rect = verdictEls[0].getBoundingClientRect();
      if (rect.top > window.innerHeight - 100) {
        verdictEls[0].scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
    }
  }

  function renderPracticeResult() {
    var ps = practiceState;
    var right = ps.results.filter(function (r) { return r && r.correct; }).length;
    var total = ps.questions.length;
    var acc = total ? Math.round((right / total) * 100) : 0;

    var box = el('div', 'panel');
    box.appendChild(el('div', 'section-title', '本组结果'));
    box.appendChild(el('div', 'big-score', acc + '%'));
    box.appendChild(el('div', null, '答对 ' + right + ' / ' + total + ' 题'));

    var dots = el('div', 'dots');
    ps.questions.forEach(function (q, i) {
      var r = ps.results[i];
      var d = el('span', 'dot' + (r ? (r.correct ? ' right' : ' wrong') : ''), String(i + 1));
      d.title = r ? (r.correct ? '答对' : '答错') : '未作答';
      dots.appendChild(d);
    });
    box.appendChild(dots);
    box.appendChild(el('div', 'explain', '答错的题已自动收进错题本，可以在「错题」页重做。'));

    var row = el('div', 'btn-row');
    row.style.marginTop = '16px';
    var again = el('button', 'btn btn-primary', '重做本组');
    again.type = 'button';
    again.style.flex = '1';
    again.addEventListener('click', function () {
      startPractice(ps.mode);
      renderPracticeQuestion();
      window.scrollTo(0, 0);
    });
    var back = el('a', 'btn', '返回章节');
    back.href = '#/practice';
    back.style.flex = '1';
    row.appendChild(again);
    row.appendChild(back);
    box.appendChild(row);
    appEl.appendChild(box);
  }

  // ---------------------------------------------------------------- 错题
  function renderWrong() {
    titleEl.textContent = TAB_TITLES.wrong;
    var w = wrongBook();
    var ids = Object.keys(w).sort(function (a, b) { return (w[b].lastTs || 0) - (w[a].lastTs || 0); });
    var valid = ids.filter(function (id) { return questionById(id); });

    if (!valid.length) {
      appEl.innerHTML =
        '<div class="panel empty">还没有错题，去练几题吧' +
        '<div class="btn-row" style="justify-content:center;margin-top:16px">' +
        '<a class="btn btn-primary" href="#/practice">去练习</a></div></div>';
      return;
    }

    var wrap = el('div');
    wrap.appendChild(el('div', 'section-title', '共 ' + valid.length + ' 道错题 · 连对 2 次自动移出'));
    valid.forEach(function (qid) {
      var q = questionById(qid);
      var rec = w[qid];
      var item = el('div', 'panel wrong-item');
      var top = el('div', 'row-between');
      var left = el('div');
      left.appendChild(el('span', 'pill', moduleName(q.module)));
      left.appendChild(el('span', 'qid', ' ' + qid));
      top.appendChild(left);
      top.appendChild(el('span', 'pill warn', '错 ' + (rec.count || 0) + ' 次 · 连对 ' + (rec.streak || 0) + '/2'));
      item.appendChild(top);

      var summary = q.stem.replace(/```[\s\S]*?```/g, '[代码]').replace(/\s+/g, ' ').trim();
      if (summary.length > 80) summary = summary.slice(0, 80) + '…';
      item.appendChild(el('div', 'stem', summary));
      item.appendChild(el('div', 'explain', '上次错于 ' + (rec.lastTs ? fmtDate(rec.lastTs) : '未知')));

      var row = el('div', 'btn-row');
      row.style.marginTop = '10px';
      var toggle = el('button', 'btn btn-sm', '查看 / 重做');
      toggle.type = 'button';
      var rm = el('button', 'btn btn-sm rm', '移除');
      rm.type = 'button';
      row.appendChild(toggle);
      row.appendChild(rm);
      item.appendChild(row);

      var detail = el('div');
      detail.hidden = true;
      detail.style.marginTop = '12px';
      item.appendChild(detail);

      var detailBuilt = false;
      toggle.addEventListener('click', function () {
        detail.hidden = !detail.hidden;
        if (!detail.hidden && !detailBuilt) {
          detailBuilt = true;
          buildWrongDetail(detail, q, item);
        }
      });
      rm.addEventListener('click', function () {
        confirmBox('移除错题', '确定把这题移出错题本吗？', '移除').then(function (ok) {
          if (!ok) return;
          var wb = wrongBook();
          delete wb[qid];
          write('wrong', wb);
          toast('已移除');
          applyRoute(false);
        });
      });

      wrap.appendChild(item);
    });
    appEl.appendChild(wrap);
  }

  function buildWrongDetail(container, q, itemEl) {
    var stem = el('div', 'md');
    renderMdInto(stem, q.stem, { runnable: true });
    container.appendChild(stem);

    var opts = el('div', 'opts');
    var answered = false;
    q.options.forEach(function (text, i) {
      var b = el('button', 'opt');
      b.type = 'button';
      b.appendChild(el('span', 'key', 'ABCD'.charAt(i)));
      var t = el('span', 'txt');
      if (text.indexOf('`') !== -1) {
        var md2 = el('div', 'md');
        renderMdInto(md2, text, { runnable: false });
        t.appendChild(md2);
      } else t.textContent = text;
      b.appendChild(t);
      b.addEventListener('click', function () {
        if (answered) return;
        answered = true;
        var correct = i === q.answer;
        $$('.opt', opts).forEach(function (o, j) {
          o.disabled = true;
          if (j === q.answer) o.classList.add('reveal');
        });
        if (!correct) b.classList.add('picked-wrong');
        else { b.classList.remove('reveal'); b.classList.add('picked-right'); }

        var wb = wrongBook();
        var rec = wb[q.id];
        if (rec && correct) {
          rec.streak = (rec.streak || 0) + 1;
          if (rec.streak >= 2) {
            delete wb[q.id];
            toast('连对 2 次，已移出错题本');
          } else {
            toast('答对了，再连对 1 次就移出错题本（当前 ' + rec.streak + '/2）');
          }
          write('wrong', wb);
        }
        // 答错由 recordAnswer 里的 addWrong 统一累计次数并清零 streak
        recordAnswer(q.id, correct);
        if (correct && !wrongBook()[q.id]) {
          var gone = el('div', 'explain', '这题已移出错题本，返回列表后就不再显示。');
          container.appendChild(gone);
        }
        var status = el('div', 'verdict ' + (correct ? 'right' : 'wrong'));
        status.appendChild(el('div', 'title', correct ? '回答正确' : '回答错误'));
        status.appendChild(el('div', 'explain', '正确答案：' + 'ABCD'.charAt(q.answer)));
        var ex = el('div', 'explain');
        renderMdInto(ex, q.explain || '', { runnable: false });
        status.appendChild(ex);
        container.appendChild(status);
      });
      opts.appendChild(b);
    });
    container.appendChild(opts);

    var ansNote = el('div', 'explain', '（点选项重做本题；正确答案 ' + 'ABCD'.charAt(q.answer) + '）');
    container.appendChild(ansNote);
  }

  // ---------------------------------------------------------------- 模考
  function seededRandom(seedStr) {
    var h = 1779033703 ^ seedStr.length;
    for (var i = 0; i < seedStr.length; i++) {
      h = Math.imul(h ^ seedStr.charCodeAt(i), 3432918353);
      h = (h << 13) | (h >>> 19);
    }
    return function () {
      h = Math.imul(h ^ (h >>> 16), 2246822507);
      h = Math.imul(h ^ (h >>> 13), 3266489909);
      h ^= h >>> 16;
      return (h >>> 0) / 4294967296;
    };
  }

  function deterministicShuffle(arr, seedStr) {
    var a = arr.slice();
    var rnd = seededRandom(seedStr);
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(rnd() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  function paperList() { return DATA.papers.papers || []; }
  function findPaper(id) {
    var ps = paperList();
    for (var i = 0; i < ps.length; i++) if (ps[i].id === id) return ps[i];
    return null;
  }
  function examHistory() { return read('exams', []); }

  function renderExamRoute(route, navigate) {
    var sub = route.sub[0];
    if (!sub) {
      titleEl.textContent = TAB_TITLES.exam;
      renderExamIndex();
    } else if (sub === 'start') {
      // 今日任务跳转：#/exam/start/<paperId>[/choice]，直接以该试卷开考
      var paper = findPaper(route.sub[1]);
      var choiceOnly = route.sub[2] === 'choice';
      if (!paper) { location.hash = '#/exam'; return; }
      var cur0 = loadExamState();
      if (cur0 && cur0.paperId === paper.id && !!cur0.choiceOnly === choiceOnly) {
        location.hash = '#/exam/run';
        return;
      }
      titleEl.textContent = '模考';
      if (cur0) {
        confirmBox('重新开考',
          '当前有未交卷的模考，重新开考会清除它，确定吗？', '开考').then(function (ok) {
          if (ok) {
            removeKey('examCurrent');
            examState = null;
            beginExam(paper, choiceOnly);
          } else {
            location.hash = '#/exam';
          }
        });
      } else {
        beginExam(paper, choiceOnly);
      }
    } else if (sub === 'run') {
      var cur = loadExamState();
      if (!cur) { location.hash = '#/exam'; return; }
      titleEl.textContent = cur.choiceOnly ? '模考进行中（仅选择题）' : '模考进行中';
      renderExamRun(cur);
    } else if (sub === 'result') {
      titleEl.textContent = '模考成绩';
      renderExamResultPage();
    } else {
      location.hash = '#/exam';
    }
  }

  function renderExamIndex() {
    var hist = examHistory().slice().sort(function (a, b) { return b.ts - a.ts; }).slice(0, 5);
    var running = loadExamState();
    var wrap = el('div');

    if (running) {
      var resume = el('div', 'panel');
      resume.innerHTML = '<h2 style="font-size:17px">有一场模考尚未交卷</h2>' +
        '<p class="explain">开始于 ' + esc(fmtDate(running.startTs)) + '，倒计时仍在走。刷新或关掉页面不会丢进度。</p>';
      var rrow = el('div', 'btn-row');
      var rb = el('a', 'btn btn-primary', '继续考试');
      rb.href = '#/exam/run';
      rb.style.flex = '1';
      var ab = el('button', 'btn btn-danger', '放弃本场');
      ab.type = 'button';
      ab.addEventListener('click', function () {
        confirmBox('放弃考试', '放弃后本场作答将全部清除，确定吗？', '放弃').then(function (ok) {
          if (!ok) return;
          removeKey('examCurrent');
          toast('已放弃本场');
          applyRoute(false);
        });
      });
      rrow.appendChild(rb);
      rrow.appendChild(ab);
      resume.appendChild(rrow);
      wrap.appendChild(resume);
    }

    wrap.appendChild(el('div', 'section-title', '试卷'));
    paperList().forEach(function (p) {
      var card = el('div', 'panel');
      card.appendChild(el('h2', null, p.title));
      var qn = Math.min(p.choiceRule.count, DATA.questions.length);
      card.appendChild(el('div', 'explain', '选择题 ' + qn + ' 题（每题 1 分）· 操作题 ' + p.opIds.length +
        ' 题 · 120 分钟 · 满分 100，60 分及格'));
      var row = el('div', 'btn-row');
      row.style.marginTop = '12px';
      var start = el('button', 'btn btn-primary btn-block', running ? '重新开考（会覆盖未交卷的考试）' : '开始考试');
      start.type = 'button';
      start.addEventListener('click', function () {
        var go = function () { beginExam(p); };
        if (running) {
          confirmBox('重新开考', '当前有未交卷的模考，重新开考会清除它，确定吗？', '开考').then(function (ok) { if (ok) go(); });
        } else go();
      });
      row.appendChild(start);
      card.appendChild(row);
      wrap.appendChild(card);
    });

    wrap.appendChild(el('div', 'section-title', '历史考次（最近 5 次）'));
    if (!hist.length) {
      wrap.appendChild(el('div', 'panel empty', '还没有考过模考。'));
    } else {
      var hpanel = el('div', 'panel');
      hist.forEach(function (h) {
        var r = el('div', 'row-between');
        r.appendChild(el('span', null, fmtDate(h.ts)));
        r.appendChild(el('span', 'explain', '选择 ' + fmtScore(h.choiceScore) + ' · 操作 ' + fmtScore(h.opScore) +
          ' · 总分 ' + fmtScore(h.total) + (h.choiceOnly ? ' · 仅选择题' : '')));
        hpanel.appendChild(r);
      });
      wrap.appendChild(hpanel);
    }
    appEl.appendChild(wrap);
  }

  var CHOICE_ONLY_SEC = 45 * 60; // 「只做选择题」模式固定 45 分钟

  function beginExam(p, choiceOnly) {
    var seed = p.id + '#ncre2';
    var pool = deterministicShuffle(DATA.questions, seed).slice(0, Math.min(p.choiceRule.count, DATA.questions.length));
    var st = {
      paperId: p.id,
      title: p.title,
      startTs: Date.now(),
      durationSec: choiceOnly ? CHOICE_ONLY_SEC : (p.durationSec || 7200),
      choiceOnly: !!choiceOnly,
      choice: pool.map(function (q) { return q.id; }),
      answers: pool.map(function () { return -1; }),
      page: 0,
      ops: {},
      submitted: false,
      result: null
    };
    if (!choiceOnly) {
      p.opIds.forEach(function (id) {
        st.ops[id] = { code: '', score: null, passed: 0, total: 0, tested: false };
      });
    }
    examState = st;
    saveExamState();
    location.hash = '#/exam/run';
    if (location.hash === '#/exam/run') applyRoute(false);
  }

  function saveExamState() { if (examState) write('examCurrent', examState); }
  function getExamRaw() {
    if (examState) return examState;
    return read('examCurrent', null);
  }
  // 只返回「进行中」的考试；已交卷的留在 localStorage 里供成绩页读取
  function loadExamState() {
    var st = getExamRaw();
    if (st && !st.submitted && Array.isArray(st.choice)) {
      examState = st;
      return st;
    }
    return null;
  }

  function paperOfState(st) { return findPaper(st.paperId); }

  function renderExamRun(st) {
    appEl.innerHTML = '';
    if (activeTimer) { clearInterval(activeTimer); activeTimer = null; }
    var paper = paperOfState(st);
    if (!paper) { location.hash = '#/exam'; return; }
    var ops = st.choiceOnly ? [] : paper.opIds.map(opById).filter(Boolean);
    var totalPages = st.choice.length + ops.length;
    if (st.page >= totalPages) st.page = totalPages - 1;
    var page = st.page;

    var head = el('div', 'panel');
    var top = el('div', 'row-between');
    var prog = el('span', 'qno');
    prog.style.fontWeight = '650';
    prog.textContent = (page + 1) + ' / ' + totalPages;
    top.appendChild(prog);
    if (st.choiceOnly) top.appendChild(el('span', 'pill warn', '仅选择题'));
    var timer = el('span', 'exam-timer');
    top.appendChild(timer);
    head.appendChild(top);

    var pl = el('div', 'progress-line');
    var bar = el('div', 'bar');
    var fill = el('i');
    bar.appendChild(fill);
    pl.appendChild(bar);
    var answeredCount = st.answers.filter(function (a) { return a >= 0; }).length;
    pl.appendChild(el('span', 'explain', '已答 ' + answeredCount + '/' + st.choice.length + ' 选择'));
    head.appendChild(pl);

    var jrow = el('div', 'btn-row');
    var jump = el('button', 'btn btn-sm', '跳到某题');
    jump.type = 'button';
    var fs = el('button', 'btn btn-sm', '全屏');
    fs.type = 'button';
    fs.addEventListener('click', function () {
      try {
        if (document.fullscreenElement) {
          document.exitFullscreen();
          fs.textContent = '全屏';
        } else if (document.documentElement.requestFullscreen) {
          document.documentElement.requestFullscreen().then(function () { fs.textContent = '退出全屏'; })
            .catch(function () { toast('当前浏览器不允许全屏，可直接横屏使用'); });
        } else {
          toast('当前浏览器不支持全屏 API');
        }
      } catch (e) { toast('当前浏览器不支持全屏'); }
    });
    var submitBtn = el('button', 'btn btn-sm btn-danger', '交卷');
    submitBtn.type = 'button';
    jrow.appendChild(fs);
    jrow.appendChild(jump);
    jrow.appendChild(submitBtn);
    head.appendChild(jrow);
    appEl.appendChild(head);

    var grid = el('div', 'panel jump-grid');
    grid.hidden = true;
    appEl.appendChild(grid);

    jump.addEventListener('click', function () {
      grid.hidden = !grid.hidden;
      if (!grid.hidden) {
        buildJumpGrid(grid, st, ops);
        grid.scrollIntoView({ block: 'nearest' });
      }
    });

    submitBtn.addEventListener('click', function () { askSubmit(st, ops); });

    // 当前页内容
    if (page < st.choice.length) {
      var q = questionById(st.choice[page]);
      if (!q) { st.page += 1; renderExamRun(st); return; }
      var box = el('div', 'panel');
      var qh = el('div', 'quiz-head');
      qh.appendChild(el('span', 'qno', '第 ' + (page + 1) + ' 题 · 单选'));
      qh.appendChild(el('span', 'modname', moduleName(q.module)));
      box.appendChild(qh);
      var stem = el('div', 'md');
      renderMdInto(stem, q.stem, { runnable: true });
      box.appendChild(stem);
      var opts = el('div', 'opts');
      q.options.forEach(function (text, i) {
        var b = el('button', 'opt');
        b.type = 'button';
        b.appendChild(el('span', 'key', 'ABCD'.charAt(i)));
        var t = el('span', 'txt');
        if (text.indexOf('`') !== -1) {
          var md2 = el('div', 'md');
          renderMdInto(md2, text, { runnable: false });
          t.appendChild(md2);
        } else t.textContent = text;
        b.appendChild(t);
        if (st.answers[page] === i) b.classList.add('picked-right');
        b.addEventListener('click', function () {
          st.answers[page] = i;
          saveExamState();
          $$('.opt', opts).forEach(function (o, j) { o.classList.toggle('picked-right', j === i); });
          updateProgress(st);
        });
        opts.appendChild(b);
      });
      box.appendChild(opts);
      appEl.appendChild(box);
    } else {
      var op = ops[page - st.choice.length];
      renderExamOp(op, st);
    }

    // 上一题 / 下一题
    var nav = el('div', 'btn-row');
    var prev = el('button', 'btn', '上一题');
    prev.type = 'button';
    prev.disabled = page === 0;
    prev.addEventListener('click', function () {
      if (st.page > 0) { st.page -= 1; saveExamState(); renderExamRun(st); window.scrollTo(0, 0); }
    });
    var next = el('button', 'btn btn-primary', page === totalPages - 1 ? (st.choiceOnly ? '最后一题（交卷在顶部）' : '最后一题') : '下一题');
    next.type = 'button';
    next.disabled = page === totalPages - 1;
    next.addEventListener('click', function () {
      if (st.page < totalPages - 1) { st.page += 1; saveExamState(); renderExamRun(st); window.scrollTo(0, 0); }
    });
    nav.appendChild(prev); nav.appendChild(next);
    appEl.appendChild(nav);

    // 倒计时
    updateTimer(timer, st);
    if (activeTimer) clearInterval(activeTimer);
    activeTimer = setInterval(function () {
      if (!updateTimer(timer, st)) {
        clearInterval(activeTimer);
        activeTimer = null;
        autoSubmit(st, ops);
      }
    }, 1000);
  }

  function updateProgress(st) {
    var answered = st.answers.filter(function (a) { return a >= 0; }).length;
    var label = $('.progress-line .explain', appEl);
    if (label) label.textContent = '已答 ' + answered + '/' + st.choice.length + ' 选择';
    var fill = $('.progress-line .bar > i', appEl);
    if (fill) fill.style.width = (answered / st.choice.length) * 100 + '%';
  }

  function updateTimer(timerEl, st) {
    var left = Math.floor((st.startTs + st.durationSec * 1000 - Date.now()) / 1000);
    timerEl.textContent = '剩余 ' + fmtTime(left);
    timerEl.classList.toggle('urgent', left <= 300);
    return left > 0;
  }

  function buildJumpGrid(grid, st, ops) {
    grid.innerHTML = '';
    var total = st.choice.length + ops.length;
    for (var i = 0; i < total; i++) {
      var b = el('button', 'jump-cell', String(i + 1));
      b.type = 'button';
      if (i < st.choice.length) {
        if (st.answers[i] >= 0) b.classList.add('answered');
      } else {
        var od = st.ops[ops[i - st.choice.length].id];
        if (od && od.tested) b.classList.add('answered');
      }
      if (i === st.page) b.classList.add('current');
      b.addEventListener('click', function (idx) {
        return function () {
          st.page = idx;
          saveExamState();
          renderExamRun(st);
          window.scrollTo(0, 0);
        };
      }(i));
      grid.appendChild(b);
    }
  }

  function renderExamOp(op, st) {
    var box = el('div', 'panel');
    var qh = el('div', 'quiz-head');
    qh.appendChild(el('span', 'qno', '第 ' + (st.page + 1) + ' 题 · 操作题 ' + op.score + ' 分'));
    qh.appendChild(el('span', 'modname', op.title));
    box.appendChild(qh);

    var prompt = el('div', 'md');
    renderMdInto(prompt, op.prompt, { runnable: true });
    box.appendChild(prompt);

    var ed = el('textarea', 'op-editor');
    ed.spellcheck = false;
    ed.value = (st.ops[op.id] && st.ops[op.id].code) || '';
    ed.placeholder = '# 在这里编写 Python 3 代码\n# 从标准输入读数据，结果 print 到标准输出';
    ed.addEventListener('input', function () {
      if (!st.ops[op.id]) st.ops[op.id] = { code: '', score: null, passed: 0, total: 0, tested: false };
      st.ops[op.id].code = ed.value;
      saveExamState();
    });
    ed.addEventListener('keydown', function (ev) {
      if (ev.key === 'Tab') {
        ev.preventDefault();
        var start = ed.selectionStart;
        var end = ed.selectionEnd;
        ed.value = ed.value.slice(0, start) + '    ' + ed.value.slice(end);
        ed.selectionStart = ed.selectionEnd = start + 4;
        var evt = new Event('input', { bubbles: true });
        ed.dispatchEvent(evt);
      }
    });
    box.appendChild(ed);

    var resBox = el('div', 'ops-result');
    box.appendChild(resBox);

    var rrow = el('div', 'btn-row');
    var runBtn = el('button', 'btn btn-primary btn-sm', '运行判分');
    runBtn.type = 'button';
    rrow.appendChild(runBtn);
    box.appendChild(rrow);

    var fold = el('button', 'fold-head', '查看参考答案 / 解析  ▾');
    fold.type = 'button';
    var foldBody = el('div', 'fold-body');
    foldBody.hidden = true;
    box.appendChild(fold);
    box.appendChild(foldBody);

    fold.addEventListener('click', function () {
      foldBody.hidden = !foldBody.hidden;
      fold.textContent = foldBody.hidden ? '查看参考答案 / 解析  ▾' : '收起参考答案 / 解析  ▴';
      if (!foldBody.hidden && !foldBody._built) {
        foldBody._built = true;
        var t = el('div', 'explain', '参考答案：');
        foldBody.appendChild(t);
        var cb = makeCodeBlock(op.reference, true);
        foldBody.appendChild(cb);
        if (op.explain) {
          var ex = el('div', 'md');
          ex.style.marginTop = '10px';
          renderMdInto(ex, op.explain, { runnable: false });
          foldBody.appendChild(ex);
        }
      }
    });

    if (st.ops[op.id] && st.ops[op.id].tested) {
      renderOpResult(resBox, op, st.ops[op.id]);
    }

    runBtn.addEventListener('click', function () {
      runBtn.disabled = true;
      resBox.textContent = '正在准备运行环境…';
      gradeOp(op, ed.value, function (msg) { resBox.textContent = msg; })
        .then(function (result) {
          st.ops[op.id] = {
            code: ed.value,
            score: result.score,
            passed: result.passed,
            total: result.total,
            tested: true
          };
          saveExamState();
          renderOpResult(resBox, op, st.ops[op.id]);
          toast(result.passed === result.total ? '全部测试通过，得 ' + fmtScore(result.score) + ' 分' :
            '通过 ' + result.passed + '/' + result.total + ' 组，得 ' + fmtScore(result.score) + ' 分');
        })
        .catch(function (err) {
          resBox.textContent = '运行失败：' + (err && err.message ? err.message : String(err));
        })
        .then(function () { runBtn.disabled = false; });
    });

    appEl.appendChild(box);
  }

  function gradeOp(op, code, onStatus) {
    onStatus = onStatus || function () {};
    var passed = 0;
    var total = op.tests.length;
    var chain = Promise.resolve();

    function norm(s) {
      return String(s == null ? '' : s)
        .replace(/\r\n?/g, '\n')
        .split('\n')
        .map(function (l) { return l.replace(/[ \t]+$/, ''); })
        .join('\n')
        .replace(/^\n+|\n+$/g, '');
    }

    op.tests.forEach(function (tc, i) {
      chain = chain.then(function () {
        onStatus('正在运行第 ' + (i + 1) + '/' + total + ' 组测试…');
        return PyRunner.run(code, tc.stdin, function (m) { onStatus(m); }).then(function (res) {
          var actual = norm(res.stdout);
          var expect = norm(tc.expect);
          var failed = !res.ok || actual !== expect || (res.stderr || '').trim() !== '';
          if (!failed) passed += 1;
        });
      });
    });

    return chain.then(function () {
      var score;
      if (passed === total) score = op.score;
      else if (passed > 0) score = op.score / 2;
      else score = 0;
      return { passed: passed, total: total, score: score };
    });
  }

  function renderOpResult(resBox, op, rec) {
    resBox.innerHTML = '';
    var p = el('div', 'line ' + (rec.passed === rec.total ? 'pass' : (rec.passed > 0 ? '' : 'fail')),
      '测试通过 ' + rec.passed + '/' + rec.total + ' · 本题得分 ' + fmtScore(rec.score) + '/' + fmtScore(op.score));
    resBox.appendChild(p);
    if (rec.passed > 0 && rec.passed < rec.total) {
      resBox.appendChild(el('div', 'explain', '部分通过，按一半给分。'));
    }
  }

  function askSubmit(st, ops) {
    var answered = st.answers.filter(function (a) { return a >= 0; }).length;
    var untested = ops.filter(function (o) {
      var r = st.ops[o.id];
      return !r || !r.tested;
    }).length;
    var msg = '选择题已答 ' + answered + '/' + st.choice.length;
    if (st.choiceOnly) {
      msg += '。本场为「仅选择题」，交卷只判选择题，操作题不计分。';
    } else {
      msg += '；操作题已判分 ' + (ops.length - untested) + '/' + ops.length +
        (untested ? '（未判分的操作题按 0 分计）' : '');
    }
    confirmBox('确认交卷', msg + '交卷后不能修改，确定交卷吗？', '交卷').then(function (ok) {
      if (ok) submitExam(st, ops);
    });
  }

  function autoSubmit(st, ops) {
    toast('考试时间到，已自动交卷');
    submitExam(st, ops);
  }

  function submitExam(st, ops) {
    if (st.submitted) return;
    var right = 0;
    st.choice.forEach(function (qid, i) {
      var q = questionById(qid);
      if (q && st.answers[i] === q.answer) right += 1;
    });
    var opScore = 0;
    ops.forEach(function (op) {
      var rec = st.ops[op.id];
      if (rec && rec.tested) opScore += rec.score;
    });
    var total = right + opScore;
    var result = {
      paperId: st.paperId,
      ts: Date.now(),
      choiceOnly: !!st.choiceOnly,
      choiceScore: right,
      choiceTotal: st.choice.length,
      opScore: opScore,
      total: total,
      pass: total >= PASS_SCORE,
      ops: ops.map(function (op) {
        var rec = st.ops[op.id] || {};
        return { id: op.id, title: op.title, score: rec.score || 0, max: op.score, passed: rec.passed || 0, total: rec.total || op.tests.length };
      })
    };
    st.submitted = true;
    st.result = result;
    saveExamState();

    var hist = examHistory();
    hist.push({ ts: result.ts, paperId: result.paperId, choiceScore: result.choiceScore, opScore: result.opScore,
      total: result.total, choiceOnly: result.choiceOnly });
    hist = hist.sort(function (a, b) { return b.ts - a.ts; }).slice(0, 5);
    write('exams', hist);

    location.hash = '#/exam/result';
    if (location.hash === '#/exam/result') applyRoute(false);
  }

  function renderExamResultPage() {
    var st = getExamRaw();
    if (!st || !st.result) { location.hash = '#/exam'; return; }
    var r = st.result;

    var box = el('div', 'panel');
    box.appendChild(el('div', 'section-title', '本次模考成绩'));
    var scoreRow = el('div', 'score-row');
    scoreRow.appendChild(el('div', 'big-score', fmtScore(r.total)));
    var detail = el('div');
    detail.style.flex = '1';
    if (r.choiceOnly) {
      detail.appendChild(el('div', 'pill warn', '仅选择题'));
      detail.appendChild(el('div', 'explain', '选择题 ' + r.choiceScore + '/' + r.choiceTotal + ' 分（本场只判选择题，操作题不计分）'));
    } else {
      detail.appendChild(el('div', null, r.pass ? '达到 60 分合格线' : '未达到 60 分合格线'));
      detail.appendChild(el('div', 'explain', '选择题 ' + r.choiceScore + '/' + r.choiceTotal + ' 分 · 操作题 ' +
        fmtScore(r.opScore) + '/60 分'));
    }
    detail.appendChild(el('div', 'explain', '交卷于 ' + fmtDate(r.ts)));
    scoreRow.appendChild(detail);
    box.appendChild(scoreRow);

    var pl = el('div', 'progress');
    var fill = el('i');
    fill.style.width = Math.min(100, (r.total / (r.choiceOnly ? r.choiceTotal : 100)) * 100) + '%';
    pl.appendChild(fill);
    box.appendChild(pl);
    appEl.appendChild(box);

    if (!r.choiceOnly) {
      var opPanel = el('div', 'panel');
      opPanel.appendChild(el('div', 'section-title', '操作题明细'));
      r.ops.forEach(function (o) {
        var row = el('div', 'row-between');
        var left = el('div');
        left.appendChild(el('div', null, o.title));
        left.appendChild(el('div', 'explain', '测试通过 ' + o.passed + '/' + o.total));
        row.appendChild(left);
        row.appendChild(el('span', 'pill' + (o.score > 0 ? ' ok' : ' bad'), fmtScore(o.score) + '/' + fmtScore(o.max)));
        opPanel.appendChild(row);
      });
      appEl.appendChild(opPanel);
    }

    var row = el('div', 'btn-row');
    var back = el('a', 'btn', '返回模考');
    back.href = '#/exam';
    back.style.flex = '1';
    var again = el('button', 'btn btn-primary', '再考一次');
    again.type = 'button';
    again.style.flex = '1';
    again.addEventListener('click', function () {
      var p = findPaper(r.paperId);
      removeKey('examCurrent');
      examState = null;
      if (p) beginExam(p, r.choiceOnly);
    });
    row.appendChild(back); row.appendChild(again);
    appEl.appendChild(row);
  }

  // ---------------------------------------------------------------- 我的
  function renderMe() {
    titleEl.textContent = TAB_TITLES.me;
    // 备考计划进度
    if (DATA.schedule && scheduleDays().length) {
    var plan = planTotals();
    appEl.appendChild(el('div', 'section-title', '备考计划进度'));
    var planCard = el('a', 'panel plan-progress');
    planCard.href = '#/plan';
    var prow = el('div', 'row-between');
    var pleft = el('div');
    pleft.appendChild(el('div', null, '已完成 ' + plan.doneDays + ' / ' + scheduleDays().length + ' 天'));
    pleft.appendChild(el('div', 'explain', '已勾任务 ' + plan.doneTasks + ' / ' + plan.totalTasks + ' 个'));
    prow.appendChild(pleft);
    prow.appendChild(el('span', 'chev', '›'));
    planCard.appendChild(prow);
    var totalDays = scheduleDays().length || 1;
    var pbar = el('div', 'progress');
    var pfill = el('i');
    pfill.style.width = Math.min(100, (plan.doneDaysAll / totalDays) * 100) + '%';
    pbar.appendChild(pfill);
    planCard.appendChild(pbar);
    var cp = currentPhase();
    if (cp) {
      var rate = phaseDoneRate(cp);
      var cpline = el('div', 'phase-mini');
      cpline.appendChild(el('span', null, '当前阶段：' + cp.name));
      cpline.appendChild(el('span', 'explain', rate.pct + '%（' + rate.done + '/' + rate.total + ' 天）'));
      planCard.appendChild(cpline);
      var cbar = el('div', 'progress');
      var cfill = el('i');
      cfill.style.width = rate.pct + '%';
      cbar.appendChild(cfill);
      planCard.appendChild(cbar);
    }
    appEl.appendChild(planCard);
    }

    var st = overallStats();
    var w = wrongBook();
    var wrongN = Object.keys(w).filter(function (id) { return questionById(id); }).length;
    var cards = allCards().length;
    var hist = examHistory();
    var best = hist.length ? Math.max.apply(null, hist.map(function (h) { return h.total; })) : null;

    appEl.appendChild(el('div', 'section-title', '学习概览'));
    var wrap = el('div', 'stat-grid');

    function tile(k, v, extra) {
      var t = el('div', 'stat-tile');
      t.appendChild(el('div', 'k', k));
      t.appendChild(el('div', 'v', v));
      if (extra) t.appendChild(el('div', 'explain', extra));
      return t;
    }
    wrap.appendChild(tile('距考试', examCountdown() >= 0 ? examCountdown() + ' 天' : '已结束', '2027-03-27'));
    wrap.appendChild(tile('已读知识点', totalRead() + '/' + cards));
    wrap.appendChild(tile('累计做题', st.total + ' 次', st.attempted + ' 题'));
    wrap.appendChild(tile('总正确率', st.total ? Math.round((st.ok / st.total) * 100) + '%' : '—'));
    wrap.appendChild(tile('错题本', wrongN + ' 题'));
    wrap.appendChild(tile('模考次数', hist.length + ' 次', best != null ? '最高 ' + fmtScore(best) + ' 分' : '尚无记录'));
    appEl.appendChild(wrap);

    appEl.appendChild(el('div', 'section-title', '设置'));
    var settings = el('div', 'panel');

    var themeRow = el('div', 'row-between');
    var tl = el('div');
    tl.appendChild(el('div', null, '深色模式'));
    tl.appendChild(el('div', 'explain', '默认跟随系统，切换后记住选择'));
    themeRow.appendChild(tl);
    var sw = el('button', 'switch');
    sw.type = 'button';
    sw.setAttribute('role', 'switch');
    sw.setAttribute('aria-label', '深色模式');
    var isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    sw.setAttribute('aria-checked', isDark ? 'true' : 'false');
    sw.addEventListener('click', function () {
      var next = document.documentElement.getAttribute('data-theme') !== 'dark';
      document.documentElement.setAttribute('data-theme', next ? 'dark' : 'light');
      sw.setAttribute('aria-checked', next ? 'true' : 'false');
      write('theme', next ? 'dark' : 'light');
      var meta = $('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', next ? '#101614' : '#1f6f5c');
    });
    themeRow.appendChild(sw);
    settings.appendChild(themeRow);

    appEl.appendChild(settings);

    appEl.appendChild(el('div', 'section-title', '数据备份'));
    var dataPanel = el('div', 'panel');
    dataPanel.appendChild(el('div', 'explain', '所有学习数据只存在本机浏览器，不上传任何服务器。导出的 JSON 可以换设备恢复。'));
    var row = el('div', 'btn-row');
    row.style.marginTop = '12px';
    var exp = el('button', 'btn', '导出备份');
    exp.type = 'button';
    exp.addEventListener('click', exportBackup);
    var imp = el('button', 'btn', '导入备份');
    imp.type = 'button';
    var file = el('input');
    file.type = 'file';
    file.accept = 'application/json,.json';
    file.hidden = true;
    imp.addEventListener('click', function () { file.click(); });
    file.addEventListener('change', function () {
      if (file.files && file.files[0]) importBackup(file.files[0]);
      file.value = '';
    });
    var reset = el('button', 'btn btn-danger', '重置学习数据');
    reset.type = 'button';
    reset.addEventListener('click', resetAll);
    row.appendChild(exp); row.appendChild(imp); row.appendChild(reset);
    dataPanel.appendChild(row);
    dataPanel.appendChild(file);
    appEl.appendChild(dataPanel);

    var foot = el('div', 'explain');
    foot.style.textAlign = 'center';
    foot.style.marginTop = '18px';
    foot.textContent = '数据只在本机 · 无账号 · 无上传';
    appEl.appendChild(foot);
  }

  function exportBackup() {
    var data = {};
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (k && k.indexOf(PREFIX) === 0) data[k] = localStorage.getItem(k);
    }
    var now = new Date();
    function p(n) { return n < 10 ? '0' + n : '' + n; }
    var name = 'ncre2-backup-' + now.getFullYear() + p(now.getMonth() + 1) + p(now.getDate()) + '.json';
    var blob = new Blob([JSON.stringify({ version: 1, exportedAt: Date.now(), data: data }, null, 2)],
      { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = el('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 1000);
    toast('已导出 ' + name);
  }

  function importBackup(fileObj) {
    var reader = new FileReader();
    reader.onload = function () {
      var parsed;
      try { parsed = JSON.parse(reader.result); }
      catch (e) { toast('导入失败：不是合法的 JSON 文件'); return; }
      if (!parsed || typeof parsed.data !== 'object' || parsed.data === null) {
        toast('导入失败：文件格式不对（缺少 data 字段）');
        return;
      }
      var keys = Object.keys(parsed.data);
      if (!keys.length) { toast('导入失败：备份里没有数据'); return; }
      var bad = keys.filter(function (k) { return k.indexOf(PREFIX) !== 0; });
      if (bad.length) { toast('导入失败：包含未知的数据键'); return; }
      var rawData = parsed.data;
      // 简单校验 JSON 内容
      var invalid = keys.filter(function (k) { try { JSON.parse(rawData[k]); return false; } catch (e) { return true; } });
      if (invalid.length) { toast('导入失败：备份内容不是合法 JSON'); return; }
      confirmBox('导入备份', '这会覆盖当前学习数据（共 ' + keys.length + ' 项），确定吗？', '覆盖导入').then(function (ok) {
        if (!ok) return;
        var prefixKeys = [];
        for (var i = 0; i < localStorage.length; i++) {
          var kk = localStorage.key(i);
          if (kk && kk.indexOf(PREFIX) === 0) prefixKeys.push(kk);
        }
        prefixKeys.forEach(function (k) { localStorage.removeItem(k); });
        keys.forEach(function (k) { localStorage.setItem(k, rawData[k]); });
        examState = null;
        practiceState = null;
        toast('导入完成');
        applyRoute(false);
      });
    };
    reader.onerror = function () { toast('读取文件失败'); };
    reader.readAsText(fileObj, 'utf-8');
  }

  function resetAll() {
    confirmBox('重置学习数据', '已读、做题统计、错题本、模考记录、主题选择都会被清除，且无法恢复。确定重置吗？', '全部清除').then(function (ok) {
      if (!ok) return;
      var keys = [];
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf(PREFIX) === 0) keys.push(k);
      }
      keys.forEach(function (k) { localStorage.removeItem(k); });
      examState = null;
      practiceState = null;
      document.documentElement.removeAttribute('data-theme');
      toast('已重置');
      applyRoute(false);
    });
  }

  // ---------------------------------------------------------------- 备考计划页 #/plan
  function renderPlanList() {
    titleEl.textContent = TAB_TITLES.plan;
    if (!DATA.schedule || !scheduleDays().length) {
      appEl.innerHTML = '<div class="panel empty">计划数据（data/schedule.json）加载失败，请检查后用 http:// 重新打开本站。</div>';
      return;
    }
    var wrap = el('div');

    var plan = planTotals();
    var totalDays = scheduleDays().length;
    var sum = el('div', 'panel');
    var sr = el('div', 'row-between');
    var sl = el('div');
    sl.appendChild(el('div', null, '已完成 ' + plan.doneDays + ' / ' + totalDays + ' 天'));
    sl.appendChild(el('div', 'explain', '已勾任务 ' + plan.doneTasks + ' / ' + plan.totalTasks + ' 个 · ' +
      (DATA.schedule.startDate || '') + ' 至 ' + (DATA.schedule.endDate || '')));
    sr.appendChild(sl);
    var pct = totalDays ? Math.round((plan.doneDaysAll / totalDays) * 100) : 0;
    sr.appendChild(el('span', 'pill' + (pct >= 100 ? ' ok' : ''), pct + '%'));
    sum.appendChild(sr);
    var totalBar = el('div', 'progress');
    var totalFill = el('i');
    totalFill.style.width = pct + '%';
    totalBar.appendChild(totalFill);
    sum.appendChild(totalBar);
    wrap.appendChild(sum);

    // 4 个阶段卡片
    wrap.appendChild(el('div', 'section-title', '阶段'));
    ((DATA.schedule && DATA.schedule.phases) || []).forEach(function (ph) {
      var rate = phaseDoneRate(ph);
      var card = el('div', 'panel phase-card');
      var top = el('div', 'row-between');
      var left = el('div');
      left.appendChild(el('div', 'phase-name', ph.name));
      left.appendChild(el('div', 'explain', mdDate(ph.from) + ' – ' + mdDate(ph.to) + ' · ' + ph.days + ' 天'));
      top.appendChild(left);
      top.appendChild(el('span', 'pill' + (rate.pct >= 100 ? ' ok' : ''), rate.pct + '%'));
      card.appendChild(top);
      if (ph.desc) card.appendChild(el('div', 'explain', ph.desc));
      var bar = el('div', 'progress');
      var fill = el('i');
      fill.style.width = rate.pct + '%';
      bar.appendChild(fill);
      card.appendChild(bar);
      card.appendChild(el('div', 'explain', '已完成 ' + rate.done + ' / ' + rate.total + ' 天'));
      wrap.appendChild(card);
    });

    // 按周分组的 75 天
    var days = scheduleDays();
    var weeks = {};
    var order = [];
    days.forEach(function (d) {
      if (!weeks[d.week]) { weeks[d.week] = []; order.push(d.week); }
      weeks[d.week].push(d);
    });
    var today = todayKey();
    order.forEach(function (w) {
      wrap.appendChild(el('div', 'section-title', '第 ' + w + ' 周'));
      weeks[w].forEach(function (d) {
        wrap.appendChild(planDayRow(d, today));
      });
    });

    appEl.appendChild(wrap);
  }

  function planDayRow(day, today) {
    var box = el('div', 'panel plan-day' + (day.date === today ? ' is-today' : ''));
    var head = el('button', 'plan-day-head');
    head.type = 'button';
    head.setAttribute('aria-expanded', 'false');
    var main = el('div', 'main');
    var line = el('div', 'plan-day-line');
    line.appendChild(el('span', 'plan-day-num', '第 ' + day.day + ' 天'));
    if (day.date === today) line.appendChild(el('span', 'pill warn', '今天'));
    line.appendChild(el('span', 'plan-day-date', mdDate(day.date) + ' ' + day.weekday));
    main.appendChild(line);
    main.appendChild(el('span', 'plan-day-theme', day.theme));
    head.appendChild(main);
    var c = dayCheckedCount(day);
    var badge = el('span', 'pill' + (c === day.tasks.length ? ' ok' : (c ? '' : ' neutral')),
      '勾选 ' + c + '/' + day.tasks.length);
    head.appendChild(badge);
    head.appendChild(el('span', 'chev', '▾'));
    box.appendChild(head);

    var body = el('div', 'plan-day-body');
    body.hidden = true;
    box.appendChild(body);
    var built = false;
    head.addEventListener('click', function () {
      body.hidden = !body.hidden;
      head.setAttribute('aria-expanded', body.hidden ? 'false' : 'true');
      if (!body.hidden && !built) {
        built = true;
        body.appendChild(taskListEl(day, {
          onChange: function () {
            var n = dayCheckedCount(day);
            badge.textContent = '勾选 ' + n + '/' + day.tasks.length;
            badge.className = 'pill' + (n === day.tasks.length ? ' ok' : (n ? '' : ' neutral'));
          }
        }));
        var checkLine = el('div', 'today-check');
        checkLine.appendChild(el('span', 'today-check-tag', '今日判据'));
        checkLine.appendChild(el('span', null, day.check || '（无）'));
        body.appendChild(checkLine);
      }
    });
    return box;
  }

  // ---------------------------------------------------------------- 单题操作题页 #/ops/<id>
  function renderOpsPage(opId) {
    var op = opById(opId);
    if (!op) {
      titleEl.textContent = '操作题';
      appEl.innerHTML = '<div class="panel empty">没有找到这道操作题（' + esc(opId || '') + '）。' +
        '<div class="btn-row" style="justify-content:center;margin-top:16px"><a class="btn" href="#/learn">返回</a></div></div>';
      return;
    }
    titleEl.textContent = op.title || ('操作题 ' + op.id);
    var key = 'opCode.' + op.id;
    var saved = read(key, null);

    var box = el('div', 'panel');
    var qh = el('div', 'quiz-head');
    qh.appendChild(el('span', 'qno', '操作题 · ' + op.score + ' 分'));
    qh.appendChild(el('span', 'modname', TASK_TYPE_LABEL.ops || '操作题'));
    box.appendChild(qh);

    var prompt = el('div', 'md');
    renderMdInto(prompt, op.prompt, { runnable: true });
    box.appendChild(prompt);

    var ed = el('textarea', 'op-editor');
    ed.spellcheck = false;
    ed.value = (saved && typeof saved.code === 'string') ? saved.code : '';
    ed.placeholder = '# 在这里编写 Python 3 代码\n# 从标准输入读数据，结果 print 到标准输出';
    var saveTimer = null;
    ed.addEventListener('input', function () {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(function () { write(key, { code: ed.value }); }, 400);
    });
    ed.addEventListener('keydown', function (ev) {
      if (ev.key === 'Tab') {
        ev.preventDefault();
        var start = ed.selectionStart;
        var end = ed.selectionEnd;
        ed.value = ed.value.slice(0, start) + '    ' + ed.value.slice(end);
        ed.selectionStart = ed.selectionEnd = start + 4;
        ed.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
    box.appendChild(ed);

    // 可选：自定义测试输入
    var stdinToggle = el('button', 'fold-head', '用自定义输入试跑（可选）  ▾');
    stdinToggle.type = 'button';
    var stdinBox = el('div', 'code-run-input');
    stdinBox.hidden = true;
    var stdinTa = el('textarea');
    stdinTa.rows = 3;
    stdinTa.placeholder = '每行对应一次 input()，例如：\n90\n80\n70';
    stdinBox.appendChild(stdinTa);
    box.appendChild(stdinToggle);
    box.appendChild(stdinBox);
    stdinToggle.addEventListener('click', function () {
      stdinBox.hidden = !stdinBox.hidden;
      stdinToggle.textContent = stdinBox.hidden ? '用自定义输入试跑（可选）  ▾' : '收起自定义输入  ▴';
    });

    var resBox = el('div', 'ops-result');
    box.appendChild(resBox);

    var rrow = el('div', 'btn-row');
    var runBtn = el('button', 'btn btn-primary btn-sm', '运行判分');
    runBtn.type = 'button';
    rrow.appendChild(runBtn);
    box.appendChild(rrow);

    runBtn.addEventListener('click', function () {
      runBtn.disabled = true;
      write(key, { code: ed.value });
      if (stdinTa.value.trim() !== '') {
        resBox.textContent = '正在准备运行环境…';
        PyRunner.run(ed.value, stdinTa.value, function (m) { resBox.textContent = m; })
          .then(function (res) {
            resBox.innerHTML = '';
            resBox.appendChild(el('div', 'line ' + (res.ok ? 'pass' : 'fail'),
              '试跑结果：' + (res.ok ? '正常结束' : '运行出错') + '（自定义输入，不计分）'));
            var tb = el('pre', 'out-body', res.stdout || '（无输出）');
            resBox.appendChild(tb);
            if (res.stderr && res.stderr.trim()) resBox.appendChild(el('pre', 'out-body', res.stderr));
          })
          .catch(function (err) {
            resBox.textContent = '运行失败：' + (err && err.message ? err.message : String(err));
          })
          .then(function () { runBtn.disabled = false; });
        return;
      }
      resBox.textContent = '正在准备运行环境…';
      gradeOp(op, ed.value, function (m) { resBox.textContent = m; })
        .then(function (result) {
          renderOpResult(resBox, op, result);
          toast(result.passed === result.total ? '全部测试通过，得 ' + fmtScore(result.score) + ' 分' :
            '通过 ' + result.passed + '/' + result.total + ' 组，得 ' + fmtScore(result.score) + ' 分');
        })
        .catch(function (err) {
          resBox.textContent = '运行失败：' + (err && err.message ? err.message : String(err));
        })
        .then(function () { runBtn.disabled = false; });
    });

    var fold = el('button', 'fold-head', '查看参考答案 / 解析  ▾');
    fold.type = 'button';
    var foldBody = el('div', 'fold-body');
    foldBody.hidden = true;
    fold.appendChild(foldBody);
    box.appendChild(fold);
    box.appendChild(foldBody);
    fold.addEventListener('click', function () {
      foldBody.hidden = !foldBody.hidden;
      fold.textContent = foldBody.hidden ? '查看参考答案 / 解析  ▾' : '收起参考答案 / 解析  ▴';
      if (!foldBody.hidden && !foldBody._built) {
        foldBody._built = true;
        foldBody.appendChild(el('div', 'explain', '参考答案：'));
        foldBody.appendChild(makeCodeBlock(op.reference, true));
        if (op.explain) {
          var ex = el('div', 'md');
          ex.style.marginTop = '10px';
          renderMdInto(ex, op.explain, { runnable: false });
          foldBody.appendChild(ex);
        }
      }
    });

    appEl.appendChild(box);

    var back = el('div', 'btn-row');
    var b1 = el('a', 'btn', '返回今日任务');
    b1.href = '#/learn';
    b1.style.flex = '1';
    var b2 = el('a', 'btn', '完整计划');
    b2.href = '#/plan';
    b2.style.flex = '1';
    back.appendChild(b1); back.appendChild(b2);
    appEl.appendChild(back);
  }

  // ---------------------------------------------------------------- 启动
  function showDataError(err) {
    appEl.innerHTML = '';
    var p = el('div', 'panel');
    p.appendChild(el('h2', null, '数据加载失败'));
    p.appendChild(el('div', 'explain', (err && err.message) ? err.message : String(err)));
    p.appendChild(el('div', 'explain', '请用 http:// 访问本站（file:// 打开会被浏览器的 fetch 限制拦住），并确认 data/ 目录存在。'));
    var retry = el('button', 'btn btn-primary', '重试');
    retry.type = 'button';
    retry.style.marginTop = '12px';
    retry.addEventListener('click', function () { appEl.innerHTML = '<div class="loading">正在重新加载…</div>'; load(); });
    p.appendChild(retry);
    appEl.appendChild(p);
  }

  function load() {
    var files = ['data/learn.json', 'data/questions.json', 'data/ops.json', 'data/exams.json'];
    return Promise.all(files.map(function (path) {
      return fetch(path, { cache: 'no-cache' }).then(function (r) {
        if (!r.ok) throw new Error('无法加载 ' + path + '（HTTP ' + r.status + '）');
        return r.json();
      });
    })).then(function (arr) {
      DATA.learn = arr[0];
      DATA.questions = arr[1];
      DATA.ops = arr[2];
      DATA.papers = arr[3];
      // 75 天计划是增量功能：拿不到 schedule.json 也不影响原有页面
      return fetch('data/schedule.json', { cache: 'no-cache' })
        .then(function (r) { return r.ok ? r.json() : null; })
        .catch(function () { return null; });
    }).then(function (sched) {
      DATA.schedule = sched;
      dataReady = true;
      refitCountdown();
      appEl.innerHTML = '';
      applyRoute(true);
    }).catch(showDataError);
  }

  function init() {
    refitCountdown();
    setInterval(refitCountdown, 60 * 60 * 1000);
    if (!location.hash) location.hash = '#/learn';
    window.addEventListener('hashchange', function () { applyRoute(false); });
    // 从别的页面回到前台时检查超时
    document.addEventListener('visibilitychange', function () {
      if (document.hidden || currentRoute().tab !== 'exam') return;
      var st = loadExamState();
      if (st && Date.now() > st.startTs + st.durationSec * 1000) {
        var paper = paperOfState(st);
        if (paper) autoSubmit(st, paper.opIds.map(opById).filter(Boolean));
      }
    });
    load();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
