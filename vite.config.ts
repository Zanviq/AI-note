import { cpSync } from 'node:fs'
import { defineConfig } from 'vite'
import { createApi, loadEnv } from './server.ts'

export default defineConfig({
  // 적으면 Vite 기본 목록을 대신하므로 기본 목록(8.4 기준)을 그대로 옮기고 끝에 노트 데이터를 더했다.
  server: { fs: { deny: ['.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}', '.npmrc', '.yarnrc.yml', '**/.git/**', '**/data/**'] } },
  plugins: [{
    name: 'api',
    configureServer(server) {
      loadEnv()
      const api = createApi(process.env.DATA_DIR ?? 'data')
      // 설정이 바뀌어 다시 켜질 때 대기열이 둘이 되지 않게 한다.
      server.httpServer?.on('close', () => { api.close().catch(console.error) })
      server.middlewares.use(async (req, res, next) => { if (!(await api(req, res))) next() })
    },
    // 글꼴을 품지 않은 한글 PDF를 그리는 데 필요한 자료. 개발 서버는 node_modules에서 바로 준다.
    closeBundle() {
      for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) cpSync(`node_modules/pdfjs-dist/${dir}`, `dist/pdfjs/${dir}`, { recursive: true })
    },
  }],
})
