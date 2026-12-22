// A single stroke weight at toolbar scale. The enclosing button owns the name.
const paths = {
  run: 'M5 4h14v16H5z M10 9l5 3-5 3z',
  build: 'M3 21l5-1L21 7l-4-4L4 16z M14 6l4 4M4 16l4 4',
  analyze: 'M4 20v-7h3v7z M11 20V4h3v16z M18 20V9h3v11z',
  down: 'M6 9l6 6 6-6',
  log: 'M8 6h13M8 12h13M8 18h13M3 6h.5M3 12h.5M3 18h.5',
  inspect: 'M3 4h18v16H3z M14 4v16',
  moon: 'M21 14a9 9 0 0 1-11-11 9 9 0 1 0 11 11Z',
  sun: 'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.5 1.5m13 13L20 20M4 20l1.5-1.5m13-13L20 4',
  fit: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6M9 9h6v6H9z',
  layers: 'M2 8l10-5 10 5-10 5z M2 12l10 5 10-5M2 16l10 5 10-5',
  tilt: 'M12 2 3 7v10l9 5 9-5V7z M3 7l9 5 9-5M12 12v10',
  look: 'M12 3a9 9 0 1 0 0 18c4 0 2-3 2-4 0-3 7 0 7-6 0-4-4-8-9-8Z M7 12v.5M10 8v.5M15 8v.5',
  minus: 'M5 12h14', plus: 'M5 12h14M12 5v14',
  close: 'M6 6l12 12M6 18 18 6',
  play: 'M6 3 21 12 6 21Z', pause: 'M6 4h4v16H6z M15 4h4v16h-4z',
  back: 'M15 5l-7 7 7 7', forward: 'M9 5l7 7-7 7',
  prev: 'M5 5v14 M19 5 9 12l10 7Z', next: 'M19 5v14 M5 5l10 7-10 7Z',
  folder: 'M2 5h7l2 2h11v13H2z M2 10h20',
  expand: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
  shrink: 'M9 3v6H3m18 0h-6V3m0 18v-6h6M3 15h6v6',
};

export function Icon({ name, size = 18 }: { name: keyof typeof paths; size?: number }) {
  const filled = ['play', 'pause', 'prev', 'next'].includes(name);
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name]} />
    </svg>
  );
}
