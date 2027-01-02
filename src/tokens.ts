/** css/tokens.css의 색. 캔버스에 그릴 때도 같은 값을 쓰게 한다. 획에 저장되므로 늘 #rrggbb로 준다. */
export function token(name: `--${string}`) {
  if (typeof document === 'undefined') return '#000000' // 시험은 브라우저 없이 돈다
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return value.length === 4 ? value.replace(/[^#]/g, '$&$&') : value // 빌드하면 #ffffff가 #fff로 줄어든다
}
