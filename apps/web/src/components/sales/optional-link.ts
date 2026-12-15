// Radix reserves the empty string for clearing the root. These records use UUIDs.
export const NO_LINK = 'none'

export function optionalLink(value: string): string {
  return value === NO_LINK ? '' : value
}

// Update APIs accept an optional ID, not null. Empty means keep the current
// link. A paginated list may omit the existing record or a previous selection.
export function editableLink(
  current: string | null,
  choice: string | undefined,
  options: readonly { id: string }[],
) {
  const candidate = choice ?? current
  const value = candidate && options.some((option) => option.id === candidate) ? candidate : ''
  return { value, update: value && value !== current ? value : undefined }
}
