# SkyWorld Hotel

SkyWorld Hotel is a multi-tenant hotel operations MVP built with React, TypeScript, Express, Prisma, and PostgreSQL.

## Implemented workflows

- Owner registration and sign-in with a tenant, property, owner role, session cookie, and audit record.
- Tenant-scoped room and room type creation.
- Persistent reservations with guest profile, allocation, folio, date overlap check, and cancellation.
- Check-in and check-out actions that update room operations state.
- Housekeeping task creation, status updates, and room readiness updates.
- Folio charges with configurable single-rate tax snapshots, invoice records, and idempotent staff-entered payments.
- Room availability calendar backed by persisted room allocations.
- Property dashboard backed by saved room, reservation, payment, and task records.
- Hotel website settings and public booking request endpoint.
- Staff booking request inbox with accept-to-reservation and decline actions.
- Property-scoped staff accounts with manager, receptionist, housekeeping, and accountant role presets enforced by backend permissions.
- Maintenance tickets that mark rooms unavailable until resolution or cancellation.
- Seven-day room allocation calendar.
- Configurable inclusive/exclusive single-rate tax settings, folio service charges, one invoice record per folio, and payment balance checks.

## Requirements

- Node.js 20 or newer and npm workspaces.
- PostgreSQL 14 or newer.

## Local setup

1. Create a PostgreSQL database named `skyworld_hotel`.
2. Copy `.env.example` to `apps/api/.env` and set `DATABASE_URL` and a random `JWT_SECRET` of at least 32 characters. Prisma and the API load this file.
3. Install dependencies with `npm install`.
4. Generate the Prisma client and create the initial database migration: `npm run db:generate`, then `npm run db:migrate`.
5. Optionally create demo data with `npm run db:seed`. Set `DEMO_PASSWORD` before seeding if the default local demo password is not suitable.
6. Start the API and web app with `npm run dev`.
7. Open the Vite URL shown in the terminal. Register an owner account or use the seeded local account.

The API listens on port 4000 and the Vite client on port 5173 by default. Set `WEB_ORIGIN` and `VITE_API_URL` when using different addresses.

## Environment variables

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string |
| `JWT_SECRET` | Session signing secret (minimum 32 characters) |
| `PORT` | API port, default 4000 |
| `WEB_ORIGIN` | Allowed browser origin, default `http://localhost:5173` |
| `VITE_API_URL` | Browser API base URL, default `http://localhost:4000/api` |
| `DEMO_EMAIL` / `DEMO_PASSWORD` | Optional local seed owner credentials |

## API

The API uses JSON under `/api`. Endpoint behavior and access rules are described in [`docs/PRODUCT_BLUEPRINT.md`](docs/PRODUCT_BLUEPRINT.md#4-rest-api-specification). `GET /api/health` is a basic process health endpoint.

## Deployment notes

Configure a managed PostgreSQL database, HTTPS, production `WEB_ORIGIN`, secure environment secrets, database backups, and a supported frontend origin before deployment. Payment provider callbacks are not connected; staff-entered payments are ledger records and do not imply an online payment has settled. OTA sync, email delivery, validated GST invoice numbering and documents, staff invitation delivery, booking request inbox, and advanced reporting need further integration and review before production use.

## Known MVP limitations

- Current room conflict protection uses a serializable transaction and application overlap query. Add a PostgreSQL exclusion constraint migration before production to defend against all concurrency edge cases.
- Tax arithmetic and invoice records use one tenant-configured percentage with an inclusive/exclusive setting. CGST/SGST/IGST selection, GSTIN validation, legal invoice numbering, invoice PDFs, and credit notes are not implemented; have a qualified Indian tax specialist validate billing before use.
- Invoice records do not yet produce printable PDFs or legally validated GST invoice details.
- Refresh token rotation, CSRF tokens, password recovery, invitation email, audit browsing, and automated email are not yet implemented. Owners set a staff password directly and should share it securely.
- Reservation room selection currently shows rooms before date-specific availability; the API rejects overlapping allocations at save time and a separate calendar shows allocations.
- Front desk and reports are initial workflow views and do not replace operational acceptance or accounting reconciliation.
