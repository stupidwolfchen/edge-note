import type { SVGProps } from 'react';

export interface ColorIconProps extends Omit<SVGProps<SVGSVGElement>, 'children'> {
  size?: number;
  title?: string;
}

function baseProps(size: number, title?: string, rest?: Omit<ColorIconProps, 'size' | 'title'>) {
  return {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    xmlns: 'http://www.w3.org/2000/svg',
    role: title ? 'img' : undefined,
    'aria-hidden': title ? undefined : (rest?.['aria-hidden'] ?? true),
    ...rest,
  } as SVGProps<SVGSVGElement>;
}

/** Today: Sun-Check (golden sun rays + coral ring + crisp mint check) */
export function TodaySunCheckIcon({ size = 20, title, ...rest }: ColorIconProps) {
  return (
    <svg {...baseProps(size, title, rest)}>
      {title ? <title>{title}</title> : null}
      <g stroke="var(--en-amber-vivid)" strokeWidth="1.8" strokeLinecap="round">
        <path d="M12 2.2v2.1" />
        <path d="M12 19.7v2.1" />
        <path d="M2.2 12h2.1" />
        <path d="M19.7 12h2.1" />
        <path d="M5.1 5.1l1.5 1.5" />
        <path d="M17.4 17.4l1.5 1.5" />
        <path d="M18.9 5.1l-1.5 1.5" />
        <path d="M6.6 17.4l-1.5 1.5" />
      </g>
      <circle
        cx="12"
        cy="12"
        r="6.2"
        fill="var(--en-amber-soft)"
        stroke="var(--en-primary-vivid)"
        strokeWidth="1.8"
      />
      <path
        d="M9.1 12.1l2.05 2.15 3.9-4.2"
        stroke="var(--en-emerald-vivid)"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Inbox: Paper-Plane Tray (sky blue tray + coral/amber folded plane gliding in) */
export function InboxTrayIcon({ size = 20, title, ...rest }: ColorIconProps) {
  return (
    <svg {...baseProps(size, title, rest)}>
      {title ? <title>{title}</title> : null}
      <path
        d="M4.5 12.8L6 18.6a2 2 0 001.94 1.5h8.12A2 2 0 0018 18.6l1.5-5.8H15a3 3 0 01-6 0H4.5z"
        fill="var(--en-sky-soft)"
        stroke="var(--en-sky-vivid)"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
      <path
        d="M5.4 12.8H9a3 3 0 006 0h3.6"
        stroke="var(--en-sky-vivid)"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <path
        d="M17.6 3.5l-9.9 4.7 3.9 1.6 1.5 3.7 4.5-10z"
        fill="var(--en-primary-vivid)"
        stroke="var(--en-primary)"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <path
        d="M17.6 3.5L11.6 9.8l1.5 3.7 4.5-10z"
        fill="var(--en-amber-vivid)"
        opacity="0.88"
      />
    </svg>
  );
}

/** Notes: Colorful-Pad (layered pastel sticky sheets + violet accent + teal nib) */
export function NotesPadIcon({ size = 20, title, ...rest }: ColorIconProps) {
  return (
    <svg {...baseProps(size, title, rest)}>
      {title ? <title>{title}</title> : null}
      <rect
        x="6"
        y="3.5"
        width="13.5"
        height="15"
        rx="2.6"
        transform="rotate(6 12.75 11)"
        fill="var(--en-note-mist-bg)"
        stroke="var(--en-sky-vivid)"
        strokeWidth="1.5"
      />
      <rect
        x="4"
        y="4.8"
        width="13.5"
        height="15"
        rx="2.6"
        fill="var(--en-note-paper-bg)"
        stroke="var(--en-amber-vivid)"
        strokeWidth="1.6"
      />
      <path
        d="M4 7.4a2.6 2.6 0 012.6-2.6h8.3a2.6 2.6 0 012.6 2.6v1.1H4V7.4z"
        fill="var(--en-violet-vivid)"
        opacity="0.9"
      />
      <path
        d="M7.1 12.1h6.8M7.1 15.2h4.4"
        stroke="var(--en-amber)"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <circle cx="17.8" cy="17.5" r="3.4" fill="var(--en-emerald-vivid)" />
      <path
        d="M16.5 17.6l0.95 0.95 1.85-2"
        stroke="#FFFFFF"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Tear-Off Pushpin (glossy berry/coral thumbtack with tilted folded note corner) */
export function TearOffPinIcon({ size = 20, title, ...rest }: ColorIconProps) {
  return (
    <svg {...baseProps(size, title, rest)}>
      {title ? <title>{title}</title> : null}
      <path
        d="M5.5 7.5a2 2 0 012-2h9a2 2 0 012 2v7.2l-4.8 4.8H7.5a2 2 0 01-2-2v-10z"
        fill="var(--en-note-sand-bg)"
        stroke="var(--en-rose-vivid)"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M18.5 14.7h-3.6a1.2 1.2 0 00-1.2 1.2v3.6l4.8-4.8z"
        fill="var(--en-amber-vivid)"
        opacity="0.9"
      />
      <path
        d="M14.2 3.1l5.2 5.2-1.8 1.8-1.4-.5-2.6 2.6-.9-.9 2.6-2.6-.5-1.4 1.8-1.8"
        fill="var(--en-primary-vivid)"
      />
      <circle
        cx="12"
        cy="7.8"
        r="2.8"
        fill="var(--en-rose-vivid)"
        stroke="var(--en-surface)"
        strokeWidth="1.2"
      />
      <circle cx="11.1" cy="6.9" r="0.8" fill="#FFFFFF" opacity="0.8" />
    </svg>
  );
}

/** Morning Triage Sunrise (golden rising sun over coral & sky horizon waves) */
export function MorningTriageIcon({ size = 20, title, ...rest }: ColorIconProps) {
  return (
    <svg {...baseProps(size, title, rest)}>
      {title ? <title>{title}</title> : null}
      <g stroke="var(--en-amber-vivid)" strokeWidth="1.8" strokeLinecap="round">
        <path d="M12 3.4v2" />
        <path d="M5.8 6l1.4 1.4" />
        <path d="M18.2 6l-1.4 1.4" />
        <path d="M3.2 12h1.9" />
        <path d="M18.9 12h1.9" />
      </g>
      <path
        d="M6.8 14a5.2 5.2 0 0110.4 0H6.8z"
        fill="var(--en-amber-vivid)"
        stroke="var(--en-primary-vivid)"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      <path
        d="M3 16.4c2.4-1.3 4.8-1.3 7.2 0s4.8 1.3 7.2 0c1.2-.65 2.4-1 3.6-.8"
        stroke="var(--en-primary-vivid)"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path
        d="M4.5 19.6c2.2-1 4.4-1 6.6 0s4.4 1 6.6 0c.8-.35 1.5-.6 2.3-.6"
        stroke="var(--en-sky-vivid)"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** Report Rainbow-Sparkle (colorful sheet with rainbow bars + celebration sparkle) */
export function ReportSparkleIcon({ size = 20, title, ...rest }: ColorIconProps) {
  return (
    <svg {...baseProps(size, title, rest)}>
      {title ? <title>{title}</title> : null}
      <rect
        x="4"
        y="3.5"
        width="14"
        height="17"
        rx="3"
        fill="var(--en-surface)"
        stroke="var(--en-violet-vivid)"
        strokeWidth="1.6"
      />
      <rect x="7" y="7.5" width="7.8" height="2.1" rx="1" fill="var(--en-primary-vivid)" />
      <rect x="7" y="11.4" width="6.2" height="2.1" rx="1" fill="var(--en-emerald-vivid)" />
      <rect x="7" y="15.3" width="8.2" height="2.1" rx="1" fill="var(--en-sky-vivid)" />
      <path
        d="M19.2 3.2l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2z"
        fill="var(--en-amber-vivid)"
      />
      <circle cx="19.5" cy="14.5" r="1.4" fill="var(--en-rose-vivid)" />
    </svg>
  );
}

/** Ear-Tab Bookmark Ribbon (multi-layered folded stationery ribbon tabs) */
export function EarBookmarkIcon({ size = 20, title, ...rest }: ColorIconProps) {
  return (
    <svg {...baseProps(size, title, rest)}>
      {title ? <title>{title}</title> : null}
      <path
        d="M3.5 5.2a2.2 2.2 0 012.2-2.2h8.6a2.2 2.2 0 011.9 1.1L19 8.7a1 1 0 010 1L16.2 14.3"
        fill="var(--en-sky-vivid)"
        opacity="0.9"
      />
      <rect
        x="3.5"
        y="6.2"
        width="13.2"
        height="5.2"
        rx="2"
        fill="var(--en-amber-vivid)"
      />
      <rect
        x="3.5"
        y="11"
        width="14.6"
        height="5.2"
        rx="2"
        fill="var(--en-emerald-vivid)"
      />
      <path
        d="M3.5 16.5a2 2 0 012-2h11.8l3 3.2-3 3.3H5.5a2 2 0 01-2-2v-2.5z"
        fill="var(--en-primary-vivid)"
      />
      <circle cx="8" cy="17.75" r="1.15" fill="#FFFFFF" opacity="0.9" />
    </svg>
  );
}
