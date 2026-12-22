package com.ledger.db;

import com.ledger.config.AppConfig;
import com.ledger.db.Models.DocsData;
import com.ledger.db.Models.DocRow;
import com.ledger.db.Models.EventRow;
import com.ledger.db.Models.SessionInfo;
import com.ledger.db.Models.SessionRow;
import com.ledger.db.Models.StateDoc;
import com.ledger.db.Models.User;
import com.ledger.util.ApiException;
import com.ledger.util.Json;
import com.ledger.util.Passwords;
import com.ledger.util.Perms;

import java.io.IOException;
import java.io.Reader;
import java.io.StringReader;
import java.nio.charset.StandardCharsets;
import java.sql.Clob;
import java.sql.Connection;
import java.sql.Date;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.sql.Types;
import java.text.SimpleDateFormat;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** 数据访问层（Oracle JDBC） */
public class Repository {
    public static final int MAX_DOCS = 400;
    public static final int MAX_EVENTS = 800;

    private static final String USER_COLS =
            "ID, USERNAME, DISPLAY_NAME, ROLE, STATUS, CREATED_BY, PERMS, PWD_ALGO, PWD_SALT, PWD_HASH, " +
            "CREATED_AT, PWD_CHANGED_AT, LAST_LOGIN_AT, LOGIN_COUNT";

    private static final String USER_ROW_SELECT =
            "SELECT u.ID, u.USERNAME, u.DISPLAY_NAME, u.ROLE, u.STATUS, u.CREATED_AT, u.LAST_LOGIN_AT, u.LOGIN_COUNT, u.PERMS, " +
            " (SELECT COUNT(*) FROM ledger_state s WHERE s.USER_ID = u.ID) AS HAS_STATE," +
            " (SELECT COUNT(*) FROM doc_item d WHERE d.USER_ID = u.ID) AS DOCS," +
            " (SELECT COUNT(*) FROM calendar_event e WHERE e.USER_ID = u.ID) AS EVENTS," +
            " (SELECT COUNT(*) FROM user_session x WHERE x.USER_ID = u.ID AND x.EXPIRES_AT > SYSDATE) AS SESSIONS" +
            " FROM app_user u";

    /* ---------------------------------------------------------------- 工具 */

    private static String fmtTs(Timestamp ts) {
        if (ts == null) return null;
        return new SimpleDateFormat("yyyy-MM-dd HH:mm:ss").format(ts);
    }

    private static String fmtDate(Date d) {
        if (d == null) return null;
        return new SimpleDateFormat("yyyy-MM-dd").format(d);
    }

    private static String readClob(ResultSet rs, String col) throws SQLException, IOException {
        Clob clob = rs.getClob(col);
        if (clob == null) return null;
        try {
            Reader r = clob.getCharacterStream();
            StringBuilder sb = new StringBuilder();
            char[] buf = new char[8192];
            int n;
            while ((n = r.read(buf)) >= 0) sb.append(buf, 0, n);
            r.close();
            return sb.toString();
        } finally {
            try { clob.free(); } catch (Exception ignored) {}
        }
    }

    private static void setClob(PreparedStatement ps, int idx, String value) throws SQLException {
        if (value == null) {
            ps.setNull(idx, Types.CLOB);
        } else {
            ps.setCharacterStream(idx, new StringReader(value), (long) value.length());
        }
    }

    private static void setVarchar(PreparedStatement ps, int idx, String value) throws SQLException {
        if (value == null) ps.setNull(idx, Types.VARCHAR);
        else ps.setString(idx, value);
    }

    private static String str(Object v, int max) {
        String s = v == null ? "" : String.valueOf(v);
        if (s.length() > max) s = s.substring(0, max);
        return s.trim();
    }

    private static String isoDate(Object v) {
        String s = v == null ? "" : String.valueOf(v);
        if (s.matches("^\\d{4}-\\d{2}-\\d{2}$")) {
            try {
                Date.valueOf(s);
                return s;
            } catch (IllegalArgumentException ignored) { /* 非法日期回退为今天 */ }
        }
        return Instant.now().atOffset(ZoneOffset.UTC).toLocalDate().toString();
    }

    /* ---------------------------------------------------------------- 账户 */

    public long countUsers() throws SQLException {
        try (Connection conn = Database.getConnection();
             PreparedStatement ps = conn.prepareStatement("SELECT COUNT(*) FROM app_user");
             ResultSet rs = ps.executeQuery()) {
            return rs.next() ? rs.getLong(1) : 0L;
        }
    }

    public User findUserEarliest() throws SQLException {
        try (Connection conn = Database.getConnection();
             PreparedStatement ps = conn.prepareStatement(
                     "SELECT * FROM (SELECT " + USER_COLS + " FROM app_user ORDER BY ID) WHERE ROWNUM = 1");
             ResultSet rs = ps.executeQuery()) {
            return rs.next() ? mapUser(rs) : null;
        }
    }

    public User findUserById(long id) throws SQLException {
        try (Connection conn = Database.getConnection();
             PreparedStatement ps = conn.prepareStatement(
                     "SELECT " + USER_COLS + " FROM app_user WHERE ID = ?")) {
            ps.setLong(1, id);
            try (ResultSet rs = ps.executeQuery()) {
                return rs.next() ? mapUser(rs) : null;
            }
        }
    }

    public User findUserByUsername(String username) throws SQLException {
        try (Connection conn = Database.getConnection();
             PreparedStatement ps = conn.prepareStatement(
                     "SELECT " + USER_COLS + " FROM app_user WHERE USERNAME = ?")) {
            ps.setString(1, username == null ? "" : username);
            try (ResultSet rs = ps.executeQuery()) {
                return rs.next() ? mapUser(rs) : null;
            }
        }
    }

    private User mapUser(ResultSet rs) throws SQLException {
        User u = new User();
        u.id = rs.getLong("ID");
        u.username = rs.getString("USERNAME");
        u.displayName = rs.getString("DISPLAY_NAME");
        u.role = rs.getString("ROLE");
        u.status = rs.getString("STATUS");
        long cb = rs.getLong("CREATED_BY");
        u.createdBy = rs.wasNull() ? null : cb;
        try { u.permsJson = readClob(rs, "PERMS"); } catch (IOException e) { u.permsJson = null; }
        u.pwdAlgo = rs.getString("PWD_ALGO");
        u.pwdSalt = rs.getString("PWD_SALT");
        u.pwdHash = rs.getString("PWD_HASH");
        Timestamp ct = rs.getTimestamp("CREATED_AT");
        u.createdAt = fmtTs(ct);
        u.pwdChangedAt = fmtTs(rs.getTimestamp("PWD_CHANGED_AT"));
        u.lastLoginAt = fmtTs(rs.getTimestamp("LAST_LOGIN_AT"));
        u.loginCount = rs.getLong("LOGIN_COUNT");
        return u;
    }

    public List<Map<String, Object>> listUsers() throws SQLException {
        List<Map<String, Object>> out = new ArrayList<Map<String, Object>>();
        try (Connection conn = Database.getConnection();
             PreparedStatement ps = conn.prepareStatement(USER_ROW_SELECT + " ORDER BY u.ID");
             ResultSet rs = ps.executeQuery()) {
            while (rs.next()) out.add(mapAdminRow(rs));
        }
        return out;
    }

    public Map<String, Object> findUserAdminRow(long id) throws SQLException {
        try (Connection conn = Database.getConnection();
             PreparedStatement ps = conn.prepareStatement(USER_ROW_SELECT + " WHERE u.ID = ?")) {
            ps.setLong(1, id);
            try (ResultSet rs = ps.executeQuery()) {
                return rs.next() ? mapAdminRow(rs) : null;
            }
        }
    }

    private Map<String, Object> mapAdminRow(ResultSet rs) throws SQLException {
        String permsJson;
        try { permsJson = readClob(rs, "PERMS"); } catch (IOException e) { permsJson = null; }
        Map<String, Object> perms = Perms.parse(permsJson);
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("id", rs.getLong("ID"));
        m.put("username", rs.getString("USERNAME"));
        m.put("displayName", rs.getString("DISPLAY_NAME"));
        m.put("role", "admin".equals(rs.getString("ROLE")) ? "admin" : "member");
        m.put("status", "disabled".equals(rs.getString("STATUS")) ? "disabled" : "active");
        m.put("createdAt", fmtTs(rs.getTimestamp("CREATED_AT")));
        m.put("lastLoginAt", fmtTs(rs.getTimestamp("LAST_LOGIN_AT")));
        m.put("loginCount", rs.getLong("LOGIN_COUNT"));
        m.put("perms", perms);
        m.put("permCount", Perms.count(perms));
        m.put("hasState", rs.getLong("HAS_STATE") > 0);
        m.put("docs", rs.getLong("DOCS"));
        m.put("events", rs.getLong("EVENTS"));
        m.put("sessions", rs.getLong("SESSIONS"));
        return m;
    }

    public long countAdmins() throws SQLException {
        try (Connection conn = Database.getConnection();
             PreparedStatement ps = conn.prepareStatement(
                     "SELECT COUNT(*) FROM app_user WHERE ROLE = 'admin' AND STATUS = 'active'");
             ResultSet rs = ps.executeQuery()) {
            return rs.next() ? rs.getLong(1) : 0L;
        }
    }

    public long createUser(String username, String displayName, String role, String password, Long createdBy) throws SQLException {
        Passwords.Hashed pwd = Passwords.hashPassword(password == null ? "" : password);
        String sql = "BEGIN INSERT INTO app_user (ID, USERNAME, DISPLAY_NAME, ROLE, STATUS, CREATED_BY, PWD_ALGO, PWD_SALT, PWD_HASH) " +
                "VALUES (app_user_seq.NEXTVAL, ?, ?, ?, 'active', ?, ?, ?, ?) RETURNING ID INTO ?; END;";
        try (Connection conn = Database.getConnection();
             java.sql.CallableStatement cs = conn.prepareCall(sql)) {
            cs.setString(1, username);
            setVarchar(cs, 2, displayName);
            cs.setString(3, role);
            if (createdBy == null) cs.setNull(4, Types.NUMERIC);
            else cs.setLong(4, createdBy);
            cs.setString(5, pwd.algo);
            cs.setString(6, pwd.salt);
            cs.setString(7, pwd.hash);
            cs.registerOutParameter(8, Types.NUMERIC);
            cs.execute();
            return cs.getLong(8);
        }
    }

    /** patch 支持 displayName / role / status / perms */
    public boolean updateUser(long id, Map<String, Object> patch) throws SQLException {
        List<String> sets = new ArrayList<String>();
        List<String> kinds = new ArrayList<String>();
        List<Object> args = new ArrayList<Object>();
        if (patch.containsKey("role")) {
            sets.add("ROLE = ?");
            kinds.add("str");
            args.add("admin".equals(patch.get("role")) ? "admin" : "member");
        }
        if (patch.containsKey("status")) {
            sets.add("STATUS = ?");
            kinds.add("str");
            args.add("disabled".equals(patch.get("status")) ? "disabled" : "active");
        }
        if (patch.containsKey("displayName")) {
            sets.add("DISPLAY_NAME = ?");
            kinds.add("str");
            Object dn = patch.get("displayName");
            args.add(dn == null ? null : String.valueOf(dn));
        }
        if (patch.containsKey("perms")) {
            sets.add("PERMS = ?");
            kinds.add("clob");
            Object p = patch.get("perms");
            args.add(p == null ? null : Json.stringify(p));
        }
        if (sets.isEmpty()) return false;
        StringBuilder sql = new StringBuilder("UPDATE app_user SET ");
        for (int i = 0; i < sets.size(); i++) {
            if (i > 0) sql.append(", ");
            sql.append(sets.get(i));
        }
        sql.append(" WHERE ID = ?");
        try (Connection conn = Database.getConnection();
             PreparedStatement ps = conn.prepareStatement(sql.toString())) {
            int idx = 1;
            for (int i = 0; i < args.size(); i++) {
                Object a = args.get(i);
                if ("clob".equals(kinds.get(i))) {
                    setClob(ps, idx, (String) a);
                } else {
                    setVarchar(ps, idx, (String) a);
                }
                idx++;
            }
            ps.setLong(idx, id);
            ps.executeUpdate();
        }
        return true;
    }

    public void deleteUser(long id) throws SQLException {
        try (Connection conn = Database.getConnection()) {
            conn.setAutoCommit(false);
            try {
                try (PreparedStatement ps = conn.prepareStatement("DELETE FROM change_log WHERE USER_ID = ?")) {
                    ps.setLong(1, id);
                    ps.executeUpdate();
                }
                try (PreparedStatement ps = conn.prepareStatement("DELETE FROM app_user WHERE ID = ?")) {
                    ps.setLong(1, id);
                    ps.executeUpdate();
                }
                conn.commit();
            } catch (SQLException e) {
                conn.rollback();
                throw e;
            } finally {
                conn.setAutoCommit(true);
            }
        }
    }

    public void updatePassword(long userId, String plain) throws SQLException {
        Passwords.Hashed pwd = Passwords.hashPassword(plain == null ? "" : plain);
        try (Connection conn = Database.getConnection()) {
            conn.setAutoCommit(false);
            try {
                try (PreparedStatement ps = conn.prepareStatement(
                        "UPDATE app_user SET PWD_ALGO = ?, PWD_SALT = ?, PWD_HASH = ?, PWD_CHANGED_AT = SYSDATE WHERE ID = ?")) {
                    ps.setString(1, pwd.algo);
                    ps.setString(2, pwd.salt);
                    ps.setString(3, pwd.hash);
                    ps.setLong(4, userId);
                    ps.executeUpdate();
                }
                try (PreparedStatement ps = conn.prepareStatement("DELETE FROM user_session WHERE USER_ID = ?")) {
                    ps.setLong(1, userId);
                    ps.executeUpdate();
                }
                conn.commit();
            } catch (SQLException e) {
                conn.rollback();
                throw e;
            } finally {
                conn.setAutoCommit(true);
            }
        }
    }

    public boolean checkPassword(User user, String plain) {
        if (user == null) return false;
        return Passwords.verifyPassword(plain, user.pwdSalt, user.pwdHash);
    }

    public void touchLogin(long userId) throws SQLException {
        try (Connection conn = Database.getConnection();
             PreparedStatement ps = conn.prepareStatement(
                     "UPDATE app_user SET LAST_LOGIN_AT = SYSDATE, LOGIN_COUNT = LOGIN_COUNT + 1 WHERE ID = ?")) {
            ps.setLong(1, userId);
            ps.executeUpdate();
        }
    }

    /* ---------------------------------------------------------------- 会话 */

    public SessionInfo createSession(long userId, boolean remember, String ip, String ua) throws SQLException {
        SessionInfo info = new SessionInfo();
        info.token = Passwords.newToken();
        info.remember = remember;
        int hours = remember ? AppConfig.rememberDays() * 24 : AppConfig.idleHours();
        info.maxAgeMs = remember ? Long.valueOf(hours * 3600L * 1000L) : null;
        String ipVal = ip == null || ip.isEmpty() ? null : (ip.length() > 45 ? ip.substring(0, 45) : ip);
        String uaVal = ua == null ? null : (ua.length() > 255 ? ua.substring(0, 255) : ua);
        try (Connection conn = Database.getConnection();
             PreparedStatement ps = conn.prepareStatement(
                     "INSERT INTO user_session (TOKEN, USER_ID, REMEMBER_ME, IP, USER_AGENT, EXPIRES_AT) " +
                     "VALUES (?, ?, ?, ?, ?, SYSDATE + ? / 24)")) {
            ps.setString(1, info.token);
            ps.setLong(2, userId);
            ps.setInt(3, remember ? 1 : 0);
            setVarchar(ps, 4, ipVal);
            setVarchar(ps, 5, uaVal);
            ps.setDouble(6, hours);
            ps.executeUpdate();
        }
        return info;
    }

    public SessionRow findSession(String token) throws SQLException {
        if (token == null || token.isEmpty()) return null;
        String sql = "SELECT s.TOKEN, s.USER_ID, s.REMEMBER_ME, u.USERNAME, u.ROLE, u.STATUS, u.DISPLAY_NAME, u.PERMS " +
                "FROM user_session s JOIN app_user u ON u.ID = s.USER_ID " +
                "WHERE s.TOKEN = ? AND s.EXPIRES_AT > SYSDATE AND u.STATUS = 'active' AND ROWNUM = 1";
        try (Connection conn = Database.getConnection()) {
            SessionRow row = null;
            try (PreparedStatement ps = conn.prepareStatement(sql)) {
                ps.setString(1, token);
                try (ResultSet rs = ps.executeQuery()) {
                    if (rs.next()) {
                        row = new SessionRow();
                        row.token = rs.getString("TOKEN");
                        row.userId = rs.getLong("USER_ID");
                        row.remember = rs.getInt("REMEMBER_ME") != 0;
                        row.username = rs.getString("USERNAME");
                        row.role = rs.getString("ROLE");
                        row.status = rs.getString("STATUS");
                        row.displayName = rs.getString("DISPLAY_NAME");
                        try { row.permsJson = readClob(rs, "PERMS"); } catch (IOException e) { row.permsJson = null; }
                    }
                }
            }
            if (row != null) {
                try (PreparedStatement ps = conn.prepareStatement(
                        "UPDATE user_session SET LAST_SEEN_AT = SYSDATE WHERE TOKEN = ?")) {
                    ps.setString(1, token);
                    ps.executeUpdate();
                } catch (SQLException ignored) { /* 忽略 */ }
            }
            return row;
        }
    }

    public void deleteSession(String token) throws SQLException {
        if (token == null || token.isEmpty()) return;
        try (Connection conn = Database.getConnection();
             PreparedStatement ps = conn.prepareStatement("DELETE FROM user_session WHERE TOKEN = ?")) {
            ps.setString(1, token);
            ps.executeUpdate();
        }
    }

    public void purgeSessionsOf(long userId) throws SQLException {
        try (Connection conn = Database.getConnection();
             PreparedStatement ps = conn.prepareStatement("DELETE FROM user_session WHERE USER_ID = ?")) {
            ps.setLong(1, userId);
            ps.executeUpdate();
        }
    }

    public void purgeExpiredSessions() throws SQLException {
        try (Connection conn = Database.getConnection();
             PreparedStatement ps = conn.prepareStatement("DELETE FROM user_session WHERE EXPIRES_AT <= SYSDATE")) {
            ps.executeUpdate();
        }
    }

    /* ------------------------------------------------------- 台账主快照 / 资料 */

    private DocsData readDocs(long userId) throws SQLException {
        DocsData data = new DocsData();
        data.doc = new ArrayList<Map<String, Object>>();
        data.testDocs = new ArrayList<Map<String, Object>>();
        data.envs = new ArrayList<Map<String, Object>>();
        String sql = "SELECT ID, KIND, TITLE, BODY, URL, ENV, ITEM_DATE FROM doc_item WHERE USER_ID = ? " +
                "ORDER BY ITEM_DATE DESC, UPDATED_AT DESC";
        try (Connection conn = Database.getConnection();
             PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setLong(1, userId);
            try (ResultSet rs = ps.executeQuery()) {
                while (rs.next()) {
                    String kind = rs.getString("KIND");
                    List<Map<String, Object>> target;
                    if ("doc".equals(kind)) target = data.doc;
                    else if ("test".equals(kind)) target = data.testDocs;
                    else if ("env".equals(kind)) target = data.envs;
                    else continue;
                    String body;
                    try { body = readClob(rs, "BODY"); } catch (IOException e) { body = null; }
                    if (body == null) body = "";
                    String url = rs.getString("URL");
                    Map<String, Object> m = new LinkedHashMap<String, Object>();
                    m.put("id", rs.getString("ID"));
                    m.put("title", rs.getString("TITLE"));
                    m.put("body", body);
                    m.put("url", url == null ? "" : url);
                    m.put("env", rs.getString("ENV"));
                    m.put("at", fmtDate(rs.getDate("ITEM_DATE")));
                    target.add(m);
                }
            }
        }
        return data;
    }

    private List<Map<String, Object>> readEvents(long userId) throws SQLException {
        List<Map<String, Object>> out = new ArrayList<Map<String, Object>>();
        String sql = "SELECT ID, EVENT_DATE, TITLE, KIND, SOURCE FROM calendar_event WHERE USER_ID = ? " +
                "ORDER BY EVENT_DATE, CREATED_AT";
        try (Connection conn = Database.getConnection();
             PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setLong(1, userId);
            try (ResultSet rs = ps.executeQuery()) {
                while (rs.next()) {
                    Map<String, Object> m = new LinkedHashMap<String, Object>();
                    m.put("id", rs.getString("ID"));
                    m.put("date", fmtDate(rs.getDate("EVENT_DATE")));
                    m.put("title", rs.getString("TITLE"));
                    m.put("kind", rs.getString("KIND"));
                    m.put("source", rs.getString("SOURCE"));
                    out.add(m);
                }
            }
        }
        return out;
    }

    public StateDoc getStateDoc(long userId) throws SQLException {
        DocsData docs = readDocs(userId);
        List<Map<String, Object>> events = readEvents(userId);
        StateDoc out = new StateDoc();
        out.docs = docs;
        out.events = events;
        out.rev = 0;
        out.savedAt = null;
        out.state = null;
        String sql = "SELECT REV, PAYLOAD, UPDATED_AT FROM ledger_state WHERE USER_ID = ?";
        try (Connection conn = Database.getConnection();
             PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setLong(1, userId);
            try (ResultSet rs = ps.executeQuery()) {
                if (rs.next()) {
                    out.rev = rs.getLong("REV");
                    out.savedAt = fmtTs(rs.getTimestamp("UPDATED_AT"));
                    String payloadJson;
                    try { payloadJson = readClob(rs, "PAYLOAD"); } catch (IOException e) { payloadJson = null; }
                    if (payloadJson != null) {
                        Map<String, Object> payload = Json.asMap(Json.parse(payloadJson));
                        if (payload == null) payload = new LinkedHashMap<String, Object>();
                        Map<String, Object> state = new LinkedHashMap<String, Object>(payload);
                        state.put("docs", docs.doc);
                        state.put("testDocs", docs.testDocs);
                        state.put("envs", docs.envs);
                        state.put("events", events);
                        out.state = state;
                    }
                }
            }
        }
        return out;
    }

    private List<DocRow> collectDocs(Map<String, Object> payload) {
        List<DocRow> rows = new ArrayList<DocRow>();
        String[][] kinds = {{"docs", "doc"}, {"testDocs", "test"}, {"envs", "env"}};
        for (String[] pair : kinds) {
            List<Object> list = Json.asList(payload.get(pair[0]));
            if (list == null) continue;
            int limit = Math.min(list.size(), MAX_DOCS);
            for (int i = 0; i < limit; i++) {
                Map<String, Object> it = Json.asMap(list.get(i));
                if (it == null) continue;
                String title = str(it.get("title"), 200);
                String body = str(it.get("body"), 20000);
                String url = str(it.get("url"), 1000);
                if (title.isEmpty() && body.isEmpty() && url.isEmpty()) continue;
                String id = it.get("id") == null ? "" : String.valueOf(it.get("id"));
                if (!id.matches("^[A-Za-z0-9_-]{1,24}$")) id = Passwords.randomId8();
                String env = it.get("env") == null ? "" : String.valueOf(it.get("env"));
                if (!("dev".equals(env) || "test".equals(env) || "prod".equals(env) || "other".equals(env))) env = "other";
                DocRow r = new DocRow();
                r.id = id;
                r.kind = pair[1];
                if (title.isEmpty()) {
                    String stripped = url.replaceFirst("(?i)^https?://", "");
                    title = stripped.length() > 200 ? stripped.substring(0, 200) : stripped;
                    if (title.isEmpty()) title = "未命名";
                }
                r.title = title;
                r.body = body;
                r.url = url;
                r.env = env;
                r.itemDate = isoDate(it.get("at"));
                rows.add(r);
            }
        }
        return rows;
    }

    private List<EventRow> collectEvents(Map<String, Object> payload) {
        List<EventRow> rows = new ArrayList<EventRow>();
        List<Object> list = Json.asList(payload.get("events"));
        if (list == null) return rows;
        int limit = Math.min(list.size(), MAX_EVENTS);
        for (int i = 0; i < limit; i++) {
            Map<String, Object> e = Json.asMap(list.get(i));
            if (e == null) continue;
            String date = e.get("date") == null ? "" : String.valueOf(e.get("date"));
            if (!date.matches("^\\d{4}-\\d{2}-\\d{2}$")) continue;
            try { Date.valueOf(date); } catch (IllegalArgumentException ex) { continue; }
            String title = str(e.get("title"), 200);
            if (title.isEmpty()) continue;
            String id = e.get("id") == null ? "" : String.valueOf(e.get("id"));
            if (!id.matches("^[A-Za-z0-9_-]{1,24}$")) id = Passwords.randomId8();
            String kind = e.get("kind") == null ? "" : String.valueOf(e.get("kind"));
            if (!("note".equals(kind) || "pay".equals(kind) || "other".equals(kind))) kind = "note";
            String source = "bulk".equals(e.get("source")) ? "bulk" : "manual";
            EventRow r = new EventRow();
            r.id = id;
            r.eventDate = date;
            r.title = title;
            r.kind = kind;
            r.source = source;
            rows.add(r);
        }
        return rows;
    }

    public Map<String, Object> saveStateDoc(long userId, Object payloadObj, String ip) throws SQLException {
        Map<String, Object> payload = Json.asMap(payloadObj);
        if (payload == null) throw new ApiException(400, "台账数据格式不正确");

        List<DocRow> docs = collectDocs(payload);
        List<EventRow> events = collectEvents(payload);

        Map<String, Object> main = new LinkedHashMap<String, Object>(payload);
        main.remove("docs");
        main.remove("testDocs");
        main.remove("envs");
        main.remove("events");
        String json = Json.stringify(main);
        byte[] jsonBytes = json.getBytes(StandardCharsets.UTF_8);
        if (jsonBytes.length > 3 * 1024 * 1024) throw new ApiException(413, "台账数据过大（>3MB），请检查导入内容");

        String ipVal = ip == null || ip.isEmpty() ? null : (ip.length() > 45 ? ip.substring(0, 45) : ip);
        long rev = 0;
        try (Connection conn = Database.getConnection()) {
            conn.setAutoCommit(false);
            try {
                int updated;
                try (PreparedStatement ps = conn.prepareStatement(
                        "UPDATE ledger_state SET REV = REV + 1, PAYLOAD = ?, PAYLOAD_BYTES = ?, UPDATED_AT = SYSDATE WHERE USER_ID = ?")) {
                    setClob(ps, 1, json);
                    ps.setInt(2, jsonBytes.length);
                    ps.setLong(3, userId);
                    updated = ps.executeUpdate();
                }
                if (updated == 0) {
                    try (PreparedStatement ps = conn.prepareStatement(
                            "INSERT INTO ledger_state (USER_ID, REV, PAYLOAD, PAYLOAD_BYTES) VALUES (?, 1, ?, ?)")) {
                        ps.setLong(1, userId);
                        setClob(ps, 2, json);
                        ps.setInt(3, jsonBytes.length);
                        ps.executeUpdate();
                    }
                }
                try (PreparedStatement ps = conn.prepareStatement("SELECT REV FROM ledger_state WHERE USER_ID = ?")) {
                    ps.setLong(1, userId);
                    try (ResultSet rs = ps.executeQuery()) {
                        if (rs.next()) rev = rs.getLong(1);
                    }
                }

                try (PreparedStatement ps = conn.prepareStatement("DELETE FROM doc_item WHERE USER_ID = ?")) {
                    ps.setLong(1, userId);
                    ps.executeUpdate();
                }
                if (!docs.isEmpty()) {
                    try (PreparedStatement ps = conn.prepareStatement(
                            "INSERT INTO doc_item (ID, USER_ID, KIND, TITLE, BODY, URL, ENV, ITEM_DATE) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")) {
                        for (DocRow d : docs) {
                            ps.setString(1, d.id);
                            ps.setLong(2, userId);
                            ps.setString(3, d.kind);
                            ps.setString(4, d.title);
                            setClob(ps, 5, d.body);
                            setVarchar(ps, 6, d.url == null || d.url.isEmpty() ? null : d.url);
                            ps.setString(7, d.env);
                            ps.setDate(8, Date.valueOf(d.itemDate));
                            /* Oracle 驱动不支持带流绑定的 addBatch，逐条写入 */
                            ps.executeUpdate();
                        }
                    }
                }

                try (PreparedStatement ps = conn.prepareStatement("DELETE FROM calendar_event WHERE USER_ID = ?")) {
                    ps.setLong(1, userId);
                    ps.executeUpdate();
                }
                if (!events.isEmpty()) {
                    try (PreparedStatement ps = conn.prepareStatement(
                            "INSERT INTO calendar_event (ID, USER_ID, EVENT_DATE, TITLE, KIND, SOURCE) VALUES (?, ?, ?, ?, ?, ?)")) {
                        for (EventRow e : events) {
                            ps.setString(1, e.id);
                            ps.setLong(2, userId);
                            ps.setDate(3, Date.valueOf(e.eventDate));
                            ps.setString(4, e.title);
                            ps.setString(5, e.kind);
                            ps.setString(6, e.source);
                            ps.executeUpdate();
                        }
                    }
                }

                try (PreparedStatement ps = conn.prepareStatement(
                        "INSERT INTO change_log (ID, USER_ID, ACTION, DETAIL, IP) VALUES (change_log_seq.NEXTVAL, ?, ?, ?, ?)")) {
                    ps.setLong(1, userId);
                    ps.setString(2, "state.save");
                    ps.setString(3, ("rev=" + rev + " docs=" + docs.size() + " events=" + events.size()));
                    setVarchar(ps, 4, ipVal);
                    ps.executeUpdate();
                }
                conn.commit();
            } catch (SQLException e) {
                try { conn.rollback(); } catch (SQLException ignored) {}
                throw e;
            } catch (RuntimeException e) {
                try { conn.rollback(); } catch (SQLException ignored) {}
                throw e;
            } finally {
                try { conn.setAutoCommit(true); } catch (SQLException ignored) {}
            }
        }
        Map<String, Object> result = new LinkedHashMap<String, Object>();
        result.put("rev", rev);
        result.put("savedAt", Instant.now().toString());
        result.put("docs", docs.size());
        result.put("events", events.size());
        return result;
    }

    public Map<String, Object> stats(long userId) throws SQLException {
        String sql = "SELECT (SELECT COUNT(*) FROM doc_item WHERE USER_ID = ?) AS DOCS, " +
                "(SELECT COUNT(*) FROM calendar_event WHERE USER_ID = ?) AS EVENTS, " +
                "(SELECT COUNT(*) FROM ledger_state WHERE USER_ID = ?) AS SNAPSHOTS FROM DUAL";
        try (Connection conn = Database.getConnection();
             PreparedStatement ps = conn.prepareStatement(sql)) {
            ps.setLong(1, userId);
            ps.setLong(2, userId);
            ps.setLong(3, userId);
            try (ResultSet rs = ps.executeQuery()) {
                Map<String, Object> m = new LinkedHashMap<String, Object>();
                if (rs.next()) {
                    m.put("docs", rs.getLong("DOCS"));
                    m.put("events", rs.getLong("EVENTS"));
                    m.put("snapshots", rs.getLong("SNAPSHOTS"));
                }
                return m;
            }
        }
    }

    public void logChange(Long userId, String action, String detail, String ip) {
        String sql = "INSERT INTO change_log (ID, USER_ID, ACTION, DETAIL, IP) VALUES (change_log_seq.NEXTVAL, ?, ?, ?, ?)";
        try (Connection conn = Database.getConnection();
             PreparedStatement ps = conn.prepareStatement(sql)) {
            if (userId == null) ps.setNull(1, Types.NUMERIC);
            else ps.setLong(1, userId);
            String a = action == null ? "" : action;
            if (a.length() > 32) a = a.substring(0, 32);
            String d = detail == null ? "" : detail;
            if (d.length() > 255) d = d.substring(0, 255);
            String i = ip == null ? "" : ip;
            if (i.length() > 45) i = i.substring(0, 45);
            ps.setString(2, a);
            setVarchar(ps, 3, d.isEmpty() ? null : d);
            setVarchar(ps, 4, i.isEmpty() ? null : i);
            ps.executeUpdate();
        } catch (Exception ignored) {
            /* 审计失败不影响主流程 */
        }
    }

    /** 读取 APP_META 的单个配置值，不存在返回 null */
    public String getMeta(String key) throws SQLException {
        try (Connection conn = Database.getConnection();
             PreparedStatement ps = conn.prepareStatement("SELECT V FROM app_meta WHERE K = ?")) {
            ps.setString(1, key);
            try (ResultSet rs = ps.executeQuery()) {
                return rs.next() ? rs.getString(1) : null;
            }
        }
    }

    /** 写入或更新 APP_META 配置值 */
    public void setMeta(String key, String value) throws SQLException {
        try (Connection conn = Database.getConnection()) {
            int n;
            try (PreparedStatement ps = conn.prepareStatement(
                    "UPDATE app_meta SET V = ?, UPDATED_AT = SYSDATE WHERE K = ?")) {
                setVarchar(ps, 1, value);
                ps.setString(2, key);
                n = ps.executeUpdate();
            }
            if (n == 0) {
                try (PreparedStatement ps = conn.prepareStatement(
                        "INSERT INTO app_meta (K, V, UPDATED_AT) VALUES (?, ?, SYSDATE)")) {
                    ps.setString(1, key);
                    setVarchar(ps, 2, value);
                    ps.executeUpdate();
                }
            }
        }
    }

    /** 健康检查 */
    public Map<String, Object> health() throws SQLException {
        String server = "Oracle";
        String database = AppConfig.dbUser();
        String now = "";
        try (Connection conn = Database.getConnection()) {
            try (PreparedStatement ps = conn.prepareStatement(
                    "SELECT VERSION FROM PRODUCT_COMPONENT_VERSION WHERE UPPER(PRODUCT) LIKE 'ORACLE%' AND ROWNUM = 1");
                 ResultSet rs = ps.executeQuery()) {
                if (rs.next()) server = rs.getString(1);
            } catch (SQLException ignored) { /* 权限不足时保留默认 */ }
            try (PreparedStatement ps = conn.prepareStatement(
                    "SELECT SYS_CONTEXT('USERENV', 'CURRENT_SCHEMA') FROM DUAL");
                 ResultSet rs = ps.executeQuery()) {
                if (rs.next()) database = rs.getString(1);
            } catch (SQLException ignored) { /* 忽略 */ }
            try (PreparedStatement ps = conn.prepareStatement(
                    "SELECT TO_CHAR(SYSDATE, 'YYYY-MM-DD HH24:MI:SS') FROM DUAL");
                 ResultSet rs = ps.executeQuery()) {
                if (rs.next()) now = rs.getString(1);
            }
            long users = 0, docs = 0, events = 0;
            try (PreparedStatement ps = conn.prepareStatement(
                    "SELECT (SELECT COUNT(*) FROM app_user) AS U, (SELECT COUNT(*) FROM doc_item) AS D, " +
                    "(SELECT COUNT(*) FROM calendar_event) AS E FROM DUAL");
                 ResultSet rs = ps.executeQuery()) {
                if (rs.next()) {
                    users = rs.getLong("U");
                    docs = rs.getLong("D");
                    events = rs.getLong("E");
                }
            }
            String schemaVersion = null;
            try (PreparedStatement ps = conn.prepareStatement("SELECT V FROM app_meta WHERE K = 'schema_version'");
                 ResultSet rs = ps.executeQuery()) {
                if (rs.next()) schemaVersion = rs.getString(1);
            }
            Map<String, Object> counts = new LinkedHashMap<String, Object>();
            counts.put("users", users);
            counts.put("docs", docs);
            counts.put("events", events);
            Map<String, Object> info = new LinkedHashMap<String, Object>();
            info.put("ok", Boolean.TRUE);
            info.put("server", server);
            info.put("database", database);
            info.put("now", now);
            info.put("counts", counts);
            info.put("schemaVersion", schemaVersion);
            return info;
        }
    }
}
