import mongoose from 'mongoose'
import { uploadBufferToR2, listR2Keys, deleteVideoFromR2 } from './storageService.js'
import { backupsToDelete } from '../utils/backupRetention.js'
import { dumpToGzip, type BackupDump } from '../utils/backupDump.js'

const BACKUP_PREFIX = 'backups/'

// Token đăng nhập/OTP là trạng thái phiên tạm thời (có hạn dùng riêng), không
// phải dữ liệu cần giữ lâu dài — mất đi chỉ buộc người dùng đăng nhập lại /
// xin OTP mới, không mất dữ liệu thật. Bỏ qua để backup gọn và giảm bề mặt
// rủi ro nếu file backup từng bị lộ.
const SKIP_COLLECTIONS = new Set(['refreshtokens', 'otptokens'])
// Field nhạy cảm cần loại khỏi bản dump dù đã hash 1 chiều — đọc trực tiếp
// qua native driver ở đây KHÔNG tôn trọng `select: false` của Mongoose
// (đó là cơ chế ở tầng Mongoose Query, không áp dụng khi gọi thẳng driver).
const SENSITIVE_FIELDS: Record<string, string[]> = {
  users: ['passwordHash'],
}

interface BackupResult {
  key: string
  collections: number
  documents: number
  sizeBytes: number
  deletedOld: number
}

/** Mọi collection, trừ token và mật khẩu — đọc lần lượt từng bản ghi, không nạp hết vào bộ nhớ. */
export async function buildBackupDump(): Promise<BackupDump> {
  const db = mongoose.connection.db
  if (!db) throw new Error('Database chưa kết nối.')

  const names = (await db.listCollections().toArray()).map((c) => c.name).filter((n) => !SKIP_COLLECTIONS.has(n)).sort()
  return dumpToGzip(names.map((name) => {
    const projection = Object.fromEntries((SENSITIVE_FIELDS[name] ?? []).map((f) => [f, 0]))
    return { name, docs: db.collection(name).find({}, { projection }) }
  }))
}

let running: Promise<BackupResult> | null = null

/** Sao lưu toàn bộ collection trong MongoDB đang kết nối (server đã connect
 *  sẵn khi khởi động — không cần MONGO_URI riêng ở đây) thành 1 file JSON nén gzip,
 *  đẩy lên Cloudflare R2 (cùng bucket với video, tiền tố "backups/"). Dọn bản cũ
 *  theo backupsToDelete: phát hiện lỗi muộn vẫn còn bản để lấy lại.
 *  Lịch tự động trùng lúc admin bấm "Sao lưu ngay" thì dùng chung 1 lần chạy. */
export function runDatabaseBackup(): Promise<BackupResult> {
  running ??= backupOnce().finally(() => { running = null })
  return running
}

async function backupOnce(): Promise<BackupResult> {
  const { gzip, documents, collections } = await buildBackupDump()

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
  const key = `${BACKUP_PREFIX}db-${timestamp}.json.gz`
  await uploadBufferToR2(gzip, key, 'application/gzip')

  const existing = await listR2Keys(BACKUP_PREFIX)
  const toDelete = backupsToDelete(existing.map((o) => o.key), Date.now())
  for (const oldKey of toDelete) {
    await deleteVideoFromR2(oldKey).catch(() => null) // best-effort, không chặn backup nếu xóa lỗi
  }

  return {
    key,
    collections,
    documents,
    sizeBytes: gzip.byteLength,
    deletedOld: toDelete.length,
  }
}
