import { cpSync } from 'node:fs'
import { defineConfig } from 'vite'
import { createApi } from './server.ts'

export default defineConfig({
  plugins: [{
    name: 'api',
    configureServer(server) {
      const api = createApi(process.env.DATA_DIR ?? 'data')
      server.middlewares.use(async (req, res, next) => { if (!(await api(req, res))) next() })
    },
    // 글꼴을 품지 않은 한글 PDF를 그리는 데 필요한 자료. 개발 서버는 node_modules에서 바로 준다.
    closeBundle() {
      for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) cpSync(`node_modules/pdfjs-dist/${dir}`, `dist/pdfjs/${dir}`, { recursive: true })
    },
  }],
})
