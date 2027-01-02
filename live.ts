import { execSync, spawn } from 'node:child_process'

/** GitHub의 main에 새 커밋이 생기면 받아서 빌드한다. 화면은 새로고침만 하면 된다. */
const run = (command: string) => execSync(command, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

// --watch라서 새로 받은 커밋이 server.ts를 바꾸면 서버도 다시 켜진다.
spawn(process.execPath, ['--watch', 'server.ts'], { stdio: 'inherit' })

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
      built = head
      console.log(`${new Date().toLocaleTimeString()} 반영함: ${run('git log -1 --format="%h %s"')}`)
    }
    problem = ''
  } catch (error) {
    const { message, stdout = '' } = error as Error & { stdout?: string }
    if (message !== problem) console.error(`${new Date().toLocaleTimeString()} 반영하지 못해 다시 시도한다: ${message}\n${stdout}`)
    problem = message
  }
  await new Promise((done) => setTimeout(done, 15_000))
}
