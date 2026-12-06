import { describe, it, expect } from 'vitest'
import { mkdtempSync, writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { precompress } from '../../scripts/precompress.mjs'

// The host serves dist/assets/*.gz to browsers that accept gzip
// (public/.htaccess); a wrong copy would break the app for everyone.
describe('precompress', () => {
  it('writes a .gz beside each script and stylesheet that decompresses to the same bytes', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kp-precompress-'))
    mkdirSync(join(dir, 'nested'))
    const js = 'export const a = 1;\n'.repeat(500)
    writeFileSync(join(dir, 'index-abc.js'), js)
    writeFileSync(join(dir, 'nested', 'page-def.css'), '.a{color:red}\n'.repeat(200))
    writeFileSync(join(dir, 'tiny.js'), 'x()')
    writeFileSync(join(dir, 'photo.png'), Buffer.alloc(4096))

    const written = precompress(dir)

    expect(gunzipSync(readFileSync(join(dir, 'index-abc.js.gz'))).toString()).toBe(js)
    expect(existsSync(join(dir, 'nested', 'page-def.css.gz'))).toBe(true)
    expect(existsSync(join(dir, 'tiny.js.gz'))).toBe(false) // too small to be worth it
    expect(existsSync(join(dir, 'photo.png.gz'))).toBe(false) // already compressed formats are left alone
    expect(written.map((f) => f.name).sort()).toEqual(['index-abc.js', 'page-def.css'])
  })
})
