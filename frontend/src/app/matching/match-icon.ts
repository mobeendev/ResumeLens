import { Component, input } from '@angular/core';

const paths = {
  dashboard: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  categories: 'M3 7h18v12q0 2-2 2H5q-2 0-2-2V5q0-2 2-2h5l3 4',
  star: 'm12 2 3 6.5 7 1-5.1 5 1.2 7L12 18l-6.1 3.5 1.2-7L2 9.5l7-1z',
  activity: 'M2 12h5l3-9 4 18 3-9h5',
  settings: 'm9.5 3 .6-1h3.8l.8 2.5 2.3 1.3 2.6-.5 1.9 3.3-1.8 2V13l1.8 2.3-1.9 3.3-2.6-.5-2.3 1.3-.8 2.6h-3.8l-.8-2.6L7 18.1l-2.6.5-1.9-3.3L4.3 13v-2.4l-1.8-2 1.9-3.3 2.6.5 2.3-1.3Z M15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0Z',
  add: 'M5 12h14M12 5v14',
  search: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0Zm-2 5.5 5 5',
  upload: 'M12 16V3m-5 5 5-5 5 5M3 15v4q0 2 2 2h14q2 0 2-2v-4',
  trash: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
  right: 'm9 6 6 6-6 6',
  menu: 'M3 6h18M3 12h18M3 18h18',
  panel: 'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2ZM9 4v16',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v5l3 2',
  calendar: 'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2ZM7 3v4m10-4v4M3 10h18',
  jobs: 'M4 7h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2ZM8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M2 12q10 4 20 0M12 13v3',
  questions: 'M6 18H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-8l-6 4zM7 8h10m-10 5h6',
  logout: 'M10 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5M9 12h12m-5-5 5 5-5 5',
  arrow: 'M5 12h14m-6-6 6 6-6 6',
  external: 'M7 17 17 7M7 7h10v10',
  down: 'm6 9 6 6 6-6',
  file: 'M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9L13 2Zm0 0v7h7M8 13h8m-8 4h5',
  edit: 'm4 16-1 5 5-1L21 7l-4-4L4 16ZM14 6l4 4',
  help: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM9 9a3 3 0 1 1 4.5 2.6Q12 12.5 12 14m0 3v.1',
  close: 'M6 6l12 12M6 18 18 6',
  compare: 'M3 5h7v14H3zM14 5h7v14h-7z',
  spark: 'M10 4q1.5 8 9 9-7.5 1-9 9-1.5-8-9-9 7.5-1 9-9Zm9-3v6m-3-3h6',
  download: 'M12 3v12m-5-5 5 5 5-5M4 15v4q0 2 2 2h12q2 0 2-2v-4',
  people: 'M14 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM2 20v-1a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v1M17 5a3.5 3.5 0 0 1 0 6m2 3q3 1 3 5v1',
  check: 'm5 12 4 4L19 6',
  minus: 'M5 12h14',
  half: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 3v18',
  reset: 'M3 12a9 9 0 1 0 3-6.7L3 8m0-6v6h6',
  sliders: 'M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM17 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
};

@Component({
  selector: 'match-icon',
  host: { 'aria-hidden': 'true' },
  styles: ':host { display: inline-flex; flex: none; vertical-align: middle; }',
  template: `<svg [attr.width]="size()" [attr.height]="size()" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
    <path [attr.d]="icons[name()]" />
  </svg>`,
})
export class MatchIcon {
  name = input.required<keyof typeof paths>();
  size = input(17);
  protected icons = paths;
}

export function initials(name: string) {
  const parts = name.trim().split(/\s+/);
  return (parts[0].slice(0, 1) + (parts.length > 1 ? parts.at(-1)!.slice(0, 1) : '')).toUpperCase();
}
