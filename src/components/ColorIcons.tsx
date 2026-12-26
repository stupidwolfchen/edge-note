import { useId } from 'react';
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

/** Today: Glossy golden sun disc over vibrant sky-blue check badge */
export function TodaySunCheckIcon({ size = 20, title, ...rest }: ColorIconProps) {
  const uid = useId().replace(/:/g, '');
  const sunId = `${uid}-sun`;
  const ringId = `${uid}-ring`;
  const checkBgId = `${uid}-chk`;
  return (
    <svg {...baseProps(size, title, rest)}>
      {title ? <title>{title}</title> : null}
      <defs>
        <radialGradient id={sunId} cx="35%" cy="30%" r="72%">
          <stop offset="0%" stopColor="#FDE68A" />
          <stop offset="55%" stopColor="#FBBF24" />
          <stop offset="100%" stopColor="#F59E0B" />
        </radialGradient>
        <linearGradient id={ringId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#60A5FA" />
          <stop offset="100%" stopColor="#2563EB" />
        </linearGradient>
        <linearGradient id={checkBgId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#34D399" />
          <stop offset="100%" stopColor="#059669" />
        </linearGradient>
      </defs>
      <g stroke="#F59E0B" strokeWidth="1.9" strokeLinecap="round" opacity="0.92">
        <path d="M12 2.1v2" />
        <path d="M12 19.9v2" />
        <path d="M2.1 12h2" />
        <path d="M19.9 12h2" />
        <path d="M5 5l1.45 1.45" />
        <path d="M18.95 5L17.5 6.45" />
        <path d="M6.45 17.5L5 18.95" />
      </g>
      <circle cx="12" cy="12" r="6.8" fill={`url(#${sunId})`} />
      <ellipse cx="10.2" cy="9.2" rx="3" ry="1.8" fill="#FFFFFF" opacity="0.42" transform="rotate(-18 10.2 9.2)" />
      <circle cx="12" cy="12" r="6.8" stroke={`url(#${ringId})`} strokeWidth="1.6" strokeOpacity="0.88" />
      <circle cx="16.9" cy="16.9" r="4.6" fill={`url(#${checkBgId})`} stroke="#FFFFFF" strokeWidth="1.35" />
      <path
        d="M14.9 17l1.3 1.3 2.75-2.9"
        stroke="#FFFFFF"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Inbox: Dimensional mint-teal tray with glossy coral/amber paper airplane */
export function InboxTrayIcon({ size = 20, title, ...rest }: ColorIconProps) {
  const uid = useId().replace(/:/g, '');
  const trayId = `${uid}-tray`;
  const rimId = `${uid}-rim`;
  const planeId = `${uid}-plane`;
  const foldId = `${uid}-fold`;
  return (
    <svg {...baseProps(size, title, rest)}>
      {title ? <title>{title}</title> : null}
      <defs>
        <linearGradient id={trayId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#5EEAD4" />
          <stop offset="100%" stopColor="#0D9488" />
        </linearGradient>
        <linearGradient id={rimId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#99F6E4" />
          <stop offset="100%" stopColor="#0F766E" />
        </linearGradient>
        <linearGradient id={planeId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#FB923C" />
          <stop offset="100%" stopColor="#F43F5E" />
        </linearGradient>
        <linearGradient id={foldId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#FDE047" />
          <stop offset="100%" stopColor="#F59E0B" />
        </linearGradient>
      </defs>
      <path
        d="M3.8 13.2L5.6 18.9a2.1 2.1 0 002 1.5h8.8a2.1 2.1 0 002-1.5l1.8-5.7H15a3 3 0 01-6 0H3.8z"
        fill={`url(#${trayId})`}
      />
      <path
        d="M5 13.2h4a3 3 0 006 0h4"
        stroke={`url(#${rimId})`}
        strokeWidth="1.35"
        strokeLinecap="round"
      />
      <path d="M6.4 16.7h11.2" stroke="#FFFFFF" strokeWidth="1" strokeLinecap="round" opacity="0.28" />
      <path
        d="M18.6 3.1L7.9 8.1l4.1 1.7 1.6 4 5-10.7z"
        fill={`url(#${planeId})`}
        stroke="#FFFFFF"
        strokeWidth="0.6"
        strokeLinejoin="round"
      />
      <path
        d="M18.6 3.1L12 9.8l1.6 4 5-10.7z"
        fill={`url(#${foldId})`}
      />
      <circle cx="5.4" cy="6.6" r="1.1" fill="#38BDF8" />
      <circle cx="7.4" cy="4.2" r="0.8" fill="#A78BFA" />
    </svg>
  );
}

/** Notes: Layered glossy Post-it cards with violet top bar and mint check dot */
export function NotesPadIcon({ size = 20, title, ...rest }: ColorIconProps) {
  const uid = useId().replace(/:/g, '');
  const backId = `${uid}-back`;
  const frontId = `${uid}-front`;
  const capId = `${uid}-cap`;
  const badgeId = `${uid}-badge`;
  return (
    <svg {...baseProps(size, title, rest)}>
      {title ? <title>{title}</title> : null}
      <defs>
        <linearGradient id={backId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#BAE6FD" />
          <stop offset="100%" stopColor="#38BDF8" />
        </linearGradient>
        <linearGradient id={frontId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#FEF08A" />
          <stop offset="100%" stopColor="#FACC15" />
        </linearGradient>
        <linearGradient id={capId} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#A78BFA" />
          <stop offset="100%" stopColor="#7C3AED" />
        </linearGradient>
        <linearGradient id={badgeId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#34D399" />
          <stop offset="100%" stopColor="#059669" />
        </linearGradient>
      </defs>
      <rect
        x="6.4"
        y="3.2"
        width="13"
        height="14.8"
        rx="2.8"
        transform="rotate(7 12.9 10.6)"
        fill={`url(#${backId})`}
      />
      <rect
        x="3.6"
        y="4.8"
        width="13.8"
        height="15"
        rx="3"
        fill={`url(#${frontId})`}
      />
      <path
        d="M3.6 7.8a3 3 0 013-3h7.8a3 3 0 013 3v1.4H3.6V7.8z"
        fill={`url(#${capId})`}
      />
      <rect x="6.5" y="11.6" width="8" height="1.7" rx="0.85" fill="#B45309" opacity="0.55" />
      <rect x="6.5" y="14.7" width="5.4" height="1.7" rx="0.85" fill="#B45309" opacity="0.38" />
      <circle cx="17.8" cy="17.5" r="3.9" fill={`url(#${badgeId})`} stroke="#FFFFFF" strokeWidth="1.2" />
      <path
        d="M16.25 17.55l1.05 1.05 2.15-2.3"
        stroke="#FFFFFF"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Tear-Off Pin: Dimensional glossy rose pushpin on a peach folded sticky note */
export function TearOffPinIcon({ size = 20, title, ...rest }: ColorIconProps) {
  const uid = useId().replace(/:/g, '');
  const cardId = `${uid}-card`;
  const foldId = `${uid}-fold`;
  const pinId = `${uid}-pin`;
  return (
    <svg {...baseProps(size, title, rest)}>
      {title ? <title>{title}</title> : null}
      <defs>
        <linearGradient id={cardId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#FFE4DC" />
          <stop offset="100%" stopColor="#FCA5A5" />
        </linearGradient>
        <linearGradient id={foldId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#FBBF24" />
          <stop offset="100%" stopColor="#F97316" />
        </linearGradient>
        <radialGradient id={pinId} cx="35%" cy="30%" r="70%">
          <stop offset="0%" stopColor="#FDA4AF" />
          <stop offset="45%" stopColor="#F43F5E" />
          <stop offset="100%" stopColor="#BE123C" />
        </radialGradient>
      </defs>
      <path
        d="M5 7.4a2.4 2.4 0 012.4-2.4h9.2a2.4 2.4 0 012.4 2.4v7.4l-5.2 5.2H7.4A2.4 2.4 0 015 17.6V7.4z"
        fill={`url(#${cardId})`}
      />
      <path
        d="M19 14.8h-3.8a1.4 1.4 0 00-1.4 1.4V20L19 14.8z"
        fill={`url(#${foldId})`}
      />
      <path d="M12.3 8.8l4.8-4.8" stroke="#9F1239" strokeWidth="1.6" strokeLinecap="round" opacity="0.6" />
      <circle cx="12" cy="7.2" r="3.4" fill={`url(#${pinId})`} stroke="#FFFFFF" strokeWidth="1.15" />
      <circle cx="10.8" cy="6.1" r="1" fill="#FFFFFF" opacity="0.72" />
    </svg>
  );
}

/** Morning Triage: Vivid rising sun over dimensional sky-blue & teal waves */
export function MorningTriageIcon({ size = 20, title, ...rest }: ColorIconProps) {
  const uid = useId().replace(/:/g, '');
  const sunId = `${uid}-sun`;
  const waveA = `${uid}-wa`;
  const waveB = `${uid}-wb`;
  return (
    <svg {...baseProps(size, title, rest)}>
      {title ? <title>{title}</title> : null}
      <defs>
        <linearGradient id={sunId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#FDE047" />
          <stop offset="100%" stopColor="#F97316" />
        </linearGradient>
        <linearGradient id={waveA} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#3B82F6" />
          <stop offset="100%" stopColor="#8B5CF6" />
        </linearGradient>
        <linearGradient id={waveB} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#2DD4BF" />
          <stop offset="100%" stopColor="#38BDF8" />
        </linearGradient>
      </defs>
      <g stroke="#F59E0B" strokeWidth="1.8" strokeLinecap="round">
        <path d="M12 3v1.9" />
        <path d="M5.6 5.6l1.35 1.35" />
        <path d="M18.4 5.6l-1.35 1.35" />
        <path d="M3 12h1.8" />
        <path d="M19.2 12H21" />
      </g>
      <path d="M6.3 14.3a5.7 5.7 0 0111.4 0H6.3z" fill={`url(#${sunId})`} />
      <path
        d="M2.8 16.5c2.4-1.35 4.8-1.35 7.2 0s4.8 1.35 7.2 0c1.3-.7 2.6-1 4-.8"
        stroke={`url(#${waveA})`}
        strokeWidth="2.15"
        strokeLinecap="round"
      />
      <path
        d="M4.2 19.7c2.3-1.05 4.6-1.05 6.9 0s4.6 1.05 6.9 0c.9-.38 1.8-.55 2.7-.5"
        stroke={`url(#${waveB})`}
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** Report: Crisp translucent card with vivid blue/mint/violet bars and golden sparkle */
export function ReportSparkleIcon({ size = 20, title, ...rest }: ColorIconProps) {
  const uid = useId().replace(/:/g, '');
  const sheetId = `${uid}-sheet`;
  const sparkId = `${uid}-spark`;
  return (
    <svg {...baseProps(size, title, rest)}>
      {title ? <title>{title}</title> : null}
      <defs>
        <linearGradient id={sheetId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="100%" stopColor="#EDE9FE" />
        </linearGradient>
        <linearGradient id={sparkId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#FDE047" />
          <stop offset="100%" stopColor="#F59E0B" />
        </linearGradient>
      </defs>
      <rect
        x="3.6"
        y="3.4"
        width="14.2"
        height="17.2"
        rx="3.2"
        fill={`url(#${sheetId})`}
        stroke="#8B5CF6"
        strokeWidth="1.45"
      />
      <rect x="6.8" y="7.5" width="7.8" height="2.2" rx="1.1" fill="#3B82F6" />
      <rect x="6.8" y="11.4" width="6.2" height="2.2" rx="1.1" fill="#10B981" />
      <rect x="6.8" y="15.3" width="8.2" height="2.2" rx="1.1" fill="#8B5CF6" />
      <path
        d="M19.3 2.8l.9 2.4 2.4.9-2.4.9-.9 2.4-.9-2.4-2.4-.9 2.4-.9.9-2.4z"
        fill={`url(#${sparkId})`}
      />
      <circle cx="19.6" cy="14.6" r="1.55" fill="#F43F5E" />
    </svg>
  );
}

/** Ear-Tab Bookmark: Dimensional stacked ribbon tabs echoing EdgeNote's logo */
export function EarBookmarkIcon({ size = 20, title, ...rest }: ColorIconProps) {
  const uid = useId().replace(/:/g, '');
  const t1 = `${uid}-t1`;
  const t2 = `${uid}-t2`;
  const t3 = `${uid}-t3`;
  return (
    <svg {...baseProps(size, title, rest)}>
      {title ? <title>{title}</title> : null}
      <defs>
        <linearGradient id={t1} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#60A5FA" />
          <stop offset="100%" stopColor="#2563EB" />
        </linearGradient>
        <linearGradient id={t2} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#34D399" />
          <stop offset="100%" stopColor="#0D9488" />
        </linearGradient>
        <linearGradient id={t3} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#A78BFA" />
          <stop offset="100%" stopColor="#7C3AED" />
        </linearGradient>
      </defs>
      <rect x="3.5" y="3.8" width="14.2" height="5" rx="2.1" fill={`url(#${t1})`} />
      <rect x="3.5" y="9.5" width="16" height="5" rx="2.1" fill={`url(#${t2})`} />
      <path
        d="M3.5 17.2a2.1 2.1 0 012.1-2.1h11.6l3.3 2.8-3.3 2.9H5.6a2.1 2.1 0 01-2.1-2.1v-1.5z"
        fill={`url(#${t3})`}
      />
      <circle cx="8" cy="17.95" r="1.2" fill="#FFFFFF" opacity="0.92" />
      <rect x="6" y="5.1" width="5" height="0.9" rx="0.45" fill="#FFFFFF" opacity="0.4" />
      <rect x="6" y="10.8" width="6" height="0.9" rx="0.45" fill="#FFFFFF" opacity="0.4" />
    </svg>
  );
}
