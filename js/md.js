/* md.js — 自写轻量 markdown-lite 渲染器
 * 支持：空行分段、### 小标题、- 无序列表、1. 有序列表、行内 `code`、**粗体**、
 *       ``` 围栏代码块（语言标注忽略）、> 引用。
 * 安全性：先整体转义 HTML，再替换标记；代码块内容单独转义并交给代码块组件。
 * 输出：{ html, codes }，html 中的代码块位置是 <div data-code-slot="i"></div>，
 *       由调用方用 codes[i] 构建真正的代码块。
 */
(function (global) {
  'use strict';

  var SLOT = '\u0001CODE';

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // 行内标记：先保护 `code`，再处理 **粗体**
  function inline(text) {
    var stash = [];
    var protectedText = text.replace(/`([^`]+)`/g, function (m, code) {
      stash.push(code);
      return '\u0002I' + (stash.length - 1) + '\u0002';
    });
    protectedText = protectedText.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    return protectedText.replace(/\u0002I(\d+)\u0002/g, function (m, i) {
      return '<code class="inline">' + stash[Number(i)] + '</code>';
    });
  }

  function parse(src) {
    src = String(src == null ? '' : src).replace(/\r\n?/g, '\n');
    var codes = [];

    // 提取 ``` 围栏代码块（闭合的），替换成占位行
    src = src.replace(/(^|\n)[ \t]*```[^\n]*\n([\s\S]*?)```/g, function (m, lead, body) {
      var idx = codes.length;
      codes.push(body.replace(/\n$/, ''));
      return lead + '\n' + SLOT + idx + '\u0001\n';
    });
    // 未闭合的尾部围栏
    src = src.replace(/(^|\n)[ \t]*```[^\n]*\n([\s\S]*)$/g, function (m, lead, body) {
      var idx = codes.length;
      codes.push(body.replace(/\n$/, ''));
      return lead + '\n' + SLOT + idx + '\u0001\n';
    });

    // 整体转义，再按行做块级渲染
    src = escapeHtml(src);
    var lines = src.split('\n');
    var out = [];
    var mode = null; // 'p' | 'ul' | 'ol'
    var buf = [];

    function flush() {
      if (mode === 'p' && buf.length) {
        out.push('<p>' + inline(buf.join(' ')) + '</p>');
      } else if (mode === 'ul') {
        out.push('<ul>' + buf.map(function (t) { return '<li>' + inline(t) + '</li>'; }).join('') + '</ul>');
      } else if (mode === 'ol') {
        out.push('<ol>' + buf.map(function (t) { return '<li>' + inline(t) + '</li>'; }).join('') + '</ol>');
      }
      mode = null;
      buf = [];
    }

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      var trimmed = line.trim();
      if (!trimmed) { flush(); continue; }

      var slot = trimmed.match(/^\u0001CODE(\d+)\u0001$/);
      if (slot) {
        flush();
        out.push('<div data-code-slot="' + slot[1] + '"></div>');
        continue;
      }

      var h3 = trimmed.match(/^###\s+(.*)$/);
      if (h3) {
        flush();
        out.push('<h3>' + inline(h3[1]) + '</h3>');
        continue;
      }

      var ul = trimmed.match(/^[-*]\s+(.*)$/);
      if (ul) {
        if (mode !== 'ul') { flush(); mode = 'ul'; }
        buf.push(ul[1]);
        continue;
      }

      var ol = trimmed.match(/^\d+[.)]\s+(.*)$/);
      if (ol) {
        if (mode !== 'ol') { flush(); mode = 'ol'; }
        buf.push(ol[1]);
        continue;
      }

      var quote = trimmed.match(/^&gt;\s*(.*)$/);
      if (quote) {
        flush();
        out.push('<blockquote>' + inline(quote[1]) + '</blockquote>');
        continue;
      }

      if (mode !== 'p') { flush(); mode = 'p'; }
      buf.push(trimmed);
    }
    flush();

    return { html: out.join(''), codes: codes };
  }

  function render(src) {
    return parse(src).html;
  }

  global.MD = { parse: parse, render: render, escapeHtml: escapeHtml };
})(window);
