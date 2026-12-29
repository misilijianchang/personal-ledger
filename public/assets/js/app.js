(function () {
  'use strict';

  var SKIN_CACHE_KEY = 'wb_ledger_skin';   // 仅缓存皮肤偏好，台账数据一律存 MySQL

  function $(id) { return document.getElementById(id); }

  function pad2(n) { return String(n).padStart(2, '0'); }

  function todayISO() {
    var d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function parseDate(iso) {
    var p = String(iso || '').split('-');
    var y = Number(p[0]);
    var m = Number(p[1]);
    var d = Number(p[2]);
    if (!y || !m || !d) return new Date();
    return new Date(y, m - 1, d);
  }

  function fmtDate(d) {
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function addMonths(iso, m) {
    var base = parseDate(iso);
    var day = base.getDate();
    var first = new Date(base.getFullYear(), base.getMonth() + m, 1);
    var lastDay = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    first.setDate(Math.min(day, lastDay));
    return first;
  }

  function money(n, digits) {
    var d = typeof digits === 'number' ? digits : 0;
    var v = Number(n);
    if (!isFinite(v)) v = 0;
    return v.toLocaleString('zh-CN', { minimumFractionDigits: d, maximumFractionDigits: d });
  }

  function round2(v) {
    var n = Number(v);
    if (!isFinite(n)) return 0;
    return Math.round(n * 100) / 100;
  }

  function wan(n) {
    var v = Number(n) / 10000;
    if (!isFinite(v)) v = 0;
    if (v === 0) return '0';
    return v.toFixed(v >= 100 ? 0 : 1) + '万';
  }

  function niceMax(v) {
    if (!(v > 0)) return 100;
    var exp = Math.pow(10, Math.floor(Math.log10(v)));
    var f = v / exp;
    var steps = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
    for (var i = 0; i < steps.length; i++) {
      if (f <= steps[i] + 1e-9) return steps[i] * exp;
    }
    return 10 * exp;
  }

  function stamp() {
    var d = new Date();
    return d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + '_' + pad2(d.getHours()) + pad2(d.getMinutes());
  }

  /* ---------------- 状态 ---------------- */

  var CASH_START = '2024-05-20';
  var CASH_END = '2040-12-20';
  // 历史月份（2024-05 ~ 2026-11）：只计入工资 7706 元/月，不含其它默认收支
  var CASH_HIST_START = '2024-05';
  var CASH_HIST_END = '2026-11';
  var CASH_HIST_SALARY = 7706;

  // 字段顺序即台账分组顺序，与报表「记一笔」的分类一一对应：先收入后支出，支出统一存负值
  var CASH_COLS = [
    { key: 'salary', name: '工资', flow: 'in', secret: true },
    { key: 'bonus', name: '年终奖', flow: 'in', secret: true },
    { key: 'invest', name: '投资理财', flow: 'in' },
    { key: 'reimburse', name: '报销', flow: 'in' },
    { key: 'subsidy', name: '补贴', flow: 'in' },
    { key: 'otherIn', name: '其他收入', flow: 'in' },
    { key: 'transport', name: '交通', flow: 'out' },
    { key: 'shopping', name: '购物', flow: 'out' },
    { key: 'mortgage', name: '房贷', flow: 'out', link: 'loan' },
    { key: 'utility', name: '水电燃气', flow: 'out' },
    { key: 'medical', name: '医疗健康', flow: 'out' },
    { key: 'child', name: '子女教育', flow: 'out' },
    { key: 'carIns', name: '保险', flow: 'out' },
    { key: 'daily', name: '日常开支', flow: 'out' },
    { key: 'social', name: '社保', flow: 'out' },
    { key: 'otherOut', name: '其他支出', flow: 'out' }
  ];

  // 已从台账与报表中去除的旧字段：读取旧数据时并入「其他收入 / 其他支出」，总额不变、不再单独展示
  var CASH_LEGACY_MAP = {
    business: 'otherIn', rent: 'otherIn', parttime: 'otherIn', gift: 'otherIn', bonusExtra: 'otherIn',
    housing: 'otherOut', entertain: 'otherOut', socialGift: 'otherOut', dining: 'otherOut', telecom: 'otherOut'
  };

  function cashDates() {
    var out = [];
    var s = parseDate(CASH_START);
    var e = parseDate(CASH_END);
    var y = s.getFullYear();
    var m = s.getMonth();
    var guard = 0;
    while ((y < e.getFullYear() || (y === e.getFullYear() && m <= e.getMonth())) && guard < 600) {
      out.push(fmtDate(new Date(y, m, 20)));
      m++;
      if (m > 11) { m = 0; y++; }
      guard++;
    }
    return out;
  }

  var CASH_DATE_LIST = cashDates();

  function defaultCashValues() {
    return {
      salary: 15000, bonus: 4000, subsidy: 600, invest: 0, otherIn: 0,
      mortgage: -6618, daily: -4500, social: -1800, carIns: -400,
      child: -2500, transport: -800, medical: -400, otherOut: -300,
      // 其余与报表记账分类互通的字段：默认 0
      reimburse: 0, shopping: 0, utility: 0
    };
  }

  function cashValsOf(src) {
    var out = {};
    CASH_COLS.forEach(function (col) {
      out[col.key] = col.flow === 'out' ? -Math.abs(Number(src[col.key]) || 0) : round2(Number(src[col.key]) || 0);
    });
    return out;
  }

  function cashMonthLabel(mk) {
    return String(mk).slice(0, 4) + '年' + Number(String(mk).slice(5, 7)) + '月';
  }

  function cashIsHistMonth(dk) {
    var mk = String(dk || '').slice(0, 7);
    return mk >= CASH_HIST_START && mk <= CASH_HIST_END;
  }

  function cashHistValues() {
    var v = {};
    CASH_COLS.forEach(function (col) { v[col.key] = 0; });
    v.salary = CASH_HIST_SALARY;
    return v;
  }

  function defaultCash() {
    var vals = defaultCashValues();
    return {
      start: CASH_START,
      end: CASH_END,
      defaults: vals,
      loanSync: false,
      months: CASH_DATE_LIST.map(function (d) {
        return { d: d, v: cashIsHistMonth(d) ? cashHistValues() : cashValsOf(vals) };
      })
    };
  }

  function defaultState() {
    return {
      version: 3,
      name: '我的房贷',
      loanType: 'combo',
      method: 'equal_payment',
      startDate: fmtDate(addMonths(todayISO(), 1)),
      paidPeriods: 0,
      gjj: { amount: 600000, rate: 2.6, years: 30 },
      sy: { amount: 1000000, rate: 3.0, years: 30 },
      prepayments: [],
      loanRecords: [],
      cash: defaultCash(),
      skin: 'coral',
      report: { entries: [], cashSync: false },
      docs: [],
      testDocs: [],
      envs: [],
      events: []
    };
  }

  function cleanStatus(v) {
    var s = String(v == null ? '' : v).trim();
    if (s === 'paid' || s === 'due' || s === 'overdue' || s === 'settled') return s;
    if (/逾期/.test(s)) return 'overdue';
    if (/结清/.test(s)) return 'settled';
    if (/已还|已付|正常/.test(s)) return 'paid';
    if (/未还|待还|应还|未付/.test(s)) return 'due';
    return '';
  }

  function cleanRecords(list) {
    if (!Array.isArray(list)) return [];
    var map = {};
    var out = [];
    list.forEach(function (r) {
      if (!r) return;
      var date = /^\d{4}-\d{2}-\d{2}$/.test(r.date || '') ? r.date : '';
      if (!date) return;
      var type = r.type === 'gjj' ? 'gjj' : 'sy';
      var principal = round2(Math.max(0, Number(r.principal) || 0));
      var interest = round2(Math.max(0, Number(r.interest) || 0));
      var total = round2(Math.max(0, Number(r.total) || 0)) || round2(principal + interest);
      var balance = round2(Math.max(0, Number(r.balance) || 0));
      var status = cleanStatus(r.status) || (date < todayISO() ? 'paid' : 'due');
      var rec = {
        type: type, date: date, principal: principal, interest: interest,
        total: total, balance: balance, status: status
      };
      var key = type + '|' + date;
      if (map[key] == null) { map[key] = out.length; out.push(rec); }
      else out[map[key]] = rec;
    });
    out.sort(function (a, b) {
      if (a.type !== b.type) return a.type === 'gjj' ? -1 : 1;
      return a.date < b.date ? -1 : a.date > b.date ? 1 : 0;
    });
    return out;
  }

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  // 文档 / 测试资料 / 环境地址共用一套结构
  function cleanDocs(list) {
    if (!Array.isArray(list)) return [];
    return list.slice(0, 300).map(function (it) {
      if (!it || typeof it !== 'object') return null;
      var title = String(it.title == null ? '' : it.title).slice(0, 80).trim();
      var body = String(it.body == null ? '' : it.body).slice(0, 5000);
      var url = String(it.url == null ? '' : it.url).slice(0, 500).trim();
      if (!title && !body && !url) return null;
      return {
        id: it.id && /^[A-Za-z0-9-]{4,24}$/.test(it.id) ? it.id : uid(),
        title: title || (url ? url.replace(/^https?:\/\//, '').slice(0, 40) : '未命名'),
        body: body,
        url: url,
        env: ['dev', 'test', 'prod', 'other'].indexOf(it.env) >= 0 ? it.env : 'other',
        at: /^\d{4}-\d{2}-\d{2}$/.test(it.at || '') ? it.at : todayISO()
      };
    }).filter(Boolean);
  }

  function cleanEvents(list) {
    if (!Array.isArray(list)) return [];
    return list.slice(0, 600).map(function (e) {
      if (!e || !/^\d{4}-\d{2}-\d{2}$/.test(e.date || '')) return null;
      var title = String(e.title == null ? '' : e.title).slice(0, 60).trim();
      if (!title) return null;
      return {
        id: e.id && /^[A-Za-z0-9-]{4,24}$/.test(e.id) ? e.id : uid(),
        date: e.date,
        title: title,
        kind: ['note', 'pay', 'other'].indexOf(e.kind) >= 0 ? e.kind : 'note'
      };
    }).filter(Boolean);
  }

  // 权限只记录「被关掉」的项，缺省即开启
  var PERM_MENU_KEYS = ['calc', 'loans', 'cash', 'report', 'calendar'];
  var PERM_BTN_KEYS = [
    'btnSample', 'btnTemplate', 'btnImport', 'btnBackup', 'btnExportCsv',
    'btnLoanTemplate', 'btnLoanFromCalc', 'btnLoanImport',
    'btnCashReset', 'btnCashFillOpen', 'btnCashLoanFill',
    'calBulkOpen', 'btnSetPwd', 'btnLogout'
  ];

  function cleanPerms(p) {
    var out = { menus: {}, btns: {} };
    if (!p || typeof p !== 'object') return out;
    var m = p.menus && typeof p.menus === 'object' ? p.menus : {};
    var b = p.btns && typeof p.btns === 'object' ? p.btns : {};
    PERM_MENU_KEYS.forEach(function (key) {
      var v = m[key];
      // 兼容旧权限键：原「我的资料」(docs) 已改版为「报表」(report)
      if (v === undefined && key === 'report') v = m.docs;
      if (v === false || v === 0 || v === '0') out.menus[key] = false;
    });
    PERM_BTN_KEYS.forEach(function (key) {
      if (b[key] === false || b[key] === 0 || b[key] === '0') out.btns[key] = false;
    });
    return out;
  }

  function permCount(p) {
    var c = cleanPerms(p);
    return Object.keys(c.menus).length + Object.keys(c.btns).length;
  }

  function numOr(v, fb) {
    if (v === '' || v === null || v === undefined) return fb;
    var n = Number(v);
    return isFinite(n) ? n : fb;
  }

  // 兼容三种数据：新版按月台账、旧版散字段、空数据
  function normalizeCash(c) {
    var d = defaultCash();
    if (!c || typeof c !== 'object') return d;

    var defs = defaultCashValues();

    // 老版本已存有数据：本次新增的字段一律从 0 起，避免把演示金额混进真实台账
    var hasData = (Array.isArray(c.months) && c.months.length > 0) ||
      c.salary != null || c.daily != null || c.bonus != null;
    if (hasData) {
      var probe = Array.isArray(c.months) && c.months[0] ? c.months[0] : null;
      var pv = probe && probe.v && typeof probe.v === 'object' ? probe.v : probe;
      CASH_COLS.forEach(function (col) {
        var inDefs = c.defaults && Object.prototype.hasOwnProperty.call(c.defaults, col.key);
        var inRow = pv && Object.prototype.hasOwnProperty.call(pv, col.key);
        if (!inDefs && !inRow) defs[col.key] = 0;
      });
    }

    if (c.defaults && typeof c.defaults === 'object') {
      CASH_COLS.forEach(function (col) {
        var raw = numOr(c.defaults[col.key], defs[col.key]);
        defs[col.key] = col.flow === 'out' ? -Math.abs(raw) : round2(raw);
      });
      Object.keys(CASH_LEGACY_MAP).forEach(function (lk) {
        if (!Object.prototype.hasOwnProperty.call(c.defaults, lk)) return;
        var raw = Number(c.defaults[lk]) || 0;
        if (!raw) return;
        var tk = CASH_LEGACY_MAP[lk];
        defs[tk] = round2((Number(defs[tk]) || 0) + (tk === 'otherOut' ? -Math.abs(raw) : raw));
      });
    }

    var src = Array.isArray(c.months) ? c.months : [];
    if (!src.length && (c.salary != null || c.daily != null || c.bonus != null)) {
      // 旧版：年终奖 / 车险是年额，先折算成月均
      var bonusYear = numOr(c.bonus, 4000);
      var carYear = numOr(c.carIns, 4800);
      defs.salary = Math.max(0, round2(numOr(c.salary, defs.salary)));
      defs.bonus = round2(c.bonusUnit === 'month' ? bonusYear : bonusYear / 12);
      defs.subsidy = Math.max(0, round2(numOr(c.subsidy, defs.subsidy)));
      defs.daily = -Math.abs(round2(numOr(c.daily, 4500)));
      defs.social = -Math.abs(round2(numOr(c.social, 1800)));
      defs.carIns = -Math.abs(round2(c.carInsUnit === 'month' ? carYear : carYear / 12));
      defs.child = -Math.abs(round2(numOr(c.child, 2500)));
    }

    var map = {};
    src.forEach(function (row) {
      if (!row || typeof row !== 'object') return;
      var dk = row.d || row.date;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dk || '')) return;
      map[dk] = row.v && typeof row.v === 'object' ? row.v : row;
    });

    var months = CASH_DATE_LIST.map(function (dk) {
      var r = map[dk];
      var v = {};
      // 历史月份（2024-05 ~ 2026-11）无逐月记录时只计入工资 7706，不套用当前默认收支
      var hist = !r && cashIsHistMonth(dk);
      var hv = hist ? cashHistValues() : null;
      CASH_COLS.forEach(function (col) {
        var fallback = hist ? hv[col.key] : defs[col.key];
        var raw = r ? numOr(r[col.key], fallback) : fallback;
        v[col.key] = col.flow === 'out' ? -Math.abs(raw) : round2(raw);
      });
      if (r) {
        Object.keys(CASH_LEGACY_MAP).forEach(function (lk) {
          if (!Object.prototype.hasOwnProperty.call(r, lk)) return;
          var raw = Number(r[lk]) || 0;
          if (!raw) return;
          var tk = CASH_LEGACY_MAP[lk];
          v[tk] = round2((Number(v[tk]) || 0) + (tk === 'otherOut' ? -Math.abs(raw) : raw));
        });
      }
      return { d: dk, v: v };
    });

    return {
      start: CASH_START, end: CASH_END, defaults: defs,
      loanSync: !!c.loanSync,
      months: months
    };
  }

  function normalize(obj) {
    var d = defaultState();
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return d;

    var g = obj.gjj || (obj.loans && obj.loans.gjj) || {};
    var s = obj.sy || (obj.loans && obj.loans.sy) || {};

    var out = {
      version: 3,
      name: typeof obj.name === 'string' && obj.name ? obj.name : d.name,
      loanType: obj.loanType === 'gjj' || obj.loanType === 'sy' ? obj.loanType : d.loanType,
      method: obj.method === 'equal_principal' ? 'equal_principal' : 'equal_payment',
      startDate: /^\d{4}-\d{2}-\d{2}$/.test(obj.startDate || '') ? obj.startDate : d.startDate,
      paidPeriods: Math.max(0, Math.round(Number(obj.paidPeriods) || 0)),
      gjj: {
        amount: Math.max(0, Number(g.amount) || 0),
        rate: Math.max(0, Number(g.rate) || 0),
        years: Math.min(40, Math.max(1, Math.round(Number(g.years) || 30)))
      },
      sy: {
        amount: Math.max(0, Number(s.amount) || 0),
        rate: Math.max(0, Number(s.rate) || 0),
        years: Math.min(40, Math.max(1, Math.round(Number(s.years) || 30)))
      },
      prepayments: [],
      loanRecords: cleanRecords(obj.loanRecords),
      cash: normalizeCash(obj.cash),
      skin: ['coral', 'jade', 'ocean', 'slate', 'rose', 'violet', 'honey', 'indigo', 'mint'].indexOf(obj.skin) >= 0 ? obj.skin : 'coral',
      report: { entries: cleanEntries(obj.report && obj.report.entries), cashSync: !!(obj.report && obj.report.cashSync) },
      docs: cleanDocs(obj.docs),
      testDocs: cleanDocs(obj.testDocs),
      envs: cleanDocs(obj.envs),
      events: cleanEvents(obj.events)
    };

    var list = Array.isArray(obj.prepayments) ? obj.prepayments : [];
    out.prepayments = list.map(function (p) {
      return {
        loan: p && p.loan === 'gjj' ? 'gjj' : 'sy',
        period: Math.max(0, Math.round(Number(p && p.period) || 0)),
        amount: Math.max(0, Number(p && p.amount) || 0),
        mode: p && p.mode === 'reduce' ? 'reduce' : 'shorten'
      };
    }).filter(function (p) {
      return p.period > 0 && p.amount > 0;
    });

    return out;
  }

  function loadState() {
    // 数据只从服务端（MySQL）读取；启动阶段先给一份默认值占位渲染
    return defaultState();
  }

  var state = loadState();
  var latest = null;
  var changeTimer = null;
  var toastTimer = null;

  /* ---------------- 计算引擎 ---------------- */

  // 逐期模拟：支持等额本息 / 等额本金 + 多次提前还款（缩短期限 / 减少月供）
  function simulate(principal, annualRate, months, method, preps) {
    var P = Number(principal) || 0;
    var n = Math.max(1, Math.round(Number(months) || 1));
    var i = (Number(annualRate) || 0) / 100 / 12;
    var row0 = { k: 0, pay: 0, principal: 0, interest: 0, prep: 0, bal: 0 };

    if (P <= 0) {
      return { rows: [], totalInterest: 0, totalPrepay: 0, principal: 0 };
    }

    var prepMap = {};
    (preps || []).forEach(function (p) {
      var per = Math.round(Number(p.period));
      var amt = Number(p.amount);
      if (!per || per <= 0 || !amt || amt <= 0) return;
      if (!prepMap[per]) prepMap[per] = [];
      prepMap[per].push(p);
    });

    var bal = P;
    var end = n;
    var monthly = 0;
    if (method === 'equal_payment') {
      monthly = i > 0 ? (P * i * Math.pow(1 + i, n)) / (Math.pow(1 + i, n) - 1) : P / n;
    }

    var rows = [];
    var totalInterest = 0;
    var totalPrepay = 0;
    var guard = 0;

    for (var k = 1; k <= end && bal > 0.005 && guard < 1200; k++) {
      guard++;
      var interest = bal * i;
      var princ;

      if (method === 'equal_payment') {
        princ = monthly - interest;
        if (k >= end) princ = bal;
      } else {
        var left = Math.max(1, end - k + 1);
        princ = bal / left;
        if (k >= end) princ = bal;
      }

      if (princ > bal) princ = bal;
      if (princ < 0) princ = 0;

      var pay = princ + interest;
      bal = bal - princ;
      if (bal < 0) bal = 0;

      var prep = 0;
      var list = prepMap[k];
      if (list && bal > 0.005) {
        for (var idx = 0; idx < list.length; idx++) {
          var item = list[idx];
          var amt = Math.min(Number(item.amount), bal);
          if (amt <= 0) continue;
          bal -= amt;
          prep += amt;
          if (bal <= 0.005) { bal = 0; break; }

          if (item.mode === 'reduce') {
            // 期限不变，重算月供（等额本息）；等额本金按剩余期数自然均摊
            if (method === 'equal_payment') {
              var rem = Math.max(1, end - k);
              monthly = i > 0 ? (bal * i * Math.pow(1 + i, rem)) / (Math.pow(1 + i, rem) - 1) : bal / rem;
            }
          } else {
            // 月供不变，缩短期限
            if (method === 'equal_payment') {
              var rem2;
              if (i > 0 && monthly > bal * i) {
                rem2 = Math.ceil(-Math.log(1 - (bal * i) / monthly) / Math.log(1 + i));
              } else {
                rem2 = 1;
              }
              end = k + Math.max(1, rem2);
            } else {
              var per = P / n;
              end = k + Math.max(1, Math.ceil(bal / per));
            }
          }
        }
      }

      totalInterest += interest;
      totalPrepay += prep;
      rows.push({ k: k, pay: pay, principal: princ, interest: interest, prep: prep, bal: bal });
    }

    row0.bal = P;
    return { rows: rows, totalInterest: totalInterest, totalPrepay: totalPrepay, principal: P };
  }

  function computeAll(s) {
    var useGjj = s.loanType !== 'sy';
    var useSy = s.loanType !== 'gjj';

    var gjjPreps = s.prepayments.filter(function (p) { return p.loan !== 'sy'; });
    var syPreps = s.prepayments.filter(function (p) { return p.loan !== 'gjj'; });

    var gjj = useGjj ? simulate(s.gjj.amount, s.gjj.rate, s.gjj.years * 12, s.method, gjjPreps) : null;
    var sy = useSy ? simulate(s.sy.amount, s.sy.rate, s.sy.years * 12, s.method, syPreps) : null;
    var baseGjj = useGjj ? simulate(s.gjj.amount, s.gjj.rate, s.gjj.years * 12, s.method, []) : null;
    var baseSy = useSy ? simulate(s.sy.amount, s.sy.rate, s.sy.years * 12, s.method, []) : null;

    var n = Math.max(gjj ? gjj.rows.length : 0, sy ? sy.rows.length : 0);
    var rows = [];

    for (var k = 1; k <= n; k++) {
      var a = gjj && gjj.rows[k - 1] ? gjj.rows[k - 1] : null;
      var b = sy && sy.rows[k - 1] ? sy.rows[k - 1] : null;
      rows.push({
        k: k,
        pay: (a ? a.pay : 0) + (b ? b.pay : 0),
        principal: (a ? a.principal : 0) + (b ? b.principal : 0),
        interest: (a ? a.interest : 0) + (b ? b.interest : 0),
        prep: (a ? a.prep : 0) + (b ? b.prep : 0),
        bal: (a ? a.bal : 0) + (b ? b.bal : 0),
        gjjPay: a ? a.pay : 0,
        syPay: b ? b.pay : 0,
        gjjPrincipal: a ? a.principal : 0,
        syPrincipal: b ? b.principal : 0,
        gjjInterest: a ? a.interest : 0,
        syInterest: b ? b.interest : 0,
        gjjPrepay: a ? a.prep : 0,
        syPrepay: b ? b.prep : 0,
        gjjBal: a ? a.bal : 0,
        syBal: b ? b.bal : 0
      });
    }

    var principalTotal = (useGjj ? Number(s.gjj.amount) || 0 : 0) + (useSy ? Number(s.sy.amount) || 0 : 0);
    var interestTotal = (gjj ? gjj.totalInterest : 0) + (sy ? sy.totalInterest : 0);
    var prepayTotal = (gjj ? gjj.totalPrepay : 0) + (sy ? sy.totalPrepay : 0);
    var repayTotal = principalTotal + interestTotal;

    var paid = Math.min(rows.length, Math.max(0, Math.round(Number(s.paidPeriods) || 0)));
    var paidInterest = 0;
    for (var j = 0; j < paid && j < rows.length; j++) {
      paidInterest += rows[j].interest;
    }

    function pack(sim, principal, years) {
      if (!sim || !(principal > 0)) return null;
      var remain = Math.max(0, sim.rows.length - paid);
      var cur = paid < sim.rows.length && sim.rows[paid] ? sim.rows[paid].pay : 0;
      var monthly = '—';
      if (cur > 0) {
        if (s.method === 'equal_principal' && remain > 1) {
          monthly = money(cur, 0) + ' → ' + money(sim.rows[sim.rows.length - 1].pay, 0);
        } else {
          monthly = money(cur, 0);
        }
      }
      return {
        principal: principal,
        interest: sim.totalInterest,
        total: principal + sim.totalInterest,
        prepay: sim.totalPrepay,
        periodic: Math.round(years * 12),
        remain: remain,
        remainYears: remain / 12,
        curPay: cur,
        monthly: monthly
      };
    }

    var gjjSum = useGjj ? pack(gjj, Number(s.gjj.amount) || 0, s.gjj.years) : null;
    var sySum = useSy ? pack(sy, Number(s.sy.amount) || 0, s.sy.years) : null;

    var baseInterest = (baseGjj ? baseGjj.totalInterest : 0) + (baseSy ? baseSy.totalInterest : 0);
    var prepayCount = s.prepayments.filter(function (p) {
      return (p.loan === 'gjj' && useGjj) || (p.loan === 'sy' && useSy);
    }).length;

    return {
      rows: rows,
      useGjj: useGjj,
      useSy: useSy,
      principalTotal: principalTotal,
      interestTotal: interestTotal,
      prepayTotal: prepayTotal,
      repayTotal: repayTotal,
      paid: paid,
      paidInterest: paidInterest,
      remainInterest: Math.max(0, interestTotal - paidInterest),
      remainBal: paid > 0 && rows[paid - 1] ? rows[paid - 1].bal : principalTotal,
      saved: Math.max(0, baseInterest - interestTotal),
      baseEnd: Math.max(baseGjj ? baseGjj.rows.length : 0, baseSy ? baseSy.rows.length : 0),
      end: n,
      method: s.method,
      prepayCount: prepayCount,
      gjj: gjjSum,
      sy: sySum
    };
  }

  /* ---------------- 渲染 ---------------- */

  function renderSummary(r) {
    var g = r.gjj;
    var s2 = r.sy;

    $('cardGjj').hidden = !g;
    $('cardSy').hidden = !s2;

    if (g) {
      $('rGjjTotal').innerHTML = (g.total / 10000).toFixed(2) + '<span class="unit">万元</span>';
      $('rGjjPrincipal').textContent = (g.principal / 10000).toFixed(2) + ' 万元';
      $('rGjjInterest').textContent = (g.interest / 10000).toFixed(2) + ' 万元';
      $('rGjjMonthly').textContent = g.monthly === '—' ? '—' : g.monthly + ' 元';
      $('rGjjYears').textContent = g.remainYears.toFixed(1) + ' 年';
      $('rcGjjTag').textContent = state.gjj.rate + '% · ' + state.gjj.years + ' 年' + (r.paid > 0 ? ' · 已还 ' + r.paid + ' 期' : '');
    }

    if (s2) {
      $('rSyTotal').innerHTML = (s2.total / 10000).toFixed(2) + '<span class="unit">万元</span>';
      $('rSyPrincipal').textContent = (s2.principal / 10000).toFixed(2) + ' 万元';
      $('rSyInterest').textContent = (s2.interest / 10000).toFixed(2) + ' 万元';
      $('rSyMonthly').textContent = s2.monthly === '—' ? '—' : s2.monthly + ' 元';
      $('rSyYears').textContent = s2.remainYears.toFixed(1) + ' 年';
      $('rcSyTag').textContent = state.sy.rate + '% · ' + state.sy.years + ' 年' + (r.paid > 0 ? ' · 已还 ' + r.paid + ' 期' : '');
    }

    var allPrincipal = (g ? g.principal : 0) + (s2 ? s2.principal : 0);
    var allInterest = (g ? g.interest : 0) + (s2 ? s2.interest : 0);
    var allTotal = allPrincipal + allInterest;
    var curPay = r.paid < r.rows.length && r.rows[r.paid] ? r.rows[r.paid].pay : 0;
    var maxYears = Math.max(g ? g.remainYears : 0, s2 ? s2.remainYears : 0);

    $('rAllTotal').textContent = (allTotal / 10000).toFixed(2) + ' 万元';
    $('rAllPrincipal').textContent = (allPrincipal / 10000).toFixed(2) + ' 万元';
    $('rAllInterest').textContent = (allInterest / 10000).toFixed(2) + ' 万元';
    $('rAllMonthly').textContent = curPay > 0 ? money(curPay, 0) + ' 元' : '—';

    if (r.prepayCount > 0 && r.saved > 0.01) {
      $('kSaved').textContent = (r.saved / 10000).toFixed(2) + ' 万元';
      $('kSavedSub').textContent = '期限 ' + r.baseEnd + ' 期 → ' + r.end + ' 期（' + maxYears.toFixed(1) + ' 年）';
    } else {
      $('kSaved').textContent = '—';
      $('kSavedSub').textContent = '未设置提前还款 · 剩余 ' + maxYears.toFixed(1) + ' 年';
    }
  }

  function renderPrepayList() {
    var box = $('prepayList');
    var list = state.prepayments.slice().sort(function (a, b) { return a.period - b.period; });

    if (!list.length) {
      box.innerHTML = '<div class="empty">暂无提前还款记录。点击右上角“添加一笔”，测算缩短期限或减少月供的效果。</div>';
      return;
    }

    box.innerHTML = list.map(function (p) {
      var idx = state.prepayments.indexOf(p);
      var loanName = p.loan === 'gjj' ? '公积金' : '商贷';
      var modeName = p.mode === 'shorten' ? '缩短期限，月供不变' : '减少月供，期限不变';
      var effective = state.loanType === 'combo' || state.loanType === p.loan;
      return '<div class="prepay-item">' +
        '<div class="pi-main">' +
        '<div class="pi-title">第 ' + p.period + ' 期后还款 ' + (p.amount / 10000).toFixed(2) + ' 万元' +
        (effective ? '' : ' <span class="badge">当前方案不生效</span>') + '</div>' +
        '<div class="pi-sub">' + loanName + ' · ' + modeName + '</div>' +
        '</div>' +
        '<button class="pi-del" data-idx="' + idx + '" title="删除">×</button>' +
        '</div>';
    }).join('');
  }

  function renderCompare(r) {
    var box = $('prepayCompare');
    if (!r.prepayCount) {
      box.hidden = true;
      box.innerHTML = '';
      return;
    }
    box.hidden = false;
    var shorten = Math.max(0, r.baseEnd - r.end);
    box.innerHTML =
      '<div class="cmp"><div class="c-label">原计划总利息</div><div class="c-val">' + wan(r.interestTotal + r.saved) + '</div></div>' +
      '<div class="cmp"><div class="c-label">提前后总利息</div><div class="c-val up">' + wan(r.interestTotal) + '</div></div>' +
      '<div class="cmp"><div class="c-label">节省利息 / 缩短期限</div><div class="c-val down">' + wan(r.saved) + (shorten > 0 ? ' / ' + shorten + ' 期' : '') + '</div></div>';
  }

  function buildYearData(rows, startDate) {
    var map = new Map();
    rows.forEach(function (r) {
      var d = addMonths(startDate, r.k - 1);
      var y = d.getFullYear();
      if (!map.has(y)) map.set(y, { year: y, principal: 0, interest: 0, prep: 0 });
      var o = map.get(y);
      o.principal += r.principal;
      o.interest += r.interest;
      o.prep += r.prep;
    });
    return Array.from(map.values());
  }

  function renderYearChart(data) {
    var W = 760, H = 300, pl = 64, pr = 14, pt = 16, pb = 40;
    var pw = W - pl - pr, ph = H - pt - pb;
    if (!data.length) return '<div class="empty">暂无数据</div>';

    var maxV = data.reduce(function (m, d) {
      return Math.max(m, d.principal + d.interest + d.prep);
    }, 0);
    var top = niceMax(maxV);
    var grid = '', bars = '', labels = '';

    for (var g = 0; g <= 4; g++) {
      var v = (top * g) / 4;
      var gy = pt + ph - (v / top) * ph;
      grid += '<line x1="' + pl + '" y1="' + gy.toFixed(1) + '" x2="' + (W - pr) + '" y2="' + gy.toFixed(1) + '" stroke="#f4e9e2"/>';
      grid += '<text x="' + (pl - 8) + '" y="' + (gy + 4).toFixed(1) + '" text-anchor="end" font-size="11" fill="#a89a8e">' + wan(v) + '</text>';
    }

    var bw = pw / data.length;
    var barW = Math.max(5, Math.min(28, bw * 0.58));
    var step = Math.max(1, Math.ceil(data.length / 12));

    data.forEach(function (d, idx) {
      var cx = pl + bw * idx + bw / 2;
      var base = pt + ph;
      var hp = (d.principal / top) * ph;
      var hi = (d.interest / top) * ph;
      var hq = (d.prep / top) * ph;

      bars += '<g><title>' + d.year + '年：本金 ' + wan(d.principal) + '，利息 ' + wan(d.interest) + '，提前还款 ' + wan(d.prep) + '</title>';
      bars += '<rect x="' + (cx - barW / 2).toFixed(1) + '" y="' + (base - hp).toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + hp.toFixed(1) + '" fill="#e8664a" rx="1.5"/>';
      base -= hp;
      bars += '<rect x="' + (cx - barW / 2).toFixed(1) + '" y="' + (base - hi).toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + hi.toFixed(1) + '" fill="#f5bda7" rx="1.5"/>';
      base -= hi;
      if (hq > 0.4) {
        bars += '<rect x="' + (cx - barW / 2).toFixed(1) + '" y="' + (base - hq).toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + hq.toFixed(1) + '" fill="#d8a04a" rx="1.5"/>';
      }
      bars += '</g>';

      if (idx % step === 0) {
        var an = (idx + step >= data.length && idx > 0) ? 'end' : 'middle';
        labels += '<text x="' + cx.toFixed(1) + '" y="' + (H - 14) + '" text-anchor="' + an + '" font-size="11" fill="#a89a8e">' + d.year + '</text>';
      }
    });

    return '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="xMidYMid meet">' + grid + bars + labels + '</svg>';
  }

  function renderBalanceChart(rows, startDate, principal) {
    var W = 760, H = 300, pl = 64, pr = 14, pt = 16, pb = 40;
    var pw = W - pl - pr, ph = H - pt - pb;
    if (!rows.length || !(principal > 0)) return '<div class="empty">暂无数据</div>';

    var maxBal = principal;
    var n = rows.length;
    var pts = [{ k: 0, b: principal }];
    rows.forEach(function (r) { pts.push({ k: r.k, b: r.bal }); });

    var grid = '';
    for (var g = 0; g <= 4; g++) {
      var v = (maxBal * g) / 4;
      var gy = pt + ph - (v / maxBal) * ph;
      grid += '<line x1="' + pl + '" y1="' + gy.toFixed(1) + '" x2="' + (W - pr) + '" y2="' + gy.toFixed(1) + '" stroke="#f4e9e2"/>';
      grid += '<text x="' + (pl - 8) + '" y="' + (gy + 4).toFixed(1) + '" text-anchor="end" font-size="11" fill="#a89a8e">' + wan(v) + '</text>';
    }

    var line = '', area = '';
    pts.forEach(function (p, idx) {
      var x = pl + (p.k / n) * pw;
      var y = pt + ph - (p.b / maxBal) * ph;
      if (idx === 0) {
        line += 'M' + x.toFixed(1) + ' ' + y.toFixed(1) + ' ';
        area += 'M' + x.toFixed(1) + ' ' + (pt + ph).toFixed(1) + ' L' + x.toFixed(1) + ' ' + y.toFixed(1) + ' ';
      } else {
        line += 'L' + x.toFixed(1) + ' ' + y.toFixed(1) + ' ';
        area += 'L' + x.toFixed(1) + ' ' + y.toFixed(1) + ' ';
      }
    });
    area += 'L' + (pl + pw).toFixed(1) + ' ' + (pt + ph).toFixed(1) + ' Z';

    var dots = '';
    rows.forEach(function (r) {
      if (r.prep > 0.5) {
        var x = pl + (r.k / n) * pw;
        var y = pt + ph - (r.bal / maxBal) * ph;
        dots += '<circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="3.5" fill="#d8a04a" stroke="#fff" stroke-width="1.5"><title>第' + r.k + '期提前还款</title></circle>';
      }
    });

    var ticks = '';
    for (var t = 0; t <= 4; t++) {
      var k = Math.round((n * t) / 4);
      var tx = pl + (k / n) * pw;
      var label = k === 0 ? '起点' : '第 ' + k + ' 期';
      var anchor = t === 0 ? 'start' : (t === 4 ? 'end' : 'middle');
      ticks += '<text x="' + tx.toFixed(1) + '" y="' + (H - 14) + '" text-anchor="' + anchor + '" font-size="11" fill="#a89a8e">' + label + '</text>';
    }

    return '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="xMidYMid meet">' +
      '<defs><linearGradient id="balGrad" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="#3f8f7f" stop-opacity="0.22"/>' +
      '<stop offset="100%" stop-color="#3f8f7f" stop-opacity="0.02"/>' +
      '</linearGradient></defs>' +
      grid +
      '<path d="' + area + '" fill="url(#balGrad)"/>' +
      '<path d="' + line + '" fill="none" stroke="#3f8f7f" stroke-width="2.2"/>' +
      dots + ticks +
      '</svg>';
  }

  function renderCharts(r) {
    $('chartYear').innerHTML = renderYearChart(buildYearData(r.rows, state.startDate));
    $('chartBalance').innerHTML = renderBalanceChart(r.rows, state.startDate, r.principalTotal);
  }

  function renderTableOptions(r) {
    var sel = $('filterYear');
    var cur = sel.value || 'all';
    var years = [];

    r.rows.forEach(function (row) {
      var y = addMonths(state.startDate, row.k - 1).getFullYear();
      if (years.indexOf(y) < 0) years.push(y);
    });

    var html = '<option value="all">全部年份</option>';
    years.forEach(function (y) {
      html += '<option value="' + y + '">' + y + ' 年</option>';
    });
    sel.innerHTML = html;

    if (years.map(String).indexOf(cur) >= 0) sel.value = cur;
  }

  function renderTable(r) {
    var tbody = document.querySelector('#scheduleTable tbody');
    if (!r.rows.length) {
      tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;color:#9aa7b4;padding:26px">暂无数据，请填写贷款金额</td></tr>';
      $('tableNote').textContent = '—';
      return;
    }

    var ySel = $('filterYear').value || 'all';
    var lSel = $('filterLoan').value || 'all';
    if (lSel === 'gjj' && !r.useGjj) { lSel = 'all'; $('filterLoan').value = 'all'; }
    if (lSel === 'sy' && !r.useSy) { lSel = 'all'; $('filterLoan').value = 'all'; }

    var kw = ($('filterKw').value || '').trim();
    var html = [];
    var count = 0;

    for (var i = 0; i < r.rows.length; i++) {
      var row = r.rows[i];
      var d = addMonths(state.startDate, row.k - 1);
      var ds = fmtDate(d);
      var year = d.getFullYear();

      if (ySel !== 'all' && String(year) !== ySel) continue;
      if (kw && String(row.k).indexOf(kw) < 0 && ds.indexOf(kw) < 0 && String(year).indexOf(kw) < 0) continue;

      var pay, prin, intr, prep, bal;
      if (lSel === 'gjj') {
        pay = row.gjjPay; prin = row.gjjPrincipal; intr = row.gjjInterest; prep = row.gjjPrepay; bal = row.gjjBal;
      } else if (lSel === 'sy') {
        pay = row.syPay; prin = row.syPrincipal; intr = row.syInterest; prep = row.syPrepay; bal = row.syBal;
      } else {
        pay = row.pay; prin = row.principal; intr = row.interest; prep = row.prep; bal = row.bal;
      }

      var isPaid = row.k <= r.paid;
      var cls = (isPaid ? 'paid' : '') + (row.prep > 0.5 ? ' has-prep' : '');
      html.push(
        '<tr class="' + cls + '">' +
        '<td>' + row.k + (isPaid ? '<span class="badge">已还</span>' : '') + '</td>' +
        '<td>' + ds + '</td>' +
        '<td>' + money(pay, 2) + '</td>' +
        '<td>' + money(prin, 2) + '</td>' +
        '<td>' + money(intr, 2) + '</td>' +
        '<td>' + (prep > 0.005 ? money(prep, 2) : '—') + '</td>' +
        '<td>' + money(bal, 2) + '</td>' +
        '</tr>'
      );
      count++;
    }

    if (!count) {
      tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;color:#9aa7b4;padding:26px">没有匹配的记录</td></tr>';
    } else {
      tbody.innerHTML = html.join('');
    }

    var first = addMonths(state.startDate, 0);
    var last = addMonths(state.startDate, r.rows.length - 1);
    $('tableNote').textContent = '共 ' + r.rows.length + ' 期（' + fmtDate(first) + ' 至 ' + fmtDate(last) + '）· 当前显示 ' + count + ' 行 · 总利息 ' + wan(r.interestTotal) + ' · 提前还款 ' + r.prepayCount + ' 笔 · 结果四舍五入到分，以银行账单为准';
  }

  function recalc() {
    var r = computeAll(state);
    latest = r;
    calcPlanMemo = null;
    renderSummary(r);
    renderPrepayList();
    renderCompare(r);
    renderCharts(r);
    renderTableOptions(r);
    renderTable(r);
  }

  /* ---------------- 我的贷款 ---------------- */

  var LOAN_NAME = { gjj: '住房公积金贷款', sy: '商业性住房贷款' };
  var STATUS_NAME = { paid: '已还', due: '未还', overdue: '逾期', settled: '已结清' };
  var STATUS_CLS = { paid: 'st-paid', due: 'st-due', overdue: 'st-over', settled: 'st-end' };

  // 按自然日实时推算状态：还款日已过 → 已还（显式结清 / 逾期保持原样）
  // 例：今天是 12-21，则 12-20 这一期自动变为「已还」，卡片顺延到下一期
  function effStatus(r) {
    if (!r) return 'due';
    if (r.status === 'settled') return 'settled';
    if (r.status === 'overdue') return 'overdue';
    if (r.status === 'paid') return 'paid';
    return r.date < todayISO() ? 'paid' : 'due';
  }

  function summarizeRecords(list) {
    if (!list || !list.length) return null;
    var sorted = list.slice().sort(function (a, b) {
      return a.date < b.date ? -1 : a.date > b.date ? 1 : 0;
    });

    var paid = [];
    var remain = [];
    sorted.forEach(function (r) {
      var st = effStatus(r);
      if (st === 'paid' || st === 'settled') paid.push(r);
      else remain.push(r);
    });

    var paidPrincipal = 0;
    var paidInterest = 0;
    paid.forEach(function (r) { paidPrincipal += r.principal; paidInterest += r.interest; });

    var remainInterest = 0;
    remain.forEach(function (r) { remainInterest += r.interest; });

    var remainPrincipal;
    if (paid.length) {
      remainPrincipal = paid[paid.length - 1].balance;
    } else if (remain.length) {
      remainPrincipal = remain[0].balance + remain[0].principal;
    } else {
      remainPrincipal = sorted[sorted.length - 1].balance;
    }
    if (!(remainPrincipal > 0)) remainPrincipal = 0;

    var next = remain.length ? remain[0] : null;
    var last = sorted[sorted.length - 1];
    var finished = remain.length === 0;
    // 末期已还且余额归零（或导入即标记结清）才算真正结清；只导入部分历史时仅视为「无后续期次」
    var settled = finished && (last.status === 'settled' || remainPrincipal <= 0.01);

    return {
      total: sorted.length,
      paidCount: paid.length,
      remain: remain.length,
      remainYears: remain.length / 12,
      remainPrincipal: remainPrincipal,
      remainInterest: remainInterest,
      remainWithInterest: remainPrincipal + remainInterest,
      paidPrincipal: paidPrincipal,
      paidInterest: paidInterest,
      nextPay: next ? next.total : 0,
      nextDate: next ? next.date : '',
      nextPrincipal: next ? next.principal : 0,
      nextInterest: next ? next.interest : 0,
      nextBalance: next ? next.balance : 0,
      lastPaidDate: paid.length ? paid[paid.length - 1].date : '',
      finished: finished,
      settledAll: settled,
      asOf: todayISO(),
      startDate: sorted[0].date,
      endDate: last.date
    };
  }

  function computeLoanView(records) {
    var g = [];
    var s = [];
    (records || []).forEach(function (r) {
      if (r.type === 'gjj') g.push(r); else s.push(r);
    });
    return {
      gjj: summarizeRecords(g),
      sy: summarizeRecords(s),
      records: records || []
    };
  }

  function loanCardHtml(type, sum) {
    var cls = 'sum-card' + (type === 'sy' ? ' sy' : '');
    var dot = type === 'sy' ? 'd-sy' : 'd-gjj';
    var name = LOAN_NAME[type];

    function item(label, val, hl) {
      return '<div class="sc-item"><span>' + label + '</span><b' + (hl ? ' class="hl"' : '') + '>' + val + '</b></div>';
    }

    if (!sum) {
      return '<div class="' + cls + ' empty-card">' +
        '<div class="sc-head"><i class="dot ' + dot + '"></i>' + name + '</div>' +
        '<div class="empty" style="margin-top:14px">暂无数据<br>导入还款计划或按试算方案生成</div>' +
        '</div>';
    }

    return '<div class="' + cls + '">' +
      '<div class="sc-head"><i class="dot ' + dot + '"></i>' + name +
      (sum.settledAll
        ? '<span class="status-chip st-end">已结清</span>'
        : (sum.finished
          ? '<span class="rc-tag">无后续期次</span>'
          : '<span class="rc-tag">截至 ' + sum.asOf + '</span>')) + '</div>' +
      '<div class="sc-bal">' + money(sum.remainPrincipal, 0) + '<span class="unit">元</span></div>' +
      '<div class="sc-cap">剩余本金余额' + (sum.lastPaidDate ? '（已还至 ' + sum.lastPaidDate + '）' : '') + '</div>' +
      '<div class="sc-grid">' +
      item('剩余年限', sum.remainYears.toFixed(1) + ' 年', true) +
      item('剩余还款期数', sum.remain + ' 期') +
      item('剩余本金余额', money(sum.remainPrincipal, 0) + ' 元') +
      item('剩余本金余额（含利息）', money(sum.remainWithInterest, 0) + ' 元', true) +
      item('已还本金', money(sum.paidPrincipal, 0) + ' 元') +
      item('已还利息', money(sum.paidInterest, 0) + ' 元') +
      '</div>' +
      '<div class="sc-foot">' +
      (sum.finished
        ? '<span>' + (sum.settledAll ? '全部 ' + sum.total + ' 期已还完' : '还款计划已到末期') +
          ' · 末次 ' + sum.endDate + '</span>'
        : '<span>下期应还 <b>' + money(sum.nextPay, 0) + '</b> 元 · ' + sum.nextDate + '</span>' +
          '<span>其中本金 ' + money(sum.nextPrincipal, 0) + ' / 利息 ' + money(sum.nextInterest, 0) +
          ' · 还后余额 ' + money(sum.nextBalance, 0) + '</span>') +
      '<span>共 ' + sum.total + ' 期 · 已还 ' + sum.paidCount + ' 期 · 末次 ' + sum.endDate + '</span>' +
      '</div>' +
      '</div>';
  }

  function renderLoanTable(view) {
    var tbody = document.querySelector('#loanTable tbody');
    var recs = (view && view.records) || [];

    if (!recs.length) {
      tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;color:#9aa7b4;padding:26px">暂无还款记录</td></tr>';
      return;
    }

    var tSel = $('loanFilterType').value || 'all';
    var sSel = $('loanFilterStatus').value || 'all';
    var kw = ($('loanFilterKw').value || '').trim();
    var html = [];
    var count = 0;

    recs.forEach(function (r) {
      var st = effStatus(r);
      if (tSel !== 'all' && r.type !== tSel) return;
      if (sSel !== 'all' && st !== sSel) return;
      if (kw) {
        var hay = r.date + ' ' + money(r.principal, 0) + ' ' + money(r.total, 0) + ' ' + money(r.balance, 0);
        if (hay.indexOf(kw) < 0) return;
      }
      html.push(
        '<tr class="' + (st === 'paid' || st === 'settled' ? 'paid' : '') + '">' +
        '<td>' + (r.type === 'sy' ? '商贷' : '公积金') + '</td>' +
        '<td>' + r.date + '</td>' +
        '<td>' + money(r.principal, 2) + '</td>' +
        '<td>' + money(r.interest, 2) + '</td>' +
        '<td>' + money(r.total, 2) + '</td>' +
        '<td>' + money(r.balance, 2) + '</td>' +
        '<td><span class="status-chip ' + STATUS_CLS[st] + '">' + STATUS_NAME[st] + '</span></td>' +
        '</tr>'
      );
      count++;
    });

    if (!count) {
      tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;color:#9aa7b4;padding:26px">没有匹配的记录</td></tr>';
    } else {
      tbody.innerHTML = html.join('');
    }
  }

  function renderLoans() {
    var view = computeLoanView(state.loanRecords);
    $('loanCards').innerHTML = loanCardHtml('gjj', view.gjj) + loanCardHtml('sy', view.sy);
    renderLoanTable(view);

    var total = view.records.length;
    if (!total) {
      $('loanNote').textContent = '尚未导入数据。可先「下载导入模板」，填好银行还款计划后导入；也可点「按试算方案生成」，用当前试算参数生成一份计划。';
    } else {
      var parts = [];
      if (view.gjj) parts.push('公积金 ' + view.gjj.paidCount + '/' + view.gjj.total + ' 期');
      if (view.sy) parts.push('商贷 ' + view.sy.paidCount + '/' + view.sy.total + ' 期');
      $('loanNote').textContent = '共 ' + total + ' 条还款记录（' + parts.join(' · ') + '）· 状态按今天（' + todayISO() +
        '）实时推算：还款日已过记为已还，卡片自动顺延到下一期；剩余本金余额取最后一次已还期的本金余额，含息余额 = 剩余本金 + 剩余各期应还利息';
    }
    renderLoanForecast();
  }

  /* ---------------- 我的贷款 · 提前还款预测（只读试算，不写回任何数据） ---------------- */

  function fcRemaining(records, type) {
    return (records || []).filter(function (r) { return r.type === type; })
      .slice().sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; })
      .filter(function (r) {
        var st = effStatus(r);
        return st !== 'paid' && st !== 'settled';
      });
  }

  // 判断剩余计划像等额本息还是等额本金：看哪种口径在剩余期次里更稳定
  function fcMethod(list) {
    if (list.length < 2) return 'equal_payment';
    var p0 = list[0].principal, p1 = list[list.length - 1].principal;
    var t0 = list[0].total, t1 = list[list.length - 1].total;
    var pv = Math.abs(p1 - p0) / Math.max(p0, 1);
    var tv = Math.abs(t1 - t0) / Math.max(t0, 1);
    return pv < tv ? 'equal_principal' : 'equal_payment';
  }

  // 由还款计划反推月利率：当期利息 / 期初余额（余额 = 期末余额 + 当期本金）
  function fcMonthlyRate(list) {
    var arr = [];
    for (var q = 0; q < list.length && q < 6; q++) {
      var r = list[q];
      var before = r.balance + r.principal;
      if (before > 0 && r.interest > 0) arr.push(r.interest / before);
    }
    if (!arr.length) return 0;
    arr.sort(function (a, b) { return a - b; });
    return arr[Math.floor(arr.length / 2)];
  }

  // 逐期摊还：等额本息按固定月供 pay 扣息；等额本金按固定本金 pay 扣
  function fcAmortize(bal, i, method, pay, limit) {
    var interest = 0, m = 0;
    var cap = limit || 1200;
    while (bal > 0.005 && m < cap) {
      m++;
      var int = bal * i;
      var p = method === 'equal_payment' ? pay - int : pay;
      if (p <= 0 || p > bal) p = bal;
      interest += int;
      bal -= p;
    }
    return { months: m, interest: interest };
  }

  function forecastPrepay(type, afterN, amount, mode) {
    var rem = fcRemaining(state.loanRecords, type);
    if (!rem.length) return null;
    var k = Math.min(Math.max(1, Math.round(afterN)), rem.length);
    var prep = Math.max(0, Number(amount) || 0);

    var baseInterest = 0;
    rem.forEach(function (r) { baseInterest += r.interest; });
    var paidInterest = 0;
    for (var j = 0; j < k; j++) paidInterest += rem[j].interest;

    var balAtPrepay = rem[k - 1].balance;
    var after = rem.slice(k);
    var nextTotal = rem[k - 1].total;
    var baseEnd = rem[rem.length - 1].date;

    // 金额达到或超过当时剩余本金 → 直接结清
    if (prep >= balAtPrepay - 0.005) {
      return {
        loan: type, k: k, prepDate: rem[k - 1].date, balance: balAtPrepay,
        prep: Math.min(prep, balAtPrepay), cleared: true,
        baseInterest: baseInterest, newInterest: paidInterest,
        saved: baseInterest - paidInterest,
        baseMonths: rem.length, newMonths: k, savedMonths: after.length,
        baseNext: nextTotal, newNext: 0,
        baseEnd: baseEnd, newEnd: rem[k - 1].date,
        method: after.length ? fcMethod(after) : 'equal_payment', rate: 0
      };
    }
    if (!after.length) return null;

    var i = fcMonthlyRate(after);
    var method = fcMethod(after);
    var bal = balAtPrepay - prep;
    var n = after.length;
    var sim, newNext;

    if (method === 'equal_payment') {
      var M = after[0].total;
      if (mode === 'reduce') {
        M = i > 0 ? bal * i * Math.pow(1 + i, n) / (Math.pow(1 + i, n) - 1) : bal / n;
        sim = fcAmortize(bal, i, 'equal_payment', M, n);
      } else {
        sim = fcAmortize(bal, i, 'equal_payment', M, 1200);
      }
      newNext = M;
    } else {
      var p = after[0].principal;
      if (mode === 'reduce') {
        p = bal / n;
        sim = fcAmortize(bal, i, 'equal_principal', p, n);
      } else {
        sim = fcAmortize(bal, i, 'equal_principal', p, 1200);
      }
      newNext = bal * i + p;
    }

    var newInterest = paidInterest + sim.interest;
    return {
      loan: type, k: k, prepDate: rem[k - 1].date, balance: balAtPrepay,
      prep: prep, cleared: false,
      baseInterest: baseInterest, newInterest: newInterest,
      saved: baseInterest - newInterest,
      baseMonths: rem.length, newMonths: k + sim.months, savedMonths: rem.length - k - sim.months,
      baseNext: nextTotal, newNext: newNext,
      baseEnd: baseEnd, newEnd: fmtDate(addMonths(rem[k - 1].date, sim.months)),
      method: method, rate: i * 12 * 100
    };
  }

  function fmtMonths(m) {
    m = Math.max(0, Math.round(m));
    var y = Math.floor(m / 12), r = m % 12;
    if (y && r) return y + ' 年 ' + r + ' 个月';
    if (y) return y + ' 年';
    return r + ' 个月';
  }

  // 只读渲染：不调用 persist()，不修改 state.loanRecords / state.cash
  function renderLoanForecast() {
    var card = $('loanFcCard');
    if (!card) return;
    var recs = state.loanRecords || [];
    var types = [];
    ['gjj', 'sy'].forEach(function (t) {
      if (fcRemaining(recs, t).length) types.push(t);
    });
    if (!types.length) {
      card.hidden = true;
      return;
    }
    card.hidden = false;

    var sel = $('fcLoan');
    var prev = sel.value;
    sel.innerHTML = types.map(function (t) {
      return '<option value="' + t + '">' + LOAN_NAME[t] + '</option>';
    }).join('');
    if (types.indexOf(prev) >= 0) sel.value = prev;
    else sel.value = types.indexOf('sy') >= 0 ? 'sy' : types[0];

    var type = sel.value;
    var afterN = Math.round(Number($('fcPeriod').value) || 1);
    var amount = Number($('fcAmount').value) || 0;
    var mode = $('fcMode').value === 'reduce' ? 'reduce' : 'shorten';
    var r = forecastPrepay(type, afterN, amount, mode);
    var box = $('fcResult');
    if (!r) { box.innerHTML = ''; return; }

    var isGjj = type === 'gjj';
    var endLine = r.cleared
      ? '第 ' + r.k + ' 期（' + r.prepDate + '）直接结清'
      : (r.savedMonths > 0
        ? '提前 ' + fmtMonths(r.savedMonths) + '结清'
        : '期限不变');
    var endSub = r.cleared
      ? '原计划要到 ' + r.baseEnd + ' 才还完'
      : '原 ' + r.baseEnd + ' → 新 ' + r.newEnd + '（剩 ' + r.baseMonths + ' 期 → ' + r.newMonths + ' 期）';
    var monthlyLine, monthlySub;
    if (r.cleared) {
      monthlyLine = '0 元';
      monthlySub = '结清后不再有月供（原月供 ' + money(r.baseNext, 0) + ' 元）';
    } else if (mode === 'shorten') {
      monthlyLine = money(r.baseNext, 0) + ' 元';
      monthlySub = '月供不变（现应还 ' + money(r.baseNext, 0) + ' 元）';
    } else {
      monthlyLine = money(r.newNext, 0) + ' 元';
      monthlySub = '原月供 ' + money(r.baseNext, 0) + ' 元，每月少还 ' +
        money(Math.max(0, r.baseNext - r.newNext), 0) + ' 元';
    }
    var rateSub = r.method === 'equal_principal' ? '等额本金' : '等额本息';
    if (r.rate > 0) rateSub += ' · 反推年化约 ' + r.rate.toFixed(2) + '%';

    box.innerHTML =
      '<div class="fc-cell hl">' +
        '<span>可节省利息</span>' +
        '<b>' + (r.saved > 0.5 ? money(r.saved, 0) + ' 元' : '—') + '</b>' +
        '<em>剩余利息 ' + money(r.baseInterest, 0) + ' 元 → ' + money(r.newInterest, 0) + ' 元</em>' +
      '</div>' +
      '<div class="fc-cell">' +
        '<span>结清时间</span>' +
        '<b>' + endLine + '</b>' +
        '<em>' + endSub + '</em>' +
      '</div>' +
      '<div class="fc-cell">' +
        '<span>' + (mode === 'reduce' && !r.cleared ? '新月供（首期）' : '月供') + '</span>' +
        '<b>' + monthlyLine + '</b>' +
        '<em>' + monthlySub + '</em>' +
      '</div>' +
      '<p class="fc-concl">' +
        '<b>' + LOAN_NAME[type] + '</b>：在未来第 ' + r.k + ' 期还款后（' + r.prepDate + '）提前还 <b>' +
        money(r.prep, 0) + ' 元</b>' + (r.cleared ? '，正好结清该笔贷款' : '') +
        '，当时剩余本金 ' + money(r.balance, 0) + ' 元 → ' + money(Math.max(0, r.balance - r.prep), 0) + ' 元；' +
        '按当前计划剩余利息 ' + money(r.baseInterest, 0) + ' 元，预测后将付 ' + money(r.newInterest, 0) + ' 元，' +
        '少付 <b>' + money(Math.max(0, r.saved), 0) + ' 元</b>。' +
        '<span class="fc-src">（' + rateSub + '；以上为推算值，实际以银行测算为准）</span>' +
      '</p>';
  }

  function recordsFromCalc() {
    var r = computeAll(state);
    var out = [];
    r.rows.forEach(function (row) {
      var d = fmtDate(addMonths(state.startDate, row.k - 1));
      var status = row.k <= r.paid ? 'paid' : 'due';
      if (state.loanType !== 'sy' && state.gjj.amount > 0 && row.gjjPay > 0) {
        out.push({
          type: 'gjj', date: d, principal: row.gjjPrincipal, interest: row.gjjInterest,
          total: row.gjjPay, balance: row.gjjBal, status: status
        });
      }
      if (state.loanType !== 'gjj' && state.sy.amount > 0 && row.syPay > 0) {
        out.push({
          type: 'sy', date: d, principal: row.syPrincipal, interest: row.syInterest,
          total: row.syPay, balance: row.syBal, status: status
        });
      }
    });
    return cleanRecords(out);
  }

  /* ---------------- 密码复杂度策略（服务端 app_meta.pwd_policy） ---------------- */

  var PWD_PRESETS = {
    legacy: { preset: 'legacy', minLen: 4, maxLen: 8, digitOnly: true, lower: false, upper: false, digit: false, symbol: false },
    standard: { preset: 'standard', minLen: 8, maxLen: 32, digitOnly: false, lower: true, upper: false, digit: true, symbol: false },
    strong: { preset: 'strong', minLen: 10, maxLen: 32, digitOnly: false, lower: true, upper: true, digit: true, symbol: true }
  };
  var LOGIN_USER_KEY = 'wb_ledger_last_user';
  var loginBusy = false;
  var loginLockTimer = null;

  function clonePolicy(p) { return JSON.parse(JSON.stringify(p)); }

  function normPwdPolicy(p) {
    if (!p || typeof p !== 'object') return clonePolicy(PWD_PRESETS.standard);
    var preset = String(p.preset || '').toLowerCase();
    if (PWD_PRESETS[preset]) return clonePolicy(PWD_PRESETS[preset]);
    var minLen = Math.round(Number(p.minLen));
    if (!isFinite(minLen) || !minLen) minLen = 8;
    minLen = Math.max(4, Math.min(64, minLen));
    var maxLen = Math.round(Number(p.maxLen));
    if (!isFinite(maxLen) || !maxLen) maxLen = 32;
    maxLen = Math.max(minLen, Math.min(64, maxLen));
    var digitOnly = !!p.digitOnly;
    return {
      preset: 'custom', minLen: minLen, maxLen: maxLen, digitOnly: digitOnly,
      lower: digitOnly ? false : (p.lower !== undefined ? !!p.lower : true),
      upper: digitOnly ? false : !!p.upper,
      digit: digitOnly ? false : (p.digit !== undefined ? !!p.digit : true),
      symbol: digitOnly ? false : !!p.symbol
    };
  }

  function currentPwdPolicy() {
    return normPwdPolicy(auth && auth.pwdPolicy);
  }

  function pwdRuleText(p) {
    p = normPwdPolicy(p);
    if (p.digitOnly) return p.minLen + '-' + p.maxLen + ' 位纯数字';
    var parts = ['至少 ' + p.minLen + ' 位'];
    if (p.maxLen < 32) parts.push('最多 ' + p.maxLen + ' 位');
    var req = [];
    if (p.lower) req.push('小写字母');
    if (p.upper) req.push('大写字母');
    if (p.digit) req.push('数字');
    if (p.symbol) req.push('特殊字符');
    if (req.length) parts.push('需包含' + req.join('、'));
    return parts.join('，');
  }

  function pwdRuleItems(p) {
    p = normPwdPolicy(p);
    if (p.digitOnly) {
      return [{ label: p.minLen + '-' + p.maxLen + ' 位纯数字', ok: function (s) {
        return s.length >= p.minLen && s.length <= p.maxLen && /^\d+$/.test(s);
      } }];
    }
    var items = [{ label: '长度 ' + p.minLen + '-' + p.maxLen + ' 位', ok: function (s) {
      return s.length >= p.minLen && s.length <= p.maxLen;
    } }];
    if (p.lower) items.push({ label: '含小写字母', ok: function (s) { return /[a-z]/.test(s); } });
    if (p.upper) items.push({ label: '含大写字母', ok: function (s) { return /[A-Z]/.test(s); } });
    if (p.digit) items.push({ label: '含数字', ok: function (s) { return /[0-9]/.test(s); } });
    if (p.symbol) items.push({ label: '含特殊字符', ok: function (s) { return /[^A-Za-z0-9]/.test(s); } });
    return items;
  }

  /** 按当前策略校验密码，通过返回空字符串，否则返回提示文案 */
  function pwdCheck(pwd, username, policy) {
    var p = normPwdPolicy(policy || currentPwdPolicy());
    var s = String(pwd == null ? '' : pwd);
    if (!s) return '请输入密码';
    if (s.length < p.minLen) return '密码至少需要 ' + p.minLen + ' 位（当前 ' + s.length + ' 位）';
    if (s.length > p.maxLen) return '密码最多 ' + p.maxLen + ' 位';
    if (/\s/.test(s)) return '密码不能包含空格';
    if (p.digitOnly) {
      if (!/^\d+$/.test(s)) return '按当前规则，密码只能包含数字（' + p.minLen + '-' + p.maxLen + ' 位）';
    } else {
      if (p.lower && !/[a-z]/.test(s)) return '密码需要包含小写字母（a-z）';
      if (p.upper && !/[A-Z]/.test(s)) return '密码需要包含大写字母（A-Z）';
      if (p.digit && !/[0-9]/.test(s)) return '密码需要包含数字（0-9）';
      if (p.symbol && !/[^A-Za-z0-9]/.test(s)) return '密码需要包含特殊字符（如 !@#$% 等）';
    }
    if (s.length >= 4) {
      var same = true;
      for (var i = 1; i < s.length; i++) if (s.charAt(i) !== s.charAt(0)) { same = false; break; }
      if (same) return '密码不能全部是相同字符';
    }
    var name = String(username || '').trim();
    if (name && s.toLowerCase() === name.toLowerCase()) return '密码不能与用户名相同';
    return '';
  }

  function pwdStrength(pwd) {
    var s = String(pwd || '');
    if (!s) return 0;
    var score = 0;
    if (s.length >= 8) score += 1;
    if (s.length >= 12) score += 1;
    var kinds = 0;
    if (/[a-z]/.test(s)) kinds++;
    if (/[A-Z]/.test(s)) kinds++;
    if (/[0-9]/.test(s)) kinds++;
    if (/[^A-Za-z0-9]/.test(s)) kinds++;
    score += Math.max(0, kinds - 1);
    if (s.length < 6) score = Math.min(score, 1);
    return Math.max(1, Math.min(4, score));
  }

  function pwdRulePillsHtml(pwd, username, policy) {
    var s = String(pwd || '');
    var items = pwdRuleItems(policy);
    var html = items.map(function (it) {
      return '<span class="prule' + (it.ok(s) ? ' on' : '') + '"><i></i>' + esc(it.label) + '</span>';
    }).join('');
    var name = String(username || '').trim();
    if (name) {
      var same = !!s && s.toLowerCase() === name.toLowerCase();
      html += '<span class="prule' + (s && !same ? ' on' : '') + '"><i></i>不与用户名相同</span>';
    }
    return html;
  }

  function fillRuleList(elId, pwd, username, policy) {
    var box = $(elId);
    if (box) box.innerHTML = pwdRulePillsHtml(pwd, username, policy || currentPwdPolicy());
  }

  /* ---------------- 登录 / 会话 ---------------- */
  /* 密码校验与会话都由服务端（MySQL + HttpOnly Cookie）负责，前端只保留锁定状态 */

  var cashUnlocked = false;
  var pwdMode = '';
  var pwdCallback = null;
  var loginMode = 'login';

  var cashYear = '';
  var cashYearPicked = false; // 默认当年只展示当月及之后；手动选年后展示整年 12 个月
  var cashOpenMap = {};

  function cashCol(key) {
    for (var i = 0; i < CASH_COLS.length; i++) {
      if (CASH_COLS[i].key === key) return CASH_COLS[i];
    }
    return null;
  }

  /* ---------------- 服务端接口 / 同步状态 ---------------- */

  var auth = { hasUser: false, authed: false, username: '', role: 'member', perms: { menus: {}, btns: {} }, pwdPolicy: null };
  var sync = { level: 'idle', at: null, err: '', timer: null, busy: false, pending: false, rev: 0 };

  function api(path, opt) {
    var o = opt || {};
    var init = { method: o.method || 'GET', credentials: 'same-origin', headers: {} };
    if (o.body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(o.body);
    }
    if (o.keepalive) init.keepalive = true;
    return fetch('/api' + path, init).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok || data.ok === false) {
          var err = new Error(data.error || ('请求失败（HTTP ' + res.status + '）'));
          err.status = res.status;
          err.code = data.code || '';
          throw err;
        }
        return data;
      });
    }, function () {
      var err = new Error('无法连接服务，请确认 node 服务仍在运行');
      err.status = 0;
      throw err;
    });
  }

  function hhmm(d) {
    if (!d) return '';
    var t = d instanceof Date ? d : new Date(String(d).replace(' ', 'T'));
    if (isNaN(t.getTime())) return '';
    return ('0' + t.getHours()).slice(-2) + ':' + ('0' + t.getMinutes()).slice(-2);
  }

  function cacheSkin(skin) {
    try { localStorage.setItem(SKIN_CACHE_KEY, skin || 'coral'); } catch (e) { /* 忽略 */ }
  }

  function setSync(level, msg) {
    sync.level = level;
    sync.err = level === 'error' ? (msg || '') : '';
    var box = $('tbSync');
    if (!box) return;
    var txt = $('tbSyncText');
    var text = {
      idle: '连接数据库…', pending: '待保存…', saving: '保存中…',
      saved: '已同步 ' + (hhmm(sync.at) || '刚刚'), error: '保存失败', locked: '未登录'
    }[level] || '';
    box.setAttribute('data-state', level);
    if (txt) txt.textContent = text;
    box.title = level === 'error'
      ? '写入 MySQL 失败：' + sync.err
      : '台账数据存放在 MySQL，改动会自动同步到服务端';
  }

  function showDbDown(err) {
    var box = $('dbBanner');
    var msg = (err && err.message) || '数据库未连接';
    if (!box) { toast(msg, true); return; }
    var t = $('dbBannerText');
    if (t) t.textContent = msg + '。服务每 10 秒自动重连，修好 MySQL 后刷新页面即可。';
    box.hidden = false;
  }

  function hideDbDown() {
    var box = $('dbBanner');
    if (box) box.hidden = true;
  }

  /* ---- 持久化：整份快照写回 MySQL（700ms 防抖，失败每 6 秒重试） ---- */
  function persist() {
    if (!auth.authed) return;
    sync.pending = true;
    clearTimeout(sync.timer);
    sync.timer = setTimeout(flushSave, 700);
    setSync('pending');
    scheduleBackup();
  }

  function flushSave(opt) {
    if (!auth.authed) return;
    if (sync.busy) { sync.pending = true; return; }
    var keepalive = !!(opt && opt.keepalive);
    var snapshot;
    try { snapshot = JSON.parse(JSON.stringify(state)); } catch (e) { snapshot = state; }
    sync.busy = true;
    sync.pending = false;
    setSync('saving');
    api('/state', { method: 'PUT', body: { state: snapshot }, keepalive: keepalive }).then(function (d) {
      sync.busy = false;
      sync.rev = d.rev || sync.rev + 1;
      sync.at = new Date();
      setSync('saved');
      hideDbDown();
      if (sync.pending) { clearTimeout(sync.timer); sync.timer = setTimeout(flushSave, 250); }
    }).catch(function (err) {
      sync.busy = false;
      if (err.status === 401) {
        auth.authed = false;
        setSync('locked');
        showLogin('login', { keep: true });
        return;
      }
      sync.pending = true;
      setSync('error', err.message);
      if (err.status === 0 || err.status === 503) showDbDown(err);
      clearTimeout(sync.timer);
      sync.timer = setTimeout(flushSave, 6000);
    });
  }

  function applyServerState() {
    document.documentElement.setAttribute('data-skin', state.skin || 'coral');
    syncForm();
    recalc();
    renderLoans();
    renderCash();
    renderReport();
    applyPerms();
    renderSettings();
    if (currentPage === 'home') renderHome();
    if (currentPage === 'calendar') renderCalendar();
  }

  /* ---- 旧版单文件页面留下的本地数据：首次连上空库时一次性接管 ---- */
  var LEGACY_KEY = 'wb_mortgage_calc_v2';

  function takeLegacyState() {
    var raw;
    try { raw = localStorage.getItem(LEGACY_KEY); } catch (e) { return null; }
    if (!raw) return null;
    var data;
    try { data = JSON.parse(raw); } catch (e) { return null; }
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    var keys = Object.keys(data);
    if (!keys.length) return null;
    // 迁移成功后改名保留，避免清空数据库后被重复灌入；用户仍可从备份恢复
    try {
      localStorage.setItem(LEGACY_KEY + '.migrated', raw);
      localStorage.removeItem(LEGACY_KEY);
    } catch (e) { /* 无写入权限时下次仍会提示，可接受 */ }
    return data;
  }

  function loadRemoteState() {
    setSync('idle');
    return api('/state').then(function (d) {
      sync.rev = d.rev || 0;
      sync.at = d.savedAt ? new Date(String(d.savedAt).replace(' ', 'T')) : null;
      if (d.hasState && d.state) {
        state = normalize(d.state);
        cacheSkin(state.skin);
        applyServerState();
        setSync('saved');
      } else {
        var legacy = takeLegacyState();
        state = legacy ? normalize(legacy) : defaultState();
        cacheSkin(state.skin);
        applyServerState();
        setSync('pending');
        setTimeout(function () { flushSave(); }, 60);
        if (legacy) {
          toast('已把旧版本地数据导入数据库（' + (legacy.name || '未命名方案') + '）');
        }
      }
      return true;
    });
  }

  /* ---- 启动：询问登录状态 → 拉取台账 ---- */
  /* 启动遮罩：真实台账渲染完成后才收掉，页面不出现默认数据 → 真实数据的跳变 */
  function finishBoot() {
    document.body.classList.remove('booting');
  }

  function bootSession() {
    return api('/auth/status').then(function (d) {
      auth.hasUser = !!d.hasUser;
      auth.authed = !!d.authed;
      auth.username = d.username || '';
      auth.role = (d.user && d.user.role) || 'member';
      auth.perms = cleanPerms(d.user && d.user.perms);
      auth.pwdPolicy = normPwdPolicy(d.pwdPolicy);
      if (!d.hasUser) { showLogin('setup'); return false; }
      if (!d.authed) { showLogin('login'); return false; }
      // 先拿到台账再收掉启动遮罩与登录页，避免先闪一帧默认数据再跳成真实数据
      return loadRemoteState().then(function () {
        hideLogin();
        return true;
      });
    }).catch(function (err) {
      showDbDown(err);
      showLogin('login', { keep: true });
      return false;
    });
  }

  function showLogin(mode, opts) {
    var keep = !!(opts && opts.keep);
    loginMode = mode || (auth.hasUser ? 'login' : 'setup');
    var setup = loginMode === 'setup';
    clearInterval(loginLockTimer);
    loginLockTimer = null;
    loginBusy = false;
    var policy = currentPwdPolicy();

    $('loginUserWrap').hidden = false;
    $('loginUserLabel').textContent = setup ? '管理员用户名' : '用户名';
    $('loginUser').placeholder = setup ? '例如 admin' : '请输入用户名';
    if (!keep || !$('loginUser').value) {
      var remembered = '';
      if (!setup) { try { remembered = localStorage.getItem(LOGIN_USER_KEY) || ''; } catch (e) { /* 忽略 */ } }
      $('loginUser').value = setup ? 'admin' : remembered;
    }
    $('loginPwdLabel').textContent = setup ? '设置访问密码' : '访问密码';
    $('loginPwd').placeholder = setup ? '设置访问密码' : '请输入密码';
    $('loginPwd').autocomplete = setup ? 'new-password' : 'current-password';
    $('loginPwd2Wrap').hidden = !setup;
    $('loginPwd2').placeholder = '再次输入密码';
    $('loginSetupTip').hidden = !setup;
    if (setup) $('loginSetupTip').textContent = '首次使用 · 密码要求：' + pwdRuleText(policy);
    $('loginHeadTitle').textContent = setup ? '开始使用' : '欢迎回来';
    $('loginHeadSub').textContent = setup ? '先创建一个管理员账户' : '登录你的个人资金台账';
    $('loginBrandSub').textContent = setup ? '首次使用，请设置符合规则的访问密码' : '房贷 · 现金流 · 资金台账，一处算清';
    $('loginRow').style.display = setup ? 'none' : '';
    $('loginRules').hidden = !setup;
    var lbTxt = $('loginOk').querySelector('.lb-txt');
    if (lbTxt) lbTxt.textContent = setup ? '创建并进入' : '进入台账';
    setLoginBusy(false);
    resetPwdEyes();
    if (!keep) {
      $('loginPwd').value = '';
      $('loginPwd2').value = '';
      $('loginRemember').checked = false;
    }
    setLoginErr('');
    $('loginCaps').hidden = true;
    clearLoginBad();
    if (setup) paintLoginRules();
    updateLoginClear();
    $('loginPage').hidden = false;
    document.body.classList.add('locked');
    setTimeout(function () {
      var focusId = $('loginUser').value ? 'loginPwd' : 'loginUser';
      try { $(focusId).focus(); } catch (e) { /* 忽略 */ }
    }, 60);
  }

  function paintLoginRules() {
    var box = $('loginRuleList');
    if (!box) return;
    var pwd = $('loginPwd') ? $('loginPwd').value : '';
    box.innerHTML = pwdRulePillsHtml(pwd, '', currentPwdPolicy());
    var meter = $('loginMeter');
    if (meter) meter.setAttribute('data-lv', pwd ? String(pwdStrength(pwd)) : '0');
  }

  function resetPwdEyes() {
    [['loginPwd', 'loginPwdEye'], ['loginPwd2', 'loginPwd2Eye']].forEach(function (pair) {
      var inp = $(pair[0]), eye = $(pair[1]);
      if (inp) inp.type = 'password';
      if (eye) {
        eye.classList.remove('on');
        eye.setAttribute('aria-pressed', 'false');
        eye.setAttribute('aria-label', '显示密码');
      }
    });
  }

  function togglePwdVisible(inputId, btn) {
    var input = $(inputId);
    if (!input) return;
    var show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    if (btn) {
      btn.classList.toggle('on', show);
      btn.setAttribute('aria-pressed', show ? 'true' : 'false');
      btn.setAttribute('aria-label', show ? '隐藏密码' : '显示密码');
    }
    try {
      input.focus();
      var n = input.value.length;
      if (input.setSelectionRange) input.setSelectionRange(n, n);
    } catch (e) { /* 忽略 */ }
  }

  function updateLoginClear() {
    var btn = $('loginUserClear');
    if (btn) btn.hidden = !($('loginUser') && $('loginUser').value);
  }

  function setLoginErr(msg) {
    var box = $('loginErr');
    if (box) box.textContent = msg || '';
  }

  function setLoginBusy(on) {
    loginBusy = !!on;
    var btn = $('loginOk');
    if (!btn) return;
    btn.disabled = !!on;
    btn.classList.toggle('busy', !!on);
    var txt = btn.querySelector('.lb-txt');
    if (txt) {
      txt.textContent = on
        ? (loginMode === 'setup' ? '正在创建…' : '正在登录…')
        : (loginMode === 'setup' ? '创建并进入' : '进入台账');
    }
  }

  function shakeLogin() {
    var box = document.querySelector('#loginPage .login-box');
    if (!box) return;
    box.classList.remove('shake');
    void box.offsetWidth;
    box.classList.add('shake');
    setTimeout(function () { box.classList.remove('shake'); }, 520);
  }

  function startLoginCountdown(secs) {
    clearInterval(loginLockTimer);
    var left = Math.max(1, Math.round(secs));
    setLoginBusy(true);
    setLoginErr('尝试次数过多，请 ' + left + ' 秒后再试');
    loginLockTimer = setInterval(function () {
      left -= 1;
      if (left <= 0) {
        clearInterval(loginLockTimer);
        loginLockTimer = null;
        setLoginBusy(false);
        setLoginErr('');
        return;
      }
      setLoginErr('尝试次数过多，请 ' + left + ' 秒后再试');
    }, 1000);
  }

  /* 标红 / 清除某几个输入框，说明是哪一项没填好 */
  function markLoginBad(ids) {
    clearLoginBad();
    (ids || []).forEach(function (id) {
      var el = $(id);
      if (el) el.classList.add('bad');
    });
    if (ids && ids[0] && $(ids[0])) {
      try { $(ids[0]).focus(); } catch (e) { /* 忽略 */ }
    }
  }

  function clearLoginBad() {
    ['loginUser', 'loginPwd', 'loginPwd2'].forEach(function (id) {
      var el = $(id);
      if (el) el.classList.remove('bad');
    });
  }

  function hideLogin() {
    $('loginPage').hidden = true;
    document.body.classList.remove('locked');
  }

  function loginSubmit() {
    if (loginBusy) return;
    // 去掉零宽字符、全角空格等不可见字符，避免「明明输了却算空」
    var name = String($('loginUser').value || '').replace(/[\u200b-\u200d\ufeff]/g, '').replace(/[\s\u3000]+/g, ' ').trim();
    var v = $('loginPwd').value;
    var setup = loginMode === 'setup';
    var policy = currentPwdPolicy();
    var nameOk = !!name;
    var pwdOk = !!v;

    if (!nameOk && !pwdOk) {
      markLoginBad(['loginUser', 'loginPwd']);
      setLoginErr('请填写用户名和密码');
      shakeLogin();
      return;
    }
    if (!nameOk) {
      markLoginBad(['loginUser']);
      setLoginErr(setup ? '请填写管理员用户名' : '请先填写用户名');
      shakeLogin();
      return;
    }
    if (setup && !/^[A-Za-z0-9_\u4e00-\u9fa5.-]{2,32}$/.test(name)) {
      markLoginBad(['loginUser']);
      setLoginErr('用户名需为 2-32 位，可用中英文、数字、下划线、点或短横线');
      shakeLogin();
      return;
    }
    if (!pwdOk) {
      markLoginBad(['loginPwd']);
      setLoginErr('请输入密码');
      shakeLogin();
      return;
    }
    if (setup) {
      var pwdErr = pwdCheck(v, name, policy);
      if (pwdErr) {
        markLoginBad(['loginPwd']);
        setLoginErr(pwdErr);
        shakeLogin();
        return;
      }
      if (v !== $('loginPwd2').value) {
        markLoginBad(['loginPwd2']);
        setLoginErr($('loginPwd2').value ? '两次输入的密码不一致' : '请再次输入密码确认');
        shakeLogin();
        return;
      }
    }

    clearLoginBad();
    setLoginErr('');
    setLoginBusy(true);
    api(setup ? '/auth/setup' : '/auth/login', {
      method: 'POST',
      body: { username: name, password: v, remember: !setup && !!$('loginRemember').checked }
    }).then(function (d) {
      setLoginBusy(false);
      if (d && d.pwdPolicy) auth.pwdPolicy = normPwdPolicy(d.pwdPolicy);
      try { localStorage.setItem(LOGIN_USER_KEY, name); } catch (e) { /* 忽略 */ }
      $('loginPwd').value = '';
      $('loginPwd2').value = '';
      auth.hasUser = true;
      auth.authed = true;
      auth.username = d.username || name;
      auth.role = (d.user && d.user.role) || (setup ? 'admin' : 'member');
      auth.perms = cleanPerms(d.user && d.user.perms);
      // 登录后工资 / 年终奖仍默认隐藏，需点「解锁金额」验证密码后才显示
      cashUnlocked = false;
      hideDbDown();
      return loadRemoteState().then(function () {
        hideLogin();
        renderCash();
        if (typeof renderUserAdmin === 'function') renderUserAdmin();
        if (typeof renderPwdPolicy === 'function') renderPwdPolicy();
        toast(setup
          ? '管理员「' + auth.username + '」已创建，欢迎使用'
          : '已进入台账');
      });
    }).catch(function (err) {
      setLoginBusy(false);
      var msg = err.message || '登录失败';
      // 只有「字段没填好 / 新密码不符合规则」的 400 才标红输入框；凭据错误只标记密码框
      if (err.status === 400) {
        if (/用户名/.test(msg)) markLoginBad(['loginUser']);
        else if (/密码|位|字母|数字|字符|空格/.test(msg)) markLoginBad(['loginPwd']);
      } else if (err.status === 401 || err.status === 403) {
        markLoginBad(['loginPwd']);
      }
      if (err.status === 429) {
        var m = /(\d+)\s*秒/.exec(msg);
        if (m) { startLoginCountdown(Number(m[1])); return; }
      }
      setLoginErr(msg);
      shakeLogin();
    });
  }

  function logout() {
    if (sync.pending) flushSave();
    api('/auth/logout', { method: 'POST' }).catch(function () { /* 离线也允许退出 */ }).then(function () {
      auth.authed = false;
      auth.perms = cleanPerms(null);
      cashUnlocked = false;
      state = defaultState();
      applyServerState();
      setSync('locked');
      showLogin('login');
      toast('已退出，台账已锁定');
    });
  }

  function signed(n, digits) {
    var v = Number(n);
    if (!isFinite(v)) v = 0;
    var d = typeof digits === 'number' ? digits : 0;
    return (v < 0 ? '-' : '') + money(Math.abs(v), d);
  }

  // 还房贷联动：把还款记录按月汇总，得到每月应还合计
  function planFromRecords(recs) {
    var plan = {};
    (recs || []).forEach(function (r) {
      if (!r || !/^\d{4}-\d{2}-\d{2}$/.test(r.date || '')) return;
      var k = r.date.slice(0, 7);
      plan[k] = round2((plan[k] || 0) + (Number(r.total) || 0));
    });
    return plan;
  }

  var calcPlanMemo = null;

  function mortgagePlanByMonth() {
    if (state.loanRecords && state.loanRecords.length) return planFromRecords(state.loanRecords);
    // 未导入还款记录时，用当前试算方案生成的计划兜底（结果缓存，参数变化时失效）
    if (!calcPlanMemo) calcPlanMemo = planFromRecords(recordsFromCalc());
    return calcPlanMemo;
  }

  // 联动数据源：优先用已导入的还款记录，没有则用当前试算方案生成
  function loanPlanRecords() {
    if (state.loanRecords && state.loanRecords.length) return state.loanRecords;
    return recordsFromCalc();
  }

  // 逐月滚动：净现金流 = 全部收入 + 全部支出（支出已记负值），余额 = 上月余额 + 本月净现金流
  function cashRows() {
    var bal = 0;
    var plan = state.cash.loanSync ? mortgagePlanByMonth() : null;
    var contrib = repCashContribMap();
    return state.cash.months.map(function (m, i) {
      var v = {};
      CASH_COLS.forEach(function (col) { v[col.key] = Number(m.v[col.key]) || 0; });
      if (plan) {
        var mk = m.d.slice(0, 7);
        v.mortgage = round2(-(plan[mk] || 0) + (contrib[mk + '|mortgage'] || 0));
      }
      var sum = 0, inc = 0, exp = 0;
      CASH_COLS.forEach(function (col) {
        sum += v[col.key];
        if (col.flow === 'in') inc += v[col.key];
        else exp += -v[col.key];
      });
      var net = round2(sum);
      bal = round2(bal + net);
      return { idx: i, d: m.d, v: v, base: m.v, net: net, bal: bal, inc: round2(inc), exp: round2(exp) };
    });
  }

  function currentCashIndex(rows) {
    if (!rows.length) return 0;
    var now = new Date();
    var ym = now.getFullYear() + '-' + pad2(now.getMonth() + 1);
    var i;
    for (i = 0; i < rows.length; i++) {
      if (rows[i].d.slice(0, 7) === ym) return i;
    }
    var today = todayISO();
    var last = 0;
    for (i = 0; i < rows.length; i++) {
      if (rows[i].d <= today) last = i;
      else break;
    }
    return last;
  }

  // 未解锁时，含敏感字段的月份把收入 / 净额合计遮住，避免用总额间接反推工资
  function cashMonthHasSecret(v) {
    for (var i = 0; i < CASH_COLS.length; i++) {
      var col = CASH_COLS[i];
      if (col.secret && Math.abs(Number(v[col.key]) || 0) > 0) return true;
    }
    return false;
  }

  function cashYears() {
    var seen = {}, out = [];
    CASH_DATE_LIST.forEach(function (dk) {
      var y = dk.slice(0, 4);
      if (!seen[y]) { seen[y] = 1; out.push(y); }
    });
    return out;
  }

  function cashVisibleRows(rows) {
    var list = cashYear ? rows.filter(function (r) { return r.d.slice(0, 4) === cashYear; }) : rows.slice();
    // 展示规则：默认当年只显示当月及之后的月份（1 月显示 12 个月、12 月只显示 1 条），
    // 手动选择年份后显示该年全部 12 个月
    if (cashYear && !cashYearPicked) {
      var now = new Date();
      if (cashYear === String(now.getFullYear())) {
        var ym = now.getFullYear() + '-' + pad2(now.getMonth() + 1);
        var fromCur = list.filter(function (r) { return r.d.slice(0, 7) >= ym; });
        if (fromCur.length) list = fromCur;
      }
    }
    // 当前月份置顶显示
    if (list.length > 1) {
      var cur = currentCashIndex(rows);
      var pos = -1;
      for (var i = 0; i < list.length; i++) {
        if (list[i].idx === cur) { pos = i; break; }
      }
      if (pos > 0) list.unshift(list.splice(pos, 1)[0]);
    }
    return list;
  }

  function ensureCashYear(rows) {
    var years = cashYears();
    if (!cashYear || years.indexOf(cashYear) < 0) {
      var def = rows.length ? rows[currentCashIndex(rows)].d.slice(0, 4) : String(new Date().getFullYear());
      cashYear = years.indexOf(def) >= 0 ? def : years[years.length - 1];
      cashYearPicked = false;
      cashOpenMap = {};
    }
    return cashYear;
  }

  // 批量填写表单按 CASH_COLS 动态生成，保证与报表记账分类一致
  function renderCashColsUI() {
    var boxIn = $('cashFillIn');
    var boxOut = $('cashFillOut');
    if (boxIn) {
      boxIn.innerHTML = CASH_COLS.filter(function (c) { return c.flow === 'in'; }).map(function (col) {
        var suffix = col.key === 'bonus' ? '（月均）' : '';
        return '<label class="fg"><span>' + esc(col.name) + suffix + '</span>' +
          '<input id="cf-' + col.key + '" data-cf="' + col.key + '" type="text" inputmode="decimal" autocomplete="off"></label>';
      }).join('');
    }
    if (boxOut) {
      boxOut.innerHTML = CASH_COLS.filter(function (c) { return c.flow === 'out'; }).map(function (col) {
        var suffix = col.key === 'carIns' ? '（月均）' : '';
        var cls = 'fg out' + (col.link === 'loan' ? ' lnk' : '');
        return '<label class="' + cls + '"><span>' + esc(col.name) + suffix + '</span>' +
          '<input id="cf-' + col.key + '" data-cf="' + col.key + '" type="text" inputmode="decimal" autocomplete="off"></label>';
      }).join('');
    }
  }

  // 金额展示：支出按绝对值显示（不显示负号），带千分位、最多两位小数
  function cashAmtText(col, v) {
    v = Number(v) || 0;
    if (!v) return '';
    var n = col && col.flow === 'out' ? Math.abs(v) : v;
    return n.toLocaleString('zh-CN', { maximumFractionDigits: 2 });
  }

  // 金额完整展示：字段宽度不足时自动缩小字号，保证不截断、不出现省略号
  function fitCashAmt(el) {
    if (!el || !el.clientWidth) return;
    if (document.activeElement === el) return;
    el.style.removeProperty('font-size');
    var fs = parseFloat(window.getComputedStyle(el).fontSize) || 13;
    var min = 7.5;
    var guard = 0;
    while (fs > min && el.scrollWidth > el.clientWidth + 0.5 && guard++ < 60) {
      fs -= 0.25;
      el.style.setProperty('font-size', fs.toFixed(2) + 'px', 'important');
    }
  }

  function fitCashAmtIn(root) {
    if (!root || !root.querySelectorAll) return;
    var list = root.querySelectorAll('.cm-f .cel-in, .cm-stat b');
    for (var i = 0; i < list.length; i++) fitCashAmt(list[i]);
  }

  function cashFieldsHtml(r, flow, sync) {
    return CASH_COLS.filter(function (c) { return c.flow === flow; }).map(function (col) {
      var v = Number(r.v[col.key]) || 0;
      var masked = col.secret && !cashUnlocked;
      var linked = col.link === 'loan' && sync;
      var val = masked ? '●●●●●●' : cashAmtText(col, v);
      return '<label class="cm-f"><span>' + esc(col.name) + '</span>' +
        '<em class="cm-fv' + (masked ? ' is-mask' : '') + '"><input class="cel-in' + (linked ? ' lnk' : '') + '" type="text" inputmode="decimal" autocomplete="off"' +
        ' data-i="' + r.idx + '" data-f="' + col.key + '" value="' + val + '"' +
        (masked || linked ? ' readonly' : '') +
        (linked ? ' title="由「我的贷款」还款计划自动同步，取消勾选后可手动填写"' : '') +
        ' placeholder="0" aria-label="' + esc(col.name) + '"></em></label>';
    }).join('');
  }

  function cashCardHtml(r, cur, sync) {
    var open = !!cashOpenMap[r.idx];
    var masked = !cashUnlocked && cashMonthHasSecret(r.v);
    var inTxt = masked ? '●●●●●●' : signed(r.inc);
    // 净现金流不隐藏金额，只有收入合计（含工资/年终奖）与敏感字段本身在锁定状态下遮罩
    var netCls = r.net < 0 ? 'neg' : '';
    var balCls = r.bal < 0 ? 'neg' : '';
    return '<article class="cm' + (r.idx === cur ? ' is-cur' : '') + (open ? ' is-open' : '') + '" data-i="' + r.idx + '">' +
      '<button type="button" class="cm-head" data-cash-toggle="' + r.idx + '" aria-expanded="' + (open ? 'true' : 'false') + '" aria-controls="cmBody' + r.idx + '">' +
        '<span class="cm-when"><b>' + r.d + '</b>' + (r.idx === cur ? '<em class="cm-cur-tag">当期</em>' : '') + '</span>' +
        '<span class="cm-stats">' +
          '<span class="cm-stat in"><i>收入</i><b data-cell="inSum"' + (masked ? ' class="masked"' : '') + '>' + inTxt + '</b></span>' +
          '<span class="cm-stat out"><i>支出</i><b data-cell="outSum">' + signed(r.exp) + '</b></span>' +
          '<span class="cm-stat net"><i>净额</i><b data-cell="net" class="' + netCls + '">' + signed(r.net) + '</b></span>' +
          '<span class="cm-stat bal"><i>余额</i><b data-cell="bal" class="' + balCls + '">' + signed(r.bal) + '</b></span>' +
        '</span>' +
        '<span class="cm-caret" aria-hidden="true"></span>' +
      '</button>' +
      '<div class="cm-body" id="cmBody' + r.idx + '"' + (open ? '' : ' hidden') + '>' +
        '<div class="cm-sec"><div class="cm-sec-head"><span class="cm-tag in">收入</span><b>收入明细</b><i>' + CASH_COLS.filter(function (c) { return c.flow === 'in'; }).length + ' 项</i></div><div class="cm-fields in">' + cashFieldsHtml(r, 'in', sync) + '</div></div>' +
        '<div class="cm-sec"><div class="cm-sec-head"><span class="cm-tag out">支出</span><b>支出明细</b><i>' + CASH_COLS.filter(function (c) { return c.flow === 'out'; }).length + ' 项</i></div><div class="cm-fields out">' + cashFieldsHtml(r, 'out', sync) + '</div></div>' +
      '</div>' +
    '</article>';
  }

  function renderCashLedger() {
    var rows = cashRows();
    ensureCashYear(rows);
    var cur = currentCashIndex(rows);
    var sync = !!state.cash.loanSync;
    var visible = cashVisibleRows(rows);

    var sel = $('cashYear');
    if (sel) {
      var years = cashYears();
      if (sel.options.length !== years.length) {
        sel.innerHTML = years.map(function (y) { return '<option value="' + y + '">' + y + ' 年</option>'; }).join('');
      }
      if (sel.value !== cashYear) sel.value = cashYear;
      var yi = years.indexOf(cashYear);
      if ($('cashYearPrev')) $('cashYearPrev').disabled = yi <= 0;
      if ($('cashYearNext')) $('cashYearNext').disabled = yi >= years.length - 1;
    }

    $('cashLedgerBody').innerHTML = visible.map(function (r) { return cashCardHtml(r, cur, sync); }).join('');
    updateCashToggleAll(visible);
    fitCashAmtIn($('cashLedgerBody'));
  }

  function updateCashToggleAll(visible) {
    var btn = $('cashToggleAll');
    if (!btn) return;
    visible = visible || cashVisibleRows(cashRows());
    var allOpen = visible.length > 0 && visible.every(function (r) { return !!cashOpenMap[r.idx]; });
    btn.textContent = allOpen ? '收起全部' : '展开全部';
    btn.setAttribute('aria-pressed', allOpen ? 'true' : 'false');
  }

  function setCashYear(y) {
    var years = cashYears();
    y = String(y);
    if (years.indexOf(y) < 0) return;
    cashYear = y;
    cashYearPicked = true;
    cashOpenMap = {};
    var rows = cashRows();
    renderCashLedger();
    renderCashTotals(rows);
  }

  // 点开年份下拉（或重新选择同一年）即切换为该年完整 12 个月
  function pickCashYearFull() {
    if (cashYearPicked) return;
    cashYearPicked = true;
    cashOpenMap = {};
    renderCashLedger();
    renderCashTotals();
  }

  function stepCashYear(delta) {
    var years = cashYears();
    var i = years.indexOf(cashYear);
    if (i < 0) i = 0;
    var n = i + delta;
    if (n < 0 || n >= years.length) return;
    setCashYear(years[n]);
  }

  function setCashCardOpen(idx, open) {
    idx = Number(idx);
    if (open) cashOpenMap[idx] = true; else delete cashOpenMap[idx];
    var card = $('cashLedgerBody').querySelector('.cm[data-i="' + idx + '"]');
    if (!card) return null;
    card.classList.toggle('is-open', !!open);
    var body = card.querySelector('.cm-body');
    if (body) body.hidden = !open;
    var head = card.querySelector('.cm-head');
    if (head) head.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) fitCashAmtIn(card);
    updateCashToggleAll();
    return card;
  }

  function toggleCashCard(idx) {
    setCashCardOpen(idx, !cashOpenMap[Number(idx)]);
  }

  function toggleAllCashCards() {
    var visible = cashVisibleRows(cashRows());
    if (!visible.length) return;
    var allOpen = visible.every(function (r) { return !!cashOpenMap[r.idx]; });
    if (allOpen) visible.forEach(function (r) { delete cashOpenMap[r.idx]; });
    else visible.forEach(function (r) { cashOpenMap[r.idx] = true; });
    renderCashLedger();
    toast(allOpen ? '已收起 ' + cashYear + ' 年全部月份' : '已展开 ' + cashYear + ' 年全部 ' + visible.length + ' 期明细');
  }

  // 只更新汇总与计算值，不重写输入框，避免打断正在输入的光标
  function refreshCashCalc() {
    var rows = cashRows();
    var cards = $('cashLedgerBody').querySelectorAll('.cm[data-i]');
    for (var k = 0; k < cards.length; k++) {
      var card = cards[k];
      var row = rows[Number(card.getAttribute('data-i'))];
      if (!row) continue;
      var masked = !cashUnlocked && cashMonthHasSecret(row.v);
      var inEl = card.querySelector('[data-cell="inSum"]');
      var outEl = card.querySelector('[data-cell="outSum"]');
      var netEl = card.querySelector('[data-cell="net"]');
      var balEl = card.querySelector('[data-cell="bal"]');
      if (inEl) {
        inEl.textContent = masked ? '●●●●●●' : signed(row.inc);
        inEl.classList.toggle('masked', masked);
      }
      if (outEl) outEl.textContent = signed(row.exp);
      if (netEl) {
        netEl.textContent = signed(row.net);
        netEl.className = row.net < 0 ? 'neg' : '';
      }
      if (balEl) {
        balEl.textContent = signed(row.bal);
        balEl.className = row.bal < 0 ? 'neg' : '';
      }
      fitCashAmt(inEl); fitCashAmt(outEl); fitCashAmt(netEl); fitCashAmt(balEl);
    }
    renderCashTotals(rows);
  }

  function renderCashTotals(rows) {
    rows = rows || cashRows();
    if (!rows.length) return;
    var i = currentCashIndex(rows);
    var r = rows[i];

    $('cashBalance').innerHTML = signed(r.bal) + '<span class="unit">元</span>';
    $('cashBalanceSub').textContent = '截至 ' + r.d;
    $('lockLabel').textContent = cashUnlocked ? '锁定金额' : '解锁金额';
    var vis = cashVisibleRows(rows);
    $('cashLedgerNote').textContent = (cashYear || '') + ' 年 ' + vis.length + ' 个月 · 共 ' + rows.length + ' 期 · ' + CASH_COLS.length + ' 个字段';

    var hasRecs = !!(state.loanRecords && state.loanRecords.length);
    var recMonths = hasRecs ? Object.keys(planFromRecords(state.loanRecords)).length : 0;
    $('chkLoanSync').checked = !!state.cash.loanSync;
    if (state.cash.loanSync) {
      $('loanSyncNote').textContent = '正在同步 ' + Object.keys(mortgagePlanByMonth()).length + ' 个月的应还款额' +
        (hasRecs ? '（来自「我的贷款」还款记录）' : '（暂用当前试算方案，导入还款记录后自动切换）');
    } else if (hasRecs) {
      $('loanSyncNote').textContent = '「我的贷款」已有 ' + recMonths + ' 个月的还款记录，勾选后每月房贷自动带出';
    } else {
      $('loanSyncNote').textContent = '尚未导入还款记录：勾选或点「按还款计划回填」会用当前试算方案生成';
    }
  }

  function updateFillTip() {
    var d = state.cash.defaults;
    var car = Math.abs(Number(d.carIns) || 0);
    var bonusPart = cashUnlocked
      ? '年终奖按 ' + money(Math.abs(Number(d.bonus) || 0), 0) + ' 元/月（≈' + money(Math.abs(Number(d.bonus) || 0) * 12, 0) + ' 元/年）'
      : '年终奖金额已隐藏（解锁后显示）';
    $('cashFillTip').textContent =
      '共 ' + CASH_COLS.length + ' 个字段：' + bonusPart + '、保险按 ' + money(car, 0) + ' 元/月（≈' + money(car * 12, 0) +
      ' 元/年）折算。支出项填正数即可，台账会自动记为负值；「房贷」勾选同步后按还款计划自动带出。';
  }

  function syncCashFill() {
    var d = state.cash.defaults;
    var sync = !!state.cash.loanSync;
    CASH_COLS.forEach(function (col) {
      var el = $('cf-' + col.key);
      if (!el) return;
      var masked = col.secret && !cashUnlocked;
      var linked = col.link === 'loan' && sync;
      el.readOnly = masked || linked;
      el.placeholder = linked ? '按计划同步' : '';
      if (document.activeElement === el) return;
      if (linked) {
        var plan = mortgagePlanByMonth();
        var rows = cashRows();
        var cur = rows[currentCashIndex(rows)];
        var pv = cur ? (plan[cur.d.slice(0, 7)] || 0) : 0;
        el.value = pv ? cashAmtText(col, -pv) : '';
        return;
      }
      var v = Number(d[col.key]) || 0;
      el.value = masked ? '●●●●●●' : cashAmtText(col, v);
    });
    updateFillTip();
  }

  function renderCash() {
    syncCashFill();
    renderCashLedger();
    renderCashTotals();
  }

  // 收入取正、支出取负（输入正数会自动转负）
  function readCashField(el, col) {
    var raw = String(el.value == null ? '' : el.value).replace(/,/g, '').trim();
    if (raw === '' || raw === '●●●●●●') return null;
    var v = Number(raw);
    if (!isFinite(v)) return null;
    v = round2(v);
    return col.flow === 'out' ? -Math.abs(v) : v;
  }

  function onCashFillInput(e) {
    var el = e.target.closest('[data-cf]');
    if (!el) return;
    var col = cashCol(el.getAttribute('data-cf'));
    if (!col) return;
    var v = readCashField(el, col);
    if (v == null) return;
    state.cash.defaults[col.key] = v;
    persist();
    updateFillTip();
  }

  function onCashFillChange(e) {
    var el = e.target.closest('[data-cf]');
    if (!el) return;
    var col = cashCol(el.getAttribute('data-cf'));
    if (!col || (col.secret && !cashUnlocked)) return;
    var v = readCashField(el, col);
    if (v == null) { el.value = ''; return; }
    state.cash.defaults[col.key] = v;
    el.value = cashAmtText(col, v);
    persist();
    updateFillTip();
  }

  function onCashCellInput(e) {
    var el = e.target.closest('input[data-f]');
    if (!el) return;
    var col = cashCol(el.getAttribute('data-f'));
    if (!col) return;
    var idx = Number(el.getAttribute('data-i'));
    var month = state.cash.months[idx];
    if (!month) return;
    var v = readCashField(el, col);
    month.v[col.key] = v == null ? 0 : v;
    persist();
    fitCashAmt(el);
    refreshCashCalc();
  }

  function onCashCellChange(e) {
    var el = e.target.closest('input[data-f]');
    if (!el) return;
    var col = cashCol(el.getAttribute('data-f'));
    if (!col || (col.secret && !cashUnlocked)) return;
    var idx = Number(el.getAttribute('data-i'));
    var month = state.cash.months[idx];
    if (!month) return;
    var v = Number(month.v[col.key]) || 0;
    el.value = cashAmtText(col, v);
    fitCashAmt(el);
  }

  // 聚焦时去掉千分位，方便直接编辑数字
  function onCashFieldFocus(e) {
    var el = e.target && e.target.closest ? e.target.closest('input[data-f],input[data-cf]') : null;
    if (!el || el.readOnly) return;
    el.style.removeProperty('font-size');
    var raw = String(el.value || '').replace(/,/g, '').trim();
    if (raw === '' || raw === '●●●●●●') return;
    var v = Number(raw);
    if (!isFinite(v)) return;
    el.value = String(v);
    fitCashAmt(el);
  }

  // 失焦时恢复千分位格式
  function onCashFieldBlur(e) {
    var el = e.target && e.target.closest ? e.target.closest('input[data-f],input[data-cf]') : null;
    if (!el || el.readOnly) return;
    if (el.getAttribute('data-f')) {
      var col = cashCol(el.getAttribute('data-f'));
      var month = state.cash.months[Number(el.getAttribute('data-i'))];
      if (col && month) el.value = cashAmtText(col, Number(month.v[col.key]) || 0);
    } else {
      var c2 = cashCol(el.getAttribute('data-cf'));
      if (c2) el.value = cashAmtText(c2, Number(state.cash.defaults[c2.key]) || 0);
    }
    fitCashAmt(el);
  }

  function onCashCellKeydown(e) {
    if (e.key !== 'Enter') return;
    var el = e.target.closest('input[data-f]');
    if (!el) return;
    e.preventDefault();
    var f = el.getAttribute('data-f');
    var nextIdx = Number(el.getAttribute('data-i')) + 1;
    var rows = cashRows();
    if (nextIdx >= rows.length) return;
    var nextYear = rows[nextIdx].d.slice(0, 4);
    if (nextYear !== cashYear) {
      cashYear = nextYear;
      cashYearPicked = true;
      cashOpenMap = {};
      cashOpenMap[nextIdx] = true;
      renderCashLedger();
      renderCashTotals(rows);
    } else if (!cashOpenMap[nextIdx]) {
      setCashCardOpen(nextIdx, true);
    }
    var next = $('cashLedgerBody').querySelector('input[data-i="' + nextIdx + '"][data-f="' + f + '"]');
    if (next) { next.focus(); next.select(); }
  }

  function openFill() {
    syncCashFill();
    updateFillTip();
    $('fillModal').hidden = false;
  }

  function closeFill() { $('fillModal').hidden = true; }

  function applyCashFillToAll() {
    var missing = false;
    CASH_COLS.forEach(function (col) {
      var el = $('cf-' + col.key);
      if (!el || el.readOnly) return;
      var v = readCashField(el, col);
      if (v == null) missing = true;
      else state.cash.defaults[col.key] = v;
    });
    var d = state.cash.defaults;
    var contrib = repCashContribMap();
    var applied = 0;
    state.cash.months.forEach(function (m) {
      var mk = m.d.slice(0, 7);
      if (cashIsHistMonth(m.d)) return; // 历史月份保持「工资 7706」，不套用当前默认收支
      applied++;
      CASH_COLS.forEach(function (col) {
        m.v[col.key] = round2((Number(d[col.key]) || 0) + (contrib[mk + '|' + col.key] || 0));
      });
    });
    persist();
    renderCash();
    closeFill();
    toast('已应用到 ' + applied + ' 个月（' + cashMonthLabel(CASH_HIST_START) + ' 至 ' + cashMonthLabel(CASH_HIST_END) +
      ' 历史工资 ' + CASH_HIST_SALARY + ' 保持不变）' + (missing ? '，空值按 0 处理' : ''));
  }

  function resetCashDefaults() {
    var future = state.cash.months.filter(function (m) { return !cashIsHistMonth(m.d); }).length;
    if (!window.confirm('将把 2026-12 起的 ' + future + ' 个月恢复为默认金额，逐月修改过的记录会被覆盖（' + cashMonthLabel(CASH_HIST_START) + ' 至 ' + cashMonthLabel(CASH_HIST_END) + ' 历史工资 ' + CASH_HIST_SALARY + ' 保留）。继续？')) return;
    var vals = defaultCashValues();
    var contrib = repCashContribMap();
    state.cash.defaults = vals;
    state.cash.months.forEach(function (m) {
      var mk = m.d.slice(0, 7);
      if (cashIsHistMonth(m.d)) {
        var hv = cashHistValues();
        CASH_COLS.forEach(function (col) {
          m.v[col.key] = round2((Number(hv[col.key]) || 0) + (contrib[mk + '|' + col.key] || 0));
        });
        return;
      }
      CASH_COLS.forEach(function (col) {
        m.v[col.key] = round2((Number(vals[col.key]) || 0) + (contrib[mk + '|' + col.key] || 0));
      });
    });
    persist();
    renderCash();
    toast('已恢复默认月度金额');
  }

  // 按还款计划一次性回填「房贷」（负值），没有记录的月份记 0
  function fillMortgagePlan() {
    var recs = loanPlanRecords();
    if (!recs.length) {
      toast('没有可用的还款计划，请先在「我的贷款」导入记录，或填写试算参数', true);
      return;
    }
    var plan = mortgagePlanByMonth();
    var contrib = repCashContribMap();
    var changed = 0;
    state.cash.months.forEach(function (m) {
      var mk = m.d.slice(0, 7);
      var v = round2(-(plan[mk] || 0) + (contrib[mk + '|mortgage'] || 0));
      if (round2(Number(m.v.mortgage) || 0) !== v) changed++;
      m.v.mortgage = v;
    });
    persist();
    renderCash();
    toast('已按还款计划回填「房贷」，更新 ' + changed + ' 个月');
  }

  function toggleLoanSync(on) {
    state.cash.loanSync = !!on;
    if (state.cash.loanSync) {
      var plan = mortgagePlanByMonth();
      var contrib = repCashContribMap();
      state.cash.months.forEach(function (m) {
        var mk = m.d.slice(0, 7);
        m.v.mortgage = round2(-(plan[mk] || 0) + (contrib[mk + '|mortgage'] || 0));
      });
    }
    persist();
    renderCash();
    toast(state.cash.loanSync
      ? '「房贷」已开启自动同步，随「我的贷款」还款计划联动'
      : '已关闭自动同步，「房贷」可手动填写');
  }

  function openPwd(mode, cb) {
    pwdMode = mode;
    pwdCallback = cb || null;
    var change = mode === 'change';
    var set = mode === 'set';
    var rule = pwdRuleText(currentPwdPolicy());
    $('pwdTitle').textContent = change ? '修改访问密码' : (set ? '设置访问密码' : '验证密码');
    $('pwdDesc').textContent = change
      ? '先输入原密码，再设置新密码（' + rule + '）。'
      : (set ? '设置访问密码（' + rule + '），登录台账与查看敏感金额都用它。' : '输入访问密码后显示工资与年终奖的真实金额。');
    $('pwdInput0').value = '';
    $('pwdInput').value = '';
    $('pwdInput2').value = '';
    $('pwdInput0').hidden = !change;
    $('pwdInput').placeholder = change ? '新密码' : (set ? '设置密码' : '请输入密码');
    $('pwdInput').autocomplete = (change || set) ? 'new-password' : 'current-password';
    $('pwdInput2').hidden = !(change || set);
    var rules = $('pwdRules');
    if (rules) rules.hidden = !(change || set);
    if (change || set) fillRuleList('pwdRules', '', auth.username || '', currentPwdPolicy());
    $('pwdErr').textContent = '';
    $('pwdModal').hidden = false;
    setTimeout(function () { (change ? $('pwdInput0') : $('pwdInput')).focus(); }, 30);
  }

  function closePwd() {
    $('pwdModal').hidden = true;
    pwdCallback = null;
  }

  function pwdError(msg) { $('pwdErr').textContent = msg; }

  function submitPwd() {
    var v = $('pwdInput').value;
    var btn = $('pwdOk');

    if (pwdMode === 'change') {
      var oldPwd = $('pwdInput0').value;
      var again = $('pwdInput2').value;
      if (!oldPwd) { pwdError('请输入原密码'); return; }
      var nextErr = pwdCheck(v, auth.username || '', currentPwdPolicy());
      if (nextErr) { pwdError(nextErr); return; }
      if (v !== again) { pwdError('两次输入的新密码不一致'); return; }
      if (oldPwd === v) { pwdError('新密码与原密码相同'); return; }
      btn.disabled = true;
      api('/auth/password', { method: 'POST', body: { oldPassword: oldPwd, newPassword: v } }).then(function () {
        btn.disabled = false;
        cashUnlocked = true;
        var cb = pwdCallback;
        closePwd();
        renderCash();
        renderReport();
        toast('密码已更新，已同步到数据库');
        if (cb) cb();
      }).catch(function (err) {
        btn.disabled = false;
        pwdError(err.message || '修改失败');
      });
      return;
    }

    if (pwdMode === 'set') {
      var setErr = pwdCheck(v, auth.username || '', currentPwdPolicy());
      if (setErr) { pwdError(setErr); return; }
    } else if (!v) {
      pwdError('请输入密码');
      return;
    }

    api(pwdMode === 'set' ? '/auth/setup' : '/auth/verify', {
      method: 'POST',
      body: { password: v }
    }).then(function () {
      if (pwdMode === 'set') { auth.hasUser = true; auth.authed = true; auth.perms = cleanPerms(null); }
      cashUnlocked = true;
      var cb2 = pwdCallback;
      closePwd();
      renderCash();
      renderReport();
      if (pwdMode === 'set') toast('密码已存入数据库');
      if (cb2) cb2();
    }).catch(function (err) {
      pwdError(err.message || '密码不正确，请重试');
    });
  }

  function requestUnlock(cb) {
    openPwd(auth.hasUser ? 'verify' : 'set', cb);
  }

  /* ---------------- 表单 ---------------- */

  function readForm() {
    state.startDate = $('startDate').value || todayISO();
    state.paidPeriods = Math.max(0, Math.round(Number($('paidPeriods').value) || 0));

    state.gjj.amount = Math.max(0, Number($('gjjAmount').value) || 0);
    state.gjj.rate = Math.max(0, Number($('gjjRate').value) || 0);
    state.gjj.years = Math.min(40, Math.max(1, Math.round(Number($('gjjYears').value) || 1)));

    state.sy.amount = Math.max(0, Number($('syAmount').value) || 0);
    state.sy.rate = Math.max(0, Number($('syRate').value) || 0);
    state.sy.years = Math.min(40, Math.max(1, Math.round(Number($('syYears').value) || 1)));

    var checked = document.querySelector('input[name="method"]:checked');
    if (checked) state.method = checked.value;
  }

  function syncForm() {
    $('gjjAmount').value = state.gjj.amount;
    $('gjjRate').value = state.gjj.rate;
    $('gjjYears').value = state.gjj.years;
    $('syAmount').value = state.sy.amount;
    $('syRate').value = state.sy.rate;
    $('syYears').value = state.sy.years;
    $('startDate').value = state.startDate;
    $('paidPeriods').value = state.paidPeriods;

    document.querySelectorAll('#segLoanType button').forEach(function (b) {
      b.classList.toggle('on', b.getAttribute('data-v') === state.loanType);
    });

    document.querySelectorAll('[data-loan]').forEach(function (el) {
      var l = el.getAttribute('data-loan');
      el.style.display = (state.loanType === 'combo' || state.loanType === l) ? '' : 'none';
    });

    document.querySelectorAll('input[name="method"]').forEach(function (r) {
      r.checked = r.value === state.method;
    });

    $('ppLoanWrap').style.display = state.loanType === 'combo' ? '' : 'none';
    if (state.loanType === 'gjj') $('ppLoan').value = 'gjj';
    if (state.loanType === 'sy') $('ppLoan').value = 'sy';
  }

  /* 数据持久化见「服务端接口 / 同步状态」：persist() 走 PUT /api/state */

  function onChange() {
    readForm();
    clearTimeout(changeTimer);
    changeTimer = setTimeout(function () {
      recalc();
      persist();
    }, 120);
  }

  /* ==XLSX-CORE-START== 迷你 XLSX 读写（无外部依赖） == */

  var CRC_TABLE = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = c & 1 ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    var c = 0xFFFFFFFF;
    for (var i = 0; i < bytes.length; i++) {
      c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    }
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  function zipStore(entries) {
    var enc = new TextEncoder();
    var parts = [];
    var central = [];
    var offset = 0;

    entries.forEach(function (e) {
      var name = enc.encode(e.name);
      var data = e.data;
      var crc = crc32(data);

      var lh = new Uint8Array(30 + name.length);
      var dv = new DataView(lh.buffer);
      dv.setUint32(0, 0x04034b50, true);
      dv.setUint16(4, 20, true);
      dv.setUint16(6, 0x0800, true);
      dv.setUint16(8, 0, true);
      dv.setUint16(10, 0, true);
      dv.setUint16(12, 0x21, true);
      dv.setUint32(14, crc, true);
      dv.setUint32(18, data.length, true);
      dv.setUint32(22, data.length, true);
      dv.setUint16(26, name.length, true);
      dv.setUint16(28, 0, true);
      lh.set(name, 30);
      parts.push(lh, data);

      var cd = new Uint8Array(46 + name.length);
      var dv2 = new DataView(cd.buffer);
      dv2.setUint32(0, 0x02014b50, true);
      dv2.setUint16(4, 20, true);
      dv2.setUint16(6, 20, true);
      dv2.setUint16(8, 0x0800, true);
      dv2.setUint16(10, 0, true);
      dv2.setUint16(12, 0, true);
      dv2.setUint16(14, 0x21, true);
      dv2.setUint32(16, crc, true);
      dv2.setUint32(20, data.length, true);
      dv2.setUint32(24, data.length, true);
      dv2.setUint16(28, name.length, true);
      dv2.setUint32(42, offset, true);
      cd.set(name, 46);
      central.push(cd);

      offset += lh.length + data.length;
    });

    var cdStart = offset;
    var cdSize = central.reduce(function (s, c) { return s + c.length; }, 0);
    var eocd = new Uint8Array(22);
    var dve = new DataView(eocd.buffer);
    dve.setUint32(0, 0x06054b50, true);
    dve.setUint16(8, entries.length, true);
    dve.setUint16(10, entries.length, true);
    dve.setUint32(12, cdSize, true);
    dve.setUint32(16, cdStart, true);

    var out = new Uint8Array(cdStart + cdSize + 22);
    var p = 0;
    parts.forEach(function (a) { out.set(a, p); p += a.length; });
    central.forEach(function (a) { out.set(a, p); p += a.length; });
    out.set(eocd, p);
    return out;
  }

  async function inflateRaw(raw) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('当前浏览器不支持解压 xlsx，请使用较新版本的 Chrome / Edge');
    }
    var stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    var buf = await new Response(stream).arrayBuffer();
    return new Uint8Array(buf);
  }

  async function unzip(bytes) {
    var view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    var eocd = -1;
    var lower = Math.max(0, bytes.length - 66000);
    for (var i = bytes.length - 22; i >= lower; i--) {
      if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('文件不是有效的 xlsx（缺少 ZIP 结构）');

    var count = view.getUint16(eocd + 10, true);
    var cdOff = view.getUint32(eocd + 16, true);
    var map = new Map();
    var p = cdOff;
    var dec = new TextDecoder('utf-8');

    for (var n = 0; n < count; n++) {
      if (view.getUint32(p, true) !== 0x02014b50) break;
      var method = view.getUint16(p + 10, true);
      var csize = view.getUint32(p + 20, true);
      var nameLen = view.getUint16(p + 28, true);
      var extraLen = view.getUint16(p + 30, true);
      var commentLen = view.getUint16(p + 32, true);
      var localOff = view.getUint32(p + 42, true);
      var name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));
      p += 46 + nameLen + extraLen + commentLen;

      var lNameLen = view.getUint16(localOff + 26, true);
      var lExtraLen = view.getUint16(localOff + 28, true);
      var dataStart = localOff + 30 + lNameLen + lExtraLen;
      var raw = bytes.subarray(dataStart, dataStart + csize);
      var data;
      if (method === 0) data = raw;
      else if (method === 8) data = await inflateRaw(raw);
      else throw new Error('不支持的压缩方式：' + method);
      map.set(name, data);
    }
    return map;
  }

  function xmlEsc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function colName(n) {
    var s = '';
    n = n + 1;
    while (n > 0) {
      var m = (n - 1) % 26;
      s = String.fromCharCode(65 + m) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  }

  function colIndex(letters) {
    var n = 0;
    for (var i = 0; i < letters.length; i++) n = n * 26 + (letters.charCodeAt(i) - 64);
    return n - 1;
  }

  function sheetXml(rows, widths) {
    var cols = '';
    if (widths && widths.length) {
      cols = '<cols>' + widths.map(function (w, i) {
        return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>';
      }).join('') + '</cols>';
    }
    var body = rows.map(function (row, ri) {
      var cells = row.map(function (v, ci) {
        var ref = colName(ci) + (ri + 1);
        if (v === null || v === undefined || v === '') return '<c r="' + ref + '"/>';
        if (typeof v === 'number' && isFinite(v)) return '<c r="' + ref + '"><v>' + v + '</v></c>';
        return '<c r="' + ref + '" t="inlineStr"><is><t xml:space="preserve">' + xmlEsc(v) + '</t></is></c>';
      }).join('');
      return '<row r="' + (ri + 1) + '">' + cells + '</row>';
    }).join('');

    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' + cols +
      '<sheetData>' + body + '</sheetData></worksheet>';
  }

  function buildXlsx(sheets) {
    var enc = new TextEncoder();
    var entries = [];
    function add(name, text) { entries.push({ name: name, data: enc.encode(text) }); }

    var ct = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      sheets.map(function (s, i) {
        return '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>';
      }).join('') + '</Types>';

    var rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      '</Relationships>';

    var wb = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      '<sheets>' + sheets.map(function (s, i) {
        return '<sheet name="' + xmlEsc(s.name) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>';
      }).join('') + '</sheets></workbook>';

    var wbRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      sheets.map(function (s, i) {
        return '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>';
      }).join('') + '</Relationships>';

    add('[Content_Types].xml', ct);
    add('_rels/.rels', rels);
    add('xl/workbook.xml', wb);
    add('xl/_rels/workbook.xml.rels', wbRels);
    sheets.forEach(function (s, i) {
      add('xl/worksheets/sheet' + (i + 1) + '.xml', sheetXml(s.rows, s.widths));
    });

    return zipStore(entries);
  }

  function parseXml(text) {
    var doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error('xlsx 内部 XML 解析失败');
    return doc;
  }

  function textOfNode(el, tag) {
    var n = el.getElementsByTagName(tag)[0];
    return n ? n.textContent : '';
  }

  function sheetToRows(xml, shared) {
    var doc = parseXml(xml);
    var rows = [];
    Array.prototype.forEach.call(doc.getElementsByTagName('row'), function (rowEl) {
      var r = parseInt(rowEl.getAttribute('r'), 10) || (rows.length + 1);
      var cells = [];
      Array.prototype.forEach.call(rowEl.getElementsByTagName('c'), function (c) {
        var ref = c.getAttribute('r') || '';
        var m = ref.match(/^([A-Z]+)(\d+)$/);
        var ci = m ? colIndex(m[1]) : cells.length;
        var t = c.getAttribute('t');
        var v = '';
        if (t === 'inlineStr') {
          v = textOfNode(c, 'is');
        } else if (t === 's') {
          var idx = parseInt(textOfNode(c, 'v'), 10);
          v = shared[idx] != null ? shared[idx] : '';
        } else if (t === 'str') {
          v = textOfNode(c, 'v');
        } else {
          var raw = textOfNode(c, 'v');
          v = raw === '' ? '' : Number(raw);
        }
        cells[ci] = v;
      });
      rows[r - 1] = cells;
    });
    for (var i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = [];
    return rows;
  }

  async function readXlsx(buffer) {
    var files = await unzip(new Uint8Array(buffer));
    var dec = new TextDecoder('utf-8');
    function textOf(path) {
      var b = files.get(path);
      if (!b) throw new Error('xlsx 缺少文件：' + path);
      return dec.decode(b);
    }

    var wbDoc = parseXml(textOf('xl/workbook.xml'));
    var relMap = {};
    if (files.has('xl/_rels/workbook.xml.rels')) {
      var relDoc = parseXml(dec.decode(files.get('xl/_rels/workbook.xml.rels')));
      Array.prototype.forEach.call(relDoc.getElementsByTagName('Relationship'), function (r) {
        relMap[r.getAttribute('Id')] = r.getAttribute('Target');
      });
    }

    var sheets = [];
    Array.prototype.forEach.call(wbDoc.getElementsByTagName('sheet'), function (s) {
      var rid = s.getAttribute('r:id') ||
        s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
      var target = relMap[rid] || '';
      var path = target.charAt(0) === '/' ? target.slice(1) : ('xl/' + target);
      sheets.push({ name: s.getAttribute('name') || '', path: path });
    });

    var shared = [];
    if (files.has('xl/sharedStrings.xml')) {
      var ssDoc = parseXml(dec.decode(files.get('xl/sharedStrings.xml')));
      Array.prototype.forEach.call(ssDoc.getElementsByTagName('si'), function (si) {
        var ts = si.getElementsByTagName('t');
        var str = '';
        for (var i = 0; i < ts.length; i++) str += ts[i].textContent;
        shared.push(str);
      });
    }

    var result = {};
    sheets.forEach(function (sh) {
      if (!files.has(sh.path)) return;
      result[sh.name] = sheetToRows(dec.decode(files.get(sh.path)), shared);
    });
    return { names: sheets.map(function (s) { return s.name; }), sheets: result };
  }

  function toNum(v) {
    if (typeof v === 'number') return isFinite(v) ? v : 0;
    var s = String(v == null ? '' : v).replace(/[,，\s%％元]/g, '');
    var n = parseFloat(s);
    return isFinite(n) ? n : 0;
  }

  function serialToISO(n) {
    var d = new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86400000);
    return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
  }

  function toISODate(v) {
    if (v instanceof Date) return fmtDate(v);
    if (typeof v === 'number') {
      if (v > 20000 && v < 80000) return serialToISO(v);
      return '';
    }
    var s = String(v == null ? '' : v).trim();
    var m = s.match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
    return m ? (m[1] + '-' + pad2(m[2]) + '-' + pad2(m[3])) : '';
  }

  function parseXlsxBook(book) {
      var mainName = '';
      book.names.forEach(function (n) { if (!mainName && /房贷|贷款|信息/.test(n)) mainName = n; });
      if (!mainName) mainName = book.names[0];
      var rows = book.sheets[mainName] || [];

      var map = {};
      rows.forEach(function (row) {
        if (!row) return;
        var key = String(row[0] == null ? '' : row[0]).replace(/\s+/g, '');
        if (!key) return;
        map[key] = row[1];
      });

      function pick(re) {
        for (var k in map) { if (re.test(k)) return map[k]; }
        return '';
      }

      var ltRaw = String(pick(/贷款类型/) || '').trim();
      var loanType = 'combo';
      if (/公积金/.test(ltRaw) && !/商贷/.test(ltRaw)) loanType = 'gjj';
      else if (/商贷|商业/.test(ltRaw) && !/公积金/.test(ltRaw)) loanType = 'sy';

      var methodRaw = String(pick(/还款方式/) || '');
      var method = /本金/.test(methodRaw) ? 'equal_principal' : 'equal_payment';

      var dateRaw = pick(/首期还款日|首次还款日/);
      var startDate = toISODate(dateRaw) || fmtDate(addMonths(todayISO(), 1));
      var paidPeriods = Math.max(0, Math.round(toNum(pick(/已还期数/))));

      var gjjAmount = toNum(pick(/公积金.*金额/));
      var gjjRateRaw = pick(/公积金.*利率/);
      var gjjYearsRaw = pick(/公积金.*期限|公积金.*年限/);
      var syAmount = toNum(pick(/商贷.*金额|商业.*金额/));
      var syRateRaw = pick(/商贷.*利率|商业.*利率/);
      var syYearsRaw = pick(/商贷.*期限|商贷.*年限|商业.*期限/);

      if (gjjAmount <= 0 && syAmount <= 0) {
        throw new Error('未读取到贷款金额：请确认「房贷数据」表 B 列的公积金 / 商贷金额已填写');
      }

      var preps = [];
      var prepName = '';
      book.names.forEach(function (n) { if (!prepName && /提前/.test(n)) prepName = n; });
      if (prepName) {
        var pr = book.sheets[prepName] || [];
        var headIdx = -1;
        for (var i = 0; i < pr.length; i++) {
          var row = pr[i] || [];
          for (var j = 0; j < row.length; j++) {
            if (/期数|第几期/.test(String(row[j] == null ? '' : row[j]))) { headIdx = i; break; }
          }
          if (headIdx >= 0) break;
        }
        if (headIdx >= 0) {
          var idx = { period: -1, amount: -1, mode: -1, loan: -1 };
          pr[headIdx].forEach(function (h, i) {
            var s = String(h == null ? '' : h);
            if (/期数|第几期/.test(s)) idx.period = i;
            else if (/金额/.test(s)) idx.amount = i;
            else if (/方式/.test(s)) idx.mode = i;
            else if (/贷款/.test(s)) idx.loan = i;
          });
          for (var r2 = headIdx + 1; r2 < pr.length; r2++) {
            var row2 = pr[r2] || [];
            var period = Math.round(toNum(row2[idx.period]));
            var amount = toNum(row2[idx.amount]);
            if (period > 0 && amount > 0) {
              var modeTxt = String(row2[idx.mode] == null ? '' : row2[idx.mode]);
              var loanTxt = String(row2[idx.loan] == null ? '' : row2[idx.loan]);
              preps.push({
                loan: /公积/.test(loanTxt) ? 'gjj' : 'sy',
                period: period,
                amount: amount,
                mode: /减|降/.test(modeTxt) ? 'reduce' : 'shorten'
              });
            }
          }
        }
      }

      return {
        name: 'Excel 导入的房贷',
        loanType: loanType,
        method: method,
        startDate: startDate,
        paidPeriods: paidPeriods,
        gjj: {
          amount: gjjAmount,
          rate: gjjRateRaw === '' ? 2.6 : toNum(gjjRateRaw),
          years: gjjYearsRaw === '' ? 30 : Math.round(toNum(gjjYearsRaw))
        },
        sy: {
          amount: syAmount,
          rate: syRateRaw === '' ? 3.0 : toNum(syRateRaw),
          years: syYearsRaw === '' ? 30 : Math.round(toNum(syYearsRaw))
        },
        prepayments: preps
      };
  }

  function parseXlsxBuffer(buffer) {
    return readXlsx(buffer).then(parseXlsxBook);
  }

  /* ---- 还款记录模板：我的贷款专用 ---- */

  function loanTemplateRows(type, principal, rate, months, paidCount, startDate) {
    var i = rate / 100 / 12;
    var pay = i > 0 ? (principal * i * Math.pow(1 + i, months)) / (Math.pow(1 + i, months) - 1) : principal / months;
    var bal = principal;
    var rows = [];
    var typeName = type === 'gjj' ? '公积金' : '商贷';

    for (var k = 1; k <= months; k++) {
      var interest = bal * i;
      var princ = pay - interest;
      if (k === months) princ = bal;
      if (princ > bal) princ = bal;
      bal -= princ;
      rows.push([
        fmtDate(addMonths(startDate, k - 1)),
        Math.round(princ * 100) / 100,
        Math.round(interest * 100) / 100,
        Math.round(pay * 100) / 100,
        Math.round(pay * 100) / 100,
        Math.round(bal * 100) / 100,
        k <= paidCount ? '已还' : '未还',
        typeName
      ]);
    }
    return rows;
  }

  function buildLoanTemplateSheets() {
    var head = ['还款日期', '应还本金（元）', '应还利息（元）', '总还款', '应还合计（元）', '本金余额（元）', '还款状态', '贷款类型'];
    var start = fmtDate(addMonths(todayISO(), -6));
    var rows = [head].concat(
      loanTemplateRows('sy', 300000, 3.0, 36, 6, start),
      loanTemplateRows('gjj', 200000, 2.6, 36, 6, start)
    );

    var note = [
      ['填写说明'],
      ['1. 一张表内可同时包含商贷和公积金，用「贷款类型」列区分（填 商贷 / 公积金）。'],
      ['2. 每条记录对应一个还款期次，建议直接把银行 App 导出的「还款计划」整段粘贴进来，保持完整期数。'],
      ['3. 「应还本金」「应还利息」分开填；「总还款」与「应还合计」同义，任填一列即可，另一列可留空。'],
      ['4. 「本金余额」填该期还款完成后的剩余本金，用于计算当前剩余本金。'],
      ['5. 「还款状态」填 已还 / 未还 / 逾期 / 已结清；留空时按还款日期自动判断（早于今天视为已还）。'],
      ['6. 「还款日期」支持 2026-12-15、2026/12/15 以及 Excel 日期格式。'],
      ['7. 表格中的 36 期示例仅用于演示，导入前请替换为你的真实还款计划。'],
      ['8. 剩余年限 = 剩余期数 ÷ 12（保留 1 位小数）；剩余本金余额（含利息）= 剩余本金 + 剩余各期应还利息。']
    ];

    return [
      { name: '还款记录', rows: rows, widths: [14, 16, 16, 12, 16, 16, 12, 12] },
      { name: '填写说明', rows: note, widths: [96] }
    ];
  }

  function extractLoanRecords(book) {
    var out = [];
    var hit = false;

    (book.names || []).forEach(function (name) {
      var rows = (book.sheets && book.sheets[name]) || [];
      var headIdx = -1;
      var idx = null;

      for (var i = 0; i < rows.length; i++) {
        var row = rows[i] || [];
        var joined = row.map(function (v) { return String(v == null ? '' : v); }).join('|');
        if (!/还款日期|还款日|日期/.test(joined)) continue;
        if (!/本金|余额|利息/.test(joined)) continue;

        var m = { date: -1, principal: -1, interest: -1, total: -1, totalAlt: -1, balance: -1, status: -1, type: -1 };
        row.forEach(function (h, ci) {
          var s = String(h == null ? '' : h).replace(/\s+/g, '');
          if (/本金余额|余额/.test(s)) m.balance = ci;
          else if (/应还本金|本金/.test(s)) m.principal = ci;
          else if (/应还利息|利息/.test(s)) m.interest = ci;
          else if (/应还合计|合计/.test(s)) m.total = ci;
          else if (/总还款/.test(s)) m.totalAlt = ci;
          else if (/状态/.test(s)) m.status = ci;
          else if (/贷款类型|类型/.test(s)) m.type = ci;
          else if (/还款日期|还款日|日期/.test(s)) m.date = ci;
        });
        if (m.date >= 0 && (m.principal >= 0 || m.total >= 0)) {
          headIdx = i;
          idx = m;
          break;
        }
      }

      if (headIdx < 0) return;
      hit = true;

      for (var r = headIdx + 1; r < rows.length; r++) {
        var row2 = rows[r] || [];
        var date = toISODate(idx.date >= 0 ? row2[idx.date] : '');
        if (!date) continue;

        var principal = idx.principal >= 0 ? round2(Math.max(0, toNum(row2[idx.principal]))) : 0;
        var interest = idx.interest >= 0 ? round2(Math.max(0, toNum(row2[idx.interest]))) : 0;
        var total = idx.total >= 0 ? round2(Math.max(0, toNum(row2[idx.total]))) : 0;
        if (!total && idx.totalAlt >= 0) total = round2(Math.max(0, toNum(row2[idx.totalAlt])));
        if (!total) total = round2(principal + interest);
        if (!principal && !total) continue;

        var balance = idx.balance >= 0 ? round2(Math.max(0, toNum(row2[idx.balance]))) : 0;
        var statusTxt = idx.status >= 0 ? String(row2[idx.status] == null ? '' : row2[idx.status]) : '';
        var typeTxt = idx.type >= 0 ? String(row2[idx.type] == null ? '' : row2[idx.type]) : '';
        var type = /公积/.test(typeTxt) ? 'gjj' : 'sy';
        var status = cleanStatus(statusTxt) || (date <= todayISO() ? 'paid' : 'due');

        out.push({
          type: type, date: date, principal: principal, interest: interest,
          total: total, balance: balance, status: status
        });
      }
    });

    return hit ? cleanRecords(out) : [];
  }

  function buildTemplateSheets() {
    var firstDate = fmtDate(addMonths(todayISO(), 1));
    var main = [
      ['个人资金台账管家 · 数据导入模板', ''],
      ['填写说明：只改 B 列数值即可；贷款类型填 组合贷 / 纯公积金 / 纯商贷；还款方式填 等额本息 / 等额本金', ''],
      ['', ''],
      ['项目', '填写值'],
      ['贷款类型', '组合贷'],
      ['还款方式', '等额本息'],
      ['首期还款日', firstDate],
      ['已还期数', 0],
      ['公积金-贷款金额(元)', 600000],
      ['公积金-年利率(%)', 2.6],
      ['公积金-期限(年)', 30],
      ['商贷-贷款金额(元)', 1000000],
      ['商贷-年利率(%)', 3],
      ['商贷-期限(年)', 30]
    ];
    var prep = [
      ['第几期之后', '金额(元)', '方式', '针对贷款'],
      [36, 200000, '缩短期限', '商贷']
    ];
    var note = [
      ['填写说明'],
      ['1. 「房贷数据」表：A 列项目名称不要改，只修改 B 列数值。'],
      ['2. 贷款类型：组合贷 / 纯公积金 / 纯商贷。纯贷时另一类金额填 0 即可。'],
      ['3. 还款方式：等额本息 / 等额本金。'],
      ['4. 首期还款日：格式 YYYY-MM-DD，例如 ' + firstDate + '。'],
      ['5. 「提前还款」表：每行一笔，期数指第几期正常还款之后；方式填 缩短期限 或 减少月供；贷款填 公积金 或 商贷。'],
      ['6. 不需要提前还款时，把示例行删掉或留空。'],
      ['7. 金额单位：元；利率填百分数（如 2.6 表示 2.6%）。']
    ];
    return [
      { name: '房贷数据', rows: main, widths: [36, 26] },
      { name: '提前还款', rows: prep, widths: [14, 14, 16, 12] },
      { name: '填写说明', rows: note, widths: [92] }
    ];
  }

  /* ==XLSX-CORE-END== */

  /* ---------------- 导入导出 ---------------- */

  function download(name, content, mime) {
    var blob = new Blob([content], { type: mime + ';charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      if (a.parentNode) a.parentNode.removeChild(a);
      URL.revokeObjectURL(url);
    }, 0);
  }

  function downloadBytes(name, bytes) {
    var blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      if (a.parentNode) a.parentNode.removeChild(a);
      URL.revokeObjectURL(url);
    }, 0);
  }

  function applyImported(obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
      throw new Error('文件内容不是房贷数据');
    }
    // 兼容一键备份生成的包装格式 { app, schema, savedAt, data }
    if (obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data)) obj = obj.data;
    if (obj.loans && !obj.gjj && !obj.sy) {
      obj.gjj = obj.loans.gjj;
      obj.sy = obj.loans.sy;
    }
    var keepRecords = state.loanRecords;
    var keepCash = state.cash;
    var keepSkin = state.skin;
    var keepDocs = state.docs, keepTest = state.testDocs, keepEnvs = state.envs, keepEvents = state.events;
    var keepReport = state.report;
    var next = normalize(obj);
    if (!Array.isArray(obj.loanRecords)) next.loanRecords = keepRecords;
    if (!obj.cash || typeof obj.cash !== 'object') next.cash = keepCash;
    // 参数模板 / 旧备份里没有的扩展数据，保留本机现有内容
    if (!obj.skin) next.skin = keepSkin;
    if (!Array.isArray(obj.docs)) next.docs = keepDocs;
    if (!Array.isArray(obj.testDocs)) next.testDocs = keepTest;
    if (!Array.isArray(obj.envs)) next.envs = keepEnvs;
    if (!Array.isArray(obj.events)) next.events = keepEvents;
    if (!obj.report || !Array.isArray(obj.report.entries)) next.report = keepReport;
    else if (obj.report.cashSync === undefined) next.report.cashSync = !!(keepReport && keepReport.cashSync);
    state = next;
    document.documentElement.setAttribute('data-skin', state.skin);
    syncForm();
    recalc();
    renderLoans();
    renderCash();
    renderReport();
    applyPerms();
    if (currentPage.indexOf('settings-') === 0) renderSettings();
    if (currentPage === 'home') renderHome();
    persist();
  }

  function applyLoanRecords(recs, action) {
    state.loanRecords = cleanRecords(recs);
    calcPlanMemo = null;
    if (state.cash.loanSync) {
      var plan = mortgagePlanByMonth();
      var contrib = repCashContribMap();
      state.cash.months.forEach(function (m) {
        var mk = m.d.slice(0, 7);
        m.v.mortgage = round2(-(plan[mk] || 0) + (contrib[mk + '|mortgage'] || 0));
      });
    }
    persist();
    renderLoans();
    renderCash();
    switchPage('loans');
    toast((action || '已导入') + ' ' + state.loanRecords.length + ' 条还款记录，已汇总到「我的贷款」' +
      (state.cash.loanSync ? '，并已同步到现金流「房贷」' : ''));
  }

  function importFile(file) {
    if (!file) return;
    var name = (file.name || '').toLowerCase();

    if (/\.json$/.test(name)) {
      var reader = new FileReader();
      reader.onload = function () {
        try {
          applyImported(JSON.parse(String(reader.result || '')));
          toast('已导入：' + (state.name || '房贷数据'));
        } catch (err) {
          toast('导入失败：' + (err && err.message ? err.message : '不是有效 JSON'), true);
        }
      };
      reader.onerror = function () { toast('读取文件失败', true); };
      reader.readAsText(file, 'utf-8');
      return;
    }

    if (!/\.(xlsx|xlsm)$/.test(name)) {
      toast('请选择 .xlsx 模板文件或 .json 数据文件', true);
      return;
    }

    var xr = new FileReader();
    xr.onload = function () {
      readXlsx(xr.result).then(function (book) {
        var recs = extractLoanRecords(book);
        if (recs.length) {
          applyLoanRecords(recs, '已导入');
          return;
        }
        applyImported(parseXlsxBook(book));
        toast('已从 Excel 导入房贷参数');
      }).catch(function (err) {
        toast('Excel 导入失败：' + (err && err.message ? err.message : '未知错误'), true);
      });
    };
    xr.onerror = function () { toast('读取文件失败', true); };
    xr.readAsArrayBuffer(file);
  }

  function buildCsv(r) {
    var lines = ['期数,还款日,月供合计,本金合计,利息合计,提前还款,剩余本金,公积金月供,商贷月供,公积金剩余本金,商贷剩余本金'];
    r.rows.forEach(function (row) {
      var d = fmtDate(addMonths(state.startDate, row.k - 1));
      lines.push([
        row.k,
        d,
        row.pay.toFixed(2),
        row.principal.toFixed(2),
        row.interest.toFixed(2),
        row.prep.toFixed(2),
        row.bal.toFixed(2),
        row.gjjPay.toFixed(2),
        row.syPay.toFixed(2),
        row.gjjBal.toFixed(2),
        row.syBal.toFixed(2)
      ].join(','));
    });
    return '\ufeff' + lines.join('\r\n');
  }

  /* ---------------- 页签 ---------------- */

  var currentPage = 'home';

  function isMobileUI() {
    return window.innerWidth <= 1080;
  }

  /* 手机端顶部标题（参考同花顺的页面标题栏） */
  var MOB_TITLES = {
    home: '首页', calc: '试算', loans: '贷款', cash: '现金', report: '报表', calendar: '日程',
    'settings-home': '我的', 'settings-update': '版本与更新', 'settings-skin': '皮肤外观',
    'settings-backup': '备份与恢复', 'settings-perms': '菜单与按钮', 'settings-account': '账户与数据',
    'settings-mobile': '手机端', 'settings-users': '用户管理'
  };

  function updateMobTitle(name) {
    var el = $('mobPageTitle');
    if (!el) return;
    var mobile = isMobileUI();
    var t = MOB_TITLES[name] || (name.indexOf('settings-') === 0 ? '我的' : '首页');
    el.textContent = t;
    // 手机端「我的」二级页：标题栏左侧显示返回键，点击回到「我的」总览
    var sub = mobile && name.indexOf('settings-') === 0 && name !== 'settings-home';
    var head = $('mobHead');
    if (head) head.classList.toggle('sub', sub);
    var back = $('mobBack');
    if (back) back.hidden = !sub;
    // 顶栏「更多」：仅手机端且当前账户有可见操作按钮时显示
    var more = $('mobMore');
    if (more) {
      if (!mobile) {
        more.hidden = true;
      } else {
        var any = false;
        document.querySelectorAll('.topbar .actions .btn').forEach(function (b) {
          if (!b.hidden && !b.disabled && !b.classList.contains('perm-off')) any = true;
        });
        more.hidden = !any;
      }
    }
  }

  /* 手机端底部操作面板：把顶栏那排桌面按钮（填入示例 / 参数模板 / 导入 / 备份 / 导出）收进「更多」 */
  var SHEET_ICONS = {
    btnSample: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3.5v3M12 17.5v3M3.5 12h3M17.5 12h3M6 6l2.1 2.1M15.9 15.9 18 18M18 6l-2.1 2.1M8.1 15.9 6 18"/><circle cx="12" cy="12" r="3"/></svg>',
    btnTemplate: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3.5v11M7.5 10.5 12 15l4.5-4.5"/><path d="M4.5 19.5h15"/></svg>',
    btnImport: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V4M7.5 8.5 12 4l4.5 4.5"/><path d="M4.5 19.5h15"/></svg>',
    btnBackup: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7.5A2.5 2.5 0 0 1 6.5 5h11A2.5 2.5 0 0 1 20 7.5v9a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5Z"/><path d="M4 9.5h16"/><path d="M9 13.2h6"/></svg>',
    btnExportCsv: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11M7.5 10.5 12 15l4.5-4.5"/><path d="M5 19.5h14"/></svg>',
    _default: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8"/><path d="M12 8v4M12 15.6v.1"/></svg>'
  };

  function closeMobSheet() {
    var sheet = $('mobSheet');
    if (!sheet || sheet.hidden) return;
    sheet.hidden = true;
    document.body.classList.remove('sheet-open');
    var more = $('mobMore');
    if (more) more.setAttribute('aria-expanded', 'false');
  }

  function openMobSheet() {
    var sheet = $('mobSheet'), list = $('mobSheetList'), more = $('mobMore');
    if (!sheet || !list || !isMobileUI()) return;
    var btns = [];
    document.querySelectorAll('.topbar .actions .btn').forEach(function (b) {
      if (b.hidden || b.disabled || b.classList.contains('perm-off')) return;
      btns.push(b);
    });
    if (!btns.length) { toast('当前账户没有可用的快捷操作'); return; }
    list.innerHTML = btns.map(function (b) {
      var label = (b.textContent || '').trim();
      var ico = SHEET_ICONS[b.id] || SHEET_ICONS._default;
      return '<button class="mob-sheet-item' + (b.classList.contains('primary') ? ' primary' : '') + '" type="button" data-sheet-btn="' + esc(b.id) + '">' +
        '<span class="msi-ico">' + ico + '</span><span class="msi-name">' + esc(label) + '</span><i class="mm-chev">›</i></button>';
    }).join('');
    sheet.hidden = false;
    document.body.classList.add('sheet-open');
    if (more) more.setAttribute('aria-expanded', 'true');
  }

  /* 窄屏横向导航：让当前页签滚到可视区中间 */
  function centerActiveTab() {
    var nav = $('tabs');
    if (!nav) return;
    var on = nav.querySelector('.tab.on') || nav.querySelector('.tab-group.active-parent');
    if (!on) return;
    var max = nav.scrollWidth - nav.clientWidth;
    if (max < 4) { nav.scrollLeft = 0; return; }
    var nr = nav.getBoundingClientRect();
    var br = on.getBoundingClientRect();
    var want = nav.scrollLeft + (br.left - nr.left) - (nav.clientWidth - br.width) / 2;
    nav.scrollLeft = Math.max(0, Math.min(max, want));
  }

  function switchPage(name) {
    if (name === 'settings') name = isMobileUI() ? 'settings-home' : (lastSetPage || 'settings-update');
    if (name === 'settings-home' && !isMobileUI()) name = 'settings-update';
    if (!permOn('menus', pageMenu(name))) {
      var first = MENU_META.filter(function (m) { return permOn('menus', m.key); })[0];
      if (!first) return;
      name = first.key === 'settings' ? (isMobileUI() ? 'settings-home' : (lastSetPage || 'settings-update'))
        : first.key;
    }

    var isSet = name.indexOf('settings-') === 0;
    currentPage = name;
    updateMobTitle(name);
    if (!isSet) setGroupOpen = false;
    document.querySelectorAll('#tabs .tab').forEach(function (b) {
      if (b.classList.contains('tab-group')) b.classList.remove('on');
      else b.classList.toggle('on', b.getAttribute('data-page') === name);
    });
    var pageKey = isSet ? 'settings' : name;
    document.querySelectorAll('.page').forEach(function (p) {
      p.hidden = p.id !== 'page-' + pageKey;
    });
    document.querySelectorAll('.sub-tab,.doc-tab,.set-tab').forEach(function (b) {
      b.classList.toggle('on', b.getAttribute('data-page') === name);
    });
    if (isSet) {
      lastSetPage = name;
      renderSettings();
      syncSetPanel();
    }
    syncGroup();
    centerActiveTab();

    if (name === 'home') renderHome();
    else if (name === 'loans') renderLoans();
    else if (name === 'cash') renderCash();
    else if (name === 'report') renderReport();
    else if (name === 'calendar') renderCalendar();
    else if (isSet) { /* 设置分类页已在上面渲染 */ }
    else recalc();
  }

  /* ---------------- 交互 ---------------- */

  function toast(msg, isErr, cls) {
    var el = $('toast');
    el.textContent = msg;
    el.className = 'show' + (isErr ? ' err' : '') + (cls ? ' ' + cls : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.className = ''; }, 2600);
  }

  function bindEvents() {
    ['gjjAmount', 'gjjRate', 'gjjYears', 'syAmount', 'syRate', 'syYears', 'startDate', 'paidPeriods'].forEach(function (id) {
      var el = $(id);
      el.addEventListener('input', onChange);
      el.addEventListener('change', onChange);
    });

    document.querySelectorAll('input[name="method"]').forEach(function (r) {
      r.addEventListener('change', onChange);
    });

    document.querySelectorAll('#segLoanType button').forEach(function (b) {
      b.addEventListener('click', function () {
        state.loanType = b.getAttribute('data-v');
        if (state.loanType !== 'combo') $('ppLoan').value = state.loanType;
        syncForm();
        recalc();
        persist();
      });
    });

    $('btnAddPrepay').addEventListener('click', function () {
      $('prepayForm').hidden = false;
      if (!$('ppPeriod').value) $('ppPeriod').value = 12;
      $('ppPeriod').focus();
    });

    $('btnCancelPrepay').addEventListener('click', function () {
      $('prepayForm').hidden = true;
    });

    $('btnConfirmPrepay').addEventListener('click', function () {
      var per = Math.round(Number($('ppPeriod').value));
      var amt = Number($('ppAmount').value);
      var mode = $('ppMode').value;
      var loan = state.loanType === 'combo' ? $('ppLoan').value : state.loanType;
      var maxP = (loan === 'gjj' ? state.gjj.years * 12 : state.sy.years * 12);

      if (!per || per < 1) { toast('请填写在第几期之后提前还款', true); return; }
      if (per > maxP) { toast('期数不能超过该笔贷款总期数（' + maxP + ' 期）', true); return; }
      if (!amt || amt <= 0) { toast('请填写提前还款金额', true); return; }

      state.prepayments.push({ loan: loan, period: per, amount: amt, mode: mode });
      $('ppAmount').value = '';
      $('prepayForm').hidden = true;
      recalc();
      persist();
      toast('已添加：第 ' + per + ' 期后还款 ' + (amt / 10000).toFixed(2) + ' 万元');
    });

    ['ppPeriod', 'ppAmount'].forEach(function (id) {
      $(id).addEventListener('keydown', function (e) {
        if (e.key === 'Enter') $('btnConfirmPrepay').click();
      });
    });

    // 我的贷款 · 提前还款预测（只读试算，不落库、不改数据）
    ['fcAmount', 'fcPeriod'].forEach(function (id) {
      var el = $(id);
      if (el) el.addEventListener('input', renderLoanForecast);
    });
    ['fcLoan', 'fcMode'].forEach(function (id) {
      var el = $(id);
      if (el) el.addEventListener('change', renderLoanForecast);
    });

    $('prepayList').addEventListener('click', function (e) {
      var btn = e.target.closest('.pi-del');
      if (!btn) return;
      var idx = Number(btn.getAttribute('data-idx'));
      if (idx >= 0 && idx < state.prepayments.length) {
        state.prepayments.splice(idx, 1);
        recalc();
        persist();
        toast('已删除该笔提前还款');
      }
    });

    ['filterYear', 'filterLoan', 'filterKw'].forEach(function (id) {
      var el = $(id);
      var handler = function () { if (latest) renderTable(latest); };
      el.addEventListener('input', handler);
      el.addEventListener('change', handler);
    });

    $('btnSample').addEventListener('click', function () {
      var keepRecords = state.loanRecords;
      var keepCash = state.cash;
      var keepReport = state.report;
      state = defaultState();
      state.loanRecords = keepRecords;
      state.cash = keepCash;
      state.report = keepReport;
      state.name = '示例房贷';
      state.gjj.amount = 600000;
      state.sy.amount = 1000000;
      state.prepayments = [{ loan: 'sy', period: 36, amount: 200000, mode: 'shorten' }];
      syncForm();
      recalc();
      persist();
      toast('已填入示例：公积金 60 万 + 商贷 100 万，第 36 期提前还 20 万');
    });

    $('btnTemplate').addEventListener('click', function () {
      try {
        var bytes = buildXlsx(buildTemplateSheets());
        downloadBytes('个人资金台账管家_导入模板.xlsx', bytes);
        toast('Excel 模板已下载，填好后点「导入数据」');
      } catch (e) {
        toast('生成模板失败：' + (e && e.message ? e.message : '未知错误'), true);
      }
    });

    $('btnBackup').addEventListener('click', openBk);
    $('bkClose').addEventListener('click', closeBk);
    $('bkPick').addEventListener('click', bkPickDir);
    $('bkNow').addEventListener('click', function () { backupNow(false); });
    $('bkRestore').addEventListener('click', bkRestore);
    $('bkDownload').addEventListener('click', bkDownload);
    $('bkAuto').addEventListener('change', function () {
      var on = this.checked;
      try { localStorage.setItem(BK_AUTO_KEY, on ? '1' : '0'); } catch (e) { /* 忽略 */ }
      if (bkTimer) { clearTimeout(bkTimer); bkTimer = null; }
      if (on) backupNow(false);
      else toast('已关闭自动备份');
    });
    $('bkModal').addEventListener('click', function (e) {
      if (e.target === $('bkModal')) closeBk();
    });

    $('btnExportCsv').addEventListener('click', function () {
      var r = latest || computeAll(state);
      if (!r.rows.length) { toast('暂无还款计划可导出', true); return; }
      download('房贷还款计划_' + stamp() + '.csv', buildCsv(r), 'text/csv');
      toast('已导出 CSV，可用 Excel 打开');
    });

    $('btnImport').addEventListener('click', function () {
      $('fileInput').click();
    });

    $('fileInput').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (f) importFile(f);
      e.target.value = '';
    });

    document.addEventListener('dragover', function (e) { e.preventDefault(); });
    document.addEventListener('drop', function (e) {
      e.preventDefault();
      var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) importFile(f);
    });
  }

  function bindPages() {
    document.querySelectorAll('#tabs .tab').forEach(function (b) {
      b.addEventListener('click', function () {
        if (b.classList.contains('tab-group')) {
          var menu = b.getAttribute('data-menu');
          if (menu === 'settings') {
            if (isMobileUI()) {
              setGroupOpen = true;
              switchPage('settings-home');
              return;
            }
            var inSet = currentPage.indexOf('settings-') === 0;
            if (inSet && window.innerWidth > 1080) {
              setGroupOpen = !setGroupOpen;
              syncGroup();
            } else {
              setGroupOpen = true;
              switchPage(lastSetPage || 'settings-update');
            }
            return;
          }
        }
        switchPage(b.getAttribute('data-page'));
      });
    });

    $('btnLoanTemplate').addEventListener('click', function () {
      try {
        downloadBytes('个人资金台账管家_贷款记录模板.xlsx', buildXlsx(buildLoanTemplateSheets()));
        toast('模板已下载：填好后点「导入贷款数据」');
      } catch (e) {
        toast('生成模板失败：' + (e && e.message ? e.message : '未知错误'), true);
      }
    });

    $('btnLoanImport').addEventListener('click', function () { $('loanFileInput').click(); });

    $('loanFileInput').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (f) importFile(f);
      e.target.value = '';
    });

    $('btnLoanFromCalc').addEventListener('click', function () {
      var recs = recordsFromCalc();
      if (!recs.length) { toast('当前试算没有可生成的还款计划，请先填写贷款金额', true); return; }
      applyLoanRecords(recs, '已生成');
    });

    ['loanFilterType', 'loanFilterStatus', 'loanFilterKw'].forEach(function (id) {
      var el = $(id);
      var h = function () { renderLoanTable(computeLoanView(state.loanRecords)); };
      el.addEventListener('input', h);
      el.addEventListener('change', h);
    });

    $('btnCashFill').addEventListener('click', applyCashFillToAll);
    $('btnCashFillOpen').addEventListener('click', openFill);
    $('fillCancel').addEventListener('click', closeFill);
    $('fillModal').addEventListener('click', function (e) { if (e.target === $('fillModal')) closeFill(); });
    // 批量填写输入框是动态生成的，统一在弹窗上委托事件
    $('fillModal').addEventListener('input', onCashFillInput);
    $('fillModal').addEventListener('change', onCashFillChange);
    $('fillModal').addEventListener('focusin', onCashFieldFocus);
    $('fillModal').addEventListener('focusout', onCashFieldBlur);
    $('btnCashReset').addEventListener('click', resetCashDefaults);
    $('chkLoanSync').addEventListener('change', function () { toggleLoanSync(this.checked); });
    $('btnCashLoanFill').addEventListener('click', fillMortgagePlan);

    var ledgerBody = $('cashLedgerBody');
    ledgerBody.addEventListener('input', onCashCellInput);
    ledgerBody.addEventListener('change', onCashCellChange);
    ledgerBody.addEventListener('keydown', onCashCellKeydown);
    ledgerBody.addEventListener('focusin', onCashFieldFocus);
    ledgerBody.addEventListener('focusout', onCashFieldBlur);
    ledgerBody.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-cash-toggle]') : null;
      if (b) toggleCashCard(b.getAttribute('data-cash-toggle'));
    });
    if ($('cashYear')) {
      $('cashYear').addEventListener('change', function () { setCashYear(this.value); });
      $('cashYear').addEventListener('pointerdown', pickCashYearFull);
      $('cashYear').addEventListener('keydown', function (e) {
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') pickCashYearFull();
      });
    }
    if ($('cashYearPrev')) $('cashYearPrev').addEventListener('click', function () { stepCashYear(-1); });
    if ($('cashYearNext')) $('cashYearNext').addEventListener('click', function () { stepCashYear(1); });
    if ($('cashToggleAll')) $('cashToggleAll').addEventListener('click', toggleAllCashCards);

    $('btnLock').addEventListener('click', function () {
      if (cashUnlocked) {
        cashUnlocked = false;
        renderCash();
        renderReport();
        toast('已锁定，工资与年终奖已隐藏');
      } else {
        requestUnlock();
      }
    });

    $('btnSetPwd').addEventListener('click', function () {
      openPwd(auth.hasUser ? 'change' : 'set');
    });

    $('pwdCancel').addEventListener('click', closePwd);
    $('pwdOk').addEventListener('click', submitPwd);
    ['pwdInput0', 'pwdInput', 'pwdInput2'].forEach(function (id) {
      $(id).addEventListener('keydown', function (e) { if (e.key === 'Enter') submitPwd(); });
    });
    $('pwdModal').addEventListener('click', function (e) {
      if (e.target === $('pwdModal')) closePwd();
    });

    $('loginOk').addEventListener('click', loginSubmit);
    ['loginUser', 'loginPwd', 'loginPwd2'].forEach(function (id) {
      var el = $(id);
      el.addEventListener('keydown', function (e) {
        if (e.key !== 'Enter' || e.isComposing) return;
        // 用户名框回车：密码还没填就跳到密码框，避免带着空密码提交
        if (id === 'loginUser' && !$('loginPwd').value) {
          e.preventDefault();
          $('loginPwd').focus();
          return;
        }
        // 首次设置密码：第一次密码填完回车跳到确认框
        if (id === 'loginPwd' && loginMode === 'setup' && $('loginPwd').value && !$('loginPwd2').value) {
          e.preventDefault();
          $('loginPwd2').focus();
          return;
        }
        e.preventDefault();
        loginSubmit();
      });
      el.addEventListener('input', function () {
        clearLoginBad();
        if ($('loginErr').textContent) setLoginErr('');
        if (id === 'loginUser') {
          updateLoginClear();
          if (loginMode === 'setup') paintLoginRules();
        }
        if (id === 'loginPwd' && loginMode === 'setup') paintLoginRules();
      });
    });
    ['loginPwd', 'loginPwd2'].forEach(function (id) {
      var el = $(id);
      ['keydown', 'keyup'].forEach(function (ev) {
        el.addEventListener(ev, function (e) {
          var caps = false;
          try { caps = !!(e.getModifierState && e.getModifierState('CapsLock')); } catch (err) { caps = false; }
          $('loginCaps').hidden = !caps;
        });
      });
      el.addEventListener('blur', function () { $('loginCaps').hidden = true; });
    });
    $('loginPwdEye').addEventListener('click', function () { togglePwdVisible('loginPwd', this); });
    $('loginPwd2Eye').addEventListener('click', function () { togglePwdVisible('loginPwd2', this); });
    $('loginUserClear').addEventListener('click', function () {
      $('loginUser').value = '';
      updateLoginClear();
      try { $('loginUser').focus(); } catch (e) { /* 忽略 */ }
    });
    ['pwdInput', 'pwdInput2'].forEach(function (id) {
      $(id).addEventListener('input', function () {
        if (pwdMode === 'change' || pwdMode === 'set') {
          fillRuleList('pwdRules', $('pwdInput').value, auth.username || '', currentPwdPolicy());
        }
      });
    });
    $('upPwd').addEventListener('input', function () {
      fillRuleList('upPwdRules', this.value, upTarget ? upTarget.username : '', currentPwdPolicy());
    });

    /* 密码复杂度设置弹窗 */
    var ppEdit = $('pwdPolicyEdit');
    if (ppEdit) ppEdit.addEventListener('click', openPwdPolicy);
    var ppBox = $('pwdPolicyModal');
    if (ppBox) {
      ppBox.addEventListener('click', function (e) { if (e.target === ppBox) ppBox.hidden = true; });
      var ppPresets = $('ppPresets');
      if (ppPresets) ppPresets.addEventListener('click', function (e) {
        var b = e.target.closest('[data-pp-preset]');
        if (!b) return;
        var mode = b.getAttribute('data-pp-preset');
        if (mode === 'custom' && ppMode !== 'custom') {
          var base = PWD_PRESETS[ppMode] ? clonePolicy(PWD_PRESETS[ppMode]) : null;
          if (!base || base.digitOnly) {
            base = { minLen: 8, maxLen: 32, digitOnly: false, lower: true, upper: false, digit: true, symbol: false };
          }
          fillPolicyFields(base);
        }
        setPolicyModeUi(mode);
      });
      ['ppMinLen', 'ppMaxLen'].forEach(function (id) {
        $(id).addEventListener('input', function () {
          if (ppMode !== 'custom') setPolicyModeUi('custom');
          else paintPolicyPreview();
        });
      });
      ['ppLower', 'ppUpper', 'ppDigit', 'ppSymbol'].forEach(function (id) {
        $(id).addEventListener('change', function () {
          if (ppMode !== 'custom') setPolicyModeUi('custom');
          else paintPolicyPreview();
        });
      });
    }
    var ppCancel = $('ppCancel');
    if (ppCancel) ppCancel.addEventListener('click', function () { $('pwdPolicyModal').hidden = true; });
    var ppSaveBtn = $('ppSave');
    if (ppSaveBtn) ppSaveBtn.addEventListener('click', savePwdPolicy);
    $('btnLogout').addEventListener('click', logout);
  }

  // 跨天后回到页面：贷款状态与现金流「当前期」需要按新日期重算
  var asOfDate = todayISO();
  function watchDateChange() {
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) return;
      var d = todayISO();
      if (d === asOfDate) return;
      asOfDate = d;
      renderLoans();
      if (currentPage === 'cash') renderCash();
      if (currentPage === 'home') renderHome();
      if (currentPage === 'calendar') { calSelected = d; renderCalendar(); }
      fillDateChip();
    });
  }

  /* ---------------- 一键备份：选一次文件夹，之后自动静默写盘 ---------------- */

  var BK_IDB = 'wb_ledger_fs';
  var BK_STORE = 'kv';
  var BK_HANDLE_KEY = 'backupDir';
  var BK_LAST_KEY = 'wb_ledger_backup_at';
  var BK_AUTO_KEY = 'wb_ledger_backup_auto';
  var BK_LATEST_NAME = '个人资金台账管家_备份.json';

  var bkHandle = null;
  var bkTimer = null;
  var bkWriting = false;
  var bkDayDone = '';

  function bkSupported() { return typeof window.showDirectoryPicker === 'function'; }

  function bkAutoOn() {
    try { return localStorage.getItem(BK_AUTO_KEY) !== '0'; } catch (e) { return false; }
  }

  // 句柄持久化依赖 IndexedDB，某些环境（file:// 或隐私模式）会一直挂起，统一加超时兜底
  function bkTimeout(pr, ms) {
    return new Promise(function (res) {
      var done = false;
      var t = setTimeout(function () { if (!done) { done = true; res(null); } }, ms);
      pr.then(function (v) {
        if (done) return;
        done = true; clearTimeout(t); res(v === undefined ? true : v);
      }, function () {
        if (done) return;
        done = true; clearTimeout(t); res(null);
      });
    });
  }

  function bkDb() {
    return new Promise(function (res, rej) {
      try {
        var rq = indexedDB.open(BK_IDB, 1);
        rq.onupgradeneeded = function () {
          if (!rq.result.objectStoreNames.contains(BK_STORE)) rq.result.createObjectStore(BK_STORE);
        };
        rq.onsuccess = function () { res(rq.result); };
        rq.onerror = function () { rej(rq.error); };
      } catch (e) { rej(e); }
    });
  }

  function bkIdbSet(k, v) {
    return bkDb().then(function (db) {
      return new Promise(function (res, rej) {
        var tx = db.transaction(BK_STORE, 'readwrite');
        tx.objectStore(BK_STORE).put(v, k);
        tx.oncomplete = function () { res(); };
        tx.onerror = function () { rej(tx.error); };
      });
    });
  }

  function bkIdbGet(k) {
    return bkDb().then(function (db) {
      return new Promise(function (res, rej) {
        var tx = db.transaction(BK_STORE, 'readonly');
        var rq = tx.objectStore(BK_STORE).get(k);
        rq.onsuccess = function () { res(rq.result || null); };
        rq.onerror = function () { rej(rq.error); };
      });
    });
  }

  function bkSetLast(text, cls) {
    var el = $('bkLast');
    if (!el) return;
    el.textContent = text;
    el.className = 'bk-v' + (cls ? ' ' + cls : '');
  }

  function renderBk() {
    var dir = $('bkDir');
    if (!dir) return;
    dir.textContent = bkHandle ? bkHandle.name : (bkSupported() ? '未设置' : '当前浏览器不支持');
    dir.className = 'bk-v' + (bkHandle ? ' ok' : ' warn');

    var at = 0;
    try { at = Number(localStorage.getItem(BK_LAST_KEY) || 0); } catch (e) { at = 0; }
    if (at) {
      var d = new Date(at);
      bkSetLast(d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) +
        ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()), 'ok');
    } else {
      bkSetLast('尚无备份', bkHandle ? 'warn' : '');
    }

    var auto = $('bkAuto');
    if (auto) {
      auto.checked = bkHandle ? bkAutoOn() : false;
      auto.disabled = !bkHandle;
    }
    var trigger = $('btnBackup');
    if (trigger) {
      var explicitlyOn = false;
      try { explicitlyOn = localStorage.getItem(BK_AUTO_KEY) === '1'; } catch (e) { explicitlyOn = false; }
      if (explicitlyOn && !bkHandle) trigger.classList.add('need');
      else trigger.classList.remove('need');
    }
    $('bkPick').textContent = bkHandle ? '更换备份文件夹' : '选择备份文件夹';
    $('bkNow').disabled = !bkHandle;
    $('bkRestore').disabled = !bkHandle;
  }

  function openBk() {
    $('bkModal').hidden = false;
    renderBk();
    if (bkHandle) bkPerm(true, false).then(function (ok) { if (!ok) bkSetLast('需重新授权', 'warn'); });
  }

  function closeBk() { $('bkModal').hidden = true; }

  function bkPerm(write, ask) {
    if (!bkHandle) return Promise.resolve(false);
    var opt = { mode: write ? 'readwrite' : 'read' };
    var q = bkHandle.queryPermission ? bkHandle.queryPermission(opt) : Promise.resolve('granted');
    return q.then(function (p) {
      if (p === 'granted') return true;
      if (!ask || !bkHandle.requestPermission) return false;
      return bkHandle.requestPermission(opt).then(function (r) { return r === 'granted'; });
    }).catch(function () { return false; });
  }

  function bkPayload() {
    return JSON.stringify({
      app: '个人资金台账管家',
      schema: 2,
      savedAt: new Date().toISOString(),
      data: state
    }, null, 2);
  }

  function bkWriteFile(name, text) {
    return bkHandle.getFileHandle(name, { create: true })
      .then(function (fh) { return fh.createWritable(); })
      .then(function (w) {
        return w.write(text).then(function () { return w.close(); });
      });
  }

  function backupNow(silent) {
    if (!bkHandle) {
      if (!silent) openBk();
      return;
    }
    if (bkWriting) return;
    bkWriting = true;

    bkPerm(true, !silent).then(function (ok) {
      if (!ok) {
        bkSetLast('需重新授权', 'warn');
        if (!silent) toast('请先授权备份文件夹：点「选择备份文件夹」再允许一次', true);
        return null;
      }
      var text = bkPayload();
      var day = todayISO();
      var job = bkWriteFile(BK_LATEST_NAME, text);
      if (bkDayDone !== day) {
        job = job.then(function () { return bkWriteFile('个人资金台账管家_备份_' + day + '.json', text); });
      }
      return job.then(function () {
        bkDayDone = day;
        try { localStorage.setItem(BK_LAST_KEY, String(Date.now())); } catch (e) { /* 忽略 */ }
        renderBk();
        if (!silent) toast('已备份到「' + bkHandle.name + '」');
      });
    }).catch(function (e) {
      var m = (e && e.message) ? e.message : '';
      if (/not allowed|denied|permission|security/i.test(m)) bkSetLast('需重新授权', 'warn');
      else bkSetLast('备份失败：' + (m || '无法写入'), 'warn');
      if (!silent) toast('备份失败：' + (m || '无法写入文件夹，请重新选择'), true);
    }).then(function () { bkWriting = false; });
  }

  function scheduleBackup() {
    if (!bkHandle || !bkAutoOn()) return;
    if (bkTimer) clearTimeout(bkTimer);
    bkTimer = setTimeout(function () { bkTimer = null; backupNow(true); }, 3000);
  }

  function bkPickDir() {
    if (!bkSupported()) {
      toast('当前浏览器不支持选文件夹，请用「下载一份 JSON」', true);
      return;
    }
    var p;
    try {
      p = window.showDirectoryPicker({ id: 'ledgerBackup', mode: 'readwrite' });
    } catch (e) {
      toast('打开文件夹选择器失败：' + (e && e.message ? e.message : '未知错误'), true);
      return;
    }
    p.then(function (h) {
      bkHandle = h;
      bkDayDone = '';
      try { localStorage.setItem(BK_AUTO_KEY, '1'); } catch (e) { /* 忽略 */ }
      renderBk();
      backupNow(false);
      // 记住这个文件夹属于「锦上添花」，失败也不影响本次备份
      return bkTimeout(bkIdbSet(BK_HANDLE_KEY, h), 3000).then(function (ok) {
        if (ok) return;
        bkSetLast('已备份（浏览器未能记住文件夹）', 'warn');
        $('bkDir').title = '当前浏览器无法持久保存文件夹授权，下次打开需重新选择一次';
      });
    }).catch(function (e) {
      if (e && e.name === 'AbortError') return;
      toast('选择文件夹失败：' + (e && e.message ? e.message : '未知错误'), true);
    });
  }

  function bkRestore() {
    if (!bkHandle) { openBk(); return; }
    bkPerm(false, true).then(function (ok) {
      if (!ok) { toast('请先授权读取备份文件夹', true); return null; }
      return bkHandle.getFileHandle(BK_LATEST_NAME)
        .then(function (fh) { return fh.getFile(); })
        .then(function (f) { return f.text(); })
        .then(function (txt) {
          var obj = JSON.parse(txt);
          var src = (obj && obj.data && typeof obj.data === 'object') ? obj.data : obj;
          if (!window.confirm('用备份覆盖当前台账数据？\n当前尚未备份的修改会丢失。')) return;
          applyImported(src);
          toast('已从备份恢复' + (obj && obj.savedAt ? '（' + new Date(obj.savedAt).toLocaleString('zh-CN') + '）' : ''));
        });
    }).catch(function (e) {
      toast('读取备份失败：' + (e && e.message ? e.message : '找不到备份文件'), true);
    });
  }

  function bkDownload() {
    download('个人资金台账管家_' + stamp() + '.json', bkPayload(), 'application/json');
    toast('已下载 JSON 备份文件');
  }

  function fillDateChip() {
    var el = $('tbDate');
    if (!el) return;
    var d = new Date();
    var wk = ['日', '一', '二', '三', '四', '五', '六'][d.getDay()];
    el.textContent = d.getFullYear() + ' 年 ' + (d.getMonth() + 1) + ' 月 ' + d.getDate() + ' 日 · 周' + wk;
  }

  function initBackup() {
    renderBk();
    bkTimeout(bkIdbGet(BK_HANDLE_KEY), 3000).then(function (h) {
      if (!h) return;
      bkHandle = h;
      bkDayDone = '';
      renderBk();
      bkPerm(true, false).then(function (ok) { if (!ok) bkSetLast('需重新授权', 'warn'); });
    }).catch(function () { /* 无 IndexedDB 时降级为下载备份 */ });
  }

  /* ================= v6：工作台 / 我的资料 / 日程 / 设置 ================= */

  var SKINS = [
    { key: 'coral', name: '珊瑚暖光', desc: '默认 · 暖橘', dots: ['#f5745b', '#e2452b', '#fdece4'] },
    { key: 'jade', name: '青竹', desc: '低饱和绿', dots: ['#47a58c', '#2f7d68', '#e8f4ef'] },
    { key: 'ocean', name: '雾蓝', desc: '冷静蓝', dots: ['#4f88c2', '#33689e', '#e9f1f8'] },
    { key: 'slate', name: '雅灰', desc: '中性灰', dots: ['#8f8179', '#6a5f57', '#f1ece8'] },
    { key: 'rose', name: '玫瑰豆沙', desc: '柔和粉', dots: ['#d0768a', '#b34b63', '#fbecef'] },
    { key: 'violet', name: '暮霭紫', desc: '雾感紫', dots: ['#8e7dcc', '#6b5aa9', '#f1eefb'] },
    { key: 'honey', name: '蜜糖金', desc: '暖金', dots: ['#d8a84e', '#b8862f', '#fdf5e2'] },
    { key: 'indigo', name: '靛夜蓝', desc: '深靛蓝', dots: ['#6577c6', '#3f509e', '#eceffb'] },
    { key: 'mint', name: '薄荷青', desc: '清透青', dots: ['#55b0aa', '#2e8a85', '#e7f6f4'] }
  ];

  var MENU_META = [
    { key: 'home', name: '工作台', locked: true },
    { key: 'calc', name: '房贷利率试算' },
    { key: 'loans', name: '我的贷款' },
    { key: 'cash', name: '我的现金流' },
    { key: 'report', name: '报表' },
    { key: 'calendar', name: '日程安排' },
    { key: 'settings', name: '设置', locked: true }
  ];

  var BTN_META = [
    { key: 'btnSample', name: '填入示例' },
    { key: 'btnTemplate', name: '参数模板' },
    { key: 'btnImport', name: '导入数据' },
    { key: 'btnBackup', name: '备份' },
    { key: 'btnExportCsv', name: '导出还款计划 CSV' },
    { key: 'btnLoanTemplate', name: '下载贷款模板' },
    { key: 'btnLoanFromCalc', name: '按试算方案生成' },
    { key: 'btnLoanImport', name: '导入贷款数据' },
    { key: 'btnCashReset', name: '恢复默认金额' },
    { key: 'btnCashFillOpen', name: '批量填写月度金额' },
    { key: 'btnCashLoanFill', name: '按还款计划回填' },
    { key: 'calBulkOpen', name: '批量录入日程' },
    { key: 'btnSetPwd', name: '修改密码' },
    { key: 'btnLogout', name: '退出登录' }
  ];

  var setGroupOpen = false;
  var lastSetPage = 'settings-update';
  var repCursor = todayISO().slice(0, 7);
  var repEditingId = '';
  var repFormType = 'out';
  var repPendingImport = null;
  var repPieType = 'out';
  var repListExpanded = false;
  var repListShownMk = '';
  var repRevealTimer = null;
  var calCursor = (function () { var d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); })();
  var calSelected = todayISO();

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function permOn(kind, key) {
    var g = auth.perms && auth.perms[kind];
    return !g || g[key] !== false;
  }

  /* 权限按账户保存在服务端（app_user.perms），本人修改后即时保存 */
  function saveMyPerms() {
    var snapshot = cleanPerms(auth.perms);
    auth.perms = snapshot;
    applyPerms();
    renderPermLists();
    return api('/auth/me/perms', { method: 'PATCH', body: { perms: snapshot } }).then(function (d) {
      auth.perms = cleanPerms(d.perms);
      applyPerms();
      renderPermLists();
    }).catch(function (err) {
      toast(err.message || '保存权限失败', true);
      return api('/auth/me').then(function (d) {
        auth.perms = cleanPerms(d.user && d.user.perms);
        applyPerms();
        renderPermLists();
      }).catch(function () { /* 网络异常时保留本地状态 */ });
    });
  }

  function pageMenu(name) {
    if (name.indexOf('docs-') === 0) return 'docs';
    if (name.indexOf('settings-') === 0) return 'settings';
    return name;
  }

  function copyText(t) {
    var fb = function () {
      var ta = document.createElement('textarea');
      ta.value = t;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); toast('已复制到剪贴板'); }
      catch (e) { toast('复制失败，请手动选择', true); }
      document.body.removeChild(ta);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(t).then(function () { toast('已复制到剪贴板'); }, fb);
    } else fb();
  }

  /* ---------- 权限 ---------- */

  function applyPerms() {
    document.querySelectorAll('#tabs [data-menu]').forEach(function (el) {
      var key = el.getAttribute('data-menu');
      var on = key === 'settings' || key === 'home' ? true : permOn('menus', key);
      el.classList.toggle('perm-off', !on);
    });
    BTN_META.forEach(function (b) {
      var el = $(b.key);
      if (el) el.classList.toggle('perm-off', !permOn('btns', b.key));
    });
    syncGroup();
    var cur = pageMenu(currentPage);
    if (cur !== 'settings' && !permOn('menus', cur)) {
      var first = MENU_META.filter(function (m) { return permOn('menus', m.key); })[0];
      if (first) switchPage(first.key);
    }
    updateMobTitle(currentPage);
  }

  function syncGroup() {
    var setGroup = document.querySelector('#tabs .tab-group[data-menu="settings"]');
    var subSet = $('subSettings');
    if (setGroup && subSet) {
      var inSet = currentPage.indexOf('settings-') === 0;
      var setOpen = inSet || setGroupOpen;
      setGroup.classList.toggle('active-parent', inSet);
      setGroup.classList.toggle('open', setOpen);
      setGroup.setAttribute('aria-expanded', setOpen ? 'true' : 'false');
      subSet.hidden = !setOpen;
    }
    document.querySelectorAll('.sub-tab,.set-tab').forEach(function (b) {
      var pg = b.getAttribute('data-page');
      if (pg) b.classList.toggle('on', pg === currentPage);
    });
  }

  /* ---------- 皮肤 ---------- */

  function applySkin(key, silent) {
    state.skin = key;
    document.documentElement.setAttribute('data-skin', key);
    cacheSkin(key);
    renderSkinGrid();
    if (!silent) { persist(); toast('已切换皮肤：' + (SKINS.filter(function (s) { return s.key === key; })[0] || {}).name); }
  }

  function renderSkinGrid() {
    var box = $('skinGrid');
    if (!box) return;
    box.innerHTML = SKINS.map(function (s) {
      var a = s.dots[0], b = s.dots[1], p = s.dots[2];
      return '<button class="skin-card' + (state.skin === s.key ? ' on' : '') + '" type="button" data-skin-key="' + s.key + '"' +
        ' style="--sk-a:' + a + ';--sk-b:' + b + ';--sk-p:' + p + '" aria-pressed="' + (state.skin === s.key ? 'true' : 'false') + '">' +
        '<span class="skin-prev">' +
          '<span class="skin-prev-side"><i></i><i></i><i></i></span>' +
          '<span class="skin-prev-main">' +
            '<span class="skin-prev-bar"></span>' +
            '<span class="skin-prev-row"><em></em><em></em></span>' +
            '<span class="skin-prev-pill"></span>' +
          '</span>' +
          '<span class="skin-check">✓</span>' +
        '</span>' +
        '<span class="skin-txt"><b>' + s.name + '</b><em>' + s.desc + '</em></span>' +
        '</button>';
    }).join('');
  }

  /* ---------- 工作台 ---------- */

  function incomeOf(v) {
    var s = 0;
    CASH_COLS.forEach(function (c) { if (c.flow === 'in') s += Math.max(0, Number(v[c.key]) || 0); });
    return round2(s);
  }

  function expenseOf(v) {
    var s = 0;
    CASH_COLS.forEach(function (c) { if (c.flow === 'out') s += -Math.min(0, Number(v[c.key]) || 0); });
    return round2(s);
  }

  function homeModel() {
    var view = computeLoanView(loanPlanRecords());
    var gjj = view.gjj, sy = view.sy;
    var rows = cashRows();
    var ci = currentCashIndex(rows);
    var cur = rows[ci] || { d: '', net: 0, bal: 0, v: {} };
    var pG = gjj ? gjj.remainPrincipal : 0;
    var pS = sy ? sy.remainPrincipal : 0;
    var payG = gjj ? gjj.nextPay : 0;
    var payS = sy ? sy.nextPay : 0;
    var cand = [];
    if (gjj && gjj.nextDate) cand.push({ date: gjj.nextDate, total: gjj.nextPay, principal: gjj.nextPrincipal, interest: gjj.nextInterest, type: 'gjj' });
    if (sy && sy.nextDate) cand.push({ date: sy.nextDate, total: sy.nextPay, principal: sy.nextPrincipal, interest: sy.nextInterest, type: 'sy' });
    cand.sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    var income = incomeOf(cur.v);
    var expense = expenseOf(cur.v);
    var pay = round2((cand[0] ? cand[0].total : 0));
    var totalPay = round2(payG + payS);
    var remain = (gjj ? gjj.remain : 0) + (sy ? sy.remain : 0);
    var paid = (gjj ? gjj.paidCount : 0) + (sy ? sy.paidCount : 0);
    var periods = (gjj ? gjj.total : 0) + (sy ? sy.total : 0);
    return {
      gjj: gjj, sy: sy,
      pG: pG, pS: pS, total: round2(pG + pS),
      payG: payG, payS: payS, pay: pay, totalPay: totalPay,
      rows: rows, cur: cur, ci: ci,
      income: income, expense: expense,
      remain: remain, paid: paid, periods: periods,
      next: cand[0] || null,
      endDate: (gjj && gjj.endDate) || (sy && sy.endDate) || '',
      startDate: (gjj && gjj.startDate) || (sy && sy.startDate) || ''
    };
  }

  function donutSvg(a, b) {
    var r = 54, C = 2 * Math.PI * r;
    var tot = a + b;
    var la = tot > 0 ? (a / tot) * C : 0;
    return '<svg viewBox="0 0 148 148" aria-hidden="true">' +
      '<circle cx="74" cy="74" r="' + r + '" fill="none" stroke="#f5eae3" stroke-width="30"/>' +
      (tot > 0 ?
        '<circle cx="74" cy="74" r="' + r + '" fill="none" stroke="#e8664a" stroke-width="30" ' +
        'stroke-dasharray="' + la.toFixed(1) + ' ' + (C - la).toFixed(1) + '" transform="rotate(-90 74 74)"/>' +
        '<circle cx="74" cy="74" r="' + r + '" fill="none" stroke="#3f8f7f" stroke-width="30" ' +
        'stroke-dasharray="' + (C - la).toFixed(1) + ' ' + la.toFixed(1) + '" stroke-dashoffset="' + (-la).toFixed(1) + '" transform="rotate(-90 74 74)"/>'
        : '') +
      '</svg>';
  }

  function cashBarsSvg(rows) {
    var W = 600, H = 210, base = 110, pad = 8;
    var n = Math.max(1, rows.length);
    var slot = (W - pad * 2) / n;
    var bw = Math.max(5, Math.min(13, slot * 0.28));
    var maxV = 1;
    rows.forEach(function (r) { maxV = Math.max(maxV, incomeOf(r.v), expenseOf(r.v)); });
    var scale = 86 / maxV;
    var bars = '', line = '', dots = '', labels = '';
    rows.forEach(function (r, i) {
      var cx = pad + slot * i + slot / 2;
      var inc = incomeOf(r.v), out = expenseOf(r.v);
      var hi = Math.max(0, inc * scale), ho = Math.max(0, out * scale);
      if (hi > 0) bars += '<rect x="' + (cx - bw - 1.5).toFixed(1) + '" y="' + (base - hi).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + hi.toFixed(1) + '" rx="3" fill="#e8664a" opacity=".92"/>';
      if (ho > 0) bars += '<rect x="' + (cx + 1.5).toFixed(1) + '" y="' + base + '" width="' + bw.toFixed(1) + '" height="' + ho.toFixed(1) + '" rx="3" fill="#8fb8ab" opacity=".9"/>';
      var ny = base - r.net * scale;
      line += (i === 0 ? 'M' : 'L') + cx.toFixed(1) + ' ' + ny.toFixed(1) + ' ';
      dots += '<circle cx="' + cx.toFixed(1) + '" cy="' + ny.toFixed(1) + '" r="2.4" fill="#c98a3f"/>';
      labels += '<text x="' + cx.toFixed(1) + '" y="' + (H - 8) + '" text-anchor="middle" font-size="9.5" fill="#a89a8e">' + Number(r.d.slice(5, 7)) + '月</text>';
    });
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="未来 12 个月现金流">' +
      '<line x1="0" y1="' + base + '" x2="' + W + '" y2="' + base + '" stroke="#f0e2d9" stroke-width="1"/>' +
      bars +
      '<path d="' + line + '" fill="none" stroke="#c98a3f" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" opacity=".85"/>' +
      dots + labels + '</svg>';
  }

  function loanNextBlock(name, color, loan) {
    if (!loan) return '';
    if (!loan.nextDate) {
      return '<div class="np-grp"><div class="np-head"><i class="np-dot" style="background:' + color + '"></i>' + name +
        '<span class="np-tag ok">已结清</span></div><p class="np-done">没有待还期次</p></div>';
    }
    return '<div class="np-grp">' +
      '<div class="np-head"><i class="np-dot" style="background:' + color + '"></i>' + name +
      '<span class="np-tag">' + loan.nextDate.slice(5).replace('-', '/') + '</span></div>' +
      '<div class="np-amt">' + money(loan.nextPay) + '<small>元</small></div>' +
      '<div class="np-mini"><span>本金<b>' + money(loan.nextPrincipal) + '</b></span>' +
      '<span>利息<b>' + money(loan.nextInterest) + '</b></span></div>' +
      '<div class="np-when">还款日 ' + loan.nextDate + '</div>' +
      '</div>';
  }

  function renderHome() {
    var m = homeModel();

    var sub = m.periods
      ? '剩余本金 ' + money(m.total) + ' 元，还剩 ' + m.remain + ' 期（至 ' + (m.endDate || '—') + '）；当前现金余额 ' + money(m.cur.bal) + ' 元。'
      : '还没有贷款计划，先在「房贷利率试算」填参数或到「我的贷款」导入还款计划。';
    $('homeSub').textContent = sub;

    var tags = [];
    if (m.next) tags.push('<span class="hh-tag">下期还款 <b>' + m.next.date + '</b></span>');
    if (m.totalPay > 0) tags.push('<span class="hh-tag">月供合计 <b>' + money(m.totalPay) + '</b> 元</span>');
    if (m.totalPay > 0 && m.cur.bal > 0) tags.push('<span class="hh-tag">现金可覆盖 <b>' + Math.max(0, m.cur.bal / m.totalPay).toFixed(1) + '</b> 个月月供</span>');
    if (m.startDate) tags.push('<span class="hh-tag">计划 ' + m.startDate.slice(0, 4) + '—' + (m.endDate || '').slice(0, 4) + '</span>');
    $('homeTags').innerHTML = tags.join('');

    var kpi = [
      { hot: true, label: '剩余本金合计', val: money(m.total), unit: '元', sub: '公积金 ' + money(m.pG) + ' · 商贷 ' + money(m.pS), icon: '<path d="M3 9.5 12 3l9 6.5"/><path d="M5 10v9h14v-9"/>' },
      { label: '每月月供', val: money(m.totalPay), unit: '元', sub: '公积金 ' + money(m.payG) + ' · 商贷 ' + money(m.payS), icon: '<rect x="3" y="6" width="18" height="13" rx="2.5"/><path d="M3 10.5h18"/>' },
      { label: '当前现金余额', val: money(m.cur.bal), unit: '元', sub: m.cur.d ? '截至 ' + m.cur.d : '—', icon: '<path d="M4 6h16M4 12h10M4 18h13"/>' }
    ];
    $('homeKpis').innerHTML = kpi.map(function (k) {
      return '<div class="hk' + (k.hot ? ' hot' : '') + '">' +
        '<div class="hk-top"><span class="hk-ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">' + k.icon + '</svg></span>' + k.label + '</div>' +
        '<div class="hk-val">' + k.val + '<small>' + k.unit + '</small></div>' +
        '<div class="hk-sub">' + k.sub + '</div></div>';
    }).join('');

    var tot = m.total || 1;
    $('homeDonut').innerHTML = donutSvg(m.pG, m.pS) +
      '<div class="donut-center"><b>' + wan(m.total) + '</b><span>剩余本金</span></div>';

    var lg = [];
    lg.push('<div class="lg-row"><i class="lg-dot" style="background:#e8664a"></i>' +
      '<div class="lg-txt">公积金贷款<i>月供 ' + money(m.payG) + ' 元</i></div><b>' + money(m.pG) + '<br><span style="font-size:10px;color:#a19080">' + (m.pG / tot * 100).toFixed(0) + '%</span></b></div>');
    lg.push('<div class="lg-row"><i class="lg-dot" style="background:#3f8f7f"></i>' +
      '<div class="lg-txt">商业贷款<i>月供 ' + money(m.payS) + ' 元</i></div><b>' + money(m.pS) + '<br><span style="font-size:10px;color:#a19080">' + (m.pS / tot * 100).toFixed(0) + '%</span></b></div>');
    var paidP = round2((m.gjj ? m.gjj.paidPrincipal : 0) + (m.sy ? m.sy.paidPrincipal : 0));
    lg.push('<div class="lg-row"><i class="lg-dot" style="background:#efe0d6"></i>' +
      '<div class="lg-txt">已还本金<i>累计 ' + money(paidP) + ' 元</i></div><b>' + money(paidP) + '</b></div>');
    $('homeLegend').innerHTML = lg.join('');

    var done = m.periods ? m.paid / m.periods * 100 : 0;
    $('homeProgress').innerHTML =
      '<div class="rp-top"><span>已还 <b>' + m.paid + '</b> / ' + m.periods + ' 期</span><span>剩余 <b>' + m.remain + '</b> 期</span></div>' +
      '<div class="rp-bar"><i style="width:' + Math.max(0, Math.min(100, done)).toFixed(1) + '%"></i></div>' +
      '<div class="rp-top" style="margin:9px 0 0"><span>还款区间</span><span>' + (m.startDate || '—') + ' ~ ' + (m.endDate || '—') + '</span></div>';

    var next12 = m.rows.slice(m.ci, m.ci + 12);
    $('homeCashChart').innerHTML = next12.length ? cashBarsSvg(next12) : '<p class="doc-empty">暂无现金流数据</p>';

    var np = $('homeNext');
    var blocks = loanNextBlock('公积金贷款', '#e8664a', m.gjj) + loanNextBlock('商业贷款', '#3f8f7f', m.sy);
    if (blocks) {
      np.innerHTML = '<div class="np-two">' + blocks + '</div>' +
        '<p class="np-src">还款来源：' + (state.loanRecords.length ? '已导入的银行还款计划' : '当前试算方案（每月 20 日）') + '</p>';
    } else {
      np.innerHTML = '<p class="doc-empty">贷款已结清或还没有还款计划</p>';
    }

    var agenda = [], today = todayISO(), map = buildEventMap();
    Object.keys(map).sort().forEach(function (d) {
      if (d < today || agenda.length >= 5) return;
      map[d].forEach(function (e) { if (agenda.length < 5) agenda.push({ d: d, e: e }); });
    });
    $('homeAgenda').innerHTML = agenda.length ? agenda.map(function (x) {
      return '<div class="ag-item"><span class="ag-date">' + x.d.slice(5) + '</span>' +
        '<span class="ag-t">' + esc(x.e.text) + '</span>' +
        '<span class="ag-kind">' + ({ loan: '还款', cash: '记账', note: '待办', other: '其他' }[x.e.kind] || '待办') + '</span></div>';
    }).join('') : '<p class="doc-empty">近 30 天没有待办</p>';
  }

  /* ---------- 报表：按月收支 / 记账 / 导入 ---------- */

  // 记一笔分类直接由现金流字段派生，两边名称与收支类型完全一致
  var REP_IN_PRESETS = CASH_COLS.filter(function (c) { return c.flow === 'in'; }).map(function (c) { return c.name; });
  var REP_OUT_PRESETS = CASH_COLS.filter(function (c) { return c.flow === 'out'; }).map(function (c) { return c.name; });
  // 已去除的旧分类：历史记录并入「其他收入 / 其他支出」，报表金额不变
  var REP_REMOVED_IN = { '经营收入': 1, '房租收入': 1, '兼职': 1, '红包礼金': 1, '奖金': 1 };
  var REP_REMOVED_OUT = { '居住': 1, '娱乐': 1, '人情往来': 1, '餐饮': 1, '通讯': 1 };
  var REP_CUSTOM = '__custom__';
  var REP_MAX_IMPORT = 3000;
  var REP_MAX_ROWS = 8000;
  var REP_LIST_LIMIT = 10;

  function validISODate(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
    if (!m) return '';
    var y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
    if (y < 1970 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return '';
    var dt = new Date(y, mo - 1, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return '';
    return iso;
  }

  function parseRepDate(v) {
    if (typeof v === 'number') {
      if (v > 20000 && v < 80000) return validISODate(serialToISO(v));
      if (v >= 19000101 && v <= 21001231) v = String(Math.round(v));
    }
    var s = String(v == null ? '' : v).trim();
    if (/^\d{8}$/.test(s)) s = s.slice(0, 4) + '-' + s.slice(4, 6) + '-' + s.slice(6);
    var iso = toISODate(s);
    return iso ? validISODate(iso) : '';
  }

  function normRepType(v) {
    var s = String(v == null ? '' : v).trim().toLowerCase();
    if (!s) return '';
    if (/收入|收|入账|进账|流入|income|^(in|\+)$/.test(s)) return 'in';
    if (/支出|支|出账|流出|消费|expense|^(out|-)$/.test(s)) return 'out';
    return '';
  }

  function cleanEntries(list) {
    if (!Array.isArray(list)) return [];
    var out = [];
    var seen = {};
    list.forEach(function (e) {
      if (!e || typeof e !== 'object') return;
      var date = parseRepDate(e.date);
      if (!date) return;
      var amount = round2(Math.abs(Number(e.amount) || 0));
      if (!(amount > 0) || amount > 999999999) return;
      var type = normRepType(e.type) || 'out';
      var category = String(e.category == null ? '' : e.category).replace(/\s+/g, ' ').trim().slice(0, 20) || (type === 'in' ? '其他收入' : '其他支出');
      if (type === 'in' && REP_REMOVED_IN[category]) category = '其他收入';
      else if (type === 'out' && REP_REMOVED_OUT[category]) category = '其他支出';
      var note = String(e.note == null ? '' : e.note).replace(/\s+/g, ' ').trim().slice(0, 80);
      var id = e.id && /^[A-Za-z0-9-]{4,24}$/.test(e.id) && !seen[e.id] ? e.id : uid();
      seen[id] = 1;
      var rec = { id: id, date: date, type: type, category: category, amount: amount, note: note };
      // 已写入「我的现金流」的记录：编辑 / 删除时按差额回冲，并避免开启现金流同步后重复统计
      if (e.cashApplied === true || e.cashApplied === 1) rec.cashApplied = true;
      out.push(rec);
    });
    if (out.length > REP_MAX_ROWS) out = out.slice(out.length - REP_MAX_ROWS);
    return out;
  }

  function repEntriesRef() {
    if (!state.report || typeof state.report !== 'object') state.report = { entries: [], cashSync: false };
    if (!Array.isArray(state.report.entries)) state.report.entries = [];
    return state.report.entries;
  }

  function repCashSyncOn() {
    return !!(state.report && state.report.cashSync);
  }

  // 现金流字段与报表「记一笔」分类互通：按分类名直接定位字段；自定义分类计入「其他收入 / 其他支出」
  var REP_CASH_ALIAS = {
    '出差补贴': 'subsidy', '理财收益': 'invest', '还房贷': 'mortgage', '社保开支': 'social',
    '车险': 'carIns', '子女花费': 'child', '交通出行': 'transport'
  };
  var REP_MASK = '●●●●●●';

  // 工资、年终奖属于敏感分类，未解锁时金额隐藏为圆点
  function repIsSecretCat(cat) {
    return /工资|年终/.test(String(cat || ''));
  }

  function repMasked(e) {
    return !cashUnlocked && repIsSecretCat(e && e.category);
  }

  function repCashKeyOf(type, category) {
    var t = type === 'in' ? 'in' : 'out';
    var cat = String(category == null ? '' : category).trim();
    var i;
    for (i = 0; i < CASH_COLS.length; i++) {
      if (CASH_COLS[i].flow === t && CASH_COLS[i].name === cat) return CASH_COLS[i].key;
    }
    var aliasKey = REP_CASH_ALIAS[cat];
    if (aliasKey) {
      var ac = cashCol(aliasKey);
      if (ac && ac.flow === t) return ac.key;
    }
    return t === 'in' ? 'otherIn' : 'otherOut';
  }

  function repCashMonthOf(date) {
    var mk = String(date || '').slice(0, 7);
    var months = state.cash && state.cash.months || [];
    for (var i = 0; i < months.length; i++) {
      if (months[i].d.slice(0, 7) === mk) return months[i];
    }
    return null;
  }

  // dir=1 写入 / dir=-1 回冲；返回是否命中现金流台账月份
  function repCashApply(entry, dir) {
    if (!entry) return false;
    var month = repCashMonthOf(entry.date);
    if (!month) return false;
    var key = repCashKeyOf(entry.type, entry.category);
    var col = cashCol(key);
    if (!col) return false;
    var amt = round2(Math.abs(Number(entry.amount) || 0));
    if (!(amt > 0)) return false;
    var delta = col.flow === 'out' ? -amt : amt;
    if (dir < 0) delta = -delta;
    month.v[key] = round2((Number(month.v[key]) || 0) + delta);
    return true;
  }

  // 已由报表写入现金流的金额（按 月份|字段 汇总，符号与现金流台账一致）
  function repCashContribMap() {
    var map = {};
    if (!state.report || !Array.isArray(state.report.entries)) return map;
    state.report.entries.forEach(function (e) {
      if (!e || !e.cashApplied) return;
      var col = cashCol(repCashKeyOf(e.type, e.category));
      if (!col) return;
      var amt = round2(Math.abs(Number(e.amount) || 0));
      if (!(amt > 0)) return;
      var k = String(e.date || '').slice(0, 7) + '|' + col.key;
      map[k] = round2((map[k] || 0) + (col.flow === 'out' ? -amt : amt));
    });
    return map;
  }

  // 开启同步后按现金流逐月实时派生（已含报表记账的字段先扣回，避免重复统计）
  function repCashEntries() {
    if (!repCashSyncOn()) return [];
    var rows = cashRows();
    var applied = repCashContribMap();
    var out = [];
    rows.forEach(function (r) {
      var mr = r.d.slice(0, 7);
      CASH_COLS.forEach(function (col) {
        var raw = round2((Number(r.v[col.key]) || 0) - (applied[mr + '|' + col.key] || 0));
        if (!raw) return;
        var type = col.flow === 'out' ? 'out' : 'in';
        var flip = col.flow === 'out' ? raw > 0 : raw < 0;
        if (flip) type = type === 'out' ? 'in' : 'out';
        var amt = round2(Math.abs(raw));
        if (!(amt > 0)) return;
        out.push({
          id: 'cash-' + mr + '-' + col.key + (flip ? '-adj' : ''),
          date: r.d,
          type: type,
          category: col.name,
          amount: amt,
          note: '',
          src: 'cash'
        });
      });
    });
    return out;
  }

  function repAllEntries() {
    return repEntriesRef().concat(repCashEntries());
  }

  function shiftMonthKey(mk, delta) {
    var y = Number(String(mk).slice(0, 4)) || new Date().getFullYear();
    var m = (Number(String(mk).slice(5, 7)) || 1) - 1 + delta;
    y += Math.floor(m / 12);
    m = ((m % 12) + 12) % 12;
    return y + '-' + pad2(m + 1);
  }

  function repMonthData(mk) {
    var list = [], inc = 0, out = 0, incN = 0, outN = 0;
    repAllEntries().forEach(function (e) {
      if (e.date.slice(0, 7) !== mk) return;
      list.push(e);
      if (e.type === 'in') { inc += e.amount; incN++; }
      else { out += e.amount; outN++; }
    });
    list.sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
    return { list: list, inc: round2(inc), out: round2(out), net: round2(inc - out), incN: incN, outN: outN, count: list.length };
  }

  // hideSecret=true 时排除工资 / 年终奖（未解锁状态下不参与趋势图，避免泄露金额）
  function repYearData(year, hideSecret) {
    var months = [];
    var i;
    for (i = 1; i <= 12; i++) months.push({ mk: year + '-' + pad2(i), inc: 0, out: 0 });
    var ys = String(year);
    repAllEntries().forEach(function (e) {
      if (e.date.slice(0, 4) !== ys) return;
      if (hideSecret && repIsSecretCat(e.category)) return;
      var idx = Number(e.date.slice(5, 7)) - 1;
      if (idx < 0 || idx > 11) return;
      if (e.type === 'in') months[idx].inc += e.amount;
      else months[idx].out += e.amount;
    });
    months.forEach(function (m) { m.inc = round2(m.inc); m.out = round2(m.out); });
    return months;
  }

  function repTrendSvg(year, months, activeMk, compact) {
    var W = compact ? 360 : 720;
    var H = compact ? 186 : 214;
    var L = compact ? 5 : 8, R = compact ? 5 : 8;
    var T = compact ? 12 : 18, base = compact ? 154 : 168, chartH = compact ? 142 : 144;
    var maxV = 0;
    months.forEach(function (m) { maxV = Math.max(maxV, m.inc, m.out); });
    var top = niceMax(maxV || 100);
    var slot = (W - L - R) / 12;
    var bw = compact ? Math.max(5, Math.min(10, slot * 0.26)) : Math.max(7, Math.min(18, slot * 0.3));
    var grid = '', bars = '', labels = '', hit = '';
    var i;
    for (i = 0; i <= 4; i++) {
      var gy = T + chartH - chartH * i / 4;
      grid += '<line x1="' + L + '" y1="' + gy.toFixed(1) + '" x2="' + (W - R) + '" y2="' + gy.toFixed(1) + '" stroke="' + (i === 0 ? '#ead9cf' : '#f4e9e1') + '" stroke-width="1"' + (i ? ' stroke-dasharray="3 5"' : '') + '/>';
      if (!compact && i > 0) {
        var gv = top * i / 4;
        var gt = gv >= 10000 ? ((gv / 10000).toFixed(gv >= 100000 ? 0 : 1) + '万') : String(Math.round(gv));
        grid += '<text x="' + (L + 3) + '" y="' + (gy - 4).toFixed(1) + '" font-size="9.5" fill="#b4a397">' + gt + '</text>';
      }
    }
    months.forEach(function (m, idx) {
      var x = L + slot * idx;
      var cx = x + slot / 2;
      var active = m.mk === activeMk;
      if (active) {
        bars += '<rect x="' + (x + (compact ? 1 : 2)).toFixed(1) + '" y="' + (T - 4) + '" width="' + (slot - (compact ? 2 : 4)).toFixed(1) + '" height="' + (chartH + 8) + '" rx="8" fill="rgba(232,102,74,.09)"/>';
      }
      var hi = top > 0 ? m.inc / top * chartH : 0;
      var ho = top > 0 ? m.out / top * chartH : 0;
      if (hi > 0) bars += '<rect x="' + (cx - bw - 1.2).toFixed(1) + '" y="' + (base - hi).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + Math.max(1, hi).toFixed(1) + '" rx="3" fill="#e8664a" opacity=".9"/>';
      if (ho > 0) bars += '<rect x="' + (cx + 1.2).toFixed(1) + '" y="' + (base - ho).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + Math.max(1, ho).toFixed(1) + '" rx="3" fill="#7fb3a4" opacity=".92"/>';
      labels += '<text x="' + cx.toFixed(1) + '" y="' + (H - 8) + '" text-anchor="middle" font-size="10.5" font-weight="' + (active ? '700' : '500') + '" fill="' + (active ? '#c3412a' : '#a89a8e') + '">' + (idx + 1) + '月</text>';
      hit += '<rect x="' + x.toFixed(1) + '" y="' + T + '" width="' + slot.toFixed(1) + '" height="' + (H - T - 2) + '" fill="transparent" data-rep-month="' + m.mk + '"><title>' + (idx + 1) + '月 收入 ' + money(m.inc, 2) + ' 元 / 支出 ' + money(m.out, 2) + ' 元</title></rect>';
    });
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + year + ' 年按月收支">' + grid + bars + labels + hit + '</svg>';
  }

  function repCatAgg(list, type) {
    var map = {}, total = 0;
    list.forEach(function (e) {
      if (e.type !== type) return;
      map[e.category] = (map[e.category] || 0) + e.amount;
      total += e.amount;
    });
    var rows = Object.keys(map).map(function (k) {
      return { cat: k, sum: round2(map[k]), pct: total > 0 ? map[k] / total * 100 : 0 };
    }).sort(function (a, b) { return b.sum - a.sum; });
    return { rows: rows, total: round2(total) };
  }

  function repCatBlock(title, agg, cls) {
    var bars = agg.rows.slice(0, 8).map(function (r) {
      var lock = !cashUnlocked && repIsSecretCat(r.cat);
      return '<div class="rep-cat' + (lock ? ' locked' : '') + '">' +
        '<div class="rc-top"><span>' + esc(r.cat) + '</span><b>' + (lock ? REP_MASK : money(r.sum, 2)) + '</b></div>' +
        '<div class="rc-bot"><div class="rc-bar' + (lock ? ' mask' : '') + '"><i style="width:' + (lock ? 100 : Math.max(3, Math.min(100, r.pct))).toFixed(1) + '%"></i></div><em>' + (lock ? '已隐藏' : r.pct.toFixed(1) + '%') + '</em></div>' +
        '</div>';
    }).join('');
    var more = agg.rows.length > 8 ? '<p class="rep-more">另有 ' + (agg.rows.length - 8) + ' 个分类未展开</p>' : '';
    return '<div class="rep-cat-block ' + cls + '">' +
      '<div class="rep-cat-head"><b><i></i>' + title + '</b><span>合计 ' + money(agg.total, 2) + ' 元</span></div>' +
      '<div class="rep-cat-rows">' + bars + '</div>' + more + '</div>';
  }

  /* ---- 报表图表：分类占比环形图 / 月度结余走势折线图 ---- */
  var REP_PIE_COLORS = ['#e8664a', '#f2a07b', '#c98a3f', '#e2b45c', '#7fb3a4', '#4f9d86', '#8f8fc4', '#c98aa8'];

  function repPieSvg(rows, total) {
    var r = 58, C = 2 * Math.PI * r;
    var html = '<svg viewBox="0 0 160 160" role="img" aria-label="分类占比">' +
      '<circle cx="80" cy="80" r="' + r + '" fill="none" stroke="#f5eae3" stroke-width="24"/>';
    var acc = 0;
    rows.forEach(function (row) {
      if (!(row.sum > 0) || !(total > 0)) return;
      var len = C * (row.sum / total);
      if (len < 0.4) return;
      html += '<circle cx="80" cy="80" r="' + r + '" fill="none" stroke="' + row.color + '" stroke-width="24"' +
        ' stroke-dasharray="' + len.toFixed(2) + ' ' + (C - len).toFixed(2) + '"' +
        ' stroke-dashoffset="' + (-acc).toFixed(2) + '" transform="rotate(-90 80 80)">' +
        '<title>' + esc(row.cat) + ' ' + money(row.sum, 2) + ' 元（' + row.pct.toFixed(1) + '%）</title></circle>';
      acc += len;
    });
    return html + '</svg>';
  }

  function repPieData(list, type) {
    var agg = repCatAgg(list, type);
    var hidden = [], rows = [];
    agg.rows.forEach(function (r) {
      if (!cashUnlocked && repIsSecretCat(r.cat)) { hidden.push(r); return; }
      rows.push({ cat: r.cat, sum: r.sum, pct: agg.total > 0 ? r.sum / agg.total * 100 : 0 });
    });
    var top = rows.slice(0, 6);
    if (rows.length > 6) {
      var rest = 0;
      rows.slice(6).forEach(function (r) { rest += r.sum; });
      top.push({ cat: '其他分类', sum: round2(rest), pct: agg.total > 0 ? rest / agg.total * 100 : 0 });
    }
    top.forEach(function (r, i) { r.color = REP_PIE_COLORS[i % REP_PIE_COLORS.length]; });
    return { rows: top, hidden: hidden, total: agg.total };
  }

  function repNetLineSvg(year, months, activeMk, compact) {
    var W = compact ? 360 : 720;
    var H = compact ? 174 : 194;
    var L = compact ? 8 : 14, R = compact ? 8 : 14, T = compact ? 14 : 18, baseH = compact ? 130 : 144;
    var vals = months.map(function (m) { return round2(m.inc - m.out); });
    var maxAbs = 0;
    vals.forEach(function (v) { maxAbs = Math.max(maxAbs, Math.abs(v)); });
    var top = niceMax(maxAbs || 100);
    var midY = T + baseH / 2;
    var slot = (W - L - R) / 12;
    var pts = vals.map(function (v, i) {
      return { x: L + slot * i + slot / 2, y: midY - (v / top) * (baseH / 2), v: v, i: i };
    });
    var fmtTop = function (v) {
      return v >= 10000 ? ((v / 10000).toFixed(v >= 100000 ? 0 : 1) + '万') : String(Math.round(v));
    };
    var grid = '';
    [0, 1, 2].forEach(function (k) {
      var y = T + baseH * (k / 2);
      grid += '<line x1="' + L + '" y1="' + y.toFixed(1) + '" x2="' + (W - R) + '" y2="' + y.toFixed(1) + '" stroke="' + (k === 1 ? '#e6d3c4' : '#f4e9e1') + '" stroke-width="1"' + (k === 1 ? '' : ' stroke-dasharray="3 5"') + '/>';
      if (!compact && k !== 1) {
        grid += '<text x="' + (L + 3) + '" y="' + (y + (k === 0 ? 11 : -4)).toFixed(1) + '" font-size="9.5" fill="#b4a397">' + (k === 0 ? '+' : '-') + fmtTop(top) + '</text>';
      }
    });
    var line = pts.map(function (p, i) { return (i === 0 ? 'M' : 'L') + p.x.toFixed(1) + ' ' + p.y.toFixed(1); }).join(' ');
    var area = 'M' + pts[0].x.toFixed(1) + ' ' + midY.toFixed(1) + ' ' +
      pts.map(function (p) { return 'L' + p.x.toFixed(1) + ' ' + p.y.toFixed(1); }).join(' ') +
      ' L' + pts[11].x.toFixed(1) + ' ' + midY.toFixed(1) + ' Z';
    var dots = '', labels = '', hits = '', activeMark = '';
    var activePt = null;
    pts.forEach(function (p) {
      var active = months[p.i].mk === activeMk;
      if (active) activePt = p;
      var col = p.v >= 0 ? '#e8664a' : '#4f9d86';
      dots += '<circle cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) + '" r="' + (active ? 4 : 2.4) + '" fill="' + col + '"' + (active ? ' stroke="#fff" stroke-width="1.6"' : '') + '/>';
      labels += '<text x="' + p.x.toFixed(1) + '" y="' + (H - 7) + '" text-anchor="middle" font-size="' + (compact ? 9.5 : 10.5) + '" font-weight="' + (active ? '700' : '500') + '" fill="' + (active ? '#c3412a' : '#a89a8e') + '">' + (p.i + 1) + '月</text>';
      hits += '<rect x="' + (L + slot * p.i).toFixed(1) + '" y="' + (T - 4) + '" width="' + slot.toFixed(1) + '" height="' + (H - T) + '" fill="transparent" data-rep-month="' + months[p.i].mk + '"><title>' + (p.i + 1) + '月 结余 ' + money(p.v, 2) + ' 元</title></rect>';
    });
    if (activePt) {
      activeMark = '<line x1="' + activePt.x.toFixed(1) + '" y1="' + T + '" x2="' + activePt.x.toFixed(1) + '" y2="' + (T + baseH) + '" stroke="#f0c7b5" stroke-width="1" stroke-dasharray="3 4"/>';
    }
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + year + ' 年月度结余走势">' +
      '<defs>' +
      '<linearGradient id="repNetGradPos" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#e8664a" stop-opacity=".22"/><stop offset="100%" stop-color="#e8664a" stop-opacity="0"/></linearGradient>' +
      '<linearGradient id="repNetGradNeg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#4f9d86" stop-opacity="0"/><stop offset="100%" stop-color="#4f9d86" stop-opacity=".22"/></linearGradient>' +
      '<clipPath id="repNetClipPos"><rect x="0" y="' + T + '" width="' + W + '" height="' + (midY - T).toFixed(1) + '"/></clipPath>' +
      '<clipPath id="repNetClipNeg"><rect x="0" y="' + midY.toFixed(1) + '" width="' + W + '" height="' + (T + baseH - midY).toFixed(1) + '"/></clipPath>' +
      '</defs>' +
      grid + activeMark +
      '<path d="' + area + '" fill="url(#repNetGradPos)" clip-path="url(#repNetClipPos)"/>' +
      '<path d="' + area + '" fill="url(#repNetGradNeg)" clip-path="url(#repNetClipNeg)"/>' +
      '<path d="' + line + '" fill="none" stroke="#c98a3f" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>' +
      dots + labels + hits + '</svg>';
  }

  var REP_WEEKDAY = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

  function setRepKpi(id, text) {
    var el = $(id);
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('long', text.length >= 11);
    el.classList.toggle('masked', text === REP_MASK);
  }

  function renderReport() {
    var label = $('repMonthLabel');
    if (!label) return;
    var mk = repCursor;
    var year = Number(mk.slice(0, 4));
    var month = Number(mk.slice(5, 7));
    var all = repAllEntries();
    var data = repMonthData(mk);
    var mobile = isMobileUI();
    var locked = !cashUnlocked;
    if (mk !== repListShownMk) { repListShownMk = mk; repListExpanded = false; }

    $('repMonthLabel').textContent = year + '年' + month + '月';
    $('repMonthSub').textContent = data.count
      ? ('共 ' + data.count + ' 笔 · 收入 ' + data.incN + ' 笔 · 支出 ' + data.outN + ' 笔')
      : '本月还没有记录';
    // 未解锁且本月含工资 / 年终奖：本月收入与本月结余（收入 − 支出）均以圆点隐藏
    var hideMonth = locked && data.list.some(function (e) { return repIsSecretCat(e.category); });
    setRepKpi('repIn', hideMonth ? REP_MASK : money(data.inc, 2));
    setRepKpi('repOut', money(data.out, 2));
    setRepKpi('repNet', hideMonth ? REP_MASK : ((data.net > 0 ? '+' : '') + money(data.net, 2)));
    $('repInSub').textContent = data.incN + ' 笔收入' + (hideMonth ? ' · 已隐藏' : '');
    $('repOutSub').textContent = data.outN + ' 笔支出';
    var netSub = $('repNetCard').querySelector('i');
    if (netSub) netSub.textContent = hideMonth ? '含隐藏项' : '收入 − 支出';
    $('repNetCard').classList.toggle('neg', !hideMonth && data.net < 0);

    // 现金流同步条与金额锁
    var syncOn = repCashSyncOn();
    if ($('repCashSync')) $('repCashSync').checked = syncOn;
    if ($('repLockLabel')) $('repLockLabel').textContent = locked ? '解锁金额' : '锁定金额';
    if ($('repSyncNote')) {
      var cashCount = syncOn ? repCashEntries().length : 0;
      $('repSyncNote').textContent = syncOn
        ? ('已汇总「我的现金流」' + cashCount + ' 项收支，修改现金流后自动更新；记一笔按月份实时写入现金流；工资 / 年终奖' + (locked ? '已隐藏' : '已显示'))
        : ('勾选后自动汇总「我的现金流」每月收支；记一笔也会实时写入对应月份现金流；工资 / 年终奖' + (locked ? '默认隐藏，可设密码保护' : '当前已显示'));
    }

    var yInc = 0, yOut = 0, yCount = 0;
    var ys = String(year);
    all.forEach(function (e) {
      if (e.date.slice(0, 4) !== ys) return;
      yCount++;
      if (e.type === 'in') yInc += e.amount; else yOut += e.amount;
    });
    yInc = round2(yInc); yOut = round2(yOut);
    var hideYear = locked && all.some(function (e) { return e.date.slice(0, 4) === ys && repIsSecretCat(e.category); });
    $('repYearSum').textContent = hideYear
      ? (year + ' 年累计：收入 ' + REP_MASK + ' 元 · 支出 ' + money(yOut, 2) + ' 元 · 结余 ' + REP_MASK +
        ' 元（共 ' + yCount + ' 笔 · 工资/年终奖已隐藏）')
      : (year + ' 年累计：收入 ' + money(yInc, 2) + ' 元 · 支出 ' + money(yOut, 2) +
        ' 元 · 结余 ' + money(yInc - yOut, 2) + ' 元（共 ' + yCount + ' 笔）');

    // 未解锁时趋势图 / 结余走势不计入工资、年终奖，避免通过柱高与提示泄露金额
    var months = repYearData(year, locked);
    $('repTrendTitle').textContent = year + ' 年按月趋势';
    $('repChart').innerHTML = repTrendSvg(year, months, mk, mobile);
    $('repMonths').innerHTML = months.map(function (m) {
      var has = m.inc > 0 || m.out > 0;
      return '<button type="button" class="rep-m' + (m.mk === mk ? ' on' : '') + '" data-rep-month="' + m.mk + '" aria-pressed="' + (m.mk === mk ? 'true' : 'false') + '">' + Number(m.mk.slice(5, 7)) + '月' + (has ? '<i></i>' : '') + '</button>';
    }).join('');

    // 月度结余走势折线图
    $('repNetTitle').textContent = year + ' 年月度结余走势';
    $('repNetChart').innerHTML = repNetLineSvg(year, months, mk, mobile);
    var negM = 0;
    months.forEach(function (m) { if (round2(m.inc - m.out) < 0) negM++; });
    $('repNetNote').textContent = '圆点为每月结余（收入 − 支出）：正值为红、负值为绿' +
      (negM ? '；' + year + ' 年有 ' + negM + ' 个月为负结余' : '；' + year + ' 年每月结余均为正或零') +
      (hideYear ? '。工资 / 年终奖金额已隐藏，未计入上方趋势图与结余走势，解锁后显示。' : '。');

    // 分类占比环形图
    var pie = repPieData(data.list, repPieType);
    document.querySelectorAll('#repPieType [data-rep-pie]').forEach(function (b) {
      var on = b.getAttribute('data-rep-pie') === repPieType;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    if (!pie.rows.length) {
      $('repPie').innerHTML = '<div class="rep-pie-empty">' + (repPieType === 'out' ? '本月暂无支出分类' : '本月暂无收入分类') +
        (pie.hidden.length ? '<br>工资 / 年终奖已隐藏' : '') + '</div>';
      $('repPieLegend').innerHTML = pie.hidden.length
        ? '<div class="rp-leg is-lock"><i class="lk"></i><span>工资 / 年终奖</span><b>' + REP_MASK + '</b><em>已隐藏</em></div>'
        : '';
      $('repPieNote').textContent = pie.hidden.length
        ? '工资 / 年终奖金额已隐藏，解锁后计入分类占比。'
        : '记一笔后自动生成分类占比图。';
    } else {
      $('repPie').innerHTML = repPieSvg(pie.rows, pie.total) +
        '<div class="donut-center rep-pie-center"><b>' + wan(pie.total) + '</b><span>' + (repPieType === 'out' ? '本月支出 · 元' : '本月收入 · 元') + '</span></div>';
      $('repPieLegend').innerHTML = pie.rows.map(function (r) {
        return '<div class="rp-leg"><i style="background:' + r.color + '"></i><span>' + esc(r.cat) + '</span><b>' + money(r.sum, 2) + '</b><em>' + r.pct.toFixed(1) + '%</em></div>';
      }).join('') + (pie.hidden.length
        ? '<div class="rp-leg is-lock"><i class="lk"></i><span>工资 / 年终奖</span><b>' + REP_MASK + '</b><em>已隐藏</em></div>' : '');
      $('repPieNote').textContent = pie.hidden.length
        ? ('工资 / 年终奖已隐藏，未计入上方占比；' + (locked ? '点「解锁金额」输入密码后显示。' : ''))
        : ('按' + (repPieType === 'out' ? '支出' : '收入') + '分类金额占比，最多展示前 6 项，其余合并为「其他分类」。');
    }

    if (!data.list.length) {
      $('repCats').innerHTML = '<p class="rep-empty">本月还没有分类数据，记一笔后自动汇总</p>';
      $('repCatHint').textContent = '—';
      $('repListHint').textContent = '0 笔';
      $('repList').className = 'rep-list';
      $('repList').innerHTML = '<div class="rep-empty-wrap"><p class="rep-empty">' + year + '年' + month + '月还没有收支记录</p>' +
        '<button class="btn primary small" type="button" id="repEmptyAdd">记一笔</button></div>';
      return;
    }

    var outAgg = repCatAgg(data.list, 'out');
    var incAgg = repCatAgg(data.list, 'in');
    var cats = '';
    if (outAgg.rows.length) cats += repCatBlock('支出分类', outAgg, 'out');
    if (incAgg.rows.length) cats += repCatBlock('收入分类', incAgg, 'in');
    $('repCats').innerHTML = cats;
    $('repCatHint').textContent = '按金额排序 · 单位元';
    $('repListHint').textContent = data.count + ' 笔';

    // 明细默认只显示前 10 笔，其余由 CSS 收起，避免长列表把左列拉出大片空白
    var collapsed = !repListExpanded && data.list.length > REP_LIST_LIMIT;
    $('repList').className = 'rep-list' + (collapsed ? ' is-collapsed' : '');
    $('repList').innerHTML = data.list.map(function (e) {
      var dt = parseDate(e.date);
      var masked = repMasked(e);
      var fromCash = e.src === 'cash';
      var acts = fromCash
        ? '<span class="rep-from" title="来自我的现金流，修改请到「我的现金流」">现金流</span>'
        : '<div class="rep-acts"><button type="button" data-rep-edit="' + e.id + '">编辑</button><button type="button" data-rep-del="' + e.id + '">删除</button></div>';
      return '<div class="rep-item' + (e.type === 'in' ? ' is-in' : '') + (masked ? ' is-locked' : '') + '">' +
        '<div class="rep-date"><b>' + e.date.slice(8, 10) + '</b><span>' + Number(e.date.slice(5, 7)) + '月 ' + REP_WEEKDAY[dt.getDay()] + '</span></div>' +
        '<div class="rep-main"><div class="rep-cat-name"><i class="rep-dot"></i>' + esc(e.category) + '</div>' +
        (e.note ? '<div class="rep-note">' + esc(e.note) + '</div>' : '') + '</div>' +
        '<div class="rep-right"><b class="rep-amt ' + e.type + (masked ? ' masked' : '') + '">' + (masked ? REP_MASK : ((e.type === 'in' ? '+' : '-') + money(e.amount, 2))) + '</b>' +
        acts + '</div>' +
        '</div>';
    }).join('') + (data.list.length > REP_LIST_LIMIT
      ? '<button type="button" class="rep-list-more" id="repListMore" data-rep-more aria-controls="repList" aria-expanded="' + (collapsed ? 'false' : 'true') + '">' +
        '<span class="rep-more-txt">' + (collapsed ? '展开全部 ' + data.list.length + ' 笔' : '收起明细，只看前 ' + REP_LIST_LIMIT + ' 笔') + '</span></button>'
      : '');
  }

  // 明细折叠/展开：局部切换（不重绘整页），配条目入场、按钮箭头/按压、toast 与轻震动反馈
  function toggleRepListMore() {
    var list = $('repList');
    var btn = $('repListMore');
    if (!list || !btn) return;
    var total = list.querySelectorAll('.rep-item').length;
    var expand = !repListExpanded;
    repListExpanded = expand;
    var txt = btn.querySelector('.rep-more-txt');
    if (expand) {
      list.classList.remove('is-collapsed');
      // 重新触发第 11 笔起的入场动画
      list.classList.remove('is-revealing');
      void list.offsetWidth;
      list.classList.add('is-revealing');
      clearTimeout(repRevealTimer);
      repRevealTimer = setTimeout(function () { list.classList.remove('is-revealing'); }, 620);
      if (txt) txt.textContent = '收起明细，只看前 ' + REP_LIST_LIMIT + ' 笔';
      btn.setAttribute('aria-expanded', 'true');
      toast('已展开全部 ' + total + ' 笔明细');
    } else {
      list.classList.remove('is-revealing');
      list.classList.add('is-collapsed');
      if (txt) txt.textContent = '展开全部 ' + total + ' 笔';
      btn.setAttribute('aria-expanded', 'false');
      // 收起后列表变短，把按钮带回视口中央（手机避开底栏与 toast），避免页面停在半空看不到变化
      var narrow = window.matchMedia && window.matchMedia('(max-width:1080px)').matches;
      try { btn.scrollIntoView({ behavior: 'smooth', block: narrow ? 'center' : 'nearest' }); }
      catch (e) { try { btn.scrollIntoView(false); } catch (e2) {} }
      btn.classList.remove('is-flash');
      void btn.offsetWidth;
      btn.classList.add('is-flash');
      toast('已收起，仅显示前 ' + REP_LIST_LIMIT + ' 笔', false, 'rep-toast');
    }
    try { if (navigator.vibrate) navigator.vibrate(8); } catch (e) {}
  }

  function fillRepCatOptions(type, currentCat) {
    var sel = $('repCat');
    if (!sel) return;
    var list = (type === 'in' ? REP_IN_PRESETS : REP_OUT_PRESETS).slice();
    var custom = !!(currentCat && list.indexOf(currentCat) < 0);
    sel.innerHTML = list.map(function (c) { return '<option value="' + esc(c) + '">' + esc(c) + '</option>'; }).join('') +
      '<option value="' + REP_CUSTOM + '">自定义分类…</option>';
    if (custom) {
      sel.value = REP_CUSTOM;
      $('repCatCustom').value = currentCat;
    } else {
      sel.value = currentCat && list.indexOf(currentCat) >= 0 ? currentCat : list[0];
      $('repCatCustom').value = '';
    }
    $('repCatCustomWrap').hidden = !custom;
  }

  function setRepFormType(type, cat) {
    repFormType = type === 'in' ? 'in' : 'out';
    document.querySelectorAll('#repType [data-rep-type]').forEach(function (b) {
      var on = b.getAttribute('data-rep-type') === repFormType;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    fillRepCatOptions(repFormType, cat);
    updateRepCashHint();
  }

  function openRepModal(id) {
    var item = id ? repEntriesRef().filter(function (e) { return e.id === id; })[0] : null;
    repEditingId = item ? item.id : '';
    $('repModalTitle').textContent = item ? '编辑记录' : '记一笔';
    $('repModalDesc').textContent = item ? '修改后会自动更新按月汇总与对应月份现金流' : '记录一笔收入或支出，保存后自动按月汇总并同步到当月现金流';
    $('repErr').textContent = '';
    $('repDate').value = item ? item.date : (repCursor === todayISO().slice(0, 7) ? todayISO() : repCursor + '-01');
    $('repAmount').value = item ? String(item.amount) : '';
    $('repNote').value = item ? item.note : '';
    setRepFormType(item ? item.type : 'out', item ? item.category : '');
    updateRepCashHint();
    $('repModal').hidden = false;
    setTimeout(function () { try { $('repAmount').focus(); } catch (e) { /* 忽略 */ } }, 40);
  }

  function updateRepCashHint() {
    var el = $('repCashHint');
    if (!el) return;
    var date = parseRepDate($('repDate') ? $('repDate').value : '');
    if (!date) {
      el.textContent = '选择日期后会同步写入对应月份的「我的现金流」';
      el.className = 'rep-cash-hint';
      return;
    }
    var catSel = $('repCat') ? $('repCat').value : '';
    var custom = catSel === REP_CUSTOM;
    var cat = custom ? ($('repCatCustom') ? $('repCatCustom').value.trim() : '') : catSel;
    var key = repCashKeyOf(repFormType, cat);
    var col = cashCol(key);
    var target = col ? col.name : (repFormType === 'in' ? '其他收入' : '其他支出');
    if (!repCashMonthOf(date)) {
      el.textContent = '该月份不在现金流台账区间（' + CASH_START.slice(0, 7) + ' 至 ' + CASH_END.slice(0, 7) + '），仅记入报表，不写入现金流';
      el.className = 'rep-cash-hint warn';
      return;
    }
    var mLabel = date.slice(0, 4) + '年' + Number(date.slice(5, 7)) + '月';
    el.textContent = '保存后同步写入「我的现金流」' + mLabel + '「' + target + '」' +
      (custom ? '（自定义分类计入' + target + '）' : '') +
      (repEditingId ? '（按修改差额更新）' : '');
    el.className = 'rep-cash-hint';
  }

  function closeRepModal() {
    $('repModal').hidden = true;
    repEditingId = '';
  }

  function repKeepMaxEntries(arr) {
    if (arr.length <= REP_MAX_ROWS) return arr;
    arr.slice(REP_MAX_ROWS).forEach(function (e) {
      if (e && e.cashApplied) repCashApply(e, -1);
    });
    return arr.slice(0, REP_MAX_ROWS);
  }

  function saveRepEntry() {
    var date = parseRepDate($('repDate').value);
    var amount = round2(Number(String($('repAmount').value || '').replace(/[,，\s]/g, '')));
    var type = repFormType === 'in' ? 'in' : 'out';
    var catSel = $('repCat').value;
    var category = (catSel === REP_CUSTOM ? $('repCatCustom').value : catSel).replace(/\s+/g, ' ').trim();
    var note = $('repNote').value.replace(/\s+/g, ' ').trim();
    var err = '';
    if (!date) err = '请选择正确的日期';
    else if (!isFinite(amount) || !(amount > 0)) err = '请输入大于 0 的金额';
    else if (amount > 999999999) err = '金额过大，请检查';
    else if (!category) err = '请填写分类';
    if (err) { $('repErr').textContent = err; return; }

    var entries = repEntriesRef();
    var cashMsg = '';
    var monthLabel = date.slice(0, 4) + '年' + Number(date.slice(5, 7)) + '月';
    if (repEditingId) {
      var it = entries.filter(function (e) { return e.id === repEditingId; })[0];
      if (it) {
        // 先回冲旧记录写入现金流的金额，再按修改后的日期 / 类型 / 分类 / 金额重新写入
        if (it.cashApplied) { repCashApply(it, -1); delete it.cashApplied; }
        it.date = date; it.type = type; it.category = category.slice(0, 20);
        it.amount = amount; it.note = note.slice(0, 80);
        if (repCashApply(it, 1)) { it.cashApplied = true; cashMsg = '已同步更新 ' + monthLabel + ' 现金流'; }
      }
      toast('已更新记录' + (cashMsg ? '，' + cashMsg : ''));
    } else {
      var en = { id: uid(), date: date, type: type, category: category.slice(0, 20), amount: amount, note: note.slice(0, 80) };
      if (repCashApply(en, 1)) { en.cashApplied = true; cashMsg = '已同步写入 ' + monthLabel + ' 现金流'; }
      entries.unshift(en);
      state.report.entries = repKeepMaxEntries(entries);
      toast('已记一笔' + (cashMsg ? '，' + cashMsg : ''));
    }
    repCursor = date.slice(0, 7);
    persist();
    closeRepModal();
    renderReport();
  }

  function deleteRepEntry(id) {
    var entries = repEntriesRef();
    var it = entries.filter(function (e) { return e.id === id; })[0];
    if (!it) return;
    if (repMasked(it)) {
      toast('请先解锁金额后再删除', true);
      requestUnlock();
      return;
    }
    if (!confirm('确定删除「' + it.category + ' ' + (it.type === 'in' ? '收入 ' : '支出 ') + money(it.amount, 2) + ' 元」？')) return;
    var cashMsg = '';
    if (it.cashApplied) {
      repCashApply(it, -1);
      cashMsg = '，并已回冲 ' + it.date.slice(0, 4) + '年' + Number(it.date.slice(5, 7)) + '月现金流';
    }
    state.report.entries = entries.filter(function (e) { return e.id !== id; });
    persist();
    renderReport();
    toast('已删除记录' + cashMsg);
  }

  function buildReportTemplateSheets() {
    var ym = todayISO().slice(0, 7);
    var rows = [
      ['日期', '类型', '分类', '金额', '备注'],
      [ym + '-01', '收入', '工资', 12000, '示例：本月工资（请替换为实际金额）'],
      [ym + '-05', '支出', '购物', 38.5, '示例：超市采购（可删除）'],
      [ym + '-12', '支出', '交通', 12, '示例：地铁（可删除）'],
      [ym + '-20', '支出', '房贷', 6618.32, '示例：本月房贷（可删除）']
    ];
    var note = [
      ['填写说明'],
      ['1. 表头共 5 列：日期 / 类型 / 分类 / 金额 / 备注，请不要改动第一行表头文字。'],
      ['2. 日期：推荐 YYYY-MM-DD（如 ' + ym + '-20）；也支持 2026/12/20、2026.12.20、20261220 以及 Excel 日期格式。'],
      ['3. 类型：只能填「收入」或「支出」（也支持 收 / 支、in / out）。'],
      ['4. 分类：可自由填写，如 工资、年终奖、交通、购物、房贷、医疗、教育等；留空时按「其他收入 / 其他支出」处理。'],
      ['5. 金额：填正数即可，单位元，最多两位小数；不需要写正负号。'],
      ['6. 备注：选填，最多 60 字。'],
      ['7. 表中前几行为示例数据，正式导入前请替换或删除；可一次导入多个月份，系统会按月份自动汇总。'],
      ['8. 另存为 CSV 也可以导入（支持 UTF-8 与 GBK/GB18030 编码，逗号或制表符分隔）。'],
      ['9. 导入采用追加方式，不会覆盖已有记录；单次最多导入 3000 条。'],
      ['10. 记一笔与导入的记录会按日期所在月份同步写入「我的现金流」对应字段；自定义分类计入「其他收入 / 其他支出」。']
    ];
    return [
      { name: '记账明细', rows: rows, widths: [14, 10, 14, 14, 42] },
      { name: '填写说明', rows: note, widths: [96] }
    ];
  }

  function downloadReportTemplate() {
    try {
      downloadBytes('个人资金台账管家_记账导入模板.xlsx', buildXlsx(buildReportTemplateSheets()));
      toast('模板已下载，填好后点「导入」');
    } catch (e) {
      toast('生成模板失败：' + (e && e.message ? e.message : '未知错误'), true);
    }
  }

  function parseReportRows(rows, fileName) {
    var headIdx = -1, cols = null;
    for (var i = 0; i < Math.min(rows.length, 20); i++) {
      var row = rows[i] || [];
      var joined = row.map(function (v) { return String(v == null ? '' : v); }).join('|');
      if (!/日期|时间/.test(joined)) continue;
      if (!/金额|收入|支出/.test(joined)) continue;
      var m = { date: -1, type: -1, category: -1, amount: -1, note: -1 };
      row.forEach(function (h, ci) {
        var s = String(h == null ? '' : h).replace(/\s+/g, '');
        if (!s) return;
        if (/备注|说明|摘要/.test(s)) m.note = ci;
        else if (/分类|类别|科目/.test(s)) m.category = ci;
        else if (/收支|类型/.test(s)) m.type = ci;
        else if (/金额|数额/.test(s)) m.amount = ci;
        else if (/日期|时间/.test(s)) m.date = ci;
      });
      if (m.date >= 0 && (m.amount >= 0 || m.type >= 0)) { headIdx = i; cols = m; break; }
    }
    if (headIdx < 0) {
      throw new Error('没有找到表头：请使用「日期 / 类型 / 分类 / 金额 / 备注」五列模板（可点「下载模板」）');
    }

    var valid = [], skipped = [];
    for (var r = headIdx + 1; r < rows.length; r++) {
      var row2 = rows[r] || [];
      var dateRaw = cols.date >= 0 ? row2[cols.date] : '';
      var typeRaw = cols.type >= 0 ? row2[cols.type] : '';
      var amtRaw = cols.amount >= 0 ? row2[cols.amount] : '';
      var catRaw = cols.category >= 0 ? row2[cols.category] : '';
      var noteRaw = cols.note >= 0 ? row2[cols.note] : '';
      var textOf = function (v) { return String(v == null ? '' : v).trim(); };
      if (!textOf(dateRaw) && !textOf(typeRaw) && !textOf(amtRaw) && !textOf(catRaw) && !textOf(noteRaw)) continue;
      var lineNo = r + 1;

      var date = parseRepDate(dateRaw);
      if (!date) { skipped.push({ line: lineNo, reason: '日期无效（' + textOf(dateRaw).slice(0, 16) + '）' }); continue; }
      var type = normRepType(typeRaw);
      if (!type) { skipped.push({ line: lineNo, reason: '类型需为「收入」或「支出」' }); continue; }
      var rawStr = textOf(amtRaw).replace(/[,，\s元¥￥]/g, '');
      var amount = round2(Math.abs(Number(rawStr)));
      if (!rawStr || !isFinite(amount) || !(amount > 0)) {
        skipped.push({ line: lineNo, reason: '金额无效（' + textOf(amtRaw).slice(0, 16) + '）' });
        continue;
      }
      if (amount > 999999999) { skipped.push({ line: lineNo, reason: '金额过大' }); continue; }
      if (valid.length >= REP_MAX_IMPORT) {
        skipped.push({ line: lineNo, reason: '超过单次导入上限 ' + REP_MAX_IMPORT + ' 条' });
        continue;
      }
      var category = textOf(catRaw).replace(/\s+/g, ' ').slice(0, 20) || (type === 'in' ? '其他收入' : '其他支出');
      var note = textOf(noteRaw).replace(/\s+/g, ' ').slice(0, 80);
      valid.push({ id: uid(), date: date, type: type, category: category, amount: amount, note: note });
    }
    return { valid: valid, skipped: skipped, headerLine: headIdx + 1 };
  }

  function parseCsvText(text) {
    text = String(text || '').replace(/^\uFEFF/, '');
    var sample = text.split(/\r?\n/).slice(0, 6).join('\n');
    var counts = { ',': (sample.match(/,/g) || []).length, '\t': (sample.match(/\t/g) || []).length, ';': (sample.match(/;/g) || []).length };
    var delim = ',';
    if (counts['\t'] > counts[delim]) delim = '\t';
    if (counts[';'] > counts[delim]) delim = ';';
    var rows = [], row = [], cur = '', q = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text.charAt(i);
      if (q) {
        if (ch === '"') {
          if (text.charAt(i + 1) === '"') { cur += '"'; i++; }
          else q = false;
        } else cur += ch;
      } else if (ch === '"') {
        q = true;
      } else if (ch === delim) {
        row.push(cur); cur = '';
      } else if (ch === '\n') {
        row.push(cur); cur = '';
        rows.push(row); row = [];
      } else if (ch !== '\r') {
        cur += ch;
      }
    }
    row.push(cur);
    if (row.length > 1 || String(row[0] || '').trim()) rows.push(row);
    return rows;
  }

  function decodeRepText(buf) {
    var u8 = new Uint8Array(buf);
    var text = new TextDecoder('utf-8').decode(u8);
    if (text.indexOf('\uFFFD') >= 0) {
      try {
        var gb = new TextDecoder('gb18030').decode(u8);
        if (gb.indexOf('\uFFFD') < 0) return gb;
      } catch (e) { /* 环境不支持 GB18030 时退回 UTF-8 */ }
    }
    return text;
  }

  function handleRepFile(file) {
    if (!file) return;
    var fname = String(file.name || '');
    var lower = fname.toLowerCase();
    if (!/\.(xlsx|xlsm|csv|txt)$/.test(lower)) {
      toast('请选择 .xlsx 或 .csv 文件（可先点「下载模板」）', true);
      return;
    }
    var reader = new FileReader();
    reader.onerror = function () { toast('读取文件失败', true); };
    reader.onload = function () {
      var task;
      if (/\.(xlsx|xlsm)$/.test(lower)) {
        task = readXlsx(reader.result).then(function (book) {
          var names = (book.names || []).slice();
          var prefer = names.filter(function (n) { return /记账|明细|收支/.test(n); });
          var order = prefer.concat(names.filter(function (n) { return prefer.indexOf(n) < 0; }));
          var lastErr = null;
          for (var i = 0; i < order.length; i++) {
            try { return parseReportRows(book.sheets[order[i]] || [], fname); }
            catch (err) { lastErr = err; }
          }
          throw lastErr || new Error('表格为空或没有可识别的数据');
        });
      } else {
        task = Promise.resolve().then(function () {
          return parseReportRows(parseCsvText(decodeRepText(reader.result)), fname);
        });
      }
      task.then(function (res) {
        if (!res.valid.length) {
          var msg = res.skipped.length
            ? ('没有可导入的记录：' + res.skipped[0].reason + (res.skipped.length > 1 ? '（共跳过 ' + res.skipped.length + ' 行）' : ''))
            : '文件中没有数据行';
          toast(msg, true);
          return;
        }
        repPendingImport = res;
        showRepImportPreview(res, fname);
      }).catch(function (err) {
        toast('导入失败：' + (err && err.message ? err.message : '文件无法解析'), true);
      });
    };
    reader.readAsArrayBuffer(file);
  }

  function showRepImportPreview(res, fileName) {
    var inc = 0, out = 0, months = {};
    res.valid.forEach(function (e) {
      if (e.type === 'in') inc += e.amount; else out += e.amount;
      months[e.date.slice(0, 7)] = (months[e.date.slice(0, 7)] || 0) + 1;
    });
    inc = round2(inc); out = round2(out);
    var mks = Object.keys(months).sort();
    var toCash = 0;
    res.valid.forEach(function (e) { if (repCashMonthOf(e.date)) toCash++; });
    $('repImpSub').textContent = '「' + fileName + '」读取到 ' + res.valid.length + ' 条有效记录' +
      (res.skipped.length ? '，跳过 ' + res.skipped.length + ' 行' : '') +
      '；涉及 ' + mks.length + ' 个月份（' + mks[0] + (mks.length > 1 ? ' 至 ' + mks[mks.length - 1] : '') + '）。' +
      '导入将追加到现有记录；其中 ' + toCash + ' 条会同步写入「我的现金流」对应月份' +
      (toCash < res.valid.length ? '（另 ' + (res.valid.length - toCash) + ' 条月份不在现金流区间，仅记入报表）' : '') + '。';
    var html = '<div class="ri-sum"><span><i class="in"></i>收入 ' + money(inc, 2) + '</span><span><i class="out"></i>支出 ' + money(out, 2) + '</span></div>';
    html += res.valid.slice(0, 8).map(function (e) {
      var masked = repMasked(e);
      return '<div class="ri-row"><span class="ri-date">' + e.date.slice(5) + '</span>' +
        '<span class="ri-cat">' + esc(e.category) + (e.note ? ' · ' + esc(e.note) : '') + '</span>' +
        '<b class="ri-amt ' + e.type + (masked ? ' masked' : '') + '">' + (masked ? REP_MASK : ((e.type === 'in' ? '+' : '-') + money(e.amount, 2))) + '</b></div>';
    }).join('');
    if (res.valid.length > 8) html += '<p class="ri-more">仅预览前 8 条，共 ' + res.valid.length + ' 条</p>';
    if (res.skipped.length) {
      html += '<div class="ri-skip"><b>跳过 ' + res.skipped.length + ' 行</b>' +
        res.skipped.slice(0, 5).map(function (x) { return '<span>第 ' + x.line + ' 行：' + esc(x.reason) + '</span>'; }).join('') +
        (res.skipped.length > 5 ? '<em>其余 ' + (res.skipped.length - 5) + ' 行原因略</em>' : '') + '</div>';
    }
    $('repImpList').innerHTML = html;
    $('repImpErr').textContent = '';
    $('repImpOk').disabled = false;
    $('repImpOk').textContent = '确认导入 ' + res.valid.length + ' 条';
    $('repImportModal').hidden = false;
  }

  function confirmRepImport() {
    if (!repPendingImport || !repPendingImport.valid.length) return;
    var list = repPendingImport.valid;
    var entries = repEntriesRef();
    var applied = 0;
    list.forEach(function (e) {
      if (repCashApply(e, 1)) { e.cashApplied = true; applied++; }
    });
    state.report.entries = repKeepMaxEntries(list.concat(entries));
    var latest = '';
    list.forEach(function (e) { if (!latest || e.date > latest) latest = e.date; });
    if (latest) repCursor = latest.slice(0, 7);
    $('repImportModal').hidden = true;
    repPendingImport = null;
    persist();
    renderReport();
    toast('已导入 ' + list.length + ' 条记账记录' + (applied ? '，已同步写入 ' + applied + ' 项现金流' : ''));
  }

  /* ---------- 日程 ---------- */

  function buildEventMap() {
    var map = {};
    var push = function (d, e) { (map[d] || (map[d] = [])).push(e); };
    loanPlanRecords().forEach(function (r) {
      if (!r || !r.date) return;
      push(r.date, {
        kind: 'loan', text: (r.type === 'gjj' ? '公积金' : '商贷') + '还款 ' + money(r.total) + ' 元',
        locked: true
      });
    });
    CASH_DATE_LIST.forEach(function (d) { push(d, { kind: 'cash', text: '现金流记账日', locked: true }); });
    (state.events || []).forEach(function (e) {
      push(e.date, { kind: e.kind === 'pay' ? 'loan' : e.kind === 'other' ? 'cash' : 'note', text: e.title, id: e.id, locked: false, raw: e.kind });
    });
    return map;
  }

  var EVENT_COLOR = { loan: '#e2452b', cash: '#3f8f7f', note: '#c98a3f' };

  function renderCalendar() {
    var y = calCursor.getFullYear(), mo = calCursor.getMonth();
    $('calTitle').textContent = y + ' 年 ' + (mo + 1) + ' 月';
    var map = buildEventMap();
    var first = new Date(y, mo, 1);
    var offset = (first.getDay() + 6) % 7;
    var days = new Date(y, mo + 1, 0).getDate();
    var today = todayISO();
    var cells = [];
    for (var i = 0; i < offset; i++) cells.push('<span class="cal-cell out"></span>');
    for (var d = 1; d <= days; d++) {
      var iso = y + '-' + pad2(mo + 1) + '-' + pad2(d);
      var evs = map[iso] || [];
      var kinds = {};
      evs.forEach(function (e) { kinds[e.kind] = 1; });
      var dots = '';
      Object.keys(kinds).slice(0, 4).forEach(function (k) {
        dots += '<i style="background:' + EVENT_COLOR[k] + '"></i>';
      });
      if (evs.length > 4) dots += '<span class="cal-more">+' + (evs.length - 4) + '</span>';
      var cls = 'cal-cell' + (iso === today ? ' today' : '') + (iso === calSelected ? ' sel' : '');
      cells.push('<button class="' + cls + '" type="button" data-date="' + iso + '">' +
        '<span class="cal-d">' + d + '</span>' +
        '<span class="cal-dots">' + dots + '</span></button>');
    }
    while (cells.length % 7) cells.push('<span class="cal-cell out"></span>');
    $('calGrid').innerHTML = cells.join('');
    renderCalSide(map);
    if (!$('calDateIn').value) $('calDateIn').value = calSelected;
  }

  function renderCalSide(map) {
    map = map || buildEventMap();
    var d = calSelected;
    var wd = ['日', '一', '二', '三', '四', '五', '六'][parseDate(d).getDay()];
    $('calDayTitle').textContent = Number(d.slice(5, 7)) + ' 月 ' + Number(d.slice(8, 10)) + ' 日 · 周' + wd;
    var evs = map[d] || [];
    $('calDaySub').textContent = evs.length ? '共 ' + evs.length + ' 项' : '当天无安排';
    $('calDayList').innerHTML = evs.length ? evs.map(function (e) {
      return '<div class="cal-item"><i class="ci-dot" style="background:' + EVENT_COLOR[e.kind] + '"></i>' +
        '<span class="ci-t">' + esc(e.text) + '</span>' +
        '<span class="ci-kind">' + ({ loan: '还款', cash: '记账', note: '待办' }[e.kind] || '待办') + '</span>' +
        (e.locked ? '' : '<button class="ci-x" type="button" data-del-event="' + e.id + '" title="删除">×</button>') +
        '</div>';
    }).join('') : '<p class="cal-empty">这一天还没有安排，下面可以加一条。</p>';
    $('calDateIn').value = d;
  }

  /* ---------- 日程：批量录入 ---------- */

  function parseBulkCalLine(line) {
    var s = String(line == null ? '' : line).trim();
    if (!s) return null;
    var y = new Date().getFullYear();
    var re1 = /^(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?\s*[：:,，、\-—]?\s*([\s\S]*)$/;
    var re2 = /^(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?\s*[：:,，、\-—]?\s*([\s\S]*)$/;
    var date = '', title = '';
    var m = s.match(re1);
    if (m) {
      date = m[1] + '-' + pad2(m[2]) + '-' + pad2(m[3]);
      title = m[4];
    } else {
      m = s.match(re2);
      if (m) {
        date = y + '-' + pad2(m[1]) + '-' + pad2(m[2]);
        title = m[3];
      }
    }
    if (!date) return null;
    title = String(title || '').replace(/^[：:,，、\-—\s]+/, '').trim();
    if (!title) return null;
    var p = date.split('-').map(Number);
    var dt = new Date(p[0], p[1] - 1, p[2]);
    if (dt.getFullYear() !== p[0] || dt.getMonth() !== p[1] - 1 || dt.getDate() !== p[2]) return null;
    return { date: date, title: title.slice(0, 60) };
  }

  function readBulkCal() {
    var items = [], bad = 0;
    String($('bulkCalText').value || '').split(/\r?\n/).forEach(function (line) {
      if (!line.trim()) return;
      var it = parseBulkCalLine(line);
      if (it) items.push(it); else bad++;
    });
    return { items: items, bad: bad };
  }

  function bulkCalPreview() {
    var r = readBulkCal();
    var el = $('bulkCalCount');
    el.textContent = '识别 ' + r.items.length + ' 条' + (r.bad ? ' · 跳过 ' + r.bad + ' 行' : '');
    el.className = 'bulk-count' + (r.items.length ? ' ok' : '');
  }

  function openBulkCal() {
    $('bulkCalErr').textContent = '';
    $('bulkCalModal').hidden = false;
    bulkCalPreview();
    setTimeout(function () { $('bulkCalText').focus(); }, 30);
  }

  function closeBulkCal() { $('bulkCalModal').hidden = true; }

  function bulkCalImport() {
    var r = readBulkCal();
    if (!r.items.length) {
      $('bulkCalErr').textContent = '没有识别到有效行，参考格式：2026-12-20 交房贷 / 12/25 缴社保';
      return;
    }
    var kind = $('bulkCalKind').value;
    var seen = {};
    (state.events || []).forEach(function (e) { seen[e.date + '|' + e.title] = 1; });
    var added = 0, dup = 0, lastDate = '';
    r.items.forEach(function (it) {
      var k = it.date + '|' + it.title;
      if (seen[k]) { dup++; return; }
      seen[k] = 1;
      state.events.push({ id: uid(), date: it.date, title: it.title, kind: kind });
      added++;
      lastDate = it.date;
    });
    if (!added) {
      $('bulkCalErr').textContent = '这些日程都已经存在，没有新增';
      return;
    }
    persist();
    if (lastDate) {
      calSelected = lastDate;
      var dt = parseDate(lastDate);
      calCursor = new Date(dt.getFullYear(), dt.getMonth(), 1);
    }
    renderCalendar();
    $('bulkCalText').value = '';
    bulkCalPreview();
    closeBulkCal();
    toast('已导入 ' + added + ' 条' + (dup ? '，跳过重复 ' + dup + ' 条' : '') + (r.bad ? '，格式不符 ' + r.bad + ' 行' : ''));
  }

  /* ---------- 设置 · 版本与更新 ---------- */

  var upd = { loaded: false, loading: false, info: null, downloading: false, offStatus: null };

  /* GitHub 加速镜像（只作手动下载备用；桌面自动更新里主进程会按同样思路自动回退：
     直连 → GitHub API 资产通道 → 下列镜像，只收录真实回传安装包的线路） */
  var UPD_MIRRORS = [
    'https://gh-proxy.org/',
    'https://gh-proxy.com/',
    'https://ghfile.geekertao.top/'
  ];

  function updDesk() {
    return window.ledgerDesktop && window.ledgerDesktop.isDesktop ? window.ledgerDesktop : null;
  }

  function mdLite(s) {
    return esc(String(s || ''))
      .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
      .replace(/`([^`]+)`/g, '<code>$1</code>');
  }

  function updChannelLabel() {
    var d = updDesk();
    if (d) return d.portable ? '桌面端 · 便携版' : '桌面端 · 安装版';
    if (/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '')) return '网页版 · 手机';
    return '网页版';
  }

  function setUpdateState(kind, text, when) {
    var el = $('updState');
    if (!el) return;
    el.setAttribute('data-state', kind);
    el.innerHTML = esc(text) + (when ? ' <span class="upd-when">' + esc(when) + '</span>' : '');
  }

  function updBlock(title, meta, items, extraClass, tag) {
    return '<div class="upd-block' + (extraClass ? ' ' + extraClass : '') + '">' +
      '<div class="upd-block-head"><b>' + esc(title) + (tag ? ' <i class="upd-newtag">' + esc(tag) + '</i>' : '') + '</b>' +
      '<span>' + esc(meta || '') + '</span></div>' +
      (items && items.length
        ? '<ul class="upd-list">' + items.map(function (t) { return '<li>' + mdLite(t) + '</li>'; }).join('') + '</ul>'
        : '<p class="upd-empty">这个版本没有填写更新条目。</p>') +
      '</div>';
  }

  function renderUpdateNotes(d) {
    var box = $('updNotes');
    if (!box) return;
    var log = d.changelog || [];
    var chk = d.check || {};
    var remote = chk.latest;
    var html = '';

    if (remote && chk.hasUpdate && remote.notes && remote.notes.length) {
      html += updBlock('GitHub 最新发布 v' + remote.version + ' 更新内容',
        (remote.publishedAt ? String(remote.publishedAt).slice(0, 10) + ' · ' : '') + '来自 GitHub Release',
        remote.notes, 'remote', '新版本');
    }

    if (!log.length) {
      html += '<p class="upd-empty">暂无更新日志（CHANGELOG.md 不存在或为空）。</p>';
      box.innerHTML = html;
      return;
    }

    var top = log[0];
    html += updBlock('本次更新内容', 'v' + top.version + (top.date ? ' · ' + top.date : '') + ' · 当前版本', top.items);
    if (log.length > 1) {
      html += '<details class="upd-more"><summary>历史版本更新内容（' + (log.length - 1) + ' 个版本）</summary>';
      for (var i = 1; i < log.length; i++) {
        html += updBlock('v' + log[i].version, log[i].date || '', log[i].items);
      }
      html += '</details>';
    }
    box.innerHTML = html;
  }

  function paintUpdate(d) {
    upd.info = d;
    var chk = d.check || {};
    var latest = chk.latest || null;
    var assets = (latest && latest.assets) || {};
    var desk = updDesk();

    $('updNow').textContent = 'v' + d.current.version;
    $('updBuild').textContent = '构建 ' + (d.current.build || '—');
    $('updChannel').textContent = updChannelLabel();

    var dl = $('updDownload');
    var installBtn = $('updInstallBtn');
    installBtn.hidden = true;
    installBtn.classList.remove('disabled');
    installBtn.removeAttribute('aria-disabled');
    dl.hidden = true;
    dl.href = '#';

    var when = chk.checkedAt ? '检查于 ' + hhmm(new Date(chk.checkedAt)) : '';
    var asset = desk && desk.portable ? (assets.portable || assets.win) : assets.win;

    if (chk.state === 'ok' && chk.hasUpdate && latest) {
      if (asset && asset.url) {
        dl.hidden = false;
        dl.href = asset.url;
        dl.textContent = '下载最新版 v' + latest.version;
      }
      var pub = latest.publishedAt ? ' · 发布于 ' + String(latest.publishedAt).slice(0, 10) : '';
      if (desk && desk.portable) {
        setUpdateState('warn', '发现新版本 v' + latest.version + '（当前 v' + d.current.version + '）。便携版不支持应用内安装，请点击「下载最新版」下载后手动替换。', when);
      } else if (desk && assets.win && assets.win.url) {
        setUpdateState('new', '发现新版本 v' + latest.version + '（当前 v' + d.current.version + '）' + pub, when);
        installBtn.hidden = false;
        installBtn.href = '#';
        installBtn.textContent = '下载并安装 v' + latest.version;
      } else {
        setUpdateState('new', '发现新版本 v' + latest.version + '（当前 v' + d.current.version + '）' + pub + '，请点击「下载最新版」下载。', when);
      }
    } else if (chk.state === 'ok') {
      setUpdateState('ok', '已是最新版本（GitHub 最新 v' + (latest ? latest.version : d.current.version) + '）', when);
    } else {
      if (chk.state === 'private') {
        setUpdateState('warn', chk.message || 'GitHub 仓库为私有，应用内无法匿名检查更新。', when);
      } else if (chk.state === 'offline') {
        setUpdateState('warn', chk.message || '无法连接 GitHub，请稍后再试。', when);
      } else {
        setUpdateState('error', chk.message || '检查更新失败，请稍后再试。', when);
      }
    }

    var links = $('updLinks');
    if (links) {
      if (chk.state === 'ok' && chk.hasUpdate && latest && asset && asset.url) {
        links.innerHTML = '<span>下载慢或超时？试备用线路：</span>' + UPD_MIRRORS.map(function (p, i) {
          return '<a href="' + esc(p + asset.url) + '" target="_blank" rel="noopener">线路 ' + (i + 1) + '</a>';
        }).join('');
        links.hidden = false;
      } else {
        links.innerHTML = '';
        links.hidden = true;
      }
    }

    renderUpdateNotes(d);
  }

  function loadUpdate(force) {
    if (upd.loading || !auth.authed) return;
    var btn = $('updCheck');
    if (!btn) return;
    upd.loading = true;
    btn.disabled = true;
    btn.textContent = '检查中…';
    if (force) setUpdateState('checking', '正在检查 GitHub 最新发布…');
    api('/app/update' + (force ? '?refresh=1' : '')).then(function (d) {
      upd.loading = false;
      upd.loaded = true;
      btn.disabled = false;
      btn.textContent = '检查更新';
      paintUpdate(d);
      if (force) {
        var chk = d.check || {};
        var desk = updDesk();
        var winAsset = chk.latest && chk.latest.assets && chk.latest.assets.win;
        // 桌面安装版：手动点「检查更新」发现新版本后，直接自动下载并静默安装，无需再点一次
        if (chk.state === 'ok' && chk.hasUpdate && chk.latest && desk && !desk.portable && winAsset && winAsset.url) {
          toast('发现新版本 v' + chk.latest.version + '，正在自动下载并安装…');
          startDesktopUpdate();
          return;
        }
        if (chk.state === 'ok') toast(chk.hasUpdate ? '发现新版本 v' + chk.latest.version : '已是最新版本');
        else if (chk.state === 'private') toast('仓库为私有，应用内无法匿名检查更新');
        else toast('暂未获取到 GitHub 最新版本', true);
      }
    }).catch(function (err) {
      upd.loading = false;
      btn.disabled = false;
      btn.textContent = '检查更新';
      setUpdateState('error', '读取更新信息失败：' + (err.message || '请稍后再试'));
      if (force) toast('检查更新失败', true);
    });
  }

  function cleanIpcErr(err) {
    var msg = (err && err.message) || String(err || '');
    return msg.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '');
  }

  function startDesktopUpdate() {
    var desk = updDesk();
    var d = upd.info;
    if (!desk || !d || !d.check || !d.check.latest || upd.downloading) return;
    var latest = d.check.latest;
    var asset = latest.assets && latest.assets.win;
    if (!asset || !asset.url) { toast('该版本没有 Windows 安装包，请稍后再试', true); return; }

    upd.downloading = true;
    var btn = $('updInstallBtn');
    var barWrap = $('updProgress');
    var bar = $('updBar');
    barWrap.hidden = false;
    bar.style.width = '0%';
    btn.classList.add('disabled');
    btn.setAttribute('aria-disabled', 'true');
    btn.textContent = '准备下载…';

    if (!upd.offStatus && desk.onUpdateStatus) {
      upd.offStatus = desk.onUpdateStatus(function (s) {
        if (!s) return;
        if (s.phase === 'download') {
          var pct = s.total ? Math.min(100, Math.round(s.got / s.total * 100)) : 0;
          bar.style.width = pct + '%';
          btn.textContent = s.total ? '下载中 ' + pct + '%' : '下载中 ' + (s.got / 1048576).toFixed(1) + 'MB';
          setUpdateState('checking', '正在下载 v' + latest.version + ' 安装包' +
            (s.total ? '（' + (s.total / 1048576).toFixed(1) + ' MB）' : '') + '…');
        } else if (s.phase === 'install') {
          bar.style.width = '100%';
          setUpdateState('checking', '下载完成，正在停止本地服务并自动安装，请稍候…');
        }
      });
    }

    setUpdateState('checking', '正在连接 GitHub 下载 v' + latest.version + ' 安装包…');
    desk.downloadUpdate({ url: asset.url, apiUrl: asset.apiUrl, name: asset.name, size: asset.size, version: latest.version }).then(function (r) {
      bar.style.width = '100%';
      btn.textContent = '下载完成，正在安装…';
      setUpdateState('checking', '下载完成' + (r && r.size ? '（' + (r.size / 1048576).toFixed(1) + ' MB）' : '') +
        '，正在停止本地服务并启动安装，应用会自动重启…');
      return desk.installUpdate({ version: latest.version });
    }).then(function () {
      toast('正在安装新版本，应用会自动重启');
    }).catch(function (err) {
      upd.downloading = false;
      btn.classList.remove('disabled');
      btn.removeAttribute('aria-disabled');
      btn.textContent = '重新下载并安装 v' + latest.version;
      barWrap.hidden = true;
      setUpdateState('error', '自动更新未完成：' + cleanIpcErr(err) + '。可点击「下载最新版」或下方备用线路手动安装。');
      toast('自动更新失败，可手动下载安装', true);
    });
  }

  function bindUpdate() {
    var check = $('updCheck');
    if (!check) return;
    check.addEventListener('click', function () { loadUpdate(true); });
    $('updInstallBtn').addEventListener('click', function (e) {
      e.preventDefault();
      startDesktopUpdate();
    });
  }

  /* ---------- 设置 ---------- */

  /* 只显示当前设置分类面板，并同步二级菜单高亮 */
  function syncSetPanel() {
    var active = currentPage.indexOf('settings-') === 0 ? currentPage : (lastSetPage || 'settings-update');
    if (active === 'settings-users' && !(auth.authed && auth.role === 'admin')) {
      active = isMobileUI() ? 'settings-home' : 'settings-update';
    }
    if (active === 'settings-home' && !isMobileUI()) active = 'settings-update';
    lastSetPage = active;
    document.querySelectorAll('#page-settings .set-panel').forEach(function (p) {
      p.hidden = p.id !== 'set-' + active.slice('settings-'.length);
    });
    var tabsBar = $('setTabs');
    if (tabsBar) tabsBar.hidden = active === 'settings-home';
    document.querySelectorAll('.set-tab,.sub-tab').forEach(function (b) {
      var pg = b.getAttribute('data-page');
      if (pg && pg.indexOf('settings-') === 0) b.classList.toggle('on', pg === active);
    });
  }

  function renderSettings() {
    renderSkinGrid();
    var auto = bkAutoOn();
    $('setBkAuto').checked = auto;
    $('setBkState').textContent = bkHandle
      ? ('已连接备份文件夹 · ' + (auto ? '自动备份已开启（改动 3 秒后写入）' : '自动备份已关闭，可手动备份'))
      : '还没有选择备份文件夹。开启自动备份前，请先在备份面板里选一个本地文件夹。';
    renderPermLists();
    renderWho();
    renderPwdPolicy();
    renderUserAdmin();
    var ch = $('updChannel');
    if (ch) ch.textContent = updChannelLabel();
    if (auth.authed && !upd.loaded && !upd.loading) loadUpdate(false);
    syncSetPanel();
  }

  function renderPermLists() {
    $('permMenus').innerHTML = MENU_META.map(function (m) {
      var on = m.locked ? true : permOn('menus', m.key);
      return '<label class="perm-item' + (on ? '' : ' off') + '"><span>' + m.name + (m.locked ? '（必选）' : '') + '</span>' +
        '<input type="checkbox" data-perm="menus" data-key="' + m.key + '"' + (on ? ' checked' : '') + (m.locked ? ' disabled' : '') + '></label>';
    }).join('');
    $('permBtns').innerHTML = BTN_META.map(function (b) {
      var on = permOn('btns', b.key);
      return '<label class="perm-item' + (on ? '' : ' off') + '"><span>' + b.name + '</span>' +
        '<input type="checkbox" data-perm="btns" data-key="' + b.key + '"' + (on ? ' checked' : '') + '></label>';
    }).join('');
  }

  /* ---------- 密码复杂度设置（管理员） ---------- */

  var ppMode = 'standard';

  function renderPwdPolicy() {
    var p = currentPwdPolicy();
    var text = pwdRuleText(p);
    var sum = $('pwdPolicySummary');
    if (sum) sum.textContent = text;
    var edit = $('pwdPolicyEdit');
    if (edit) edit.hidden = !(auth.authed && auth.role === 'admin');
    var tip = $('nuPwdTip');
    if (tip) tip.textContent = '新用户密码需满足：' + text + '（且不能与用户名相同）';
    var np = $('nuPwd');
    if (np) np.title = '密码要求：' + text;
    var tip2 = $('loginSetupTip');
    if (tip2 && loginMode === 'setup' && $('loginPage') && !$('loginPage').hidden) {
      tip2.textContent = '首次使用 · 密码要求：' + text;
    }
    var rules = $('pwdRules');
    if (rules && !rules.hidden) fillRuleList('pwdRules', $('pwdInput') ? $('pwdInput').value : '', auth.username || '', p);
  }

  function ppFormPolicy() {
    if (ppMode !== 'custom') return { preset: ppMode };
    return {
      preset: 'custom',
      minLen: Math.round(Number($('ppMinLen').value) || 0),
      maxLen: Math.round(Number($('ppMaxLen').value) || 0),
      digitOnly: false,
      lower: $('ppLower').checked,
      upper: $('ppUpper').checked,
      digit: $('ppDigit').checked,
      symbol: $('ppSymbol').checked
    };
  }

  function paintPolicyPreview() {
    var prev = $('ppPreview');
    if (!prev) return;
    if (ppMode !== 'custom') {
      prev.textContent = pwdRuleText(PWD_PRESETS[ppMode] || PWD_PRESETS.standard);
      return;
    }
    var raw = ppFormPolicy();
    if (!(raw.minLen >= 4 && raw.minLen <= 64)) { prev.textContent = '最小长度需为 4-64 位'; return; }
    if (!(raw.maxLen >= 4 && raw.maxLen <= 64)) { prev.textContent = '最大长度需为 4-64 位'; return; }
    if (raw.maxLen < raw.minLen) { prev.textContent = '最大长度不能小于最小长度'; return; }
    prev.textContent = pwdRuleText(raw);
  }

  function fillPolicyFields(p) {
    $('ppMinLen').value = p.minLen;
    $('ppMaxLen').value = p.maxLen;
    $('ppLower').checked = !!p.lower;
    $('ppUpper').checked = !!p.upper;
    $('ppDigit').checked = !!p.digit;
    $('ppSymbol').checked = !!p.symbol;
  }

  function setPolicyModeUi(mode) {
    ppMode = mode;
    document.querySelectorAll('#ppPresets .pp-preset').forEach(function (b) {
      b.classList.toggle('on', b.getAttribute('data-pp-preset') === mode);
    });
    var custom = $('ppCustom');
    if (custom) custom.hidden = mode !== 'custom';
    paintPolicyPreview();
  }

  function openPwdPolicy() {
    var p = currentPwdPolicy();
    ppMode = PWD_PRESETS[p.preset] ? p.preset : 'custom';
    fillPolicyFields(p);
    $('ppErr').textContent = '';
    $('pwdPolicyModal').hidden = false;
    setPolicyModeUi(ppMode);
  }

  function savePwdPolicy() {
    var raw = ppFormPolicy();
    var errBox = $('ppErr');
    errBox.textContent = '';
    if (raw.preset === 'custom') {
      if (!(raw.minLen >= 4 && raw.minLen <= 64)) { errBox.textContent = '最小长度需为 4-64 位'; return; }
      if (!(raw.maxLen >= 4 && raw.maxLen <= 64)) { errBox.textContent = '最大长度需为 4-64 位'; return; }
      if (raw.maxLen < raw.minLen) { errBox.textContent = '最大长度不能小于最小长度'; return; }
    }
    var btn = $('ppSave');
    btn.disabled = true;
    api('/settings/password', { method: 'PUT', body: { policy: raw } }).then(function (d) {
      btn.disabled = false;
      auth.pwdPolicy = normPwdPolicy(d.policy);
      $('pwdPolicyModal').hidden = true;
      renderPwdPolicy();
      if (loginMode === 'setup' && !$('loginPage').hidden) paintLoginRules();
      toast('密码复杂度已更新：' + (d.rule || pwdRuleText(auth.pwdPolicy)));
    }).catch(function (err) {
      btn.disabled = false;
      errBox.textContent = err.message || '保存失败';
    });
  }

  /* ---------- 用户管理（仅管理员） ---------- */

  var userCache = [];
  var upTarget = null;

  function renderWho() {
    var el = $('setWho');
    if (!el) return;
    var roleText = auth.role === 'admin' ? '管理员' : '普通用户';
    var uname = auth.username || '—';
    var initial = (String(auth.username || '账').trim().charAt(0) || '账').toUpperCase();
    el.textContent = roleText + ' · ' + uname;
    var ava = $('setWhoAva');
    if (ava) ava.textContent = initial;
    var mWho = $('mobMeWho');
    if (mWho) mWho.textContent = auth.username || '未登录';
    var mSub = $('mobMeSub');
    if (mSub) mSub.textContent = roleText + ' · 个人资金台账';
    var mAva = $('mobMeAva');
    if (mAva) mAva.textContent = initial;
    var mVer = $('mobMeVer');
    if (mVer) { var now = $('updNow'); if (now && now.textContent) mVer.textContent = now.textContent; }
  }

  function renderUserAdmin(force) {
    var card = $('userAdminCard');
    if (!card) return;
    var isAdmin = auth.authed && auth.role === 'admin';
    var t1 = $('subSettingsUsers'), t2 = $('setTabUsers'), t3 = $('mobMenuUsers');
    if (t1) t1.hidden = !isAdmin;
    if (t2) t2.hidden = !isAdmin;
    if (t3) t3.hidden = !isAdmin;
    renderWho();
    if (!isAdmin) {
      if (currentPage === 'settings-users') {
        currentPage = isMobileUI() ? 'settings-home' : 'settings-update';
        lastSetPage = currentPage;
        syncSetPanel();
        syncGroup();
      }
      return;
    }
    if (!force && userCache.length) paintUsers({ users: userCache, me: { id: -1 } });
    api('/users').then(function (d) {
      userCache = d.users || [];
      paintUsers(d);
    }).catch(function (err) {
      var box = $('userList');
      if (box) box.innerHTML = '<p class="set-note">读取用户列表失败：' + esc(err.message) + '</p>';
    });
  }

  function roleTag(role) {
    return role === 'admin' ? '<b class="utag admin">管理员</b>' : '<b class="utag">普通</b>';
  }

  function paintUsers(d) {
    var box = $('userList');
    if (!box) return;
    var rows = d.users || [];
    var meId = d.me ? d.me.id : null;
    $('userCountHint').textContent = '共 ' + rows.length + ' 个账户';

    box.innerHTML = rows.map(function (u) {
      var self = u.id === meId;
      var off = u.status === 'disabled';
      var last = u.lastLoginAt ? String(u.lastLoginAt).slice(0, 16) : '从未登录';
      var sub = [];
      if (u.displayName) sub.push(esc(u.displayName));
      sub.push('登录 ' + (u.loginCount || 0) + ' 次');
      sub.push(last);
      if (u.hasState) sub.push('台账 · ' + u.events + ' 条日程');
      var hideN = permCount(u.perms);
      sub.push(hideN ? ('隐藏 ' + hideN + ' 项权限') : '默认全部权限');

      return '<div class="user-item' + (off ? ' off' : '') + '">' +
        '<div class="user-main">' +
          '<div class="user-head">' +
            '<span class="user-name">' + esc(u.username) + '</span>' +
            (self ? '<i class="uself">我</i>' : '') +
            roleTag(u.role) +
            (hideN ? '<b class="utag perm">自定义权限</b>' : '') +
            (off ? '<b class="utag off">已停用</b>' : '') +
          '</div>' +
          '<div class="user-meta">' + sub.join(' · ') + '</div>' +
        '</div>' +
        '<div class="user-acts">' +
          '<button class="mini" type="button" data-uact="perms" data-uid="' + u.id + '">权限</button>' +
          '<button class="mini" type="button" data-uact="pwd" data-uid="' + u.id + '">重置密码</button>' +
          '<button class="mini" type="button" data-uact="role" data-uid="' + u.id + '" data-val="' +
            (u.role === 'admin' ? 'member' : 'admin') + '"' + (self ? ' disabled' : '') + '>' +
            (u.role === 'admin' ? '取消管理员' : '设为管理员') + '</button>' +
          '<button class="mini" type="button" data-uact="status" data-uid="' + u.id + '" data-val="' +
            (off ? 'active' : 'disabled') + '"' + (self ? ' disabled' : '') + '>' +
            (off ? '启用' : '停用') + '</button>' +
          (self ? '' : '<button class="mini danger" type="button" data-uact="del" data-uid="' + u.id + '">删除</button>') +
        '</div>' +
      '</div>';
    }).join('');
  }

  function findUser(id) {
    for (var i = 0; i < userCache.length; i++) {
      if (userCache[i].id === id) return userCache[i];
    }
    return null;
  }

  function addUser() {
    var name = $('nuName').value.trim();
    var pwd = $('nuPwd').value;
    var display = $('nuDisplay').value.trim();
    var role = $('nuRole').value;
    if (!name) { toast('请填写用户名', true); return; }
    var pwdErr = pwdCheck(pwd, name, currentPwdPolicy());
    if (pwdErr) { toast(pwdErr, true); return; }

    $('nuAdd').disabled = true;
    api('/users', { method: 'POST', body: { username: name, password: pwd, role: role, displayName: display } })
      .then(function () {
        $('nuAdd').disabled = false;
        $('nuName').value = '';
        $('nuDisplay').value = '';
        $('nuPwd').value = '';
        $('nuRole').value = 'member';
        toast('已添加用户「' + name + '」');
        renderUserAdmin(true);
      })
      .catch(function (err) {
        $('nuAdd').disabled = false;
        toast(err.message || '添加失败', true);
      });
  }

  function openPwdReset(u) {
    upTarget = u;
    $('upTitle').textContent = '重置「' + u.username + '」的密码';
    $('upDesc').textContent = '设置后该账户当前登录会立即失效，需要用新密码重新登录。新密码需满足：' +
      pwdRuleText(currentPwdPolicy()) + '。';
    $('upPwd').value = '';
    fillRuleList('upPwdRules', '', u.username, currentPwdPolicy());
    $('upErr').textContent = '';
    $('userPwdModal').hidden = false;
    setTimeout(function () { try { $('upPwd').focus(); } catch (e) { /* 忽略 */ } }, 40);
  }

  function submitPwdReset() {
    if (!upTarget) return;
    var pwd = $('upPwd').value;
    var pwdErr = pwdCheck(pwd, upTarget.username, currentPwdPolicy());
    if (pwdErr) { $('upErr').textContent = pwdErr; return; }
    $('upOk').disabled = true;
    api('/users/' + upTarget.id + '/password', { method: 'POST', body: { password: pwd } })
      .then(function (d) {
        $('upOk').disabled = false;
        $('userPwdModal').hidden = true;
        toast(d.message || '密码已重置');
        renderUserAdmin(true);
      })
      .catch(function (err) {
        $('upOk').disabled = false;
        $('upErr').textContent = err.message || '重置失败';
      });
  }

  /* ---------- 单个用户的权限设置（管理员） ---------- */

  var upPermTarget = null;

  function renderUserPermChecks(perms) {
    var p = cleanPerms(perms);
    $('upmMenus').innerHTML = MENU_META.map(function (m) {
      var on = m.locked ? true : p.menus[m.key] !== false;
      return '<label class="perm-item' + (on ? '' : ' off') + '"><span>' + esc(m.name) + (m.locked ? '（必选）' : '') + '</span>' +
        '<input type="checkbox" data-upm="menus" data-key="' + m.key + '"' + (on ? ' checked' : '') + (m.locked ? ' disabled' : '') + '></label>';
    }).join('');
    $('upmBtns').innerHTML = BTN_META.map(function (b) {
      var on = p.btns[b.key] !== false;
      return '<label class="perm-item' + (on ? '' : ' off') + '"><span>' + esc(b.name) + '</span>' +
        '<input type="checkbox" data-upm="btns" data-key="' + b.key + '"' + (on ? ' checked' : '') + '></label>';
    }).join('');
  }

  function openUserPerm(u) {
    upPermTarget = u;
    $('upmTitle').textContent = '「' + u.username + '」的权限';
    $('upmDesc').textContent = '权限与用户绑定，只影响这一个账户；取消勾选的项目对该用户隐藏，保存后下次刷新或重新登录时生效。';
    renderUserPermChecks(u.perms);
    $('upmErr').textContent = '';
    $('userPermModal').hidden = false;
  }

  function submitUserPerm() {
    if (!upPermTarget) return;
    var perms = { menus: {}, btns: {} };
    document.querySelectorAll('#userPermModal input[data-upm]').forEach(function (t) {
      if (!t.checked) perms[t.getAttribute('data-upm')][t.getAttribute('data-key')] = false;
    });
    perms = cleanPerms(perms);
    var target = upPermTarget;
    var n = permCount(perms);
    $('upmOk').disabled = true;
    $('upmErr').textContent = '';
    api('/users/' + target.id, { method: 'PATCH', body: { perms: perms } }).then(function (d) {
      $('upmOk').disabled = false;
      $('userPermModal').hidden = true;
      var saved = (d && d.user) || {};
      toast('已保存「' + target.username + '」的权限' + (n ? '（隐藏 ' + n + ' 项）' : '（全部显示）'));
      if (saved.username === auth.username) {
        auth.perms = cleanPerms(saved.perms);
        applyPerms();
        renderPermLists();
      }
      renderUserAdmin(true);
    }).catch(function (err) {
      $('upmOk').disabled = false;
      $('upmErr').textContent = err.message || '保存失败';
      toast(err.message || '保存失败', true);
    });
  }

  function onUserAction(e) {
    var btn = e.target.closest('[data-uact]');
    if (!btn) return;
    var uid = Number(btn.getAttribute('data-uid'));
    var act = btn.getAttribute('data-uact');
    var u = findUser(uid);
    if (!u) return;

    if (act === 'pwd') { openPwdReset(u); return; }
    if (act === 'perms') { openUserPerm(u); return; }

    if (act === 'role' || act === 'status') {
      var body = {};
      body[act === 'role' ? 'role' : 'status'] = btn.getAttribute('data-val');
      btn.disabled = true;
      api('/users/' + uid, { method: 'PATCH', body: body })
        .then(function () {
          toast(act === 'role'
            ? '「' + u.username + '」已' + (body.role === 'admin' ? '设为管理员' : '改为普通用户')
            : '「' + u.username + '」已' + (body.status === 'disabled' ? '停用' : '启用'));
          renderUserAdmin(true);
        })
        .catch(function (err) {
          btn.disabled = false;
          toast(err.message || '操作失败', true);
        });
      return;
    }

    if (act === 'del') {
      if (btn.getAttribute('data-confirm') !== '1') {
        btn.setAttribute('data-confirm', '1');
        btn.textContent = '确认删除';
        setTimeout(function () {
          if (btn.isConnected) { btn.setAttribute('data-confirm', '0'); btn.textContent = '删除'; }
        }, 4000);
        return;
      }
      btn.disabled = true;
      api('/users/' + uid, { method: 'DELETE' })
        .then(function (d) {
          toast(d.message || '已删除');
          renderUserAdmin(true);
        })
        .catch(function (err) {
          btn.disabled = false;
          toast(err.message || '删除失败', true);
        });
    }
  }

  /* ---------- 绑定 ---------- */

  function bindV6() {
    renderCashColsUI();

    // 明细折叠按钮：按下态反馈（移动端 :active 在部分浏览器不稳定，用 pointer 事件补足）
    document.addEventListener('pointerdown', function (ev) {
      var b = ev.target && ev.target.closest ? ev.target.closest('.rep-list-more') : null;
      if (!b) return;
      b.classList.add('is-pressed');
      var off = function () { b.classList.remove('is-pressed'); };
      b.addEventListener('pointerup', off, { once: true });
      b.addEventListener('pointercancel', off, { once: true });
      b.addEventListener('pointerleave', off, { once: true });
    }, { passive: true });
    document.querySelectorAll('.sub-tab,.doc-tab,.set-tab').forEach(function (b) {
      b.addEventListener('click', function () {
        var p = b.getAttribute('data-page');
        if (p.indexOf('settings-') === 0) setGroupOpen = true;
        switchPage(p);
      });
    });

    var meOut = $('mobMeLogout');
    if (meOut) meOut.addEventListener('click', function () { var b = $('btnLogout'); if (b) b.click(); });

    // 手机端：二级页返回键 → 回到「我的」总览
    var mobBack = $('mobBack');
    if (mobBack) mobBack.addEventListener('click', function () {
      setGroupOpen = true;
      switchPage('settings-home');
    });

    // 手机端：顶栏「更多」底部操作面板
    var mobMore = $('mobMore');
    if (mobMore) mobMore.addEventListener('click', function () {
      var sh = $('mobSheet');
      if (sh && !sh.hidden) closeMobSheet(); else openMobSheet();
    });
    var sheetList = $('mobSheetList');
    if (sheetList) sheetList.addEventListener('click', function (e) {
      var item = e.target.closest('[data-sheet-btn]');
      if (!item) return;
      var id = item.getAttribute('data-sheet-btn');
      closeMobSheet();
      var b = $(id);
      if (b) setTimeout(function () { b.click(); }, 90);
    });
    var sheetBox = $('mobSheet');
    if (sheetBox) sheetBox.addEventListener('click', function (e) {
      if (e.target.closest('[data-sheet-close]') || e.target.classList.contains('mob-sheet-mask')) closeMobSheet();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeMobSheet();
    });

    document.addEventListener('click', function (e) {
      var t = e.target;

      var skinBtn = t.closest('[data-skin-key]');
      if (skinBtn) { applySkin(skinBtn.getAttribute('data-skin-key')); return; }

      var setGo = t.closest('[data-set-go]');
      if (setGo) {
        setGroupOpen = true;
        switchPage(setGo.getAttribute('data-set-go'));
        return;
      }

      var go = t.closest('[data-goto]');
      if (go) { switchPage(go.getAttribute('data-goto')); return; }

      var repMonth = t.closest('[data-rep-month]');
      if (repMonth) {
        repCursor = repMonth.getAttribute('data-rep-month');
        renderReport();
        return;
      }

      var repEdit = t.closest('[data-rep-edit]');
      if (repEdit) {
        var reid = repEdit.getAttribute('data-rep-edit');
        var ritem = repEntriesRef().filter(function (e) { return e.id === reid; })[0];
        if (ritem && repMasked(ritem)) {
          requestUnlock(function () { renderReport(); openRepModal(reid); });
          return;
        }
        openRepModal(reid);
        return;
      }

      var repDel = t.closest('[data-rep-del]');
      if (repDel) { deleteRepEntry(repDel.getAttribute('data-rep-del')); return; }

      if (t.closest('[data-rep-more]')) { toggleRepListMore(); return; }

      if (t.closest('#repEmptyAdd')) { openRepModal(); return; }

      var delEv = t.closest('[data-del-event]');
      if (delEv) {
        var eid = delEv.getAttribute('data-del-event');
        state.events = state.events.filter(function (x) { return x.id !== eid; });
        persist(); renderCalendar(); toast('已删除日程');
        return;
      }

      var cell = t.closest('.cal-cell[data-date]');
      if (cell) {
        calSelected = cell.getAttribute('data-date');
        renderCalendar();
      }
    });

    document.addEventListener('change', function (e) {
      var t = e.target;
      if (t.id === 'setBkAuto') {
        var on = t.checked;
        if (on && !bkHandle) {
          t.checked = false;
          toast('请先在备份面板选择文件夹', true);
          openBk();
          renderSettings();
          return;
        }
        try { localStorage.setItem(BK_AUTO_KEY, on ? '1' : '0'); } catch (err) { /* 忽略 */ }
        if (on) {
          backupNow(false);
          toast('已开启自动备份');
        } else {
          toast('已关闭自动备份');
        }
        if ($('bkAuto')) $('bkAuto').checked = bkAutoOn();
        renderSettings();
        return;
      }
      if (t.getAttribute && t.getAttribute('data-perm')) {
        var kind = t.getAttribute('data-perm');
        var key = t.getAttribute('data-key');
        if (!auth.perms[kind]) auth.perms[kind] = {};
        if (t.checked) delete auth.perms[kind][key];
        else auth.perms[kind][key] = false;
        saveMyPerms();
      }
    });

    /* 报表：月份切换 / 记账弹窗 / 模板下载 / 导入 */
    ['repPrev', 'repNext', 'repToday', 'repAdd', 'repImport', 'repTpl'].forEach(function (id) {
      var el = $(id);
      if (!el) return;
      el.addEventListener('click', function () {
        if (id === 'repPrev') { repCursor = shiftMonthKey(repCursor, -1); renderReport(); }
        else if (id === 'repNext') { repCursor = shiftMonthKey(repCursor, 1); renderReport(); }
        else if (id === 'repToday') { repCursor = todayISO().slice(0, 7); renderReport(); }
        else if (id === 'repAdd') openRepModal();
        else if (id === 'repImport') $('repFile').click();
        else if (id === 'repTpl') downloadReportTemplate();
      });
    });
    $('repCashSync').addEventListener('change', function () {
      state.report.cashSync = !!this.checked;
      persist();
      renderReport();
      toast(state.report.cashSync
        ? '已开启「我的现金流」同步，报表自动汇总现金流收支'
        : '已关闭「我的现金流」同步，仅显示手工记账与导入记录');
    });
    $('repLock').addEventListener('click', function () {
      if (cashUnlocked) {
        cashUnlocked = false;
        renderCash();
        renderReport();
        toast('已锁定，工资与年终奖已隐藏');
      } else {
        requestUnlock();
      }
    });
    document.querySelectorAll('#repPieType [data-rep-pie]').forEach(function (b) {
      b.addEventListener('click', function () {
        repPieType = b.getAttribute('data-rep-pie') === 'in' ? 'in' : 'out';
        renderReport();
      });
    });
    $('repFile').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (f) handleRepFile(f);
      e.target.value = '';
    });
    $('repSave').addEventListener('click', saveRepEntry);
    $('repCancel').addEventListener('click', closeRepModal);
    $('repModal').addEventListener('click', function (e) { if (e.target === $('repModal')) closeRepModal(); });
    document.querySelectorAll('#repType [data-rep-type]').forEach(function (b) {
      b.addEventListener('click', function () { setRepFormType(b.getAttribute('data-rep-type')); });
    });
    $('repCat').addEventListener('change', function () {
      var custom = this.value === REP_CUSTOM;
      $('repCatCustomWrap').hidden = !custom;
      updateRepCashHint();
      if (custom) setTimeout(function () { try { $('repCatCustom').focus(); } catch (e) { /* 忽略 */ } }, 20);
    });
    $('repDate').addEventListener('change', updateRepCashHint);
    $('repDate').addEventListener('input', updateRepCashHint);
    $('repCatCustom').addEventListener('input', updateRepCashHint);
    $('repImpCancel').addEventListener('click', function () { $('repImportModal').hidden = true; repPendingImport = null; });
    $('repImpOk').addEventListener('click', confirmRepImport);
    $('repImportModal').addEventListener('click', function (e) {
      if (e.target === $('repImportModal')) { $('repImportModal').hidden = true; repPendingImport = null; }
    });
    ['repAmount', 'repCatCustom', 'repNote'].forEach(function (id) {
      $(id).addEventListener('keydown', function (e) {
        if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); saveRepEntry(); }
      });
    });

    $('calPrev').addEventListener('click', function () {
      calCursor = new Date(calCursor.getFullYear(), calCursor.getMonth() - 1, 1);
      renderCalendar();
    });
    $('calNext').addEventListener('click', function () {
      calCursor = new Date(calCursor.getFullYear(), calCursor.getMonth() + 1, 1);
      renderCalendar();
    });
    $('calToday').addEventListener('click', function () {
      var d = new Date();
      calCursor = new Date(d.getFullYear(), d.getMonth(), 1);
      calSelected = todayISO();
      renderCalendar();
    });

    $('calBulkOpen').addEventListener('click', openBulkCal);
    $('bulkCalCancel').addEventListener('click', closeBulkCal);
    $('bulkCalOk').addEventListener('click', bulkCalImport);
    $('bulkCalText').addEventListener('input', bulkCalPreview);
    $('bulkCalModal').addEventListener('click', function (e) {
      if (e.target === $('bulkCalModal')) closeBulkCal();
    });

    $('calForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var title = $('calTitleIn').value.trim();
      var date = $('calDateIn').value || calSelected;
      var kind = $('calKindIn').value;
      if (!title) { toast('请填写日程内容', true); return; }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { toast('请选择日期', true); return; }
      state.events.push({ id: uid(), date: date, title: title, kind: kind });
      persist();
      $('calTitleIn').value = '';
      calSelected = date;
      var dt = parseDate(date);
      calCursor = new Date(dt.getFullYear(), dt.getMonth(), 1);
      renderCalendar();
      toast('已添加日程');
    });

    $('setBkOpen').addEventListener('click', openBk);
    $('setBkDownload').addEventListener('click', bkDownload);
    bindUpdate();
    $('setPwd').addEventListener('click', function () { var b = $('btnSetPwd'); if (b) b.click(); });
    $('setLogout').addEventListener('click', function () { var b = $('btnLogout'); if (b) b.click(); });
    $('setResetPerm').addEventListener('click', function () {
      auth.perms = cleanPerms(null);
      saveMyPerms();
      toast('已恢复全部菜单与按钮');
    });

    /* 用户管理 */
    $('userList').addEventListener('click', onUserAction);
    $('nuAdd').addEventListener('click', addUser);
    ['nuName', 'nuDisplay', 'nuPwd'].forEach(function (id) {
      $(id).addEventListener('keydown', function (e) { if (e.key === 'Enter') addUser(); });
    });
    $('upOk').addEventListener('click', submitPwdReset);
    $('upCancel').addEventListener('click', function () { $('userPwdModal').hidden = true; });
    $('upPwd').addEventListener('keydown', function (e) { if (e.key === 'Enter') submitPwdReset(); });
    $('userPwdModal').addEventListener('click', function (e) {
      if (e.target === $('userPwdModal')) $('userPwdModal').hidden = true;
    });
    $('upmOk').addEventListener('click', submitUserPerm);
    $('upmCancel').addEventListener('click', function () { $('userPermModal').hidden = true; });
    $('userPermModal').addEventListener('change', function (e) {
      var t = e.target;
      if (t && t.getAttribute && t.getAttribute('data-upm')) {
        var lab = t.closest('.perm-item');
        if (lab) lab.classList.toggle('off', !t.checked);
      }
    });
    $('userPermModal').addEventListener('click', function (e) {
      if (e.target === $('userPermModal')) $('userPermModal').hidden = true;
    });
  }

  /* 设置页「手机端」卡片：显示当前访问地址与是否已从主屏启动 */
  function initMobileCard() {
    var url = $('mobUrl');
    if (url) url.textContent = location.origin;
    var st = $('mobState');
    if (!st) return;
    var standalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
      window.navigator.standalone === true;
    var local = /^(localhost|127\.0\.0\.1|\[::1\])$/i.test(location.hostname);
    st.textContent = standalone
      ? '当前已从主屏幕启动（独立窗口，全屏无地址栏）。'
      : (local
        ? '当前是电脑本机地址。手机需与电脑连同一 Wi-Fi，把地址里的 127.0.0.1 换成这台电脑的局域网 IP，再按上面步骤添加。'
        : '当前在浏览器中打开；按上面步骤添加后即可全屏使用，数据与电脑端同步。');
  }

  function initV6() {
    applySkin(state.skin || 'coral', true);
    renderReport();
    applyPerms();
    renderSettings();
    initMobileCard();
  }

  function init() {
    bindEvents();
    bindPages();
    bindV6();
    watchDateChange();
    initBackup();
    fillDateChip();
    syncForm();
    recalc();
    renderLoans();
    renderCash();
    initV6();
    switchPage('home');

    // 先按默认骨架渲染（被启动遮罩盖住），再向服务端要登录状态与台账数据
    setSync('idle');
    bootSession().then(function (ok) {
      if (!ok) setSync('locked');
      finishBoot();
    });

    // 窗口跨过手机断点时：桌面端不显示手机端「我的」总览页
    var wasMobile = isMobileUI();
    window.addEventListener('resize', function () {
      fitCashAmtIn($('cashLedgerBody'));
      var now = isMobileUI();
      if (now === wasMobile) return;
      wasMobile = now;
      closeMobSheet();
      if (!now && currentPage === 'settings-home') switchPage('settings-update');
      else updateMobTitle(currentPage);
      if (currentPage === 'report') renderReport();
    });

    // 关页面/切后台前，把还没写回数据库的改动补一次
    window.addEventListener('pagehide', function () {
      if (auth.authed && sync.pending && !sync.busy) flushSave({ keepalive: true });
    });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden' && auth.authed && sync.pending && !sync.busy) {
        flushSave({ keepalive: true });
      }
    });
  }

  init();
})();
