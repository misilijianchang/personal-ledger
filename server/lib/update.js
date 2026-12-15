'use strict';

/**
 * 更新日志解析 + GitHub Release 检查。
 *
 * 更新日志唯一来源是项目根目录 CHANGELOG.md，格式：
 *   ## v1.3.0 · 2026-12-15
 *   - 条目一
 *   - 条目二
 *
 * GitHub 发布信息：仓库公开时匿名即可读取；仓库保持私有时，
 * 可在 .env（或桌面版 config.json 的 githubToken）配置只读令牌后读取。
 */

const fs = require('fs');
const path = require('path');
const https = require('https');
const config = require('../config');

const CHANGELOG_FILE = path.join(config.root, 'CHANGELOG.md');
const CACHE_MS = 5 * 60 * 1000;
let cache = { at: 0, data: null };

function parseVersion(text) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)/i.exec(String(text || '').trim());
  if (!m) return null;
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]) };
}

function cmpVersion(a, b) {
  const va = parseVersion(a);
  const vb = parseVersion(b);
  if (!va || !vb) return 0;
  return (va.major - vb.major) || (va.minor - vb.minor) || (va.patch - vb.patch);
}

function cleanVersion(text) {
  const v = parseVersion(text);
  return v ? v.major + '.' + v.minor + '.' + v.patch : '';
}

function parseChangelog() {
  let text = '';
  try {
    text = fs.readFileSync(CHANGELOG_FILE, 'utf8');
  } catch (e) {
    return [];
  }
  const out = [];
  let cur = null;
  text.split(/\r?\n/).forEach(function (line) {
    const h = /^##\s+(.+)$/.exec(line.trim());
    if (h) {
      const heading = h[1].trim();
      const ver = cleanVersion(heading) || heading;
      const dm = /(\d{4}-\d{2}-\d{2})/.exec(heading);
      cur = { version: ver, date: dm ? dm[1] : '', summary: '', items: [] };
      out.push(cur);
      return;
    }
    if (!cur) return;
    const s = line.trim();
    if (!s) return;
    if (/^>\s?/.test(s)) {
      if (!cur.summary) cur.summary = s.replace(/^>\s?/, '');
      return;
    }
    const li = /^[-*]\s+(.+)$/.exec(s);
    if (li) cur.items.push(li[1].trim());
  });
  return out;
}

/** 仅保留 https 链接，防止被注入 file:// 等协议 */
function safeUrl(u) {
  return /^https:\/\//i.test(String(u || '')) ? String(u) : '';
}

function ghRequest(apiPath, token) {
  return new Promise(function (resolve, reject) {
    const headers = {
      'User-Agent': 'personal-ledger',
      'Accept': 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28'
    };
    if (token) headers.Authorization = 'Bearer ' + token;
    const req = https.get({
      host: 'api.github.com',
      path: apiPath,
      headers: headers,
      timeout: 8000
    }, function (res) {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', function (c) { body += c; });
      res.on('end', function () {
        resolve({ status: res.statusCode, body: body });
      });
    });
    req.on('timeout', function () {
      req.destroy(new Error('请求 GitHub 超时'));
    });
    req.on('error', reject);
  });
}

function pickAssets(assets) {
  const list = Array.isArray(assets) ? assets : [];
  const gh = config.github;
  // 浏览器的直链走 github.com，在部分网络会超时；API 资产地址走 api.github.com
  //（Accept: application/octet-stream），会 302 到 release-assets.githubusercontent.com，桌面端可作备用下载通道
  function pack(a, name) {
    const id = Number(a.id) || 0;
    return {
      name: name,
      size: Number(a.size) || 0,
      url: safeUrl(a.browser_download_url),
      apiUrl: id ? 'https://api.github.com/repos/' + gh.owner + '/' + gh.repo + '/releases/assets/' + id : ''
    };
  }
  function find(re) {
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      const name = String(a.name || '');
      if (re.test(name)) return pack(a, name);
    }
    return null;
  }
  function findExe(portable) {
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      const name = String(a.name || '');
      if (!/\.exe$/i.test(name)) continue;
      if (/(便携|portable)/i.test(name) !== portable) continue;
      return pack(a, name);
    }
    return null;
  }
  return {
    win: findExe(false),
    portable: findExe(true),
    ipa: find(/\.ipa$/i)
  };
}

function formatNotes(body) {
  return String(body || '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map(function (l) { return l.trim(); })
    .filter(function (l) { return l && !/^#+\s/.test(l); })
    .map(function (l) { return l.replace(/^[-*]\s+/, ''); });
}

async function fetchReleases(token) {
  const gh = config.github;
  const apiPath = '/repos/' + gh.owner + '/' + gh.repo + '/releases?per_page=20';
  let res;
  try {
    res = await ghRequest(apiPath, token);
  } catch (err) {
    return {
      state: 'offline',
      message: '无法连接 GitHub（' + (err.message || '网络错误') + '），请稍后再试。',
      latest: null,
      hasUpdate: false
    };
  }

  if (res.status === 404 || res.status === 403) {
    if (!token) {
      return {
        state: 'private',
        message: 'GitHub 仓库为私有，应用内无法匿名检查更新。',
        latest: null,
        hasUpdate: false
      };
    }
    return {
      state: 'error',
      message: res.status === 404
        ? '仓库不存在，或令牌没有读取该仓库的权限（HTTP 404）。'
        : 'GitHub 拒绝访问（HTTP 403），令牌可能已失效或触发限流。',
      latest: null,
      hasUpdate: false
    };
  }
  if (res.status === 401) {
    return {
      state: 'error',
      message: 'GitHub 令牌无效或已过期（HTTP 401），请更新配置后重试。',
      latest: null,
      hasUpdate: false
    };
  }
  if (res.status !== 200) {
    return {
      state: 'error',
      message: 'GitHub 返回异常状态（HTTP ' + res.status + '），请稍后再试。',
      latest: null,
      hasUpdate: false
    };
  }

  let list;
  try { list = JSON.parse(res.body); } catch (e) { list = null; }
  if (!Array.isArray(list)) {
    return { state: 'error', message: 'GitHub 返回内容无法解析。', latest: null, hasUpdate: false };
  }

  const releases = list.filter(function (r) { return r && !r.draft && !r.prerelease; })
    .map(function (r) {
      const assets = pickAssets(r.assets);
      return {
        version: cleanVersion(r.tag_name) || cleanVersion(r.name),
        tag: String(r.tag_name || ''),
        name: String(r.name || r.tag_name || ''),
        publishedAt: String(r.published_at || ''),
        htmlUrl: safeUrl(r.html_url),
        notes: formatNotes(r.body),
        assets: assets
      };
    })
    .filter(function (r) { return !!r.version; });

  const current = config.app.version;
  if (!releases.length) {
    return { state: 'ok', message: '仓库里还没有发布版本。', latest: null, hasUpdate: false };
  }

  // 同一版本可能同时有桌面版与 iOS 未签名包两个 Release：合并资产，优先带桌面安装包的那条
  const byVersion = new Map();
  releases.forEach(function (r) {
    const prev = byVersion.get(r.version);
    if (!prev) { byVersion.set(r.version, r); return; }
    ['win', 'portable', 'ipa'].forEach(function (k) {
      if (!prev.assets[k] && r.assets[k]) prev.assets[k] = r.assets[k];
    });
    if (!prev.notes.length && r.notes.length) prev.notes = r.notes;
    if (!prev.htmlUrl && r.htmlUrl) prev.htmlUrl = r.htmlUrl;
    if (!prev.tag && r.tag) prev.tag = r.tag;
  });

  const sorted = Array.from(byVersion.values()).sort(function (a, b) {
    return cmpVersion(b.version, a.version);
  });
  const latest = sorted[0];
  return {
    state: 'ok',
    message: '',
    latest: latest,
    hasUpdate: cmpVersion(latest.version, current) > 0
  };
}

async function getUpdateInfo(opt) {
  const force = !!(opt && opt.refresh);
  const now = Date.now();
  let check;
  if (!force && cache.data && now - cache.at < CACHE_MS) {
    check = cache.data;
  } else {
    check = await fetchReleases(config.github.token);
    check.checkedAt = new Date().toISOString();
    if (check.state === 'ok' || check.state === 'private') {
      cache = { at: now, data: check };
    }
  }

  const gh = config.github;
  return {
    current: { version: config.app.version, build: config.app.build },
    repo: {
      owner: gh.owner,
      repo: gh.repo,
      url: 'https://github.com/' + gh.owner + '/' + gh.repo,
      releasesUrl: 'https://github.com/' + gh.owner + '/' + gh.repo + '/releases'
    },
    changelog: parseChangelog(),
    check: check
  };
}

module.exports = { getUpdateInfo, parseChangelog };
