/* 首屏皮肤预热：只读 localStorage 里的皮肤偏好（台账数据全部存 MySQL，不落浏览器缓存） */
(function () {
  try {
    var skin = localStorage.getItem('wb_ledger_skin');
    document.documentElement.setAttribute('data-skin', skin || 'coral');
  } catch (e) {
    document.documentElement.setAttribute('data-skin', 'coral');
  }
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
