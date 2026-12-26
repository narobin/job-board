import type { FC, PropsWithChildren } from "hono/jsx";
import { APP_CONFIG } from "../config/app.config.ts";

interface LayoutProps {
  title: string;
  activeNav?: "jobs" | "companies" | "status";
}

export const Layout: FC<PropsWithChildren<LayoutProps>> = ({ title, activeNav, children }) => {
  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{`${title} · ${APP_CONFIG.appName}`}</title>
        <link rel="stylesheet" href="/styles.css" />
      </head>
      <body>
        <header class="site-header">
          <div class="container header-inner">
            <a class="brand" href="/">
              <span class="brand-mark" aria-hidden="true">
                ✈
              </span>
              <span>{APP_CONFIG.appName}</span>
            </a>
            <nav class="nav" aria-label="Main navigation">
              <a href="/" class={activeNav === "jobs" ? "active" : ""}>
                Search Jobs
              </a>
              <a href="/companies" class={activeNav === "companies" ? "active" : ""}>
                Companies
              </a>
              <a href="/status" class={activeNav === "status" ? "active" : ""}>
                Scrape Status
              </a>
            </nav>
          </div>
        </header>

        <main class="container main-content">{children}</main>

        <footer class="site-footer">
          <div class="container footer-inner">
            <span>
              {APP_CONFIG.appName} — Search engine linking directly to official employer postings.
            </span>
            <span>Refreshed daily · US aerospace &amp; adjacent roles (Ohio focus)</span>
          </div>
        </footer>
      </body>
    </html>
  );
};
