import { LIST_PAGE_SIZE } from '@/lib/list-page-size'

interface Page<TItem> {
  items: TItem[]
  nextCursor: string | null
}

/** Every row of a paged list, for a screen that is wrong when some are missing. */
export async function fetchAllPages<TItem>(
  fetchPage: (input: { cursor?: string; limit: number }) => Promise<Page<TItem>>,
): Promise<TItem[]> {
  const items: TItem[] = []
  let cursor: string | undefined
  do {
    const page = await fetchPage({ cursor, limit: LIST_PAGE_SIZE })
    items.push(...page.items)
    cursor = page.nextCursor ?? undefined
  } while (cursor)
  return items
}
