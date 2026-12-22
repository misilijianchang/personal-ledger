package com.ledger.web;

import com.ledger.config.AppConfig;
import com.ledger.db.Models.SessionInfo;
import com.ledger.db.Models.SessionRow;
import com.ledger.db.Models.StateDoc;
import com.ledger.db.Models.User;
import com.ledger.db.Repository;
import com.ledger.service.UpdateService;
import com.ledger.util.ApiException;
import com.ledger.util.Json;
import com.ledger.util.PasswordPolicy;
import com.ledger.util.Perms;

import javax.servlet.ServletException;
import javax.servlet.http.Cookie;
import javax.servlet.http.HttpServlet;
import javax.servlet.http.HttpServletRequest;
import javax.servlet.http.HttpServletResponse;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.sql.SQLException;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TimeZone;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 统一 API 入口：/api/*（兼容原 Express 版全部接口与返回结构）。
 * 静态页面由 Tomcat 默认 Servlet 直接提供，本类只处理 /api。
 */
public class ApiServlet extends HttpServlet {
    private static final long serialVersionUID = 1L;
    private static final int MAX_BODY = 4 * 1024 * 1024;
    private static final long STARTED_AT = System.currentTimeMillis();
    private static final Pattern USERNAME_RE = Pattern.compile("^[A-Za-z0-9_\\u4e00-\\u9fa5.-]{2,32}$");
    private static final Pattern ID_RE = Pattern.compile("^/users/([^/]+)$");
    private static final Pattern PWD_PATH_RE = Pattern.compile("^/users/([^/]+)/password$");

    private static final Object FAIL_LOCK = new Object();
    private static final Map<String, long[]> FAILURES = new ConcurrentHashMap<String, long[]>();

    private final Repository repo = new Repository();

    /* ------------------------------------------------------------ 入口 */

    @Override
    protected void service(HttpServletRequest req, HttpServletResponse resp) throws ServletException, IOException {
        long t0 = System.currentTimeMillis();
        Ctx c = new Ctx(req, resp);
        int status = 500;
        try {
            req.setCharacterEncoding("UTF-8");
            resp.setCharacterEncoding("UTF-8");
            status = dispatch(c);
        } catch (ApiException e) {
            status = sendError(c, e.status, e.getMessage(), e.code);
        } catch (SQLException e) {
            log("数据库异常: " + e.getMessage(), e);
            if (e.getErrorCode() == 1 || String.valueOf(e.getMessage()).contains("ORA-00001")) {
                status = sendError(c, 409, "数据重复，请刷新后重试", null);
            } else {
                status = sendError(c, 503, "数据库未连接（" + friendlySql(e) + "）", "DB_DOWN");
            }
        } catch (Exception e) {
            log("未处理异常: " + e.getMessage(), e);
            status = sendError(c, 500, e.getMessage() == null ? "服务器内部错误" : e.getMessage(), null);
        }
        if (!"/health".equals(c.path)) {
            log("[api] " + c.method + " " + req.getRequestURI() + " -> " + status + " (" + (System.currentTimeMillis() - t0) + "ms)");
        }
    }

    private int dispatch(Ctx c) throws Exception {
        String p = c.path;
        if ("/health".equals(p)) {
            if ("GET".equals(c.method)) return handleHealth(c);
            return sendError(c, 404, "接口不存在：" + c.method + " " + c.req.getRequestURI(), null);
        }

        loadSession(c);

        /* ---------- /auth ---------- */
        if ("/auth/status".equals(p) && "GET".equals(c.method)) return handleAuthStatus(c);
        if ("/auth/me".equals(p) && "GET".equals(c.method)) return handleAuthMe(c);
        if ("/auth/me/perms".equals(p) && "PATCH".equals(c.method)) return handleMyPerms(c);
        if ("/auth/setup".equals(p) && "POST".equals(c.method)) return handleSetup(c);
        if ("/auth/login".equals(p) && "POST".equals(c.method)) return handleLogin(c);
        if ("/auth/logout".equals(p) && "POST".equals(c.method)) return handleLogout(c);
        if ("/auth/verify".equals(p) && "POST".equals(c.method)) return handleVerify(c);
        if ("/auth/password".equals(p) && "POST".equals(c.method)) return handlePassword(c);

        /* ---------- /state ---------- */
        if (p.equals("/state") || p.startsWith("/state/")) {
            if ("/state".equals(p)) {
                if ("GET".equals(c.method)) { requireAuth(c); return handleGetState(c); }
                if ("PUT".equals(c.method)) { requireAuth(c); return handleSaveState(c); }
            }
            if ("/state/export".equals(p) && "GET".equals(c.method)) { requireAuth(c); return handleExport(c); }
            if ("/state/stats".equals(p) && "GET".equals(c.method)) { requireAuth(c); return handleStats(c); }
        }

        /* ---------- /users ---------- */
        if (p.equals("/users") || p.startsWith("/users/")) {
            requireAdmin(c);
            if ("/users".equals(p)) {
                if ("GET".equals(c.method)) return handleUserList(c);
                if ("POST".equals(c.method)) return handleUserCreate(c);
            }
            Matcher pm = PWD_PATH_RE.matcher(p);
            if (pm.matches() && "POST".equals(c.method)) {
                return handleUserResetPassword(c, parseId(pm.group(1)));
            }
            Matcher um = ID_RE.matcher(p);
            if (um.matches()) {
                long id = parseId(um.group(1));
                if ("PATCH".equals(c.method)) return handleUserPatch(c, id);
                if ("DELETE".equals(c.method)) return handleUserDelete(c, id);
            }
        }

        /* ---------- /settings ---------- */
        if ("/settings/password".equals(p)) {
            if ("GET".equals(c.method)) { requireAuth(c); return handleGetPwdPolicy(c); }
            if ("PUT".equals(c.method)) { requireAdmin(c); return handleSetPwdPolicy(c); }
        }

        /* ---------- /app ---------- */
        if ("/app/update".equals(p) && "GET".equals(c.method)) {
            requireAuth(c);
            boolean refresh = "1".equals(c.req.getParameter("refresh"));
            Map<String, Object> info = UpdateService.getUpdateInfo(refresh);
            Map<String, Object> out = new LinkedHashMap<String, Object>();
            out.put("ok", Boolean.TRUE);
            out.putAll(info);
            return writeJson(c, 200, out);
        }

        return sendError(c, 404, "接口不存在：" + c.method + " " + c.req.getRequestURI(), null);
    }

    /* ------------------------------------------------------------ 会话 / 校验 */

    private static final class UserCtx {
        long id;
        String username;
        String role;
        String displayName;
        Map<String, Object> perms;
    }

    private static final class Ctx {
        final HttpServletRequest req;
        final HttpServletResponse resp;
        final String method;
        final String path;
        String token = "";
        SessionRow session;
        UserCtx user;
        Map<String, Object> parsedBody;

        Ctx(HttpServletRequest req, HttpServletResponse resp) {
            this.req = req;
            this.resp = resp;
            this.method = req.getMethod();
            String pi = req.getPathInfo();
            this.path = (pi == null || pi.isEmpty()) ? "/" : pi;
        }
    }

    private void loadSession(Ctx c) throws SQLException {
        String token = readCookie(c.req, AppConfig.cookieName());
        c.token = token;
        if (token == null || token.isEmpty()) return;
        SessionRow row = repo.findSession(token);
        if (row == null) return;
        c.session = row;
        UserCtx u = new UserCtx();
        u.id = row.userId;
        u.username = row.username;
        u.role = "admin".equals(row.role) ? "admin" : "member";
        u.displayName = row.displayName;
        u.perms = Perms.parse(row.permsJson);
        c.user = u;
    }

    private static String readCookie(HttpServletRequest req, String name) {
        Cookie[] cookies = req.getCookies();
        if (cookies == null) return "";
        for (Cookie ck : cookies) {
            if (name.equals(ck.getName())) return ck.getValue() == null ? "" : ck.getValue();
        }
        return "";
    }

    private void requireAuth(Ctx c) {
        if (c.user == null) throw new ApiException(401, "登录已失效，请重新登录", "UNAUTHED");
    }

    private void requireAdmin(Ctx c) {
        requireAuth(c);
        if (!"admin".equals(c.user.role)) throw new ApiException(403, "只有管理员可以执行这个操作", "FORBIDDEN");
    }

    private Map<String, Object> body(Ctx c) throws IOException {
        if (c.parsedBody != null) return c.parsedBody;
        int len = c.req.getContentLength();
        if (len > MAX_BODY) throw new ApiException(413, "请求体过大，请减少导入内容");
        InputStream in = c.req.getInputStream();
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n, total = 0;
        while ((n = in.read(buf)) >= 0) {
            total += n;
            if (total > MAX_BODY) throw new ApiException(413, "请求体过大，请减少导入内容");
            bos.write(buf, 0, n);
        }
        if (total == 0) {
            c.parsedBody = new LinkedHashMap<String, Object>();
            return c.parsedBody;
        }
        String text = new String(bos.toByteArray(), "UTF-8");
        Object parsed;
        try {
            parsed = Json.parse(text);
        } catch (Exception e) {
            throw new ApiException(400, "JSON 格式不正确");
        }
        Map<String, Object> m = Json.asMap(parsed);
        if (m == null) throw new ApiException(400, "JSON 格式不正确");
        c.parsedBody = m;
        return m;
    }

    private String cookiePath(Ctx c) {
        String cp = c.req.getContextPath();
        return (cp == null || cp.isEmpty()) ? "/" : cp + "/";
    }

    private void setSessionCookie(Ctx c, SessionInfo s) {
        StringBuilder sb = new StringBuilder();
        sb.append(AppConfig.cookieName()).append('=').append(s.token)
                .append("; Path=").append(cookiePath(c)).append("; HttpOnly; SameSite=Lax");
        if (AppConfig.secureCookie()) sb.append("; Secure");
        if (s.maxAgeMs != null) sb.append("; Max-Age=").append(s.maxAgeMs / 1000L);
        c.resp.addHeader("Set-Cookie", sb.toString());
    }

    private void clearSessionCookie(Ctx c) {
        StringBuilder sb = new StringBuilder();
        sb.append(AppConfig.cookieName()).append("=; Path=").append(cookiePath(c)).append("; Max-Age=0; HttpOnly; SameSite=Lax");
        if (AppConfig.secureCookie()) sb.append("; Secure");
        c.resp.addHeader("Set-Cookie", sb.toString());
    }

    private static String clientIp(Ctx c) {
        String fwd = c.req.getHeader("X-Forwarded-For");
        if (fwd != null && !fwd.trim().isEmpty()) {
            String first = fwd.split(",")[0].trim();
            if (!first.isEmpty()) return first;
        }
        String addr = c.req.getRemoteAddr();
        return addr == null ? "" : addr;
    }

    private static String userAgent(Ctx c) {
        String ua = c.req.getHeader("User-Agent");
        return ua == null ? "" : ua;
    }

    /** 当前密码复杂度策略（APP_META pwd_policy，未配置时用默认规则） */
    private PasswordPolicy.Policy currentPwdPolicy() throws SQLException {
        return PasswordPolicy.parse(repo.getMeta("pwd_policy"));
    }

    /** 按当前策略校验强度（用于新设 / 修改 / 重置密码，不用于登录） */
    private void assertPassword(String plain, String username) throws SQLException {
        PasswordPolicy.Policy policy = currentPwdPolicy();
        String err = PasswordPolicy.check(plain, policy, username);
        if (err != null) throw new ApiException(400, err);
    }

    private static String assertUsername(Object raw) {
        String name = raw == null ? "" : String.valueOf(raw).trim();
        if (!USERNAME_RE.matcher(name).matches()) {
            throw new ApiException(400, "用户名需为 2-32 位，可用中英文、数字、下划线、点或短横线");
        }
        return name;
    }

    private static long parseId(String raw) {
        long id;
        try {
            id = Long.parseLong(String.valueOf(raw));
        } catch (Exception e) {
            throw new ApiException(400, "用户 id 不正确");
        }
        if (id <= 0) throw new ApiException(400, "用户 id 不正确");
        return id;
    }

    private static String strVal(Map<String, Object> body, String key) {
        Object v = body.get(key);
        return v == null ? "" : String.valueOf(v);
    }

    private static boolean truthy(Object v) {
        if (v == null) return false;
        if (v instanceof Boolean) return (Boolean) v;
        if (v instanceof Number) return ((Number) v).doubleValue() != 0;
        String s = String.valueOf(v).trim().toLowerCase();
        return s.equals("true") || s.equals("1") || s.equals("yes") || s.equals("on");
    }

    private static Map<String, Object> publicUser(User u) {
        if (u == null) return null;
        return u.publicMap();
    }

    private static int checkLock(String ip) {
        synchronized (FAIL_LOCK) {
            long[] rec = FAILURES.get(ip);
            if (rec != null && rec[1] > System.currentTimeMillis()) {
                long secs = (rec[1] - System.currentTimeMillis() + 999L) / 1000L;
                throw new ApiException(429, "密码错误次数过多，请 " + secs + " 秒后再试");
            }
        }
        return 0;
    }

    private static void noteFail(String ip) {
        synchronized (FAIL_LOCK) {
            long[] rec = FAILURES.get(ip);
            if (rec == null) rec = new long[]{0, 0};
            rec[0] += 1;
            if (rec[0] >= 5) {
                rec[1] = System.currentTimeMillis() + 60_000L;
                rec[0] = 0;
            }
            FAILURES.put(ip, rec);
        }
    }

    private static void clearFail(String ip) {
        synchronized (FAIL_LOCK) {
            FAILURES.remove(ip);
        }
    }

    /* ------------------------------------------------------------ 响应输出 */

    private int writeJson(Ctx c, int status, Object obj) throws IOException {
        c.resp.setStatus(status);
        c.resp.setContentType("application/json; charset=UTF-8");
        c.resp.setHeader("Cache-Control", "no-store");
        c.resp.getWriter().write(Json.stringify(obj));
        return status;
    }

    private int sendError(Ctx c, int status, String message, String code) throws IOException {
        if (c.resp.isCommitted()) return status;
        try { c.resp.resetBuffer(); } catch (Exception ignored) {}
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("ok", Boolean.FALSE);
        m.put("error", message == null || message.isEmpty() ? "服务器内部错误" : message);
        if (code != null && !code.isEmpty()) m.put("code", code);
        return writeJson(c, status, m);
    }

    /* ------------------------------------------------------------ health */

    private int handleHealth(Ctx c) throws IOException {
        Map<String, Object> app = new LinkedHashMap<String, Object>();
        app.put("name", AppConfig.appName());
        app.put("version", AppConfig.version());
        app.put("build", AppConfig.build());
        Map<String, Object> out = new LinkedHashMap<String, Object>();
        try {
            Map<String, Object> db = repo.health();
            out.put("ok", Boolean.TRUE);
            out.put("uptime", (System.currentTimeMillis() - STARTED_AT) / 1000L);
            out.put("java", System.getProperty("java.version"));
            out.put("env", AppConfig.appEnv());
            out.put("app", app);
            out.put("db", db);
            return writeJson(c, 200, out);
        } catch (SQLException e) {
            Map<String, Object> db = new LinkedHashMap<String, Object>();
            db.put("ok", Boolean.FALSE);
            db.put("error", friendlySql(e));
            out.put("ok", Boolean.FALSE);
            out.put("uptime", (System.currentTimeMillis() - STARTED_AT) / 1000L);
            out.put("java", System.getProperty("java.version"));
            out.put("env", AppConfig.appEnv());
            out.put("app", app);
            out.put("db", db);
            return writeJson(c, 503, out);
        }
    }

    private static String friendlySql(SQLException e) {
        int code = e.getErrorCode();
        String msg = e.getMessage() == null ? "" : e.getMessage();
        if (code == 1017 || msg.contains("ORA-01017")) return "Oracle 用户名或密码不正确（ORA-01017）";
        if (code == 12541 || code == 17002 || code == 12505 || msg.contains("ORA-12541") || msg.contains("ORA-17002")
                || msg.contains("Connection refused") || msg.contains("The Network Adapter") || msg.contains("IO Error")) {
            return "无法连接 Oracle，请确认监听已启动且 db.url 正确";
        }
        if (code == 12514 || msg.contains("ORA-12514")) return "Oracle 服务名不正确（请检查 db.url）";
        if (code == 942 || msg.contains("ORA-00942")) return "数据表不存在，请先执行 sql/oracle-schema.sql";
        if (code == 28000 || msg.contains("ORA-28000")) return "Oracle 账户被锁定（ORA-28000）";
        if (code == 28001 || msg.contains("ORA-28001")) return "Oracle 密码已过期（ORA-28001），请先修改密码";
        String first = msg.split("\\r?\\n")[0];
        return first.length() > 180 ? first.substring(0, 180) : first;
    }

    /* ------------------------------------------------------------ auth */

    private int handleAuthStatus(Ctx c) throws IOException, SQLException {
        long total = repo.countUsers();
        Map<String, Object> out = new LinkedHashMap<String, Object>();
        out.put("ok", Boolean.TRUE);
        out.put("hasUser", total > 0);
        out.put("userCount", total);
        out.put("authed", c.user != null);
        if (c.user != null) {
            Map<String, Object> u = new LinkedHashMap<String, Object>();
            u.put("username", c.user.username);
            u.put("role", c.user.role);
            u.put("displayName", c.user.displayName);
            u.put("perms", c.user.perms);
            out.put("user", u);
            out.put("username", c.user.username);
        } else {
            out.put("user", null);
            out.put("username", null);
        }
        out.put("pwdPolicy", currentPwdPolicy().toMap());
        out.put("version", AppConfig.version());
        out.put("build", AppConfig.build());
        return writeJson(c, 200, out);
    }

    private int handleGetPwdPolicy(Ctx c) throws IOException, SQLException {
        PasswordPolicy.Policy policy = currentPwdPolicy();
        Map<String, Object> out = new LinkedHashMap<String, Object>();
        out.put("ok", Boolean.TRUE);
        out.put("policy", policy.toMap());
        out.put("rule", PasswordPolicy.ruleText(policy));
        out.put("presets", PasswordPolicy.presets());
        return writeJson(c, 200, out);
    }

    private int handleSetPwdPolicy(Ctx c) throws IOException, SQLException {
        Map<String, Object> b = body(c);
        Map<String, Object> raw = Json.asMap(b.get("policy"));
        if (raw == null) raw = b;
        Object preset = raw.get("preset");
        if (preset == null || String.valueOf(preset).trim().isEmpty()) {
            throw new ApiException(400, "缺少密码策略 preset");
        }
        PasswordPolicy.Policy policy = PasswordPolicy.clean(raw);
        repo.setMeta("pwd_policy", Json.stringify(policy.toMap()));
        String rule = PasswordPolicy.ruleText(policy);
        repo.logChange(c.user.id, "settings.pwd_policy", rule, clientIp(c));
        Map<String, Object> out = new LinkedHashMap<String, Object>();
        out.put("ok", Boolean.TRUE);
        out.put("policy", policy.toMap());
        out.put("rule", rule);
        return writeJson(c, 200, out);
    }

    private int handleAuthMe(Ctx c) throws IOException, SQLException {
        requireAuth(c);
        User u = repo.findUserById(c.user.id);
        Map<String, Object> out = new LinkedHashMap<String, Object>();
        out.put("ok", Boolean.TRUE);
        out.put("user", publicUser(u));
        return writeJson(c, 200, out);
    }

    private int handleMyPerms(Ctx c) throws IOException, SQLException {
        requireAuth(c);
        Map<String, Object> b = body(c);
        Map<String, Object> cleaned = Perms.clean(b.get("perms"));
        int n = Perms.count(cleaned);
        Map<String, Object> patch = new LinkedHashMap<String, Object>();
        patch.put("perms", n > 0 ? cleaned : null);
        repo.updateUser(c.user.id, patch);
        repo.logChange(c.user.id, "auth.perms", "隐藏 " + n + " 项", clientIp(c));
        Map<String, Object> out = new LinkedHashMap<String, Object>();
        out.put("ok", Boolean.TRUE);
        out.put("perms", cleaned);
        out.put("permCount", n);
        return writeJson(c, 200, out);
    }

    private int handleSetup(Ctx c) throws IOException, SQLException {
        long total = repo.countUsers();
        if (total > 0) throw new ApiException(409, "账户已存在，请直接登录");
        Map<String, Object> b = body(c);
        String rawUser = strVal(b, "username");
        String username = assertUsername(rawUser.isEmpty() ? "admin" : rawUser);
        String pwd = strVal(b, "password");
        assertPassword(pwd, username);
        String dnRaw = strVal(b, "displayName");
        String displayName = dnRaw.isEmpty() ? "管理员" : (dnRaw.length() > 64 ? dnRaw.substring(0, 64) : dnRaw);
        long id = repo.createUser(username, displayName, "admin", pwd, null);
        SessionInfo session = repo.createSession(id, true, clientIp(c), userAgent(c));
        repo.touchLogin(id);
        repo.logChange(id, "auth.setup", "创建管理员 " + username, clientIp(c));
        setSessionCookie(c, session);
        Map<String, Object> user = new LinkedHashMap<String, Object>();
        user.put("username", username);
        user.put("role", "admin");
        user.put("displayName", displayName);
        user.put("perms", Perms.empty());
        Map<String, Object> out = new LinkedHashMap<String, Object>();
        out.put("ok", Boolean.TRUE);
        out.put("authed", Boolean.TRUE);
        out.put("hasUser", Boolean.TRUE);
        out.put("username", username);
        out.put("user", user);
        return writeJson(c, 200, out);
    }

    private int handleLogin(Ctx c) throws IOException, SQLException {
        String ip = clientIp(c);
        checkLock(ip);
        long total = repo.countUsers();
        if (total == 0) throw new ApiException(409, "尚未创建账户，请先设置管理员");
        Map<String, Object> b = body(c);
        String username = strVal(b, "username").trim();
        String pwd = strVal(b, "password");
        if (username.isEmpty()) throw new ApiException(400, "请输入用户名");
        if (pwd.isEmpty()) throw new ApiException(400, "请输入密码");
        // 登录不校验复杂度：启用更严格的规则后，历史旧密码仍可正常登录
        if (pwd.length() > 256) throw new ApiException(400, "密码不正确");
        User user = repo.findUserByUsername(username);
        boolean pass = user != null && repo.checkPassword(user, pwd);
        if (user == null || !pass) {
            noteFail(ip);
            throw new ApiException(401, "用户名或密码不正确");
        }
        if (user.isDisabled()) {
            repo.logChange(user.id, "auth.blocked", "账户已停用", ip);
            throw new ApiException(403, "该账户已被停用，请联系管理员");
        }
        clearFail(ip);
        boolean remember = truthy(b.get("remember"));
        SessionInfo session = repo.createSession(user.id, remember, ip, userAgent(c));
        repo.touchLogin(user.id);
        repo.logChange(user.id, "auth.login", "remember=" + remember, ip);
        setSessionCookie(c, session);
        Map<String, Object> out = new LinkedHashMap<String, Object>();
        out.put("ok", Boolean.TRUE);
        out.put("authed", Boolean.TRUE);
        out.put("hasUser", Boolean.TRUE);
        out.put("username", user.username);
        out.put("user", publicUser(user));
        out.put("remember", remember);
        return writeJson(c, 200, out);
    }

    private int handleLogout(Ctx c) throws IOException, SQLException {
        if (c.token != null && !c.token.isEmpty()) repo.deleteSession(c.token);
        if (c.user != null) repo.logChange(c.user.id, "auth.logout", "", clientIp(c));
        clearSessionCookie(c);
        Map<String, Object> out = new LinkedHashMap<String, Object>();
        out.put("ok", Boolean.TRUE);
        out.put("authed", Boolean.FALSE);
        return writeJson(c, 200, out);
    }

    private int handleVerify(Ctx c) throws IOException, SQLException {
        requireAuth(c);
        String ip = clientIp(c);
        checkLock(ip);
        Map<String, Object> b = body(c);
        User user = repo.findUserById(c.user.id);
        if (user == null) throw new ApiException(409, "账户不存在");
        boolean pass = repo.checkPassword(user, strVal(b, "password"));
        if (!pass) {
            noteFail(ip);
            throw new ApiException(401, "密码不正确，请重试");
        }
        clearFail(ip);
        Map<String, Object> out = new LinkedHashMap<String, Object>();
        out.put("ok", Boolean.TRUE);
        return writeJson(c, 200, out);
    }

    private int handlePassword(Ctx c) throws IOException, SQLException {
        requireAuth(c);
        Map<String, Object> b = body(c);
        User user = repo.findUserById(c.user.id);
        if (user == null) throw new ApiException(409, "账户不存在");
        String oldPwd = strVal(b, "oldPassword");
        String newPwd = strVal(b, "newPassword");
        if (!repo.checkPassword(user, oldPwd)) throw new ApiException(401, "原密码不正确");
        assertPassword(newPwd, user.username);
        if (oldPwd.equals(newPwd)) throw new ApiException(400, "新密码与原密码相同");
        repo.updatePassword(user.id, newPwd);
        SessionInfo session = repo.createSession(user.id, true, clientIp(c), userAgent(c));
        repo.logChange(user.id, "auth.password", "密码已更新", clientIp(c));
        setSessionCookie(c, session);
        Map<String, Object> out = new LinkedHashMap<String, Object>();
        out.put("ok", Boolean.TRUE);
        return writeJson(c, 200, out);
    }

    /* ------------------------------------------------------------ state */

    private int handleGetState(Ctx c) throws IOException, SQLException {
        StateDoc doc = repo.getStateDoc(c.user.id);
        Map<String, Object> counts = new LinkedHashMap<String, Object>();
        counts.put("docs", doc.docs.doc.size());
        counts.put("testDocs", doc.docs.testDocs.size());
        counts.put("envs", doc.docs.envs.size());
        counts.put("events", doc.events.size());
        Map<String, Object> out = new LinkedHashMap<String, Object>();
        out.put("ok", Boolean.TRUE);
        out.put("rev", doc.rev);
        out.put("savedAt", doc.savedAt);
        out.put("hasState", doc.state != null);
        out.put("state", doc.state);
        out.put("counts", counts);
        return writeJson(c, 200, out);
    }

    private int handleSaveState(Ctx c) throws IOException, SQLException {
        Map<String, Object> b = body(c);
        if (b.get("state") == null) throw new ApiException(400, "缺少 state 字段");
        Map<String, Object> result = repo.saveStateDoc(c.user.id, b.get("state"), clientIp(c));
        Map<String, Object> out = new LinkedHashMap<String, Object>();
        out.put("ok", Boolean.TRUE);
        out.putAll(result);
        return writeJson(c, 200, out);
    }

    private int handleExport(Ctx c) throws IOException, SQLException {
        StateDoc doc = repo.getStateDoc(c.user.id);
        SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd");
        f.setTimeZone(TimeZone.getTimeZone("UTC"));
        String stamp = f.format(new java.util.Date());
        Map<String, Object> pkg = new LinkedHashMap<String, Object>();
        pkg.put("app", "personal-ledger");
        pkg.put("schema", 2);
        pkg.put("source", "oracle");
        pkg.put("rev", doc.rev);
        pkg.put("savedAt", doc.savedAt);
        pkg.put("data", doc.state != null ? doc.state : new LinkedHashMap<String, Object>());
        c.resp.setStatus(200);
        c.resp.setContentType("application/json; charset=utf-8");
        c.resp.setHeader("Content-Disposition", "attachment; filename=\"ledger-backup-" + stamp + ".json\"");
        c.resp.getWriter().write(Json.pretty(pkg));
        return 200;
    }

    private int handleStats(Ctx c) throws IOException, SQLException {
        StateDoc doc = repo.getStateDoc(c.user.id);
        Map<String, Object> counts = repo.stats(c.user.id);
        Object stateObj = doc.state != null ? doc.state : new LinkedHashMap<String, Object>();
        int size = Json.stringify(stateObj).length();
        Map<String, Object> out = new LinkedHashMap<String, Object>();
        out.put("ok", Boolean.TRUE);
        out.put("rev", doc.rev);
        out.put("savedAt", doc.savedAt);
        out.put("size", size);
        out.put("counts", counts);
        return writeJson(c, 200, out);
    }

    /* ------------------------------------------------------------ users */

    private int handleUserList(Ctx c) throws IOException, SQLException {
        List<Map<String, Object>> rows = repo.listUsers();
        Map<String, Object> me = new LinkedHashMap<String, Object>();
        me.put("id", c.user.id);
        me.put("username", c.user.username);
        me.put("role", c.user.role);
        Map<String, Object> out = new LinkedHashMap<String, Object>();
        out.put("ok", Boolean.TRUE);
        out.put("me", me);
        out.put("users", rows);
        return writeJson(c, 200, out);
    }

    private int handleUserCreate(Ctx c) throws IOException, SQLException {
        Map<String, Object> b = body(c);
        String username = assertUsername(b.get("username"));
        String pwd = strVal(b, "password");
        assertPassword(pwd, username);
        String role = "admin".equals(strVal(b, "role")) ? "admin" : "member";
        String dnRaw = strVal(b, "displayName");
        String displayName = dnRaw.isEmpty() ? null : (dnRaw.length() > 64 ? dnRaw.substring(0, 64) : dnRaw);
        if (repo.findUserByUsername(username) != null) {
            throw new ApiException(409, "用户名「" + username + "」已被占用");
        }
        long id = repo.createUser(username, displayName, role, pwd, c.user.id);
        repo.logChange(c.user.id, "user.create",
                "新增 " + username + "（" + ("admin".equals(role) ? "管理员" : "普通用户") + "）", clientIp(c));
        Map<String, Object> row = repo.findUserAdminRow(id);
        Map<String, Object> out = new LinkedHashMap<String, Object>();
        out.put("ok", Boolean.TRUE);
        out.put("user", row);
        return writeJson(c, 201, out);
    }

    private int handleUserPatch(Ctx c, long id) throws IOException, SQLException {
        Map<String, Object> b = body(c);
        User target = repo.findUserById(id);
        if (target == null) throw new ApiException(404, "用户不存在");
        boolean isSelf = id == c.user.id;
        Map<String, Object> patch = new LinkedHashMap<String, Object>();

        if (b.containsKey("displayName")) {
            String dn = strVal(b, "displayName");
            patch.put("displayName", dn.isEmpty() ? null : (dn.length() > 64 ? dn.substring(0, 64) : dn));
        }
        if (b.containsKey("role")) {
            String role = "admin".equals(strVal(b, "role")) ? "admin" : "member";
            if (isSelf && !"admin".equals(role)) throw new ApiException(400, "不能取消自己的管理员身份");
            if ("admin".equals(target.role) && !"admin".equals(role) && repo.countAdmins() <= 1) {
                throw new ApiException(400, "至少要保留一个管理员");
            }
            patch.put("role", role);
        }
        if (b.containsKey("status")) {
            String status = "disabled".equals(strVal(b, "status")) ? "disabled" : "active";
            if (isSelf && "disabled".equals(status)) throw new ApiException(400, "不能停用自己的账户");
            if ("active".equals(target.status) && "disabled".equals(status) && "admin".equals(target.role)
                    && repo.countAdmins() <= 1) {
                throw new ApiException(400, "至少要保留一个启用的管理员");
            }
            patch.put("status", status);
            if ("disabled".equals(status)) repo.purgeSessionsOf(id);
        }
        if (b.containsKey("perms")) {
            patch.put("perms", Perms.clean(b.get("perms")));
        }
        if (patch.isEmpty()) throw new ApiException(400, "没有需要修改的内容");
        repo.updateUser(id, patch);
        Map<String, Object> logged = new LinkedHashMap<String, Object>(patch);
        if (logged.containsKey("perms")) logged.put("perms", "隐藏 " + Perms.count(logged.get("perms")) + " 项");
        repo.logChange(c.user.id, "user.update", target.username + " · " + Json.stringify(logged), clientIp(c));
        Map<String, Object> row = repo.findUserAdminRow(id);
        Map<String, Object> out = new LinkedHashMap<String, Object>();
        out.put("ok", Boolean.TRUE);
        out.put("user", row);
        return writeJson(c, 200, out);
    }

    private int handleUserResetPassword(Ctx c, long id) throws IOException, SQLException {
        User target = repo.findUserById(id);
        if (target == null) throw new ApiException(404, "用户不存在");
        Map<String, Object> b = body(c);
        String pwd = strVal(b, "password");
        assertPassword(pwd, target.username);
        repo.updatePassword(id, pwd);
        repo.logChange(c.user.id, "user.password", "重置 " + target.username + " 的密码", clientIp(c));
        Map<String, Object> out = new LinkedHashMap<String, Object>();
        out.put("ok", Boolean.TRUE);
        out.put("message", "已重置「" + target.username + "」的密码");
        return writeJson(c, 200, out);
    }

    private int handleUserDelete(Ctx c, long id) throws IOException, SQLException {
        if (id == c.user.id) throw new ApiException(400, "不能删除当前登录的账户");
        User target = repo.findUserById(id);
        if (target == null) throw new ApiException(404, "用户不存在");
        if ("admin".equals(target.role) && "active".equals(target.status) && repo.countAdmins() <= 1) {
            throw new ApiException(400, "至少要保留一个管理员");
        }
        repo.deleteUser(id);
        repo.logChange(c.user.id, "user.delete", "删除 " + target.username, clientIp(c));
        Map<String, Object> out = new LinkedHashMap<String, Object>();
        out.put("ok", Boolean.TRUE);
        out.put("message", "已删除「" + target.username + "」及其台账数据");
        return writeJson(c, 200, out);
    }
}
