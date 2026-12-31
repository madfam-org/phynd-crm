/** What the CRM does with a person's visits. Both are off until the owner says. */

/**
 * Whether the visits a person makes after a form or sign-in on this product
 * join them too. `PHYND_CRM_LATER_VISITS_PRODUCTS` lists the products, comma
 * separated. A product goes on it only once its privacy notice says so.
 */
export function laterVisitsJoin(product: string): boolean {
  return (process.env.PHYND_CRM_LATER_VISITS_PRODUCTS ?? '')
    .split(',')
    .map((name) => name.trim().toLowerCase())
    .includes(product.toLowerCase())
}

export type VisitTermsMode = 'off' | 'report' | 'delete'

/**
 * `PHYND_CRM_VISIT_TERMS`: `delete` removes the visits past their term every
 * day, `report` only logs how many there are. Anything else is off.
 */
export function visitTermsMode(): VisitTermsMode {
  const mode = process.env.PHYND_CRM_VISIT_TERMS?.trim().toLowerCase()
  return mode === 'delete' || mode === 'report' ? mode : 'off'
}
