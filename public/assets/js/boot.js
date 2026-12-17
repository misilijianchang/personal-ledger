/* 首屏皮肤预热：只读 localStorage 里的皮肤偏好（台账数据全部存 MySQL，不落浏览器缓存） */
(function () {
  try {
    var skin = localStorage.getItem('wb_ledger_skin');
    document.documentElement.setAttribute('data-skin', skin || 'coral');
  } catch (e) {
    document.documentElement.setAttribute('data-skin', 'coral');
  }
})();

/* 安全区自检：桌面浏览器里用 ?sat=59&sab=34 手动模拟灵动岛 / 手势区，方便调排版。
   真机与 iOS 壳不传参时不受影响；壳里原生注入的 --sat/--sab 会覆盖这里的值。 */
(function () {
  try {
    var q = new URLSearchParams(location.search);
    var s = document.documentElement.style;
    var pick = function (k) {
      if (!q.has(k)) return null;
      var n = parseFloat(q.get(k));
      return isNaN(n) ? null : Math.max(0, Math.min(120, n));
    };
    var sat = pick('sat'), sab = pick('sab');
    if (sat !== null) s.setProperty('--sat', sat + 'px');
    if (sab !== null) s.setProperty('--sab', sab + 'px');
  } catch (e) { /* 老浏览器无 URLSearchParams 时忽略 */ }
})();

/* 登录页版本标识：版本号与构建时间由服务端 /api/health 提供，避免页面里硬编码过期 */
(function () {
  function fill(app, extra) {
    if (!app) return;
    var ver = document.getElementById('loginVer');
    if (ver) {
      ver.textContent = 'v' + (app.version || '0.0.0');
      ver.title = '版本 v' + (app.version || '0.0.0') + (extra ? ' · ' + extra : '');
    }
    var build = document.getElementById('loginVerBuild');
    if (build) build.textContent = app.build ? '构建 ' + app.build : '构建 —';
  }

  function load() {
    fetch('/api/health', { headers: { Accept: 'application/json' }, credentials: 'same-origin' })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (!d) return;
        var extra = d.db && d.db.ok ? '数据库已连接' : '数据库未连接';
        fill(d.app, extra);
      })
      .catch(function () { /* 服务未就绪时保留页面默认文案 */ });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', load);
  } else {
    load();
  }
})();

/* 禁止手机端缩放：页面固定比例，双指捏合与手势缩放一律拦截 */
(function () {
  function block(e) { if (e.cancelable) e.preventDefault(); }
  ['gesturestart', 'gesturechange', 'gestureend'].forEach(function (n) {
    document.addEventListener(n, block, { passive: false });
  });
  document.addEventListener('touchmove', function (e) {
    if (e.touches && e.touches.length > 1) block(e);
  }, { passive: false });
})();
