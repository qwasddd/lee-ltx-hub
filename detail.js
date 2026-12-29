/* ==========================================================================
   LTX 影片详情页 /movie/{CODE}
   - 卡片封面/标题 -> 详情页（预览截图、资源链接、评论、相似影片）
   - 支持浏览器前进后退、直接访问 /movie/CODE
   ========================================================================== */
(function () {
  'use strict';
  if (window.__LTX_DETAIL_LOADED__) return;
  window.__LTX_DETAIL_LOADED__ = true;

  var ROUTE_RE = /\/movie\/([^/?#]+)\/?$/i;
  var state = {
    movies: null,
    movieMap: null,
    genreMap: null,
    cachePayload: null,
    cacheGood: false,
    loadingGenres: null,
    loadingMovies: null,
    currentCode: null,
    overlay: null,
    wrap: null,
    lightbox: null,
    pushedByUs: false,
    comments: { token: 0, items: [], loading: false, error: null, key: '', cooldown: 0, listEl: null, countEl: null },
    lists: { token: 0, items: [], loading: false, error: null, code: '' },
    modal: null,
    modalView: null,
    timer: null,
  };

  /* ------------------------------ utils ------------------------------ */
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function trimSlash(s) { return String(s || '').replace(/\/+$/, ''); }
  function codeFromPath(pathname) {
    var m = String(pathname || '').match(ROUTE_RE);
    if (!m) return null;
    try { return decodeURIComponent(m[1]).trim().toUpperCase(); } catch (e) { return String(m[1]).trim().toUpperCase(); }
  }
  function getClient() {
    var k = 'ltx.client', v = '';
    try { v = localStorage.getItem(k) || ''; } catch (e) {}
    if (!v) {
      v = 'c_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
      try { localStorage.setItem(k, v); } catch (e) {}
    }
    return v;
  }
  function toArray(v) {
    if (!v) return [];
    if (Array.isArray(v)) return v;
    if (typeof v === 'string') return v.split(/[,\/、|]+/).map(function (s) { return s.trim(); }).filter(Boolean);
    return [];
  }
  function names(v) {
    if (!v) return [];
    var out = [];
    if (Array.isArray(v)) {
      v.forEach(function (x) {
        if (!x) return;
        if (typeof x === 'string') out.push(x);
        else if (typeof x === 'object') out.push(x.name || x.title || x.zh || '');
      });
    } else if (typeof v === 'string') {
      out = v.split(/[,\/、|]+/).map(function (s) { return s.trim(); });
    }
    var seen = {};
    return out.map(function (s) { return String(s || '').trim(); }).filter(function (s) { if (!s || seen[s]) return false; seen[s] = true; return true; });
  }
  // 这些是 JavDB 的技术性分类码（原站也全部隐藏）
  var GENRE_EXCLUDED = { 'c7=28': 1, 'c7=348': 1, 'c7=83': 1, 'c7=390': 1 };
  // 统一解析类型：旧数据是 c5=38 这类代码（查顶层 genres 字典取中文名），新数据直接是中文名
  function genreList(it) {
    var raw = toArray(it && it.genres);
    var out = [], seen = {};
    raw.forEach(function (g) {
      var value = '', label = '';
      if (typeof g === 'string') {
        if (/^c\d+=/.test(g)) {
          if (GENRE_EXCLUDED[g]) return;
          var row = state.genreMap && state.genreMap[g];
          if (!row) return;
          label = Array.isArray(row) ? row[0] : (row.zh || row.name || row.title || '');
          value = g;
        } else {
          label = g; value = g;
        }
      } else if (g && typeof g === 'object') {
        label = g.zh || g.name || g.title || g.label || '';
        value = g.code || label;
      }
      label = String(label || '').trim();
      if (!label || seen[label]) return;
      seen[label] = 1;
      out.push({ label: label, value: value || label });
    });
    return out;
  }
  function fmtDate(s) {
    if (!s) return '';
    var d = new Date(s);
    if (isNaN(d.getTime())) return String(s).slice(0, 16).replace('T', ' ');
    function p(n) { return n < 10 ? '0' + n : '' + n; }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function fmtSize(n) {
    n = Number(n);
    if (!n || n <= 0 || !isFinite(n)) return '';
    if (n >= 1073741824) return (n / 1073741824).toFixed(2) + ' GB';
    if (n >= 1048576) return (n / 1048576).toFixed(2) + ' MB';
    return Math.round(n / 1024) + ' KB';
  }
  function fmtScore(it) {
    var s = Number(it.score);
    if (!isFinite(s) || s <= 0) {
      var r = Number(it.rawScore);
      s = isFinite(r) && r > 0 ? r : 0;
    }
    return s > 0 ? (Math.round(s * 100) / 100).toFixed(2) : '';
  }
  function kindOf(link, it) {
    var l = String(link || '').toLowerCase();
    if (l.indexOf('magnet:') === 0) return 'magnet';
    if (l.indexOf('ed2k:') === 0) return 'ed2k';
    if ((it && it.linkType) === 'magnet') return 'magnet';
    return 'ed2k';
  }
  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return fallbackCopy(text); });
    }
    return Promise.resolve(fallbackCopy(text));
  }
  function fallbackCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, text.length);
      var ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (e) { return false; }
  }

  /* ------------------------------ API ------------------------------ */
  function api(path, opts) {
    opts = opts || {};
    var init = { method: opts.method || 'GET', headers: Object.assign({ 'Accept': 'application/json' }, opts.headers || {}), cache: 'no-store' };
    if (opts.body) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(opts.body);
    }
    return fetch(path, init).then(function (r) {
      return r.text().then(function (t) {
        var j = null;
        try { j = t ? JSON.parse(t) : null; } catch (e) {}
        if (!r.ok || (j && j.ok === false)) {
          var e = new Error((j && (j.reason || j.error || j.message)) || ('HTTP ' + r.status));
          e.status = r.status; e.payload = j || {};
          throw e;
        }
        return j || {};
      });
    });
  }
  function ingestMovies(payload) {
    var items = Array.isArray(payload) ? payload : (payload && (payload.items || payload.movies)) || [];
    if (!Array.isArray(items) || !items.length) return false;
    if (payload && !Array.isArray(payload)) {
      if (payload.genres && typeof payload.genres === 'object' && !Array.isArray(payload.genres)) state.genreMap = payload.genres;
      state.cachePayload = payload;
    }
    var map = {};
    items.forEach(function (it) { if (it && it.code) map[String(it.code).toUpperCase()] = it; });
    state.movies = items; state.movieMap = map;
    return true;
  }
  // 复用主应用缓存（IndexedDB: jasna_db / cache / live_movies），点击详情页可秒开
  function readCachedMovies() {
    return new Promise(function (resolve) {
      try {
        if (!window.indexedDB || typeof indexedDB.databases !== 'function') return resolve(null);
        // 先确认库已存在，避免抢先创建同名库导致主应用建表冲突
        indexedDB.databases().then(function (list) {
          if (!list || !list.some(function (d) { return d && d.name === 'jasna_db'; })) return resolve(null);
          var q;
          try { q = indexedDB.open('jasna_db'); } catch (e) { return resolve(null); }
          q.onupgradeneeded = function () { try { q.transaction.abort(); } catch (e) {} resolve(null); };
          q.onerror = function () { resolve(null); };
          q.onsuccess = function () {
            try {
              var db = q.result;
              if (!db.objectStoreNames.contains('cache')) return resolve(null);
              var req = db.transaction('cache', 'readonly').objectStore('cache').get('live_movies');
              req.onsuccess = function () {
                var d = req.result;
                // 兼容早期只存了 { items } 的缓存；缺 genres 字典时下面会补拉 /data/genres.json
                if (d && Array.isArray(d.items) && d.items.length && d.genres && typeof d.genres === 'object' && !Array.isArray(d.genres)) state.cacheGood = true;
                resolve(d && Array.isArray(d.items) && d.items.length ? d : null);
              };
              req.onerror = function () { resolve(null); };
            } catch (e) { resolve(null); }
          };
        }, function () { resolve(null); });
      } catch (e) { resolve(null); }
    });
  }
  function writeCachedMovies(payload) {
    try {
      if (!window.indexedDB || !payload || typeof payload !== 'object') return;
      var q = indexedDB.open('jasna_db', 1);
      q.onupgradeneeded = function () { try { if (!q.result.objectStoreNames.contains('cache')) q.result.createObjectStore('cache'); } catch (e) {} };
      q.onerror = function () {};
      q.onsuccess = function () {
        try {
          var db = q.result;
          if (!db.objectStoreNames.contains('cache')) return;
          var tx = db.transaction('cache', 'readwrite');
          tx.objectStore('cache').put(payload, 'live_movies'); state.cacheGood = true;
          tx.oncomplete = function () { try { db.close(); } catch (e) {} };
        } catch (e) {}
      };
    } catch (e) {}
  }
  function loadGenreMap() {
    if (state.genreMap) return Promise.resolve(state.genreMap);
    if (!state.loadingGenres) {
      state.loadingGenres = fetch('/data/genres.json')
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (m) {
          if (m && typeof m === 'object' && !Array.isArray(m) && Object.keys(m).length) state.genreMap = m;
          state.loadingGenres = null;
          return state.genreMap;
        }, function () { state.loadingGenres = null; return state.genreMap; });
    }
    return state.loadingGenres;
  }
  function loadMovies() {
    if (state.movies) return Promise.resolve(state.movies);
    if (!state.loadingMovies) {
      state.loadingMovies = fetch('/data/movies.json')
        .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
        .then(function (j) {
          state.loadingMovies = null;
          var had = !!state.movies;
          if (ingestMovies(j)) {
            if (!state.cacheGood) writeCachedMovies(state.cachePayload || j);
            // 缓存过期且当前正在看一个缓存里没有的番号时，自动刷新详情
            if (had && state.currentCode && state.overlay && !state.overlay.hidden && state.wrap) {
              var isMissing = state.wrap.innerText.indexOf('没有找到这部影片') >= 0;
              if (isMissing) renderByCode(state.currentCode, '');
            }
            return state.movies;
          }
          return state.movies || [];
        }, function (e) { state.loadingMovies = null; if (state.movies) return state.movies; throw e; });
    }
    return readCachedMovies().then(function (cached) {
      if (cached && ingestMovies(cached)) {
        if (state.genreMap) return state.movies;
        return loadGenreMap().then(function () { return state.movies; });
      }
      return state.loadingMovies.then(function (items) {
        if (state.genreMap) return items;
        return loadGenreMap().then(function () { return items; });
      });
    });
  }

  /* ------------------------------ DOM shell ------------------------------ */
  function ensureShell() {
    if (state.overlay) return;
    var ov = document.createElement('div');
    ov.id = 'ltx-detail';
    ov.hidden = true;
    ov.innerHTML =
      '<div class="ltxd-topbar">' +
        '<button type="button" class="ltxd-back" data-act="back">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>' +
          '<span>返回资源库</span>' +
        '</button>' +
        '<span class="ltxd-topbar-code" data-el="topcode"></span>' +
        '<span class="ltxd-topbar-spacer"></span>' +
        '<span class="ltxd-topbar-badge">Jasna-LTX 影片详情</span>' +
      '</div>' +
      '<div class="ltxd-wrap" data-el="wrap"></div>';
    document.body.appendChild(ov);
    state.overlay = ov;
    state.wrap = ov.querySelector('[data-el="wrap"]');
    state.overlay.addEventListener('click', onOverlayClick);

    var lb = document.createElement('div');
    lb.id = 'ltxd-lightbox';
    lb.hidden = true;
    lb.innerHTML = '<button type="button" class="close" aria-label="关闭">×</button><img alt=""><div class="hint">点击任意处关闭</div>';
    lb.addEventListener('click', function () { closeLightbox(); });
    document.body.appendChild(lb);
    state.lightbox = lb;

    var md = document.createElement('div');
    md.id = 'ltxd-modal';
    md.className = 'ltxd-mask';
    md.hidden = true;
    md.innerHTML = '<div class="ltxd-modal" role="dialog" aria-modal="true"></div>';
    md.addEventListener('click', onModalClick);
    document.body.appendChild(md);
    state.modal = md;
  }

  /* ------------------------------ 片单 ------------------------------ */
  function clientAuthor(client) {
    var id = String(client || '');
    if (!id) return '匿名用户';
    return '访客 ' + id.slice(-4).toUpperCase();
  }
  function listLevel(l) {
    var n = Number(l && l.count != null ? l.count : (l && l.items ? l.items.length : 0)) || 0;
    return 'Lv.' + Math.max(2, Math.min(6, 1 + Math.floor(n / 60)));
  }
  function listAuthor(l) {
    return (l && l.author) ? l.author : clientAuthor(l && l.client);
  }
  function loadLists(code) {
    var st = state.lists;
    var token = ++st.token;
    st.code = code;
    st.items = [];
    st.error = null;
    st.loading = true;
    renderLists();
    api('/api/lists?code=' + encodeURIComponent(code) + '&client=' + encodeURIComponent(getClient()))
      .then(function (j) {
        if (token !== st.token) return;
        st.loading = false;
        st.items = Array.isArray(j.items) ? j.items : [];
        renderLists();
      }, function (e) {
        if (token !== st.token) return;
        st.loading = false;
        st.error = e && e.message ? e.message : '加载失败';
        renderLists();
      });
  }
  var THUMB_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 10v12"/><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"/></svg>';
  function coverCollage(l) {
    var covers = [];
    (Array.isArray(l.items) ? l.items : []).forEach(function (c) {
      if (covers.length >= 3) return;
      var m = state.movieMap && state.movieMap[String(c).toUpperCase()];
      if (m && m.cover) covers.push(m.cover);
    });
    if (!covers.length) return '<div class="ph"></div>';
    return covers.map(function (u) {
      return '<img loading="lazy" src="' + esc(u) + '" alt="" referrerpolicy="no-referrer">';
    }).join('');
  }
  function renderListCard(l) {
    var count = Array.isArray(l.items) ? l.items.length : (Number(l.count) || 0);
    return '<button type="button" class="ltxd-list-card" data-act="open-list" data-id="' + esc(l.id) + '">' +
      '<span class="ltxd-list-collage">' + coverCollage(l) + '</span>' +
      '<span class="ltxd-list-info">' +
        '<span class="ltxd-list-title" style="display:block">' + esc(l.title || '未命名片单') + '</span>' +
        '<span class="ltxd-list-desc" style="display:block">' + esc(l.desc || '') + '</span>' +
        '<span class="ltxd-list-foot">' +
          '<span class="ltxd-list-author">' + esc(listAuthor(l)) + '</span>' +
          '<span class="ltxd-lv">' + esc(listLevel(l)) + '</span>' +
          '<span class="num">' + count + ' 部</span>' +
          '<span class="num">' + THUMB_SVG + (Number(l.likes) || 0) + '</span>' +
        '</span>' +
      '</span>' +
    '</button>';
  }
  function renderLists() {
    if (!state.wrap) return;
    var box = state.wrap.querySelector('[data-el="lists"]');
    if (!box) return;
    var cnt = state.wrap.querySelector('[data-el="lcount"]');
    var st = state.lists;
    if (cnt) cnt.textContent = st.loading ? '…' : (st.error ? '加载失败' : (st.items.length + ' 个'));
    if (st.loading) {
      box.innerHTML = '<div class="ltxd-lists-empty">正在加载片单…</div>';
      return;
    }
    if (st.error) {
      box.innerHTML = '<div class="ltxd-lists-empty">片单加载失败：' + esc(st.error) + ' <button type="button" class="ltxd-btn sm" data-act="retry-lists">重试</button></div>';
      return;
    }
    if (!st.items.length) {
      box.innerHTML = '<div class="ltxd-lists-empty">还没有片单收录这部影片，点右上角「＋ 加入片单」创建第一个</div>';
      return;
    }
    box.innerHTML = st.items.map(renderListCard).join('');
  }
  function openModalHTML(html) {
    ensureShell();
    var md = state.modal;
    md.querySelector('.ltxd-modal').innerHTML = html;
    md.hidden = false;
    md.querySelector('.ltxd-modal').scrollTop = 0;
  }
  function closeModal() {
    if (!state.modal) return;
    state.modal.hidden = true;
    state.modalView = null;
  }
  function findList(id) {
    var arr = state.lists.items || [];
    for (var i = 0; i < arr.length; i++) if (arr[i].id === id) return arr[i];
    return null;
  }
  function renderListDetail(l) {
    state.modalView = { type: 'detail', id: l.id };
    var codes = Array.isArray(l.items) ? l.items : [];
    var movies = codes.map(function (c) { return state.movieMap && state.movieMap[String(c).toUpperCase()]; }).filter(Boolean);
    var cards = movies.map(function (m) {
      return '<button type="button" class="ltxd-list-movie" data-act="modal-goto" data-code="' + esc(m.code) + '">' +
        '<span class="cv"><img loading="lazy" src="' + esc(m.cover || '') + '" alt="" referrerpolicy="no-referrer"></span>' +
        '<span class="cd">' + esc(m.code) + '</span>' +
        '<span class="ti">' + esc(m.title || m.title_zh || '') + '</span>' +
      '</button>';
    }).join('');
    var html =
      '<div class="ltxd-modal-head">' +
        '<div style="flex:1;min-width:0"><h3>' + esc(l.title || '未命名片单') + '</h3>' + (l.desc ? '<p>' + esc(l.desc) + '</p>' : '') + '</div>' +
        '<button type="button" class="ltxd-modal-close" data-act="close-modal" aria-label="关闭">×</button>' +
      '</div>' +
      '<div class="ltxd-modal-meta">' +
        '<span>' + esc(listAuthor(l)) + '</span>' +
        '<span class="ltxd-lv">' + esc(listLevel(l)) + '</span>' +
        '<span>' + codes.length + ' 部</span>' +
        '<button type="button" class="ltxd-btn sm' + (l.liked ? ' primary' : '') + '" data-act="like-list" data-id="' + esc(l.id) + '">' + THUMB_SVG.replace('<svg', '<svg style="width:13px;height:13px;vertical-align:-2px;margin-right:3px"') + '赞 ' + (Number(l.likes) || 0) + '</button>' +
        (l.mine ? '<span style="color:#4ade80">我创建的</span>' : '') +
      '</div>' +
      (cards ? '<div class="ltxd-list-grid">' + cards + '</div>'
             : '<div class="ltxd-empty-sm">' + (codes.length ? '片单里的影片暂未收录到当前资源库' : '这个片单还是空的') + '</div>');
    openModalHTML(html);
  }
  function openListPicker(code) {
    state.modalView = { type: 'picker', code: code, lists: [] };
    openModalHTML(
      '<div class="ltxd-modal-head">' +
        '<div style="flex:1;min-width:0"><h3>加入片单</h3><p>把 ' + esc(code) + ' 收藏到你的片单，或新建一个片单</p></div>' +
        '<button type="button" class="ltxd-modal-close" data-act="close-modal" aria-label="关闭">×</button>' +
      '</div>' +
      '<div class="ltxd-pick-form">' +
        '<input type="text" maxlength="60" placeholder="新建片单标题，例如：我的收藏" data-el="newlist-title">' +
        '<button type="button" class="ltxd-btn sm primary" data-act="create-list">新建并收录</button>' +
      '</div>' +
      '<div class="ltxd-pick-list" data-el="pick-list"><div class="ltxd-empty-sm">正在加载我的片单…</div></div>'
    );
    api('/api/lists?mine=1&client=' + encodeURIComponent(getClient())).then(function (j) {
      if (!state.modalView || state.modalView.type !== 'picker' || state.modalView.code !== code) return;
      state.modalView.lists = Array.isArray(j.items) ? j.items : [];
      renderPickerList();
    }, function (e) {
      var box = state.modal && state.modal.querySelector('[data-el="pick-list"]');
      if (box) box.innerHTML = '<div class="ltxd-empty-sm">我的片单加载失败：' + esc(e && e.message || '') + '</div>';
    });
  }
  function renderPickerList() {
    var view = state.modalView;
    if (!view || view.type !== 'picker' || !state.modal) return;
    var box = state.modal.querySelector('[data-el="pick-list"]');
    if (!box) return;
    if (!view.lists.length) {
      box.innerHTML = '<div class="ltxd-empty-sm">还没有你自己的片单，输入标题新建一个吧</div>';
      return;
    }
    box.innerHTML = view.lists.map(function (l) {
      var has = Array.isArray(l.items) && l.items.indexOf(view.code) !== -1;
      return '<div class="ltxd-pick-row">' +
        '<div class="t"><b>' + esc(l.title || '未命名片单') + '</b><span>' + (Array.isArray(l.items) ? l.items.length : 0) + ' 部 · ' + (Number(l.likes) || 0) + ' 赞</span></div>' +
        '<button type="button" class="ltxd-btn sm' + (has ? '' : ' primary') + '" data-act="add-to-list" data-id="' + esc(l.id) + '"' + (has ? ' disabled' : '') + '>' + (has ? '已收录' : '加入') + '</button>' +
      '</div>';
    }).join('');
  }
  function updateListLocal(updated) {
    if (!updated || !updated.id) return;
    var arr = state.lists.items || [];
    for (var i = 0; i < arr.length; i++) {
      if (arr[i].id === updated.id) {
        var keepMine = arr[i].mine;
        arr[i] = updated;
        if (updated.mine == null) arr[i].mine = keepMine;
      }
    }
  }
  function onModalClick(e) {
    var md = state.modal;
    if (!md) return;
    if (e.target === md) { closeModal(); return; }
    var actEl = e.target.closest && e.target.closest('[data-act]');
    if (!actEl || !md.contains(actEl)) return;
    var act = actEl.getAttribute('data-act');
    if (act === 'close-modal') { closeModal(); return; }
    if (act === 'modal-goto') {
      var code = actEl.getAttribute('data-code');
      closeModal();
      if (code) openMovie(code, { push: true });
      return;
    }
    if (act === 'like-list') {
      var id = actEl.getAttribute('data-id');
      var cur = findList(id) || (state.modalView && state.modalView.list);
      if (!cur) return;
      api('/api/lists/like', { method: 'POST', body: { id: id, client: getClient(), like: !cur.liked } }).then(function (j) {
        var updated = j.item || Object.assign({}, cur, { likes: j.likes, liked: j.liked });
        updateListLocal(updated);
        if (state.modalView && state.modalView.type === 'detail' && state.modalView.id === id) renderListDetail(updated);
        renderLists();
      }, function () {});
      return;
    }
    if (act === 'create-list') {
      var view = state.modalView;
      if (!view || view.type !== 'picker') return;
      var inp = md.querySelector('[data-el="newlist-title"]');
      var title = inp ? inp.value.trim() : '';
      if (!title) { if (inp) { inp.focus(); inp.placeholder = '请先输入片单标题'; } return; }
      actEl.disabled = true;
      api('/api/lists', { method: 'POST', body: { title: title, desc: '', client: getClient(), items: [view.code] } }).then(function () {
        closeModal();
        if (state.currentCode) loadLists(state.currentCode);
      }, function (e) {
        actEl.disabled = false;
        var box = md.querySelector('[data-el="pick-list"]');
        if (box) box.insertAdjacentHTML('afterbegin', '<div class="ltxd-empty-sm" style="color:#f87171">创建失败：' + esc(e && e.message || '') + '</div>');
      });
      return;
    }
    if (act === 'add-to-list') {
      var view2 = state.modalView;
      if (!view2 || view2.type !== 'picker') return;
      var lid = actEl.getAttribute('data-id');
      actEl.disabled = true;
      api('/api/lists/items', { method: 'POST', body: { id: lid, client: getClient(), add: [view2.code] } }).then(function (j) {
        var updated = j.item;
        if (updated) updateListLocal(Object.assign({ mine: true }, updated));
        closeModal();
        if (state.currentCode) loadLists(state.currentCode);
      }, function (e) {
        actEl.disabled = false;
        var box = md.querySelector('[data-el="pick-list"]');
        if (box) box.insertAdjacentHTML('afterbegin', '<div class="ltxd-empty-sm" style="color:#f87171">加入失败：' + esc(e && e.message || '') + '</div>');
      });
      return;
    }
  }
  function openLightbox(src) {
    ensureShell();
    var lb = state.lightbox;
    lb.querySelector('img').src = src;
    lb.hidden = false;
    document.documentElement.classList.add('ltx-detail-open');
  }
  function closeLightbox() {
    if (!state.lightbox) return;
    state.lightbox.hidden = true;
    state.lightbox.querySelector('img').removeAttribute('src');
    if (!state.overlay || state.overlay.hidden) document.documentElement.classList.remove('ltx-detail-open');
  }

  /* ------------------------------ routing ------------------------------ */
  function openMovie(code, opts) {
    opts = opts || {};
    code = String(code || '').trim().toUpperCase();
    if (!code) return;
    ensureShell();
    var wasHidden = state.overlay.hidden;
    if (opts.push !== false) {
      var target = '/movie/' + encodeURIComponent(code);
      if (location.pathname + location.search !== target) {
        try { history.pushState({ ltxMovie: code }, '', target); state.pushedByUs = true; } catch (e) {}
      }
    }
    state.currentCode = code;
    state.overlay.hidden = false;
    document.documentElement.classList.add('ltx-detail-open');
    var top = state.overlay.querySelector('[data-el="topcode"]');
    if (top) top.textContent = code;
    // force reflow for fade-in
    void state.overlay.offsetWidth;
    state.overlay.classList.add('ltx-in');
    state.overlay.scrollTop = 0;
    if (wasHidden) state.lastListScroll = window.scrollY || 0;
    var qs = opts.qs || '';
    renderByCode(code, qs);
  }
  function hideOverlay() {
    if (!state.overlay) return;
    state.overlay.classList.remove('ltx-in');
    state.overlay.hidden = true;
    state.currentCode = null;
    state.comments.token++;
    state.lists.token++;
    closeModal();
    document.documentElement.classList.remove('ltx-detail-open');
    closeLightbox();
  }
  function closeDetail() {
    if (!state.overlay || state.overlay.hidden) return;
    var onMoviePath = /\/movie\//i.test(location.pathname);
    if (onMoviePath && state.pushedByUs && history.state && history.state.ltxMovie) {
      history.back();
      return;
    }
    if (onMoviePath) {
      try { history.replaceState(null, '', '/'); } catch (e) {}
    }
    state.pushedByUs = false;
    hideOverlay();
  }
  function syncFromLocation() {
    var code = codeFromPath(location.pathname);
    if (code) {
      state.pushedByUs = false;
      if (!state.overlay || state.overlay.hidden || state.currentCode !== code) {
        openMovie(code, { push: false });
      }
    } else {
      state.pushedByUs = false;
      if (state.overlay && !state.overlay.hidden) hideOverlay();
    }
  }

  /* ------------------------------ render ------------------------------ */
  function renderByCode(code, qs) {
    ensureShell();
    if (!state.movies) {
      state.wrap.innerHTML = '<div class="ltxd-state"><div class="ltxd-spinner"></div><div>正在加载影片信息…</div></div>';
      loadMovies().then(function () {
        if (state.currentCode === code) renderByCode(code, qs);
      }, function () {
        if (state.currentCode === code) {
          state.wrap.innerHTML = '<div class="ltxd-state"><div>影片数据加载失败，请检查网络后重试</div><button type="button" class="ltxd-btn primary" data-act="retry">重试</button></div>';
        }
      });
      return;
    }
    var it = state.movieMap[code];
    if (!it) {
      state.wrap.innerHTML =
        '<div class="ltxd-state">' +
          '<div style="font-size:30px;font-family:var(--font-mono,monospace);font-weight:700;color:#f4f4f6">' + esc(code) + '</div>' +
          '<div>资源库里没有找到这部影片</div>' +
          '<div style="display:flex;gap:10px;margin-top:6px"><button type="button" class="ltxd-btn primary" data-act="back">返回资源库</button></div>' +
        '</div>';
      return;
    }
    state.wrap.innerHTML = renderMovieHTML(it);
    if (qs === 'comments' || qs === 'comment') {
      setTimeout(function () {
        var sec = state.wrap.querySelector('#ltxd-comments-section');
        if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 30);
    }
    loadComments(it.code);
    loadLists(it.code);
  }

  function renderMovieHTML(it) {
    var code = String(it.code || '').toUpperCase();
    var links = [];
    if (Array.isArray(it.links)) links = links.concat(it.links);
    if (it.link) links.push(it.link);
    links = links.filter(function (x, i, a) { return x && a.indexOf(x) === i; });
    var actors = names(it.actors);
    if (!actors.length) actors = names(it.people);
    var genreItems = genreList(it);
    var score = fmtScore(it);
    var votes = it.votes != null ? Number(it.votes) : 0;
    var coverSrc = it.cover || '';
    var shotSrc = it.shot || '';
    var hasLinks = links.length > 0;
    var badgeHtml = '';
    if (it.pending || it.linkPending || it.missing) {
      badgeHtml += '<span class="ltxd-badge">' + (it.linkPending || it.pending ? '链接待确认' : '信息待确认') + '</span>';
    } else if (!it.linkPending && !it.pending) {
      badgeHtml += '<span class="ltxd-badge ok">资源已确认</span>';
    }
    if (it.subtitle) badgeHtml += '<span class="ltxd-badge sub">中文字幕</span>';

    var metaRows = [];
    if (it.date) metaRows.push(['发行日期', esc(String(it.date).slice(0, 10))]);
    if (it.maker) metaRows.push(['制作片商', '<a href="/?maker=' + encodeURIComponent(it.maker) + '">' + esc(it.maker) + '</a>']);
    if (it.director) metaRows.push(['导演', esc(names(it.director).join(' / ') || it.director)]);
    if (it.series) metaRows.push(['系列', esc(it.series)]);
    var sz = fmtSize(it.size);
    if (sz) metaRows.push(['文件大小', esc(sz)]);
    if (it.rawScore) metaRows.push(['JavDB 评分', esc(String(Number(it.rawScore).toFixed(2))) + (votes ? ' <span style="color:var(--text-muted)">(' + votes + ' 人评价)</span>' : '')]);
    var metaHtml = metaRows.length
      ? '<dl class="ltxd-meta">' + metaRows.map(function (r) {
          return '<div class="ltxd-meta-item"><dt>' + r[0] + '</dt><dd>' + r[1] + '</dd></div>';
        }).join('') + '</dl>'
      : '';

    var tagsHtml = '';
    if (actors.length) {
      tagsHtml += actors.map(function (a) {
        return '<a class="ltxd-tag actor" href="/?actor=' + encodeURIComponent(a) + '"><b>演员</b>' + esc(a) + '</a>';
      }).join('');
    }
    if (genreItems.length) {
      tagsHtml += genreItems.map(function (g) {
        return '<a class="ltxd-tag" href="/?genre=' + encodeURIComponent(g.value) + '"><b>类型</b>' + esc(g.label) + '</a>';
      }).join('');
    }
    if (tagsHtml) tagsHtml = '<div class="ltxd-tags">' + tagsHtml + '</div>';

    // links section
    var linksHtml = '';
    if (hasLinks) {
      linksHtml = '<div class="ltxd-links">' + links.map(function (l) {
        var k = kindOf(l, it);
        var label = k === 'magnet' ? 'magnet' : 'ed2k';
        var human = '';
        if (k === 'ed2k') {
          try {
            var parts = String(l).split('|');
            if (parts[2]) human = decodeURIComponent(parts[2]);
          } catch (e) { human = parts && parts[2] || ''; }
        } else {
          try { human = decodeURIComponent(String(l).match(/dn=([^&]+)/i)?.[1] || ''); } catch (e) {}
        }
        return '<div class="ltxd-link-row">' +
          '<span class="badge ' + (k === 'magnet' ? 'magnet' : '') + '">' + label + '</span>' +
          '<div class="txt" title="' + esc(human || l) + '">' + esc(l) + '</div>' +
          '<button type="button" class="ltxd-btn sm primary" data-act="copy" data-copy="' + esc(l) + '">复制链接</button>' +
          '<button type="button" class="ltxd-btn sm" data-act="openlink" data-copy="' + esc(l) + '">打开</button>' +
        '</div>';
      }).join('') +
      (it.subtitle ? '<div class="ltxd-link-row"><span class="badge srt">srt</span><div class="txt" title="' + esc(it.subtitle) + '">' + esc(it.subtitle) + '</div><a class="ltxd-btn sm" href="' + esc(it.subtitle) + '" target="_blank" rel="noopener noreferrer">下载字幕</a></div>' : '') +
      '</div>';
    } else if (it.subtitle) {
      linksHtml = '<div class="ltxd-links"><div class="ltxd-link-row"><span class="badge srt">srt</span><div class="txt" title="' + esc(it.subtitle) + '">' + esc(it.subtitle) + '</div><a class="ltxd-btn sm" href="' + esc(it.subtitle) + '" target="_blank" rel="noopener noreferrer">下载字幕</a></div></div>';
    } else {
      linksHtml = '<div class="ltxd-link-empty">暂无可用下载链接' + (it.linkPending || it.pending ? '，等待补充确认' : '') + '</div>';
    }

    // shots
    var shotsHtml = '';
    if (shotSrc) {
      shotsHtml =
        '<div class="ltxd-shots">' +
          '<div class="ltxd-shot" data-act="zoom" data-src="' + esc(shotSrc) + '"><img loading="lazy" src="' + esc(shotSrc) + '" alt="' + esc(code) + ' 预览截图" referrerpolicy="no-referrer" onerror="this.closest(\'.ltxd-shot\').style.display=\'none\'"></div>' +
        '</div>' +
        '<div class="ltxd-shots-bar"><button type="button" class="ltxd-btn sm" data-act="toggle-shots">展开完整截图</button></div>';
    } else {
      shotsHtml = '<div class="ltxd-shots-empty">暂无预览截图</div>';
    }

    var actionsHtml = '<div class="ltxd-actions">' +
      (links[0] ? '<button type="button" class="ltxd-btn primary" data-act="copy" data-copy="' + esc(links[0]) + '"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>复制下载链接</button>' : '') +
      '<button type="button" class="ltxd-btn" data-act="jump-comments"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>评论</button>' +
      (it.url ? '<a class="ltxd-btn" href="' + esc(it.url) + '" target="_blank" rel="noopener noreferrer">JavDB 页面 ↗</a>' : '') +
      '</div>';

    var titleZh = it.title_zh && it.title && it.title_zh !== it.title ? '<p class="ltxd-title-zh">' + esc(it.title_zh) + '</p>' : '';
    var titleMain = it.title || it.title_zh || code;

    return '' +
      '<div class="ltxd-hero">' +
        '<div class="ltxd-poster" data-act="zoom" data-src="' + esc(coverSrc || shotSrc || '') + '">' +
          (coverSrc ? '<img src="' + esc(coverSrc) + '" alt="' + esc(code) + ' 封面" referrerpolicy="no-referrer" onerror="this.style.display=\'none\';this.nextElementSibling&&(this.nextElementSibling.style.display=\'flex\')">' : '') +
          '<div class="ltxd-poster-ph" style="' + (coverSrc ? 'display:none' : '') + '"><span>' + esc(code.split('-')[0] || code) + '</span><b>' + esc(code.split('-').slice(1).join('-') || '') + '</b></div>' +
          (score ? '<span class="ltxd-score">★ ' + esc(score) + (votes ? '<small>' + votes + '人</small>' : '') + '</span>' : '') +
        '</div>' +
        '<div class="ltxd-info">' +
          '<div class="ltxd-code-row">' +
            '<button type="button" class="ltxd-code" data-act="copy" data-copy="' + esc(code) + '" title="点击复制番号">' + esc(code) + '</button>' +
            badgeHtml +
          '</div>' +
          '<h1 class="ltxd-title">' + esc(titleMain) + '</h1>' +
          titleZh +
          metaHtml +
          tagsHtml +
          actionsHtml +
        '</div>' +
      '</div>' +

      '<section class="ltxd-section">' +
        '<div class="ltxd-sec-head"><h2>资源链接</h2><span class="ltxd-sec-count">' + (links.length ? links.length + ' 个' : '暂无') + '</span>' + (it.subtitle ? '<span class="ltxd-sec-tip">含中文字幕</span>' : '') + '</div>' +
        linksHtml +
      '</section>' +

      '<section class="ltxd-section">' +
        '<div class="ltxd-sec-head"><h2>预览截图</h2>' + (shotSrc ? '<span class="ltxd-sec-tip">点击图片可全屏查看</span>' : '') + '</div>' +
        shotsHtml +
      '</section>' +

      '<section class="ltxd-section" id="ltxd-comments-section">' +
        '<div class="ltxd-sec-head"><h2>评论</h2><span class="ltxd-sec-count" data-el="ccount">…</span><span class="ltxd-spacer"></span></div>' +
        '<div class="ltxd-comments" data-el="comments"></div>' +
      '</section>' +

      '<section class="ltxd-section" id="ltxd-lists-section">' +
        '<div class="ltxd-sec-head"><h2>收录此片的片单</h2><span class="ltxd-sec-count" data-el="lcount">…</span><span class="ltxd-spacer"></span><button type="button" class="ltxd-btn sm" data-act="add-to-list">＋ 加入片单</button></div>' +
        '<div class="ltxd-lists-row" data-el="lists"></div>' +
      '</section>' +

      '<section class="ltxd-section" id="ltxd-similar-section">' +
        '<div class="ltxd-sec-head"><h2>相似影片</h2></div>' +
        '<div class="ltxd-similar-grid" data-el="similar"></div>' +
      '</section>';
  }

  function renderSimilar(it) {
    var box = state.wrap.querySelector('[data-el="similar"]');
    if (!box) return;
    var actors = names(it.actors);
    if (!actors.length) actors = names(it.people);
    var actorSet = {};
    actors.forEach(function (a) { actorSet[a] = true; });
    var genreSet = {};
    genreList(it).forEach(function (g) { genreSet[g.label] = true; });
    var self = String(it.code).toUpperCase();
    var seed = String(it.date || '').slice(0, 4);
    var scored = [];
    for (var i = 0; i < state.movies.length; i++) {
      var m = state.movies[i];
      if (!m || !m.code || !m.cover) continue;
      var mc = String(m.code).toUpperCase();
      if (mc === self) continue;
      var s = 0;
      var ma = names(m.actors);
      if (!ma.length) ma = names(m.people);
      for (var j = 0; j < ma.length; j++) if (actorSet[ma[j]]) s += 6;
      if (it.maker && m.maker && it.maker === m.maker) s += 2;
      if (it.series && m.series && it.series === m.series) s += 4;
      var mg = genreList(m);
      for (var k = 0; k < mg.length; k++) {
        if (genreSet[mg[k].label]) s += 0.6;
      }
      if (seed && String(m.date || '').slice(0, 4) === seed) s += 0.4;
      s += (Number(m.score) || 0) * 0.05;
      if (s > 0.5) scored.push({ m: m, s: s });
    }
    scored.sort(function (a, b) { return b.s - a.s; });
    var top = scored.slice(0, 8);
    if (!top.length) {
      box.innerHTML = '<div class="ltxd-shots-empty" style="grid-column:1/-1">暂无相似推荐</div>';
      return;
    }
    box.innerHTML = top.map(function (x) {
      var m = x.m;
      return '<button type="button" class="ltxd-sim-card" data-act="goto" data-code="' + esc(m.code) + '">' +
        '<div class="ltxd-sim-cover">' +
          '<img loading="lazy" src="' + esc(m.cover) + '" alt="' + esc(m.code) + '" referrerpolicy="no-referrer">' +
          '<span class="ltxd-sim-code">' + esc(m.code) + '</span>' +
        '</div>' +
        '<div class="ltxd-sim-title">' + esc(m.title_zh || m.title || m.code) + '</div>' +
      '</button>';
    }).join('');
  }

  /* ------------------------------ comments ------------------------------ */
  function loadComments(code) {
    var st = state.comments;
    var token = ++st.token;
    st.items = []; st.loading = true; st.error = null; st.code = code; st.cooldown = 0;
    var box = state.wrap.querySelector('[data-el="comments"]');
    st.listEl = box;
    st.countEl = state.wrap.querySelector('[data-el="ccount"]');
    if (box) {
      box.innerHTML = commentShellHTML();
      var loadingList = box.querySelector('[data-el="clist"]');
      if (loadingList) loadingList.innerHTML = '<div class="ltxd-comments-msg"><div class="ltxd-spinner" style="width:18px;height:18px;border-width:2px"></div>正在加载评论…</div>';
    }
    api('/api/comments?code=' + encodeURIComponent(code) + '&client=' + encodeURIComponent(getClient()))
      .then(function (j) {
        if (token !== st.token) return;
        st.loading = false;
        st.items = Array.isArray(j.items) ? j.items : (j.data && j.data.items) || [];
        st.key = j.key || '';
        st.cooldown = Number(j.cooldown) || 0;
        renderComments();
      }, function (e) {
        if (token !== st.token) return;
        st.loading = false;
        st.error = e && e.status ? ('HTTP ' + e.status) : (e.message || '网络错误');
        renderComments();
      });
  }
  function commentShellHTML() {
    return '<div class="ltxd-comment-form">' +
      '<textarea data-el="cinput" maxlength="500" placeholder="说点什么…（发表后所有访客可见）"></textarea>' +
      '<div class="ltxd-form-foot">' +
        '<span class="tip" data-el="chint">Ctrl / ⌘ + Enter 快速发表，最多 500 字</span>' +
        '<span class="ltxd-form-msg" data-el="cmsg"></span>' +
        '<button type="button" class="ltxd-btn primary sm" data-act="post-comment">发表评论</button>' +
      '</div>' +
    '</div>' +
    '<div class="ltxd-comment-list" data-el="clist"></div>';
  }
  function renderComments() {
    var st = state.comments;
    var box = st.listEl || state.wrap.querySelector('[data-el="comments"]');
    if (!box) return;
    if (st.countEl) st.countEl.textContent = st.loading ? '…' : (st.items.length + ' 条');
    if (!box.querySelector('[data-el="clist"]')) box.innerHTML = commentShellHTML();
    var list = box.querySelector('[data-el="clist"]');
    if (st.loading) {
      list.innerHTML = '<div class="ltxd-comments-msg"><div class="ltxd-spinner" style="width:18px;height:18px;border-width:2px"></div>正在加载评论…</div>';
      return;
    }
    if (st.error) {
      list.innerHTML = '<div class="ltxd-comments-msg"><span style="color:#f87171">评论读取失败：' + esc(st.error) + '</span><button type="button" class="ltxd-btn sm" data-act="retry-comments">重试</button></div>';
      return;
    }
    if (!st.items.length) {
      list.innerHTML = '<div class="ltxd-comment-empty">还没有评论，来发表第一条吧～</div>';
      return;
    }
    var sorted = st.items.slice().sort(function (a, b) { return Number(b.id) - Number(a.id); });
    list.innerHTML = sorted.map(function (c) {
      var mine = !!c.mine;
      var name = mine ? '我' : ('访客 ' + String(c.client || 'anon').slice(-4));
      var liked = !!c.liked;
      return '<div class="ltxd-comment' + (mine ? ' mine' : '') + '" data-cid="' + esc(c.id) + '">' +
        '<div class="ltxd-avatar">' + esc((name.replace('访客 ', '').slice(0, 1) || '客').toUpperCase()) + '</div>' +
        '<div class="ltxd-comment-body">' +
          '<div class="ltxd-comment-meta">' +
            '<span class="name">' + esc(name) + '</span>' +
            (mine ? '<span class="badge-me">我的评论</span>' : '') +
            '<span>' + esc(fmtDate(c.created_at)) + '</span>' +
          '</div>' +
          '<div class="ltxd-comment-text">' + esc(c.body) + '</div>' +
          '<div class="ltxd-comment-ops">' +
            '<button type="button" class="ltxd-op' + (liked ? ' liked' : '') + '" data-act="like" data-cid="' + esc(c.id) + '" data-like="' + (liked ? '0' : '1') + '">' +
              '<svg viewBox="0 0 24 24" fill="' + (liked ? 'currentColor' : 'none') + '" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>' +
              '<span>赞</span><span data-el="likes">' + (Number(c.likes) || 0) + '</span>' +
            '</button>' +
            (mine ? '<button type="button" class="ltxd-op danger" data-act="delete" data-cid="' + esc(c.id) + '">删除</button>' : '') +
          '</div>' +
        '</div>' +
      '</div>';
    }).join('');
  }
  function setFormMsg(text, ok) {
    var el = state.wrap.querySelector('[data-el="cmsg"]');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'ltxd-form-msg' + (ok ? ' ok' : '');
  }
  function postComment() {
    var st = state.comments;
    if (!st.code) return;
    var input = state.wrap.querySelector('[data-el="cinput"]');
    if (!input) return;
    var body = input.value.trim();
    if (!body) { setFormMsg('写点内容再发表吧'); input.focus(); return; }
    if (body.length > 500) { setFormMsg('最多 500 字'); return; }
    var btn = state.wrap.querySelector('[data-act="post-comment"]');
    if (btn) { btn.disabled = true; btn.style.opacity = '0.6'; }
    setFormMsg('发表中…', true);
    var code = st.code;
    var token = st.token;
    api('/api/comments', { method: 'POST', body: { code: code, body: body, typing: 0, hp: '', client: getClient() } })
      .then(function (j) {
        if (token !== st.token) return;
        var created = j && j.item ? j.item : j;
        if (created && created.id != null) {
          if (typeof created.liked !== 'boolean') created.liked = false;
          created.mine = true;
          st.items.push(created);
        }
        input.value = '';
        renderComments();
        setFormMsg('已发表', true);
        if (btn) { btn.disabled = false; btn.style.opacity = ''; }
      }, function (e) {
        if (token !== st.token) return;
        var msg = '发表失败：' + (e.message || '网络错误');
        if (e.status === 429) {
          var sec = Number(e.payload && (e.payload.retryAfter || e.payload.retry_after)) || 0;
          msg = '发表太快了，请 ' + (sec || 30) + ' 秒后再试';
        } else if (e.message === 'missing code or body') {
          msg = '内容不能为空';
        }
        setFormMsg(msg);
        if (btn) { btn.disabled = false; btn.style.opacity = ''; }
      });
  }
  function likeComment(cid, like, btn) {
    var st = state.comments;
    if (!btn || btn.disabled) return;
    btn.disabled = true;
    api('/api/comments/like', { method: 'POST', body: { id: String(cid), like: !!like, client: getClient() } })
      .then(function (j) {
        var c = st.items.find(function (x) { return String(x.id) === String(cid); });
        if (c) { c.likes = Number(j.likes != null ? j.likes : c.likes); c.liked = !!j.liked; }
        renderComments();
      }, function () { btn.disabled = false; });
  }
  function deleteComment(cid, btn) {
    var st = state.comments;
    if (!btn) return;
    if (!btn.classList.contains('confirm')) {
      btn.classList.add('confirm');
      btn.textContent = '确认删除？';
      setTimeout(function () { if (btn && btn.isConnected) { btn.classList.remove('confirm'); btn.textContent = '删除'; } }, 3000);
      return;
    }
    btn.disabled = true;
    api('/api/comments/delete', { method: 'POST', body: { id: String(cid), client: getClient() } })
      .then(function () {
        st.items = st.items.filter(function (x) { return String(x.id) !== String(cid); });
        renderComments();
      }, function (e) {
        btn.disabled = false;
        setFormMsg(e.status === 401 ? '只能删除自己的评论' : ('删除失败：' + (e.message || '网络错误')));
      });
  }

  /* ------------------------------ events ------------------------------ */
  function onOverlayClick(e) {
    var t = e.target;
    var actEl = t.closest && t.closest('[data-act]');
    if (!actEl || !state.overlay.contains(actEl)) return;
    var act = actEl.getAttribute('data-act');
    if (act === 'back') { closeDetail(); return; }
    if (act === 'retry') { if (state.currentCode) renderByCode(state.currentCode, ''); return; }
    if (act === 'copy') {
      var text = actEl.getAttribute('data-copy') || '';
      copyText(text).then(function (ok) {
        if (!ok) return;
        var old = actEl.innerHTML;
        actEl.classList.add('copied');
        if (actEl.classList.contains('ltxd-code')) {
          actEl.textContent = '已复制 ✓';
        } else {
          actEl.textContent = '已复制 ✓';
        }
        setTimeout(function () { if (actEl.isConnected) { actEl.innerHTML = old; actEl.classList.remove('copied'); } }, 1600);
      });
      return;
    }
    if (act === 'openlink') {
      var link = actEl.getAttribute('data-copy') || '';
      // ed2k/magnet 交给协议处理器；空闲时给出提示
      try { window.location.href = link; } catch (err) {}
      return;
    }
    if (act === 'zoom') {
      var src = actEl.getAttribute('data-src') || '';
      if (src) openLightbox(src);
      return;
    }
    if (act === 'toggle-shots') {
      var shots = state.wrap.querySelectorAll('.ltxd-shot');
      var expanded = false;
      shots.forEach(function (s) { s.classList.toggle('expanded'); expanded = s.classList.contains('expanded'); });
      actEl.textContent = expanded ? '收起截图' : '展开完整截图';
      return;
    }
    if (act === 'jump-comments') {
      var sec = state.wrap.querySelector('#ltxd-comments-section');
      if (sec) {
        sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
        setTimeout(function () { var inp = state.wrap.querySelector('[data-el="cinput"]'); if (inp) inp.focus(); }, 350);
      }
      return;
    }
    if (act === 'goto') {
      var code = actEl.getAttribute('data-code');
      if (code) openMovie(code);
      return;
    }
    if (act === 'post-comment') { postComment(); return; }
    if (act === 'retry-comments') { if (state.currentCode) loadComments(state.currentCode); return; }
    if (act === 'like') { likeComment(actEl.getAttribute('data-cid'), actEl.getAttribute('data-like') === '1', actEl); return; }
    if (act === 'delete') { deleteComment(actEl.getAttribute('data-cid'), actEl); return; }
    if (act === 'open-list') {
      var lid = actEl.getAttribute('data-id');
      var list = findList(lid);
      if (list) renderListDetail(list);
      return;
    }
    if (act === 'add-to-list') {
      if (state.currentCode) openListPicker(state.currentCode);
      return;
    }
    if (act === 'retry-lists') { if (state.currentCode) loadLists(state.currentCode); return; }
  }

  function onDocKeydown(e) {
    if (e.key === 'Escape') {
      if (state.modal && !state.modal.hidden) { closeModal(); return; }
      if (state.lightbox && !state.lightbox.hidden) { closeLightbox(); return; }
      if (state.overlay && !state.overlay.hidden) closeDetail();
    }
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      if (state.overlay && !state.overlay.hidden && e.target && e.target.matches && e.target.matches('[data-el="cinput"]')) {
        e.preventDefault();
        postComment();
      }
    }
  }

  // 卡片封面 / 标题 / 评论数 点击 -> 详情页（捕获阶段，抢在 Vue 处理之前）
  function hookCards() {
    document.addEventListener('click', function (e) {
      if (state.overlay && !state.overlay.hidden) return;
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      var t = e.target;
      if (!t || !t.closest) return;
      var card = t.closest('article.card.clickable[data-code], .card.clickable[data-code]');
      if (!card) return;
      var hit = t.closest('.cover-btn, .title-btn, .cmt');
      if (!hit || !card.contains(hit)) return;
      // 忽略卡片之外的弹窗
      if (hit.closest('.xd-modal, .xdp-mask, dialog, [role="dialog"]')) return;
      var code = card.getAttribute('data-code');
      if (!code) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.stopImmediatePropagation) e.stopImmediatePropagation();
      var qs = hit.classList.contains('cmt') ? 'comments' : '';
      openMovie(code, { push: true, qs: qs });
    }, true);
  }

  function boot() {
    ensureShell();
    hookCards();
    document.addEventListener('keydown', onDocKeydown);
    window.addEventListener('popstate', syncFromLocation);
    // 首屏直接打开 /movie/CODE
    syncFromLocation();
    // 首页闲置时预取影片数据并写入缓存，用户点开详情页时秒开
    var onMoviePath = /\/movie\//i.test(location.pathname);
    if (!onMoviePath) {
      setTimeout(function () {
        if (!state.movies) loadMovies().catch(function () {});
      }, 1200);
    }
  }

  // 在 renderByCode 之后计算相似推荐：用 MutationObserver 简化，等 comments 加载后计算
  var origRenderByCode = renderByCode;
  renderByCode = function (code, qs) {
    origRenderByCode(code, qs);
    if (state.movieMap && state.movieMap[code]) {
      var target = state.movieMap[code];
      setTimeout(function () {
        if (state.currentCode === code) {
          try { renderSimilar(target); } catch (e) {}
        }
      }, 20);
    }
  };

  window.LTXDetail = {
    open: function (code) { openMovie(code, { push: true }); },
    close: closeDetail,
    get current() { return state.currentCode; },
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
