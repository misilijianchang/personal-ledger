'use strict';

/**
 * 预加载脚本：只向页面暴露桌面端版本信息与更新相关的最小接口，
 * 页面仍然运行在 contextIsolation 沙箱里，拿不到 Node / Electron 全量能力。
 */

const { contextBridge, ipcRenderer } = require('electron');

function argValue(prefix) {
  const list = Array.isArray(process.argv) ? process.argv : [];
  for (let i = 0; i < list.length; i++) {
    if (typeof list[i] === 'string' && list[i].indexOf(prefix) === 0) return list[i].slice(prefix.length);
  }
  return '';
}

const version = argValue('--ledger-version=');
const build = argValue('--ledger-build=');
const portable = argValue('--ledger-portable=') === '1';

contextBridge.exposeInMainWorld('ledgerDesktop', {
  isDesktop: true,
  version: version,
  build: build,
  portable: portable,
  /* 下载新版安装包到临时目录，返回 { ok, file, name, size } */
  downloadUpdate: function (payload) {
    return ipcRenderer.invoke('update:download', payload || {});
  },
  /* 停止内置服务并静默安装已下载的安装包，随后重启应用 */
  installUpdate: function (payload) {
    return ipcRenderer.invoke('update:install', payload || {});
  },
  /* 订阅下载进度：{ phase: 'download'|'install', got, total }，返回取消函数 */
  onUpdateStatus: function (cb) {
    if (typeof cb !== 'function') return function () {};
    const listener = function (event, data) {
      try { cb(data); } catch (e) { /* 忽略页面回调异常 */ }
    };
    ipcRenderer.on('update:status', listener);
    return function () { ipcRenderer.removeListener('update:status', listener); };
  }
});
