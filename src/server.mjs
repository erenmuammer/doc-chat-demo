// Starts the demo on http://127.0.0.1:3000 (PORT and HOST in .env change that).
import http from 'node:http'
import { loadEnv } from './env.mjs'
import { createApp } from './app.mjs'

loadEnv()
const app = await createApp()
const port = Number(process.env.PORT || 3000)
const host = process.env.HOST || '127.0.0.1'
console.log(`Indexing ${app.library.docs.length} documents...`)
try {
  await app.index.build()
} catch (err) {
  console.error(`Could not build the search index: ${err.message}`)
  console.error('If you use Ollama, check it is running (ollama serve) and the models are pulled. See README.')
  process.exit(1)
}
http.createServer(app.handle).listen(port, host, () => {
  console.log(`Model: ${app.chat.name}. Embeddings: ${app.index.embedder?.name || 'off (keyword search only)'}`)
  console.log(`Chat      http://${host}:${port}/`)
  console.log(`Admin     http://${host}:${port}/admin`)
  console.log(`Widget    http://${host}:${port}/demo-site`)
})
