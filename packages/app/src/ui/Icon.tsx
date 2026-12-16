const paths = {
  plus: 'M12 5v14M5 12h14',
  folder: 'M3 7V5h7l2 3h9v11H3z M3 11h18',
  save: 'M4 4h13l3 3v13H4z M8 4v6h8V4 M8 20v-6h8v6',
  copy: 'M9 9h11v12H9z M5 16H3V3h11v2',
  trash: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7',
  undo: 'M9 5l-6 6 6 6 M3 11h11q7 0 7 8',
  redo: 'M15 5l6 6-6 6 M21 11H10q-7 0-7 8',
  code: 'M7 7l-5 5 5 5M17 7l5 5-5 5M14 4l-4 16',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',
  cursor: 'M4 3l16 9-7 1 4 7-3 1-4-7-5 5z',
  fit: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6M8 8h8v8H8z',
  ruler: 'M2 6h20v12H2z M6 6v6m4-6v3m4-3v6m4-6v3',
  erase: 'M10 20l-7-7L14 2l7 7-11 11h11M8 8l8 8',
};
export function Icon({ name }: { name: keyof typeof paths }) {
  return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d={paths[name]} /></svg>;
}
