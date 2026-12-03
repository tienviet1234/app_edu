// Quy tắc server LƯU ô số (điểm / phần nhỏ) — dùng bởi Zod `scoreBodySchema` (schemas/lmsSchemas.ts).
// Tách riêng, KHÔNG phụ thuộc zod: test phía app (src/business/scoring.test.ts) đối chiếu thẳng hàm này.
// 22/11–03/12 test đó nạp cả lmsSchemas (zod 3 của server) → trên Vercel (chỉ cài zod 4 ở thư mục gốc)
// `tsc -b` báo 11 lỗi, MỌI bản dựng frontend thất bại 6 lần liền mà máy dev vẫn đạt. Frontend chỉ được
// nạp file server KHÔNG kéo thư viện riêng của server (zod, mongoose...).

/** Client giữ scores/parts dạng `string | number` (ô nhập tự do — có thể đang là chuỗi rỗng '' khi giáo
 *  viên gõ dở). Đổi sang number, BỎ ô rỗng / null / không phải số thay vì từ chối cả lần lưu. */
export function toNumberRecord(val: unknown): Record<string, number> {
  const out: Record<string, number> = {}
  if (!val || typeof val !== 'object') return out
  for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
    if (v === '' || v == null) continue
    const n = Number(v)
    if (!Number.isNaN(n)) out[k] = n
  }
  return out
}

/** Như trên cho dạng lồng 2 tầng (parts: tiêu chí → phần → điểm). */
export function toNestedNumberRecord(val: unknown): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {}
  if (!val || typeof val !== 'object') return out
  for (const [k, group] of Object.entries(val as Record<string, unknown>)) out[k] = toNumberRecord(group)
  return out
}
