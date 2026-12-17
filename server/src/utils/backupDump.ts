import { createGzip } from 'node:zlib'
import { Readable, Writable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

export interface DumpSource {
  name: string
  docs: AsyncIterable<unknown> | Iterable<unknown>
}

export interface BackupDump {
  gzip: Buffer
  collections: number
  documents: number
  /** Kích thước JSON trước khi nén. */
  jsonBytes: number
}

const CHUNK_CHARS = 64 * 1024

/** Nội dung file sao lưu, nén dần trong lúc đọc: `{"users":[…],"scores":[…]}` (giải nén ra
 *  đúng định dạng các file .json trước 17/12).
 *
 *  KHÔNG được gom cả database rồi mới JSON.stringify: 16/11 → 17/12 sao lưu hỏng 60 lần liền
 *  vì làm vậy cần hơn 400 MB, server Render miễn phí chỉ có 512 MB. Ở đây bộ nhớ chỉ giữ vài
 *  bản ghi đang đọc + phần đã nén. */
export async function dumpToGzip(sources: AsyncIterable<DumpSource> | Iterable<DumpSource>): Promise<BackupDump> {
  let collections = 0
  let documents = 0
  let jsonBytes = 0

  async function* json(): AsyncGenerator<Buffer> {
    let text = '{'
    const take = () => {
      const chunk = Buffer.from(text)
      jsonBytes += chunk.byteLength
      text = ''
      return chunk
    }
    for await (const { name, docs } of sources) {
      text += `${collections ? ',' : ''}${JSON.stringify(name)}:[`
      collections++
      let first = true
      for await (const doc of docs) {
        text += (first ? '' : ',') + JSON.stringify(doc)
        first = false
        documents++
        if (text.length >= CHUNK_CHARS) yield take()
      }
      text += ']'
    }
    text += '}'
    yield take()
  }

  const parts: Buffer[] = []
  await pipeline(
    Readable.from(json()),
    createGzip(),
    new Writable({ write(chunk: Buffer, _enc, done) { parts.push(chunk); done() } }),
  )
  return { gzip: Buffer.concat(parts), collections, documents, jsonBytes }
}
