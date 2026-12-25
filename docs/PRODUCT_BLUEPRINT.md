# SkyWorld Hotel — Product Blueprint

**Status:** Planning draft for review  
**Product:** SkyWorld Hotel by SkyWorld Ventures  
**Initial market:** Independent Indian hotels with roughly 10–100 rooms  
**Product promise:** “Everything Your Hotel Needs. All in One Platform.”

## 1. Product requirements document

### Problem and outcome

Independent hotels often coordinate rooms, bookings, guest details, bills, and cleaning across disconnected tools and paper processes. SkyWorld Hotel provides one tenant-isolated operating system for those daily workflows. The MVP should reduce avoidable booking conflicts, make the current room and payment state visible, and let small hotel teams complete essential work without specialist training.

### Users

- **Owner:** oversees property performance, money, configuration, and staff.
- **Manager:** runs daily operations and resolves exceptions.
- **Receptionist:** books stays, registers guests, assigns rooms, checks guests in and out, and records payments.
- **Housekeeping staff:** receives assigned room tasks and reports completion or maintenance needs.
- **Accountant:** manages invoices, payments, refunds, and permitted reports.
- **Platform administrator:** manages SaaS accounts, subscriptions, plans, and platform health, with no default access to guest PII.
- **Public guest:** explores a hotel's public website and submits a direct booking request.

### MVP workflows and acceptance outcomes

1. An owner creates a tenant, first property, and owner account; tenant membership is explicit and audited.
2. Authorized staff configure room types, rooms, policies, currency, and configurable tax rules.
3. Staff search room availability for a date range and create a reservation. Overlapping active allocations cannot be committed, including concurrent requests.
4. A reservation can be changed or cancelled with a reason and history. Payment records support partial and advance payments; a payment is recorded only when confirmed by an authorized staff action or verified provider event.
5. Reception verifies the reservation and guest, assigns an available room, checks in, posts permitted folio items and payments, then checks out with a balance and invoice view.
6. Housekeeping receives tasks tied to property/room, updates allowed status transitions, and can raise maintenance tickets.
7. The dashboard and reports derive counts and totals from persisted records with documented definitions and date/timezone handling.
8. Each tenant can publish a branded responsive property website with room information and a direct booking request form. A request is not represented as a confirmed reservation until staff accepts it.
9. Every hotel-owned API operation derives tenant/property scope from the authenticated membership and validates ownership server-side.
10. Sensitive reads and writes are auditable; guest document access is restricted and masked in ordinary views.

### MVP versus later phases

| Capability | MVP | Later |
|---|---|---|
| Tenant, property, staff, roles | One shared platform; tenant-scoped roles and property membership | SSO, chains, advanced delegation |
| Rooms and inventory | Room types, rooms, amenity links, blocks, status, availability | Dynamic pricing, advanced rate plans |
| Reservations | Walk-in/manual/direct requests, edits, cancellation, allocation, conflict prevention | Authorized OTA channel manager, group allotments |
| Front desk and guests | Guest profile, check-in/out, room transfer, folio | Digital guest portal, Form C workflow after specialist validation |
| Billing | Folios, invoices, configurable tax components, payment/refund records | Razorpay live checkout/webhooks, accounting integrations |
| Housekeeping | Tasks, assignment, state transitions, maintenance tickets | Scheduling optimization, predictive maintenance |
| Dashboard/reports | Operational KPIs and essential CSV reports | Forecasting, custom report builder |
| Public website | Tenant branding, property/room pages, booking request | Custom-domain automation, SEO tooling, online confirmation/payment |
| Email | Transactional messages through configured provider | WhatsApp/SMS campaigns and automation |
| Restaurant/staff/AI | Architecture extension points only | POS/KOT, attendance/shifts, AI tools |

### Product boundaries

OTA connections require authorized partner access; no simulated sync. Online payment is not considered successful without a verified provider response. Tax rates are tenant-configured and versioned; the platform does not assume a universal GST rate. Regulatory obligations, including GST, DPDP and foreign-guest reporting, need legal and operational validation before any compliance claim.

### Success measures

- Reservation conflict rate (target: zero committed overlapping room allocations).
- Time to complete reservation, check-in, and checkout workflows.
- Share of occupied rooms with a current housekeeping state.
- Reconciliation difference between payment ledger and recorded folio settlements.
- Tenant activation and weekly active hotel staff.
- Public booking requests successfully delivered to the hotel's operational queue.

### Competitive differentiation (hypotheses to validate)

Position around an affordable, straightforward daily operating workflow for small Indian hotels: connected reservation-to-folio-to-housekeeping records, clear role boundaries, configurable Indian billing components, and a tenant-branded direct booking presence. These are product positioning hypotheses, not verified claims that competitors lack the features. Validate through customer interviews and a current competitor review before publishing comparative marketing.

## 2. System architecture

```mermaid
flowchart LR
  Guest[Guest browser] --> Web[Public hotel site / React]
  Staff[Hotel staff browser] --> App[React + TypeScript PMS]
  App --> API[Express REST API]
  Web --> API
  API --> Auth[Auth and tenant/property authorization]
  Auth --> Services[Reservation, front desk, billing, housekeeping services]
  Services --> DB[(PostgreSQL / Prisma)]
  Services --> Queue[Redis queue, later/when needed]
  Queue --> Mail[Email provider adapter]
  Services -. verified provider adapter .-> Pay[Payment provider]
  Services --> Store[S3-compatible object storage]
  API --> Audit[Audit events in PostgreSQL]
```

### Decisions

- Modular monolith first: one TypeScript Express service with module boundaries and shared transaction handling. This keeps deployment and operations affordable while permitting later extraction.
- One PostgreSQL database, shared tables, `tenant_id` on tenant-owned records, and `property_id` where the record is property-specific. Every request is scoped from authenticated membership, never from an untrusted body field alone.
- PostgreSQL exclusion constraints protect room allocation intervals against race conditions. Reservation writes, room allocations, and payment ledger updates use transactions and idempotency keys.
- Prisma owns schema/migration generation; database-specific exclusion constraints and optional RLS policies are installed by reviewed SQL migrations. RLS is defense in depth, not a replacement for application authorization.
- Browser sessions use short-lived access credentials and rotating refresh sessions in secure, HttpOnly, SameSite cookies; CSRF protection is applied to cookie-authenticated mutations. Passwords use Argon2id or bcrypt with reviewed parameters.
- Files are stored outside the database; records store object keys and metadata. Access uses short-lived signed URLs after authorization.
- Email and payment integrations use adapters. Webhook signatures, event IDs, and replay/idempotency checks are mandatory before ledger mutation.

### Deployment shape

React/Vite static frontend on Vercel; Node/Express API on Render or OCI; managed PostgreSQL; managed Redis only when background jobs/rate limits need it; S3-compatible object storage; Brevo or Resend email. Use TLS, environment-based secrets, health/readiness checks, structured logs, backups with restore drills, and separate development/staging/production resources. No production credentials belong in source control.

## 3. Data model and ER diagram

```mermaid
erDiagram
  TENANTS ||--o{ PROPERTIES : owns
  TENANTS ||--o{ USERS : contains
  USERS ||--o{ MEMBERSHIPS : has
  PROPERTIES ||--o{ MEMBERSHIPS : scopes
  ROLES ||--o{ MEMBERSHIPS : grants
  PROPERTIES ||--o{ ROOM_TYPES : defines
  ROOM_TYPES ||--o{ ROOMS : groups
  PROPERTIES ||--o{ GUEST_PROFILES : records
  PROPERTIES ||--o{ RESERVATIONS : receives
  RESERVATIONS ||--o{ RESERVATION_GUESTS : includes
  GUEST_PROFILES ||--o{ RESERVATION_GUESTS : participates
  RESERVATIONS ||--o{ ROOM_ALLOCATIONS : allocates
  ROOMS ||--o{ ROOM_ALLOCATIONS : assigned
  RESERVATIONS ||--o{ FOLIOS : opens
  FOLIOS ||--o{ FOLIO_ITEMS : contains
  FOLIOS ||--o{ INVOICES : billed
  INVOICES ||--o{ INVOICE_ITEMS : details
  FOLIOS ||--o{ PAYMENTS : settles
  PAYMENTS ||--o{ REFUNDS : reverses
  ROOMS ||--o{ HOUSEKEEPING_TASKS : serviced
  PROPERTIES ||--o{ AUDIT_LOGS : records
  TENANTS ||--o{ SUBSCRIPTIONS : subscribes
```

### PostgreSQL schema (initial normalized schema)

The following is the logical production schema baseline. UUIDs are generated by the application or `gen_random_uuid()`. Monetary amounts use integer minor units; currency is explicit. Timestamps are `timestamptz`. All tenant-owned foreign keys should be composite with `tenant_id` where practical, so a record cannot point across tenants. Add `created_at`, `updated_at`, and appropriate audit fields consistently.

```sql
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE TABLE tenants (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, slug text NOT NULL UNIQUE,
 status text NOT NULL CHECK (status IN ('trial','active','suspended','closed')), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE properties (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id), name text NOT NULL,
 slug text NOT NULL, timezone text NOT NULL DEFAULT 'Asia/Kolkata', currency char(3) NOT NULL DEFAULT 'INR',
 address jsonb NOT NULL DEFAULT '{}', status text NOT NULL DEFAULT 'active', UNIQUE(tenant_id,id), UNIQUE(tenant_id,slug)
);
CREATE TABLE users (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text NOT NULL UNIQUE, password_hash text NOT NULL,
 full_name text NOT NULL, phone text, status text NOT NULL DEFAULT 'active', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE roles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid REFERENCES tenants(id), code text NOT NULL, name text NOT NULL, UNIQUE(tenant_id,code));
CREATE TABLE permissions (code text PRIMARY KEY, description text NOT NULL);
CREATE TABLE role_permissions (role_id uuid NOT NULL REFERENCES roles(id), permission_code text NOT NULL REFERENCES permissions(code), PRIMARY KEY(role_id,permission_code));
CREATE TABLE memberships (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id), user_id uuid NOT NULL REFERENCES users(id),
 property_id uuid, role_id uuid NOT NULL REFERENCES roles(id), status text NOT NULL DEFAULT 'active',
 UNIQUE(tenant_id,user_id,property_id), FOREIGN KEY(tenant_id,property_id) REFERENCES properties(tenant_id,id)
);
CREATE TABLE plans (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), code text NOT NULL UNIQUE, name text NOT NULL, features jsonb NOT NULL DEFAULT '{}', active boolean NOT NULL DEFAULT true);
CREATE TABLE subscriptions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL REFERENCES tenants(id), plan_id uuid NOT NULL REFERENCES plans(id), status text NOT NULL, starts_at timestamptz NOT NULL, ends_at timestamptz, provider_ref text);
CREATE TABLE room_types (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, property_id uuid NOT NULL, name text NOT NULL, description text, capacity_adults smallint NOT NULL CHECK(capacity_adults>0), capacity_children smallint NOT NULL DEFAULT 0 CHECK(capacity_children>=0), base_rate_minor bigint NOT NULL CHECK(base_rate_minor>=0), currency char(3) NOT NULL, active boolean NOT NULL DEFAULT true, UNIQUE(tenant_id,id), FOREIGN KEY(tenant_id,property_id) REFERENCES properties(tenant_id,id));
CREATE TABLE rooms (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, property_id uuid NOT NULL, room_type_id uuid NOT NULL, room_number text NOT NULL, floor text, status text NOT NULL CHECK(status IN ('clean','dirty','inspected','maintenance','inactive')), active boolean NOT NULL DEFAULT true, UNIQUE(tenant_id,id), UNIQUE(property_id,room_number), FOREIGN KEY(tenant_id,property_id) REFERENCES properties(tenant_id,id), FOREIGN KEY(tenant_id,room_type_id) REFERENCES room_types(tenant_id,id));
CREATE TABLE amenities (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), code text NOT NULL UNIQUE, name text NOT NULL);
CREATE TABLE room_amenities (room_id uuid NOT NULL REFERENCES rooms(id), amenity_id uuid NOT NULL REFERENCES amenities(id), PRIMARY KEY(room_id,amenity_id));
CREATE TABLE rate_plans (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, property_id uuid NOT NULL, name text NOT NULL, rules jsonb NOT NULL DEFAULT '{}', active boolean NOT NULL DEFAULT true, FOREIGN KEY(tenant_id,property_id) REFERENCES properties(tenant_id,id));
CREATE TABLE guests (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, property_id uuid NOT NULL, full_name text NOT NULL, email text, phone text, nationality text, preferences jsonb NOT NULL DEFAULT '{}', pii_access_note text, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(tenant_id,id), FOREIGN KEY(tenant_id,property_id) REFERENCES properties(tenant_id,id));
CREATE TABLE guest_documents (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, property_id uuid NOT NULL, guest_id uuid NOT NULL, document_type text NOT NULL, document_ref_encrypted bytea, object_key text, masked_value text, expires_on date, created_at timestamptz NOT NULL DEFAULT now(), FOREIGN KEY(tenant_id,guest_id) REFERENCES guests(tenant_id,id), FOREIGN KEY(tenant_id,property_id) REFERENCES properties(tenant_id,id));
CREATE TABLE booking_sources (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid, code text NOT NULL, name text NOT NULL, UNIQUE(tenant_id,code));
CREATE TABLE reservations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, property_id uuid NOT NULL, source_id uuid REFERENCES booking_sources(id), status text NOT NULL CHECK(status IN ('requested','confirmed','checked_in','checked_out','cancelled','no_show')), check_in date NOT NULL, check_out date NOT NULL, adults smallint NOT NULL CHECK(adults>0), children smallint NOT NULL DEFAULT 0 CHECK(children>=0), currency char(3) NOT NULL, total_minor bigint NOT NULL CHECK(total_minor>=0), notes text, created_by uuid REFERENCES users(id), idempotency_key text, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(tenant_id,id), UNIQUE(tenant_id,idempotency_key), CHECK(check_out>check_in), FOREIGN KEY(tenant_id,property_id) REFERENCES properties(tenant_id,id));
CREATE TABLE reservation_guests (tenant_id uuid NOT NULL, reservation_id uuid NOT NULL, guest_id uuid NOT NULL, is_primary boolean NOT NULL DEFAULT false, PRIMARY KEY(reservation_id,guest_id), FOREIGN KEY(tenant_id,reservation_id) REFERENCES reservations(tenant_id,id), FOREIGN KEY(tenant_id,guest_id) REFERENCES guests(tenant_id,id));
CREATE TABLE room_blocks (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, property_id uuid NOT NULL, room_id uuid NOT NULL, starts_on date NOT NULL, ends_on date NOT NULL, reason text NOT NULL, status text NOT NULL DEFAULT 'active', created_by uuid REFERENCES users(id), CHECK(ends_on>starts_on), FOREIGN KEY(tenant_id,room_id) REFERENCES rooms(tenant_id,id));
CREATE TABLE room_allocations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, property_id uuid NOT NULL, room_id uuid NOT NULL, reservation_id uuid NOT NULL, stay daterange NOT NULL, status text NOT NULL CHECK(status IN ('held','active','released')), FOREIGN KEY(tenant_id,room_id) REFERENCES rooms(tenant_id,id), FOREIGN KEY(tenant_id,reservation_id) REFERENCES reservations(tenant_id,id));
ALTER TABLE room_allocations ADD CONSTRAINT room_alloc_no_overlap EXCLUDE USING gist (room_id WITH =, stay WITH &&) WHERE (status IN ('held','active'));
CREATE TABLE folios (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, property_id uuid NOT NULL, reservation_id uuid NOT NULL, status text NOT NULL DEFAULT 'open', currency char(3) NOT NULL, opened_at timestamptz NOT NULL DEFAULT now(), closed_at timestamptz, UNIQUE(tenant_id,id), FOREIGN KEY(tenant_id,reservation_id) REFERENCES reservations(tenant_id,id));
CREATE TABLE tax_rules (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, property_id uuid NOT NULL, name text NOT NULL, components jsonb NOT NULL, valid_from date NOT NULL, valid_to date, active boolean NOT NULL DEFAULT true, FOREIGN KEY(tenant_id,property_id) REFERENCES properties(tenant_id,id));
CREATE TABLE folio_items (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, property_id uuid NOT NULL, folio_id uuid NOT NULL, kind text NOT NULL, description text NOT NULL, quantity numeric(10,2) NOT NULL DEFAULT 1 CHECK(quantity>0), unit_amount_minor bigint NOT NULL, tax_rule_id uuid REFERENCES tax_rules(id), tax_snapshot jsonb NOT NULL DEFAULT '{}', total_minor bigint NOT NULL, posted_at timestamptz NOT NULL DEFAULT now(), FOREIGN KEY(tenant_id,folio_id) REFERENCES folios(tenant_id,id));
CREATE TABLE invoices (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, property_id uuid NOT NULL, folio_id uuid NOT NULL, invoice_number text NOT NULL, status text NOT NULL, currency char(3) NOT NULL, subtotal_minor bigint NOT NULL, tax_minor bigint NOT NULL, total_minor bigint NOT NULL, issued_at timestamptz NOT NULL DEFAULT now(), UNIQUE(tenant_id,property_id,invoice_number), FOREIGN KEY(tenant_id,folio_id) REFERENCES folios(tenant_id,id));
CREATE TABLE invoice_items (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), invoice_id uuid NOT NULL REFERENCES invoices(id), description text NOT NULL, quantity numeric(10,2) NOT NULL, unit_amount_minor bigint NOT NULL, tax_components jsonb NOT NULL DEFAULT '[]', total_minor bigint NOT NULL);
CREATE TABLE payments (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, property_id uuid NOT NULL, folio_id uuid NOT NULL, method text NOT NULL, status text NOT NULL CHECK(status IN ('pending','succeeded','failed','refunded','partially_refunded')), amount_minor bigint NOT NULL CHECK(amount_minor>0), currency char(3) NOT NULL, provider text, provider_ref text, idempotency_key text NOT NULL, received_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(tenant_id,idempotency_key), FOREIGN KEY(tenant_id,folio_id) REFERENCES folios(tenant_id,id));
CREATE TABLE refunds (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, payment_id uuid NOT NULL REFERENCES payments(id), amount_minor bigint NOT NULL CHECK(amount_minor>0), status text NOT NULL, reason text, provider_ref text, idempotency_key text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(tenant_id,idempotency_key));
CREATE TABLE housekeeping_tasks (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, property_id uuid NOT NULL, room_id uuid NOT NULL, assigned_user_id uuid REFERENCES users(id), task_type text NOT NULL, status text NOT NULL CHECK(status IN ('open','assigned','in_progress','completed','cancelled')), due_at timestamptz, completed_at timestamptz, notes text, created_at timestamptz NOT NULL DEFAULT now(), FOREIGN KEY(tenant_id,room_id) REFERENCES rooms(tenant_id,id));
CREATE TABLE maintenance_tickets (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, property_id uuid NOT NULL, room_id uuid NOT NULL, reported_by uuid REFERENCES users(id), assigned_user_id uuid REFERENCES users(id), title text NOT NULL, description text, priority text NOT NULL DEFAULT 'normal', status text NOT NULL DEFAULT 'open', created_at timestamptz NOT NULL DEFAULT now(), resolved_at timestamptz, FOREIGN KEY(tenant_id,room_id) REFERENCES rooms(tenant_id,id));
CREATE TABLE website_settings (tenant_id uuid NOT NULL, property_id uuid NOT NULL, subdomain text NOT NULL UNIQUE, custom_domain text UNIQUE, brand jsonb NOT NULL DEFAULT '{}', content jsonb NOT NULL DEFAULT '{}', published boolean NOT NULL DEFAULT false, PRIMARY KEY(tenant_id,property_id), FOREIGN KEY(tenant_id,property_id) REFERENCES properties(tenant_id,id));
CREATE TABLE booking_requests (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, property_id uuid NOT NULL, guest_name text NOT NULL, email text, phone text, check_in date NOT NULL, check_out date NOT NULL, adults smallint NOT NULL, children smallint NOT NULL DEFAULT 0, room_type_id uuid, status text NOT NULL DEFAULT 'new', message text, created_at timestamptz NOT NULL DEFAULT now(), FOREIGN KEY(tenant_id,property_id) REFERENCES properties(tenant_id,id));
CREATE TABLE hotel_settings (tenant_id uuid NOT NULL, property_id uuid NOT NULL, settings jsonb NOT NULL DEFAULT '{}', updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(tenant_id,property_id), FOREIGN KEY(tenant_id,property_id) REFERENCES properties(tenant_id,id));
CREATE TABLE email_templates (tenant_id uuid NOT NULL, code text NOT NULL, subject text NOT NULL, body text NOT NULL, active boolean NOT NULL DEFAULT true, PRIMARY KEY(tenant_id,code));
CREATE TABLE notifications (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, property_id uuid, user_id uuid REFERENCES users(id), kind text NOT NULL, payload jsonb NOT NULL DEFAULT '{}', read_at timestamptz, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE audit_logs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid, property_id uuid, actor_user_id uuid REFERENCES users(id), action text NOT NULL, entity_type text NOT NULL, entity_id uuid, request_id text, changes_redacted jsonb, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE expenses (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, property_id uuid NOT NULL, category text NOT NULL, description text NOT NULL, amount_minor bigint NOT NULL CHECK(amount_minor>=0), currency char(3) NOT NULL, incurred_on date NOT NULL, created_by uuid REFERENCES users(id));
CREATE INDEX reservations_property_dates_idx ON reservations(tenant_id,property_id,check_in,check_out,status);
CREATE INDEX rooms_property_status_idx ON rooms(tenant_id,property_id,status) WHERE active;
CREATE INDEX allocations_stay_idx ON room_allocations USING gist(stay);
CREATE INDEX folios_reservation_idx ON folios(tenant_id,reservation_id);
CREATE INDEX payments_folio_status_idx ON payments(tenant_id,folio_id,status,created_at);
CREATE INDEX housekeeping_queue_idx ON housekeeping_tasks(tenant_id,property_id,status,due_at);
CREATE INDEX audit_entity_idx ON audit_logs(tenant_id,entity_type,entity_id,created_at DESC);
```

### Schema notes and migration strategy

This is an initial schema contract, not a claim of an already-tested migration. Before production, add property-scoped composite foreign keys to every applicable child table, refine uniqueness for nullable membership scope, apply RLS policies with transaction-local tenant context, and review indexes against query plans. Guest documents should be encrypted with managed keys and access logged. Migrations are additive where possible, run in CI and staging, backed up before production, and include rollback or forward-fix instructions. Seed only demo tenant/roles/permissions/sample inventory in non-production environments.

## 4. REST API specification

### Conventions

- Prefix `/api/v1`; JSON; UUID path identifiers; ISO 8601 dates/timestamps.
- Authenticated routes require session and permission. Tenant/property scope comes from membership; property selection is validated against membership.
- Success: `{ "data": ..., "meta": ... }`. Error: `{ "error": { "code": "...", "message": "...", "fields": {}, "requestId": "..." } }`.
- List routes accept `limit` (default 25, max 100), `cursor`, and relevant filters. Mutations accept `Idempotency-Key` where retry safety matters.
- `400` invalid input, `401` unauthenticated, `403` forbidden, `404` absent/out of scope, `409` state/availability conflict, `422` business rule failure, `429` rate limited, `500` generic error. Never leak cross-tenant existence.

### Endpoint catalog

| Method and route | Access | Input / result |
|---|---|---|
| POST `/auth/register` | Public, rate limited | `{email,password,fullName,hotelName}` → `{user,tenant,property}`; create owner membership transactionally |
| POST `/auth/login` | Public, rate limited | `{email,password}` → `{user,sessionExpiry}` plus secure cookies |
| POST `/auth/refresh` | Refresh cookie + CSRF | rotate session → expiry |
| POST `/auth/logout` | Auth + CSRF | revoke session → `{ok:true}` |
| GET `/auth/me` | Auth | → user and permitted tenant/property memberships |
| GET `/properties` | `property.read` | cursor list → property summaries |
| POST `/properties` | `property.manage` | `{name,slug,timezone,currency,address}` → property |
| GET `/properties/:id` | `property.read` | → property and settings summary |
| PATCH `/properties/:id` | `property.manage` | partial property fields → updated property |
| GET `/rooms` | `room.read` | `propertyId,status,roomTypeId` → rooms |
| POST `/rooms` | `room.manage` | `{propertyId,roomTypeId,roomNumber,floor,amenityIds}` → room |
| PATCH `/rooms/:id` | `room.manage` | editable room fields → room |
| DELETE `/rooms/:id` | `room.manage` | soft deactivate only when no active allocation → `{ok:true}` |
| GET `/availability` | `reservation.read` | `{propertyId,checkIn,checkOut,adults,children}` → available room types/rooms and quoted configured rates |
| GET `/availability/calendar` | `reservation.read` | `{from,to}` → room rows with overlapping active allocations and guest display names for a range up to 62 days |
| GET `/reservations` | `reservation.read` | property/status/date/search filters → reservation summaries |
| POST `/reservations` | `reservation.create` | `{propertyId,source,checkIn,checkOut,guest,roomIds,adults,children,quotedTotal,currency}` → reservation + allocations + folio; `409` allocation overlap |
| GET `/reservations/:id` | `reservation.read` | → reservation, guest links, allocations, folio summary |
| PATCH `/reservations/:id` | `reservation.manage` | mutable dates/guest/room fields + reason → updated reservation; transactional availability check |
| POST `/reservations/:id/cancel` | `reservation.cancel` | `{reason}` → cancelled reservation, released inventory; refund is separate |
| POST `/reservations/:id/check-in` | `frontdesk.checkin` | `{roomId,guestIds,notes}` → checked-in reservation and open folio |
| POST `/reservations/:id/check-out` | `frontdesk.checkout` | `{confirmBalance,notes}` → checked-out reservation, folio state |
| POST `/reservations/:id/transfer` | `frontdesk.transfer` | `{fromRoomId,toRoomId,reason}` → updated allocation |
| GET `/guests` | `guest.read` | search/filter → masked guest summaries |
| POST `/guests` | `guest.create` | `{fullName,email?,phone?,nationality?,preferences?}` → guest |
| GET `/guests/:id` | `guest.read` | → permitted profile/history, documents masked by default |
| PATCH `/guests/:id` | `guest.manage` | profile fields → guest |
| POST `/folios/:id/items` | `folio.post` | `{description,quantity,unitAmount}` → immutable priced item with a snapshot of current configurable single-rate tax settings |
| GET `/folios/:id` | `folio.read` | → items, payments, balance |
| GET `/settings/billing` | `billing.configure` | → current property tax label, basis points, and included/excluded mode |
| PATCH `/settings/billing` | `billing.configure` | `{taxLabel,taxRateBasisPoints,taxIncluded}` → property tax settings for future charges |
| POST `/folios/:id/invoices` | `invoice.create` | `{}` → one invoice record for the folio, with copied charge rows and subtotal/tax/total amounts |
| GET `/invoices` | `invoice.read` | date/status filters → invoice list |
| POST `/folios/:id/payments` | `payment.record` | `{method,amountMinor,currency,providerRef?}` → payment record; online provider status is pending until verified |
| POST `/payments/:id/refunds` | `payment.refund` | `{amountMinor,reason}` → refund record, subject to succeeded balance |
| GET `/housekeeping/tasks` | `housekeeping.read` | `status,assignedTo,propertyId` → task list |
| POST `/housekeeping/tasks` | `housekeeping.manage` | `{roomId,taskType,assignedUserId?,dueAt?}` → task |
| PATCH `/housekeeping/tasks/:id` | assigned task or `housekeeping.manage` | `{status,notes?}` → task; legal transition enforced |
| POST `/maintenance-tickets` | `maintenance.create` | `{roomId,title,description,priority}` → ticket |
| GET `/dashboard` | `dashboard.read` | `propertyId,date` → room counts, arrivals/departures, occupancy, revenue and pending balances with definitions |
| GET `/reports/occupancy` | `report.occupancy` | date range/property → daily rooms available/occupied and occupancy |
| GET `/reports/revenue` | `report.finance` | date range/property → posted revenue/payment totals by currency |
| GET `/reports/bookings` | `report.booking` | date range/source/status → counts and cancellation totals |
| GET `/website/settings` | `website.manage` | property → branding/content/domain settings |
| PATCH `/website/settings` | `website.manage` | branding/content/subdomain fields → settings |
| POST `/website/publish` | `website.manage` | `{published}` → publication state |
| POST `/public/:subdomain/booking-requests` | Public, rate limited | `{guestName,email?,phone?,checkIn,checkOut,adults,children,roomTypeId?,message?}` → `{requestId,status:"received"}` |
| GET `/public/:subdomain` | Public | → published property name, description, brand color, and active room type summaries |
| GET `/booking-requests` | `reservation.read` | → recent requests scoped to the current tenant/property |
| POST `/booking-requests/:id/confirm` | `reservation.create` | `{roomId}` → allocate the requested stay, create guest/folio records, and mark the request converted; `409` on room conflict |
| POST `/booking-requests/:id/reject` | `reservation.manage` | `{reason}` → mark a new request rejected and audit the reason |
| GET `/staff` | `staff.read` or `staff.manage` | → current-property staff accounts with role names |
| GET `/staff/roles` | `staff.read` or `staff.manage` | → tenant role preset names/codes |
| POST `/staff` | `staff.manage` | `{email,fullName,phone?,password,roleCode}` → create property-scoped account with role preset |
| GET `/maintenance-tickets` | `housekeeping.read`, `housekeeping.manage`, or `maintenance.create` | → current-property ticket queue with room details |
| POST `/maintenance-tickets` | `maintenance.create` | `{roomId,title,description?,priority}` → ticket and mark room unavailable |
| PATCH `/maintenance-tickets/:id` | `housekeeping.manage`, `housekeeping.update`, or `room.manage` | `{status,resolution?}` → update ticket; resolution returns room to dirty/inspection state |
| GET `/audit-logs` | `audit.read` | filters → redacted events |
| POST `/webhooks/payments/:provider` | Provider signature | provider event → acknowledge only after signature and idempotency checks |

### Validation examples

`POST /reservations`: Zod validates real dates with `checkOut > checkIn`, bounded occupancy, known source, ISO currency, guest required fields, and distinct room UUIDs. Server recomputes authoritative price and tenant scope; client totals are display hints only. `POST /payments`: positive integer minor units, matching folio currency, and no amount above permitted balance unless overpayment is explicitly supported. Public booking request schemas include request throttling and abuse controls.

## 5. Role and permission matrix

Legend: ✓ allowed; △ limited by property/assignment or explicit permission; — not granted by default.

| Permission area | Platform admin | Owner | Manager | Reception | Housekeeping | Accountant | Restaurant |
|---|---:|---:|---:|---:|---:|---:|---:|
| Platform tenants/plans/subscriptions | ✓ | own subscription | — | — | — | — | — |
| Property and hotel settings | support metadata only | ✓ | △ | — | — | — | — |
| Room inventory and blocks | — | ✓ | ✓ | △ availability/allocation | △ assigned status | — | — |
| Reservations and guest basics | — | ✓ | ✓ | ✓ | assigned stay minimum only | △ billing identity | — |
| Sensitive guest documents | — | △ explicit permission + audit | △ explicit permission + audit | △ operational minimum | — | — | — |
| Check-in/out, transfers | — | ✓ | ✓ | ✓ | — | — | — |
| Folios and invoice creation | — | ✓ | △ | △ permitted charges | — | ✓ | △ permitted posting |
| Payments/refunds/finance reports | platform billing only | ✓ | △ | △ record payment | — | ✓ | — |
| Housekeeping and maintenance | — | ✓ | ✓ | △ create request | assigned tasks | — | — |
| Staff and role assignment | — | ✓ | △ scoped roles | — | — | — | — |
| Audit log | platform security events only | ✓ own tenant | △ operational | △ own actions | △ own actions | △ finance | △ own actions |
| Website content | — | ✓ | △ | — | — | — | — |

Backend permission checks are required for every route and object. Platform staff access to tenant data is denied by default and any exceptional support access must be time-bound, reason-coded, approved, and audited.

## 6. Frontend page inventory

- **Public:** tenant hotel home, rooms/listing, room detail, gallery/about/amenities/contact, availability/booking request, request received, privacy and terms.
- **Authentication/onboarding:** login, registration, reset password, tenant/property setup, invite acceptance.
- **App shell:** permission-filtered sidebar, property switcher, notifications, account menu, responsive navigation.
- **Overview:** KPI summary, arrivals/departures, occupancy, payment queue, recent reservations, operational alerts.
- **Reservations:** searchable table, create/edit flow, detail timeline, cancellation, guest and room assignment; **Room Calendar:** date grid with blocked/allocated room states.
- **Rooms:** room types, room list, configuration, status and blocks.
- **Front Desk:** arrivals, in-house, departures, check-in/out and transfer workflows.
- **Guests:** masked searchable list, profile/history, permission-gated documents.
- **Housekeeping:** task board/list, assignment, status actions, maintenance queue.
- **Billing:** folios, item posting, payment recording, invoice preview/list, refunds.
- **Staff:** team, invitations, roles, scoped permissions.
- **Reports:** occupancy, revenue, bookings, payments/balances, CSV export.
- **Website:** branding/content preview, room content, publication settings and booking request inbox.
- **Settings:** hotel/property details, tax rules, policies, email configuration, subscription, audit log.
- Restaurant, integrations, and advanced payroll/attendance surfaces remain unavailable until their modules are implemented and enabled.

Every page needs loading, empty, error, and permission-denied states. Destructive operations require clear confirmation and a reason where operational history matters.

## 7. UI/UX design system

- **Palette:** primary `#4A90E2`, secondary `#50C9A8`, background `#F7F9FC`, text `#202938`, white `#FFFFFF`; semantic success/warning/error colors must meet contrast requirements.
- **Typography:** system sans or a single licensed web font; 14–16 px body, clear compact data-table labels, consistent heading scale.
- **Layout:** 240 px desktop sidebar, compact top bar, fluid main content, responsive drawer on mobile; prioritize operational tables and calendars over decorative cards.
- **Components:** buttons, text fields, select/date range, status badges, data table, pagination, tabs, modal/drawer, toast, empty state, skeleton, alert, confirmation dialog, currency display, permission gate.
- **Interaction:** keyboard operable, visible focus, labels and error text, non-color status cues, predictable date/currency formats from property settings, optimistic updates only where rollback is safe.
- **Visual direction:** restrained blue/mint accents, white surfaces, subtle borders, minimal motion, no dark-heavy shell or excessive gradients.

## 8. Repository structure

```text
apps/
  web/                 # React, Vite, routes, feature screens
  api/                 # Express API, auth, modules, middleware
packages/
  contracts/           # Zod schemas and shared API types
  ui/                  # reusable accessible components
  config/              # shared TypeScript/lint configuration
prisma/
  schema.prisma
  migrations/
  seed.ts
docs/
  PRODUCT_BLUEPRINT.md
  API.md
  OPERATIONS.md
```

## 9. Roadmap and release gates

1. **Planning/design:** validate workflow and terminology with hotel staff; review this blueprint; settle tax/invoice requirements and data retention. Gate: approved scope and reviewed threat model.
2. **Platform foundation:** repo, CI, schema/migrations, auth, sessions, tenant/property memberships, RBAC, audit. Gate: tenant boundary and role tests pass.
3. **Inventory/reservations:** property/room setup, availability, transactional reservation create/edit/cancel. Gate: concurrent overlap test and inventory invariants pass.
4. **Front desk/guest/folio:** guest records, room assignment, check-in/out, charges, configurable tax snapshots, invoices, payment ledger. Gate: reconciliation and tax arithmetic tests pass.
5. **Housekeeping/dashboard/reports:** task state machine, maintenance tickets, defined metrics and exports. Gate: report totals reconcile to ledger.
6. **Public website/direct requests/email:** tenant content and responsive site, abuse controls, request inbox, transactional email. Gate: request never falsely appears confirmed; delivery failures observable.
7. **Hardening/release:** security review, accessibility, load/backup restore, monitoring, staging acceptance and operational runbooks. Gate: deployment rollback and restore drill demonstrated.

No production feature is called complete solely because a screen renders; each gate requires persistent workflow behavior and targeted verification.

## 10. Testing strategy

- Unit: availability/date boundaries, tax snapshot arithmetic, folio balances, role evaluation, housekeeping transitions, report formulas.
- Integration: migrations, tenant-scoped queries, reservation transactions/exclusion constraint, invoice numbering, payment/refund idempotency, webhook signature/replay.
- API contract: request and response schemas, status/error shapes, pagination, permission matrix.
- End-to-end: owner onboarding → configure rooms → reservation → check-in → charge/payment → invoice → checkout → housekeeping completion; public request → staff review.
- Security: cross-tenant access attempts for every resource family; IDOR; privilege escalation; CSRF; rate limits; sensitive-field masking; audit coverage.
- Operational: backup restore, migration rehearsal, health checks, provider failure/retry behavior, timezone and month boundary cases.
- Use realistic synthetic Indian hotel data only; never production guest records in test environments.

## 11. Open decisions for product approval

1. Confirm this MVP boundary and modular-monolith architecture.
2. Decide whether MVP direct bookings are requests requiring staff acceptance (recommended in this blueprint) or instant confirmed bookings after inventory hold/payment.
3. Select initial email provider and hosting vendors after operational and cost review.
4. Confirm invoice numbering and GST document requirements with a qualified Indian tax specialist before billing release.
5. Define subscription plans and support access workflow.

