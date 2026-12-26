import type { KidsTool } from "./kidsModeConfig";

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
