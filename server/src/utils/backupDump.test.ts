import { describe, it, expect } from 'vitest'
import { gunzipSync } from 'node:zlib'
import { dumpToGzip } from './backupDump.js'
import { parseBackupFile } from './backupRestore.js'

const read = (b: Buffer) => JSON.parse(gunzipSync(b).toString('utf8'))

describe('dumpToGzip (sao lưu không nạp cả database vào bộ nhớ)', () => {
  it('giải nén ra đúng định dạng cũ: ngày, tiếng Việt, ký tự đặc biệt, collection trống', async () => {
    const at = new Date('2026-12-17T01:02:03.004Z')
    const users = [{ name: 'Nguyễn "Ánh"\n', at, tags: ['a', null], n: 1.5 }, { name: '😀' }]
    const r = await dumpToGzip([{ name: 'users', docs: users }, { name: 'empty', docs: [] }, { name: 'scores', docs: [{ total: 0 }] }])
    expect(gunzipSync(r.gzip).toString('utf8')).toBe(JSON.stringify({ users, empty: [], scores: [{ total: 0 }] }))
    expect(r).toMatchObject({ collections: 3, documents: 3 })
    expect(r.jsonBytes).toBe(gunzipSync(r.gzip).byteLength)
  })

  it('database trống vẫn ra file đọc được', async () => {
    expect(read((await dumpToGzip([])).gzip)).toEqual({})
  })

  it('đọc tới đâu nén tới đó: 100 MB dữ liệu chỉ giữ một phần nhỏ trong bộ nhớ', async () => {
    const N = 50_000
    let alive = 0
    let mostAlive = 0
    async function* docs() {
      for (let i = 0; i < N; i++) {
        alive++
        mostAlive = Math.max(mostAlive, alive)
        yield { i, toJSON() { alive--; return { i, note: 'x'.repeat(2000) } } }
      }
    }
    const r = await dumpToGzip([{ name: 'big', docs: docs() }])
    expect(r.documents).toBe(N)
    expect(r.jsonBytes).toBeGreaterThan(100_000_000)
    expect(mostAlive).toBe(1) // bản ghi trước đã ghi xong mới đọc bản ghi sau
    expect(r.gzip.byteLength).toBeLessThan(5_000_000)
  })

  it('đang đọc mà lỗi thì cả lần sao lưu phải hỏng, không ra file thiếu', async () => {
    async function* broken() { yield { a: 1 }; throw new Error('mất kết nối') }
    await expect(dumpToGzip([{ name: 'x', docs: broken() }])).rejects.toThrow('mất kết nối')
  })

  it('đọc lại được cả file nén mới lẫn file .json cũ', async () => {
    const want = { users: [{ name: 'Ánh' }] }
    expect(parseBackupFile((await dumpToGzip([{ name: 'users', docs: want.users }])).gzip)).toEqual(want)
    expect(parseBackupFile(Buffer.from(JSON.stringify(want)))).toEqual(want)
  })
})
