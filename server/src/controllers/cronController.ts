import type { Request, Response } from 'express'
import { runReminderCheck } from '../services/reminderService.js'
import { runDatabaseBackup } from '../services/backupService.js'
import { runAiPhotoCleanup } from '../services/aiGradedPhotoService.js'
import { runVideoCleanup } from '../services/videoCleanupService.js'
import { runBillingReminders } from '../services/billingReminderService.js'
import { sendDataHealthAlert } from '../services/dataHealthService.js'
import { ok, unauthorized } from '../utils/response.js'
import { asyncHandler } from '../utils/asyncHandler.js'
import { env } from '../config/env.js'

function checkCronSecret(req: Request): boolean {
  const secret = req.headers['x-cron-secret']
  return !!env.CRON_SECRET && secret === env.CRON_SECRET
}

/** POST /api/cron/check-reminders — gọi bởi GitHub Actions theo lịch, xác thực qua header x-cron-secret */
export const checkReminders = asyncHandler(async (req: Request, res: Response) => {
  if (!checkCronSecret(req)) {
    unauthorized(res, 'Invalid cron secret.')
    return
  }
  const result = await runReminderCheck()
  ok(res, result)
})

/** POST /api/cron/backup-database — sao lưu toàn bộ MongoDB lên R2 theo lịch */
export const backupDatabase = asyncHandler(async (req: Request, res: Response) => {
  if (!checkCronSecret(req)) {
    unauthorized(res, 'Invalid cron secret.')
    return
  }
  const result = await runDatabaseBackup()
  ok(res, result)
})

/** POST /api/cron/cleanup-ai-photos — xóa ảnh bài kiểm tra đã lưu (AiGradedPhoto)
 *  quá hạn 30 ngày, cả trên Cloudinary lẫn Mongo. */
export const cleanupAiPhotos = asyncHandler(async (req: Request, res: Response) => {
  if (!checkCronSecret(req)) {
    unauthorized(res, 'Invalid cron secret.')
    return
  }
  const result = await runAiPhotoCleanup()
  ok(res, result)
})

/** POST /api/cron/cleanup-videos — phase 19: xóa video bài nộp ĐÃ CHẤM quá 30 ngày trên R2
 *  (bài nộp, điểm, nhận xét giữ nguyên). Video chưa chấm không bị xóa. */
export const cleanupVideos = asyncHandler(async (req: Request, res: Response) => {
  if (!checkCronSecret(req)) {
    unauthorized(res, 'Invalid cron secret.')
    return
  }
  const result = await runVideoCleanup()
  ok(res, result)
})

/** POST /api/cron/check-billing-reminders — nhắc học phí chưa thu quá hạn +
 *  lương giáo viên tháng trước chưa trả, gọi mỗi ngày qua GitHub Actions. */
export const checkBillingReminders = asyncHandler(async (req: Request, res: Response) => {
  if (!checkCronSecret(req)) {
    unauthorized(res, 'Invalid cron secret.')
    return
  }
  const result = await runBillingReminders()
  ok(res, result)
})

/** POST /api/cron/check-data-health — mỗi sáng báo vào chuông admin khi dữ liệu có
 *  mục "cần xử lý ngay". Lỗi thì lần chạy GitHub Actions đỏ, không im lặng. */
export const checkDataHealth = asyncHandler(async (req: Request, res: Response) => {
  if (!checkCronSecret(req)) {
    unauthorized(res, 'Invalid cron secret.')
    return
  }
  const result = await sendDataHealthAlert()
  ok(res, result)
})
