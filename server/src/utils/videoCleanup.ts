// Phase 19 (03/12/2026, admin chọn): tự xóa video bài nộp ĐÃ CHẤM trên R2 sau VIDEO_KEEP_DAYS ngày
// kể từ lần chấm gần nhất. Video chưa chấm KHÔNG bao giờ bị xóa ở đây (để sau, admin chưa quyết).
// Tách riêng, không phụ thuộc mongoose — có test (videoCleanup.test.ts).

/** Số ngày giữ video sau khi giáo viên chấm (cùng mốc với ảnh chấm AI) — để giáo viên xem lại /
 *  trả lời phụ huynh thắc mắc về điểm trong tháng đó. */
export const VIDEO_KEEP_DAYS = 30
/** Tối đa mỗi lần chạy — 1 lần cron không chạy quá lâu, phần còn lại để lần sau. */
export const VIDEO_CLEANUP_BATCH = 200

export interface VideoCleanupCandidate {
  status?: string
  videoKey?: string | null
  reviewedAt?: Date | string | null
}

export function videoCleanupCutoff(now: Date, keepDays = VIDEO_KEEP_DAYS): Date {
  return new Date(now.getTime() - keepDays * 86_400_000)
}

/** Bài nộp này đã tới lúc xóa video chưa: có video, ĐÃ CHẤM, chấm cách đây ≥ keepDays ngày.
 *  Nộp lại → status về 'submitted' + reviewedAt bị xóa → không xóa. Chấm lại → reviewedAt mới → đếm lại. */
export function isVideoCleanupDue(sub: VideoCleanupCandidate, now: Date, keepDays = VIDEO_KEEP_DAYS): boolean {
  if (!sub.videoKey || sub.status !== 'reviewed' || !sub.reviewedAt) return false
  const at = new Date(sub.reviewedAt)
  if (Number.isNaN(at.getTime())) return false
  return at.getTime() <= videoCleanupCutoff(now, keepDays).getTime()
}

/** Điều kiện Mongo TƯƠNG ĐƯƠNG `isVideoCleanupDue` (test đối chiếu 2 bên). Dùng cả lúc tìm lẫn lúc
 *  ghi (kèm videoKey cụ thể) để bài vừa được nộp lại / chấm lại giữa chừng không bị đụng. */
export function videoCleanupFilter(now: Date, keepDays = VIDEO_KEEP_DAYS): Record<string, unknown> {
  return {
    videoKey: { $exists: true, $nin: [null, ''] },
    status: 'reviewed',
    reviewedAt: { $lte: videoCleanupCutoff(now, keepDays) },
  }
}
