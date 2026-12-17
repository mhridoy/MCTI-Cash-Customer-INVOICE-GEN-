import { computeTotals, today, uniqueRow, validRows } from "@/lib/invoice.mjs"
import { google } from "googleapis"
import { NextRequest, NextResponse } from "next/server"
import { verifySessionToken, SESSION_COOKIE } from "@/lib/session"

function sessionBranch(request: NextRequest) {
  return verifySessionToken(request.cookies.get(SESSION_COOKIE)?.value)?.branch
}

function signInRequired() {
  return NextResponse.json({ success: false, error: "Select this branch again" }, { status: 401 })
}

const SPREADSHEET_ID = process.env.GOOGLE_SPREADSHEET_ID || "1-nHu605DRJ-qF6nmRteI30X7rvDBiu2INq8ti20f76A"

// Service-account credentials are read from environment variables.
// See .env.example — never commit the private key to source control.
function getCredentials() {
  const privateKey = process.env.GOOGLE_PRIVATE_KEY
  const clientEmail = process.env.GOOGLE_CLIENT_EMAIL

  if (!privateKey || !clientEmail) {
    throw new Error(
      "Missing Google credentials. Set GOOGLE_PRIVATE_KEY and GOOGLE_CLIENT_EMAIL in your environment (see .env.example).",
    )
  }

  return {
    type: "service_account",
    project_id: process.env.GOOGLE_PROJECT_ID,
    private_key: privateKey.replace(/\\n/g, "\n"),
    client_email: clientEmail,
  }
}

async function getGoogleSheetsClient() {
  const auth = new google.auth.GoogleAuth({
    credentials: getCredentials(),
    scopes: ["https://www.googleapis.com/auth/spreadsheets"],
  })
  return google.sheets({ version: "v4", auth })
}

type SheetsClient = ReturnType<typeof google.sheets>

function getSheetName(branch: string): string {
  return branch === "HEAD_OFFICE" ? "HeadOffice_Reports" : "MCTI_Tasliya_Reports"
}

async function getNextReportNumber(sheets: SheetsClient, sheetName: string): Promise<string> {
  const response = await sheets.spreadsheets.values.get({
    spreadsheetId: SPREADSHEET_ID,
    range: `${sheetName}!A:A`,
  })

  const values = response.data.values || []
  let maxNumber = 0

  for (const row of values) {
    if (row[0]) {
      const match = String(row[0]).match(/^(\d+)$/)
      if (match) {
        const num = parseInt(match[1], 10)
        if (num > maxNumber) {
          maxNumber = num
        }
      }
    }
  }

  return String(maxNumber + 1).padStart(6, "0")
}

async function reportNumberExists(sheets: SheetsClient, sheetName: string, reportNumber: string): Promise<boolean> {
  const response = await sheets.spreadsheets.values.get({
    spreadsheetId: SPREADSHEET_ID,
    range: `${sheetName}!A:A`,
  })
  const values = response.data.values || []
  return values.some((row) => String(row[0]) === reportNumber)
}

async function ensureSheetExists(sheets: SheetsClient, sheetName: string) {
  const spreadsheet = await sheets.spreadsheets.get({
    spreadsheetId: SPREADSHEET_ID,
  })

  const sheetExists = spreadsheet.data.sheets?.some(
    (sheet) => sheet.properties?.title === sheetName
  )

  if (!sheetExists) {
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId: SPREADSHEET_ID,
      requestBody: {
        requests: [
          {
            addSheet: {
              properties: {
                title: sheetName,
              },
            },
          },
        ],
      },
    })

    await sheets.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: `${sheetName}!A1:G1`,
      valueInputOption: "RAW",
      requestBody: {
        values: [["Report No", "Customer Name", "Date Created", "Total Quantity", "Total Amount", "Materials JSON", "Branch"]],
      },
    })
  }
}

// Resolve the actual row for a report. Row indexes shift when rows are deleted,
// so trusting a stale rowIndex can update/delete the WRONG report. We verify the
// report number at the given index, and if it doesn't match, find it by number.
async function resolveRowIndex(
  sheets: SheetsClient,
  sheetName: string,
  rowIndex: number,
  reportNumber: string | undefined,
): Promise<number | null> {
  if (!reportNumber || !Number.isSafeInteger(rowIndex) || rowIndex < 2) return null
  const response = await sheets.spreadsheets.values.get({
    spreadsheetId: SPREADSHEET_ID, range: `${sheetName}!A:A`,
  })
  return uniqueRow(response.data.values || [], reportNumber)
}

async function getSheetId(sheets: SheetsClient, sheetName: string): Promise<number | null> {
  try {
    const spreadsheet = await sheets.spreadsheets.get({
      spreadsheetId: SPREADSHEET_ID,
    })

    const sheet = spreadsheet.data.sheets?.find(
      (s) => s.properties?.title === sheetName
    )

    return sheet?.properties?.sheetId ?? null
  } catch {
    return null
  }
}

// Optional, server-only development snapshot. Never serve this directory as static assets.
function snapshotDirectory() {
  return process.env.NODE_ENV === "development" ? process.env.MCTI_SNAPSHOT_DIR : undefined
}

function readOnlyResponse() {
  return NextResponse.json({ success: false, error: "Local copy is read-only." }, { status: 403 })
}

export async function GET(request: NextRequest) {
  const activeBranch = sessionBranch(request)
  if (!activeBranch) return signInRequired()
  try {
    const { searchParams } = new URL(request.url)
    const branch = searchParams.get("branch") || "MCTI_TASLIYA"
    const action = searchParams.get("action") || "getReportNumber"

    if (activeBranch !== branch) return signInRequired()
    const sheetName = getSheetName(branch)
    const directory = snapshotDirectory()
    let values: unknown[][]
    if (directory) {
      const { readFile } = await import("node:fs/promises")
      values = JSON.parse(await readFile(`${directory}/${sheetName}.json`, "utf8"))
      if (action !== "getReports") {
        return NextResponse.json({ success: true, readOnly: true, reportNumber: "DRAFT" })
      }
    } else {
      const sheets = await getGoogleSheetsClient()
      await ensureSheetExists(sheets, sheetName)
      if (action !== "getReports") {
        const reportNumber = await getNextReportNumber(sheets, sheetName)
        return NextResponse.json({ reportNumber, success: true })
      }
      const response = await sheets.spreadsheets.values.get({
        spreadsheetId: SPREADSHEET_ID,
        range: `${sheetName}!A:G`,
      })
      values = response.data.values || []
    }
    const reports = values.slice(1).map((cells, index) => {
      const row = cells.map(value => String(value ?? ""))
      let materials = []
      try {
        const parsed = JSON.parse(row[5] || "[]")
        // Older rows can contain more decimal places. Keep them visible for correction.
        materials = Array.isArray(parsed) && parsed.every(item => item && typeof item.name === "string" &&
          typeof item.date === "string" && Number.isFinite(item.quantity) && Number.isFinite(item.unitPrice)) ? parsed : []
      } catch {
        materials = []
      }
      return {
        rowIndex: index + 2,
        reportNumber: String(row[0] || ""),
        customerName: row[1] || "",
        dateCreated: row[2] || "",
        totalQuantity: parseFloat(row[3]) || 0,
        totalAmount: parseFloat(row[4]) || 0,
        materials,
        branch: row[6] || "",
      }
    })

    return NextResponse.json({ reports, success: true, readOnly: Boolean(directory) },
      { headers: { "Cache-Control": "private, no-store" } })
  } catch (error) {
    console.error("Error in GET:", error)
    return NextResponse.json({ error: "Failed to process request", success: false }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  const activeBranch = sessionBranch(request)
  if (!activeBranch) return signInRequired()
  try {
    const body = await request.json()
    const { customerName, materials, branch, reportNumber } = body

    if (typeof customerName !== "string" || !customerName.trim() || !validRows(materials) ||
        JSON.stringify(materials).length > 50000 || typeof reportNumber !== "string" || !/^\d{1,12}$/.test(reportNumber)) {
      return NextResponse.json({ error: "Check invoice number, customer and rows. Use positive quantities, non-negative prices and up to two decimals. Maximum 50,000 characters per invoice.", success: false }, { status: 400 })
    }

    if (activeBranch !== branch) return signInRequired()
    if (snapshotDirectory()) return readOnlyResponse()
    const sheets = await getGoogleSheetsClient()
    const sheetName = getSheetName(branch)

    await ensureSheetExists(sheets, sheetName)

    // Guard against duplicate report numbers (e.g. two users saving at the same time).
    // If the number is already taken, assign the next available one.
    let finalReportNumber: string = reportNumber
    if (await reportNumberExists(sheets, sheetName, reportNumber)) {
      finalReportNumber = await getNextReportNumber(sheets, sheetName)
    }

    const { totalQuantity, totalAmount } = computeTotals(materials)
    const dateCreated = today()
    const branchName = branch === "HEAD_OFFICE" ? "Head Office" : "MCTI Tasliya"

    const row = [
      finalReportNumber,
      customerName,
      dateCreated,
      totalQuantity,
      totalAmount,
      JSON.stringify(materials),
      branchName,
    ]

    const appended = await sheets.spreadsheets.values.append({
      spreadsheetId: SPREADSHEET_ID,
      range: `${sheetName}!A:G`,
      valueInputOption: "RAW",
      requestBody: {
        values: [row],
      },
    })

    return NextResponse.json({
      success: true,
      reportNumber: finalReportNumber,
      rowIndex: Number(appended.data.updates?.updatedRange?.match(/!A(\d+)/)?.[1]) || 2,
      rowsAdded: materials.length,
    })
  } catch (error) {
    console.error("Error saving report:", error)
    return NextResponse.json({ error: "Failed to save report", success: false }, { status: 500 })
  }
}

export async function PUT(request: NextRequest) {
  const activeBranch = sessionBranch(request)
  if (!activeBranch) return signInRequired()
  try {
    const body = await request.json()
    const { branch, rowIndex, customerName, materials, reportNumber } = body

    if (typeof customerName !== "string" || !customerName.trim() || !validRows(materials) ||
        JSON.stringify(materials).length > 50000 || typeof reportNumber !== "string" || !/^\d{1,12}$/.test(reportNumber)) {
      return NextResponse.json({ error: "Check invoice number, customer and rows. Use positive quantities, non-negative prices and up to two decimals. Maximum 50,000 characters per invoice.", success: false }, { status: 400 })
    }

    if (activeBranch !== branch) return signInRequired()
    if (snapshotDirectory()) return readOnlyResponse()
    const sheets = await getGoogleSheetsClient()
    const sheetName = getSheetName(branch)

    const actualRowIndex = await resolveRowIndex(sheets, sheetName, rowIndex, reportNumber)
    if (actualRowIndex === null) {
      return NextResponse.json(
        { error: `Report #${reportNumber} no longer exists. Refresh the list and try again.`, success: false },
        { status: 409 },
      )
    }

    const { totalQuantity, totalAmount } = computeTotals(materials)
    const branchName = branch === "HEAD_OFFICE" ? "Head Office" : "MCTI Tasliya"

    const original = await sheets.spreadsheets.values.get({
      spreadsheetId: SPREADSHEET_ID, range: `${sheetName}!A${actualRowIndex}:C${actualRowIndex}`,
    })
    const old = original.data.values?.[0]
    if (!old || String(old[0]) !== reportNumber) return NextResponse.json({success:false, error:"Refresh reports"}, {status:409})
    await sheets.spreadsheets.values.update({
      spreadsheetId: SPREADSHEET_ID,
      range: `${sheetName}!A${actualRowIndex}:G${actualRowIndex}`,
      valueInputOption: "RAW",
      requestBody: {
        values: [[reportNumber, customerName, old[2] || today(), totalQuantity, totalAmount, JSON.stringify(materials), branchName]],
      },
    })

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("Error updating report:", error)
    return NextResponse.json({ error: "Failed to update report", success: false }, { status: 500 })
  }
}

export async function DELETE(request: NextRequest) {
  const activeBranch = sessionBranch(request)
  if (!activeBranch) return signInRequired()
  try {
    const { searchParams } = new URL(request.url)
    const branch = searchParams.get("branch") || "MCTI_TASLIYA"
    const rowIndex = parseInt(searchParams.get("rowIndex") || "0", 10)
    const reportNumber = searchParams.get("reportNumber") || undefined

    if (!reportNumber || !Number.isSafeInteger(rowIndex) || rowIndex < 2) {
      return NextResponse.json({ error: "Invalid row index", success: false }, { status: 400 })
    }

    if (activeBranch !== branch) return signInRequired()
    if (snapshotDirectory()) return readOnlyResponse()
    const sheets = await getGoogleSheetsClient()
    const sheetName = getSheetName(branch)

    const actualRowIndex = await resolveRowIndex(sheets, sheetName, rowIndex, reportNumber)
    if (actualRowIndex === null) {
      return NextResponse.json(
        { error: `Report #${reportNumber} no longer exists. Refresh the list.`, success: false },
        { status: 409 },
      )
    }

    const sheetId = await getSheetId(sheets, sheetName)
    if (sheetId === null) {
      return NextResponse.json({ error: "Sheet not found", success: false }, { status: 404 })
    }

    await sheets.spreadsheets.batchUpdate({
      spreadsheetId: SPREADSHEET_ID,
      requestBody: {
        requests: [
          {
            deleteDimension: {
              range: {
                sheetId: sheetId,
                dimension: "ROWS",
                startIndex: actualRowIndex - 1,
                endIndex: actualRowIndex,
              },
            },
          },
        ],
      },
    })

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("Error deleting report:", error)
    return NextResponse.json({ error: "Failed to delete report", success: false }, { status: 500 })
  }
}
