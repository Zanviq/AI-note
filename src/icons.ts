/*
 * 아이콘은 모두 이 앱을 위해 직접 그렸다. 24칸 안에 1.5 굵기 선으로만 그린다.
 * 면(f)은 선으로 그리면 뜻이 사라지는 것에만 쓴다: 더 보기의 점, 준비된 답의 점, 재생 단추.
 */
const f = (d: string) => `<path fill="currentColor" d="${d}"/>`
const l = (d: string) => `<path d="${d}"/>`
const dot = (x: number, y: number, r: number) => `<circle cx="${x}" cy="${y}" r="${r}" fill="currentColor" stroke="none"/>`

const shapes = {
  back: l('M14.5 5 7.5 12l7 7'),
  up: l('m5 15 7-7 7 7'),
  down: l('m5 9 7 7 7-7'),
  close: l('m6 6 12 12M18 6 6 18'),
  plus: l('M12 5v14M5 12h14'),
  minus: l('M5 12h14'),
  check: l('m4.5 12.5 5 5 10-11'),
  more: dot(5.5, 12, 1.5) + dot(12, 12, 1.5) + dot(18.5, 12, 1.5),
  undo: l('M8.5 4 4 8.5 8.5 13M4 8.5h10.5a5.5 5.5 0 0 1 0 11H7'),
  redo: l('M15.5 4 20 8.5 15.5 13M20 8.5H9.5a5.5 5.5 0 0 0 0 11H17'),
  pages: l('M3.5 5h17v14h-17zM14.5 5v14'),
  search: l('M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0zM15.2 15.2l5.3 5.3'),
  sort: l('M7 4.5v15M3.5 16 7 19.5l3.5-3.5M13.5 6h7M13.5 11.5h5M13.5 17h3'),
  star: l('m12 3.3 2.7 5.7 6.2.8-4.6 4.3 1.2 6.2-5.5-3.1-5.5 3.1 1.2-6.2-4.6-4.3 6.2-.8z'),
  docs: l('M9 3.5h10.5v13M4.5 7.5H15v13H4.5z'),
  note: l('M5 3.5h14v17H5zM8.5 3.5v17'),
  pdf: l('M5.5 3.5H14l4.5 4.5v12.5h-13zM14 3.5V8h4.5M9 13h6M9 16.5h4'),
  folder: l('M3.5 19.5v-15h6l2.5 3.5h8.5v11.5z'),
  trash: l('M4 6h16M9 6V3.5h6V6M6 6l1 14.5h10L18 6'),
  edit: l('M4 20l1-4.5L16.5 4 20 7.5 8.5 19zM14 6.5l3.5 3.5'),
  copy: l('M9 4h11v11M4 9h11v11H4z'),
  send: l('M12 20V4.5M5.5 11 12 4.5l6.5 6.5'),
  lower: l('M12 4v15.5M5.5 13l6.5 6.5 6.5-6.5'),
  export: l('M12 16V3.5M7.5 8 12 3.5 16.5 8M4.5 13v7h15v-7'),
  write: l('M3.5 14.5c5-1 8-5.5 7-9-.8-2.6-4-.8-4 4 0 4 1.5 6 4 6 2 0 3-1.6 4-3.5.6 2.5 2 3.5 6 2.5M3.5 20h17'),
  ready: l('M20.5 12a8.5 8.5 0 1 1-17 0 8.5 8.5 0 0 1 17 0z') + dot(12, 12, 2.5),
  finger: l('M9 14V4.3a1.8 1.8 0 0 1 3.6 0V10.5l5.7 1.4a2.2 2.2 0 0 1 1.6 2.5L18.7 20.5H10L4.6 13.7a1.6 1.6 0 0 1 2.4-2.1L9 13.5'),
  ask: l('M3.5 4h17v13h-8.5l-5 4v-4h-3.5zM9.6 8.4a2.4 2.4 0 1 1 3.6 2.1c-.8.5-1.2.9-1.2 1.7') + dot(12, 14.4, 1),
  eraser: '<g transform="rotate(-42 12 11)">' + l('M3.5 7h17v8h-17zM10.5 7v8') + '</g>' + l('M12.5 20.5h8'),
  text: l('M5 7.5V4.5h14v3M12 4.5v15M9 19.5h6'),
  image: l('M3.5 4.5h17v15h-17zM3.5 17l5-6 4 4.5 2.5-2.5 5.5 5M17 9a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0z'),
  lasso: '<path d="M6.5 15.2C4.3 14 3 12.3 3 10.2 3 6.5 7 3.8 12 3.8s9 2.7 9 6.4-4 6.4-9 6.4q-.8 0-1.5-.1" stroke-dasharray="3.6 2"/>' + l('M10.5 17a2.2 2.2 0 1 1-4.4 0 2.2 2.2 0 0 1 4.4 0zM8.2 19.2c.2 1.2-.4 2-1.7 2.3'),
  stop: f('M6 6h12v12H6z'),
  pause: l('M9 5.5v13M15 5.5v13'),
  next: l('M6 5.5v13l9-6.5zM18 5.5v13'),
}
export type IconName = keyof typeof shapes

export const icon = (name: IconName) =>
  `<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round">${shapes[name]}</svg>`

/* 큰 그림도 선으로만 그린다. 48칸이다. 폴더의 색표(class f)에만 폴더 색이 들어간다. */
const big = {
  folder: '<path class="f" d="M5 19V8.5h13.5l4 5.5H43v5z"/><path d="M5 19h38v20.5H5z"/>',
  new: l('M10 5h28v38H10zM16 5v38M27 17v14M20 24h14'),
  quick: l('M9 5h30v38H9zM26 12 16.5 26h7L21.5 36l10-14h-7z'),
  pdf: l('M9 5h20l10 10v28H9zM29 5v10h10M24 21v14M18 29.5l6 6 6-6'),
  sheets: l('M17 11l1-6.5L41.5 8.3 37 36.5l-4-.6M6 11h27v33H6zM10.5 31c6-1.5 11-7 9.5-11.5-1.2-3.5-5.5-1-5.5 5 0 5.5 2 8.5 5.5 8.5 3.8 0 5.5-3 8.5-7'),
  bin: l('M7 12h34M17 12V6h14v6M10.5 12l2.5 31h22l2.5-31M19.5 20l.8 15M28.5 20l-.8 15'),
  doc: l('M9 5h20l10 10v28H9zM29 5v10h10M16 24h16M16 31h11'),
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
