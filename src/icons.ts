/*
 * 아이콘은 모두 이 앱을 위해 직접 그렸다. 24칸 안에 1.9 굵기 선으로 그리고, 한 군데만 채운다.
 * 채운 면(class f)과 빈 면(class s)은 고른 도구에서 노랑으로 바뀐다(css/tools.css).
 */
const f = (d: string) => `<path class="f" d="${d}"/>`
const l = (d: string) => `<path d="${d}"/>`

const shapes = {
  back: l('M14.5 5 7.5 12l7 7'),
  up: l('m5 15 7-7 7 7'),
  down: l('m5 9 7 7 7-7'),
  close: l('m6 6 12 12M18 6 6 18'),
  plus: l('M12 4.5v15M4.5 12h15'),
  minus: l('M4.5 12h15'),
  check: '<path d="m4.5 12.5 5 5 10-11" stroke-width="2.4"/>',
  more: '<g fill="currentColor" stroke="none"><rect x="3.5" y="10.3" width="3.4" height="3.4" rx=".8"/><rect x="10.3" y="10.3" width="3.4" height="3.4" rx=".8"/><rect x="17.1" y="10.3" width="3.4" height="3.4" rx=".8"/></g>',
  undo: f('M9 4v9L3.5 8.5z') + l('M9 8.5h5.2a5.25 5.25 0 0 1 0 10.5H7'),
  redo: f('M15 4v9l5.5-4.5z') + l('M15 8.5H9.8a5.25 5.25 0 0 0 0 10.5H17'),
  pages: l('M3.5 5h17v14h-17z') + f('M14.5 5h6v14h-6z'),
  search: l('M16.5 10.5a6 6 0 1 1-12 0 6 6 0 0 1 12 0z') + '<path d="m15.5 15.5 5 5" stroke-width="3"/>',
  sort: f('M3.5 15h7L7 20z') + l('M7 4v11M13 5.5h8M13 11h6M13 16.5h4'),
  star: l('m12 3.3 2.7 5.7 6.2.8-4.6 4.3 1.2 6.2-5.5-3.1-5.5 3.1 1.2-6.2-4.6-4.3 6.2-.8z'),
  docs: l('M9 3.5h10.5v13M4.5 7.5H15v13H4.5z') + f('M4.5 7.5H15V11H4.5z'),
  note: l('M5 3.5h14v17H5z') + f('M5 3.5h3.5v17H5z'),
  pdf: l('M5.5 3.5H14l4.5 4.5v12.5h-13zM9 13h6M9 16.5h4') + f('M13.5 3.5 18.5 8.5h-5z'),
  folder: l('M3.5 8h17v11.5h-17z') + f('M3.5 8V4.5H9L11.5 8z'),
  trash: f('M4 5.5h16V8H4z') + l('M9 5.5v-2.5h6v2.5M6 8l1 12.5h10L18 8'),
  edit: '<g transform="rotate(45 12 12)">' + l('M9 4.5h6V17H9z') + f('M9 17h6l-3 4.5z') + '</g>',
  copy: l('M9 4h11v11') + f('M4 9h11v11H4z'),
  send: f('M6 11h12l-6-7z') + l('M12 11v9.5'),
  lower: f('M6 13h12l-6 7z') + l('M12 13V3.5'),
  export: f('M7.5 8.5h9L12 3z') + l('M12 8.5V16M4.5 13v7h15v-7'),
  write: l('M3.5 14.5c5-1 8-5.5 7-9-.8-2.6-4-.8-4 4 0 4 1.5 6 4 6 2 0 3-1.6 4-3.5.6 2.5 2 3.5 6 2.5') + f('M3.5 19h17v1.5h-17z'),
  ready: l('M20.5 12a8.5 8.5 0 1 1-17 0 8.5 8.5 0 0 1 17 0z') + f('M14.8 12a2.8 2.8 0 1 1-5.6 0 2.8 2.8 0 0 1 5.6 0z'),
  finger: '<path class="s" d="M9 14V4.3a1.8 1.8 0 0 1 3.6 0V10.5l5.7 1.4a2.2 2.2 0 0 1 1.6 2.5l-.9 4.1H9.3L4.6 13.7a1.6 1.6 0 0 1 2.4-2.1L9 13.5"/>' + f('M9.3 18.5H19V21.5H9.3z'),
  ask: '<path class="s" d="M3.5 4h17v13h-17z"/>' + f('M6.5 17H12l-5.5 4.5z') + l('M9.6 8.4a2.4 2.4 0 1 1 3.6 2.1c-.8.5-1.2.9-1.2 1.7') + '<circle cx="12" cy="14.5" r="1.1" fill="currentColor" stroke="none"/>',
  eraser: '<g transform="rotate(-42 12 11)">' + l('M3.5 7h17v8h-17z') + f('M3.5 7h7.5v8H3.5z') + '</g>' + l('M12.5 20.5h8'),
  text: l('M5.5 6.5V4h13v2.5M12 4v10.5') + f('M4.5 17.6h15v3.6h-15z'),
  image: l('M3.5 4.5h17v15h-17z') + f('m3.5 17 5-6 4 4.5 2.5-2.5 5.5 5v1.5h-17z') + '<circle cx="15.5" cy="8.8" r="1.6" fill="currentColor" stroke="none"/>',
  lasso: '<path class="s" d="M6.5 15.2C4.3 14 3 12.3 3 10.2 3 6.5 7 3.8 12 3.8s9 2.7 9 6.4-4 6.4-9 6.4q-.8 0-1.5-.1" stroke-dasharray="4 2.3"/>' + f('M10.5 17a2.2 2.2 0 1 1-4.4 0 2.2 2.2 0 0 1 4.4 0z') + l('M8.2 19c.2 1.2-.4 2-1.7 2.5'),
  stop: f('M5.5 5.5h13v13h-13z'),
  pause: f('M6 5h3.5v14H6zM14.5 5H18v14h-3.5z'),
  next: f('M5 5v14l9.5-7z') + '<path d="M18.5 4v16" stroke-width="2.6"/>',
}
export type IconName = keyof typeof shapes

export const icon = (name: IconName) =>
  `<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round">${shapes[name]}</svg>`

/* 큰 그림은 선 없이 면으로만 그린다. d 먹, l 강조 색(폴더는 폴더 색), g 회색. 48칸이다. */
const big = {
  folder: '<path class="d" d="M5 9.5A1.5 1.5 0 0 1 6.5 8h12L23 13h18.5a1.5 1.5 0 0 1 1.5 1.5V30H5z"/><path class="l" d="M3.5 19h41l-1.7 20a1.5 1.5 0 0 1-1.5 1.3H6.7A1.5 1.5 0 0 1 5.2 39z"/>',
  new: '<path class="d" d="M9 6.5A1.5 1.5 0 0 1 10.5 5H14v38h-3.5A1.5 1.5 0 0 1 9 41.5zM16 5h21.5A1.5 1.5 0 0 1 39 6.5v35a1.5 1.5 0 0 1-1.5 1.5H16z"/><path class="l" d="M25.7 16h3.6v6.2h6.2v3.6h-6.2V32h-3.6v-6.2h-6.2v-3.6h6.2z"/>',
  quick: '<path class="l" d="M8 6.5A1.5 1.5 0 0 1 9.5 5h29A1.5 1.5 0 0 1 40 6.5v35a1.5 1.5 0 0 1-1.5 1.5h-29A1.5 1.5 0 0 1 8 41.5z"/><path class="d" d="M26.5 10 14.5 26.5h8L20.5 38l13-17h-8.3z"/>',
  pdf: '<path class="d" d="M8 6.5A1.5 1.5 0 0 1 9.5 5H28v12h12v24.5a1.5 1.5 0 0 1-1.5 1.5h-29A1.5 1.5 0 0 1 8 41.5z"/><path class="g" d="M30.5 5 40 14.5h-9.5z"/><path class="l" d="M22.2 19h3.6v9.5h5.7L24 37.5l-7.5-9h5.7z"/>',
  sheets: '<path class="d" d="M17.5 4.3 40.8 8.4a1.5 1.5 0 0 1 1.2 1.7L37.4 36.5 13.5 32z"/><path class="l" d="M6 12.5A1.5 1.5 0 0 1 7.5 11h24a1.5 1.5 0 0 1 1.5 1.5v30a1.5 1.5 0 0 1-1.5 1.5h-24A1.5 1.5 0 0 1 6 42.5z"/><path class="p" d="M10.5 31c6-1.5 11-7 9.5-11.5-1.2-3.5-5.5-1-5.5 5 0 5.5 2 8.5 5.5 8.5 3.8 0 5.5-3 8.5-7"/>',
  bin: '<path class="l" d="M18 5h12a1.5 1.5 0 0 1 1.5 1.5V9H41v5H7V9h9.5V6.5A1.5 1.5 0 0 1 18 5z"/><path class="d" d="M9.5 16.5h29l-2.3 25a1.5 1.5 0 0 1-1.5 1.5H13.3a1.5 1.5 0 0 1-1.5-1.5z"/><path class="c" d="M18.5 22.5 19.5 37M29.5 22.5 28.5 37"/>',
  doc: '<path class="d" d="M8 6.5A1.5 1.5 0 0 1 9.5 5H28v12h12v24.5a1.5 1.5 0 0 1-1.5 1.5h-29A1.5 1.5 0 0 1 8 41.5z"/><path class="g" d="M30.5 5 40 14.5h-9.5z"/><path class="l" d="M14 23h20v4H14zM14 31h13v4H14z"/>',
}
export const art = (name: keyof typeof big) => `<svg class="art ${name}" viewBox="0 0 48 48" aria-hidden="true">${big[name]}</svg>`

/*
 * 펜 그림. 촉이 위로 선 펜을 면으로만 그리고, 아래는 단추 끝에서 잘린다. 34×60칸이다.
 * 종류는 촉과 목의 윤곽으로, 색은 촉과 이름표의 줄로, 굵기는 그 줄의 굵기로 나타낸다.
 */
const nibs = {
  ball: { tip: 'M15.2 3.8a1.8 1.8 0 0 1 3.6 0L21.5 14h-9z', neck: 'M12.5 14h9L25 27H9z', body: [9, 27, 16] },
  fountain: { tip: 'M17 1.5 22.2 14q1.3 4-.7 12h-9q-2-8-.7-12z', neck: 'M12 26h10l1.5 5h-13z', body: [8.5, 31, 17] },
  brush: { tip: 'M18.8.5c-.4 5.5 4.2 9.5 4.2 16.5 0 3.5-1 6-1.8 9h-8.4c-.8-3-1.8-5.5-1.8-9 0-7.5 5.8-9.5 7.8-16.5z', neck: 'M12 26h10v6H12z', body: [9, 32, 16] },
  felt: { tip: 'M13 7a4 4 0 0 1 8 0v8h-8z', neck: 'M12.5 15h9l4.5 9v3H8v-3z', body: [7.5, 27, 19] },
  pencil: { tip: 'M16.1 2.8q.9-1.7 1.8 0L22 13H12z', neck: 'M12 13h10L26 27H8z', body: [8, 25, 18] },
  dash: { tip: 'M15.2 2.5h3.6v10h-3.6z', neck: 'M14 12.5h6V18h3v9H11v-9h3z', body: [9, 27, 16] },
  round: { tip: 'M11 10a6 6 0 0 1 12 0v6H11z', neck: 'M10.5 16h13l5 8v3h-23v-3z', body: [5, 27, 24] },
  chisel: { tip: 'M11 11.5 23 4.5V16H11z', neck: 'M10.5 16h13l5 8v3h-23v-3z', body: [5, 27, 24] },
}
export function penArt(name: keyof typeof nibs, color: string, line: number) {
  const { tip, neck, body: [x, y, w] } = nibs[name]
  const middle = y + 8.5
  return `<svg class="nib" width="34" height="60" viewBox="0 0 34 60" preserveAspectRatio="xMidYMin slice" aria-hidden="true">
    <path class="g" d="${neck}"/>
    <path class="d" d="${name === 'pencil' ? 'M8 26q3-3.5 6 0 3 3.5 6 0 3-3.5 6 0V60H8z' : `M${x} ${y + 1}a1 1 0 0 1 1-1h${w - 2}a1 1 0 0 1 1 1V60H${x}z`}"/>
    <path fill="${color}" stroke="#0003" stroke-width=".7" d="${tip}"/>${name === 'fountain' ? '<path class="c" d="M17 9v8"/><circle class="w" cx="17" cy="18" r="1.5"/>' : ''}
    <path class="w" d="M${x + 2.5} ${middle - 5}h${w - 5}v10h${5 - w}z"/>
    <path d="M${x + 4} ${middle}h${w - 8}" stroke="${color}" stroke-width="${line}"${name === 'dash' ? ` stroke-dasharray="2 1"` : ''}/></svg>`
}
