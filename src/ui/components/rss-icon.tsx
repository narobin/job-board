import type { FC } from "hono/jsx";

interface RssIconProps {
  size?: number;
}

export const RssIcon: FC<RssIconProps> = ({ size = 13 }) => (
  <svg
    class="rss-icon"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2.1"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d="M4 11a9 9 0 0 1 9 9" />
    <path d="M4 4a16 16 0 0 1 16 16" />
    <circle cx="5" cy="19" r="1.2" fill="currentColor" stroke="none" />
  </svg>
);
