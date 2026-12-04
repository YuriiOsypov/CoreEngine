# ScheduleEngine booking connector

CoreEngine exposes a narrow REST surface for the self-hosted [ScheduleEngine](https://github.com/YuriiOsypov/ScheduleEngine) hub. Discoverable in **Setup → Engines** (booking env configured or not). Family overview: [`engines.md`](./engines.md).

## Enable

```env
BOOKING_API_KEY=ce_book_replace_me
BOOKING_SERVICE_USER_ID=<app_users.backend_user_id>
```

The service user must be allowed to read/write clinic catalog objects (`region`, `profile`, `service`, `practitioner`, `practitioner_service`, `schedule`, `patient`, `appointment`) under normal object ACL + location scope. `profile` ships with the documents pack (locationless Platform catalog).

**Key ops:** rotate by changing `BOOKING_API_KEY` and restarting the BFF (one static env key; no in-app rotation API). Failed key attempts are rate-limited per client IP in Postgres (`app_rate_limit_buckets`, shared across BFF replicas; in-process fallback if the table is missing) and logged as `booking_api_key_rejected`.

## Endpoints

All require `Authorization: Bearer <BOOKING_API_KEY>` (or `X-Booking-Key`).

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/api/v1/booking/meta` | `{ timeZone }` from Company Information (confirm/email labels) |
| GET | `/api/v1/booking/regions` | Active catalog regions (includes linked partition Location contact: `phone`, `email`, `address`, `location_id`, `location_name`) |
| GET | `/api/v1/booking/profiles` | Active profiles |
| GET | `/api/v1/booking/services` | Services (`profileId`, `regionId`) |
| GET | `/api/v1/booking/practitioners` | Practitioners (optional `serviceId` via M2M; includes home `location_id` / contact) |
| POST | `/api/v1/booking/availability` | Open `schedule` intake windows + busy appointments (max 31-day range; row cap 1000; may set `truncated`) |
| POST | `/api/v1/booking/appointments` | Find/create patient; create **confirmed** appointment |

Appointments use `booking_idempotency_key` (unique when set; many NULLs allowed for UI-created rows) and `status=confirmed`. The hub holds capacity until email confirm; CoreEngine does not store Draft booking rows for this funnel.

**Create checks:** start not in the past; `endsAt = startsAt + service.duration_minutes`; practitioner offers the service; slot fully inside an open `schedule` intake window; per-practitioner advisory lock around conflict check + insert (concurrent double-book → 409).

**Times:** `startsAt` / `endsAt` are ISO-8601 UTC (`Z`). Availability returns open windows converted from timezone-less `schedule` walls using **Setup → Company Information → Time zone**, plus `timeZone` in the JSON body so ScheduleEngine formats slot/confirm labels in that zone (e.g. intake `08:00` Rome shows as `08:00`, not `07:00` UTC). Set the same IANA zone in ScheduleEngine Admin branding when you want confirm emails to match without waiting for an availability call.

**Patients:** create sends `patient.name` (+ phone/email). BFF splits into `first_name` / `last_name` for the Patient Display Template. On email/phone match, blank name parts are hydrated from the booking payload (older rows that only had auto-number `name` like `0002`).

Clinic pack seeds the catalog objects — re-apply with `npm run platform:apply-pack -- clinic` on existing DBs after pull.

## Breaking rename (Region ↔ Location)

ScheduleEngine must cut over in the **same release** as CoreEngine:

| Role | Path / field |
|------|----------------|
| Catalog geography (patient pick) | `GET /api/v1/booking/regions`; create body `regionId`; appointment/service FK `region_id` |
| Partition / ACL site | stamped `location_id` / response `location_name`; practitioner home `location_id` |
| Partition table | `app_locations` with M2O `region` → catalog Region |

Old `/api/v1/booking/locations` + create `locationId` (catalog) are removed — do not dual-support both contracts.

## Region ↔ Location

- **Region** = catalog geography patients pick in ScheduleEngine (e.g. Lombardy).
- **Location** = operational site / ACL partition (e.g. Como, Milan).
- Assign on **Location** record: field **Region** (M2O) → Region. Persisted on `app_locations.region` (migrations `202612040001`–`202612040003` via Area interim).
- Do **not** type the region name as free text — select it from the lookup list (UUID).
- All-locations service users **must** send `regionId` on create; BFF stamps partition `location_id` from that mapping. Scoped service users keep identity stamp (no client `location_id`).

## Patient matching (trusted hub)

Create matches an existing patient by **case-insensitive email**, then **normalized phone + name** (digits; `+39` / `0039` treated alike; phone-only also requires first+last or display name), else creates one. Lookup runs **before** the practitioner lock; if a brand-new patient is created and the appointment then hits the overlap constraint, that patient is soft-deleted so retries do not leave orphans. The response returns `patientId`, so it confirms whether a patient already exists. Acceptable when ScheduleEngine (or another trusted hub) has already verified contact; do **not** expose this API publicly without verification / captcha / OTP.

## Limitations (shipped)

| Topic | Behavior |
|-------|----------|
| **Trust boundary** | Opaque static `BOOKING_API_KEY` (env). No per-call audit table beyond BFF warn logs on 401; rotate by changing env + restart. Failed attempts are IP rate-limited in Postgres (`app_rate_limit_buckets`; migrate `202612030001`) so multi-replica BFFs share the window. |
| **Public exposure** | Not safe as a raw public internet API: patient match returns `patientId` (existence oracle); no OTP / captcha on create. Put ScheduleEngine (or equivalent) in front with verified contact. |
| **Double-book** | Booking API uses an **in-process** per-practitioner lock (single instance only). DB constraint `appointment_practitioner_no_overlap` (GiST exclude on practitioner + time range; migrate `202612020002` + ddlSync after clinic pack) covers booking API, UI, and multi-replica. Overlap → 409. |
| **Availability** | Range capped at **31 days**; schedule/busy queries capped at **1000** rows each (`truncated: true` when hit). Hub must page or narrow the window. |
| **Location stamp** | All-locations service user **requires** `regionId`; BFF stamps `location_id` from the first Location→Region link (by name). Patient email/phone match is filtered to that location. Scoped users: `regionId` must include their home location among Location→Region links (or be unmapped). One Region may link to several Locations. |
| **Idempotency** | Same key + same slot payload (including catalog `regionId`) replays ids; same key + different payload → 409. |
| **Slot validation** | Create rejects past starts, duration mismatch vs `service.duration_minutes`, practitioners who do not offer the service, and times outside an open `schedule` intake window. |
| **Draft holds** | CoreEngine stores **confirmed** appointments only; capacity hold until email confirm lives in the hub. |
| **Clinic pack** | Catalog objects (`region`, `service`, …) come from the clinic domain pack; Location **Region** M2O needs that pack applied. |
| **Pool** | BFF `PG_POOL_MAX` default **20** (was pg default 10) for concurrent booking headroom. |
|