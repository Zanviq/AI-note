import type { Area } from '../area.ts'

/** 손글씨와 PDF를 읽어 blocks에 저장한다. 다 읽으면 ctx.emit('read', …)로 알린다. */
export const recognizeArea: Area = {}
