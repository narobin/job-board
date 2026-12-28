import type { FC, PropsWithChildren } from "hono/jsx";
import type { SiteMeta } from "../shared/config.ts";
import { formatCronUtcSummary } from "./format.ts";
import { DEFAULT_THEME_COLOR, type SocialMeta } from "./social-meta.ts";

// Verified against public/styles.css by test/config.test.ts
const STYLES_VERSION = "1rexttj";

interface AlternateFeedLink {
  title: string;
  href: string;
  type: "application/atom+xml" | "application/rss+xml";
}

interface LayoutProps {
  site: SiteMeta;
  title: string;
  activeNav?: "jobs" | "companies" | "status";
  width?: "feed" | "read" | "wide";
  alternateFeeds?: AlternateFeedLink[];
  meta?: SocialMeta | undefined;
}

export const Layout: FC<PropsWithChildren<LayoutProps>> = ({
  site,
  title,
  activeNav,
  width = "feed",
  alternateFeeds,
  meta,
  children,
}) => {
  const appNameParts = site.appName.split(" ");
  const appNameLead = appNameParts[0] ?? site.appName;
  const appNameSuffix = appNameParts.slice(1).join(" ");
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
        <meta name="theme-color" content={DEFAULT_THEME_COLOR} />
        <title>{`${title} · ${site.appName}`}</title>
        <meta name="description" content={meta?.description ?? site.appTagline} />
        {meta && (
          <>
            <link rel="canonical" href={meta.canonicalUrl} />
            <meta property="og:type" content={meta.type} />
            <meta property="og:site_name" content={site.appName} />
            <meta property="og:title" content={meta.title} />
            <meta property="og:description" content={meta.description} />
            <meta property="og:url" content={meta.canonicalUrl} />
            <meta property="og:image" content={meta.imageUrl} />
            <meta property="og:image:type" content="image/png" />
            <meta property="og:image:width" content={String(meta.imageWidth)} />
            <meta property="og:image:height" content={String(meta.imageHeight)} />
            <meta property="og:image:alt" content={meta.imageAlt} />
            <meta name="twitter:card" content="summary_large_image" />
            <meta name="twitter:title" content={meta.title} />
            <meta name="twitter:description" content={meta.description} />
            <meta name="twitter:image" content={meta.imageUrl} />
            <meta name="twitter:image:alt" content={meta.imageAlt} />
          </>
        )}
        <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
        <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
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
        <link rel="describedby" href="/llms.txt" />
        <link rel="terms-of-service" href="/policy" />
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
              <span>{appNameLead}</span>
              {appNameSuffix && <span class="brand-suffix">{appNameSuffix}</span>}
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
            <span>{site.appName} · Direct links to official employer postings.</span>
            <span>
              Scheduled {formatCronUtcSummary(site.scrapeCron)} · <a href="/jobs.atom">Atom</a> ·{" "}
              <a href="/jobs.rss">RSS</a> · <a href="/status">scrape status</a> ·{" "}
              <a href="/policy">Policy</a>
            </span>
          </div>
        </footer>
      </body>
    </html>
  );
};
