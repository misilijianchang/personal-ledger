package com.ledger.config;

import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.util.Properties;

/**
 * 配置读取：
 *   1. JVM 系统属性（-Ddb.url=... 等）
 *   2. 外部配置文件：-Dledger.config=/path 或环境变量 LEDGER_CONFIG，
 *      默认 ${catalina.base}/conf/personal-ledger.properties
 *   3. 环境变量 DB_URL / DB_USER / DB_PASSWORD
 *   4. 内置默认值
 */
public final class AppConfig {
    private static final Properties PROPS = new Properties();
    private static final Properties VERSION = new Properties();

    static {
        loadVersion();
        loadProps();
    }

    private AppConfig() {}

    private static void loadVersion() {
        InputStream in = null;
        try {
            in = AppConfig.class.getClassLoader().getResourceAsStream("version.properties");
            if (in != null) VERSION.load(new InputStreamReader(in, "UTF-8"));
        } catch (Exception e) {
            /* 忽略，使用默认版本 */
        } finally {
            if (in != null) try { in.close(); } catch (Exception ignored) {}
        }
    }

    private static void loadProps() {
        PROPS.setProperty("db.url", "jdbc:oracle:thin:@//127.0.0.1:1521/ORCLPDB1");
        PROPS.setProperty("db.user", "ledger");
        PROPS.setProperty("db.password", "");
        PROPS.setProperty("session.cookie", "wb_lid");
        PROPS.setProperty("session.rememberDays", "7");
        PROPS.setProperty("session.idleHours", "12");
        PROPS.setProperty("session.secure", "false");
        PROPS.setProperty("github.owner", "misilijianchang");
        PROPS.setProperty("github.repo", "personal-ledger");
        PROPS.setProperty("github.token", "");
        PROPS.setProperty("app.env", "production");

        String path = System.getProperty("ledger.config");
        if (path == null || path.trim().isEmpty()) path = System.getenv("LEDGER_CONFIG");
        if (path == null || path.trim().isEmpty()) {
            String base = System.getProperty("catalina.base");
            if (base != null && !base.isEmpty()) {
                path = new File(base, "conf/personal-ledger.properties").getPath();
            } else {
                path = "/opt/personal-ledger/personal-ledger.properties";
            }
        }
        File f = new File(path);
        if (f.isFile()) {
            InputStream in = null;
            try {
                in = new FileInputStream(f);
                Properties p = new Properties();
                p.load(new InputStreamReader(in, "UTF-8"));
                for (String k : p.stringPropertyNames()) PROPS.setProperty(k, p.getProperty(k));
            } catch (Exception e) {
                System.err.println("[ledger] 读取配置文件失败 " + path + "：" + e.getMessage());
            } finally {
                if (in != null) try { in.close(); } catch (Exception ignored) {}
            }
        } else {
            System.err.println("[ledger] 未找到配置文件 " + path + "，将使用系统属性 / 环境变量 / 默认值");
        }
    }

    private static String get(String key, String envName) {
        String v = System.getProperty(key);
        if (v != null && !v.isEmpty()) return v;
        v = PROPS.getProperty(key);
        if (v != null && !v.isEmpty()) return v;
        if (envName != null) {
            v = System.getenv(envName);
            if (v != null && !v.isEmpty()) return v;
        }
        return PROPS.getProperty(key, "");
    }

    private static int intVal(String v, int dflt) {
        try { return Integer.parseInt(v.trim()); } catch (Exception e) { return dflt; }
    }

    private static boolean boolVal(String v, boolean dflt) {
        if (v == null || v.trim().isEmpty()) return dflt;
        return v.matches("^(?i:1|true|yes|on)$");
    }

    public static String configPath() {
        String path = System.getProperty("ledger.config");
        if (path == null || path.trim().isEmpty()) path = System.getenv("LEDGER_CONFIG");
        if (path == null || path.trim().isEmpty()) {
            String base = System.getProperty("catalina.base");
            path = (base != null && !base.isEmpty())
                    ? new File(base, "conf/personal-ledger.properties").getPath()
                    : "/opt/personal-ledger/personal-ledger.properties";
        }
        return path;
    }

    public static String dbUrl() { return get("db.url", "DB_URL"); }
    public static String dbUser() { return get("db.user", "DB_USER"); }
    public static String dbPassword() { return get("db.password", "DB_PASSWORD"); }
    public static String cookieName() { return get("session.cookie", "SESSION_COOKIE"); }
    public static int rememberDays() { return Math.max(1, intVal(get("session.rememberDays", null), 7)); }
    public static int idleHours() { return Math.max(1, intVal(get("session.idleHours", null), 12)); }
    public static boolean secureCookie() { return boolVal(get("session.secure", null), false); }
    public static String githubOwner() { return get("github.owner", null); }
    public static String githubRepo() { return get("github.repo", null); }
    public static String githubToken() { return get("github.token", null).trim(); }
    public static String appEnv() { return get("app.env", null); }
    public static String version() { return VERSION.getProperty("version", "1.5.1"); }
    public static String build() { return VERSION.getProperty("build", ""); }
    public static String appName() { return "personal-ledger"; }

    /** 脱敏后的数据库地址，日志用 */
    public static String dbUrlSafe() {
        return dbUrl().replaceAll("(?i)(password|pwd)=[^;)]*", "$1=***");
    }
}
