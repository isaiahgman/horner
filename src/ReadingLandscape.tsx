// A small two-ink illustration. All colors follow the reading theme, including offline.
export function ReadingLandscape() {
  return (
    <svg className="landscape" aria-hidden="true" viewBox="0 0 224 100" fill="none">
      <defs>
        <path id="pine" d="M0 0l-2 7 1-.5-3 6 2-.5-4 6 3-1-5 8 4-1-6 8 9-2v5h2v-5l9 2-6-8 4 1-5-8 3 1-4-6 2 .5-3-6 1 .5Z" />
      </defs>
      <g className="sun">
        <circle cx="123" cy="44" r="19" fill="currentColor" />
        <path stroke="currentColor" strokeLinecap="round" d="M123 19V7m-8 13-2-6m-4 10-7-10m1 15-6-4m2 10-11-4m43-11 2-6m4 10 7-10m-1 15 6-4m-2 10 11-4" />
      </g>
      <path className="moon" fill="currentColor" d="M130 11a18 18 0 1 0 15 26 18 18 0 0 1-15-26ZM97 23l1-4 1 4 4 1-4 1-1 4-1-4-4-1Zm60-5 1-4 1 4 4 1-4 1-1 4-1-4-4-1Z" />
      <path stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" d="M48 30q6-1 9 4 1-6 8-7m5-7q4 0 6 3 2-4 6-4M34 40q4 0 6 3 1-4 5-4" />
      <g fill="var(--canvas)">
        <path d="M29 71 81 39l7 5 7-3 28 15 36-23 8 6 10-3 38 34-10 15H29Z" />
        <path fill="currentColor" opacity=".17" d="M29 71 81 39l7 5 7-3 28 15 36-23 8 6 10-3 38 34-10 15H29Z" />
        <path stroke="currentColor" strokeWidth="1.3" opacity=".8" d="M29 71 81 39l7 5 7-3 28 15 36-23 8 6 10-3 38 34" />
        <path d="m60 53 21-13-7 8 8-3 7 9-9-4-3 4-2-4-10 6Zm73-2 26-17-7 11 8-6 7 8-9-3-12 9 2-6Z" />
        <path d="M7 76q24-10 35-20 13-10 35 1l32 12q34-19 52-17 34 4 55 24l-29 10H41Z" />
        <path fill="currentColor" opacity=".38" d="M7 76q24-10 35-20 13-10 35 1l32 12q34-19 52-17 34 4 55 24l-29 10H41Z" />
        <path stroke="currentColor" d="M7 76q24-10 35-20 13-10 35 1l40 15m-8-3q34-19 52-17 34 4 55 24" />
      </g>
      <g fill="currentColor">
        <path d="M2 81q42-17 59-14 17 2 39 13 44-6 65-15 19-7 57 16l-38 4-25-2H63l-22 2Z" />
        <use href="#pine" transform="translate(21 54) scale(.75)" />
        <use href="#pine" transform="translate(37 36) scale(1.25)" />
        <use href="#pine" transform="translate(51 48) scale(.8)" />
        <use href="#pine" transform="translate(61 54) scale(.6)" />
        <use href="#pine" transform="translate(161 53) scale(.6)" />
        <use href="#pine" transform="translate(175 39)" />
        <use href="#pine" transform="translate(189 23) scale(1.6)" />
        <use href="#pine" transform="translate(206 48) scale(1)" />
      </g>
      <path stroke="var(--canvas)" d="M64 82h80m-56-2h22m2-2h18m-47 2h-6m58 0h22" />
      <path stroke="currentColor" strokeLinecap="round" d="M42 88h34m7-1h54m13 1h42M71 92h26m7-1h36m8 1h10m-63 4h23" />
    </svg>
  );
}
