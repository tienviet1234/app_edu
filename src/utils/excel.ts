// xlsx-js-style = xlsx (cùng cách dùng) + ghi được định dạng ô (tô màu, gộp ô,
// xuống dòng) — bản miễn phí của xlsx không ghi định dạng. Chỉ dùng để GHI file.
import * as XLSX from 'xlsx-js-style'
import type { AppData, ClassData } from '@/types'
import { getClassRubric } from '@/constants/rubrics'
import { statsOf } from '@/business/stats'
import { rankingOf } from '@/business/ranking'
import { buildComment, sessionDetailsOf, type SessionScoreItem } from '@/business/report'
import { sessionScore, compScore, sessionComps } from '@/business/scoring'
import { round1, todayISO, viDate, viDateTime } from '@/utils/format'
import { sessionLabelOf } from '@/business/tuition'
import { orderSessionRowsForExport } from '@/business/exportOrder'
import { weekdayLabel } from '@/business/attendanceOverview'

export interface ExportPeriod {
  from: number
  to: number
  label: string
}

/** Export scores for all students in a class period as .xlsx — sheet 1 tổng
 *  hợp (1 dòng/học sinh, có nhận xét), sheet 2 CHI TIẾT TỪNG BUỔI (bài tập
 *  giao buổi nào, tình hình buổi đó) — đúng mức chi tiết như "Xuất Excel
 *  Tổng quan" bên Báo cáo + Học phí, chỉ khác là KHÔNG có cột tiền (màn Báo
 *  cáo này không tính học phí).
 *  p.from/p.to là chỉ số buổi RIÊNG của từng học sinh (mỗi em có buổi khác
 *  nhau) — áp cùng khoảng chỉ số cho mọi học sinh; xếp hạng dùng chuẩn hiện
 *  tại (không gắn với 1 mốc ngày cụ thể của kỳ, để đơn giản và luôn nhất quán). */
export function exportScores(cls: ClassData, p: ExportPeriod): void {
  const r = getClassRubric(cls)
  const ranking = rankingOf(cls)

  const headers = [
    'STT',
    'Học sinh',
    ...r.comps.map((c) => c.label),
    'Chuyên cần',
    'Tổng điểm',
    'Xếp hạng',
    'Chuỗi',
    'BTVN',
    'Nhận xét',
  ]

  const rows = cls.students.map((st, i) => {
    const s = statsOf(cls, st.sessions.slice(p.from, p.to))
    const place = ranking.find((x) => x.student.id === st.id)?.place ?? '-'
    return [
      i + 1,
      st.name,
      // "bao nhiêu trên bao nhiêu" — tổng điểm đạt/tối đa THẬT của kỳ này
      // (cộng đúng theo mức của từng buổi, không phải % hay điểm thô).
      ...r.comps.map((c) => (s.catPts[c.key].max > 0 ? `${round1(s.catPts[c.key].earned)}/${round1(s.catPts[c.key].max)}` : '')),
      round1(s.attendScore),
      round1(s.monthTotal),
      place,
      s.streak,
      // hwRate đã là % (0–100) sẵn — nhân lại *100 ở đây từng khiến cột này
      // hiện tới hàng nghìn %.
      `${Math.round(s.hwRate)}%`,
      buildComment(st.name, s, r),
    ]
  })

  // Sort by total score descending
  rows.sort((a, b) => Number(b[r.comps.length + 3]) - Number(a[r.comps.length + 3]))

  const ws = XLSX.utils.aoa_to_sheet([headers, ...rows])

  // Column widths
  ws['!cols'] = [
    { wch: 5 },
    { wch: 20 },
    ...r.comps.map(() => ({ wch: 14 })),
    { wch: 10 },
    { wch: 10 },
    { wch: 8 },
    { wch: 8 },
    { wch: 8 },
    { wch: 50 },
  ]

  const wb = XLSX.utils.book_new()

  // "Chi tiết từng buổi" (nội dung đáng xem nhất) lên TRƯỚC — Excel luôn mở
  // vào sheet đầu tiên khi mở file, để sheet tổng hợp (chỉ vài dòng, dễ nhìn
  // "cụt" nếu ít học sinh) lên trước dễ gây cảm giác file không có gì chi tiết.
  const sessionDetails = cls.students.flatMap((st) =>
    sessionDetailsOf(st, p.from, p.to, r).map((d) => ({ studentName: st.name, sessionOffset: st.sessionOffset, ...d })),
  )
  if (sessionDetails.length) {
    const rows = sessionDetails.map((d) => ({ ...d, no: sessionLabelOf(d.no, cls.perMonth, d.sessionOffset), sortNo: d.no }))
    XLSX.utils.book_append_sheet(wb, sessionDetailSheet(rows, false), 'Chi tiết từng buổi')
  }

  XLSX.utils.book_append_sheet(wb, ws, p.label.replace(/[\\/?*[\]:]/g, '_').slice(0, 31))

  XLSX.writeFile(wb, `${cls.name}_${p.label}_diemso.xlsx`)
}

/** Export attendance sheet — cột là HỢP các ngày xuất hiện ở bất kỳ học sinh
 *  nào (mỗi em có buổi riêng), ô trống (không phải "Vắng") cho ngày học sinh
 *  đó không có buổi học. */
export function exportAttendance(cls: ClassData): void {
  const ATTEND_LABEL: Record<string, string> = {
    present: 'P',
    late: 'M',
    excused: 'P*',
    absent: 'V',
  }

  const dateSet = new Set<string>()
  cls.students.forEach((st) => st.sessions.forEach((s) => dateSet.add(s.date)))
  const dates = [...dateSet].sort()

  const headers = ['STT', 'Học sinh', ...dates, 'Tổng buổi', 'Vắng', 'Muộn', 'Có phép']

  const rows = cls.students.map((st, i) => {
    const byDate = new Map(st.sessions.map((s) => [s.date, s]))
    const marks = dates.map((d) => {
      const s = byDate.get(d)
      return s ? (ATTEND_LABEL[s.entry.attendance] ?? '') : ''
    })
    const absent = st.sessions.filter((s) => s.entry.attendance === 'absent').length
    const late = st.sessions.filter((s) => s.entry.attendance === 'late').length
    const excused = st.sessions.filter((s) => s.entry.attendance === 'excused').length
    return [i + 1, st.name, ...marks, st.sessions.length, absent, late, excused]
  })

  const ws = XLSX.utils.aoa_to_sheet([headers, ...rows])
  ws['!cols'] = [{ wch: 5 }, { wch: 20 }, ...dates.map(() => ({ wch: 10 })), { wch: 9 }, { wch: 6 }, { wch: 6 }, { wch: 8 }]

  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, 'Điểm danh')
  XLSX.writeFile(wb, `${cls.name}_diemdanh.xlsx`)
}

const ATTEND_LABEL_FULL: Record<string, string> = {
  present: 'Có mặt', late: 'Muộn', excused: 'Có phép', absent: 'Vắng',
}

/** Xuất TOÀN BỘ dữ liệu (mọi lớp, mọi học sinh, mọi buổi đã chấm) ra 1 file
 *  Excel dễ đọc — sheet "Tổng quan" liệt kê các lớp, mỗi lớp có 1 sheet
 *  riêng ghi chi tiết từng buổi của từng học sinh. Đây là bản xem/đối chiếu
 *  bằng mắt, KHÔNG dùng để nhập lại vào app (muốn khôi phục đầy đủ, dùng nút
 *  "Xuất file sao lưu" — file .json giữ nguyên cấu trúc để "Nhập lại" đọc được). */
export function exportFullBackupXlsx(data: AppData): void {
  const wb = XLSX.utils.book_new()

  const overviewHeaders = ['Lớp', 'Giáo viên', 'Cấp', 'Số học sinh', 'Tổng số buổi đã chấm']
  const overviewRows = data.classes.map((cls) => [
    cls.name,
    cls.teacher ?? '',
    cls.level,
    cls.students.length,
    cls.students.reduce((a, s) => a + s.sessions.length, 0),
  ])
  const overviewWs = XLSX.utils.aoa_to_sheet([overviewHeaders, ...overviewRows])
  overviewWs['!cols'] = [{ wch: 24 }, { wch: 16 }, { wch: 10 }, { wch: 12 }, { wch: 18 }]
  XLSX.utils.book_append_sheet(wb, overviewWs, 'Tổng quan')

  const usedSheetNames = new Set<string>(['Tổng quan'])
  data.classes.forEach((cls, ci) => {
    const r = getClassRubric(cls)
    const headers = ['STT', 'Học sinh', 'Buổi', 'Ngày', 'Điểm danh', ...r.comps.map((c) => c.label), 'Tổng điểm', 'Ghi chú']

    const rows: (string | number)[][] = []
    let stt = 1
    cls.students.forEach((st) => {
      ;[...st.sessions].sort((a, b) => a.date.localeCompare(b.date) || a.no - b.no).forEach((s) => {
        // Đúng mức tối đa của buổi này (giáo viên có thể đã đổi "Số câu" riêng).
        const comps = sessionComps(r, s)
        const total = sessionScore(s.entry, { ...r, comps })
        rows.push([
          stt++,
          st.name,
          s.no,
          s.date,
          ATTEND_LABEL_FULL[s.entry.attendance] ?? s.entry.attendance,
          ...comps.map((c) => compScore(c, s.entry)),
          total ?? '',
          s.entry.note ?? '',
        ])
      })
    })

    const ws = XLSX.utils.aoa_to_sheet([headers, ...rows])
    ws['!cols'] = [
      { wch: 5 }, { wch: 20 }, { wch: 7 }, { wch: 12 }, { wch: 12 },
      ...r.comps.map(() => ({ wch: 14 })),
      { wch: 10 }, { wch: 24 },
    ]

    const base = (cls.name || `Lop ${ci + 1}`).replace(/[\\/?*[\]:]/g, '_').slice(0, 28) || `Lop ${ci + 1}`
    let sheetName = base
    let dupCount = 2
    while (usedSheetNames.has(sheetName)) sheetName = `${base}_${dupCount++}`.slice(0, 31)
    usedSheetNames.add(sheetName)
    XLSX.utils.book_append_sheet(wb, ws, sheetName)
  })

  const today = new Date().toISOString().slice(0, 10)
  XLSX.writeFile(wb, `sao-luu-hoc-tap-${today}.xlsx`)
}

/** Xuất bảng "Thống kê buổi" (tab Thống kê buổi) của 1 lớp trong 1 tháng ra
 *  Excel — chi tiết từng buổi (Buổi/Học sinh/Lớp/Ngày/Giờ/Điểm danh/Giáo
 *  viên) kèm 3 sheet tổng kết (theo ngày, theo học sinh, theo giáo viên) để
 *  admin quản lý/đối chiếu công dạy, học phí mà không cần mở app. */
export function exportSessionStats(cls: ClassData, month: string): void {
  interface Row {
    no: number
    studentName: string
    date: string
    recordedAt?: string
    attendance: string
    teacherName: string
  }
  const rows: Row[] = []
  cls.students.forEach((st) => {
    st.sessions
      .filter((s) => s.date.startsWith(month))
      .forEach((s) => {
        rows.push({
          no: s.no,
          studentName: st.name,
          date: s.date,
          recordedAt: s.recordedAt,
          attendance: ATTEND_LABEL_FULL[s.entry.attendance] ?? s.entry.attendance,
          teacherName: s.createdByName ?? 'Chưa rõ giáo viên',
        })
      })
  })
  rows.sort((a, b) => a.date.localeCompare(b.date) || a.studentName.localeCompare(b.studentName, 'vi'))

  const wb = XLSX.utils.book_new()

  // Sheet 1 — chi tiết từng buổi
  const detailHeaders = ['Buổi', 'Học sinh', 'Lớp', 'Ngày', 'Giờ ghi nhận', 'Điểm danh', 'Giáo viên dạy']
  const detailRows = rows.map((r) => [
    r.no,
    r.studentName,
    cls.name,
    viDate(r.date),
    r.recordedAt ? viDateTime(r.recordedAt).split(' ')[1] : '—',
    r.attendance,
    r.teacherName,
  ])
  const detailWs = XLSX.utils.aoa_to_sheet([detailHeaders, ...detailRows])
  detailWs['!cols'] = [{ wch: 7 }, { wch: 20 }, { wch: 20 }, { wch: 12 }, { wch: 12 }, { wch: 10 }, { wch: 18 }]
  XLSX.utils.book_append_sheet(wb, detailWs, 'Chi tiết từng buổi')

  // Sheet 2 — tổng theo ngày (số buổi ghi nhận mỗi ngày)
  const byDate = new Map<string, number>()
  rows.forEach((r) => byDate.set(r.date, (byDate.get(r.date) ?? 0) + 1))
  const dateRows = [...byDate.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  const dateWs = XLSX.utils.aoa_to_sheet([
    ['Ngày', 'Số buổi ghi nhận'],
    ...dateRows.map(([d, n]) => [viDate(d), n]),
  ])
  dateWs['!cols'] = [{ wch: 12 }, { wch: 16 }]
  XLSX.utils.book_append_sheet(wb, dateWs, 'Tổng theo ngày')

  // Sheet 3 — tổng theo học sinh (gộp buổi trùng ngày, giống màn hình)
  const studentDays = new Map<string, Set<string>>()
  rows.forEach((r) => {
    const days = studentDays.get(r.studentName) ?? new Set<string>()
    days.add(r.date)
    studentDays.set(r.studentName, days)
  })
  const studentWs = XLSX.utils.aoa_to_sheet([
    ['Học sinh', 'Số buổi trong tháng'],
    ...[...studentDays.entries()].sort((a, b) => b[1].size - a[1].size).map(([name, days]) => [name, days.size]),
  ])
  studentWs['!cols'] = [{ wch: 20 }, { wch: 18 }]
  XLSX.utils.book_append_sheet(wb, studentWs, 'Tổng theo học sinh')

  // Sheet 4 — tổng theo giáo viên (số ngày dạy, số học sinh đã dạy trong tháng)
  const teacherDayStudents = new Map<string, Map<string, Set<string>>>()
  rows.forEach((r) => {
    const byDay = teacherDayStudents.get(r.teacherName) ?? new Map<string, Set<string>>()
    const names = byDay.get(r.date) ?? new Set<string>()
    names.add(r.studentName)
    byDay.set(r.date, names)
    teacherDayStudents.set(r.teacherName, byDay)
  })
  const teacherRows: [string, number, number][] = [...teacherDayStudents.entries()].map(([name, byDay]) => {
    const allStudents = new Set<string>()
    byDay.forEach((names) => names.forEach((n) => allStudents.add(n)))
    return [name, byDay.size, allStudents.size]
  })
  const teacherWs = XLSX.utils.aoa_to_sheet([
    ['Giáo viên', 'Số ngày dạy', 'Số học sinh đã dạy'],
    ...teacherRows.sort((a, b) => b[1] - a[1]),
  ])
  teacherWs['!cols'] = [{ wch: 20 }, { wch: 12 }, { wch: 16 }]
  XLSX.utils.book_append_sheet(wb, teacherWs, 'Tổng theo giáo viên')

  XLSX.writeFile(wb, `${cls.name}_thongke-buoi_${month}.xlsx`)
}

export interface TuitionNoticeRow {
  studentName: string
  periodLabel: string
  sessionsBilled: number
  ratePerSession: number
  /** Học phí riêng của em này (mô tả + lý do), rỗng = theo giá lớp. */
  studentAdjustment?: string
  finalAmount: number
  adjustmentReason?: string
  reportComment: string
  sentAtLabel: string
}

export interface TuitionSessionDetailRow {
  studentName: string
  /** Nhãn buổi ("Tháng 2 · Buổi 1/8"); "—" ở dòng tổng hợp "TỔNG CỘNG" cuối mỗi học sinh. */
  no: number | string
  /** Số buổi THẬT (`Session.no`) — chỉ để xếp 2 buổi cùng ngày; thứ tự chính theo NGÀY. */
  sortNo?: number
  date: string
  homework: string
  status: string
  /** true = `status` do hệ thống TỰ SINH từ chính điểm đã chấm (không phải giáo
   *  viên gõ) — file gửi phụ huynh KHÔNG ghi vào cột Nhận xét (lặp y hệt cột
   *  Điểm số, giáo viên phải xóa tay trước khi gửi — phản ánh 23/10). */
  isAuto?: boolean
  /** Nhận xét cho file gửi phụ huynh (xem SessionDetailRow.parentStatus) — có
   *  thì dùng thay cho `status`. */
  parentStatus?: string
  /** Điểm TỪNG tiêu chí đã chấm buổi này (Mini Test/Nghe/BTVN/Thái độ...),
   *  đúng mức chi tiết như màn nhập điểm (xem SessionScoreItem) — rỗng/
   *  undefined thì không ghi gì, không bịa điểm cho tiêu chí chưa chấm. */
  scores?: SessionScoreItem[]
  /** Số tiền của ĐÚNG kỳ chứa buổi này (lặp lại trên mọi buổi cùng kỳ của 1
   *  học sinh) — tùy chọn, chỉ dùng ở sheet "Tổng quan" (xuất Excel Báo cáo
   *  + Học phí). Để trống/'—' khi học sinh chưa tới hạn tính phí — không
   *  tự tính/bịa ra số, chỉ hiện khi admin đã xác nhận số tiền thật. */
  amount?: string
}

/** Điểm đã chấm buổi đó, MỖI tiêu chí 1 dòng, mỗi việc đã tích 1 dòng "✓" —
 *  đúng mẫu giáo viên vẫn tự sửa trước khi gửi phụ huynh (trước đây dồn hết
 *  vào 1 dòng ngăn bằng "|"). Chỉ tiêu chí CÓ DỮ LIỆU thật, không bịa điểm. */
export function scoresLines(scores: SessionScoreItem[] | undefined): string {
  return (scores ?? [])
    .map((s) => [
      `${s.label}: ${s.value}${s.selectedLabel ? ` (${s.selectedLabel})` : ''}`,
      ...(s.ratioText ? [`— ${s.ratioText}`] : []),
      ...(s.checkedItems ?? []).map((it) => `   ✓ ${it.label} ${it.pts}đ`),
    ].join('\n'))
    .join('\n')
}

const BORDER = { style: 'thin', color: { rgb: 'A6A6A6' } }
const CELL = { alignment: { wrapText: true, vertical: 'top' }, border: { top: BORDER, bottom: BORDER, left: BORDER, right: BORDER } }
const HEAD = { ...CELL, font: { bold: true }, fill: { fgColor: { rgb: 'E7E6E6' } }, alignment: { wrapText: true, vertical: 'center', horizontal: 'center' } }
const NAME = { ...CELL, font: { bold: true }, fill: { fgColor: { rgb: 'FFFF00' } }, alignment: { wrapText: true, vertical: 'center', horizontal: 'center' } }

/** Sheet "Chi tiết từng buổi" theo ĐÚNG mẫu giáo viên gửi phụ huynh (ảnh
 *  23/10): Học sinh (gộp 1 ô tô vàng cho cả các buổi của em đó) · Buổi · Ngày
 *  học · Điểm số (xuống dòng từng tiêu chí) · Từ vựng và cấu trúc cần lưu ý (ghi
 *  chú giáo viên; câu tự sinh bỏ phần thái độ vì lặp lại cột Điểm số).
 *  `withAmount` thêm cột "Số tiền" (Tổng quan học phí). */
export function sessionDetailRowsForSheet(details: TuitionSessionDetailRow[], withAmount: boolean): (string | number)[][] {
  // Bộ đếm buổi theo ngày tháng năm (17/11): mỗi em xếp theo NGÀY, STT đếm 1..n theo đúng thứ tự đó.
  const rows = orderSessionRowsForExport(details)
  return rows.map((d, i) => [
    i > 0 && rows[i - 1].studentName === d.studentName ? '' : d.studentName,
    d.seq,
    d.no,
    d.date ? `${weekdayLabel(d.date)} ${viDate(d.date)}` : '',
    scoresLines(d.scores),
    d.parentStatus ?? (d.isAuto ? '' : d.status),
    // Bài tập về nhà giao buổi đó (admin yêu cầu 03/12) — cột CUỐI để các cột cũ giữ nguyên vị trí giáo viên đã quen.
    d.homework?.trim() ?? '',
    ...(withAmount ? [d.amount ?? ''] : []),
  ])
}

function sessionDetailSheet(input: TuitionSessionDetailRow[], withAmount: boolean): XLSX.WorkSheet {
  const headers = ['Học sinh', 'STT', 'Buổi', 'Ngày học', 'Điểm số', 'Từ vựng và cấu trúc cần lưu ý', 'Bài tập về nhà', ...(withAmount ? ['Số tiền (VNĐ)'] : [])]
  const widths = [18, 5, 20, 15, 60, 45, 40, ...(withAmount ? [14] : [])]
  // Cùng thứ tự với `sessionDetailRowsForSheet` (gộp ô "Học sinh" phải khớp đúng dòng).
  const details = orderSessionRowsForExport(input)
  const body = sessionDetailRowsForSheet(input, withAmount)
  const ws = XLSX.utils.aoa_to_sheet([headers, ...body])
  ws['!cols'] = widths.map((wch) => ({ wch }))
  // Gộp ô "Học sinh" cho các dòng liền nhau của cùng 1 em.
  const merges: XLSX.Range[] = []
  for (let i = 0; i < details.length;) {
    let j = i
    while (j + 1 < details.length && details[j + 1].studentName === details[i].studentName) j++
    if (j > i) merges.push({ s: { r: i + 1, c: 0 }, e: { r: j + 1, c: 0 } })
    i = j + 1
  }
  ws['!merges'] = merges
  // Định dạng từng ô + chiều cao dòng vừa đủ nội dung (Excel không tự giãn dòng
  // cho ô xuống dòng khi mở file tạo sẵn).
  const rows: XLSX.RowInfo[] = [{ hpt: 30 }]
  body.forEach((row, ri) => {
    let lines = 1
    row.forEach((v, ci) => {
      const text = String(v ?? '')
      const perLine = Math.max(1, Math.floor(widths[ci] * 1.1))
      lines = Math.max(lines, text.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / perLine)), 0))
    })
    rows.push({ hpt: Math.min(409, lines * 15 + 4) })
    headers.forEach((_, ci) => {
      const addr = XLSX.utils.encode_cell({ r: ri + 1, c: ci })
      ws[addr] = ws[addr] ?? { t: 's', v: '' }
      ws[addr].s = ci === 0 ? NAME : CELL
    })
  })
  headers.forEach((_, ci) => { ws[XLSX.utils.encode_cell({ r: 0, c: ci })].s = HEAD })
  ws['!rows'] = rows
  return ws
}

/** Xuất Excel "Báo cáo học tập + học phí" — 2 sheet: sheet 1 tổng hợp (1 dòng/
 *  học sinh, để đối chiếu nhanh tiền), sheet 2 CHI TIẾT TỪNG BUỔI (bài tập
 *  giao buổi nào, tình hình buổi đó) — đúng mức chi tiết trung tâm vẫn tự ghi
 *  tay (VD bảng theo dõi từng buổi/tuần), không chỉ 1 câu tổng hợp chung
 *  chung. Đây là hồ sơ tiền bạc nên sheet 1 CHỈ xuất finalAmount (số tiền
 *  thực gửi, không phải số tự tính), khớp đúng với con số phụ huynh nhận. */
export function exportTuitionNotices(
  className: string, rows: TuitionNoticeRow[], sessionDetails: TuitionSessionDetailRow[] = [],
): void {
  const headers = [
    'Học sinh', 'Kỳ báo cáo', 'Số buổi tính phí', 'Đơn giá/buổi (VNĐ)', 'Học phí riêng (nếu có)',
    'Thành tiền (VNĐ)', 'Lý do điều chỉnh (nếu có)', 'Nhận xét tình hình học tập', 'Ngày gửi',
  ]
  const data = rows.map((r) => [
    r.studentName, r.periodLabel, r.sessionsBilled, r.ratePerSession, r.studentAdjustment ?? '',
    r.finalAmount, r.adjustmentReason ?? '', r.reportComment, r.sentAtLabel,
  ])

  const ws = XLSX.utils.aoa_to_sheet([headers, ...data])
  ws['!cols'] = [
    { wch: 20 }, { wch: 16 }, { wch: 14 }, { wch: 16 }, { wch: 36 },
    { wch: 16 }, { wch: 28 }, { wch: 50 }, { wch: 14 },
  ]

  const wb = XLSX.utils.book_new()

  // "Chi tiết từng buổi" lên TRƯỚC (Excel mở vào sheet đầu tiên) — sheet
  // tổng hợp đứng trước dễ gây cảm giác file không có gì chi tiết.
  if (sessionDetails.length) {
    XLSX.utils.book_append_sheet(wb, sessionDetailSheet(sessionDetails, false), 'Chi tiết từng buổi')
  }

  XLSX.utils.book_append_sheet(wb, ws, 'Báo cáo + học phí')

  const today = new Date().toISOString().slice(0, 10)
  XLSX.writeFile(wb, `${className}_baocao-hocphi_${today}.xlsx`)
}

export interface TuitionOverviewRow {
  studentName: string
  /** Khớp ĐÚNG 4 trạng thái hiện trên màn Báo cáo + Học phí — xuất Excel
   *  phải nhìn y hệt những gì admin đang xem trên app, không phải 1 bản rút
   *  gọn khác. */
  status: '🔴 Đã tới hạn - chưa gửi' | '✂️ Chốt buổi (nghỉ ngang) - chưa gửi' | 'Đang nợ (đã gửi, chưa đóng)' | 'Đã đóng xong' | 'Chưa tới hạn'
  periodLabel: string
  sessionsBilled: string
  finalAmount: string
  /** Học phí riêng của em này (mô tả + lý do), rỗng = theo giá lớp. */
  studentAdjustment?: string
  adjustmentReason?: string
  reportComment: string
}

/** Xuất Excel "Tổng quan" — gộp CẢ 4 trạng thái đang hiện trên màn hình (đã
 *  tới hạn chưa gửi / đang nợ đã gửi / đã đóng xong / chưa tới hạn), đúng y
 *  như những gì admin nhìn thấy trên app, không chỉ phần "chưa gửi" như nút
 *  xuất nhanh trước đây. Sheet 2 chi tiết từng buổi gộp của TẤT CẢ học sinh
 *  có dữ liệu buổi học (kể cả "Chưa tới hạn" — lấy các buổi đã học trong kỳ
 *  đang dở). Mở file lên nhảy thẳng vào sheet "Chi tiết từng buổi" nếu có
 *  (nội dung chính, đáng xem nhất) — sheet "Tổng quan" chỉ 1 dòng/em nên
 *  đứng yên ở đó dễ gây cảm giác "không có gì chi tiết" khi mở ra. */
export function exportTuitionOverview(
  className: string, rows: TuitionOverviewRow[], sessionDetails: TuitionSessionDetailRow[] = [],
): void {
  const headers = ['Học sinh', 'Trạng thái', 'Kỳ báo cáo', 'Số buổi', 'Số tiền (VNĐ)', 'Học phí riêng (nếu có)', 'Lý do điều chỉnh (nếu có)', 'Nhận xét tình hình học tập']
  const data = rows.map((r) => [
    r.studentName, r.status, r.periodLabel, r.sessionsBilled, r.finalAmount, r.studentAdjustment ?? '', r.adjustmentReason ?? '', r.reportComment,
  ])

  const ws = XLSX.utils.aoa_to_sheet([headers, ...data])
  ws['!cols'] = [{ wch: 20 }, { wch: 24 }, { wch: 16 }, { wch: 10 }, { wch: 14 }, { wch: 36 }, { wch: 28 }, { wch: 50 }]

  const wb = XLSX.utils.book_new()

  // "Chi tiết từng buổi" lên TRƯỚC (Excel mở vào sheet đầu tiên) — với export
  // 1 học sinh, sheet "Tổng quan" chỉ có 1 dòng, đứng trước dễ gây cảm giác
  // file không có gì chi tiết dù sheet 2 đã có đầy đủ.
  if (sessionDetails.length) {
    // Cột "Số tiền" lặp lại số tiền của ĐÚNG kỳ chứa buổi đó trên mọi dòng
    // cùng kỳ — để trống khi học sinh chưa tới hạn tính phí (không tự bịa
    // số, chỉ hiện khi đã có số tiền thật từ sheet "Tổng quan").
    XLSX.utils.book_append_sheet(wb, sessionDetailSheet(sessionDetails, true), 'Chi tiết từng buổi')
  }

  XLSX.utils.book_append_sheet(wb, ws, 'Tổng quan')

  const today = new Date().toISOString().slice(0, 10)
  XLSX.writeFile(wb, `${className}_tongquan-hocphi_${today}.xlsx`)
}

export interface TeacherSalaryClassDay {
  className: string
  mainLessonNo: number
  date: string
  students: { studentName: string; lessonNo: number; attendance: string }[]
}

/** Dòng file "Chi tiết lương" — xếp theo NGÀY ĐỦ NĂM (có test). */
export function teacherSalaryRows(teacherName: string, byClass: TeacherSalaryClassDay[]): (string | number)[][] {
  const rows: (string | number)[][] = []
  // 17/11: xếp theo NGÀY ĐỦ NĂM trước khi định dạng — trước đây so chữ "dd/mm/yyyy" (ngày trước tháng)
  // nên 01/11 đứng trước 28/10.
  ;[...byClass].sort((a, b) => a.date.localeCompare(b.date) || a.className.localeCompare(b.className, 'vi', { numeric: true })).forEach((c) => {
    [...c.students].sort((a, b) => a.studentName.localeCompare(b.studentName, 'vi')).forEach((s) => {
      rows.push([
        s.lessonNo || c.mainLessonNo || '',
        viDate(c.date),
        c.className,
        s.studentName,
        ATTEND_LABEL_FULL[s.attendance] ?? s.attendance,
        teacherName,
      ])
    })
  })
  return rows
}

/** Xuất Excel chi tiết lương 1 giáo viên — 1 dòng/buổi/học sinh (Buổi, Ngày,
 *  Lớp, Học sinh, Điểm danh, Giáo viên) — toàn bộ dựa trên dữ liệu giáo viên
 *  đã tự chấm thật (điểm danh), không phải số tổng hợp — để đối chiếu công
 *  dạy chi tiết trước khi trả lương. */
export function exportTeacherSalaryDetail(teacherName: string, from: string, to: string, byClass: TeacherSalaryClassDay[]): void {
  const headers = ['Buổi', 'Ngày', 'Lớp', 'Học sinh', 'Điểm danh', 'Giáo viên']
  const rows = teacherSalaryRows(teacherName, byClass)

  const ws = XLSX.utils.aoa_to_sheet([headers, ...rows])
  ws['!cols'] = [{ wch: 7 }, { wch: 12 }, { wch: 20 }, { wch: 20 }, { wch: 10 }, { wch: 18 }]

  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, 'Chi tiết lương')
  XLSX.writeFile(wb, `${teacherName}_luong_${from}_${to}.xlsx`.replace(/\s+/g, '_'))
}

/** Parse first column of uploaded .xlsx/.xls/.csv as student names */
export async function importStudentNames(file: File): Promise<string[]> {
  const buffer = await file.arrayBuffer()
  const wb = XLSX.read(buffer, { type: 'array' })
  const ws = wb.Sheets[wb.SheetNames[0]]
  const rows = XLSX.utils.sheet_to_json<(string | number)[]>(ws, { header: 1 }) as (string | number)[][]

  return rows
    .map((row) => String(row[0] ?? '').trim())
    .filter((name) => name.length > 1 && isNaN(Number(name)))
}

/** Học phí TOÀN TRUNG TÂM: mỗi học sinh-lớp 1 dòng, đúng như màn hình (đã lọc). */
export function exportCenterTuition(rows: Array<{
  className: string; studentName: string; status: string; dueSessions: number | ''; dueAmount: number | ''
  debt: number | ''; progress: string; estimate: number | ''; lastNotice: string; rate: number
}>): void {
  const header = ['Lớp', 'Học sinh', 'Tình trạng', 'Kỳ đến hạn (buổi)', 'Tiền kỳ đến hạn', 'Còn nợ', 'Kỳ đang học', 'Tạm tính', 'Phiếu gần nhất', 'Giá/buổi']
  const body = rows.map((r) => [r.className, r.studentName, r.status, r.dueSessions, r.dueAmount, r.debt, r.progress, r.estimate, r.lastNotice, r.rate])
  const ws = XLSX.utils.aoa_to_sheet([header, ...body])
  ws['!cols'] = [12, 22, 22, 10, 14, 14, 12, 14, 28, 10].map((wch) => ({ wch }))
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, 'Học phí toàn trung tâm')
  XLSX.writeFile(wb, `hocphi-toan-trung-tam_${todayISO()}.xlsx`)
}

/** Xuất bảng "Điểm danh & Điểm — Toàn trung tâm": mỗi lớp 1 dòng × ngày ("em có buổi/sĩ số · điểm TB"). */
export function exportAttendanceOverview(rows: Array<{
  className: string; teacherName: string; roster: number; attendRate: number | null; avgScore: number | null; unexcused: number
  cells: Record<string, { kind: string; count: number; roster: number; avg: number | null }>
}>, days: string[]): void {
  const header = ['Lớp', 'Giáo viên', 'Sĩ số', ...days.map((d) => `${d.slice(8, 10)}/${d.slice(5, 7)}`), 'Đi học %', 'Điểm TB', 'Vắng KP']
  const body = rows.map((r) => [r.className, r.teacherName, r.roster,
    ...days.map((d) => { const c = r.cells[d]; return !c ? '' : c.kind === 'missing' ? 'có lịch, chưa có buổi' : `${c.count}/${c.roster}${c.avg != null ? ` · ${c.avg}` : ''}` }),
    r.attendRate ?? '', r.avgScore ?? '', r.unexcused])
  const ws = XLSX.utils.aoa_to_sheet([header, ...body])
  ws['!cols'] = [12, 20, 6, ...days.map(() => 10), 8, 8, 8].map((wch) => ({ wch }))
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, 'Điểm danh toàn trung tâm')
  XLSX.writeFile(wb, `diemdanh-toan-trung-tam_${todayISO()}.xlsx`)
}
