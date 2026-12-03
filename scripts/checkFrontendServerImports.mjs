// Gate step: code under src/ (frontend, built on Vercel with ONLY the root node_modules) may import server files
// (tests compare app ↔ server rules), but those server files — followed transitively — must not import any
// package. 22/11–03/12: src/business/scoring.test.ts imported server/src/schemas/lmsSchemas.ts → zod 3 from
// server/node_modules on the dev machine (gate passed), zod 4 on Vercel → `tsc -b` failed, 6 deploys in a row
// never reached users. Exit 1 lists every offending import chain.
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join, dirname, resolve, relative } from 'node:path'

const ROOT = resolve(dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..')
const SERVER = join(ROOT, 'server', 'src')
const IMPORT_RE = /(?:^|\n)\s*(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g

const walk = (dir) => readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(n) ? [p] : [] })
const specs = (file) => [...readFileSync(file, 'utf8').matchAll(IMPORT_RE)].map((m) => m[1] ?? m[2])
const resolveRel = (from, spec) => {
  const base = resolve(dirname(from), spec.replace(/\.js$/, ''))
  return [base + '.ts', base + '.tsx', join(base, 'index.ts')].find(existsSync) ?? null
}

const problems = []
const seen = new Set()
function visit(file, chain) {
  if (seen.has(file)) return
  seen.add(file)
  for (const spec of specs(file)) {
    if (spec.startsWith('.')) {
      const next = resolveRel(file, spec)
      if (next) visit(next, [...chain, relative(ROOT, next)])
    } else if (!spec.startsWith('node:')) {
      problems.push(`${chain.join(' → ')} → "${spec}"`)
    }
  }
}

for (const f of walk(join(ROOT, 'src'))) {
  for (const spec of specs(f)) {
    if (!spec.startsWith('.')) continue
    const target = resolveRel(f, spec)
    if (target && target.startsWith(SERVER)) visit(target, [relative(ROOT, f), relative(ROOT, target)])
  }
}

if (problems.length) {
  console.error(`Code app (src/) nạp file server có dùng thư viện riêng của server — Vercel chỉ cài thư viện thư mục gốc nên bản dựng sẽ hỏng:\n  ${[...new Set(problems)].join('\n  ')}`)
  process.exit(1)
}
console.log(`ok — ${seen.size} file server được app nạp, không file nào dùng thư viện riêng của server`)
