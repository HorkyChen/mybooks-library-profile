(function () {
  var API = '/api/toolbox/tool/library_profile/stats';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function pct(a, b) { return b ? (a / b * 100) : 0; }
  function fmtPct(v, d) { return (Math.round(v * (d || 1)) + '').replace(/\.0$/, ''); }

  function applyTheme(t) {
    document.body.classList.toggle('dark', t === 'dark');
    var meta = document.querySelector('meta[name="color-scheme"]');
    if (!meta) { meta = document.createElement('meta'); meta.name = 'color-scheme'; document.head.appendChild(meta); }
    meta.content = t === 'dark' ? 'dark' : 'light';
  }
  try {
    if (window.MyBooksToolBridge) {
      applyTheme(MyBooksToolBridge.theme);
      if (MyBooksToolBridge.onThemeChange) MyBooksToolBridge.onThemeChange(applyTheme);
    } else {
      applyTheme(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    }
  } catch (e) { /* 主题失败不影响统计展示 */ }

  function notify(msg, level) {
    try { if (window.MyBooksToolBridge && MyBooksToolBridge.notify) { MyBooksToolBridge.notify(msg, level || 'error'); return; } } catch (e) {}
  }

  function skel(w) { return '<span class="skel skel-line" style="width:' + w + '%"></span>'; }

  function initSkeleton() {
    var i, k = [];
    for (i = 0; i < 6; i++) {
      k.push('<div class="kpi">' +
        '<div class="skel skel-line" style="height:26px;width:58%"></div>' +
        '<div class="skel skel-line" style="width:84%"></div>' +
        '<div class="skel skel-line" style="width:52%;margin-bottom:0"></div></div>');
    }
    document.getElementById('kpis').innerHTML = k.join('');

    var q = [];
    for (i = 0; i < 5; i++) {
      q.push('<div class="qrow"><span class="qname">' + skel(74) + '</span>' +
        '<div class="qtrack"><span class="skel" style="height:100%;width:' + (66 - i * 11) + '%"></span></div>' +
        '<span class="qnum">' + skel(82) + '</span></div>');
    }
    document.getElementById('qrows').innerHTML = q.join('');

    var vb = [];
    for (i = 0; i < 10; i++) {
      vb.push('<div class="vbar-wrap"><span class="skel" style="height:' +
        (26 + (i % 5) * 22) + 'px;width:100%;max-width:40px"></span></div>');
    }
    document.getElementById('vbars').innerHTML = vb.join('');

    function rows(n) {
      var s = [], j;
      for (j = 0; j < n; j++) {
        s.push('<div class="skel skel-line" style="width:' + (72 + (j % 3) * 12) + '%"></div>');
      }
      return s.join('');
    }
    document.getElementById('tagbars').innerHTML = rows(7);
    document.getElementById('aubars').innerHTML = rows(7);
    document.getElementById('toplist').innerHTML = rows(6);
    document.getElementById('recentlist').innerHTML = rows(6);
    document.getElementById('segtbody').innerHTML =
      '<tr><td colspan="7">' + rows(3) + '</td></tr>';

    var tr = document.getElementById('trend');
    tr.innerHTML = '<rect x="46" y="20" width="654" height="200" rx="10" ' +
      'fill="currentColor" opacity="0.07"></rect>';
  }

  function buildDigest(d) {
    var items = [];
    var unrated = d.total - d.rated;

    items.push(['规模', '全库 <b>' + d.total + '</b> 本，涉及 <b>' + d.authors +
      '</b> 位作者、<b>' + d.tags + '</b> 个标签。其中 <b>' + d.rated +
      '</b> 本有评分（占 <b>' + fmtPct(d.rated_pct) + '%</b>），<b>' + unrated +
      '</b> 本尚无评分。']);

    var dist = (d.rating_dist || []).filter(function (x) { return x.count > 0; });
    var peakCount = dist.reduce(function (m, x) { return x.count > m ? x.count : m; }, 0);
    var peakScores = dist.filter(function (x) { return x.count === peakCount; })
      .map(function (x) { return x.score; })
      .sort(function (a, b) { return b - a; });
    var peakText = '';
    if (peakScores.length === 1) {
      peakText = '单档最集中在 <b>' + peakScores[0] + ' 分</b>（' + peakCount + ' 本）。';
    } else if (peakScores.length === 2) {
      peakText = '<b>' + peakScores[0] + ' 分与 ' + peakScores[1] +
        ' 分</b>并列最多（各 ' + peakCount + ' 本）。';
    } else if (peakScores.length > 2) {
      peakText = '<b>' + peakScores.length + ' 档并列最多</b>（' +
        peakScores.join('、') + ' 分，各 ' + peakCount + ' 本）。';
    }
    items.push(['质量', '有评分的 ' + d.rated + ' 本均分 <b>' + d.avg +
      '</b> / 10；8 分以上 <b>' + d.hi8 + '</b> 本（占有评分 <b>' +
      fmtPct(d.hi8_pct_of_rated) + '%</b>），9-10 分 <b>' + d.hi9 + '</b> 本。' +
      peakText]);

    items.push(['卫生', '<b>' + d.no_tag + '</b> 本无任何标签，<b>' + d.junk +
      '</b> 本带广告/引流类水印标签，<b>' + d.no_comments + '</b> 本缺简介。']);

    var segs = (d.segments || []).filter(function (s) { return s.rated > 0; });
    if (segs.length >= 2) {
      var f = segs[0], l = segs[segs.length - 1];
      var diff = Math.round((l.avg - f.avg) * 100) / 100;
      var dir = diff > 0.3 ? '走高' : (diff < -0.3 ? '走低' : '基本持平');
      items.push(['趋势', '按入库顺序分 ' + (d.segments || []).length +
        ' 段，首段（' + f.label + '）均分 <b>' + f.avg + '</b>，末段（' + l.label +
        '）<b>' + l.avg + '</b>，整体' + dir + '（<b>' + (diff > 0 ? '+' : '') + diff +
        '</b>）。末段仅 ' + l.rated + '/' + l.n + ' 本有评分，样本偏少，趋势仅供参考。']);
    }

    var tg = (d.top_tags || []).slice(0, 3);
    if (tg.length) {
      items.push(['主题', '关联书籍最多的标签：' +
        tg.map(function (t) { return esc(t.name) + '（' + t.count + '）'; }).join('、') + '。']);
    }

    return '<h2>画像速读</h2><div class="desc" style="margin-bottom:10px">' +
      '以下结论由本次统计结果自动生成，数字随数据变化，不做人工修饰。</div><ul>' +
      items.map(function (it) {
        return '<li><span class="k">' + it[0] + '</span><span class="v">' + it[1] + '</span></li>';
      }).join('') + '</ul>';
  }

  function kpi(val, label, sub, teal, pct) {
    return '<div class="kpi' + (teal ? ' teal' : '') + '"><div class="kpi-val">' + val +
      (pct ? '<span class="kpi-pct">' + esc(pct) + '</span>' : '') + '</div>' +
      '<div class="kpi-label">' + esc(label) + '</div><div class="kpi-sub">' + esc(sub) + '</div></div>';
  }

  function qrow(name, num, total, color) {
    var p = pct(num, total);
    return '<div class="qrow"><span class="qname">' + esc(name) + '</span>' +
      '<div class="qtrack"><div class="qfill" style="width:' + p.toFixed(2) + '%;background:' + color + '"></div></div>' +
      '<span class="qnum">' + num + ' <em>/ ' + total + ' · ' + p.toFixed(1) + '%</em></span></div>';
  }

  function render(d) {
    finished = true;
    if (skelTimer) { clearTimeout(skelTimer); skelTimer = null; }
    document.getElementById('genAt').textContent = d.generated_at;
    document.getElementById('genTotal').textContent = d.total;
    // 如实标注数据是本次算的、还是几秒前的缓存，不再用「实时数据」含糊带过
    var tagEl = document.getElementById('srcTag');
    if (tagEl) {
      if (d.cached) {
        tagEl.textContent = '缓存 ' + fmtPct(d.cache_age || 0) + ' 秒前';
        tagEl.classList.add('muted');
      } else {
        tagEl.textContent = '本次计算';
        tagEl.classList.remove('muted');
      }
    }
    var costEl = document.getElementById('costMs');
    if (costEl) {
      costEl.textContent = (typeof d.compute_ms === 'number') ? (d.compute_ms + ' ms') : '—';
    }

    var dg = document.getElementById('digest');
    dg.innerHTML = buildDigest(d);
    dg.style.display = '';

    document.getElementById('kpis').innerHTML =
      kpi(d.total, '藏书总量', 'Core API 全库', false) +
      kpi(d.authors, '作者', '按名称去重', false) +
      kpi(d.tags, '标签', '按名称去重', false) +
      kpi(d.rated, '有评分', '分母=全库', true, fmtPct(d.rated_pct) + '%') +
      kpi(d.avg, '平均评分', '满分 10', true) +
      kpi(d.hi8, '8 分以上', '分母=有评分', true, fmtPct(d.hi8_pct_of_rated) + '%');

    var total = d.total;
    document.getElementById('qdesc').textContent = '分母均为全库 ' + total + ' 本。';
    document.getElementById('qrows').innerHTML =
      qrow('有评分', d.rated, total, '#2f6fed') +
      qrow('8 分以上', d.hi8, total, '#1f9d8a') +
      qrow('9-10 分', d.hi9, total, '#12796b') +
      qrow('无标签', d.no_tag, total, '#e0a020') +
      qrow('广告水印标签', d.junk, total, '#d9633b');

    var warn = document.getElementById('qwarn');
    if (d.junk > 0 || d.no_tag > 0) {
      warn.style.display = '';
      warn.textContent = '共 ' + d.junk + ' 本带广告/引流类水印标签、' + d.no_tag + ' 本完全无标签、' + d.no_comments + ' 本缺简介。';
    } else { warn.style.display = 'none'; }

    document.getElementById('rdesc').textContent =
      '仅统计有评分的 ' + d.rated + ' 本（占全库 ' + total + ' 本的 ' + fmtPct(d.rated_pct) + '%）。均分 ' + d.avg + ' / 10。';

    var dist = (d.rating_dist || []).filter(function (x) { return x.count > 0; });
    var dmax = 1;
    dist.forEach(function (x) { if (x.count > dmax) dmax = x.count; });
    document.getElementById('vbars').innerHTML = dist.length ? dist.map(function (x) {
      var h = Math.max(3, x.count / dmax * 150);
      return '<div class="vbar-wrap"><div class="vbar" style="height:' + h.toFixed(1) + 'px" title="' +
        x.score + ' 分：' + x.count + ' 本"><span class="vbar-num">' + x.count +
        '</span></div><div class="vbar-label">' + x.score + '</div></div>';
    }).join('') : '<div class="state">暂无评分数据</div>';

    renderTrend(d.segments || []);

    var tagMax = (d.top_tags[0] || { count: 1 }).count || 1;
    document.getElementById('tagdesc').textContent = '共 ' + d.tags + ' 个标签，按关联书籍数排序。';
    document.getElementById('tagbars').innerHTML = (d.top_tags || []).map(function (t) {
      return '<div class="barrow"><span class="barname" title="' + esc(t.name) + '">' + esc(t.name) + '</span>' +
        '<div class="bartrack"><div class="barfill" style="width:' + pct(t.count, tagMax).toFixed(2) + '%"></div></div>' +
        '<span class="barnum">' + t.count + '</span></div>';
    }).join('');

    var auMax = (d.top_authors[0] || { count: 1 }).count || 1;
    document.getElementById('audesc').textContent = '共 ' + d.authors + ' 位作者，按藏书量排序。';
    document.getElementById('aubars').innerHTML = (d.top_authors || []).map(function (a) {
      return '<div class="barrow"><span class="barname" title="' + esc(a.name) + '">' + esc(a.name) + '</span>' +
        '<div class="bartrack"><div class="barfill au" style="width:' + pct(a.count, auMax).toFixed(2) + '%"></div></div>' +
        '<span class="barnum">' + a.count + '</span></div>';
    }).join('');

    var tops = (d.top_books || []).slice(0, 12);
    document.getElementById('topdesc').textContent = '评分 ≥ 9 分，按分数降序取前 ' + tops.length + ' 本。';
    document.getElementById('toplist').innerHTML = tops.map(function (b, i) {
      return '<li><span class="rid">' + (i + 1) + '</span><span class="rate">' + b.rating + '</span>' +
        '<span class="bt" title="' + esc(b.title) + '">' + esc(b.title) + '</span>' +
        '<span class="au">' + esc((b.authors || []).join('、')) + '</span></li>';
    }).join('') || '<li><span class="bt">暂无 9 分以上书籍</span></li>';

    document.getElementById('recentdesc').innerHTML = '按 id 倒序取最近入库的 ' + (d.recent || []).length +
      ' 本<span class="only-wide">，红色标签为水印/引流类</span>。';
    var junkPat = (d.junk_pattern || []).map(function (k) { return k.toLowerCase(); });
    function isJunk(t) {
      var low = String(t).toLowerCase();
      return junkPat.some(function (k) { return low.indexOf(k) >= 0; });
    }
    document.getElementById('recentlist').innerHTML = (d.recent || []).map(function (b) {
      var tags = (b.tags || []).slice(0, 3).join('、');
      var cls = (b.tags || []).some(isJunk) ? 'tg junk' : 'tg';
      return '<li><span class="rid">' + b.id + '</span>' +
        '<span class="bt" title="' + esc(b.title) + '">' + esc(b.title) + '</span>' +
        '<span class="au">' + esc((b.authors || []).join('、')) + '</span>' +
        '<span class="' + cls + '">' + esc(tags || '无标签') + '</span></li>';
    }).join('') || '<li><span class="bt">暂无数据</span></li>';

    document.getElementById('footer').innerHTML =
      '<b>统计口径</b>：全部数据经 MyBooks Core API 实时读取，不直接访问 metadata.db。<br>' +
      '· 评分：Calibre rating 字段 0-10，0 视为未评分；「8 分以上」分母为有评分的 ' + d.rated + ' 本。<br>' +
      '· 水印标签：按关键词（' + esc((d.junk_pattern || []).join(' / ')) + '）匹配，可能误判正常书名标签。<br>' +
      '· 分段趋势：按实际 book id 升序每 150 本切一段，段内 id 可能不连续，后段新入库书籍评分覆盖低，存在样本偏差。<br>' +
      '· 生成时间：' + esc(d.generated_at) + '，统计结果服务端缓存 ' +
      (d.cache_ttl || 10) + ' 秒；本次' +
      (d.cached ? '命中缓存（' + fmtPct(d.cache_age || 0) + ' 秒前算的）' : '重新计算') + '。';

    done();
  }

  function renderTrend(segs) {
    if (!segs.length) {
      document.getElementById('trend').innerHTML =
        '<text x="360" y="130" class="axis">暂无分段数据</text>';
      document.getElementById('segtbody').innerHTML =
        '<tr><td colspan="7">暂无分段数据</td></tr>';
      return;
    }
    var padL = 46, padT = 20, plotW = 654, plotH = 200, bottom = padT + plotH;
    var n = segs.length;
    function xAt(i) { return padL + (i + 0.5) * (plotW / n); }
    function yAvg(v) { return bottom - (v / 10) * plotH; }
    function yPct(v) { return bottom - (v / 100) * plotH; }

    var out = [];
    var ticks = [0, 2, 4, 6, 8, 10];
    ticks.forEach(function (t) {
      var y = yAvg(t).toFixed(1);
      out.push('<line x1="' + padL + '" y1="' + y + '" x2="' + (padL + plotW) + '" y2="' + y + '" class="grid"/>');
      out.push('<text x="' + (padL - 8) + '" y="' + (parseFloat(y) + 4).toFixed(1) + '" class="axis">' + t + '</text>');
    });

    var avgPts = segs.map(function (s, i) { return xAt(i).toFixed(1) + ',' + yAvg(s.avg).toFixed(1); });
    var pctPts = segs.map(function (s, i) { return xAt(i).toFixed(1) + ',' + yPct(s.hi8pct).toFixed(1); });

    var area = 'M ' + xAt(0).toFixed(1) + ',' + bottom.toFixed(1) +
      ' L ' + avgPts.join(' L ') +
      ' L ' + xAt(n - 1).toFixed(1) + ',' + bottom.toFixed(1) + ' Z';
    out.push('<path d="' + area + '" fill="rgba(47,111,237,.08)"/>');
    out.push('<polyline points="' + avgPts.join(' ') + '" fill="none" stroke="#2f6fed" stroke-width="2.5"/>');
    out.push('<polyline points="' + pctPts.join(' ') + '" fill="none" stroke="#e0a020" stroke-width="1.5" stroke-dasharray="5 4"/>');

    segs.forEach(function (s, i) {
      out.push('<circle cx="' + xAt(i).toFixed(1) + '" cy="' + yAvg(s.avg).toFixed(1) + '" r="2" class="dot"><title>' +
        esc(s.label) + '：均分 ' + s.avg + '（' + s.rated + ' 本有评分），8分+ ' + s.hi8 + ' 本</title></circle>');
    });
    segs.forEach(function (s, i) {
      out.push('<circle cx="' + xAt(i).toFixed(1) + '" cy="' + yPct(s.hi8pct).toFixed(1) + '" r="1.5" class="dot2"><title>' +
        esc(s.label) + '：8分+ ' + s.hi8pct + '%</title></circle>');
    });
    var maxLabels = Math.max(4, Math.floor(plotW / 58));
    var labelStep = Math.ceil(n / maxLabels);
    var labelIdx = {};
    for (var li = 0; li < n; li += labelStep) labelIdx[li] = true;
    if (n > 1 && !labelIdx[n - 1]) {
      var prev = n - 1 - ((n - 1) % labelStep);
      if (n - 1 - prev < labelStep) delete labelIdx[prev];
      labelIdx[n - 1] = true;
    }
    segs.forEach(function (s, i) {
      if (!labelIdx[i]) return;
      var tx = xAt(i).toFixed(1);
      var lbl = String(s.label);
      var dash = lbl.lastIndexOf('-');
      if (dash >= 0) lbl = lbl.slice(dash + 1);
      out.push('<text x="' + tx + '" y="246" class="axis xlab" text-anchor="end" transform="rotate(-34 ' +
        tx + ' 246)">' + esc(lbl) + '</text>');
    });

    document.getElementById('trend').innerHTML = out.join('');
    document.getElementById('segtbody').innerHTML = segs.map(function (s) {
      return '<tr><td>' + esc(s.label) + '</td><td>' + s.n + '</td><td>' + s.rated +
        '</td><td><b>' + (s.avg || '—') + '</b></td><td>' + s.hi8 + ' (' + s.hi8pct + '%)' +
        '</td><td>' + s.notag + '</td><td>' + s.junk + '</td></tr>';
    }).join('');
  }

  function fail(msg) {
    finished = true;
    if (skelTimer) { clearTimeout(skelTimer); skelTimer = null; }
    // 页头别停在「统计中」，否则看起来像还在算
    var tagEl = document.getElementById('srcTag');
    if (tagEl) { tagEl.textContent = '统计失败'; tagEl.classList.add('muted'); }
    done(false);
    var content = document.getElementById('content');
    if (content) content.style.display = 'none';
    var el = document.getElementById('error');
    el.style.display = '';
    el.textContent = '统计失败：' + msg;
    notify('书库画像统计失败：' + msg, 'error');
  }

  var t0 = Date.now(), timer = null, lastSec = -1, finished = false, skelTimer = null;
  function tick() {
    var elapsed = (Date.now() - t0) / 1000;
    var s = Math.round(elapsed);
    if (s !== lastSec) {
      lastSec = s;
      var el = document.getElementById('elapsed');
      if (el) el.textContent = '已等待 ' + s + ' 秒';
    }
    // 单次请求拿不到真实完成比例，只让进度条保持运动，不给假百分比
    if (elapsed >= 600 && timer) { clearInterval(timer); timer = null; }
  }
  function done(complete) {
    if (timer) { clearInterval(timer); timer = null; }
    var l = document.getElementById('loading');
    if (!l) return;
    if (complete === false) { l.style.display = 'none'; return; }
    var bar = document.getElementById('progbar');
    var fill = document.getElementById('progfill');
    if (bar) bar.classList.remove('indet');
    if (fill) fill.style.width = '100%';
    setTimeout(function () { l.style.display = 'none'; }, 240);
  }

  // 慢请求才出骨架，避免缓存命中（<100ms）时闪一下白块
  skelTimer = setTimeout(function () { if (!finished) initSkeleton(); }, 140);
  timer = setInterval(tick, 250);
  tick();

  fetch(API, { credentials: 'same-origin', headers: { 'Accept': 'application/json' } })
    .then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    })
    .then(function (res) {
      if (!res || res.err !== 'ok') throw new Error((res && (res.msg || res.err)) || '返回格式异常');
      render(res.data);
    })
    .catch(function (e) { fail(e && e.message ? e.message : String(e)); });
})();
