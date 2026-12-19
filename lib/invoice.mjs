export function today() {
  return new Intl.DateTimeFormat("sv-SE", {timeZone:"Asia/Riyadh"}).format(new Date())
}

export function validNumber(n, allowZero = false) {
  return Number.isFinite(n) && (allowZero ? n >= 0 : n > 0) &&
    Number.isSafeInteger(Math.round(n * 100)) && Math.round(n * 100) / 100 === n
}

export function validRows(rows) {
  return Array.isArray(rows) && rows.length > 0 && rows.every(r =>
    r && typeof r.name === "string" && r.name.trim() &&
    /^\d{4}-\d\d-\d\d$/.test(r.date) && Number.isFinite(Date.parse(r.date)) &&
    new Date(r.date).toISOString().startsWith(r.date) &&
    validNumber(r.quantity) && validNumber(r.unitPrice, true))
}

// Integer hundredths for both inputs. Round each extended amount to halalas.
export function cents(row) {
  return Math.round(Math.round(row.quantity * 100) * Math.round(row.unitPrice * 100) / 100)
}

export function lineAmount(row) {
  return cents(row) / 100
}

export function computeTotals(rows) {
  return {
    totalQuantity: rows.reduce((sum, r) => sum + Math.round(r.quantity * 100), 0) / 100,
    totalAmount: rows.reduce((sum, r) => sum + cents(r), 0) / 100
  }
}

export function uniqueRow(values, number) {
  const matches = values.flatMap((row, i) => i && String(row[0]) === number ? [i+1] : [])
  return matches.length === 1 ? matches[0] : null
}

// Sheets stores the creation day without a time. Later appends have a higher row index.
/** @template {{dateCreated:string, rowIndex:number}} T
 * @param {T[]} reports
 * @returns {T[]}
 */
export function newestFirst(reports) {
  return [...reports].sort((a, b) =>
    b.dateCreated.localeCompare(a.dateCreated) || b.rowIndex - a.rowIndex
  )
}

/** @template {{customerName:string,reportNumber:string,dateCreated:string}} T
 * @param {T[]} reports
 * @param {string} query
 * @returns {T[]}
 */
export function filterReports(reports, query) {
  const term = query.trim().replace(/^#/, "").toLowerCase()
  if (!term) return reports
  return reports.filter(report =>
    [report.customerName, report.reportNumber, report.dateCreated]
      .some(value => String(value ?? "").toLowerCase().includes(term))
  )
}

// "Zinc", " zinc " and "ZINC  " are the same material.
export function cleanName(name) {
  return String(name ?? "").normalize("NFC").trim().replace(/\s+/g, " ")
}

export function materialKey(name) {
  return cleanName(name).toLocaleLowerCase()
}

// Reuse the spelling already on the invoice for a material typed differently.
export function canonicalName(rows, name, skipId) {
  const key = materialKey(name)
  const match = rows.find(row => row.id !== skipId && materialKey(row.name) === key)
  return match ? cleanName(match.name) : cleanName(name)
}

// One summary row per material, in input order. Average price = total / quantity.
export function summarizeMaterials(rows) {
  const groups = new Map()
  for (const row of rows) {
    const key = materialKey(row.name)
    if (!key || row.quantity <= 0) continue
    if (!groups.has(key)) groups.set(key, {key, name: cleanName(row.name), items: []})
    groups.get(key).items.push(row)
  }
  return Array.from(groups.values(), group => {
    const totals = computeTotals(group.items)
    const averagePrice = totals.totalQuantity ? Math.round(totals.totalAmount / totals.totalQuantity * 100) / 100 : 0
    return {...group, ...totals, averagePrice}
  })
}

export function decimalInput(value) {
  return /^\d*(?:\.\d{0,2})?$/.test(value)
}
