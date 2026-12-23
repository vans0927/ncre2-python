/* pyodide-run.js — Pyodide 懒加载封装
 * 只有真正点「运行 / 判分」时才加载 Pyodide；首屏零外部请求。
 * 优先国内镜像（registry.npmmirror.com），其次本仓库自带的 vendor/pyodide/，失败再依次回退 CDN。
 * 对外：PyRunner.ensure() / PyRunner.run(code, stdinText) / PyRunner.isReady()
 */
(function (global) {
  'use strict';

  // 换源只改这个列表：indexURL 必须以 / 结尾
  var PYODIDE_INDEX_URL = 'vendor/pyodide/';
  var PYODIDE_SOURCES = [
    // 国内镜像缺 python_stdlib.zip（451），标准库单独指向 unpkg
    { label: '国内镜像', index: 'https://registry.npmmirror.com/pyodide/0.27.2/files/', stdLib: 'https://unpkg.com/pyodide@0.27.2/python_stdlib.zip' },
    { label: '本地内置引擎', index: PYODIDE_INDEX_URL },
    { label: '备用源 1', index: 'https://gcore.jsdelivr.net/pyodide/v0.27.2/full/' },
    { label: '备用源 2', index: 'https://unpkg.com/pyodide@0.27.2/' }
  ];

  var loadPromise = null;
  var pyodide = null;
  var scriptPromises = {}; // indexURL -> Promise

  function loadScriptOnce(indexURL) {
    if (scriptPromises[indexURL]) return scriptPromises[indexURL];
    var p = new Promise(function (resolve, reject) {
      if (global.loadPyodide) { resolve(); return; }
      var s = document.createElement('script');
      s.src = indexURL + 'pyodide.js';
      s.async = true;
      s.onload = function () {
        if (global.loadPyodide) resolve();
        else reject(new Error('Pyodide 脚本已加载但未导出 loadPyodide'));
      };
      s.onerror = function () {
        delete scriptPromises[indexURL]; // 允许重试
        reject(new Error('无法下载 Pyodide 脚本（' + s.src + '）'));
      };
      document.head.appendChild(s);
    });
    scriptPromises[indexURL] = p;
    return p;
  }

  function ensure(onStatus) {
    if (loadPromise) {
      if (onStatus && !pyodide) onStatus('正在加载 Python 运行环境…');
      return loadPromise;
    }
    if (onStatus) onStatus('正在加载 Python 运行环境（首次约 14MB，之后走缓存）…');

    var chain = Promise.resolve(null);
    PYODIDE_SOURCES.forEach(function (src, i) {
      chain = chain.then(function (done) {
        if (done) return done;
        if (i > 0 && onStatus) onStatus('当前源不可用，正在尝试' + src.label + '…');
        return loadScriptOnce(src.index)
          .then(function () {
            if (onStatus) onStatus('正在初始化 Python（' + src.label + '）…');
            var opts = { indexURL: src.index };
            if (src.stdLib) opts.stdLibURL = src.stdLib;
            return global.loadPyodide(opts);
          })
          .catch(function (err) {
            if (i === PYODIDE_SOURCES.length - 1) {
              throw new Error('Python 引擎加载失败：检查网络后重试（' +
                (err && err.message ? err.message : String(err)) + '）');
            }
            return null;
          });
      });
    });

    loadPromise = chain
      .then(function (py) {
        pyodide = py;
        return py;
      })
      .catch(function (err) {
        loadPromise = null; // 失败后允许重试
        throw err;
      });
    return loadPromise;
  }

  function decode(v) {
    if (v == null) return '';
    if (typeof v === 'string') return v;
    try { return JSON.stringify(v); } catch (e) { return String(v); }
  }

  /**
   * 运行 Python 代码。
   * @param {string} code 源码
   * @param {string} stdinText 每行一条的测试输入；为空则 input() 直接 EOF
   * @returns {Promise<{ok:boolean, stdout:string, stderr:string}>}
   */
  function run(code, stdinText, onStatus) {
    return ensure(onStatus).then(function (py) {
      var out = '';
      var err = '';
      var queue = String(stdinText == null ? '' : stdinText)
        .replace(/\r\n?/g, '\n')
        .replace(/\n$/, '')
        .split('\n');
      if (queue.length === 1 && queue[0] === '') queue = [];

      try {
        py.setStdout({ batched: function (s) { out += s + '\n'; } });
        py.setStderr({ batched: function (s) { err += s + '\n'; } });
      } catch (e) {
        // IO 设置失败时退化为默认输出
      }

      var ok = true;
      return Promise.resolve()
        .then(function () {
          // 每次运行都安装一个全新的 sys.stdin（行队列耗尽即 EOF）
          return py.runPython(buildStdinScript(queue));
        })
        .then(function () { return py.runPythonAsync(code); })
        .catch(function (e) {
          ok = false;
          var msg = (e && e.message) ? e.message : String(e);
          err += msg + '\n';
        })
        .then(function () {
          return { ok: ok, stdout: out, stderr: err };
        });
    });
  }

  function pyStr(s) {
    return JSON.stringify(String(s)); // JSON 字符串即合法的 Python 字符串字面量
  }

  function buildStdinScript(lines) {
    var body = lines.map(pyStr).join(', ');
    return [
      'import sys, io',
      '_lines = [' + body + ']',
      'class _NcreStdin(io.TextIOBase):',
      '    def readable(self): return True',
      '    def readline(self, size=-1):',
      '        if not _lines: return ""',
      '        return _lines.pop(0)',
      '    def read(self, size=-1):',
      '        s = "".join(_lines)',
      '        del _lines[:]',
      '        return s',
      '    def readlines(self, hint=-1):',
      '        s = list(_lines)',
      '        del _lines[:]',
      '        return s',
      'sys.stdin = _NcreStdin()'
    ].join('\n');
  }

  global.PyRunner = {
    PYODIDE_INDEX_URL: PYODIDE_INDEX_URL,
    ensure: ensure,
    run: run,
    isReady: function () { return !!pyodide; }
  };
})(window);
