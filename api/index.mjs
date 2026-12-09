// Entry point for the hosted demo on Vercel. The library is rebuilt from
// data/seed in /tmp on a cold start and is read-only for visitors.
import { createApp } from '../src/app.mjs'

let appPromise
export default async function handler(req, res) {
  appPromise ||= createApp({ dataDir: '/tmp/library', readOnly: true }).then(async (app) => { await app.index.build(); return app })
  const app = await appPromise
  return app.handle(req, res)
}
