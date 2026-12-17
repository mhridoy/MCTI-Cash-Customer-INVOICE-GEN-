# MCTI Cash Customer Invoice Generator

Material tracking and invoice generation system for Tabib Al Arabia / MCTI branches. Built with Next.js 14, React, Tailwind CSS, and Google Sheets as the storage backend.

## Testing

Dates default to Riyadh time. Amounts round per line before summation.

Run `node --test tests/*.mjs` with Node 22.13+ for calculation, local storage and mocked route tests. Real Sheets calls are outside this test suite. Avoid simultaneous writes to the same spreadsheet. Google Sheets lookups and writes are separate requests.

## Features

- Branch selection (Head Office is password-protected, verified server-side)
- Fast material entry with autocomplete, Excel-style keyboard navigation, and inline row editing
- Reports saved to Google Sheets with auto-incrementing report numbers
- Load, update, and delete previously saved invoices
- Export to PDF (delivery note and stock report), Excel, and print views
- Editable summary table for bulk unit-price updates per material
- Work-in-progress is kept in localStorage so a page refresh doesn't lose data

## Getting started

1. Install dependencies:

   ```bash
   npm ci --legacy-peer-deps
   ```

2. Configure environment variables:

   ```bash
   cp -n .env.example .env.local
   ```

   Fill in the values below. Use a separate test spreadsheet for local testing. With only APP_SECRET configured, Tasliya can open the editor and preview exports, but Sheets operations require credentials.

3. Run the dev server:

   ```bash
   npm run dev
   ```

   Open http://localhost:3000.

## Environment variables

| Variable | Description |
|---|---|
| `GOOGLE_SPREADSHEET_ID` | ID of the Google Sheets spreadsheet that stores reports |
| `GOOGLE_PROJECT_ID` | Google Cloud project ID of the service account |
| `GOOGLE_CLIENT_EMAIL` | Service account email |
| `GOOGLE_PRIVATE_KEY` | Service account private key (keep quotes, use `\n` for newlines) |
| `HEAD_OFFICE_PASSWORD` | Password required to enter the Head Office branch |

For production, set the same variables in **Vercel → Project Settings → Environment Variables** and redeploy.

> **Security note:** an earlier version of this repo had the service-account private key committed in source code. That key is in git history and should be considered compromised — rotate it in Google Cloud Console (IAM & Admin → Service Accounts → Keys) and update `GOOGLE_PRIVATE_KEY` everywhere.

The service account must have edit access to the spreadsheet (share the sheet with the service account email).

## Project structure

- `app/page.tsx` — the whole UI: branch/customer flow, material table, exports
- `app/api/sheets/route.ts` — Google Sheets CRUD (reports, report numbers)
- `app/api/auth/route.ts` — server-side Head Office password check
- `lib/materials-list.ts` — autocomplete suggestions for material names
- `components/ui/` — shadcn/ui primitives (button, card, input, label)

## Scripts

- `npm run dev` — development server
- `npm run build` — production build (TypeScript and ESLint errors fail the build)
- `npm run start` — serve the production build
- `npm run lint` — lint
