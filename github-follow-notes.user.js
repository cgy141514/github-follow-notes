// ==UserScript==
// @name         GitHub 备注
// @namespace    https://github.com/cgy141514/github-follow-notes
// @version      1.0.1
// @description  给 GitHub 上关注的人加备注。支持面板管理、同步关注列表，以及在个人主页、悬浮卡片和 Issue/PR/讨论区快速改备注。
// @author       cgy141514
// @match        https://github.com/*
// @connect      api.github.com
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_xmlhttpRequest
// @grant        GM_download
// @grant        GM_registerMenuCommand
// @grant        GM.getValue
// @grant        GM.setValue
// @grant        GM.listValues
// @grant        GM.xmlHttpRequest
// @grant        GM.registerMenuCommand
// @run-at       document-idle
// @license      LicenseRef-MITNC-1.1 (MIT + No Capture License, see LICENSE)
// ==/UserScript==
// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE

/*
 * ============================================================
 *  GitHub 备注
 *  纯前端脚本：不依赖后端，也不加载任何外部 CDN。
 *  - 关注列表和备注以用户名为键，保存在脚本管理器的本地存储中。
 *  - GitHub Token 只保存在本地，不会写进导出或备份文件。
 *  - 网络、解析和存储错误都会给出提示，不会让页面崩溃。
 *  - 所有操作集中在面板里，并根据当前页面显示对应的备注入口。
 * ============================================================
 */
(function () {
  'use strict';

  /* ============================================================
   *  脚本管理器兼容层
   *  - Tampermonkey / Violentmonkey / ScriptCat / Greasemonkey 3：
   *    直接使用同步 GM_* 接口。
   *  - Greasemonkey 4.x：只提供异步 GM.*（Promise），且缺少同步存储与下载，
   *    这里把缺失的同步接口补齐，业务函数不需要区分管理器。
   * ============================================================ */
  const HOST = (typeof globalThis !== 'undefined') ? globalThis : window;
  const HOST_ALT = (typeof window !== 'undefined') ? window : HOST;
  const GM4 = (HOST.GM && typeof HOST.GM === 'object') ? HOST.GM
    : (HOST_ALT.GM && typeof HOST_ALT.GM === 'object') ? HOST_ALT.GM : null;
  function legacyApi(name) {
    let f = HOST[name];
    if (typeof f !== 'function' && HOST_ALT !== HOST) f = HOST_ALT[name];
    return (typeof f === 'function') ? function () { return f.apply(HOST, arguments); } : null;
  }
  function modernApi(name) {
    const f = GM4 && GM4[name];
    return (typeof f === 'function') ? function () { return f.apply(GM4, arguments); } : null;
  }
  const legacyGet = legacyApi('GM_getValue');
  const legacySet = legacyApi('GM_setValue');
  const modernSet = modernApi('setValue');

  // 存储：GM4 只有异步 GM.getValue / GM.setValue，用「启动快照 + 同步读 + 排队异步写」桥接。
  // GM.setValue 只接受字符串/数字/布尔，故统一 JSON 编码，读回时还原对象。
  const compatCache = Object.create(null);
  const compatKeys = ['github_notes_token', 'github_notes_data', 'github_notes_lastSync',
    'github_notes_lastResult', 'github_notes_confirm', 'github_notes_pin', 'github_notes_geom',
    'github_notes_authorNotes'];
  let compatQueue = Promise.resolve();
  let compatBoot = function (fn) { fn(); }; // 默认直接启动
  function compatDecode(raw) {
    if (typeof raw !== 'string') return raw;
    try { return JSON.parse(raw); } catch (e) { return raw; }
  }
  if ((!legacyGet || !legacySet) && modernApi('getValue') && modernSet) {
    const get = modernApi('getValue'), list = modernApi('listValues');
    let keysP;
    try { keysP = list ? Promise.resolve(list()) : Promise.resolve(compatKeys); }
    catch (e) { keysP = Promise.resolve(compatKeys); }
    const prefetch = keysP.then(function (ks) {
      return (Array.isArray(ks) && ks.length) ? ks : compatKeys;
    }).catch(function () { return compatKeys; }).then(function (ks) {
      return Promise.all(ks.map(function (k) {
        return Promise.resolve().then(function () { return get(k); }).then(function (v) {
          if (v !== undefined) compatCache[k] = compatDecode(v);
        }).catch(function () {});
      }));
    }).catch(function () {});
    compatBoot = function (fn) { Promise.resolve(prefetch).then(fn); };
  }

  const GM_getValue = legacyGet || function (k, d) {
    return Object.prototype.hasOwnProperty.call(compatCache, k) ? compatCache[k] : d;
  };
  const GM_setValue = legacySet || function (k, v) {
    compatCache[k] = v;
    if (modernSet) {
      let raw;
      try { raw = JSON.stringify(v); } catch (e) { raw = String(v); }
      if (raw !== undefined) {
        compatQueue = compatQueue.then(function () { return modernSet(k, raw); }).catch(function () {});
      }
    }
  };
  const GM_xmlhttpRequest = legacyApi('GM_xmlhttpRequest') || modernApi('xmlHttpRequest') || function () {
    throw new Error('GM_xmlhttpRequest is not available');
  };
  const GM_download = legacyApi('GM_download') || modernApi('download') || function (d) {
    // 无下载 API 时（Greasemonkey 4）：用 <a download> 等价触发，保持导出可用
    const a = document.createElement('a');
    a.href = d.url; a.download = d.name || 'download'; a.style.display = 'none';
    (document.body || document.documentElement).appendChild(a);
    a.click();
    setTimeout(function () { try { a.remove(); } catch (e) {} }, 1500);
  };
  const GM_registerMenuCommand = legacyApi('GM_registerMenuCommand') || modernApi('registerMenuCommand') || function (caption, fn) {
    // 极端降级：连菜单 API 都缺失时注入最小入口，保证面板仍可打开（主流管理器不走此分支）
    function addEntry() {
      if (document.getElementById('ghn-compat-entry')) return;
      const b = document.createElement('button');
      b.id = 'ghn-compat-entry'; b.type = 'button'; b.textContent = caption;
      b.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:2147483000;padding:6px 10px;' +
        'background:#0969da;color:#fff;border:0;border-radius:6px;font-size:12px;cursor:pointer;';
      b.addEventListener('click', fn);
      (document.body || document.documentElement).appendChild(b);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', addEntry);
    else addEntry();
  };

  /* ---------- 存储键 ---------- */
  const KEY_TOKEN = 'github_notes_token';
  const KEY_DATA = 'github_notes_data';
  const KEY_LASTSYNC = 'github_notes_lastSync';
  const KEY_LASTRESULT = 'github_notes_lastResult';
  const KEY_CONFIRM = 'github_notes_confirm';  // 是否开启删除确认弹窗（默认开启）
  const KEY_PIN = 'github_notes_pin';          // 是否处于置顶状态（持久化，跨页面跳转保持面板）
  const KEY_GEOM = 'github_notes_geom';        // 面板位置/尺寸（持久化，跨页面跳转保持大小位置）
  const KEY_AUTHOR_NOTES = 'github_notes_authorNotes'; // Issue/PR/Discussions 用户名旁显示备注按钮（默认关闭）

  const SYNC_INTERVAL = 5 * 60 * 1000; // 打开面板自动同步节流：5 分钟内不重复
  const API = 'https://api.github.com';

  /* ---------- 存储读写（带异常保护） ---------- */
  function getToken() { try { return GM_getValue(KEY_TOKEN, ''); } catch (e) { return ''; } }
  function setToken(t) { try { GM_setValue(KEY_TOKEN, t); } catch (e) {} }
  function getData() {
    try { const d = GM_getValue(KEY_DATA, {}); return (d && typeof d === 'object') ? d : {}; }
    catch (e) { return {}; }
  }
  function setData(d) { try { GM_setValue(KEY_DATA, d || {}); } catch (e) { throw e; } }
  // GitHub 用户名大小写不敏感，但本地记录以首次写入时的原始大小写为键。
  // 页面链接里的 login 可能被转成小写，这里找回已存在的原始键，避免产生重复记录。
  function resolveUserKey(login) {
    const data = getData();
    if (Object.prototype.hasOwnProperty.call(data, login)) return login;
    const lower = String(login || '').toLowerCase();
    const keys = Object.keys(data);
    for (let i = 0; i < keys.length; i++) {
      if (keys[i].toLowerCase() === lower) return keys[i];
    }
    return login;
  }
  function setResult(t) { try { GM_setValue(KEY_LASTRESULT, t); } catch (e) {} }
  // 列表与统计共用的可见性规则：未关注且无备注、又未手动保留的历史记录，
  // 只在存储中留痕，不属于当前列表；既不可见，也不参与关注/未关注/备注统计。
  function isVisibleRecord(it) {
    return !!it && !(it.status === 'unfollowed' && !(it.note && it.note.trim()) && !it.keep);
  }

  // 导出专用快照：与面板 renderList / renderContext 共用 isVisibleRecord，
  // 只返回当前仍会显示在面板中的记录，避免历史隐藏数据被 CSV/JSON/HTML/备份带出。
  // 不修改本地存储：隐藏记录仅被排除在导出结果之外，仍保留在 GM 数据中。
  function getVisibleData() {
    const data = getData();
    const visible = Object.create(null);
    Object.keys(data).sort().forEach(function (n) {
      if (isVisibleRecord(data[n])) visible[n] = data[n];
    });
    return visible;
  }

  /* ---------- 工具 ---------- */
  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  // 把文本下载为文件（优先 Blob，失败回退 data URL），绝不附带 Token
  function downloadText(filename, content, mime) {
    try {
      const blob = new Blob([content], { type: (mime || 'text/plain;charset=utf-8') });
      const url = URL.createObjectURL(blob);
      GM_download({ url: url, name: filename, saveAs: false });
      setTimeout(function () { try { URL.revokeObjectURL(url); } catch (e) {} }, 30000);
    } catch (e) {
      try {
        const u = 'data:' + (mime || 'text/plain') + ';charset=utf-8,' + encodeURIComponent(content);
        GM_download({ url: u, name: filename, saveAs: false });
      } catch (e2) { toast('导出失败', 'error'); }
    }
  }
  function parseNextLink(headerStr) {
    if (!headerStr) return null;
    const parts = headerStr.split(',');
    for (let i = 0; i < parts.length; i++) {
      const sec = parts[i].split(';');
      if (sec.length < 2) continue;
      const url = sec[0].trim().replace(/^<(.+)>$/, '$1');
      const rel = sec[1].trim();
      if (rel === 'rel="next"') return url;
    }
    return null;
  }
  function incPage(url) {
    try {
      const u = new URL(url);
      const p = parseInt(u.searchParams.get('page') || '1', 10);
      u.searchParams.set('page', String(p + 1));
      return u.toString();
    } catch (e) { return url + '&page=2'; }
  }
  function formatTime(iso) {
    try { return new Date(iso).toLocaleString('zh-CN'); } catch (e) { return iso || '—'; }
  }

  /* ---------- 轻量通知（toast）：仅用于重要提示，置于底部居中，避免遮挡头部头像与右侧面板 ---------- */
  function toast(msg, type) {
    try {
      let box = document.getElementById('ghn-toast');
      if (!box) {
        box = document.createElement('div');
        box.id = 'ghn-toast';
        box.style.cssText = 'position:fixed;bottom:18px;left:50%;transform:translateX(-50%);z-index:99999;display:flex;flex-direction:column;gap:8px;align-items:center;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif;';
        (document.body || document.documentElement).appendChild(box);
      }
      const item = document.createElement('div');
      item.className = 'ghn-toast-item ' + (type || 'info');
      item.textContent = msg;
      box.appendChild(item);
      setTimeout(function () {
        item.style.opacity = '0';
        setTimeout(function () { try { item.remove(); } catch (e) {} }, 320);
      }, 3000);
    } catch (e) {}
  }

  /* ---------- 当前页面场景识别（用于智能呈现） ---------- */
  // 仅「单段路径且非保留字」才是真正的用户主页；仓库/组织/功能页一律不算。
  // octolytics-dimension-user_login 在 GitHub 全站都存在，只能代表页面上下文用户，
  // 不能据此判定个人主页，否则评论页和悬浮卡片也会被误绑双击并触发跳转。
  const RESERVED_PATH = /^(about|pricing|features|explore|topics|collections|sponsors|settings|notifications|marketplace|login|join|apps|blog|changelog|security|enterprise|nonprofit|customer-stories|docs|events|pages|posts|orgs|search)$/i;
  function detectPage() {
    try {
      const segs = location.pathname.replace(/\/+$/, '').split('/').filter(Boolean);
      if (segs.length === 1 && !RESERVED_PATH.test(segs[0])) {
        return { type: 'profile', user: decodeURIComponent(segs[0]) };
      }
      if (/\/(following|followers)\/?$/.test(location.pathname)) return { type: 'list' };
      return { type: 'other' };
    } catch (e) { return { type: 'other' }; }
  }

  /* ============================================================
   *  关注列表同步（GM_xmlhttpRequest + 自动分页 + 合并本地）
   *  进度/结果写入面板状态区（KEY_LASTRESULT），不弹浮层。
   * ============================================================ */
  function syncFollows() {
    const token = getToken();
    if (!token) {
      setResult('先填 Token 才能同步');
      if (panelOpen) { renderContext(); toast('先填 Token', 'warn'); }
      return;
    }
    if (panelOpen) { syncInFlight = true; renderContext(); }
    const fetched = {};

    function fetchPage(url) {
      GM_xmlhttpRequest({
        method: 'GET',
        url: url,
        headers: {
          'Authorization': 'Bearer ' + token,
          'Accept': 'application/vnd.github+json',
          'User-Agent': 'github-follow-notes-userscript'
        },
        timeout: 20000,
        onload: function (res) {
          if (res.status === 401) { fail('401：Token 无效或权限不够'); return; }
          if (res.status === 403) { fail('403：可能缺 read:user 权限，或 IP 被限制'); return; }
          if (res.status === 429) { fail('429：请求太频繁，稍后再试'); return; }
          if (res.status < 200 || res.status >= 300) { fail('同步失败：HTTP ' + res.status); return; }
          let arr;
          try { arr = JSON.parse(res.responseText); }
          catch (e) { fail('返回数据格式不对'); return; }
          if (!Array.isArray(arr)) { fail('返回格式不对'); return; }
          arr.forEach(function (u) { if (u && u.login) fetched[u.login] = true; });
          const next = parseNextLink(res.responseHeaders || '');
          if (next) fetchPage(next);
          else if (arr.length === 100) fetchPage(incPage(url));
          else finishSync(fetched);
        },
        onerror: function () { fail('网络出错，同步失败'); },
        ontimeout: function () { fail('请求超时'); }
      });
    }
    function fail(msg) {
      syncInFlight = false;
      setResult(msg);
      if (panelOpen) { renderContext(); toast(msg, 'error'); }
    }
    function finishSync(fetched) {
      syncInFlight = false;
      try {
        const data = getData();
        Object.keys(fetched).forEach(function (un) {
          if (!data[un]) data[un] = { note: '', status: 'following' };
          else data[un].status = 'following';
        });
        Object.keys(data).forEach(function (un) {
          if (data[un].status === 'following' && !fetched[un]) data[un].status = 'unfollowed';
        });
        setData(data);
        GM_setValue(KEY_LASTSYNC, new Date().toISOString());
        const cnt = Object.keys(fetched).length;
        const unfollow = Object.keys(data).filter(function (k) { return isVisibleRecord(data[k]) && data[k].status === 'unfollowed'; }).length;
        setResult('同步完成：关注 ' + cnt + ' 人，未关注 ' + unfollow + ' 人');
        if (panelOpen) renderPanel();
      } catch (e) {
        setResult('保存失败：' + (e && e.message ? e.message : e));
        if (panelOpen) { renderContext(); toast('同步完成，但保存失败；原数据没动', 'error'); }
      }
    }
    try { fetchPage(API + '/user/following?per_page=100&page=1'); }
    catch (e) { fail('同步没启动成功'); }
  }

  /* ============================================================
   *  入口 A：用户主页双击用户名就地编辑备注
   * ============================================================ */
  function findUsernameElement() {
    // 当前页用户名（仅真正的个人主页才取路径段，避免把评论/悬浮卡片的链接误绑双击）
    const page = detectPage();
    const login = (page.type === 'profile' && page.user ? page.user : '').toLowerCase();
    // ① 优先匹配历史稳定的 CSS 选择器（兼容新旧版 GitHub 资料页结构）
    const cands = [
      'span.vcard-username',
      '[itemprop="additionalName"]',
      'span.p-nickname',
      'h1 .p-nickname',
      'span.vcard-username.d-inline-block',
      '.js-profile-editable-area .vcard-username'
    ];
    for (let i = 0; i < cands.length; i++) {
      const e = document.querySelector(cands[i]);
      if (e && e.offsetParent !== null) return e;
    }
    // ② 文本回退：在资料页头部 / main 区域里，找文本正好等于 @login / login 的可见叶子元素。
    //    先搜头部（优先级最高，保证绑定到用户实际看到并双击的那个用户名）。
    if (login) {
      const regions = [];
      const h1 = document.querySelector('h1');
      if (h1 && h1.offsetParent !== null) {
        const p = h1.parentElement; // 头部容器：h1 向上两级，覆盖其兄弟的 @login
        regions.push(p && p.parentElement ? p.parentElement : (p || h1));
      }
      const main = document.querySelector('main');
      if (main) regions.push(main);
      for (const region of regions) {
        if (!region) continue;
        const nodes = region.querySelectorAll('span, a, b, strong');
        for (const e of nodes) {
          if (e.children.length > 0) continue; // 仅取叶子文本节点，避免整块误匹配
          const txt = (e.textContent || '').trim().replace(/^@/, '').toLowerCase();
          if (txt === login && e.offsetParent !== null) return e;
        }
      }
    }
    return null;
  }
  function refreshIndicator(el, username) {
    const data = getData();
    const note = data[username] && data[username].note;
    const parent = el.parentNode;
    if (!parent) return;
    const ind = parent.querySelector('.ghn-note-indicator');
    if (note && note.trim()) {
      const ref = document.getElementById('ghn-inline') || el.nextSibling;
      let node = ind;
      if (!node) { node = document.createElement('span'); node.className = 'ghn-note-indicator'; parent.insertBefore(node, ref); }
      // 主页用户名容器字号/字重较大，显式内联尺寸，避免备注名与图标被放大
      node.style.cssText = 'display:inline-block;margin-left:6px;padding:0 6px;background:#ddf4ff;border:1px solid #54aeff;border-radius:9px;font-size:12px;font-weight:400;font-style:normal;line-height:18px;vertical-align:middle;color:#0a3069;';
      node.textContent = '📝 ' + note;
    } else if (ind) { ind.remove(); }
  }
  function openInlineEditor(el, username) {
    if (document.getElementById('ghn-inline')) return;
    const data = getData();
    const note = (data[username] && data[username].note) || '';
    const wrap = document.createElement('span');
    wrap.id = 'ghn-inline';
    wrap.style.cssText = 'display:inline-flex;flex-direction:row;flex-wrap:nowrap;white-space:nowrap;gap:6px;align-items:center;margin-left:8px;vertical-align:middle;';
    const input = document.createElement('input');
    input.type = 'text'; input.value = note; input.placeholder = '写点备注…';
    input.style.cssText = 'font-size:13px;padding:3px 8px;border:1px solid #d0d7de;border-radius:6px;color:#1f2328;background:#fff;min-width:160px;flex:0 1 auto;white-space:nowrap;';
    const ok = document.createElement('button');
    ok.style.cssText = 'cursor:pointer;border:none;background:#4a73d6;color:#fff;border-radius:999px;padding:4px 14px;font-size:13px;font-weight:600;line-height:1;display:inline-flex;align-items:center;gap:6px;height:28px;flex:0 0 auto;white-space:nowrap;';
    ok.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="#fff" aria-hidden="true"><path d="M17 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V7l-4-4zm-5 16c-1.66 0-3-1.34-3-3s1.34-3 3-3 3 1.34 3 3-1.34 3-3 3zm3-10H5V5h10v4z"/></svg> 保存';
    const cancel = document.createElement('button');
    cancel.style.cssText = 'cursor:pointer;border:1px solid #d0d7de;background:#fff;color:#1f2328;border-radius:999px;padding:4px 14px;font-size:13px;font-weight:600;line-height:1;display:inline-flex;align-items:center;gap:6px;height:28px;flex:0 0 auto;white-space:nowrap;';
    cancel.innerHTML = '<span style="font-size:15px;line-height:1;margin-top:-1px;">×</span> 取消';
    wrap.appendChild(input); wrap.appendChild(ok); wrap.appendChild(cancel);
    el.parentNode.insertBefore(wrap, el.nextSibling);
    input.focus(); input.select();
    function cleanup() { try { wrap.remove(); } catch (e) {} }
    function save() {
      const val = input.value.trim();
      try {
        const d = getData();
        if (!d[username]) d[username] = { note: '', status: 'following' };
        d[username].note = val; d[username].keep = true;
        setData(d);
        cleanup(); refreshIndicator(el, username);
        if (panelOpen) { renderContext(); renderList(getSearchValue()); }
      } catch (e) { toast('保存失败', 'error'); }
    }
    ok.addEventListener('click', save);
    cancel.addEventListener('click', cleanup);
    input.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') { ev.preventDefault(); save(); }
      else if (ev.key === 'Escape') { ev.preventDefault(); cleanup(); }
    });
    // 失焦即取消：聚焦后点击其他区域 → 移除输入框、不保存（点「保存/取消」按钮除外）
    wrap.addEventListener('focusout', function (e) {
      const rt = e.relatedTarget;
      if (rt && wrap.contains(rt)) return; // 仍在框内（保存/取消）则不取消
      cleanup();
    });
  }
  function attachProfileEditor() {
    try {
      const page = detectPage();
      // 非个人主页绝不绑定双击：避免点击用户链接触发 GitHub 默认的个人主页跳转
      if (page.type !== 'profile' || !page.user) {
        document.querySelectorAll('[data-ghn-bound]').forEach(function (e) {
          try {
            delete e.dataset.ghnBound;
            if (e.title === '双击编辑备注') e.removeAttribute('title');
            e.style.cursor = '';
          } catch (err) {}
        });
        return;
      }
      const username = page.user;
      const el = findUsernameElement();
      if (!el) return;
      if (el.dataset.ghnBound) { refreshIndicator(el, username); return; }
      el.dataset.ghnBound = '1';
      el.style.cursor = 'pointer';
      el.title = '双击编辑备注';
      el.addEventListener('dblclick', function (e) { e.preventDefault(); openInlineEditor(el, username); });
      refreshIndicator(el, username);
    } catch (e) {}
  }

  /* ============================================================
   *  入口 B：非个人主页的悬浮卡片（hovercard）备注编辑
   *  - 交互改为「单击卡片内 ✎ 编辑按钮」，不再依赖 dblclick，
   *    因此不会触发 GitHub 打开用户个人主页的默认行为。
   *  - 备注读取/保存继续复用 getData / setData；展示统一收敛到悬浮卡片内。
   *  - 通过事件委托 + MutationObserver 扫描，兼容动态加载、重复出现的卡片；
   *    用 data 属性标记，避免重复注入。个人主页与其它页面不受影响。
   * ============================================================ */
  const CARD_USER_SEG = /^(orgs|topics|features|collections|sponsors|settings|notifications|marketplace|explore|login|join|about|pricing|docs|blog|changelog|security|enterprise|apps|events|pages|posts|search)$/i;

  function loginFromAnchor(a) {
    if (!a) return '';
    if (a.closest && a.closest('#ghn-panel')) return '';
    let login = '';
    const hm = (a.getAttribute('href') || '').match(/^\/([^\/?#]+)/);
    if (hm) login = decodeURIComponent(hm[1]);
    if (!login && a.getAttribute('data-hovercard-type') === 'user') {
      const u = a.getAttribute('data-hovercard-url') || a.textContent || '';
      const m = u.match(/([^\/]+)\/?$/);
      if (m) login = m[1];
    }
    return login ? login.replace(/^@/, '').toLowerCase() : '';
  }

  function cardHasLogin(card, login) {
    if (!login) return false;
    const links = card.querySelectorAll('a[href^="/"]');
    for (const a of links) {
      const hm = (a.getAttribute('href') || '').match(/^\/([^\/?#]+)/);
      if (hm && decodeURIComponent(hm[1]).toLowerCase() === login) return true;
    }
    return false;
  }

  function loginFromCard(card, preferred) {
    const u = (card.getAttribute('data-hovercard-url') || '').toLowerCase();
    const m = u.match(/\/users\/([^\/?#]+)/);
    if (m) return decodeURIComponent(m[1]).replace(/^@/, '').toLowerCase();
    if (preferred && cardHasLogin(card, preferred)) return preferred;
    const links = card.querySelectorAll('a[href^="/"]');
    for (const a of links) {
      const hm = (a.getAttribute('href') || '').match(/^\/([^\/?#]+)/);
      if (!hm) continue;
      const seg = decodeURIComponent(hm[1]).replace(/^@/, '').toLowerCase();
      if (seg && !CARD_USER_SEG.test(seg)) return seg;
    }
    return '';
  }

  function isHovercard(el, login) {
    if (!el || !el.isConnected || el.tagName === 'A') return false;
    if (el.hasAttribute && el.hasAttribute('data-hovercard-type')) return false;
    if (el.closest && el.closest('#ghn-panel')) return false;
    if (el.offsetParent === null && el.getAttribute('role') !== 'dialog') return false;
    const cls = (typeof el.className === 'string' ? el.className : '') + ' ' + (el.id || '');
    const url = el.getAttribute('data-hovercard-url') || '';
    // 强信号：js-hovercard-content / hovercard 类名或 /users/.../hovercard 数据属性
    if (/js-hovercard|hovercard/i.test(cls) || /\/users\//i.test(url)) return true;
    // 弱信号：仅当与最近悬停的用户精确匹配时才认作用户卡片，避免污染其它弹层
    if (login && /\bpopover\b/i.test(cls)) return cardHasLogin(el, login);
    return false;
  }

  function renderCardNoteBox(box, login) {
    const rec = getData()[login] || {};
    const note = rec.note || '';
    box.innerHTML = '';
    const label = document.createElement('span');
    label.className = 'ghn-card-note-text';
    label.textContent = note ? '📝 ' + note : '没备注，点这里添加';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ghn-card-edit';
    btn.textContent = '✎ 编辑';
    // 不设置 title：原生 tooltip 会偶发浮在按钮上，造成渲染错乱
    btn.setAttribute('aria-label', '改备注');
    btn.addEventListener('mousedown', function (e) { e.stopPropagation(); });
    btn.addEventListener('click', function (e) {
      e.preventDefault(); e.stopPropagation();
      openCardEditor(box, login);
    });
    box.appendChild(label);
    box.appendChild(btn);
  }

  function injectCardNote(card, login) {
    if (!isHovercard(card, login) || !login) return;
    // 只处理已有备注的用户：不给所有悬浮卡片强加按钮，最大限度不影响原页面交互
    const rec = getData()[login];
    if (!rec || !(rec.note && rec.note.trim())) return;
    let box = card.querySelector('.ghn-card-note');
    if (!box) {
      box = document.createElement('div');
      box.className = 'ghn-card-note';
      const host = card.querySelector('.Popover-message') || card;
      host.appendChild(box);
    }
    if (box.querySelector('.ghn-card-editor')) return; // 编辑中不重建，避免打断输入
    if (box.getAttribute('data-ghn-login') === login && box.querySelector('.ghn-card-edit')) return;
    box.setAttribute('data-ghn-login', login);
    renderCardNoteBox(box, login);
  }

  function openCardEditor(box, login) {
    if (box.querySelector('.ghn-card-editor')) return;
    const cur = ((getData()[login] || {}).note) || '';
    box.innerHTML = '';
    const row = document.createElement('div');
    row.className = 'ghn-card-editor';
    const input = document.createElement('input');
    input.type = 'text'; input.value = cur; input.placeholder = '写点备注…';
    const ok = document.createElement('button');
    ok.type = 'button'; ok.textContent = '保存';
    const cancel = document.createElement('button');
    cancel.type = 'button'; cancel.textContent = '取消';
    row.appendChild(input); row.appendChild(ok); row.appendChild(cancel);
    box.appendChild(row);
    input.focus(); input.select();
    function close() { renderCardNoteBox(box, login); }
    function save() {
      const val = input.value.trim();
      try {
        const d = getData();
        const prev = (d[login] && d[login].note) || '';
        if (val === prev) { close(); return; } // 无实际修改：不写入、不通知
        if (!d[login]) d[login] = { note: '', status: 'following' };
        d[login].note = val; d[login].keep = true;
        setData(d);
        if (panelOpen) { renderContext(); renderList(getSearchValue()); }
        const el = findUsernameElement();
        if (el) refreshIndicator(el, login);
        toast('已保存 @' + login + ' 的备注', 'success');
        close();
      } catch (e) { toast('保存失败', 'error'); }
    }
    ok.addEventListener('click', save);
    cancel.addEventListener('click', close);
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); save(); }
      else if (e.key === 'Escape') { e.preventDefault(); close(); }
    });
    // 卡片内的点击不冒泡给 GitHub，避免关闭卡片或触发链接导航
    row.addEventListener('click', function (e) { e.stopPropagation(); });
    row.addEventListener('mousedown', function (e) { e.stopPropagation(); });
    row.addEventListener('dblclick', function (e) { e.preventDefault(); e.stopPropagation(); });
  }

  let hoverScanTimer = null;
  let lastHoverLogin = '';   // 最近悬停的用户，用于精确关联动态出现的悬浮卡片
  function scheduleHovercardScan() {
    if (hoverScanTimer) clearTimeout(hoverScanTimer);
    hoverScanTimer = setTimeout(function () {
      hoverScanTimer = null;
      // 防御性补注入：即使样式节点被页面脚本移除也保持卡片按钮外观一致
      if (!document.getElementById('ghn-style')) injectStyle();
      // 个人主页沿用原双击逻辑；其它页面只做悬浮卡片按钮注入
      if (detectPage().type === 'profile') return;
      const cards = document.querySelectorAll('.Popover, [data-hovercard-url], .js-hovercard-content, [id*="hovercard" i]');
      cards.forEach(function (card) {
        const login = loginFromCard(card, lastHoverLogin);
        injectCardNote(card, login);
      });
    }, 300);
  }

  /* ============================================================
   *  入口 C：Issue / PR / Discussions 用户名旁的备注标记
   *  - 默认关闭，在面板齿轮菜单中开启；只处理讨论区里的作者名。
   *  - 有备注才显示标记，点击在附近弹出可编辑气泡，不触发用户名跳转。
   *  - 使用事件隔离 + MutationObserver 重扫，兼容 GitHub 动态渲染与单页切换。
   * ============================================================ */
  const AUTHOR_NOTE_BTN = 'ghn-author-note-btn';
  const AUTHOR_SCOPE_SEL = [
    '.timeline-comment-header',
    '.timeline-comment-header-text',
    '.js-comment-header',
    '.js-discussion-comment',
    '[class*="CommentHeader"]',
    '[class*="comment-header"]',
    '[data-testid*="comment-header"]'
  ].join(',');

  function getAuthorNotesEnabled() {
    try { return GM_getValue(KEY_AUTHOR_NOTES, '0') === '1'; } catch (e) { return false; }
  }
  function setAuthorNotesEnabled(on) {
    try { GM_setValue(KEY_AUTHOR_NOTES, on ? '1' : '0'); } catch (e) {}
  }

  // 仅 Issue / PR 详情页与 Discussions 页面；Issue/PR 列表页不处理。
  function isDiscussionArea() {
    try {
      const p = location.pathname;
      if (/^\/[^/]+\/[^/]+\/(issues|pull)\/\d+(?:\/|$)/.test(p)) return true;
      if (/\/discussions(?:\/|$)/i.test(p)) return true;
      return false;
    } catch (e) { return false; }
  }

  // GitHub 的评论头部有多种结构：旧版 timeline-comment-header、讨论区 h2、
  // 以及新版带 *CommentHeader* 类名的 React 组件。统一收集作者链接，并用
  // 「单段路径 + 文本等于用户名 + author/hovercard 标记」过滤掉正文提及与仓库链接。
  // 同一条评论里，头像链接和用户名链接都指向同一个作者：只认带文字的那一个，
  // 否则头像前后会各冒出一个备注按钮。
  function authorCommentScope(anchor) {
    const SEL = '.timeline-comment-header, .js-comment-header, ' +
      '[class*="CommentHeader"], [class*="comment-header"], [data-testid*="comment-header"], ' +
      '.timeline-comment, .js-comment, .js-discussion-comment';
    let el = anchor.parentElement;
    let outer = null;
    for (let i = 0; el && el !== document.body && i < 14; i++) {
      if (el.matches && el.matches(SEL)) outer = el;
      el = el.parentElement;
    }
    return outer || anchor.parentElement || anchor;
  }
  function collectAuthorAnchors() {
    const raw = [];
    const seen = new Set();
    function consider(a) {
      if (!a || seen.has(a)) return;
      if (a.closest && a.closest('#ghn-panel, #ghn-author-popover, .' + AUTHOR_NOTE_BTN)) return;
      const href = a.getAttribute('href') || '';
      const path = href.split(/[?#]/)[0];
      const single = /^\/[^/]+\/?$/.test(path);
      const hover = a.getAttribute('data-hovercard-type') === 'user';
      if (!single && !hover) return;
      const login = loginFromAnchor(a);
      if (!login || CARD_USER_SEG.test(login)) return;
      const text = (a.textContent || '').replace(/\s+/g, ' ').trim().replace(/^@/, '').toLowerCase();
      const cls = typeof a.className === 'string' ? a.className : '';
      const looksAuthor = text === login || /\bauthor\b/.test(cls) || hover;
      if (!looksAuthor) return;
      seen.add(a);
      raw.push({ anchor: a, login: login, hasText: !!text, scope: authorCommentScope(a) });
    }
    document.querySelectorAll(AUTHOR_SCOPE_SEL).forEach(function (scope) {
      if (scope.closest && scope.closest('#ghn-panel, #ghn-author-popover')) return;
      scope.querySelectorAll('a[href^="/"]').forEach(consider);
    });
    // 兼容没有命中已知容器类名的页面结构：a.author 是 GitHub 的作者链接约定。
    document.querySelectorAll('a.author').forEach(consider);

    // 按「评论区 + 用户名」归组：有文字的用户名链接优先，没有文字的（头像）直接让位。
    const groups = new Map();
    raw.forEach(function (item) {
      const key = item.login;
      let byLogin = groups.get(item.scope);
      if (!byLogin) { byLogin = new Map(); groups.set(item.scope, byLogin); }
      const list = byLogin.get(key) || [];
      list.push(item);
      byLogin.set(key, list);
    });
    const out = [];
    raw.forEach(function (item) {
      const list = groups.get(item.scope).get(item.login);
      const texted = list.filter(function (x) { return x.hasText; });
      const keep = texted.length ? texted.indexOf(item) >= 0 : list[0] === item;
      if (keep) out.push({ anchor: item.anchor, login: item.login });
    });
    return out;
  }

  function makeAuthorNoteButton(login, note) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = AUTHOR_NOTE_BTN;
    btn.textContent = '📝 ' + note;
    btn.title = '备注：' + note + '（点击修改）';
    btn.setAttribute('aria-label', '改 @' + login + ' 的备注：' + note);
    btn.addEventListener('mousedown', function (e) { e.stopPropagation(); });
    btn.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    btn.addEventListener('dblclick', function (e) { e.preventDefault(); e.stopPropagation(); });
    btn.addEventListener('click', function (e) {
      e.preventDefault(); e.stopPropagation();
      openAuthorNotePopover(btn, login);
    });
    return btn;
  }

  function removeAuthorNoteButtons() {
    document.querySelectorAll('.' + AUTHOR_NOTE_BTN).forEach(function (b) {
      try { b.remove(); } catch (e) {}
    });
  }

  function scanAuthorNotes() {
    if (!getAuthorNotesEnabled() || !isDiscussionArea()) {
      removeAuthorNoteButtons();
      closeAuthorNotePopover();
      return;
    }
    const data = getData();
    const seen = new Set();
    collectAuthorAnchors().forEach(function (item) {
      const anchor = item.anchor;
      const login = resolveUserKey(item.login);
      const rec = data[login];
      const note = (rec && typeof rec.note === 'string') ? rec.note.trim() : '';
      let btn = anchor.__ghnNoteBtn;
      if (!note) {
        if (btn && btn.isConnected) btn.remove();
        anchor.__ghnNoteBtn = null;
        return;
      }
      if (btn && btn.isConnected && btn.__ghnNote === note && btn.__ghnLogin === login) {
        seen.add(btn);
        return;
      }
      if (btn && btn.isConnected) btn.remove();
      btn = makeAuthorNoteButton(login, note);
      btn.__ghnNote = note;
      btn.__ghnLogin = login;
      anchor.insertAdjacentElement('afterend', btn);
      anchor.__ghnNoteBtn = btn;
      seen.add(btn);
    });
    // 清掉作者行被页面重绘后遗留、或已不在当前讨论区的旧按钮
    document.querySelectorAll('.' + AUTHOR_NOTE_BTN).forEach(function (b) {
      if (!seen.has(b)) { try { b.remove(); } catch (e) {} }
    });
  }

  let authorScanTimer = null;
  function scheduleAuthorNotesScan() {
    if (authorScanTimer) clearTimeout(authorScanTimer);
    authorScanTimer = setTimeout(function () {
      authorScanTimer = null;
      scanAuthorNotes();
    }, 250);
  }

  /* ---------- 作者备注气泡：显示并编辑备注 ---------- */
  let authorPopoverEl = null;
  function closeAuthorNotePopover() {
    if (!authorPopoverEl) return;
    try { authorPopoverEl.remove(); } catch (e) {}
    authorPopoverEl = null;
    document.removeEventListener('click', onAuthorPopoverOutside, true);
    window.removeEventListener('resize', closeAuthorNotePopover);
    window.removeEventListener('scroll', closeAuthorNotePopover, true);
  }
  function onAuthorPopoverOutside(e) {
    if (authorPopoverEl && !authorPopoverEl.contains(e.target)) closeAuthorNotePopover();
  }
  function positionAuthorPopover(btn, pop) {
    const r = btn.getBoundingClientRect();
    const margin = 8;
    const w = pop.offsetWidth || 300;
    const h = pop.offsetHeight || 170;
    let left = Math.min(Math.max(margin, r.left), window.innerWidth - w - margin);
    let top = r.bottom + 6;
    if (top + h > window.innerHeight - margin) top = Math.max(margin, r.top - h - 6);
    pop.style.left = left + 'px';
    pop.style.top = top + 'px';
  }
  function openAuthorNotePopover(btn, login) {
    closeAuthorNotePopover();
    login = resolveUserKey(login);
    const rec = getData()[login] || {};
    const note = rec.note || '';
    const pop = document.createElement('div');
    pop.id = 'ghn-author-popover';
    pop.className = 'ghn-author-popover';

    const title = document.createElement('div');
    title.className = 'ghn-ap-title';
    const name = document.createElement('span');
    name.textContent = '@' + login;
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'ghn-ap-close';
    close.setAttribute('aria-label', '关闭');
    close.textContent = '✕';
    title.appendChild(name); title.appendChild(close);

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'ghn-ap-input';
    input.value = note;
    input.placeholder = '写点备注…';
    input.maxLength = 200;

    const actions = document.createElement('div');
    actions.className = 'ghn-ap-actions';
    const clear = document.createElement('button');
    clear.type = 'button'; clear.className = 'ghn-ap-clear'; clear.textContent = '清除备注';
    const cancel = document.createElement('button');
    cancel.type = 'button'; cancel.className = 'ghn-ap-cancel'; cancel.textContent = '取消';
    const save = document.createElement('button');
    save.type = 'button'; save.className = 'ghn-ap-save'; save.textContent = '保存';
    if (!note) clear.style.display = 'none';
    actions.appendChild(clear); actions.appendChild(cancel); actions.appendChild(save);

    pop.appendChild(title); pop.appendChild(input); pop.appendChild(actions);
    document.body.appendChild(pop);
    authorPopoverEl = pop;
    positionAuthorPopover(btn, pop);

    function commit(val) {
      try {
        const d = getData();
        if (!d[login]) d[login] = { note: '', status: 'following' };
        d[login].note = val;
        d[login].keep = true;
        setData(d);
        if (panelOpen) { renderContext(); renderList(getSearchValue()); }
        toast(val ? '已保存 @' + login + ' 的备注' : '已清除 @' + login + ' 的备注', val ? 'success' : 'info');
        closeAuthorNotePopover();
        scanAuthorNotes();
      } catch (e) { toast('保存失败', 'error'); }
    }
    function doSave() { commit(input.value.trim()); }

    save.addEventListener('click', doSave);
    clear.addEventListener('click', function () { input.value = ''; commit(''); });
    cancel.addEventListener('click', closeAuthorNotePopover);
    close.addEventListener('click', closeAuthorNotePopover);
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); doSave(); }
      else if (e.key === 'Escape') { e.preventDefault(); closeAuthorNotePopover(); }
    });
    // 气泡内的点击/按键不冒泡给 GitHub，避免关闭卡片或触发页面快捷键
    ['click', 'mousedown', 'pointerdown', 'dblclick', 'keydown'].forEach(function (ev) {
      pop.addEventListener(ev, function (e) { e.stopPropagation(); });
    });

    setTimeout(function () {
      if (!authorPopoverEl) return;
      document.addEventListener('click', onAuthorPopoverOutside, true);
      window.addEventListener('resize', closeAuthorNotePopover);
      window.addEventListener('scroll', closeAuthorNotePopover, true);
      try { input.focus(); input.select(); } catch (e) {}
    }, 0);
  }

  function renderAuthorNotesToggle(panel) {
    const btn = (panel || document).querySelector('#ghn-toggle-author-notes');
    if (!btn) return;
    const on = getAuthorNotesEnabled();
    btn.textContent = '备注按钮：' + (on ? '开' : '关');
    btn.classList.toggle('on', on);
    btn.classList.toggle('off', !on);
  }
  function toggleAuthorNotes() {
    const on = !getAuthorNotesEnabled();
    setAuthorNotesEnabled(on);
    renderAuthorNotesToggle(document.getElementById('ghn-panel'));
    if (on) scheduleAuthorNotesScan();
    else { removeAuthorNoteButtons(); closeAuthorNotePopover(); }
  }

  /* ============================================================
   *  统一面板（无页面浮标，仅由油猴菜单唤起）
   * ============================================================ */
  let panelBuilt = false;
  let panelOpen = false;
  let panelPinned = false; // 置顶状态：悬浮常驻，Esc/点击外部不关闭
  let ctxProfileKey = null; // 场景区上次按「当前页面」渲染的标识，供观察器判断是否需要重建
  let panelEl = null;       // 面板 DOM 引用，用于路由切换后若被移出文档则重新挂回（保持置顶与尺寸）
  let syncInFlight = false; // 同步进行中：仅内存里的瞬时状态，绝不写入存储，避免下次打开时残留「同步中…」

  // 置顶状态：悬浮常驻，Esc/点击外部不关闭；状态持久化，跨页面跳转保持置顶
  function setPinned(on) {
    panelPinned = on;
    const panel = document.getElementById('ghn-panel');
    const btn = document.getElementById('ghn-pin');
    if (panel && btn) {
      if (on) { panel.classList.add('ghn-pinned'); btn.textContent = '取消置顶'; btn.classList.add('active'); }
      else { panel.classList.remove('ghn-pinned'); btn.textContent = '置顶'; btn.classList.remove('active'); }
    }
    try { GM_setValue(KEY_PIN, on ? '1' : '0'); } catch (e) {}
  }
  function togglePin() { setPinned(!panelPinned); }

  /* ---------- 二级设置菜单（齿轮）：收纳导入 / 导出 / 选项 ----------
   * 菜单挂在 #ghn-panel 根节点上并用 position:fixed 定位，避免被面板内容区的
   * overflow:auto 裁剪；位置按齿轮按钮实时计算，页面滚动、缩放、拖动时自动收起。
   */
  let settingsMenuOpen = false;
  function getSettingsMenu() { return document.getElementById('ghn-settings-menu'); }
  function closeSettingsMenu() {
    const menu = getSettingsMenu();
    const gear = document.getElementById('ghn-settings');
    if (menu) menu.hidden = true;
    if (gear) { gear.classList.remove('active'); gear.setAttribute('aria-expanded', 'false'); }
    if (!settingsMenuOpen) return;
    settingsMenuOpen = false;
    window.removeEventListener('scroll', closeSettingsMenu, true);
    window.removeEventListener('resize', closeSettingsMenu);
  }
  function openSettingsMenu() {
    const menu = getSettingsMenu();
    const gear = document.getElementById('ghn-settings');
    if (!menu || !gear) return;
    menu.hidden = false;
    gear.classList.add('active');
    gear.setAttribute('aria-expanded', 'true');
    // 优先与齿轮右对齐，放不下时向左收进视口；下方空间不足则改到齿轮上方
    const r = gear.getBoundingClientRect();
    const mw = menu.offsetWidth || 220;
    const mh = menu.offsetHeight || 260;
    const left = Math.min(Math.max(8, r.right - mw), window.innerWidth - mw - 8);
    let top = r.bottom + 6;
    if (top + mh > window.innerHeight - 8) top = Math.max(8, r.top - mh - 6);
    menu.style.left = left + 'px';
    menu.style.top = top + 'px';
    settingsMenuOpen = true;
    window.addEventListener('scroll', closeSettingsMenu, true);
    window.addEventListener('resize', closeSettingsMenu);
  }
  function toggleSettingsMenu() {
    if (settingsMenuOpen) closeSettingsMenu(); else openSettingsMenu();
  }

  // 面板位置/尺寸持久化（跨页面跳转后恢复置顶面板的大小与位置）
  function saveGeom(modal) {
    try {
      const r = modal.getBoundingClientRect();
      GM_setValue(KEY_GEOM, JSON.stringify({
        left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px'
      }));
    } catch (e) {}
  }
  function restoreGeom() {
    const panel = document.getElementById('ghn-panel');
    if (!panel) return;
    const modal = panel.querySelector('.ghn-modal');
    if (!modal) return;
    const g = GM_getValue(KEY_GEOM, '');
    if (!g) return;
    try {
      const o = JSON.parse(g);
      if (o.left != null) modal.style.left = o.left;
      if (o.top != null) modal.style.top = o.top;
      if (o.width != null) modal.style.width = o.width;
      if (o.height != null) modal.style.height = o.height;
      modal.style.transform = 'none';
    } catch (e) {}
  }

  // 拖动：在面板任意「非交互控件」区域按住即可移动（标题栏、状态区、空白区均可），
  // 点击按钮 / 链接 / 输入框 / 缩放手柄等交互元素不会触发拖动。
  function makeDraggable(panel) {
    const modal = panel.querySelector('.ghn-modal');
    if (!modal) return;
    const KEEP = 32; // 四方向统一保留在视口内的像素，确保始终可拖回
    let dragging = false, sx = 0, sy = 0, ox = 0, oy = 0;
    function onDown(e) {
      if (e.button !== 0) return; // 仅鼠标左键
      // 排除交互控件与缩放手柄：避免点击按钮/输入/链接/拖拽边角时误触发
      if (e.target.closest('button, a[href], input, textarea, select, label, .ghn-handle')) return;
      closeSettingsMenu();
      dragging = true;
      const rect = modal.getBoundingClientRect();
      modal.style.left = rect.left + 'px';
      modal.style.top = rect.top + 'px';
      modal.style.transform = 'none';
      sx = e.clientX; sy = e.clientY; ox = rect.left; oy = rect.top;
      document.body.classList.add('ghn-dragging');
      e.preventDefault();
    }
    function onMove(e) {
      if (!dragging) return;
      const mw = modal.offsetWidth || 300, mh = modal.offsetHeight || 200;
      const vw = window.innerWidth, vh = window.innerHeight;
      let nx = ox + (e.clientX - sx);
      let ny = oy + (e.clientY - sy);
      // 允许部分拖出视口；但四方向均保留 KEEP 像素，避免被完全拖出后无法拖回
      nx = Math.max(-mw + KEEP, Math.min(nx, vw - KEEP));
      ny = Math.max(-mh + KEEP, Math.min(ny, vh - KEEP));
      modal.style.left = nx + 'px';
      modal.style.top = ny + 'px';
    }
    function onUp() {
      if (!dragging) return;
      dragging = false;
      document.body.classList.remove('ghn-dragging');
      saveGeom(modal);
    }
    modal.addEventListener('pointerdown', onDown);
    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', onUp);
    document.addEventListener('pointercancel', onUp);
    window.addEventListener('blur', onUp);
  }

  // 缩放：面板四边与四角各一个手柄，悬停即显示，拖动可改变尺寸。
  // 命中判定交给浏览器原生 hit-test（手柄本身是有厚度的实体元素），
  // 因此不存在阈值 off-by-one，也不会漏掉 0 或最大值处的边界。
  function makeResizable(panel) {
    const modal = panel.querySelector('.ghn-modal');
    if (!modal) return;

    const MARGIN = 32, MIN_W = 360, MIN_H = 220;
    let dir = null, pid = null, hEl = null;
    let startX = 0, startY = 0, sL = 0, sT = 0, sW = 0, sH = 0;

    // 统一夹取：优先保证最小值与左/上边距；hi<lo 时取 lo，避免区间倒置导致跳动
    function clamp(v, lo, hi) { return Math.max(lo, Math.min(v, Math.max(lo, hi))); }

    panel.querySelectorAll('.ghn-handle').forEach(function (h) {
      h.addEventListener('pointerdown', function (e) {
        if (e.button !== 0) return;
        dir = h.getAttribute('data-dir');
        pid = e.pointerId; hEl = h;
        const r = modal.getBoundingClientRect();
        // 切换为绝对定位并固化尺寸，避免拖动/缩放时位置跳动
        modal.style.left = r.left + 'px';
        modal.style.top = r.top + 'px';
        modal.style.width = r.width + 'px';
        modal.style.height = r.height + 'px';
        modal.style.transform = 'none';
        sL = r.left; sT = r.top; sW = r.width; sH = r.height;
        startX = e.clientX; startY = e.clientY;
        h.classList.add('ghn-active'); // 拖动期间保持可见
        try { hEl.setPointerCapture(pid); } catch (err) {}
        e.preventDefault();
        e.stopPropagation(); // 不触发标题栏拖动
      });
      h.addEventListener('pointerenter', function () { h.classList.add('ghn-active'); });
      h.addEventListener('pointerleave', function () { if (!dir) h.classList.remove('ghn-active'); });
    });

    document.addEventListener('pointermove', function (e) {
      if (!dir || e.pointerId !== pid) return;
      if (e.buttons === 0) { stopResize(); return; } // 指针已在窗口外松开
      const vw = window.innerWidth, vh = window.innerHeight;
      // 可用空间 = 视口 - 四边 32px 边距；极窄视口下缩小最小尺寸，保证双约束可满足
      const minW = Math.min(MIN_W, Math.max(200, vw - 2 * MARGIN));
      const minH = Math.min(MIN_H, Math.max(160, vh - 2 * MARGIN));
      const dx = e.clientX - startX, dy = e.clientY - startY;
      const right = sL + sW, bottom = sT + sH;

      let L = sL, T = sT, W = sW, H = sH;
      if (dir.indexOf('e') >= 0) W = clamp(sW + dx, minW, vw - MARGIN - L);
      if (dir.indexOf('s') >= 0) H = clamp(sH + dy, minH, vh - MARGIN - T);
      if (dir.indexOf('w') >= 0) { L = clamp(sL + dx, MARGIN, right - minW); W = right - L; }
      if (dir.indexOf('n') >= 0) { T = clamp(sT + dy, MARGIN, bottom - minH); H = bottom - T; }

      W = Math.max(W, minW); H = Math.max(H, minH);
      // 兜底夹取：四条边始终在视口内保留 32px
      L = clamp(L, MARGIN, Math.max(MARGIN, vw - MARGIN - W));
      T = clamp(T, MARGIN, Math.max(MARGIN, vh - MARGIN - H));

      modal.style.left = L + 'px';
      modal.style.top = T + 'px';
      modal.style.width = W + 'px';
      modal.style.height = H + 'px';
    });

    function stopResize() {
      if (hEl && pid !== null) { try { hEl.releasePointerCapture(pid); } catch (e) {} }
      panel.querySelectorAll('.ghn-handle').forEach(function (h) { h.classList.remove('ghn-active'); });
      dir = null; pid = null; hEl = null;
      saveGeom(modal);
    }
    document.addEventListener('pointerup', stopResize);
    document.addEventListener('pointercancel', stopResize);
    window.addEventListener('blur', stopResize);
  }

  // 滚动穿透防护：在面板内滚动到边界后，滚动不再继续传递给背后的页面。
  // ① 首选标准属性 overscroll-behavior:contain（Chrome / Firefox / Edge / Safari 16+）；
  // ② JS 兜底：滚轮与触摸滑动在边界处主动 preventDefault，兼容旧版 Safari / iOS；
  // ③ 监听只挂在面板内部，页面其他区域滚动完全不受影响。
  function preventScrollChaining(panel) {
    const modal = panel.querySelector('.ghn-modal');
    const overlay = panel.querySelector('.ghn-overlay');
    if (!modal) return;

    // 从事件目标向上收集所有可滚动祖先（支持面板内的嵌套滚动区，如用户列表）
    function scrollables(target) {
      const arr = [];
      let el = target;
      while (el && el !== document.body && el !== document.documentElement) {
        if (el.nodeType === 1) {
          const st = window.getComputedStyle(el);
          const oy = st.overflowY, ox = st.overflowX;
          const canY = (oy === 'auto' || oy === 'scroll') && (el.scrollHeight - el.clientHeight > 1);
          const canX = (ox === 'auto' || ox === 'scroll') && (el.scrollWidth - el.clientWidth > 1);
          if (canY || canX) arr.push({ el: el, canY: canY, canX: canX });
        }
        el = el.parentNode;
      }
      return arr;
    }

    // 判断某容器在给定方向上是否还能继续滚动（1px 容差，避免小数误差）
    function canScroll(s, dx, dy) {
      const el = s.el;
      if (dy > 0 && s.canY && el.scrollTop + el.clientHeight < el.scrollHeight - 1) return true;
      if (dy < 0 && s.canY && el.scrollTop > 0) return true;
      if (dx > 0 && s.canX && el.scrollLeft + el.clientWidth < el.scrollWidth - 1) return true;
      if (dx < 0 && s.canX && el.scrollLeft > 0) return true;
      return false;
    }

    // 链路上的任一容器还能「吃下」这次滚动就放行；否则截断，阻止穿透到页面
    function guard(dx, dy, target) {
      const list = scrollables(target);
      for (let i = 0; i < list.length; i++) { if (canScroll(list[i], dx, dy)) return false; }
      // 指针不在任何滚动区内：置顶态下放行（页面应可正常滚动），模态态下截断
      return !panelPinned;
    }

    function onWheel(e) {
      if (guard(e.deltaX, e.deltaY, e.target)) e.preventDefault();
    }

    let lastY = 0, lastX = 0;
    function onTouchStart(e) {
      if (e.touches && e.touches.length) { lastY = e.touches[0].clientY; lastX = e.touches[0].clientX; }
    }
    function onTouchMove(e) {
      if (!e.touches || !e.touches.length) return;
      const y = e.touches[0].clientY, x = e.touches[0].clientX;
      const dy = lastY - y, dx = lastX - x;   // dy>0：手指向上滑，内容向下滚
      lastY = y; lastX = x;
      if (guard(dx, dy, e.target) && e.cancelable) e.preventDefault();
    }

    // passive:false 必须显式声明，否则无法 preventDefault（触摸滑动尤其关键）
    modal.addEventListener('wheel', onWheel, { passive: false });
    modal.addEventListener('touchstart', onTouchStart, { passive: true });
    modal.addEventListener('touchmove', onTouchMove, { passive: false });
    if (overlay) {
      overlay.addEventListener('wheel', onWheel, { passive: false });
      overlay.addEventListener('touchmove', onTouchMove, { passive: false });
    }
  }

  function getSearchValue() {
    const i = document.getElementById('ghn-search-input');
    return i ? i.value : '';
  }

  function injectStyle() {
    if (document.getElementById('ghn-style')) return;
    const css = [
      '#ghn-panel.ghn-hidden{display:none!important;}',
      '#ghn-panel .ghn-overlay{position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:99990;overscroll-behavior:contain;}',
      '#ghn-panel .ghn-modal{position:fixed;top:max(32px,5vh);left:50%;transform:translateX(-50%);width:min(780px,calc(100vw - 64px));max-height:calc(100vh - 64px);overflow:visible;background:none;border:none;box-shadow:none;padding:0;color:#1f2328;z-index:99991;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif;box-sizing:border-box;-webkit-user-drag:none;}',
      '#ghn-panel .ghn-window{position:relative;z-index:1;width:100%;height:100%;max-height:calc(100vh - 64px);overflow:auto;overscroll-behavior:contain;background:#fff;color:#1f2328;border:1px solid #d0d7de;border-radius:12px;box-shadow:0 10px 40px rgba(0,0,0,.28);padding:18px;box-sizing:border-box;}',
      // ① 光标：可拖动容器「及其所有子元素」统一显示四向箭头。
      //    用 !important 是必要的——否则内部子元素（h2/span/div/ul…）继承到的
      //    站点默认样式或更高特异性选择器会把光标改回 default。
      '#ghn-panel .ghn-modal,#ghn-panel .ghn-modal *{cursor:move!important;}',
      // ② 交互控件例外：特异性更高 + !important，保证按钮/链接/输入框保留原生光标
      '#ghn-panel .ghn-modal button,#ghn-panel .ghn-modal a[href],#ghn-panel .ghn-modal select,#ghn-panel .ghn-modal label{cursor:pointer!important;}',
      '#ghn-panel .ghn-modal input:not([type=button]):not([type=submit]):not([type=reset]),#ghn-panel .ghn-modal textarea{cursor:text!important;}',
      // 拖动进行中：指针移出面板也保持四向箭头，并禁止选中文本
      'body.ghn-dragging,body.ghn-dragging *{cursor:move!important;}',
      'body.ghn-dragging{user-select:none!important;-webkit-user-select:none!important;}',
      // ③ 缩放手柄：4 条边 + 4 个角，挂在 overflow:visible 的外层，不会被裁剪。
      //    手柄彻底隐形（无背景、无文字色、无边框、无阴影），仅作为「热区」存在——
      //    鼠标移到边缘时只切换光标样式（ns-resize / ew-resize / nwse-resize / nesw-resize），
      //    不产生任何可见色块或视觉干扰。
      //    注意：用 opacity:0 而非 display:none / visibility:hidden，
      //    后者会让元素彻底失去命中能力，导致手柄无法被鼠标触发。
      '#ghn-panel .ghn-handle{position:absolute;z-index:6;opacity:0;background:transparent;color:transparent;border:none;box-shadow:none;outline:none;display:flex;align-items:center;justify-content:center;font-size:0;line-height:1;pointer-events:auto;touch-action:none;}',
      '#ghn-panel .ghn-h-n{top:-6px;left:18px;right:18px;height:12px;cursor:ns-resize!important;}',
      '#ghn-panel .ghn-h-s{bottom:-6px;left:18px;right:18px;height:12px;cursor:ns-resize!important;}',
      '#ghn-panel .ghn-h-w{left:-6px;top:18px;bottom:18px;width:12px;cursor:ew-resize!important;}',
      '#ghn-panel .ghn-h-e{right:-6px;top:18px;bottom:18px;width:12px;cursor:ew-resize!important;}',
      '#ghn-panel .ghn-h-nw{top:-6px;left:-6px;width:18px;height:18px;cursor:nwse-resize!important;}',
      '#ghn-panel .ghn-h-ne{top:-6px;right:-6px;width:18px;height:18px;cursor:nesw-resize!important;}',
      '#ghn-panel .ghn-h-sw{bottom:-6px;left:-6px;width:18px;height:18px;cursor:nesw-resize!important;}',
      '#ghn-panel .ghn-h-se{bottom:-6px;right:-6px;width:18px;height:18px;cursor:nwse-resize!important;}',
      '#ghn-panel *{box-sizing:border-box;}',
      '#ghn-panel h2{margin:0;font-size:18px;}',
      '#ghn-panel .ghn-header{display:flex;justify-content:flex-start;align-items:center;gap:8px;margin-bottom:12px;cursor:move;user-select:none;-webkit-user-select:none;-webkit-user-drag:none;touch-action:none;}',
      '#ghn-panel .ghn-head-actions{display:flex;gap:6px;align-items:center;margin-left:auto;}',
      '#ghn-panel .ghn-header #ghn-sync{flex:0 0 auto;cursor:pointer;border:1px solid #0969da;background:#0969da;color:#fff;border-radius:6px;padding:4px 10px;font-size:12px;font-weight:600;line-height:1.2;white-space:nowrap;}',
      '#ghn-panel .ghn-pin{cursor:pointer;border:1px solid #d0d7de;background:#f6f8fa;border-radius:6px;padding:3px 10px;font-size:13px;color:#1f2328;}',
      '#ghn-panel .ghn-pin.active{border-color:#0969da;background:#ddf4ff;color:#0969da;font-weight:600;}',
      '#ghn-panel.ghn-pinned .ghn-overlay{display:none;}',
      '#ghn-panel .ghn-close{cursor:pointer;border:1px solid #d0d7de;background:#f6f8fa;border-radius:6px;width:30px;height:30px;font-size:15px;}',
      // 齿轮：设置入口（置顶与叉号之间），展开二级菜单
      '#ghn-panel .ghn-gear{cursor:pointer;border:1px solid #d0d7de;background:#f6f8fa;border-radius:6px;width:30px;height:30px;padding:0;font-size:15px;line-height:1;color:#1f2328;display:flex;align-items:center;justify-content:center;}',
      '#ghn-panel .ghn-gear:hover{background:#eaeef2;}',
      '#ghn-panel .ghn-gear svg{width:16px;height:16px;display:block;pointer-events:none;}',
      '#ghn-panel .ghn-gear.active{border-color:#0969da;background:#ddf4ff;color:#0969da;}',
      // 二级菜单：固定定位挂在面板根节点，不受内容区 overflow 裁剪
      '#ghn-settings-menu{position:fixed;z-index:99999;width:220px;background:#fff;border:1px solid #d0d7de;border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.18);padding:6px;box-sizing:border-box;color:#1f2328;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif;font-size:13px;animation:ghn-fade-in .12s ease-out;}',
      '#ghn-settings-menu[hidden]{display:none!important;}',
      '#ghn-settings-menu .ghn-set-group{padding:4px 0;}',
      '#ghn-settings-menu .ghn-set-group + .ghn-set-group{border-top:1px solid #eaeef2;}',
      '#ghn-settings-menu .ghn-set-title{padding:4px 8px 2px;font-size:12px;color:#8c959f;}',
      '#ghn-settings-menu button{display:block;width:100%;text-align:left;cursor:pointer;border:none;border-radius:6px;padding:6px 8px;font-size:13px;line-height:20px;background:none;color:#1f2328;font-family:inherit;}',
      '#ghn-settings-menu button:hover{background:#f6f8fa;}',
      '#ghn-settings-menu button.ghn-toggle{border:1px solid transparent;padding:6px 8px;font-weight:600;background:none;}',
      '#ghn-settings-menu button.ghn-toggle:hover{background:#f6f8fa;}',
      '#ghn-settings-menu button.ghn-toggle.on{color:#1a7f37;border-color:transparent;background:none;}',
      '#ghn-settings-menu button.ghn-toggle.off{color:#cf222e;border-color:transparent;background:none;}',
      // 开关行也跟随菜单的悬停底色：上面的 .on / .off 规则会覆盖通用 :hover，这里补回
      '#ghn-settings-menu button.ghn-toggle.on:hover,#ghn-settings-menu button.ghn-toggle.off:hover{background:#f6f8fa;}',
      // 智能状态区
      '#ghn-panel .ghn-context{background:#f6f8fa;border:1px solid #d0d7de;border-radius:8px;padding:10px 12px;font-size:13px;margin-bottom:10px;}',
      '#ghn-panel .ghn-status-line{color:#1f2328;}',
      '#ghn-panel .ghn-status-line .ok{color:#1a7f37;font-weight:600;}',
      '#ghn-panel .ghn-status-line .warn{color:#9a6700;font-weight:600;}',
      // 同步进度内联在 Token 行：小圆环 + 文字，只改变文字内容，不新增行，因此面板高度不跳动
      '#ghn-panel .ghn-status-line .ghn-syncing{color:#0969da;font-weight:600;white-space:nowrap;}',
      '#ghn-panel .ghn-status-line .ghn-syncing::before{content:"";display:inline-block;width:9px;height:9px;margin-right:4px;border:2px solid rgba(9,105,218,.3);border-top-color:#0969da;border-radius:50%;vertical-align:-1px;animation:ghn-spin .7s linear infinite;}',
      '@keyframes ghn-spin{to{transform:rotate(360deg);}}',
      '@keyframes ghn-fade-in{from{opacity:0;transform:translateY(-2px);}to{opacity:1;transform:none;}}',
      '#ghn-panel .ghn-result{margin-top:4px;color:#57606a;}',
      // 失败/未配置等真实提示仍单独占一行，但淡入出现，避免硬生生撑开
      '#ghn-panel .ghn-result-extra{margin-top:2px;font-size:12px;color:#8c959f;animation:ghn-fade-in .18s ease-out;}',
      '#ghn-panel .ghn-page-hint{margin-top:8px;padding-top:8px;border-top:1px dashed #d0d7de;display:flex;flex-wrap:wrap;gap:6px;align-items:center;}',
      '#ghn-panel .ghn-page-hint b{color:#0969da;}',
      // Token 区
      '#ghn-panel .ghn-tokenbox{background:#fff;border:1px solid #d0d7de;border-radius:8px;padding:10px 12px;font-size:13px;margin-bottom:10px;}',
      '#ghn-panel .ghn-token-empty input,#ghn-panel .ghn-page-hint input,#ghn-panel .ghn-inline-input{padding:4px 8px;border:1px solid #d0d7de;border-radius:6px;font-size:13px;}',
      // Token 输入框不使用 type=password，避免 Edge 凭据管理器自动填充 GitHub 页面上的文本输入框；
      // 用 Chromium 支持的 -webkit-text-security 做视觉遮罩，兼顾遮蔽与隔离。
      '#ghn-panel .ghn-token-input{-webkit-text-security:disc;text-security:disc;}',
      '#ghn-panel .mask{letter-spacing:2px;color:#57606a;}',
      // 操作区
      '#ghn-panel .ghn-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:10px;}',
      '#ghn-panel .ghn-actions button{cursor:pointer;border:1px solid #d0d7de;background:#f6f8fa;border-radius:6px;padding:6px 12px;font-size:13px;}',
      '#ghn-panel .ghn-actions button.primary{border-color:#0969da;background:#0969da;color:#fff;}',
      '#ghn-panel .ghn-actions button.ghn-bak{border-color:#0969da;background:#0969da;color:#fff;}',
      '#ghn-panel .ghn-sep{width:1px;height:20px;background:#d0d7de;margin:0 2px;}',
      '#ghn-panel .ghn-link{cursor:pointer;border:none;background:none;color:#0969da;text-decoration:underline;font-size:13px;padding:2px 4px;}',
      // 引导 / 列表
      '#ghn-panel .ghn-guide{display:none;padding:10px 12px;background:#fff8c5;border:1px solid #d4a72c;border-radius:8px;font-size:13px;margin-bottom:10px;}',
      '#ghn-panel .ghn-search{margin-bottom:10px;}',
      '#ghn-panel .ghn-search input{width:100%;padding:8px 10px;border:1px solid #d0d7de;border-radius:8px;font-size:14px;}',
      '#ghn-panel .ghn-list{max-height:46vh;overflow:auto;overscroll-behavior:contain;border:1px solid #d0d7de;border-radius:8px;}',
      '#ghn-panel .ghn-row{display:flex;align-items:center;gap:10px;padding:8px 12px;border-bottom:1px solid #eaeef2;}',
      '#ghn-panel .ghn-row:last-child{border-bottom:none;}',
      '#ghn-panel .ghn-user{width:180px;flex:0 0 auto;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
      '#ghn-panel .ghn-note{flex:1 1 auto;color:#57606a;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:0;margin:0;text-indent:0;}',
      '#ghn-panel .ghn-note-text{display:inline;vertical-align:middle;padding:0;margin:0;text-indent:0;}',
      // 编辑态：输入框与「保存 / 取消」始终同一水平线，窄宽度下也不换行堆叠
      '#ghn-panel .ghn-note.ghn-editing{display:flex;flex-direction:row;flex-wrap:nowrap;align-items:center;gap:6px;}',
      '#ghn-panel .ghn-note.ghn-editing .ghn-inline-input{min-width:0;flex:1 1 auto;}',
      '#ghn-panel .ghn-note.ghn-editing button{flex:0 0 auto;white-space:nowrap;}',
      '#ghn-panel .ghn-actions-row{flex:0 0 auto;display:flex;gap:6px;}',
      '#ghn-panel .ghn-actions-row button{cursor:pointer;border:1px solid #d0d7de;background:#f6f8fa;border-radius:6px;padding:3px 9px;font-size:12px;}',
      '#ghn-panel .ghn-badge{display:inline-block;margin-left:6px;padding:1px 7px;font-size:11px;color:#9a6700;background:#fff8c5;border:1px solid #d4a72c;border-radius:10px;font-weight:400;}',
      '#ghn-panel .ghn-muted{color:#8c959f;font-style:italic;}',
      // 占位行放宽裁剪区：全角左括号「（」向左的字面留白不再被 overflow:hidden 切掉，
      // 整段「（无备注）」完整显示；负边距仍保持占位文本与备注名左边缘对齐。
      '#ghn-panel .ghn-note.ghn-no-note{overflow:visible;text-overflow:clip;}',
      '#ghn-panel .ghn-note-text.ghn-muted{margin-left:-0.85em;}',
      '#ghn-panel .ghn-mini-ok{cursor:pointer;border:none;background:#4a73d6;color:#fff;border-radius:999px;padding:3px 12px;font-size:12px;font-weight:600;line-height:1;display:inline-flex;align-items:center;gap:5px;height:26px;}',
      '#ghn-panel .ghn-mini-cancel{cursor:pointer;border:1px solid #d0d7de;background:#fff;color:#1f2328;border-radius:999px;padding:3px 12px;font-size:12px;font-weight:600;line-height:1;display:inline-flex;align-items:center;gap:5px;height:26px;}',
      '#ghn-panel .ghn-empty{padding:24px;text-align:center;color:#8c959f;}',
      // 用户名链接（点击跳转个人首页，新标签页打开，避免当前页面导航导致面板消失）
      '#ghn-panel .ghn-user a{color:#0969da;text-decoration:none;}',
      '#ghn-panel .ghn-user a:hover{text-decoration:underline;}',
      // 确认弹窗开关按钮
      '#ghn-panel .ghn-toggle{cursor:pointer;border:1px solid #d0d7de;background:#f6f8fa;border-radius:6px;padding:6px 12px;font-size:13px;}',
      '#ghn-panel .ghn-toggle.off{border-color:#cf222e;color:#cf222e;background:#fff5f5;font-weight:600;}',
      '#ghn-panel .ghn-toggle.on{border-color:#2da44e;color:#2da44e;background:#f3fbf5;font-weight:600;}',
      // 自定义确认弹窗（替代浏览器原生 confirm，置于面板之上）
      '#ghn-confirm{position:fixed;inset:0;z-index:100000;display:flex;align-items:center;justify-content:center;background:rgba(27,31,36,.5);}',
      '#ghn-confirm .box{background:#fff;color:#1f2328;width:min(360px,90vw);border-radius:12px;padding:20px;box-shadow:0 12px 48px rgba(0,0,0,.35);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif;}',
      '#ghn-confirm .msg{font-size:14px;line-height:1.5;margin-bottom:16px;word-break:break-all;}',
      '#ghn-confirm .btns{display:flex;justify-content:flex-end;gap:8px;}',
      '#ghn-confirm button{cursor:pointer;border:1px solid #d0d7de;background:#f6f8fa;border-radius:6px;padding:6px 16px;font-size:13px;}',
      '#ghn-confirm button.yes{border-color:#cf222e;background:#cf222e;color:#fff;font-weight:600;}',
      // toast
      '#ghn-toast .ghn-toast-item{padding:8px 14px;border-radius:8px;font-size:13px;color:#fff;box-shadow:0 4px 14px rgba(0,0,0,.2);opacity:1;transition:opacity .3s;max-width:80vw;}',
      '#ghn-toast .ghn-toast-item.info{background:#0969da;}',
      '#ghn-toast .ghn-toast-item.success{background:#2da44e;}',
      '#ghn-toast .ghn-toast-item.warn{background:#bf8700;}',
      '#ghn-toast .ghn-toast-item.error{background:#cf222e;}',
      // 行内备注指示（个人页）
      '.ghn-note-indicator{margin-left:6px;padding:0 6px;background:#ddf4ff;border:1px solid #54aeff;border-radius:9px;font-size:11px;line-height:18px;color:#0a3069;}',
      // 悬浮卡片内备注编辑条（非个人页）：与 GitHub 原生样式隔离，单击按钮不触发跳转
      '.ghn-card-note{display:flex;align-items:center;gap:8px;margin:8px 0;padding:6px 8px;background:#f6f8fa;border:1px solid #d0d7de;border-radius:6px;font-size:12px;line-height:18px;color:#1f2328;box-sizing:border-box;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif;}',
      '.ghn-card-note-text{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
      '.ghn-card-edit{cursor:pointer;flex:0 0 auto;border:1px solid #d0d7de;background:#fff;color:#0969da;border-radius:999px;padding:2px 10px;font-size:12px;line-height:18px;white-space:nowrap;}',
      '.ghn-card-edit:hover{background:#ddf4ff;border-color:#54aeff;}',
      '.ghn-card-editor{display:flex;align-items:center;gap:6px;width:100%;flex-wrap:nowrap;}',
      '.ghn-card-editor input{flex:1 1 auto;min-width:0;padding:3px 6px;border:1px solid #d0d7de;border-radius:6px;font-size:12px;line-height:18px;color:#1f2328;background:#fff;}',
      '.ghn-card-editor button{cursor:pointer;flex:0 0 auto;border:1px solid #d0d7de;background:#f6f8fa;color:#1f2328;border-radius:6px;padding:2px 8px;font-size:12px;line-height:18px;white-space:nowrap;}',
      '.ghn-card-editor button:first-of-type{border-color:#0969da;background:#0969da;color:#fff;}',
      // Issue / PR / Discussions 用户名旁备注标记（默认关闭）
      '.ghn-author-note-btn{display:inline-block;max-width:190px;margin-left:6px;padding:0 7px;border:1px solid #54aeff;border-radius:9px;background:#ddf4ff;color:#0a3069;font-size:12px;line-height:18px;font-weight:400;font-style:normal;text-align:left;vertical-align:middle;cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif;}',
      '.ghn-author-note-btn:hover{background:#b6e3ff;border-color:#0969da;}',
      '#ghn-author-popover{position:fixed;z-index:99998;width:300px;max-width:calc(100vw - 16px);box-sizing:border-box;background:#fff;color:#1f2328;border:1px solid #d0d7de;border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.2);padding:12px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif;font-size:13px;}',
      '#ghn-author-popover .ghn-ap-title{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;font-weight:600;}',
      '#ghn-author-popover .ghn-ap-close{cursor:pointer;border:none;background:none;color:#57606a;font-size:14px;line-height:1;padding:2px 4px;border-radius:4px;}',
      '#ghn-author-popover .ghn-ap-close:hover{background:#f6f8fa;color:#1f2328;}',
      '#ghn-author-popover .ghn-ap-input{display:block;width:100%;box-sizing:border-box;padding:6px 8px;border:1px solid #d0d7de;border-radius:6px;font-size:13px;line-height:20px;color:#1f2328;background:#fff;cursor:text;}',
      '#ghn-author-popover .ghn-ap-input:focus{outline:2px solid #0969da;outline-offset:-1px;border-color:#0969da;}',
      '#ghn-author-popover .ghn-ap-actions{display:flex;justify-content:flex-end;gap:6px;margin-top:10px;}',
      '#ghn-author-popover .ghn-ap-actions button{cursor:pointer;border:1px solid #d0d7de;background:#f6f8fa;color:#1f2328;border-radius:6px;padding:4px 12px;font-size:12px;line-height:18px;}',
      '#ghn-author-popover .ghn-ap-actions button:hover{background:#eaeef2;}',
      '#ghn-author-popover .ghn-ap-actions .ghn-ap-save{border-color:#0969da;background:#0969da;color:#fff;font-weight:600;}',
      '#ghn-author-popover .ghn-ap-actions .ghn-ap-save:hover{background:#0860c4;}',
      '#ghn-author-popover .ghn-ap-actions .ghn-ap-clear{margin-right:auto;color:#cf222e;border-color:#ffcecb;background:#fff5f5;}'
    ].join('\n');
    const style = document.createElement('style');
    style.id = 'ghn-style';
    style.textContent = css;
    (document.head || document.documentElement).appendChild(style);
  }

  function ensurePanel() {
    if (panelBuilt) return;
    injectStyle();
    const panel = document.createElement('div');
    panel.id = 'ghn-panel';
    panel.className = 'ghn-hidden';
    panel.innerHTML = [
      '<div class="ghn-overlay"></div>',
      '<div class="ghn-modal">',
      '  <div class="ghn-window">',
      '    <div class="ghn-header"><h2>GitHub 备注</h2><button id="ghn-sync" title="同步关注列表">同步</button><div class="ghn-head-actions"><button class="ghn-pin" id="ghn-pin" title="置顶 / 取消">置顶</button><button class="ghn-gear" id="ghn-settings" title="设置" aria-label="设置" aria-haspopup="true" aria-expanded="false"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg></button><button class="ghn-close" id="ghn-close" title="关闭（Esc）">✕</button></div></div>',
      '    <div id="ghn-context" class="ghn-context"></div>',          // 智能状态区（动态）
      '    <div id="ghn-tokenbox" class="ghn-tokenbox"></div>',        // Token 配置（动态）
      '    <div id="ghn-guide" class="ghn-guide"></div>',
      '      <div class="ghn-search"><input id="ghn-search-input" type="text" placeholder="搜用户名或备注…" /></div>',
      '    <div id="ghn-list" class="ghn-list"></div>',
      '  </div>',
      // 8 个缩放手柄：4 条边 + 4 个角
      '  <div class="ghn-handle ghn-h-n" data-dir="n" title="调高度">↕</div>',
      '  <div class="ghn-handle ghn-h-s" data-dir="s" title="调高度">↕</div>',
      '  <div class="ghn-handle ghn-h-w" data-dir="w" title="调宽度">↔</div>',
      '  <div class="ghn-handle ghn-h-e" data-dir="e" title="调宽度">↔</div>',
      '  <div class="ghn-handle ghn-h-nw" data-dir="nw" title="拖拽缩放">⤢</div>',
      '  <div class="ghn-handle ghn-h-ne" data-dir="ne" title="拖拽缩放">⤡</div>',
      '  <div class="ghn-handle ghn-h-sw" data-dir="sw" title="拖拽缩放">⤡</div>',
      '  <div class="ghn-handle ghn-h-se" data-dir="se" title="拖拽缩放">⤢</div>',
      '</div>',
      // 二级菜单：由标题栏齿轮按钮展开，收纳导入 / 导出 / 选项等低频操作
      '  <div id="ghn-settings-menu" hidden>',
      '    <div class="ghn-set-group">',
      '      <div class="ghn-set-title">导入</div>',
      '      <button id="ghn-imp-file">导入关注列表</button>',
      '    </div>',
      '    <div class="ghn-set-group">',
      '      <div class="ghn-set-title">导出</div>',
      '      <button id="ghn-exp-csv">导出 CSV</button>',
      '      <button id="ghn-exp-json">导出 JSON</button>',
      '      <button id="ghn-exp-html">导出 HTML</button>',
      '    </div>',
      '    <div class="ghn-set-group">',
      '      <div class="ghn-set-title">备份</div>',
      '      <button id="ghn-bak-exp">导出备份</button>',
      '      <button id="ghn-bak-imp">导入备份</button>',
      '    </div>',
      '    <div class="ghn-set-group ghn-set-switches">',
      '      <div class="ghn-set-title">设置</div>',
      '      <button class="ghn-toggle" id="ghn-toggle-author-notes" title="在 Issue、PR 和讨论区显示备注按钮">备注按钮：关</button>',
      '      <button class="ghn-toggle" id="ghn-toggle-confirm" title="删除备注前先问一下">删除前确认：开</button>',
      '    </div>',
      '  </div>'
    ].join('\n');
    (document.body || document.documentElement).appendChild(panel);
    panelEl = panel;

    panel.querySelector('#ghn-close').addEventListener('click', closePanel);
    panel.querySelector('.ghn-overlay').addEventListener('click', function () { if (!panelPinned) closePanel(); });
    panel.querySelector('#ghn-pin').addEventListener('click', togglePin);
    makeDraggable(panel);
    makeResizable(panel);
    preventScrollChaining(panel);
    panel.querySelector('#ghn-sync').addEventListener('click', function () { syncFollows(); });
    panel.querySelector('#ghn-imp-file').addEventListener('click', function () { closeSettingsMenu(); importFollowingFile(); });
    panel.querySelector('#ghn-search-input').addEventListener('input', function (e) { renderList(e.target.value); });
    panel.querySelector('#ghn-exp-csv').addEventListener('click', function () { closeSettingsMenu(); exportCSV(); });
    panel.querySelector('#ghn-exp-json').addEventListener('click', function () { closeSettingsMenu(); exportJSON(); });
    panel.querySelector('#ghn-exp-html').addEventListener('click', function () { closeSettingsMenu(); exportHTML(); });
    panel.querySelector('#ghn-bak-exp').addEventListener('click', function () { closeSettingsMenu(); backupExport(); });
    panel.querySelector('#ghn-bak-imp').addEventListener('click', function () { closeSettingsMenu(); importBackup(); });
    panel.querySelector('#ghn-toggle-author-notes').addEventListener('click', function (e) { e.stopPropagation(); toggleAuthorNotes(); });
    panel.querySelector('#ghn-toggle-confirm').addEventListener('click', toggleConfirm);
    renderAuthorNotesToggle(panel);
    renderConfirmToggle(panel);
    // 齿轮：展开 / 收起二级设置菜单；点击菜单与齿轮之外的区域时收起
    panel.querySelector('#ghn-settings').addEventListener('click', function (e) {
      e.stopPropagation();
      toggleSettingsMenu();
    });
    document.addEventListener('click', function (e) {
      if (!settingsMenuOpen) return;
      const menu = getSettingsMenu();
      const gear = document.getElementById('ghn-settings');
      if (menu && menu.contains(e.target)) return;
      if (gear && gear.contains(e.target)) return;
      closeSettingsMenu();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      // Esc 先收起二级菜单，再关闭面板，避免一次按键同时收两层
      if (settingsMenuOpen) { closeSettingsMenu(); return; }
      if (panelOpen && !panelPinned) closePanel();
    });

    panelBuilt = true;
  }

  function closePanel() {
    closeSettingsMenu();
    const p = document.getElementById('ghn-panel');
    if (p) p.classList.add('ghn-hidden');
    panelOpen = false;
  }

  function openPanel() {
    ensurePanel();
    renderPanel();
    maybeAutoSync();
  }

  // 智能状态区：依据 Token / 同步结果 / 当前页面场景动态呈现
  function renderContext() {
    const ctx = document.getElementById('ghn-context');
    if (!ctx) return;
    // 防失焦：若场景区内的输入框（如「当前页面备注」）正被聚焦，跳过整体重建。
    // 否则 MutationObserver 的兜底刷新会用 innerHTML 替换该输入框，
    // 导致光标闪烁一次后失焦、无法输入。聚焦期间保留原输入框与其已输入内容。
    const ae = document.activeElement;
    if (ae && ctx.contains(ae) && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA')) return;
    const data = getData();
    // 统计口径与列表完全一致：只统计当前列表中实际可见的记录
    const visible = Object.keys(data).filter(function (k) { return isVisibleRecord(data[k]); });
    const unfollow = visible.filter(function (k) { return data[k].status === 'unfollowed'; }).length;
    const following = visible.length - unfollow;
    const noted = visible.filter(function (k) { return data[k].note && data[k].note.trim(); }).length;
    const token = getToken();
    const last = GM_getValue(KEY_LASTSYNC, '');
    // 「同步中…」只保留在内存里，不写入存储；读取状态时忽略这个值。
    // 否则面板一打开就会先多出一行「同步中…」，同步结束后又消失，造成状态区高度跳动。
    const stored = GM_getValue(KEY_LASTRESULT, '');
    const result = (stored === '同步中…') ? '' : stored;

    // Token 行：同步进度、同步成功与最近同步都写在同一行，行数始终不变，刷新时不会把状态区撑高。
    let html = '<div class="ghn-status-line">Token：' +
      (token ? '<span class="ok">已填</span>' : '<span class="warn">未填</span>');
    const lastOk = result && (result.indexOf('同步完成') === 0 || result.indexOf('同步成功') === 0);
    if (syncInFlight) html += ' · <span class="ghn-syncing">同步中…</span>';
    else if (lastOk) html += ' · <span class="ok">同步完成</span>';
    html += ' · 上次同步：' + (last ? formatTime(last) : '还没同步') + '</div>';
    // 关注数按「关注中」统计，未关注数按带「未关注」标记的行统计；
    // 两者均排除列表中不可见的历史残留记录，保证数字与下方列表一一对应。
    const stats = '关注 ' + following + ' 人 · 未关注 ' + unfollow + ' 人 · 有备注 ' + noted + ' 人';
    html += '<div class="ghn-result">' + stats + '</div>';
    // 仅当上一次结果非「同步成功」（如失败 / 未配置 Token）时才单独显示，避免与状态行重复
    if (result && !lastOk) html += '<div class="ghn-result ghn-result-extra">' + escapeHtml(result) + '</div>';

    // 场景化：若当前正处于某用户主页，直接给出该用户备注快捷编辑
    const page = detectPage();
    if (page.type === 'profile' && page.user) {
      const note = (data[page.user] && data[page.user].note) || '';
      html += '<div class="ghn-page-hint"><b>@' + escapeHtml(page.user) + '</b> 的备注：' +
        '<input id="ghn-page-note" class="ghn-inline-input" value="' + escapeHtml(note) + '" placeholder="写点备注…">' +
        '<button id="ghn-page-save" class="primary">保存</button>' +
        (note ? '<button id="ghn-page-clear" class="ghn-link">清除</button>' : '') +
        '</div>';
    }
    ctxProfileKey = (page.type === 'profile' && page.user) ? page.user : page.type;
    ctx.innerHTML = html;

    const pn = document.getElementById('ghn-page-note');
    if (pn) {
      const user = page.user;
      document.getElementById('ghn-page-save').addEventListener('click', function () {
        const val = pn.value.trim();
        try {
          const d = getData();
          const prev = (d[user] && d[user].note) || '';
          if (val === prev) return; // 无实际修改：不写入、不通知
          if (!d[user]) d[user] = { note: '', status: 'following' };
          d[user].note = val; d[user].keep = true; setData(d);
          toast('已保存 @' + user + ' 的备注', 'success');
          renderPanel();
          const el = findUsernameElement();
          if (el) refreshIndicator(el, user);
        } catch (e) { toast('保存失败', 'error'); }
      });
      const pc = document.getElementById('ghn-page-clear');
      if (pc) pc.addEventListener('click', function () { pn.value = ''; document.getElementById('ghn-page-save').click(); });
      // 失焦即取消：聚焦后点击其他区域 → 丢弃未保存内容、不写入；点「保存/清除」除外
      pn.addEventListener('focusout', function (e) {
        const rt = e.relatedTarget;
        if (rt && rt.closest && rt.closest('.ghn-page-hint')) return;
        renderContext(); // 当前已失焦，guard 不会跳过 → 用存储值重建，等价于取消
      });
    }
  }

  // Token 配置区：未配置时展开，已配置时折叠为可修改/清除。
  // 事件与查询都限定在面板内部：阻止点击冒泡到 GitHub 页面，避免触发页面自身的
  // 委托逻辑（如个人页「置顶仓库」输入框）；同名 id 也只取面板内的控件。
  function renderTokenBox() {
    const box = document.getElementById('ghn-tokenbox');
    if (!box) return;
    const token = getToken();
    function stop(e) { if (e) { e.preventDefault(); e.stopPropagation(); } }
    function bindSave() {
      const input = box.querySelector('#ghn-token-input');
      const save = box.querySelector('#ghn-token-save');
      if (!input || !save) return;
      save.addEventListener('click', function (e) {
        stop(e);
        const v = input.value.trim();
        if (!v) { toast('先填 Token', 'warn'); input.focus(); return; }
        setToken(v); toast('Token 已保存', 'success'); renderPanel();
      });
    }
    if (!token) {
      box.innerHTML = '<div class="ghn-token-empty">填 GitHub Token（需要 <b>read:user</b> 权限）才能同步关注：' +
        '<input id="ghn-token-input" class="ghn-token-input" type="text" inputmode="text" autocomplete="off" data-lpignore="true" data-1p-ignore="true" spellcheck="false" placeholder="粘贴 GitHub Token"> ' +
        '<button type="button" id="ghn-token-save" class="primary">保存</button></div>';
      bindSave();
      return;
    }
    box.innerHTML = '<div class="ghn-token-set">Token：<span class="mask">' + '●'.repeat(12) + '</span> ' +
      '<button type="button" id="ghn-token-edit" class="ghn-link">修改</button> ' +
      '<button type="button" id="ghn-token-clear" class="ghn-link">清除</button></div>';

    const edit = box.querySelector('#ghn-token-edit');
    if (edit) edit.addEventListener('click', function (e) {
      stop(e);
      box.innerHTML = '<div class="ghn-token-empty">换 Token：' +
        '<input id="ghn-token-input" class="ghn-token-input" type="text" inputmode="text" autocomplete="off" data-lpignore="true" data-1p-ignore="true" spellcheck="false" placeholder="粘贴新 Token"> ' +
        '<button type="button" id="ghn-token-save" class="primary">保存</button> ' +
        '<button type="button" id="ghn-token-cancel" class="ghn-link">取消</button></div>';
      bindSave();
      const cancel = box.querySelector('#ghn-token-cancel');
      if (cancel) cancel.addEventListener('click', function (ev) { stop(ev); renderTokenBox(); });
      const input = box.querySelector('#ghn-token-input');
      if (input) input.focus();
    });
    const clr = box.querySelector('#ghn-token-clear');
    if (clr) clr.addEventListener('click', function (e) {
      stop(e);
      setToken(''); toast('Token 已清除', 'info'); renderPanel();
    });
  }

  function renderPanel() {
    ensurePanel();
    renderContext();
    renderTokenBox();
    const data = getData();
    const names = Object.keys(data);
    const token = getToken();
    const guide = document.getElementById('ghn-guide');
    if (names.length === 0) {
      guide.style.display = 'block';
      guide.innerHTML = '还没数据。' + (token
        ? '点「同步」，或在 ⚙ 里导入 following.txt。'
        : '先填 Token，再点「同步」；也可以在 ⚙ 里导入 following.txt。');
    } else { guide.style.display = 'none'; }
    renderList(getSearchValue());
    document.getElementById('ghn-panel').classList.remove('ghn-hidden');
    panelOpen = true;
  }

  function renderList(filter) {
    const listEl = document.getElementById('ghn-list');
    if (!listEl) return;
    const data = getData();
    const names = Object.keys(data).sort();
    // 可见性规则与统计共用 isVisibleRecord，避免「统计数字」与「列表行」再次不一致。
    const f = (filter || '').toLowerCase();
    const visibleAll = names.filter(function (n) { return isVisibleRecord(data[n]); });
    const filtered = visibleAll.filter(function (n) {
      if (!f) return true;
      const note = data[n].note || '';
      return n.toLowerCase().indexOf(f) >= 0 || note.toLowerCase().indexOf(f) >= 0;
    });
    if (visibleAll.length === 0) {
      // 区分「完全没有数据」与「数据都在但因未关注且无备注被隐藏」
      listEl.innerHTML = (names.length === 0)
        ? '<div class="ghn-empty">还没数据。填好 Token 同步，或导入关注列表。</div>'
        : '<div class="ghn-empty">没有可显示的用户：已取关又没备注的会隐藏。</div>';
      return;
    }
    if (filtered.length === 0) {
      listEl.innerHTML = '<div class="ghn-empty">没找到「' + escapeHtml(filter) + '」。</div>';
      return;
    }
    listEl.innerHTML = filtered.map(function (n) {
      const item = data[n];
      const note = item.note || '';
      const unfollowed = item.status === 'unfollowed';
      return '<div class="ghn-row" data-user="' + escapeHtml(n) + '">' +
        '<div class="ghn-user"><a href="https://github.com/' + encodeURIComponent(n) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(n) + '</a>' + (unfollowed ? '<span class="ghn-badge">未关注</span>' : '') + '</div>' +
        '<div class="ghn-note' + (note ? '' : ' ghn-no-note') + '"><span class="ghn-note-text' + (note ? '' : ' ghn-muted') + '">' + (note ? escapeHtml(note) : '（没备注）') + '</span></div>' +
        '<div class="ghn-actions-row"><button class="ghn-edit">改备注</button><button class="ghn-del" title="只清备注，保留这个人">删备注</button></div>' +
        '</div>';
    }).join('');
    listEl.querySelectorAll('.ghn-row').forEach(function (row) {
      const user = row.getAttribute('data-user');
      row.querySelector('.ghn-edit').addEventListener('click', function () { inlineEditRow(row, user); });
      row.querySelector('.ghn-del').addEventListener('click', function () { deleteNote(user); });
    });
  }

  function inlineEditRow(row, user) {
    const noteEl = row.querySelector('.ghn-note');
    const cur = ((getData()[user] || {}).note) || '';
    noteEl.innerHTML = '';
    noteEl.classList.add('ghn-editing');
    const input = document.createElement('input');
    input.type = 'text'; input.value = cur; input.className = 'ghn-inline-input'; input.placeholder = '写点备注…';
    const ok = document.createElement('button'); ok.className = 'ghn-mini-ok';
    ok.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="#fff" aria-hidden="true"><path d="M17 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V7l-4-4zm-5 16c-1.66 0-3-1.34-3-3s1.34-3 3-3 3 1.34 3 3-1.34 3-3 3zm3-10H5V5h10v4z"/></svg> 保存';
    const cancel = document.createElement('button'); cancel.className = 'ghn-mini-cancel';
    cancel.innerHTML = '<span style="font-size:14px;line-height:1;margin-top:-1px;">×</span> 取消';
    noteEl.appendChild(input); noteEl.appendChild(ok); noteEl.appendChild(cancel);
    input.focus(); input.select();
    function done(saveIt) {
      if (!saveIt) { renderList(getSearchValue()); return; }
      const val = input.value.trim();
      try {
        const d = getData();
        if (!d[user]) d[user] = { note: '', status: 'following' };
        d[user].note = val; d[user].keep = true; setData(d);
        // 删除备注名后若不再匹配当前搜索词，清空搜索框，保证该行仍留在列表中
        const f = getSearchValue();
        if (f && user.toLowerCase().indexOf(f.toLowerCase()) < 0 && val.toLowerCase().indexOf(f.toLowerCase()) < 0) {
          const si = document.getElementById('ghn-search-input');
          if (si) si.value = '';
        }
        renderContext();
        renderList(getSearchValue());
      } catch (e) { toast('保存失败', 'error'); }
    }
    ok.addEventListener('click', function () { done(true); });
    cancel.addEventListener('click', function () { done(false); });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); done(true); }
      else if (e.key === 'Escape') { e.preventDefault(); done(false); }
    });
  }

  // 删除备注名：只清空该用户的 note，绝不删除数据记录本身（不移除列表项）。
  // 本工具不提供「移除列表项」入口，两种语义彻底分离，避免混淆。
  function deleteNote(user) {
    const rec = getData()[user];
    if (!rec || !(rec.note && rec.note.trim())) { toast('@' + user + ' 还没有备注', 'info'); return; }
    function doClear() {
      try {
        const d = getData();
        const it = d[user];
        if (!it) { toast('找不到这条记录', 'warn'); return; }
        it.note = '';
        // 标记为手动维护过的记录：即使「未关注 + 无备注」，也必须继续留在列表中
        it.keep = true;
        setData(d);
        // 清空备注名后若不再命中当前搜索词，清空搜索框，保证该行仍显示
        const f = getSearchValue();
        if (f && user.toLowerCase().indexOf(f.toLowerCase()) < 0) {
          const si = document.getElementById('ghn-search-input');
          if (si) si.value = '';
        }
        toast('已删掉 @' + user + ' 的备注', 'success');
        renderContext();
        renderList(getSearchValue());
      } catch (e) { toast('删除失败', 'error'); }
    }
    // 确认弹窗开启时使用面板内自定义弹窗；关闭时直接清除备注名
    if (getConfirmEnabled()) customConfirm('删掉「' + user + '」的备注？这个人还会留在列表里。', doClear);
    else doClear();
  }

  /* ---------- 确认弹窗开关（持久化） ---------- */
  function getConfirmEnabled() {
    try { return GM_getValue(KEY_CONFIRM, '1') !== '0'; } catch (e) { return true; }
  }
  function setConfirmEnabled(on) {
    try { GM_setValue(KEY_CONFIRM, on ? '1' : '0'); } catch (e) {}
  }
  function renderConfirmToggle(panel) {
    const btn = (panel || document).querySelector('#ghn-toggle-confirm');
    if (!btn) return;
    const on = getConfirmEnabled();
    btn.textContent = '删除前确认：' + (on ? '开' : '关');
    btn.classList.toggle('on', on);
    btn.classList.toggle('off', !on);
  }
  function toggleConfirm() {
    setConfirmEnabled(!getConfirmEnabled());
    // 仅更新按钮状态，不再弹出提示；面板内容保持正常显示
    renderConfirmToggle(document.getElementById('ghn-panel'));
  }

  /* ---------- 自定义确认弹窗（替代原生 confirm） ---------- */
  function customConfirm(message, onYes) {
    const old = document.getElementById('ghn-confirm');
    if (old) { try { old.remove(); } catch (e) {} }
    const mask = document.createElement('div');
    mask.id = 'ghn-confirm';
    mask.innerHTML = '<div class="box"><div class="msg"></div><div class="btns">' +
      '<button class="no">取消</button><button class="yes">删除</button></div></div>';
    mask.querySelector('.msg').textContent = message;
    let done = false;
    function close() {
      if (done) return; done = true;
      document.removeEventListener('keydown', onKey, true);
      try { mask.remove(); } catch (e) {}
    }
    function yes() { if (done) return; close(); try { onYes(); } catch (e) {} }
    mask.querySelector('.yes').addEventListener('click', yes);
    mask.querySelector('.no').addEventListener('click', close);
    mask.addEventListener('click', function (e) { if (e.target === mask) close(); });
    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      else if (e.key === 'Enter') { e.preventDefault(); yes(); }
    }
    document.addEventListener('keydown', onKey, true);
    (document.body || document.documentElement).appendChild(mask);
    setTimeout(function () { try { mask.querySelector('.yes').focus(); } catch (e) {} }, 0);
  }

  /* ---------- 悬浮卡片监听：关联用户并触发卡片扫描 ----------
   * 备注只在 GitHub 原生悬浮卡片里显示和编辑，不额外叠加浮层。
   */
  function setupHovercardWatcher() {
    document.addEventListener('mouseover', function (e) {
      const el = e.target;
      if (!el || !el.closest) return;
      const a = el.closest('a, [data-hovercard-type="user"]');
      if (!a) return;
      const login = loginFromAnchor(a);
      if (!login) return;
      lastHoverLogin = login;
      // 悬浮卡片异步出现时，扫描并注入「单击编辑」按钮（仅非个人主页）
      scheduleHovercardScan();
    }, true);
  }

  /* ---------- 导出（均不含 Token；且仅含面板可见记录） ---------- */
  function exportCSV() {
    const data = getVisibleData();
    const rows = [['username', 'note', 'status']];
    Object.keys(data).forEach(function (n) {
      rows.push([n, data[n].note || '', data[n].status === 'unfollowed' ? 'unfollowed' : 'following']);
    });
    const csv = rows.map(function (r) {
      return r.map(function (c) {
        c = String(c == null ? '' : c);
        return /[",\r\n]/.test(c) ? '"' + c.replace(/"/g, '""') + '"' : c;
      }).join(',');
    }).join('\r\n');
    downloadText('github-follow-notes.csv', csv, 'text/csv;charset=utf-8');
    toast('CSV 已导出', 'success');
  }
  function exportJSON() {
    downloadText('github-follow-notes.json', JSON.stringify(getVisibleData(), null, 2), 'application/json');
    toast('JSON 已导出', 'success');
  }
  function exportHTML() {
    const data = getVisibleData();
    const rows = Object.keys(data).map(function (n) {
      const it = data[n];
      return '<tr><td>' + escapeHtml(n) + '</td><td>' + escapeHtml(it.note || '') + '</td><td>' +
        (it.status === 'unfollowed' ? '未关注' : '关注中') + '</td></tr>';
    }).join('');
    const html = '<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>GitHub 关注用户备注备份</title>' +
      '<style>body{font-family:-apple-system,Segoe UI,sans-serif;padding:24px;color:#1f2328;}' +
      'h1{font-size:20px;}table{border-collapse:collapse;width:100%;}td,th{border:1px solid #d0d7de;padding:6px 10px;text-align:left;}' +
      'th{background:#f6f8fa;}tr:nth-child(even){background:#fafbfc;}</style></head><body>' +
      '<h1>GitHub 关注用户备注备份</h1><p>导出时间：' + new Date().toLocaleString('zh-CN') + '（不含任何 Token）</p>' +
      '<table><thead><tr><th>用户名</th><th>备注</th><th>状态</th></tr></thead><tbody>' + rows + '</tbody></table></body></html>';
    downloadText('github-follow-notes.html', html, 'text/html;charset=utf-8');
    toast('HTML 已导出', 'success');
  }

  /* ---------- 备份导出 / 导入（失败不覆盖） ---------- */
  function backupExport() {
    const payload = { __type: 'github-follow-notes-backup', version: 1, exportedAt: new Date().toISOString(), data: getVisibleData() };
    downloadText('github-follow-notes-backup.json', JSON.stringify(payload, null, 2), 'application/json');
    toast('备份已导出', 'success');
  }
  function importBackup() {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = '.json,application/json'; input.style.display = 'none';
    input.addEventListener('change', function () {
      const file = input.files && input.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = function () {
        try {
          const obj = JSON.parse(String(reader.result || ''));
          let imported;
          // 兼容旧版本导出的备份（__type 为 github-notes-backup）
          if (obj && (obj.__type === 'github-follow-notes-backup' || obj.__type === 'github-notes-backup') && obj.data && typeof obj.data === 'object') imported = obj.data;
          else if (obj && typeof obj === 'object' && !Array.isArray(obj)) imported = obj;
          else throw new Error('格式错误');
          const data = getData(); let n = 0;
          Object.keys(imported).forEach(function (k) {
            const v = imported[k];
            if (v && typeof v === 'object') { data[k] = { note: String(v.note || ''), status: v.status === 'unfollowed' ? 'unfollowed' : 'following' }; n++; }
          });
          setData(data);
          toast('备份导入完成，合并 ' + n + ' 条', 'success');
          if (panelOpen) renderPanel();
        } catch (e) { toast('导入失败：文件格式不对，数据没变', 'error'); }
      };
      reader.onerror = function () { toast('导入失败：文件读不了', 'error'); };
      reader.readAsText(file);
    });
    (document.body || document.documentElement).appendChild(input);
    input.click();
    setTimeout(function () { try { input.remove(); } catch (e) {} }, 1500);
  }

  /* ---------- 从 following.txt 导入（兜底） ---------- */
  function parseFollowingText(text) {
    const set = new Set();
    String(text || '').split(/\r?\n/).forEach(function (line) {
      let s = line.trim();
      if (!s) return;
      if (s.charAt(0) === '#') return;
      s = s.replace(/^@/, '').replace(/^https?:\/\/github\.com\//i, '').replace(/\/+$/, '').trim();
      if (s) set.add(s);
    });
    return Array.from(set);
  }
  function importFollowingFile() {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = '.txt,text/plain'; input.style.display = 'none';
    input.addEventListener('change', function () {
      const file = input.files && input.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = function () {
        try {
          const names = parseFollowingText(reader.result);
          const data = getData(); let added = 0;
          names.forEach(function (n) { if (!data[n]) { data[n] = { note: '', status: 'following' }; added++; } });
          setData(data);
          toast('导入 ' + names.length + ' 个，新增 ' + added + ' 个', 'success');
          if (panelOpen) renderPanel();
        } catch (e) { toast('导入失败：文件读不了', 'error'); }
      };
      reader.onerror = function () { toast('导入失败：文件读不了', 'error'); };
      reader.readAsText(file);
    });
    (document.body || document.documentElement).appendChild(input);
    input.click();
    setTimeout(function () { try { input.remove(); } catch (e) {} }, 1500);
  }

  /* ---------- 油猴菜单：单一入口，打开统一面板 ---------- */
  function registerMenu() {
    GM_registerMenuCommand('打开备注面板', openPanel);
  }

  /* ---------- 打开面板时的自动节流同步 ---------- */
  function maybeAutoSync() {
    const token = getToken();
    if (!token) return;
    const last = GM_getValue(KEY_LASTSYNC, '');
    let past = 0;
    if (last) { try { past = new Date(last).getTime(); } catch (e) { past = 0; } }
    if (!past || (Date.now() - past) > SYNC_INTERVAL) syncFollows();
  }

  /* ---------- SPA 兼容：重绑个人页编辑器；面板打开时随路由刷新场景区 ---------- */
  function startObserver() {
    let t = null;
    const mo = new MutationObserver(function () {
      // 面板被移出文档时立即重新挂回（避免置顶面板在路由切换瞬间消失/闪烁）
      if (panelEl && !panelEl.isConnected) {
        try { (document.body || document.documentElement).appendChild(panelEl); } catch (e) {}
      }
      if (t) clearTimeout(t);
      t = setTimeout(function () {
        attachProfileEditor();
        // 动态加载/重复出现的悬浮卡片重新注入编辑按钮（非个人主页）
        scheduleHovercardScan();
        // Issue/PR/Discussions 讨论区作者名旁的备注标记（开启时才生效）
        scheduleAuthorNotesScan();
        // 仅当「当前页面」发生变化（如从 A 用户主页切到 B 用户）时才重建场景区，
        // 避免 GitHub SPA 持续变动引发的无限重建循环，也避免无谓重建打断输入。
        if (panelOpen) {
          const page = detectPage();
          const key = (page.type === 'profile' && page.user) ? page.user : page.type;
          if (key !== ctxProfileKey) { try { renderContext(); } catch (e) {} }
        }
      }, 400);
    });
    mo.observe(document.documentElement, { childList: true, subtree: true });
  }

  function init() {
    try {
      registerMenu();
      // 尽早注入样式，保证未打开面板时悬浮卡片按钮也有正确外观
      injectStyle();
      attachProfileEditor();
      setupHovercardWatcher();
      scheduleAuthorNotesScan();
      startObserver();
      // 若上次处于「置顶」状态，自动重新打开面板并恢复其位置与尺寸，
      // 保证在页面跳转（含整页刷新）后面板依然置顶常驻、大小位置不变。
      if (GM_getValue(KEY_PIN, '0') === '1') {
        openPanel();
        setPinned(true);
        restoreGeom();
      }
    } catch (e) {}
  }

  // 兼容层就绪后启动入口；仅 GM4 需要等待异步存储预取完成。
  compatBoot(function () {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
  });

  // Node 回归测试钩子：仅在 CommonJS 且无 window 时暴露，油猴/浏览器环境不会执行。
  if (typeof module !== 'undefined' && module && module.exports && typeof window === 'undefined') {
    module.exports = { getVisibleData, exportCSV, exportJSON, exportHTML, backupExport };
  }
})();
