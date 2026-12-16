package com.ledger.db;

import com.ledger.config.AppConfig;

import javax.naming.InitialContext;
import javax.sql.DataSource;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;

/**
 * 数据库连接：
 *   1. 优先使用 Tomcat JNDI 数据源 java:comp/env/jdbc/personalLedger（由 context.xml / ROOT.xml 配置）
 *   2. 未配置或暂不可用时，按 conf/personal-ledger.properties（或环境变量/系统属性）
 *      用 DriverManager 直连 Oracle
 */
public final class Database {
    public static final String JNDI_NAME = "java:comp/env/jdbc/personalLedger";
    private static volatile DataSource jndiDataSource;
    private static volatile boolean notBound;
    private static volatile long lastAttempt = 0;
    private static volatile String jndiMessage = "";

    private Database() {}

    public static synchronized void initJndi() {
        if (jndiDataSource != null || notBound) return;
        long now = System.currentTimeMillis();
        if (lastAttempt != 0 && now - lastAttempt < 10000L) return;
        lastAttempt = now;
        try {
            InitialContext ctx = new InitialContext();
            Object obj = ctx.lookup(JNDI_NAME);
            if (obj instanceof DataSource) {
                jndiDataSource = (DataSource) obj;
                jndiMessage = "使用 JNDI 数据源 " + JNDI_NAME;
                return;
            }
            jndiMessage = "JNDI 名称存在但不是 DataSource，改用配置文件直连 " + AppConfig.dbUrlSafe();
        } catch (Exception e) {
            String msg = e.getMessage() == null ? String.valueOf(e) : e.getMessage();
            if (msg.contains("not bound") || msg.contains("NameNotFoundException")) {
                notBound = true;
                jndiMessage = "未配置 JNDI 数据源，使用配置文件直连 " + AppConfig.dbUrlSafe();
            } else {
                /* 例如连接池启动时数据库暂不可用：10 秒后再尝试解析 JNDI，期间先用直连 */
                jndiMessage = "JNDI 数据源暂不可用（" + msg + "），改用配置文件直连 " + AppConfig.dbUrlSafe();
            }
        }
    }

    public static boolean usingJndi() {
        return jndiDataSource != null;
    }

    public static String jndiMessage() {
        initJndi();
        return jndiMessage;
    }

    public static Connection getConnection() throws SQLException {
        if (jndiDataSource == null && !notBound) initJndi();
        DataSource ds = jndiDataSource;
        if (ds != null) return ds.getConnection();
        try {
            Class.forName("oracle.jdbc.OracleDriver");
        } catch (ClassNotFoundException e) {
            throw new SQLException("未找到 Oracle JDBC 驱动（ojdbc8.jar），请确认 WAR 内的 WEB-INF/lib 或 Tomcat lib 中有驱动", "DRV");
        }
        DriverManager.setLoginTimeout(8);
        return DriverManager.getConnection(AppConfig.dbUrl(), AppConfig.dbUser(), AppConfig.dbPassword());
    }
}
