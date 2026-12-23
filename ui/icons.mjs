import { s } from './dom.mjs'

/** Drawn for Seatkeeper on a 16 px grid, with lines that take the color of the text. */
const PATHS = {
  restart: 'M13 8a5 5 0 1 1-1.6-3.7M13 2v3h-3',
  later: 'M8 4.8V8l2.2 1.4M8 2.5a5.5 5.5 0 1 1 0 11a5.5 5.5 0 0 1 0-11',
  plug: 'M6 2v3M10 2v3M4 5h8v2.5a4 4 0 0 1-8 0zM8 11.5V14',
  refresh: 'M3.2 6.4a5.1 5.1 0 0 1 9.2-.8M12.8 9.6a5.1 5.1 0 0 1-9.2.8M12.8 2.4v3.4H9.4M3.2 13.6v-3.4h3.4',
  add: 'M8 3v10M3 8h10',
  pin: 'M6 2h4l-.5 4.5L12 9H4l2.5-2.5zM8 9v5',
  unpin: 'M6 2h4l-.5 4.5L12 9H4l2.5-2.5zM8 9v5M2.5 2.5l11 11',
  rename: 'M3 13l.6-2.8L10.8 3l2.2 2.2-7.2 7.2z',
  key: 'M5.5 7.5a3 3 0 1 1 0 6a3 3 0 0 1 0-6M7.7 8.3L13 3M10.5 5.5l2 2',
  remove: 'M3 4.5h10M6.5 4.5v-2h3v2M4.5 4.5l.6 9h5.8l.6-9',
  install: 'M8 2.5v7M5 7l3 3 3-3M3 13h10',
  go: 'M3 8h9.5M9 4.5L12.5 8 9 11.5',
  stop: 'M4 4l8 8M12 4l-8 8',
  done: 'M3 8.5l3.5 3.5L13 4.5',
  alert: 'M8 2.5l6 11H2zM8 6.5v3M8 11.4v.2',
  busy: 'M8 2.5a5.5 5.5 0 1 1-5.5 5.5'
}

export const icon = (name) =>
  s(`svg.icon.icon-${name}`, { viewBox: '0 0 16 16', 'aria-hidden': 'true' }, s('path', { d: PATHS[name] }))
