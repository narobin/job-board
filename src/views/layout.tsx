import type { FC, PropsWithChildren } from "hono/jsx";
import { APP_CONFIG } from "../config/app.config.ts";
import { formatCronUtcSummary } from "../utils/format.ts";

// Verified against public/styles.css by scripts/check-repo-invariants.mjs
const STYLES_VERSION = "1rexttj";

const APP_NAME_PARTS = APP_CONFIG.appName.split(" ");
const APP_NAME_LEAD = APP_NAME_PARTS[0] ?? APP_CONFIG.appName;
const APP_NAME_SUFFIX = APP_NAME_PARTS.slice(1).join(" ");

interface AlternateFeedLink {
  title: string;
  href: string;
  type: "application/atom+xml" | "application/rss+xml";
}

interface LayoutProps {
  title: string;
  activeNav?: "jobs" | "companies" | "status";
  width?: "feed" | "read" | "wide";
  alternateFeeds?: AlternateFeedLink[];
}

export const Layout: FC<PropsWithChildren<LayoutProps>> = ({
  title,
  activeNav,
  width = "feed",
  alternateFeeds,
  children,
}) => {
  const mainClass =
    width === "read"
      ? "container container-read main-content"
      : width === "wide"
        ? "container container-wide main-content"
        : "container main-content";

  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="color-scheme" content="light dark" />
        <title>{`${title} · ${APP_CONFIG.appName}`}</title>
        <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
        <link
          rel="preload"
          href="/fonts/instrument-sans-latin-wght.woff2"
          as="font"
          type="font/woff2"
          crossorigin=""
        />
        <link
          rel="preload"
          href="/fonts/ibm-plex-mono-latin-400.woff2"
          as="font"
          type="font/woff2"
          crossorigin=""
        />
        <link rel="stylesheet" href={`/styles.css?v=${STYLES_VERSION}`} />
        {alternateFeeds?.map((feed) => (
          <link rel="alternate" type={feed.type} title={feed.title} href={feed.href} />
        ))}
      </head>
      <body>
        <header class="site-header">
          <div class="container container-wide header-inner">
            <a class="brand" href="/">
              <span class="brand-mark" aria-hidden="true">
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                >
                  <path
                    d="M3.5 18.5 19.5 4.5 14 20.5l-2.5-6.5L3.5 18.5Z"
                    stroke="currentColor"
                    stroke-width="1.8"
                    stroke-linejoin="round"
                  />
                  <circle cx="5.5" cy="7.5" r="2.1" fill="var(--accent)" />
                </svg>
              </span>
              <span>{APP_NAME_LEAD}</span>
              {APP_NAME_SUFFIX && <span class="brand-suffix">{APP_NAME_SUFFIX}</span>}
            </a>
            <nav class="nav" aria-label="Main navigation">
              <a href="/" class={activeNav === "jobs" ? "active" : ""}>
                Jobs
              </a>
              <a href="/companies" class={activeNav === "companies" ? "active" : ""}>
                Companies
              </a>
              <a href="/status" class={activeNav === "status" ? "active" : ""}>
                Status
              </a>
            </nav>
          </div>
        </header>

        <main class={mainClass}>{children}</main>

        <footer class="site-footer">
          <div class="container container-wide footer-inner">
            <span>{APP_CONFIG.appName} · Direct links to official employer postings.</span>
            <span>
              Scheduled {formatCronUtcSummary(APP_CONFIG.scrapeCron)} ·{" "}
              <a href="/jobs.atom">Atom</a> · <a href="/jobs.rss">RSS</a> ·{" "}
              <a href="/status">scrape status</a>
            </span>
          </div>
        </footer>
      </body>
    </html>
  );
};
