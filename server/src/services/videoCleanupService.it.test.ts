// Integration test with a REAL MongoDB (local docker only), R2 mocked. Skipped unless VIDEO_IT_MONGO_URI is set:
//   VIDEO_IT_MONGO_URI="mongodb://localhost:27999/video_it?directConnection=true" npx vitest run src/services/videoCleanupService.it.test.ts
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest'
import mongoose, { Types } from 'mongoose'

const deleted: string[] = []
let failKeys = new Set<string>()
vi.mock('./storageService.js', () => ({
  deleteVideoFromR2: async (key: string) => {
    if (failKeys.has(key)) throw new Error('R2 down')
    deleted.push(key)
  },
}))

const URI = process.env.VIDEO_IT_MONGO_URI
const { Submission } = await import('../models/Submission.js')
const { runVideoCleanup } = await import('./videoCleanupService.js')

const now = new Date('2026-12-03T10:00:00Z')
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000)
const base = () => ({
  assignmentId: new Types.ObjectId(), classId: new Types.ObjectId(), studentId: new Types.ObjectId(), submittedBy: new Types.ObjectId(),
  photos: [{ url: 'https://x/p.jpg', publicId: 'p' }], teacherComment: 'Good', teacherScore: 90,
})

describe.skipIf(!URI || !/localhost|127\.0\.0\.1/.test(URI))('runVideoCleanup with real MongoDB', () => {
  beforeAll(async () => { await mongoose.connect(URI!) })
  afterAll(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect() })
  beforeEach(async () => { await Submission.deleteMany({}); deleted.length = 0; failKeys = new Set() })

  it('deletes only graded videos older than 30 days and keeps the submission, score and comment', async () => {
    const old = await Submission.create({ ...base(), videoKey: 'videos/old.mp4', videoMimeType: 'video/mp4', status: 'reviewed', reviewedAt: daysAgo(31) })
    const fresh = await Submission.create({ ...base(), videoKey: 'videos/fresh.mp4', status: 'reviewed', reviewedAt: daysAgo(5) })
    const ungraded = await Submission.create({ ...base(), videoKey: 'videos/ungraded.mp4', status: 'submitted' })
    await Submission.collection.updateOne({ _id: ungraded._id }, { $set: { createdAt: daysAgo(200) } })

    expect(await runVideoCleanup(now)).toEqual({ deleted: 1, failed: 0, remaining: false })
    expect(deleted).toEqual(['videos/old.mp4'])

    const after = await Submission.findById(old._id).lean()
    expect(after?.videoKey).toBeUndefined()
    expect(after?.videoMimeType).toBeUndefined()
    expect(after?.videoDeletedAt?.toISOString()).toBe(now.toISOString())
    expect(after).toMatchObject({ status: 'reviewed', teacherScore: 90, teacherComment: 'Good' })
    expect(after?.photos).toHaveLength(1)
    expect((await Submission.findById(fresh._id).lean())?.videoKey).toBe('videos/fresh.mp4')
    expect((await Submission.findById(ungraded._id).lean())?.videoKey).toBe('videos/ungraded.mp4')

    expect(await runVideoCleanup(now)).toEqual({ deleted: 0, failed: 0, remaining: false })
    expect(deleted).toEqual(['videos/old.mp4'])
  })

  it('R2 failure puts the video key back so the next run retries', async () => {
    const s = await Submission.create({ ...base(), videoKey: 'videos/a.mp4', videoMimeType: 'video/webm', status: 'reviewed', reviewedAt: daysAgo(40) })
    failKeys.add('videos/a.mp4')
    expect(await runVideoCleanup(now)).toEqual({ deleted: 0, failed: 1, remaining: false })
    const kept = await Submission.findById(s._id).lean()
    expect(kept).toMatchObject({ videoKey: 'videos/a.mp4', videoMimeType: 'video/webm' })
    expect(kept?.videoDeletedAt).toBeUndefined()

    failKeys = new Set()
    expect(await runVideoCleanup(now)).toEqual({ deleted: 1, failed: 0, remaining: false })
  })

  it('a resubmission landing between find and delete is not touched', async () => {
    const s = await Submission.create({ ...base(), videoKey: 'videos/a.mp4', status: 'reviewed', reviewedAt: daysAgo(40) })
    const realFind = Submission.find.bind(Submission)
    const spy = vi.spyOn(Submission, 'find').mockImplementationOnce(((...args: Parameters<typeof Submission.find>) => {
      const q = realFind(...args)
      return { sort: () => ({ limit: () => ({ lean: async () => {
        const rows = await q.lean()
        // Parent resubmits a new video right after the cleanup read the list.
        await Submission.updateOne({ _id: s._id }, { $set: { videoKey: 'videos/new.mp4', status: 'submitted' }, $unset: { reviewedAt: 1 } })
        return rows
      } }) }) }
    }) as unknown as typeof Submission.find)
    expect(await runVideoCleanup(now)).toEqual({ deleted: 0, failed: 0, remaining: false })
    spy.mockRestore()
    expect(deleted).toEqual([])
    expect((await Submission.findById(s._id).lean())?.videoKey).toBe('videos/new.mp4')
  })
})
