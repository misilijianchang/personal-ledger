package com.ledger.util;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 菜单 / 按钮权限（按用户保存在 APP_USER.PERMS）：
 *   { "menus": { "cash": false }, "btns": { "btnImport": false } }
 * 只记录被隐藏的项；工作台 home 与设置 settings 为锁定菜单，不可隐藏。
 */
public final class Perms {
    private Perms() {}

    public static final List<String> MENU_KEYS = Arrays.asList(
            "home", "calc", "loans", "cash", "report", "calendar", "settings");
    public static final List<String> LOCKED_MENUS = Arrays.asList("home", "settings");
    public static final List<String> BTN_KEYS = Arrays.asList(
            "btnSample", "btnTemplate", "btnImport", "btnBackup", "btnExportCsv",
            "btnLoanTemplate", "btnLoanFromCalc", "btnLoanImport",
            "btnCashReset", "btnCashFillOpen", "btnCashLoanFill",
            "calBulkOpen", "btnSetPwd", "btnLogout");

    public static Map<String, Object> empty() {
        Map<String, Object> out = new LinkedHashMap<String, Object>();
        out.put("menus", new LinkedHashMap<String, Object>());
        out.put("btns", new LinkedHashMap<String, Object>());
        return out;
    }

    private static boolean truthyFalse(Object v) {
        if (Boolean.FALSE.equals(v)) return true;
        if (v instanceof Number) return ((Number) v).doubleValue() == 0d;
        return "0".equals(v);
    }

    /** 规范化：只保留白名单内的 false 项，锁定菜单强制忽略 */
    public static Map<String, Object> clean(Object raw) {
        Map<String, Object> out = empty();
        Map<String, Object> obj = Json.asMap(raw);
        if (obj == null) return out;

        Map<String, Object> menus = Json.asMap(obj.get("menus"));
        if (menus != null) {
            @SuppressWarnings("unchecked")
            Map<String, Object> outMenus = (Map<String, Object>) out.get("menus");
            for (String key : MENU_KEYS) {
                if (LOCKED_MENUS.contains(key)) continue;
                Object v = menus.get(key);
                // 兼容旧权限键：原「我的资料」(docs) 已改版为「报表」(report)
                if (v == null && "report".equals(key)) v = menus.get("docs");
                if (v != null && truthyFalse(v)) outMenus.put(key, Boolean.FALSE);
            }
        }
        Map<String, Object> btns = Json.asMap(obj.get("btns"));
        if (btns != null) {
            @SuppressWarnings("unchecked")
            Map<String, Object> outBtns = (Map<String, Object>) out.get("btns");
            for (String key : BTN_KEYS) {
                if (btns.containsKey(key) && truthyFalse(btns.get(key))) outBtns.put(key, Boolean.FALSE);
            }
        }
        return out;
    }

    public static Map<String, Object> parse(String rawJson) {
        if (rawJson == null || rawJson.trim().isEmpty()) return empty();
        try {
            return clean(Json.parse(rawJson));
        } catch (Exception e) {
            return empty();
        }
    }

    public static int count(Object perms) {
        Map<String, Object> p = Json.asMap(perms);
        if (p == null) p = empty();
        Map<String, Object> menus = Json.asMap(p.get("menus"));
        Map<String, Object> btns = Json.asMap(p.get("btns"));
        return (menus == null ? 0 : menus.size()) + (btns == null ? 0 : btns.size());
    }

    public static List<Object> keysOf(Map<String, Object> perms) {
        return new ArrayList<Object>(perms.keySet());
    }
}
