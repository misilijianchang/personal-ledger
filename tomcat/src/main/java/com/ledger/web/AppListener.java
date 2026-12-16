package com.ledger.web;

import com.ledger.config.AppConfig;
import com.ledger.db.Database;
import com.ledger.db.Repository;

import javax.servlet.ServletContextEvent;
import javax.servlet.ServletContextListener;

/** 应用启动：尝试解析 JNDI 数据源并打印配置概况（数据库暂时不可用不阻止部署）。 */
public class AppListener implements ServletContextListener {
    @Override
    public void contextInitialized(ServletContextEvent sce) {
        Database.initJndi();
        sce.getServletContext().log("[ledger] 版本 v" + AppConfig.version() + "，配置文件 " + AppConfig.configPath());
        sce.getServletContext().log("[ledger] " + Database.jndiMessage());
        try {
            Repository repo = new Repository();
            repo.purgeExpiredSessions();
        } catch (Exception e) {
            sce.getServletContext().log("[ledger] 启动时数据库连接检查未通过：" + e.getMessage());
        }
    }

    @Override
    public void contextDestroyed(ServletContextEvent sce) {
        /* 无连接池需要手动关闭（JNDI 数据源由 Tomcat 管理；直连模式每次用完即关） */
    }
}
