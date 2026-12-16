package com.ledger.db;

import com.ledger.util.Json;
import com.ledger.util.Perms;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public final class Models {
    private Models() {}

    public static class User {
        public long id;
        public String username;
        public String displayName;
        public String role;
        public String status;
        public Long createdBy;
        public String permsJson;
        public String pwdAlgo;
        public String pwdSalt;
        public String pwdHash;
        public String createdAt;
        public String pwdChangedAt;
        public String lastLoginAt;
        public long loginCount;

        public boolean isAdmin() {
            return "admin".equals(role);
        }

        public boolean isDisabled() {
            return "disabled".equals(status);
        }

        public Map<String, Object> publicMap() {
            Map<String, Object> m = new LinkedHashMap<String, Object>();
            m.put("id", id);
            m.put("username", username);
            m.put("displayName", displayName);
            m.put("role", isAdmin() ? "admin" : "member");
            m.put("status", isDisabled() ? "disabled" : "active");
            m.put("perms", Perms.parse(permsJson));
            return m;
        }
    }

    public static class SessionInfo {
        public String token;
        public boolean remember;
        public Long maxAgeMs;
    }

    public static class SessionRow {
        public String token;
        public long userId;
        public boolean remember;
        public String username;
        public String role;
        public String status;
        public String displayName;
        public String permsJson;
    }

    public static class DocsData {
        public List<Map<String, Object>> doc;
        public List<Map<String, Object>> testDocs;
        public List<Map<String, Object>> envs;
    }

    public static class StateDoc {
        public Map<String, Object> state;
        public long rev;
        public String savedAt;
        public DocsData docs;
        public List<Map<String, Object>> events;
    }

    public static class DocRow {
        public String id;
        public String kind;
        public String title;
        public String body;
        public String url;
        public String env;
        public String itemDate;
    }

    public static class EventRow {
        public String id;
        public String eventDate;
        public String title;
        public String kind;
        public String source;
    }

    public static Map<String, Object> stateDocResponse(StateDoc doc) {
        Map<String, Object> m = new LinkedHashMap<String, Object>();
        m.put("ok", Boolean.TRUE);
        m.put("rev", doc.rev);
        m.put("savedAt", doc.savedAt);
        m.put("hasState", doc.state != null);
        m.put("state", doc.state);
        return m;
    }

    static String json(Object o) {
        return Json.stringify(o);
    }
}
