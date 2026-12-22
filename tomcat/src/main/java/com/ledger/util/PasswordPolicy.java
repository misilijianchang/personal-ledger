package com.ledger.util;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 密码复杂度策略（保存在 APP_META 表 K='pwd_policy' 的 JSON 中）：
 *   preset: legacy | standard | strong | custom
 *   minLen / maxLen: 4-64
 *   digitOnly: 只允许数字（兼容旧版 4-8 位数字密码）
 *   lower / upper / digit / symbol: 必须包含的字符类别
 *
 * 规则只作用于新设 / 修改 / 重置密码；登录不校验复杂度，
 * 启用更严格规则后，历史旧密码仍可正常登录。
 */
public final class PasswordPolicy {
    private PasswordPolicy() {}

    public static final class Policy {
        public String preset;
        public int minLen;
        public int maxLen;
        public boolean digitOnly;
        public boolean lower;
        public boolean upper;
        public boolean digit;
        public boolean symbol;

        public Map<String, Object> toMap() {
            Map<String, Object> m = new LinkedHashMap<String, Object>();
            m.put("preset", preset);
            m.put("minLen", minLen);
            m.put("maxLen", maxLen);
            m.put("digitOnly", digitOnly);
            m.put("lower", lower);
            m.put("upper", upper);
            m.put("digit", digit);
            m.put("symbol", symbol);
            return m;
        }

        public Policy copy() {
            Policy p = new Policy();
            p.preset = preset;
            p.minLen = minLen;
            p.maxLen = maxLen;
            p.digitOnly = digitOnly;
            p.lower = lower;
            p.upper = upper;
            p.digit = digit;
            p.symbol = symbol;
            return p;
        }
    }

    private static Policy legacy() {
        Policy p = new Policy();
        p.preset = "legacy";
        p.minLen = 4;
        p.maxLen = 8;
        p.digitOnly = true;
        return p;
    }

    private static Policy standard() {
        Policy p = new Policy();
        p.preset = "standard";
        p.minLen = 8;
        p.maxLen = 32;
        p.digitOnly = false;
        p.lower = true;
        p.upper = false;
        p.digit = true;
        p.symbol = false;
        return p;
    }

    private static Policy strong() {
        Policy p = new Policy();
        p.preset = "strong";
        p.minLen = 10;
        p.maxLen = 32;
        p.digitOnly = false;
        p.lower = true;
        p.upper = true;
        p.digit = true;
        p.symbol = true;
        return p;
    }

    public static Policy defaultPolicy() {
        return standard();
    }

    public static Map<String, Object> presets() {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("legacy", legacy().toMap());
        m.put("standard", standard().toMap());
        m.put("strong", strong().toMap());
        return m;
    }

    private static int intVal(Object v, int dflt) {
        if (v instanceof Number) return ((Number) v).intValue();
        if (v == null) return dflt;
        try {
            return Integer.parseInt(String.valueOf(v).trim());
        } catch (Exception e) {
            return dflt;
        }
    }

    private static int clamp(int v, int lo, int hi) {
        return Math.min(hi, Math.max(lo, v));
    }

    private static boolean bool(Object v, boolean dflt) {
        if (v == null) return dflt;
        if (v instanceof Boolean) return ((Boolean) v).booleanValue();
        if (v instanceof Number) return ((Number) v).doubleValue() != 0d;
        String s = String.valueOf(v).trim().toLowerCase();
        return s.equals("true") || s.equals("1") || s.equals("yes");
    }

    /** 规范化任意输入为合法策略；预设名优先，否则按自定义字段处理 */
    public static Policy clean(Object raw) {
        Map<String, Object> o = Json.asMap(raw);
        if (o == null) return defaultPolicy();
        String preset = str(o.get("preset")).toLowerCase();
        if ("legacy".equals(preset)) return legacy();
        if ("standard".equals(preset)) return standard();
        if ("strong".equals(preset)) return strong();

        Policy base = standard();
        Policy p = new Policy();
        p.preset = "custom";
        p.minLen = clamp(intVal(o.get("minLen"), base.minLen), 4, 64);
        int max = clamp(intVal(o.get("maxLen"), Math.max(base.maxLen, p.minLen)), 4, 64);
        p.maxLen = Math.max(p.minLen, max);
        p.digitOnly = bool(o.get("digitOnly"), false);
        if (p.digitOnly) {
            p.lower = false;
            p.upper = false;
            p.digit = false;
            p.symbol = false;
        } else {
            p.lower = bool(o.get("lower"), base.lower);
            p.upper = bool(o.get("upper"), false);
            p.digit = bool(o.get("digit"), base.digit);
            p.symbol = bool(o.get("symbol"), false);
        }
        return p;
    }

    private static String str(Object v) {
        return v == null ? "" : String.valueOf(v);
    }

    /** 解析 APP_META 里保存的 JSON；为空、损坏或缺少 preset 时回退默认规则 */
    public static Policy parse(String rawJson) {
        if (rawJson == null || rawJson.trim().isEmpty()) return defaultPolicy();
        try {
            Object parsed = Json.parse(rawJson);
            Map<String, Object> m = Json.asMap(parsed);
            if (m == null || str(m.get("preset")).trim().isEmpty()) return defaultPolicy();
            return clean(m);
        } catch (Exception e) {
            return defaultPolicy();
        }
    }

    /** 中文规则说明，用于界面展示、错误提示与审计日志 */
    public static String ruleText(Policy policy) {
        Policy p = policy == null ? defaultPolicy() : policy;
        if (p.digitOnly) return p.minLen + "-" + p.maxLen + " 位纯数字";
        StringBuilder sb = new StringBuilder();
        sb.append("至少 ").append(p.minLen).append(" 位");
        if (p.maxLen < 32) sb.append("，最多 ").append(p.maxLen).append(" 位");
        StringBuilder req = new StringBuilder();
        appendReq(req, p.lower, "小写字母");
        appendReq(req, p.upper, "大写字母");
        appendReq(req, p.digit, "数字");
        appendReq(req, p.symbol, "特殊字符");
        if (req.length() > 0) sb.append("，需包含").append(req);
        return sb.toString();
    }

    private static void appendReq(StringBuilder sb, boolean on, String name) {
        if (!on) return;
        if (sb.length() > 0) sb.append("、");
        sb.append(name);
    }

    /**
     * 按策略校验密码；通过返回 null，否则返回可直接提示给用户的中文说明。
     * username 用于阻止「密码与用户名相同」。
     */
    public static String check(String plain, Policy policy, String username) {
        Policy p = policy == null ? defaultPolicy() : policy;
        String s = plain == null ? "" : plain;
        if (s.isEmpty()) return "请输入密码";
        if (s.length() < p.minLen) return "密码至少需要 " + p.minLen + " 位（当前 " + s.length() + " 位）";
        if (s.length() > p.maxLen) return "密码最多 " + p.maxLen + " 位";
        for (int i = 0; i < s.length(); i++) {
            if (Character.isWhitespace(s.charAt(i))) return "密码不能包含空格";
        }
        if (p.digitOnly) {
            for (int i = 0; i < s.length(); i++) {
                char ch = s.charAt(i);
                if (ch < '0' || ch > '9') return "按当前规则，密码只能包含数字（" + p.minLen + "-" + p.maxLen + " 位）";
            }
        } else {
            boolean hasLower = false, hasUpper = false, hasDigit = false, hasSymbol = false;
            for (int i = 0; i < s.length(); i++) {
                char ch = s.charAt(i);
                if (ch >= 'a' && ch <= 'z') hasLower = true;
                else if (ch >= 'A' && ch <= 'Z') hasUpper = true;
                else if (ch >= '0' && ch <= '9') hasDigit = true;
                else hasSymbol = true;
            }
            if (p.lower && !hasLower) return "密码需要包含小写字母（a-z）";
            if (p.upper && !hasUpper) return "密码需要包含大写字母（A-Z）";
            if (p.digit && !hasDigit) return "密码需要包含数字（0-9）";
            if (p.symbol && !hasSymbol) return "密码需要包含特殊字符（如 !@#$% 等）";
        }
        if (s.length() >= 4) {
            boolean same = true;
            for (int i = 1; i < s.length(); i++) {
                if (s.charAt(i) != s.charAt(0)) { same = false; break; }
            }
            if (same) return "密码不能全部是相同字符";
        }
        String name = username == null ? "" : username.trim();
        if (!name.isEmpty() && s.equalsIgnoreCase(name)) return "密码不能与用户名相同";
        return null;
    }
}
