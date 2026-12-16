package com.ledger.util;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** 极简 JSON 解析 / 序列化（无第三方依赖），对象用 LinkedHashMap 保持键顺序。 */
public final class Json {
    private Json() {}

    public static Map<String, Object> obj(Object... pairs) {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        for (int i = 0; i + 1 < pairs.length; i += 2) m.put(String.valueOf(pairs[i]), pairs[i + 1]);
        return m;
    }

    @SuppressWarnings("unchecked")
    public static Map<String, Object> asMap(Object o) {
        return o instanceof Map ? (Map<String, Object>) o : null;
    }

    @SuppressWarnings("unchecked")
    public static List<Object> asList(Object o) {
        return o instanceof List ? (List<Object>) o : null;
    }

    public static Object parse(String text) {
        if (text == null) throw new IllegalArgumentException("JSON 为空");
        Parser p = new Parser(text);
        Object v = p.parseValue();
        p.skipWs();
        if (p.pos < p.s.length()) throw new IllegalArgumentException("JSON 末尾有多余内容");
        return v;
    }

    public static String stringify(Object v) {
        StringBuilder sb = new StringBuilder();
        write(sb, v, false, 0);
        return sb.toString();
    }

    public static String pretty(Object v) {
        StringBuilder sb = new StringBuilder();
        write(sb, v, true, 0);
        return sb.toString();
    }

    private static void write(StringBuilder sb, Object v, boolean pretty, int depth) {
        if (v == null) {
            sb.append("null");
        } else if (v instanceof Boolean) {
            sb.append(((Boolean) v) ? "true" : "false");
        } else if (v instanceof String) {
            quote(sb, (String) v);
        } else if (v instanceof BigDecimal) {
            sb.append(((BigDecimal) v).toPlainString());
        } else if (v instanceof Number) {
            double d = ((Number) v).doubleValue();
            if (Double.isNaN(d) || Double.isInfinite(d)) sb.append("null");
            else sb.append(v.toString());
        } else if (v instanceof Map) {
            Map<?, ?> m = (Map<?, ?>) v;
            if (m.isEmpty()) { sb.append("{}"); return; }
            sb.append('{');
            boolean first = true;
            for (Map.Entry<?, ?> e : m.entrySet()) {
                if (!first) sb.append(',');
                first = false;
                if (pretty) newline(sb, depth + 1);
                quote(sb, String.valueOf(e.getKey()));
                sb.append(pretty ? ": " : ":");
                write(sb, e.getValue(), pretty, depth + 1);
            }
            if (pretty) newline(sb, depth);
            sb.append('}');
        } else if (v instanceof Iterable) {
            List<Object> list = new ArrayList<Object>();
            for (Object item : (Iterable<?>) v) list.add(item);
            writeList(sb, list, pretty, depth);
        } else if (v instanceof Object[]) {
            List<Object> list = new ArrayList<Object>();
            for (Object item : (Object[]) v) list.add(item);
            writeList(sb, list, pretty, depth);
        } else {
            quote(sb, String.valueOf(v));
        }
    }

    private static void writeList(StringBuilder sb, List<Object> list, boolean pretty, int depth) {
        if (list.isEmpty()) { sb.append("[]"); return; }
        sb.append('[');
        for (int i = 0; i < list.size(); i++) {
            if (i > 0) sb.append(',');
            if (pretty) newline(sb, depth + 1);
            write(sb, list.get(i), pretty, depth + 1);
        }
        if (pretty) newline(sb, depth);
        sb.append(']');
    }

    private static void newline(StringBuilder sb, int depth) {
        sb.append('\n');
        for (int i = 0; i < depth; i++) sb.append("  ");
    }

    public static void quote(StringBuilder sb, String s) {
        sb.append('"');
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"': sb.append("\\\""); break;
                case '\\': sb.append("\\\\"); break;
                case '\b': sb.append("\\b"); break;
                case '\f': sb.append("\\f"); break;
                case '\n': sb.append("\\n"); break;
                case '\r': sb.append("\\r"); break;
                case '\t': sb.append("\\t"); break;
                default:
                    if (c < 0x20 || c == 0x2028 || c == 0x2029) {
                        sb.append(String.format("\\u%04x", (int) c));
                    } else {
                        sb.append(c);
                    }
            }
        }
        sb.append('"');
    }

    private static final class Parser {
        final String s;
        int pos = 0;

        Parser(String s) {
            this.s = s;
            if (s.length() > 0 && s.charAt(0) == 0xFEFF) pos = 1;
        }

        void skipWs() {
            while (pos < s.length()) {
                char c = s.charAt(pos);
                if (c == ' ' || c == '\t' || c == '\r' || c == '\n') pos++;
                else break;
            }
        }

        Object parseValue() {
            skipWs();
            if (pos >= s.length()) throw new IllegalArgumentException("JSON 意外结束");
            char c = s.charAt(pos);
            switch (c) {
                case '{': return parseObject();
                case '[': return parseArray();
                case '"': return parseString();
                case 't': expect("true"); return Boolean.TRUE;
                case 'f': expect("false"); return Boolean.FALSE;
                case 'n': expect("null"); return null;
                default:
                    if (c == '-' || (c >= '0' && c <= '9')) return parseNumber();
                    throw new IllegalArgumentException("JSON 无法识别的字符：" + c);
            }
        }

        void expect(String word) {
            if (!s.startsWith(word, pos)) throw new IllegalArgumentException("JSON 格式错误");
            pos += word.length();
        }

        Map<String, Object> parseObject() {
            pos++; // {
            Map<String, Object> map = new LinkedHashMap<String, Object>();
            skipWs();
            if (pos < s.length() && s.charAt(pos) == '}') { pos++; return map; }
            while (true) {
                skipWs();
                if (pos >= s.length() || s.charAt(pos) != '"') throw new IllegalArgumentException("JSON 对象键不正确");
                String key = parseString();
                skipWs();
                if (pos >= s.length() || s.charAt(pos) != ':') throw new IllegalArgumentException("JSON 缺少冒号");
                pos++;
                Object val = parseValue();
                map.put(key, val);
                skipWs();
                if (pos >= s.length()) throw new IllegalArgumentException("JSON 对象未结束");
                char c = s.charAt(pos++);
                if (c == '}') return map;
                if (c != ',') throw new IllegalArgumentException("JSON 对象分隔符不正确");
            }
        }

        List<Object> parseArray() {
            pos++; // [
            List<Object> list = new ArrayList<Object>();
            skipWs();
            if (pos < s.length() && s.charAt(pos) == ']') { pos++; return list; }
            while (true) {
                list.add(parseValue());
                skipWs();
                if (pos >= s.length()) throw new IllegalArgumentException("JSON 数组未结束");
                char c = s.charAt(pos++);
                if (c == ']') return list;
                if (c != ',') throw new IllegalArgumentException("JSON 数组分隔符不正确");
            }
        }

        String parseString() {
            pos++; // opening quote
            StringBuilder sb = new StringBuilder();
            while (pos < s.length()) {
                char c = s.charAt(pos++);
                if (c == '"') return sb.toString();
                if (c == '\\') {
                    if (pos >= s.length()) throw new IllegalArgumentException("JSON 转义不完整");
                    char e = s.charAt(pos++);
                    switch (e) {
                        case '"': sb.append('"'); break;
                        case '\\': sb.append('\\'); break;
                        case '/': sb.append('/'); break;
                        case 'b': sb.append('\b'); break;
                        case 'f': sb.append('\f'); break;
                        case 'n': sb.append('\n'); break;
                        case 'r': sb.append('\r'); break;
                        case 't': sb.append('\t'); break;
                        case 'u':
                            if (pos + 4 > s.length()) throw new IllegalArgumentException("JSON Unicode 转义不完整");
                            String hex = s.substring(pos, pos + 4);
                            try {
                                sb.append((char) Integer.parseInt(hex, 16));
                            } catch (NumberFormatException ex) {
                                throw new IllegalArgumentException("JSON Unicode 转义不正确");
                            }
                            pos += 4;
                            break;
                        default:
                            throw new IllegalArgumentException("JSON 转义字符不正确");
                    }
                } else {
                    sb.append(c);
                }
            }
            throw new IllegalArgumentException("JSON 字符串未结束");
        }

        Object parseNumber() {
            int start = pos;
            if (s.charAt(pos) == '-') pos++;
            int digitsStart = pos;
            while (pos < s.length() && s.charAt(pos) >= '0' && s.charAt(pos) <= '9') pos++;
            if (pos == digitsStart) throw new IllegalArgumentException("JSON 数字不正确");
            boolean decimal = false;
            if (pos < s.length() && s.charAt(pos) == '.') {
                decimal = true;
                pos++;
                int fracStart = pos;
                while (pos < s.length() && s.charAt(pos) >= '0' && s.charAt(pos) <= '9') pos++;
                if (pos == fracStart) throw new IllegalArgumentException("JSON 数字不正确");
            }
            if (pos < s.length() && (s.charAt(pos) == 'e' || s.charAt(pos) == 'E')) {
                decimal = true;
                pos++;
                if (pos < s.length() && (s.charAt(pos) == '+' || s.charAt(pos) == '-')) pos++;
                int expStart = pos;
                while (pos < s.length() && s.charAt(pos) >= '0' && s.charAt(pos) <= '9') pos++;
                if (pos == expStart) throw new IllegalArgumentException("JSON 数字不正确");
            }
            String raw = s.substring(start, pos);
            if (!decimal) {
                try {
                    return Long.valueOf(raw);
                } catch (NumberFormatException e) {
                    return new BigDecimal(raw);
                }
            }
            return new BigDecimal(raw);
        }
    }
}
