import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

function collectRelativeFiles(dir: string, baseDir: string): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true })
  const results: string[] = []
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      results.push(...collectRelativeFiles(fullPath, baseDir))
      continue
    }
    const rel = `/${path.relative(baseDir, fullPath).replace(/\\/g, '/')}`
    if (rel === '/sw.js' || rel.endsWith('.map')) continue
    results.push(rel)
  }
  return results
}

function offlineShellPlugin(): Plugin {
  let outDir = 'dist'
  return {
    name: 'purple-bee-offline-shell',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir)
    },
    closeBundle() {
      const swPath = path.join(outDir, 'sw.js')
      if (!fs.existsSync(swPath)) return

      const files = Array.from(new Set(['/', ...collectRelativeFiles(outDir, outDir)])).sort()
      const version = createHash('sha256').update(files.join('|')).digest('hex').slice(0, 12)
      const original = fs.readFileSync(swPath, 'utf8')
      const updated = original
        .replace(/__PB_CACHE_VERSION__/g, version)
        .replace(
          /\/\*__PB_PRECACHE_BEGIN__\*\/[\s\S]*?\/\*__PB_PRECACHE_END__\*\//,
          JSON.stringify(files)
        )
      fs.writeFileSync(swPath, updated, 'utf8')
    }
  }
}

export default defineConfig({
  plugins: [react(), offlineShellPlugin()],
  server: {
    port: 5174
  }
})
