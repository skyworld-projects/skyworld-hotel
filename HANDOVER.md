# SkyWorld Hotel - Handover Guide

## Delivery status

SkyWorld Hotel is delivered as a working hotel operations MVP:

- Owner registration and secure sign-in
- Tenant and property isolation
- Room inventory and status management
- Reservation creation, overlap protection, and cancellation
- Front-desk check-in and check-out
- Guest profiles
- Housekeeping tasks
- Maintenance tickets
- Folio charges, taxes, payments, and invoice records
- Staff accounts and role permissions
- Dashboard and CSV reservation reports
- Property website settings and public booking requests
- SkyWorld Properties brand assets

## Before client handover

1. Use a managed PostgreSQL database for the client environment.
2. Set `DATABASE_URL`, `JWT_SECRET`, `WEB_ORIGIN`, and `VITE_API_URL`.
3. Run `npm install`.
4. Run `npm run db:generate`.
5. Run `npm run db:migrate`.
6. Optionally seed demo data with `npm run db:seed`.
7. Run `npm run build`.
8. Start the services and run `npm run test:smoke`.

## Required production decisions

- Production domain and TLS certificate
- Managed database, backup schedule, and restore test
- Razorpay or another payment provider, including verified webhooks
- Email provider and sender domain
- GST and invoice rules reviewed by a qualified Indian tax adviser
- Privacy, retention, breach, and guest-document policy
- Staff invitation and password-reset workflow

## Not part of this MVP

The following are intentionally not represented as live features:

- OTA channel synchronization
- Live Razorpay settlement
- Transactional email delivery
- GST-compliant PDF invoices and credit-note documents
- Restaurant POS, KOT, payroll, laundry, or AI modules

## Smoke acceptance flow

The API smoke test verifies:

1. API health
2. Owner registration
3. Room creation
4. Reservation creation
5. Overlapping reservation rejection
6. Reservation cancellation
7. Housekeeping task creation

Run it while the API is live:

```powershell
npm run test:smoke
```
