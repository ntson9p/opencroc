/** Simple line icons, drawn for this app on a 20 × 20 grid. */
const PATHS = {
  add: "M10 4V16M4 10H16",
  delete: "M4 6H16M8 6V4H12V6M6 6L7 16H13L14 6",
  fit: "M4 8V4H8M12 4H16V8M16 12V16H12M8 16H4V12",
  flip: "M10 3V17M7 6L3 14H7ZM13 6L17 14H13Z",
  minus: "M4 10H16",
  new: "M6 3H12L15 6V17H6ZM12 3V6H15",
  open: "M3 16V5H8L10 7H16V9M3 16L6 9H18L15 16Z",
  pause: "M7 4V16M13 4V16",
  play: "M6 4L16 10L6 16Z",
  redo: "M13 4L16 7L13 10M16 7H8A4 4 0 0 0 8 15H12",
  reset: "M5 4V16M16 4L8 10L16 16Z",
  rotate: "M15 10A5 5 0 1 1 12 5.5M12 2.5V5.8H8.8",
  save: "M10 3V12M6 8.5L10 12.5L14 8.5M4 16H16",
  share: "M10 12V3M6 6.5L10 2.5L14 6.5M5 10V17H15V10",
  undo: "M7 4L4 7L7 10M4 7H12A4 4 0 0 1 12 15H8",
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg className="icon" viewBox="0 0 20 20" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
