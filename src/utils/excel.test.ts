import { describe, it, expect } from 'vitest'
import { scoresLines, sessionDetailRowsForSheet, teacherSalaryRows, type TuitionSessionDetailRow } from './excel'

const sessionDetailsOf2 = (rows: TuitionSessionDetailRow[]) => sessionDetailRowsForSheet(rows, false)
const row = (over: Partial<TuitionSessionDetailRow>): TuitionSessionDetailRow => ({ studentName: 'Hữu Phước', no: 1, date: '2026-10-10', homework: 'Unit 3', status: '', ...over })

describe('file gửi phụ huynh — bảng chi tiết từng buổi (mẫu giáo viên 23/10)', () => {
  it('Điểm số: MỖI tiêu chí 1 dòng, mỗi việc đã tích 1 dòng ✓, kết quả đúng/sai 1 dòng', () => {
    const text = scoresLines([
      { key: 'hw', label: 'Bài tập về nhà', value: '30/30', selectedLabel: 'Làm đầy đủ', ratioText: 'Đúng 10/10 câu (100%)' },
      { key: 'att', label: 'Thái độ học tập', value: '8/20', checkedItems: [{ label: 'Chủ động phát biểu', pts: 4 }, { label: 'Chú ý nghe giảng', pts: 4 }] },
    ])
    expect(text.split('\n')).toEqual([
      'Bài tập về nhà: 30/30 (Làm đầy đủ)',
      '— Đúng 10/10 câu (100%)',
      'Thái độ học tập: 8/20',
      '   ✓ Chủ động phát biểu 4đ',
      '   ✓ Chú ý nghe giảng 4đ',
    ])
  })

  it('Nhận xét: BỎ câu hệ thống tự sinh (lặp lại cột Điểm số), GIỮ nguyên ghi chú giáo viên gõ', () => {
    const rows = sessionDetailRowsForSheet([
      row({ status: 'ĐÃ LÀM BÀI TẬP VỀ NHÀ. chủ động phát biểu, chú ý nghe giảng.', isAuto: true }),
      row({ no: 2, status: '- pencil - pen (miss spelling)', isAuto: false }),
    ], false)
    expect(rows[0][5]).toBe('')
    expect(rows[1][5]).toBe('- pencil - pen (miss spelling)')
  })

  it('Nhận xét: có bản dành cho phụ huynh (parentStatus) thì dùng bản đó', () => {
    const rows = sessionDetailsOf2([row({ status: 'ĐÃ LÀM BÀI TẬP VỀ NHÀ. Cần cải thiện: hợp tác.', isAuto: true, parentStatus: 'ĐÃ LÀM BÀI TẬP VỀ NHÀ.' })])
    expect(rows[0][5]).toBe('ĐÃ LÀM BÀI TẬP VỀ NHÀ.')
  })

  it('Bài tập về nhà (03/12): cột sau Nhận xét, nguyên văn bài giao buổi đó (nhiều dòng giữ nguyên); buổi không giao / dòng TỔNG CỘNG để trống', () => {
    const rows = sessionDetailRowsForSheet([row({ homework: 'Workbook Unit 3 trang 12\nHọc 10 từ mới ' }), row({ no: 2, homework: '' }), row({ no: '—', date: '', homework: '', status: 'TỔNG CỘNG' })], false)
    expect(rows.map((r) => r[6])).toEqual(['Workbook Unit 3 trang 12\nHọc 10 từ mới', '', ''])
  })

  it('Tên học sinh chỉ ghi ở dòng đầu của mỗi em (các dòng sau gộp ô), sang em khác ghi lại', () => {
    const rows = sessionDetailRowsForSheet([row({}), row({ no: 2 }), row({ studentName: 'Kim Ngân', no: 1 })], false)
    expect(rows.map((r) => r[0])).toEqual(['Hữu Phước', '', 'Kim Ngân'])
  })

  it('7 cột (Học sinh, STT, Buổi, Ngày học, Điểm số, Nhận xét, Bài tập về nhà); có cột Số tiền CUỐI khi xuất Tổng quan học phí; ngày ghi kèm thứ', () => {
    expect(sessionDetailRowsForSheet([row({})], false)[0]).toHaveLength(7)
    const withAmount = sessionDetailRowsForSheet([row({ amount: '75.000đ' })], true)[0]
    expect(withAmount).toHaveLength(8)
    expect(withAmount[7]).toBe('75.000đ')
    expect(withAmount[3]).toBe('T7 10/10/2026')
  })

  it('bộ đếm theo ngày tháng năm (17/11): buổi xếp theo NGÀY dù số buổi lệch, STT 1..n, qua năm mới vẫn đúng', () => {
    const rows = sessionDetailRowsForSheet([
      row({ no: 'Tháng 1 · Buổi 3/8', sortNo: 3, date: '2027-01-02' }),
      row({ no: 'Tháng 1 · Buổi 1/8', sortNo: 1, date: '2026-12-28' }),
      row({ no: 'Tháng 1 · Buổi 2/8', sortNo: 2, date: '2026-12-30' }),
    ], false)
    expect(rows.map((r) => [r[0], r[1], r[2], r[3]])).toEqual([
      ['Hữu Phước', 1, 'Tháng 1 · Buổi 1/8', 'T2 28/12/2026'],
      ['', 2, 'Tháng 1 · Buổi 2/8', 'T4 30/12/2026'],
      ['', 3, 'Tháng 1 · Buổi 3/8', 'T7 02/01/2027'],
    ])
  })
})

describe('File "Chi tiết lương" (17/11)', () => {
  it('xếp theo ngày ĐỦ NĂM: 28/10 trước 01/11 (trước đây so chữ "dd/mm" → 01/11 lên trước)', () => {
    const rows = teacherSalaryRows('Cô A', [
      { className: 'Lớp 7', mainLessonNo: 5, date: '2026-11-01', students: [{ studentName: 'Vũ', lessonNo: 5, attendance: 'present' }] },
      { className: 'Lớp 7', mainLessonNo: 4, date: '2026-10-28', students: [{ studentName: 'Vũ', lessonNo: 4, attendance: 'present' }] },
      { className: 'Lớp 7', mainLessonNo: 6, date: '2027-01-02', students: [{ studentName: 'Vũ', lessonNo: 6, attendance: 'present' }] },
    ])
    expect(rows.map((r) => r[1])).toEqual(['28/10/2026', '01/11/2026', '02/01/2027'])
  })
})
