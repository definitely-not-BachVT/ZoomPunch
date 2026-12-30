import { defineConfig } from 'vite'

export default defineConfig({
  // Hai máy khác bản game thì không đấu online với nhau được
  define: { 'import.meta.env.BUILD': JSON.stringify(Date.now().toString(36)) },
  // Lúc phát triển, máy chủ phòng chạy riêng bằng npm run server
  server: { proxy: { '/room': { target: 'ws://localhost:8787', ws: true } } },
})
