import { createIcon } from "@excalidraw/excalidraw/components/icons";

import type { JSX } from "react";

import type { KidsHand, KidsTool } from "./kidsModeConfig";

/** What has this class is painted in the picked color. */
const PAINT = "kids-ui__paint";

const createKidsIcon = (children: React.ReactNode) => (
  <svg
    viewBox="0 0 48 48"
    stroke="#343a40"
    strokeWidth="2.25"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {children}
  </svg>
);

export const KIDS_TOOL_ICONS: Record<KidsTool, React.ReactNode> = {
  pen: createKidsIcon(
    <g transform="rotate(45 24 24)">
      <path d="M18 7a3 3 0 0 1 3-3h6a3 3 0 0 1 3 3v4H18z" fill="#ff8fab" />
      <path d="M18 11h12v20H18z" className={PAINT} />
      <path d="M18 31h12l-6 14z" fill="#ffe8cc" />
      <path d="M21.6 39.4h4.8L24 45z" className={PAINT} />
    </g>,
  ),
  paintbrush: createKidsIcon(
    <g transform="rotate(45 24 24)">
      <path d="M20 18 21.5 4a2.5 2.5 0 0 1 5 0L28 18z" fill="#e8a35c" />
      <path d="M16.5 18h15v7h-15z" fill="#dee2e6" />
      <path d="M15 25h18c3 8-2.5 13-9 20-6.5-7-12-12-9-20z" className={PAINT} />
    </g>,
  ),
  rectangle: createKidsIcon(
    <rect x="8" y="8" width="32" height="32" rx="5" className={PAINT} />,
  ),
  diamond: createKidsIcon(
    <path
      d="M21.2 5.200a4 4 0 0 1 5.6 0l16 16a4 4 0 0 1 0 5.600l-16 16a4 4 0 0 1-5.6 0l-16-16a4 4 0 0 1 0-5.600z"
      className={PAINT}
    />,
  ),
  ellipse: createKidsIcon(<circle cx="24" cy="24" r="18" className={PAINT} />),
  bucketfill: createKidsIcon(
    <>
      <path d="M9 17C9 1 39 1 39 17" fill="none" />
      <path
        d="M8 17h32l-4 25a3 3 0 0 1-3 2.500H15a3 3 0 0 1-3-2.500z"
        fill="#dee2e6"
      />
      <path
        d="M8 17a16 4.5 0 0 1 32 0l-.8 5a3 3 0 0 1-6 0 3 3 0 0 0-6 0v8a3.5 3.5 0 0 1-7 0v-6a3 3 0 0 0-6 0 2.7 2.7 0 0 1-5.4 0z"
        className={PAINT}
      />
    </>,
  ),
  eraser: createKidsIcon(
    <g transform="rotate(-35 24 24)">
      <rect x="5" y="14" width="38" height="20" rx="5" fill="#ff8fab" />
      <path d="M20 14h18a5 5 0 0 1 5 5v10a5 5 0 0 1-5 5H20z" fill="#74c0fc" />
    </g>,
  ),
};

export const NewPageIcon = createKidsIcon(
  <>
    <path
      d="M10 8a4 4 0 0 1 4-4h14l10 10v26a4 4 0 0 1-4 4H14a4 4 0 0 1-4-4z"
      fill="#fff"
    />
    <path d="M28 4v7a3 3 0 0 0 3 3h7z" fill="#a5d8ff" />
    <path
      d="m24 19 2.7 5.5 6 .9-4.3 4.2 1 6-5.4-2.8-5.4 2.8 1-6-4.3-4.2 6-.9z"
      fill="#ffd43b"
    />
  </>,
);

/** dark mode has its own, in KidsModeUI.scss */
const RAINBOW = [
  "#f03e3e",
  "#f76707",
  "#f59f00",
  "#37b24d",
  "#228be6",
  "#845ef7",
];

/** For the main menu. */
// tabler-icons: horse-toy
export const KidsModeIcon = createIcon(
  <>
    <linearGradient
      id="kids-mode-rainbow"
      gradientUnits="userSpaceOnUse"
      x1="3"
      x2="21"
    >
      {RAINBOW.map((color, index) => (
        <stop
          key={color}
          offset={index / (RAINBOW.length - 1)}
          stopColor={color}
        />
      ))}
    </linearGradient>
    {/* painted in dark mode only */}
    <path
      className="kids-mode-icon__body"
      d="M19 18.5l-2 -8.5l1 -2l2 1l1.5 -1.5l-2.5 -4.5c-5.052 .218 -5.99 3.133 -7 6h-5l-2 9.5l3 1.5l2 -5h4l2 5z"
    />
    <g stroke="url(#kids-mode-rainbow)">
      <path d="M3.5 17.5c5.667 4.667 11.333 4.667 17 0" />
      <path d="M19 18.5l-2 -8.5l1 -2l2 1l1.5 -1.5l-2.5 -4.5c-5.052 .218 -5.99 3.133 -7 6h-6a3 3 0 0 0 -3 3" />
      <path d="M5 18.5l2 -9.5" />
      <path d="M8 20l2 -5h4l2 5" />
    </g>
  </>,
  {
    className: "kids-mode-icon",
    width: 24,
    fill: "none",
    strokeWidth: 2,
    strokeLinecap: "round",
    strokeLinejoin: "round",
  },
);

const OUTLINE = {
  width: 24,
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

// tabler-icons: home
export const HomeIcon = createIcon(
  <>
    <path d="M5 12l-2 0l9 -9l9 9l-2 0" />
    <path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-7" />
    <path d="M9 21v-6a2 2 0 0 1 2 -2h2a2 2 0 0 1 2 2v6" />
  </>,
  OUTLINE,
);

const createHandIcon = (transform?: string) =>
  createIcon(
    <g transform={transform}>
      <path d="M12 8h8.5a1.5 1.5 0 0 1 0 3h-7.5" />
      <path d="M13.5 11h2a1.5 1.5 0 0 1 0 3h-2.5" />
      <path d="M14.5 14a1.5 1.5 0 0 1 0 3h-1.5" />
      <path d="M13.5 17a1.5 1.5 0 1 1 0 3h-4.5a6 6 0 0 1 -6 -6v-2v.208a6 6 0 0 1 2.7 -5.012l.3 -.196q .718 -.468 5.728 -3.286a1.5 1.5 0 0 1 2.022 .536c.44 .734 .325 1.674 -.28 2.28l-1.47 1.47" />
    </g>,
    OUTLINE,
  );

/** For the main menu. They point to the side the tools will be on. */
// tabler-icons: hand-finger-right
export const KIDS_HAND_ICONS: Record<KidsHand, JSX.Element> = {
  right: createHandIcon(),
  // mirrored
  left: createHandIcon("matrix(-1 0 0 1 24 0)"),
};
