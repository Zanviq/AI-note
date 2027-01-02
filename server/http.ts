export class HttpError extends Error {
  status: number
  constructor(status: number) {
    super(String(status))
    this.status = status
  }
}
export function check(ok: unknown, status = 400): asserts ok {
  if (!ok) throw new HttpError(status)
}
export const isId = (v: unknown): v is string => typeof v === 'string' && /^[\w-]{1,64}$/.test(v)
