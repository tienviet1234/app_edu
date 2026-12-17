// CHỈ ĐỌC database — lưu 1 bản sao lưu đầy đủ về máy này (server/backups/, git bỏ qua).
// Dùng khi sao lưu tự động lên R2 đang hỏng, hoặc trước một việc lớn. File có dữ liệu học sinh,
// KHÔNG mã hóa: giữ trên máy, đừng gửi đi. Đọc lại file vừa ghi để chắc là dùng được.
// Chạy: cd server && npx tsx src/scripts/backupToLocal.ts
import fs from 'node:fs'
import path from 'node:path'
import mongoose from 'mongoose'
import { connectDB } from '../config/db.js'
import { buildBackupDump } from '../services/backupService.js'
import { parseBackupFile } from '../utils/backupRestore.js'

async function main() {
  await connectDB()
  const dump = await buildBackupDump()
  const file = path.resolve(process.cwd(), 'backups', `db-${new Date().toISOString().replace(/[:.]/g, '-')}.json.gz`)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, dump.gzip, { flag: 'wx' })

  const back = parseBackupFile(fs.readFileSync(file))
  const readBack = Object.values(back).reduce((n, docs) => n + docs.length, 0)
  if (readBack !== dump.documents) throw new Error(`File đọc lại có ${readBack} bản ghi, lúc lưu là ${dump.documents}. Không dùng file này.`)
  for (const [name, docs] of Object.entries(back)) console.log(`  ${name}: ${docs.length}`)
  console.log(`✓ Đã lưu ${dump.documents} bản ghi / ${dump.collections} bảng, ${(dump.gzip.byteLength / 1048576).toFixed(1)} MB (chưa nén ${(dump.jsonBytes / 1048576).toFixed(0)} MB)\n  ${file}`)
  await mongoose.disconnect()
}
main().catch(async (e) => { console.error('LỖI:', e?.message ?? e); await mongoose.disconnect().catch(() => null); process.exit(1) })
