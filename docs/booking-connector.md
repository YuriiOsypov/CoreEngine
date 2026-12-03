# ScheduleEngine booking connector

CoreEngine exposes a narrow REST surface for the self-hosted [ScheduleEngine](https://github.com/YuriiOsypov/ScheduleEngine) hub. Discoverable in **Setup → Engines** (booking env configured or not). Family overview: [`engines.md`](./engines.md).

## Enable

```env
BOOKING_API_KEY=ce_book_replace_me
BOOKING_SERVICE_USER_ID=<app_users.backend_user_id>
```

The service user must be allowed to read/write clinic catalog objects (`location`, `profile`, `service`, `practitioner`, `practitioner_service`, `crm_schedule`, `patient`, `appointment`) under normal object ACL + region scope.

**Key ops:** rotate by changing `BOOKING_API_KEY` and restarting the BFF (one static env key; no in-app rotation API). Failed key attempts are rate-limited per client IP in Postgres (`app_rate_limit_buckets`, shared across BFF replicas; in-process fallback if the table is missing) and logged as `booking_api_key_rejected`.

## Endpoints

All require `Authorization: Bearer <BOOKING_API_KEY>` (or `X-Booking-Key`).

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/api/v1/booking/meta` | `{ timeZone }` from Company Information (confirm/email labels) |
| GET | `/api/v1/booking/locations` | Active locations (includes linked Region contact: `phone`, `email`, `address`) |
| GET | `/api/v1/booking/profiles` | Active profiles |
| GET | `/api/v1/booking/services` | Services (`profileId`, `locationId`) |
| GET | `/api/v1/booking/practitioners` | Practitioners (optional `serviceId` via M2M) |
| POST | `/api/v1/booking/availability` | Open `crm_schedule` intake windows + busy appointments (max 31-day range; row cap 1000; may set `truncated`) |
| POST | `/api/v1/booking/appointments` | Find/create patient; create **confirmed** appointment |

Appointments use `booking_idempotency_key` (unique when set; many NULLs allowed for UI-created rows) and `status=confirmed`. The hub holds capacity until email confirm; CoreEngine does not store Draft booking rows for this funnel.

**Create checks:** start not in the past; `endsAt = startsAt + service.duration_minutes`; practitioner offers the service; slot fully inside an open `crm_schedule` intake window; per-practitioner advisory lock around conflict check + insert (concurrent double-book → 409).

**Times:** `startsAt` / `endsAt` are ISO-8601 UTC (`Z`). Availability returns open windows converted from timezone-less `crm_schedule` walls using **Setup → Company Information → Time zone**, plus `timeZone` in the JSON body so ScheduleEngine formats slot/confirm labels in that zone (e.g. intake `08:00` Rome shows as `08:00`, not `07:00` UTC). Set the same IANA zone in ScheduleEngine Admin branding when you want confirm emails to match without waiting for an availability call.

**Patients:** create sends `patient.name` (+ phone/email). BFF splits into `first_name` / `last_name` for the Patient Display Template. On email/phone match, blank name parts are hydrated from the booking payload (older rows that only had auto-number `name` like `0002`).

Clinic pack seeds the catalog objects — re-apply with `npm run platform:apply-pack -- clinic` on existing DBs after pull.

## Location ↔ Region

- **Location** = catalog geography patients pick in ScheduleEngine (e.g. Lombardy).
- **Region** = operational site / ACL partition (e.g. Como, Milan).
- Assign on **Region** record: field **Location** (M2O) → Location. Persisted on `app_regions.location` (migration `202612010002_region_location_m2o`).
- Do **not** type the location name as free text — select it from the lookup list (UUID).
- All-regions service users **must** send `locationId` on create; BFF stamps `region_id` from that mapping. Scoped service users keep identity stamp (no client `region_id`).

## Patient matching (trusted hub)

Create matches an existing patient by **case-insensitive email**, then **normalized phone + name** (digits; `+39` / `0039` treated alike; phone-only also requires first+last or display name), else creates one. Lookup runs **before** the practitioner lock; if a brand-new patient is created and the appointment then hits the overlap constraint, that patient is soft-deleted so retries do not leave orphans. The response returns `patientId`, so it confirms whether a patient already exists. Acceptable when ScheduleEngine (or another trusted hub) has already verified contact; do **not** expose this API publicly without verification / captcha / OTP.

## Limitations (shipped)

| Topic | Behavior |
|-------|----------|
| **Trust boundary** | Opaque static `BOOKING_API_KEY` (env). No per-call audit table beyond BFF warn logs on 401; rotate by changing env + restart. Failed attempts are IP rate-limited in Postgres (`app_rate_limit_buckets`; migrate `202612030001`) so multi-replica BFFs share the window. |
| **Public exposure** | Not safe as a raw public internet API: patient match returns `patientId` (existence oracle); no OTP / captcha on create. Put ScheduleEngine (or equivalent) in front with verified contact. |
| **Double-book** | Booking API uses an **in-process** per-practitioner lock (single instance only). DB constraint `appointment_practitioner_no_overlap` (GiST exclude on practitioner + time range; migrate `202612020002` + ddlSync after clinic pack) covers booking API, UI, and multi-replica. Overlap → 409. |
| **Availability** | Range capped at **31 days**; schedule/busy queries capped at **1000** rows each (`truncated: true` when hit). Hub must page or narrow the window. |
| **Region stamp** | All-regions service user **requires** `locationId`; BFF stamps `region_id` from the first Region→Location link (by name). Patient email/phone match is filtered to that region. Scoped users: `locationId` must include their home region among Region→Location links (or be unmapped). One Location may link to several Regions. |
| **Idempotency** | Same key + same slot payload replays ids; same key + different payload → 409. |
| **Slot validation** | Create rejects past starts, duration mismatch vs `service.duration_minutes`, practitioners who do not offer the service, and times outside an open `crm_schedule` intake window. |
| **Draft holds** | CoreEngine stores **confirmed** appointments only; capacity hold until email confirm lives in the hub. |
| **Clinic pack** | Catalog objects (`location`, `service`, …) come from the clinic domain pack; Region **Location** M2O needs that pack applied. |
| **Pool** | BFF `PG_POOL_MAX` default **20** (was pg default 10) for concurrent booking headroom. |
