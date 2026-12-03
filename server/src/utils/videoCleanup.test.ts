import { describe, it, expect } from 'vitest'
import { isVideoCleanupDue, videoCleanupFilter, videoCleanupCutoff, VIDEO_KEEP_DAYS, type VideoCleanupCandidate } from './videoCleanup.js'

const now = new Date('2026-12-03T10:00:00Z')
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000)

// Minimal evaluator for exactly the operators videoCleanupFilter uses — keeps the Mongo filter and the
// in-memory rule from drifting apart.
function matches(filter: Record<string, unknown>, doc: VideoCleanupCandidate): boolean {
  const f = filter as { videoKey: { $exists: boolean; $nin: unknown[] }; status: string; reviewedAt: { $lte: Date } }
  const key = doc.videoKey
  if (key === undefined || f.videoKey.$nin.includes(key)) return false
  if (doc.status !== f.status) return false
  if (doc.reviewedAt == null) return false
  return new Date(doc.reviewedAt).getTime() <= f.reviewedAt.$lte.getTime()
}

describe('video cleanup rule (phase 19)', () => {
  it('deletes only graded videos reviewed at least VIDEO_KEEP_DAYS days ago', () => {
    expect(VIDEO_KEEP_DAYS).toBe(30)
    expect(isVideoCleanupDue({ status: 'reviewed', videoKey: 'videos/a.mp4', reviewedAt: daysAgo(30) }, now)).toBe(true)
    expect(isVideoCleanupDue({ status: 'reviewed', videoKey: 'videos/a.mp4', reviewedAt: daysAgo(90) }, now)).toBe(true)
    expect(isVideoCleanupDue({ status: 'reviewed', videoKey: 'videos/a.mp4', reviewedAt: daysAgo(29.9) }, now)).toBe(false)
  })

  it('never deletes ungraded videos, however old (admin: decide later)', () => {
    expect(isVideoCleanupDue({ status: 'submitted', videoKey: 'videos/a.mp4', reviewedAt: daysAgo(400) }, now)).toBe(false)
    expect(isVideoCleanupDue({ status: 'submitted', videoKey: 'videos/a.mp4' }, now)).toBe(false)
  })

  it('resubmission (status back to submitted, reviewedAt cleared) is not deleted; re-grading restarts the clock', () => {
    expect(isVideoCleanupDue({ status: 'submitted', videoKey: 'videos/new.mp4', reviewedAt: null }, now)).toBe(false)
    expect(isVideoCleanupDue({ status: 'reviewed', videoKey: 'videos/a.mp4', reviewedAt: daysAgo(2) }, now)).toBe(false)
  })

  it('nothing to do without a video or with a broken date', () => {
    expect(isVideoCleanupDue({ status: 'reviewed', reviewedAt: daysAgo(60) }, now)).toBe(false)
    expect(isVideoCleanupDue({ status: 'reviewed', videoKey: '', reviewedAt: daysAgo(60) }, now)).toBe(false)
    expect(isVideoCleanupDue({ status: 'reviewed', videoKey: null, reviewedAt: daysAgo(60) }, now)).toBe(false)
    expect(isVideoCleanupDue({ status: 'reviewed', videoKey: 'videos/a.mp4', reviewedAt: 'not a date' }, now)).toBe(false)
  })

  it('Mongo filter selects exactly what the rule selects', () => {
    const filter = videoCleanupFilter(now)
    expect(videoCleanupCutoff(now).toISOString()).toBe('2026-11-03T10:00:00.000Z')
    const statuses = ['reviewed', 'submitted', undefined]
    const keys = ['videos/a.mp4', '', null, undefined]
    const dates = [daysAgo(0), daysAgo(29), daysAgo(30), daysAgo(31), daysAgo(365), null, undefined]
    let checked = 0
    for (const status of statuses) for (const videoKey of keys) for (const reviewedAt of dates) {
      const doc = { status, videoKey, reviewedAt }
      expect(matches(filter, doc), JSON.stringify(doc)).toBe(isVideoCleanupDue(doc, now))
      checked++
    }
    expect(checked).toBe(84)
  })
})
