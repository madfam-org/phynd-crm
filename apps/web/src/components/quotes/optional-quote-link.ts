// Radix reserves the empty string for clearing the root. Quote links are UUIDs.
export const NO_LINK = 'none'

export function optionalQuoteLink(value: string): string {
  return value === NO_LINK ? '' : value
}
