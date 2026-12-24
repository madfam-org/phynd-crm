interface ListLimitNoteProps {
  /** The page the list shows; nothing is rendered when it is the whole list. */
  page: { items: readonly unknown[]; hasMore: boolean } | undefined
  /** What the rows are, in the plural: `orders`. */
  noun: string
}

/** Says that a list without a pager stops before the last row. */
export function ListLimitNote({ page, noun }: ListLimitNoteProps) {
  if (!page?.hasMore) return null
  return (
    <p className="text-sm text-muted-foreground">
      This list shows {page.items.length} {noun} and there are more.
    </p>
  )
}
