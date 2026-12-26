import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';

export interface CompletionBurstProps {
  /** Increment (or pass a fresh timestamp/counter) to trigger a burst animation. */
  triggerKey: number;
}

const BURST_PARTICLES: ReadonlyArray<{ x: string; y: string; color: string; delay: string }> = [
  { x: '-20px', y: '-18px', color: 'var(--en-scene-vivid)', delay: '0ms' },
  { x: '0px', y: '-25px', color: 'var(--en-amber-vivid)', delay: '20ms' },
  { x: '21px', y: '-16px', color: 'var(--en-emerald-vivid)', delay: '10ms' },
  { x: '24px', y: '8px', color: 'var(--en-violet-vivid)', delay: '30ms' },
  { x: '6px', y: '22px', color: 'var(--en-rose-vivid)', delay: '15ms' },
  { x: '-19px', y: '16px', color: 'var(--en-sky-vivid)', delay: '25ms' },
];

export function CompletionBurst({ triggerKey }: CompletionBurstProps) {
  const [visibleKey, setVisibleKey] = useState(0);

  useEffect(() => {
    if (triggerKey <= 0) return;
    setVisibleKey(triggerKey);
    const id = window.setTimeout(() => {
      setVisibleKey((curr) => (curr === triggerKey ? 0 : curr));
    }, 580);
    return () => window.clearTimeout(id);
  }, [triggerKey]);

  if (visibleKey === 0) return null;

  return (
    <span key={visibleKey} aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-visible">
      {BURST_PARTICLES.map((p, idx) => (
        <span
          key={idx}
          className="en-burst-dot"
          style={
            {
              '--en-burst-x': p.x,
              '--en-burst-y': p.y,
              '--en-burst-color': p.color,
              '--en-burst-delay': p.delay,
            } as CSSProperties
          }
        />
      ))}
    </span>
  );
}
