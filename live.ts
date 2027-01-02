import { execSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

/** GitHub의 main에 새 커밋이 생기면 받아서 빌드한다. 화면은 새로고침만 하면 된다. */
const run = (command: string) => execSync(command, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const now = () => new Date().toLocaleTimeString()

/** 새 서버는 켜지면서 DB 구조를 바꿀 수 있으므로, 켜기 전에 노트 DB를 따로 남긴다. */
// shortcut: data/files의 PDF와 사진은 복사하지 않고 오래된 백업도 지우지 않는다. 용량이 커지면 정리한다.
function backup(commit: string) {
  const dir = process.env.DATA_DIR ?? 'data'
  if (!existsSync(join(dir, 'notes.db'))) return
  mkdirSync(join(dir, 'backups'), { recursive: true })
  // 다시 켜도 앞선 백업을 덮지 않게 이름에 시각을 넣는다.
  const copy = join(dir, 'backups', `notes-${new Date().toISOString().replace(/\D/g, '')}-before-${commit}.db`)
  const db = new DatabaseSync(join(dir, 'notes.db'))
  try {
    db.prepare('VACUUM INTO ?').run(copy)
  } catch (error) {
    rmSync(copy, { force: true }) // 쓰다 만 파일
    throw error
  } finally {
    db.close()
  }
}
const startServer = () => spawn(process.execPath, ['server.ts'], { stdio: 'inherit' })

let running = run('git rev-parse --short HEAD')
backup(running)
let server = startServer()
let built = ''
let problem = ''
while (true) {
  try {
    if (run('git branch --show-current') !== 'main') throw new Error('main 브랜치가 아니라서 받지 않는다')
    run('git fetch -q origin main')
    // 커밋하지 않은 변경과 겹치면 git이 덮어쓰지 않고 멈춘다.
    run('git merge -q --ff-only origin/main')
    const head = run('git rev-parse --short HEAD')
    if (head !== built) {
      run('npm install --no-save --no-audit --no-fund')
      run('npm run build')
      const stopped = server.exitCode !== null || server.signalCode !== null
      if (stopped || run(`git diff --name-only ${running} ${head} -- "*.ts" ":!src" package-lock.json`)) {
        backup(head)
        if (!stopped) {
          server.kill()
          await once(server, 'exit')
        }
        server = startServer()
        running = head
        console.log(`${now()} 노트를 백업하고 서버를 다시 켬`)
      }
      built = head
      console.log(`${now()} 반영함: ${run('git log -1 --format="%h %s"')}`)
    }
    problem = ''
  } catch (error) {
    const { message, stdout = '' } = error as Error & { stdout?: string }
    if (message !== problem) console.error(`${now()} 반영하지 못해 다시 시도한다: ${message}\n${stdout}`)
    problem = message
  }
  await new Promise((done) => setTimeout(done, 15_000))
}
