import { createReadStream, createWriteStream, existsSync, mkdirSync, rmSync, statSync } from 'node:fs'
import { readFile, rename, rm } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { isIP } from 'node:net'
import { extname, join, resolve, sep } from 'node:path'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { pipeline } from 'node:stream/promises'
import { createAgent, type AgentOptions } from './server/agent.ts'
import { HttpError, check, isId } from './server/http.ts'

const MAX_JSON = 20 * 1024 * 1024
const MAX_FILE = 200 * 1024 * 1024

/**
 * 다른 사이트가 자기 도메인을 이 서버의 주소로 바꿔 노트를 읽는 것(DNS 리바인딩)을 막는다.
 * IP 주소와 localhost는 그렇게 속일 수 없으므로 허용하고, 도메인은 ALLOWED_HOSTS(쉼표로 구분)에 적은 것만 받는다.
 */
function knownHost(host = '') {
  const name = URL.parse(`http://${host}`)?.hostname ?? ''
  return name === 'localhost' || isIP(name.replace(/^\[|\]$/g, '')) > 0 || (process.env.ALLOWED_HOSTS ?? '').split(',').includes(name || '-')
}

type Check = (v: any) => boolean
const isFile = (v: unknown): v is string => typeof v === 'string' && /^[\w-]{1,64}\.(pdf|png|jpg|webp|gif)$/.test(v)
const isText = (max: number): Check => (v) => typeof v === 'string' && v.length <= max
const isTime: Check = (v) => Number.isSafeInteger(v)
const orNull = (rule: Check): Check => (v) => v === null || rule(v)

const NOTE: Record<string, Check> = {
  title: isText(100),
  createdAt: isTime,
  updatedAt: isTime,
  folderId: orNull(isId),
  star: (v) => v === 0 || v === 1,
  trashedAt: orNull(isTime),
  cover: (v) => isFile(v) || (typeof v === 'string' && /^[a-z]{0,20}$/.test(v)),
  paper: (v) => ['line', 'grid', 'dot', 'blank'].includes(v),
  file: orNull(isFile),
  pages: (v) => Array.isArray(v) && v.length > 0 && v.length <= 5000
    && v.every((p) => p && isId(p.id) && p.h > 0 && p.h < 100_000 && (p.pdf === undefined || Number.isSafeInteger(p.pdf))),
}
const FOLDER: Record<string, Check> = { name: isText(100), color: (v) => /^#[0-9a-f]{6}$/.test(v), createdAt: isTime }
const ITEM: Record<string, Check> = {
  pen: (i) => Array.isArray(i.points),
  marker: (i) => Array.isArray(i.points),
  text: (i) => isText(20_000)(i.text),
  image: (i) => isFile(i.file),
}

/** 첫 버전의 DB(쪽이 번호이고 폴더가 없던 때)도 그대로 열리게 단계별로 올린다. */
function migrate(db: DatabaseSync) {
  const { user_version } = db.prepare('PRAGMA user_version').get() as { user_version: number }
  if (user_version >= 1) return
  db.exec(`
    BEGIN;
    CREATE TABLE IF NOT EXISTS notes (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS strokes (
      id TEXT PRIMARY KEY, noteId TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
      page INTEGER NOT NULL, data TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS strokes_page ON strokes(noteId, page);
    CREATE TABLE folders (id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL, createdAt INTEGER NOT NULL);
    ALTER TABLE notes ADD COLUMN folderId TEXT REFERENCES folders(id) ON DELETE SET NULL;
    ALTER TABLE notes ADD COLUMN star INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE notes ADD COLUMN trashedAt INTEGER;
    ALTER TABLE notes ADD COLUMN cover TEXT NOT NULL DEFAULT '';
    ALTER TABLE notes ADD COLUMN paper TEXT NOT NULL DEFAULT 'line';
    ALTER TABLE notes ADD COLUMN file TEXT;
    ALTER TABLE notes ADD COLUMN pages TEXT NOT NULL DEFAULT '[]';
  `)
  const last = db.prepare('SELECT max(page) AS page FROM strokes WHERE noteId = ?')
  const setPages = db.prepare('UPDATE notes SET pages = ? WHERE id = ?')
  for (const { id } of db.prepare('SELECT id FROM notes').all()) {
    const count = ((last.get(id)!.page as number | null) ?? -1) + 2
    setPages.run(JSON.stringify(Array.from({ length: count }, (_, i) => ({ id: `p${i}`, h: 1414 }))), id)
  }
  db.exec(`
    UPDATE strokes SET data = json_set(data, '$.page', 'p' || page), page = 'p' || page;
    PRAGMA user_version = 1;
    COMMIT;
  `)
}

/** 커밋하지 않는 .env에 적은 값(GEMINI_API_KEY 등)을 읽는다. 이미 있는 환경변수가 우선이다. */
export function loadEnv() {
  if (existsSync('.env')) process.loadEnvFile('.env')
}

/** /api/ 요청이면 처리하고 true를 준다. 개발 서버(vite)와 배포 서버가 함께 쓴다. */
export function createApi(dataDir: string, options?: AgentOptions) {
  const files = join(dataDir, 'files')
  mkdirSync(files, { recursive: true })
  const db = new DatabaseSync(join(dataDir, 'notes.db'))
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;')
  migrate(db)
  const agent = createAgent(db, files, options)

  const putItem = db.prepare('INSERT OR REPLACE INTO strokes (id, noteId, page, data) VALUES (?, ?, ?, ?)')
  const dropItem = db.prepare('DELETE FROM strokes WHERE id = ? AND noteId = ?')
  const pagesOf = db.prepare('SELECT DISTINCT page FROM strokes WHERE noteId = ? AND id IN (SELECT value FROM json_each(?))')
  const touch = db.prepare('UPDATE notes SET updatedAt = ? WHERE id = ?')

  /** 정해진 칸만 골라 검사한다. 열 이름이 여기서만 나오므로 SQL에 그대로 써도 된다. */
  function fields(rules: Record<string, Check>, body: any, all: boolean): [string[], SQLInputValue[]] {
    check(body && typeof body === 'object')
    const names = Object.keys(rules).filter((name) => all || body[name] !== undefined)
    check(names.length && names.every((name) => rules[name](body[name])))
    return [names, names.map((name) => (name === 'pages' ? JSON.stringify(body.pages) : body[name]))]
  }
  function insert(table: string, rules: Record<string, Check>, id: string, body: any) {
    const [names, values] = fields(rules, body, true)
    db.prepare(`INSERT INTO ${table} (id, ${names}) VALUES (?${', ?'.repeat(names.length)})
      ON CONFLICT(id) DO UPDATE SET ${names.map((n) => `${n} = excluded.${n}`)}`).run(id, ...values)
    return {}
  }
  function update(table: string, rules: Record<string, Check>, id: string, body: any) {
    const [names, values] = fields(rules, body, false)
    const { changes } = db.prepare(`UPDATE ${table} SET ${names.map((n) => `${n} = ?`)} WHERE id = ?`).run(...values, id)
    return changes ? {} : undefined
  }

  function saveItems(id: string, body: any) {
    const { add, remove } = body ?? {}
    check(Array.isArray(add) && Array.isArray(remove) && remove.every(isId))
    for (const item of add) check(item && isId(item.id) && isId(item.page) && Object.hasOwn(ITEM, item.tool) && ITEM[item.tool](item))
    const ids = [...remove, ...add.map((item) => item.id)]
    const pageIds = new Set([...pagesOf.all(id, JSON.stringify(ids)).map((row) => row.page as string), ...add.map((item) => item.page)])
    db.exec('BEGIN')
    try {
      check(touch.run(Date.now(), id).changes, 404)
      for (const itemId of remove) dropItem.run(itemId, id)
      for (const item of add) putItem.run(item.id, id, item.page, JSON.stringify(item))
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    if (pageIds.size) agent.ctx.emit('items', { noteId: id, pageIds: [...pageIds] })
    return {}
  }

  /** 노트를 쓴 뒤 비서에게 알린다. 없앤 쪽에서 읽은 글은 버린다. */
  function noteSaved<T>(id: string, body: any, result: T) {
    if (result && body.pages) {
      db.prepare('DELETE FROM blocks WHERE noteId = ? AND pageId NOT IN (SELECT value FROM json_each(?))')
        .run(id, JSON.stringify(body.pages.map((page: { id: string }) => page.id)))
    }
    if (result) agent.ctx.emit('note', { noteId: id })
    return result
  }

  function deleteNote(id: string) {
    const note = db.prepare('SELECT file, cover FROM notes WHERE id = ?').get(id)
    // shortcut: 지운 사진의 파일은 노트를 영구 삭제할 때까지 남는다. 용량이 문제가 되면 안 쓰는 파일을 정리한다.
    const pictures = db.prepare(`SELECT data ->> '$.file' AS file FROM strokes WHERE noteId = ? AND data ->> '$.tool' = 'image'`).all(id)
    db.prepare('DELETE FROM notes WHERE id = ?').run(id)
    for (const name of [note?.file, note?.cover, ...pictures.map((p) => p.file)]) {
      if (isFile(name)) rmSync(join(files, name), { force: true })
    }
    return {}
  }

  const readNote = (row: any) => row && { ...row, pages: JSON.parse(row.pages) }

  function route(method: string, url: URL, body: any): unknown {
    const [, , table, id, part, extra] = url.pathname.split('/')
    if (extra !== undefined) return
    if (id !== undefined) check(isId(id))
    switch ([method, table, id && ':id', part].filter((s) => s !== undefined).join(' ')) {
      case 'GET notes': return db.prepare('SELECT * FROM notes ORDER BY updatedAt DESC').all().map(readNote)
      case 'GET notes :id': return readNote(db.prepare('SELECT * FROM notes WHERE id = ?').get(id))
      case 'PUT notes :id': return noteSaved(id, body, insert('notes', NOTE, id, body))
      case 'PATCH notes :id': return noteSaved(id, body, update('notes', NOTE, id, body))
      case 'DELETE notes :id': return deleteNote(id)
      case 'GET notes :id items': {
        const page = url.searchParams.get('page')
        const rows = page === null
          ? db.prepare('SELECT data FROM strokes WHERE noteId = ?').all(id)
          : db.prepare('SELECT data FROM strokes WHERE noteId = ? AND page = ?').all(id, page)
        return rows.map((row) => JSON.parse(row.data as string))
      }
      case 'POST notes :id items': return saveItems(id, body)
      case 'GET search': {
        const q = url.searchParams.get('q')
        check(q && q.length <= 100)
        return db.prepare(`SELECT DISTINCT noteId AS id FROM strokes
          WHERE data ->> '$.tool' = 'text' AND instr(lower(data ->> '$.text'), lower(?))`).all(q).map((row) => row.id)
      }
      case 'GET folders': return db.prepare('SELECT * FROM folders ORDER BY name').all()
      case 'PUT folders :id': return insert('folders', FOLDER, id, body)
      case 'DELETE folders :id': db.prepare('DELETE FROM folders WHERE id = ?').run(id); return {}
    }
  }

  async function file(req: IncomingMessage, res: ServerResponse, name: string) {
    check(isFile(name), 404)
    const path = join(files, name)
    if (req.method === 'PUT') {
      const part = `${path}.part`
      try {
        await pipeline(req, limit(MAX_FILE), createWriteStream(part))
        await rename(part, path)
      } catch (error) {
        await rm(part, { force: true })
        throw error
      }
      return res.writeHead(200).end('{}')
    }
    const size = statSync(path, { throwIfNoEntry: false })?.size
    check(req.method === 'GET' && size !== undefined, 404)
    res.writeHead(200, {
      'content-type': TYPES[extname(name)], 'content-length': size,
      'x-content-type-options': 'nosniff', 'cache-control': 'private, max-age=31536000, immutable',
    })
    await pipeline(createReadStream(path), res).catch(() => {}) // 받는 쪽이 도중에 끊은 것
  }

  /** 비서의 창구. 나오는 대로 보내는 답은 한 줄에 JSON 하나씩(NDJSON) 보낸다. */
  async function agentRoute(req: IncomingMessage, res: ServerResponse, url: URL): Promise<unknown> {
    const gone = new AbortController()
    res.on('close', () => { if (!res.writableFinished) gone.abort() })
    const result = await agent.route(`${req.method} ${url.pathname.slice('/api/agent/'.length)}`,
      { query: url.searchParams, body: await readJson(req), signal: gone.signal })
    if (!result || typeof result !== 'object' || !(Symbol.asyncIterator in result)) return result
    res.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store', 'x-accel-buffering': 'no' }).flushHeaders()
    for await (const line of result as AsyncIterable<unknown>) {
      if (gone.signal.aborted) break
      res.write(`${JSON.stringify(line)}\n`)
    }
    res.end()
  }

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    if (!req.url?.startsWith('/api/')) return false
    const reply = (status: number, value: unknown) =>
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(value))
    try {
      check(knownHost(req.headers.host), 403)
      const url = new URL(req.url, 'http://local')
      if (url.pathname.startsWith('/api/files/')) {
        await file(req, res, url.pathname.slice('/api/files/'.length))
        return true
      }
      const result = url.pathname.startsWith('/api/agent/') ? await agentRoute(req, res, url) : route(req.method!, url, await readJson(req))
      if (res.headersSent) return true
      reply(result === undefined ? 404 : 200, result ?? {})
    } catch (error) {
      // 그사이 지워진 폴더를 가리키는 요청(외래 키 오류)은 다시 보내도 소용없으므로 400이다.
      const status = error instanceof HttpError ? error.status : (error as { errcode?: number }).errcode === 787 ? 400 : 500
      if (status === 500) console.error(error)
      if (res.headersSent) res.destroy() // 보내던 중이면 끊어서 덜 받은 것을 알린다
      else reply(status, {})
    }
    return true
  }
  return Object.assign(handle, {
    agent: agent.ctx,
    async close() {
      await agent.close()
      db.close()
    },
  })
}

const limit = (max: number) => async function* (source: AsyncIterable<Buffer>) {
  let size = 0
  for await (const chunk of source) {
    check((size += chunk.length) <= max, 413)
    yield chunk
  }
}

async function readJson(req: IncomingMessage) {
  const chunks: Buffer[] = []
  for await (const chunk of limit(MAX_JSON)(req)) chunks.push(chunk)
  if (!chunks.length) return
  // 다른 사이트의 폼이 몰래 쓰지 못하게 JSON만 받는다.
  check(req.headers['content-type']?.startsWith('application/json'))
  try {
    return JSON.parse(Buffer.concat(chunks).toString())
  } catch {
    throw new HttpError(400)
  }
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.wasm': 'application/wasm', '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif', '.webmanifest': 'application/manifest+json',
}

if (import.meta.main) {
  loadEnv()
  const api = createApi(process.env.DATA_DIR ?? 'data')
  const dist = resolve(import.meta.dirname, 'dist')
  const port = Number(process.env.PORT ?? 3000)
  createServer(async (req, res) => {
    if (await api(req, res)) return
    try {
      const path = decodeURIComponent(new URL(req.url!, 'http://local').pathname)
      const file = resolve(dist, path === '/' ? 'index.html' : `.${path}`)
      if (!file.startsWith(dist + sep)) throw new Error('outside dist')
      const content = await readFile(file)
      res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(content)
    } catch {
      res.writeHead(404).end('Not found')
    }
  }).listen(port, () => console.log(`http://localhost:${port}`))
}
