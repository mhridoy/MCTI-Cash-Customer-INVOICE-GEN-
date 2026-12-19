import {test} from "node:test"
import assert from "node:assert/strict"
import {validRows,computeTotals,uniqueRow,newestFirst,filterReports,summarizeMaterials,decimalInput,canonicalName,materialKey} from "../lib/invoice.mjs"

const row={date:"2026-12-17",name:"Zinc",quantity:2.5,unitPrice:12.35}
test("Round each row to halalas before summing",()=>{
  assert.deepEqual(computeTotals([row,row]),{totalQuantity:5,totalAmount:61.76})
  assert.equal(computeTotals([{...row,quantity:0.1,unitPrice:0.05}]).totalAmount,0.01)
})
test("Reject invalid dates, whitespace, negative, infinite and excess precision inputs",()=>{
  assert.ok(validRows([row,{...row,unitPrice:0}]))
  for(const bad of [{quantity:0},{unitPrice:-1},{quantity:Infinity},{quantity:0.123},{name:" "},{date:"2025-02-29"}])assert.equal(validRows([{...row,...bad}]),false)
})
test("Reject missing or ambiguous report numbers, resolve moved records",()=>{
  const rows=[["No"],["000003"],["000002"]]
  assert.equal(uniqueRow(rows,"000002"),3)
  assert.equal(uniqueRow(rows,"000001"),null)
  assert.equal(uniqueRow([...rows,["000002"]],"000002"),null)
})
test("Search preserves the actual sheet row and handles Arabic names",()=>{
  const reports=[{rowIndex:6,reportNumber:"000014",customerName:"Zinc Company",dateCreated:"2026-12-17"},
    {rowIndex:9,reportNumber:"000019",customerName:"شركة",dateCreated:"2026-12-16"}]
  assert.deepEqual(filterReports(reports," zinc "),[reports[0]])
  assert.deepEqual(filterReports(reports,"#000019"),[reports[1]])
  assert.deepEqual(filterReports(reports,"شركة"),[reports[1]])
  assert.deepEqual(filterReports(reports,"2026-12-17"),[reports[0]])
  assert.deepEqual(filterReports(reports,"missing"),[])
  assert.equal(filterReports(reports,"  "),reports)
})
test("Summary has one row per material with average price, in input order",()=>{
  const groups=summarizeMaterials([
    {...row,quantity:2,unitPrice:5.50},
    {...row,name:"Copper",quantity:1,unitPrice:3},
    {...row,quantity:4,unitPrice:0},
    {...row,quantity:1,unitPrice:5.50}
  ])
  assert.deepEqual(groups.map(g=>[g.name,g.items.length,g.totalQuantity,g.averagePrice,g.totalAmount]),
    [["Zinc",3,7,2.36,16.5],["Copper",1,1,3,3]])
})
test("Line rounding is identical in the invoice and its summary",()=>{
  const [g]=summarizeMaterials([row,row])
  assert.equal(g.averagePrice,12.35)
  assert.equal(g.totalAmount,61.76)
  assert.equal(g.totalAmount,computeTotals([row,row]).totalAmount)
})
test("Reject excess decimal places including pasted values",()=>{
  for(const n of ["","0","0.","1.2","1.20",".25"])assert.ok(decimalInput(n))
  for(const n of ["1.999","1.000","4e-1","2.3.4","-1"])assert.equal(decimalInput(n),false)
})
test("Newest invoices come first, including same-day saves and search results", () => {
  const rows = [
    {rowIndex: 2, reportNumber: "000010", customerName: "Zinc", dateCreated: "2026-12-31"},
    {rowIndex: 3, reportNumber: "000012", customerName: "Other", dateCreated: "2027-01-01"},
    {rowIndex: 4, reportNumber: "000008", customerName: "Zinc", dateCreated: "2027-01-01"},
    {rowIndex: 5, reportNumber: "000011", customerName: "Zinc", dateCreated: "2026-11-30"},
  ]
  const sorted = newestFirst(rows)
  assert.deepEqual(sorted.map(r => r.rowIndex), [4, 3, 2, 5])
  assert.deepEqual(filterReports(sorted, "zinc").map(r => r.rowIndex), [4, 2, 5])
  assert.deepEqual(rows.map(r => r.rowIndex), [2, 3, 4, 5])
  assert.equal(sorted[0], rows[2])
})
test("Same material never appears twice in the summary, whatever the spelling",()=>{
  const groups=summarizeMaterials([
    {...row,name:"Zinc",quantity:1,unitPrice:10},
    {...row,name:" zinc ",quantity:1,unitPrice:20},
    {...row,name:"ZINC  Sheet",quantity:2,unitPrice:5},
    {...row,name:"Zinc Sheet",quantity:2,unitPrice:5},
    {...row,name:"حديد",quantity:3,unitPrice:1},
    {...row,name:"حديد ",quantity:1,unitPrice:1},
  ])
  assert.deepEqual(groups.map(g=>[g.name,g.items.length,g.totalQuantity,g.averagePrice,g.totalAmount]),
    [["Zinc",2,2,15,30],["ZINC Sheet",2,4,5,20],["حديد",2,4,1,4]])
  assert.equal(new Set(groups.map(g=>g.key)).size,groups.length)
})
test("New and edited rows reuse the spelling already on the invoice",()=>{
  const rows=[{id:"a",name:"Zinc"},{id:"b",name:"Copper"}]
  assert.equal(canonicalName(rows,"  zinc "),"Zinc")
  assert.equal(canonicalName(rows,"New   Item "),"New Item")
  assert.equal(canonicalName([{id:"a",name:"Zinc"}],"zinc","a"),"zinc")
  assert.equal(materialKey(" A  b "),"a b")
})
