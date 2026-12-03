import { Submission } from '../models/Submission.js'
import { deleteVideoFromR2 } from './storageService.js'
import { videoCleanupFilter, VIDEO_CLEANUP_BATCH } from '../utils/videoCleanup.js'

/** Phase 19: xóa video bài nộp ĐÃ CHẤM quá VIDEO_KEEP_DAYS ngày (quy tắc ở utils/videoCleanup.ts).
 *  Gọi qua POST /api/cron/cleanup-videos (GitHub Actions, mỗi đêm).
 *
 *  Thứ tự an toàn từng bài: (1) gỡ videoKey trên Mongo CÓ ĐIỀU KIỆN (vẫn đúng key đó, vẫn đã chấm quá
 *  hạn — bài vừa nộp lại / chấm lại giữa chừng không khớp nên không bị đụng); (2) xóa file trên R2;
 *  R2 lỗi → trả videoKey lại (nếu chưa ai ghi key mới) để lần sau thử lại, không để bản ghi "đã xóa"
 *  mà file vẫn nằm trên R2. Bài nộp, điểm, nhận xét giữ nguyên — chỉ mất file video. */
export async function runVideoCleanup(now = new Date()): Promise<{ deleted: number; failed: number; remaining: boolean }> {
  const filter = videoCleanupFilter(now)
  const due = await Submission.find(filter, '_id videoKey videoMimeType')
    .sort({ reviewedAt: 1 })
    .limit(VIDEO_CLEANUP_BATCH + 1)
    .lean()
  const batch = due.slice(0, VIDEO_CLEANUP_BATCH)

  let deleted = 0
  let failed = 0
  for (const sub of batch) {
    const key = sub.videoKey!
    const claimed = await Submission.updateOne(
      { ...filter, _id: sub._id, videoKey: key },
      { $unset: { videoKey: 1, videoMimeType: 1 }, $set: { videoDeletedAt: now } },
    )
    if (claimed.modifiedCount !== 1) continue
    try {
      await deleteVideoFromR2(key)
      deleted++
    } catch (e) {
      failed++
      console.error(`[videoCleanup] R2 delete failed for ${String(sub._id)}:`, (e as Error).message)
      await Submission.updateOne(
        { _id: sub._id, videoKey: { $exists: false } },
        { $set: { videoKey: key, ...(sub.videoMimeType ? { videoMimeType: sub.videoMimeType } : {}) }, $unset: { videoDeletedAt: 1 } },
      )
    }
  }
  return { deleted, failed, remaining: due.length > VIDEO_CLEANUP_BATCH }
}
