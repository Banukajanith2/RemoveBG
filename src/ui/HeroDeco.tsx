// Decoration for the home screen: the page reads like a photo whose lower corners were
// erased (transparent checkerboard with a marching-ants edge), plus two floating "sticker"
// cards showing a cut-out and a before/after. Inline SVG and CSS only, no requests.
// Purely decorative: hidden from assistive technology and ignores the pointer.

import { useId } from 'react';

function Ants({ d }: { d: string }) {
  return (
    <svg className="deco-ants" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <path d={d} className="ants-dark" vectorEffect="non-scaling-stroke" />
      <path d={d} className="ants-light" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** A head-and-shoulders silhouette, 0..100 box. */
const PERSON =
  'M50 14c9.4 0 17 7.8 17 17.6 0 7-3.9 13.1-9.5 16 15.4 3.2 26.5 13.9 28.8 30.4L87 100H13l.7-22c2.3-16.5 13.4-27.2 28.8-30.4-5.6-2.9-9.5-9-9.5-16C33 21.8 40.6 14 50 14z';

// Gradient ids come from useId: the cards render twice (desktop layer and phone row), and a
// duplicate id inside a hidden copy would break the gradient in the visible one.
function CutoutCard() {
  const skin = useId();
  return (
    <div className="deco-card deco-card-left">
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <defs>
          <linearGradient id={skin} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#c9b6ff" />
            <stop offset="1" stopColor="#7d5cf0" />
          </linearGradient>
        </defs>
        <path d={PERSON} fill={`url(#${skin})`} />
        <path d={PERSON} className="card-ants-dark" />
        <path d={PERSON} className="card-ants-light" />
      </svg>
      <span className="deco-chip">PNG</span>
      <span className="deco-brush" />
    </div>
  );
}

function BeforeAfterCard() {
  const sky = useId();
  const half = useId();
  return (
    <div className="deco-card deco-card-right">
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <defs>
          <linearGradient id={sky} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#ffb38a" />
            <stop offset="1" stopColor="#ff7eb6" />
          </linearGradient>
          <clipPath id={half}>
            <rect x="0" y="0" width="52" height="100" />
          </clipPath>
        </defs>
        <g clipPath={`url(#${half})`}>
          <rect width="100" height="100" fill={`url(#${sky})`} />
          <circle cx="30" cy="34" r="11" fill="#fff3c4" opacity="0.9" />
          <path d="M0 78 L22 56 L38 70 L56 50 L80 72 L100 60 L100 100 L0 100 Z" fill="#5b3fa8" opacity="0.85" />
        </g>
        <path d="M50 22c7 0 12.5 5.8 12.5 13 0 5-2.8 9.4-6.8 11.6 11 2.4 18.6 10.4 20.3 22.4L77 100H23l1-31c1.7-12 9.3-20 20.3-22.4-4-2.2-6.8-6.6-6.8-11.6C37.5 27.8 43 22 50 22z" fill="#1f2433" />
        <line x1="52" y1="0" x2="52" y2="100" className="deco-split" />
        <circle cx="52" cy="50" r="5" className="deco-handle" />
      </svg>
    </div>
  );
}

export function HeroDeco() {
  return (
    <div className="hero-deco" aria-hidden="true">
      <div className="deco-corner deco-corner-left">
        <div className="deco-checker" />
        <Ants d="M0 0 A100 100 0 0 0 100 100" />
      </div>
      <div className="deco-corner deco-corner-right">
        <div className="deco-checker" />
        <Ants d="M100 0 A100 100 0 0 1 0 100" />
      </div>
      <CutoutCard />
      <BeforeAfterCard />
    </div>
  );
}

/** Phone layout: the two stickers in the hero, above the headline, so they move with it. */
export function StickerRow() {
  return (
    <div className="hero-stickers" aria-hidden="true">
      <CutoutCard />
      <BeforeAfterCard />
    </div>
  );
}
