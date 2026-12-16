package com.ledger.service;

import com.ledger.config.AppConfig;
import com.ledger.util.Json;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TimeZone;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** GitHub 更新检查与 CHANGELOG 解析（移植自 Node 版 server/lib/update.js） */
public final class UpdateService {
    private static final long CACHE_MS = 5 * 60 * 1000L;
    private static volatile long cacheAt = 0;
    private static volatile Map<String, Object> cacheData = null;
    private static volatile List<Map<String, Object>> changelogCache = null;

    private UpdateService() {}

    private static final class HttpResp {
        int status;
        String body;
    }

    private static final Pattern VERSION_RE = Pattern.compile("^v?(\\d+)\\.(\\d+)\\.(\\d+)");

    private static int[] parseVersion(String text) {
        if (text == null) return null;
        Matcher m = VERSION_RE.matcher(text.trim());
        if (!m.find()) return null;
        return new int[]{Integer.parseInt(m.group(1)), Integer.parseInt(m.group(2)), Integer.parseInt(m.group(3))};
    }

    private static int cmpVersion(String a, String b) {
        int[] va = parseVersion(a);
        int[] vb = parseVersion(b);
        if (va == null || vb == null) return 0;
        for (int i = 0; i < 3; i++) {
            if (va[i] != vb[i]) return va[i] < vb[i] ? -1 : 1;
        }
        return 0;
    }

    private static String cleanVersion(String text) {
        int[] v = parseVersion(text);
        return v == null ? "" : v[0] + "." + v[1] + "." + v[2];
    }

    private static String isoNow() {
        SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'");
        f.setTimeZone(TimeZone.getTimeZone("UTC"));
        return f.format(new Date());
    }

    private static List<Map<String, Object>> parseChangelog() {
        List<Map<String, Object>> cached = changelogCache;
        if (cached != null) return cached;
        List<Map<String, Object>> out = new ArrayList<Map<String, Object>>();
        InputStream in = UpdateService.class.getClassLoader().getResourceAsStream("changelog.md");
        if (in == null) {
            changelogCache = out;
            return out;
        }
        String text;
        try {
            text = readAll(in);
        } catch (Exception e) {
            return out;
        }
        Map<String, Object> cur = null;
        for (String rawLine : text.split("\\r?\\n")) {
            String line = rawLine.trim();
            Matcher h = Pattern.compile("^##\\s+(.+)$").matcher(line);
            if (h.find()) {
                String heading = h.group(1).trim();
                String ver = cleanVersion(heading);
                if (ver.isEmpty()) ver = heading;
                cur = new LinkedHashMap<String, Object>();
                Matcher dm = Pattern.compile("(\\d{4}-\\d{2}-\\d{2})").matcher(heading);
                cur.put("version", ver);
                cur.put("date", dm.find() ? dm.group(1) : "");
                cur.put("summary", "");
                cur.put("items", new ArrayList<Object>());
                out.add(cur);
                continue;
            }
            if (cur == null || line.isEmpty()) continue;
            if (line.startsWith(">")) {
                String summary = line.replaceFirst("^>\\s?", "").trim();
                if ("".equals(cur.get("summary")) && !summary.isEmpty()) cur.put("summary", summary);
                continue;
            }
            Matcher li = Pattern.compile("^[-*]\\s+(.+)$").matcher(line);
            if (li.find()) {
                @SuppressWarnings("unchecked")
                List<Object> items = (List<Object>) cur.get("items");
                items.add(li.group(1).trim());
            }
        }
        changelogCache = out;
        return out;
    }

    private static String readAll(InputStream in) throws Exception {
        try {
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) >= 0) bos.write(buf, 0, n);
            return new String(bos.toByteArray(), "UTF-8");
        } finally {
            try { in.close(); } catch (Exception ignored) {}
        }
    }

    private static HttpResp httpGet(String url, String token) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
        conn.setConnectTimeout(8000);
        conn.setReadTimeout(8000);
        conn.setRequestMethod("GET");
        conn.setRequestProperty("User-Agent", "personal-ledger");
        conn.setRequestProperty("Accept", "application/vnd.github+json");
        conn.setRequestProperty("X-GitHub-Api-Version", "2022-11-28");
        if (token != null && !token.isEmpty()) conn.setRequestProperty("Authorization", "Bearer " + token);
        int code = conn.getResponseCode();
        InputStream in = code >= 400 ? conn.getErrorStream() : conn.getInputStream();
        HttpResp r = new HttpResp();
        r.status = code;
        r.body = in == null ? "" : readAll(in);
        conn.disconnect();
        return r;
    }

    private static String safeUrl(String u) {
        if (u == null) return "";
        return u.length() >= 8 && u.substring(0, 8).equalsIgnoreCase("https://") ? u : "";
    }

    private static long num(Object v) {
        if (v instanceof Number) return ((Number) v).longValue();
        try { return Long.parseLong(String.valueOf(v)); } catch (Exception e) { return 0L; }
    }

    private static String text(Object v) {
        return v == null ? "" : String.valueOf(v);
    }

    private static Map<String, Object> packAsset(Map<String, Object> a, String name) {
        long id = num(a.get("id"));
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("name", name);
        m.put("size", num(a.get("size")));
        m.put("url", safeUrl(text(a.get("browser_download_url"))));
        String owner = AppConfig.githubOwner();
        String repo = AppConfig.githubRepo();
        m.put("apiUrl", id > 0 ? "https://api.github.com/repos/" + owner + "/" + repo + "/releases/assets/" + id : "");
        return m;
    }

    private static Map<String, Object> pickAssets(Object assetsObj) {
        List<Object> list = Json.asList(assetsObj);
        if (list == null) list = Collections.emptyList();
        Map<String, Object> win = null, portable = null, ipa = null;
        for (Object o : list) {
            Map<String, Object> a = Json.asMap(o);
            if (a == null) continue;
            String name = text(a.get("name"));
            String lower = name.toLowerCase();
            if (lower.endsWith(".exe")) {
                boolean isPortable = name.contains("便携") || lower.contains("portable");
                if (isPortable) {
                    if (portable == null) portable = packAsset(a, name);
                } else {
                    if (win == null) win = packAsset(a, name);
                }
            } else if (lower.endsWith(".ipa") && ipa == null) {
                ipa = packAsset(a, name);
            }
        }
        Map<String, Object> out = new LinkedHashMap<String, Object>();
        out.put("win", win);
        out.put("portable", portable);
        out.put("ipa", ipa);
        return out;
    }

    private static List<Object> formatNotes(String body) {
        List<Object> out = new ArrayList<Object>();
        if (body == null) return out;
        for (String raw : body.replace("\r\n", "\n").split("\n")) {
            String l = raw.trim();
            if (l.isEmpty() || l.matches("^#+\\s.*")) continue;
            l = l.replaceFirst("^[-*]\\s+", "");
            out.add(l);
        }
        return out;
    }

    private static Map<String, Object> errCheck(String state, String message) {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("state", state);
        m.put("message", message);
        m.put("latest", null);
        m.put("hasUpdate", Boolean.FALSE);
        return m;
    }

    private static Map<String, Object> fetchReleases(String token) {
        String owner = AppConfig.githubOwner();
        String repo = AppConfig.githubRepo();
        String apiPath = "/repos/" + owner + "/" + repo + "/releases?per_page=20";
        HttpResp res;
        try {
            res = httpGet("https://api.github.com" + apiPath, token);
        } catch (Exception e) {
            return errCheck("offline", "无法连接 GitHub（" + (e.getMessage() == null ? "网络错误" : e.getMessage()) + "），请稍后再试。");
        }
        if (res.status == 404 || res.status == 403) {
            if (token == null || token.isEmpty()) {
                return errCheck("private", "GitHub 仓库为私有，应用内无法匿名检查更新。");
            }
            return errCheck("error", res.status == 404
                    ? "仓库不存在，或令牌没有读取该仓库的权限（HTTP 404）。"
                    : "GitHub 拒绝访问（HTTP 403），令牌可能已失效或触发限流。");
        }
        if (res.status == 401) {
            return errCheck("error", "GitHub 令牌无效或已过期（HTTP 401），请更新配置后重试。");
        }
        if (res.status != 200) {
            return errCheck("error", "GitHub 返回异常状态（HTTP " + res.status + "），请稍后再试。");
        }
        Object parsed;
        try {
            parsed = Json.parse(res.body);
        } catch (Exception e) {
            return errCheck("error", "GitHub 返回内容无法解析。");
        }
        List<Object> list = Json.asList(parsed);
        if (list == null) return errCheck("error", "GitHub 返回内容无法解析。");

        List<Map<String, Object>> releases = new ArrayList<Map<String, Object>>();
        for (Object o : list) {
            Map<String, Object> r = Json.asMap(o);
            if (r == null) continue;
            if (Boolean.TRUE.equals(r.get("draft")) || Boolean.TRUE.equals(r.get("prerelease"))) continue;
            String tag = text(r.get("tag_name"));
            String name = text(r.get("name"));
            String version = cleanVersion(tag);
            if (version.isEmpty()) version = cleanVersion(name);
            if (version.isEmpty()) continue;
            Map<String, Object> rel = new LinkedHashMap<String, Object>();
            rel.put("version", version);
            rel.put("tag", tag);
            rel.put("name", name.isEmpty() ? tag : name);
            rel.put("publishedAt", text(r.get("published_at")));
            rel.put("htmlUrl", safeUrl(text(r.get("html_url"))));
            rel.put("notes", formatNotes(text(r.get("body"))));
            rel.put("assets", pickAssets(r.get("assets")));
            releases.add(rel);
        }

        if (releases.isEmpty()) {
            Map<String, Object> m = new LinkedHashMap<String, Object>();
            m.put("state", "ok");
            m.put("message", "仓库里还没有发布版本。");
            m.put("latest", null);
            m.put("hasUpdate", Boolean.FALSE);
            return m;
        }

        // 同一版本可能有多条 Release：合并资产，优先带桌面安装包的那条
        Map<String, Map<String, Object>> byVersion = new LinkedHashMap<String, Map<String, Object>>();
        for (Map<String, Object> r : releases) {
            String ver = (String) r.get("version");
            Map<String, Object> prev = byVersion.get(ver);
            if (prev == null) {
                byVersion.put(ver, r);
                continue;
            }
            Map<String, Object> prevAssets = Json.asMap(prev.get("assets"));
            Map<String, Object> rAssets = Json.asMap(r.get("assets"));
            for (String k : new String[]{"win", "portable", "ipa"}) {
                if (prevAssets.get(k) == null && rAssets.get(k) != null) prevAssets.put(k, rAssets.get(k));
            }
            @SuppressWarnings("unchecked")
            List<Object> prevNotes = (List<Object>) prev.get("notes");
            @SuppressWarnings("unchecked")
            List<Object> rNotes = (List<Object>) r.get("notes");
            if (prevNotes.isEmpty() && !rNotes.isEmpty()) prev.put("notes", rNotes);
            if ("".equals(prev.get("htmlUrl"))) prev.put("htmlUrl", r.get("htmlUrl"));
            if ("".equals(prev.get("tag"))) prev.put("tag", r.get("tag"));
        }

        List<Map<String, Object>> sorted = new ArrayList<Map<String, Object>>(byVersion.values());
        Collections.sort(sorted, new Comparator<Map<String, Object>>() {
            @Override
            public int compare(Map<String, Object> a, Map<String, Object> b) {
                return cmpVersion(String.valueOf(b.get("version")), String.valueOf(a.get("version")));
            }
        });
        Map<String, Object> latest = sorted.get(0);
        Map<String, Object> out = new LinkedHashMap<String, Object>();
        out.put("state", "ok");
        out.put("message", "");
        out.put("latest", latest);
        out.put("hasUpdate", cmpVersion(String.valueOf(latest.get("version")), AppConfig.version()) > 0);
        return out;
    }

    public static synchronized Map<String, Object> getUpdateInfo(boolean force) {
        long now = System.currentTimeMillis();
        Map<String, Object> check;
        if (!force && cacheData != null && now - cacheAt < CACHE_MS) {
            check = new LinkedHashMap<String, Object>(cacheData);
        } else {
            check = fetchReleases(AppConfig.githubToken());
            check.put("checkedAt", isoNow());
            String state = String.valueOf(check.get("state"));
            if ("ok".equals(state) || "private".equals(state)) {
                cacheData = new LinkedHashMap<String, Object>(check);
                cacheAt = now;
            }
        }
        String owner = AppConfig.githubOwner();
        String repo = AppConfig.githubRepo();
        Map<String, Object> current = new LinkedHashMap<String, Object>();
        current.put("version", AppConfig.version());
        current.put("build", AppConfig.build());
        Map<String, Object> repoInfo = new LinkedHashMap<String, Object>();
        repoInfo.put("owner", owner);
        repoInfo.put("repo", repo);
        repoInfo.put("url", "https://github.com/" + owner + "/" + repo);
        repoInfo.put("releasesUrl", "https://github.com/" + owner + "/" + repo + "/releases");
        Map<String, Object> info = new LinkedHashMap<String, Object>();
        info.put("current", current);
        info.put("repo", repoInfo);
        info.put("changelog", parseChangelog());
        info.put("check", check);
        return info;
    }
}
