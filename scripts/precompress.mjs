// Write a gzip copy beside every script and stylesheet in dist/assets.
//
// The cPanel host compresses nothing itself, so the app's main script went out
// at ~740 KB: 3 s on the first visit after each release, measured 2026-12-06,
// and far longer on mobile data. public/.htaccess hands these .gz copies to
// any browser that accepts gzip. Runs after every `npm run build` (postbuild).
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync, constants } from 'node:zlib'

const COMPRESSIBLE = /\.(js|css|svg)$/
const MIN_BYTES = 1024 // below this the headers cost more than gzip saves

export function precompress(dir) {
  const written = []
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      written.push(...precompress(path))
      continue
    }
    if (!COMPRESSIBLE.test(name)) continue
    const raw = readFileSync(path)
    if (raw.length < MIN_BYTES) continue
    const gz = gzipSync(raw, { level: constants.Z_BEST_COMPRESSION })
    if (gz.length >= raw.length) continue
    writeFileSync(`${path}.gz`, gz)
    written.push({ name, raw: raw.length, gz: gz.length })
  }
  return written
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const assets = fileURLToPath(new URL('../dist/assets', import.meta.url))
  const written = precompress(assets)
  const raw = written.reduce((n, f) => n + f.raw, 0)
  const gz = written.reduce((n, f) => n + f.gz, 0)
  console.log(`precompress: ${written.length} files, ${(raw / 1024).toFixed(0)} KB -> ${(gz / 1024).toFixed(0)} KB gzipped`)
}
