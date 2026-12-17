// Run the route handlers against a memory-only Sheets adapter on Node 22.13+.
import {stripTypeScriptTypes} from "node:module"
import {test} from "node:test"
import assert from "node:assert/strict"
import {readFileSync} from "node:fs"
import {runInNewContext} from "node:vm"
import * as invoice from "../lib/invoice.mjs"

const code=stripTypeScriptTypes(readFileSync(new URL("../app/api/sheets/route.ts",import.meta.url),"utf8")).replace(/^import .*$/gm,"").replaceAll("export ","")
const branch="MCTI_TASLIYA"
const materials=[{date:"2026-12-17",name:"Zinc",quantity:2.5,unitPrice:12.35}]
const body={branch,materials,customerName:"Test",reportNumber:"000001",rowIndex:2}
function fixture(){
  const writes=[]
  const rows=[["No"],["000002","Other"],["000001","Test","2026-01-01"]]
  const values={
    get:async({range})=>({data:{values:range.endsWith("A:A")?rows:[rows[2]]}}),
    append:async r=>{writes.push(r);return {data:{updates:{updatedRange:"MCTI_Tasliya_Reports!A4:G4"}}}},
    update:async r=>writes.push(r)
  }
  const sheets={spreadsheets:{values,get:async()=>({data:{sheets:[{properties:{title:"MCTI_Tasliya_Reports",sheetId:7}}]}}),batchUpdate:async r=>writes.push(r)}}
  const env={GOOGLE_SPREADSHEET_ID:"test",GOOGLE_PRIVATE_KEY:"test",GOOGLE_CLIENT_EMAIL:"test"}
  const scope={...invoice,console:{error(){}},URL,process:{env},SESSION_COOKIE:"test",verifySessionToken:v=>v?{branch}:null,NextResponse:{json:(data,options)=>({data,status:options?.status??200})},google:{auth:{GoogleAuth:class{}},sheets:()=>sheets}}
  runInNewContext(code,scope)
  function request(method,params=body,login=true){
    return scope[method]({cookies:{get:()=>({value:login})},json:async()=>params,url:"https://example.invalid/?"+new URLSearchParams(params)})
  }
  return {writes,request,rows,values}
}
test("Branch isolation for all four operations",async()=>{
  const {writes,request}=fixture()
  for(const method of ["GET","POST","PUT","DELETE"]){
    assert.equal((await request(method,body,false)).status,401)
    assert.equal((await request(method,{...body,branch:"HEAD_OFFICE"})).status,401)
  }
  assert.equal(writes.length,0)
})
test("POST handles existing number, returns actual row and rounded amount",async()=>{
  const {writes,request}=fixture()
  const result=await request("POST")
  assert.equal(result.data.reportNumber,"000003")
  assert.equal(result.data.rowIndex,4)
  assert.equal(writes[0].requestBody.values[0][4],30.88)
})
test("PUT and DELETE follow moved invoice and keep original date",async()=>{
  const {writes,request}=fixture()
  assert.equal((await request("PUT")).status,200)
  assert.match(writes[0].range,/A3:G3$/)
  assert.equal(writes[0].requestBody.values[0][2],"2026-01-01")
  assert.equal((await request("DELETE")).status,200)
  assert.equal(writes[1].requestBody.requests[0].deleteDimension.range.startIndex,2)
})
test("No writes after lookup failure or ambiguous number",async()=>{
  const {writes,request,rows,values}=fixture()
  rows.push(["000001"])
  assert.equal((await request("DELETE")).status,409)
  values.get=async()=>{throw Error("offline")}
  for(const m of ["POST","PUT","DELETE"]) assert.equal((await request(m)).status,500)
  assert.equal(writes.length,0)
})
