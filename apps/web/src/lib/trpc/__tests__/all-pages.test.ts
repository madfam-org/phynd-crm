import { describe, expect, it, vi } from 'vitest'
import { fetchAllPages } from '../all-pages'

describe('fetchAllPages', () => {
  it('follows the cursor until the last page', async () => {
    const fetchPage = vi
      .fn()
      .mockResolvedValueOnce({ items: ['a', 'b'], nextCursor: 'b' })
      .mockResolvedValueOnce({ items: ['c'], nextCursor: null })

    expect(await fetchAllPages(fetchPage)).toEqual(['a', 'b', 'c'])
    expect(fetchPage.mock.calls).toEqual([
      [{ cursor: undefined, limit: 200 }],
      [{ cursor: 'b', limit: 200 }],
    ])
  })

  it('fails instead of answering with part of the rows', async () => {
    const fetchPage = vi
      .fn()
      .mockResolvedValueOnce({ items: ['a'], nextCursor: 'a' })
      .mockRejectedValueOnce(new Error('offline'))
    await expect(fetchAllPages(fetchPage)).rejects.toThrow('offline')
  })
})
