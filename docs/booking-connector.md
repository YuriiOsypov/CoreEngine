# ScheduleEngine booking connector

CoreEngine exposes a narrow REST surface for the self-hosted [ScheduleEngine](https://github.com/YuriiOsypov/ScheduleEngine) hub.

## Enable

```env
BOOKING_API_KEY=ce_book_replace_me
BOOKING_SERVICE_USER_ID=<app_users.backend_user_id>
```

The service user must be allowed to read/write clinic catalog objects (`location`, `profile`, `service`, `practitioner`, `practitioner_service`, `crm_schedule`, `patient`, `appointment`) under normal object ACL + region scope.

## Endpoints

All require `Authorization: Bearer <BOOKING_API_KEY>` (or `X-Booking-Key`).

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/api/v1/booking/locations` | Active locations |
| GET | `/api/v1/booking/profiles` | Active profiles |
| GET | `/api/v1/booking/services` | Services (`profileId`, `locationId`) |
| GET | `/api/v1/booking/practitioners` | Practitioners (optional `serviceId` via M2M) |
| POST | `/api/v1/booking/availability` | Open `crm_schedule` intake windows + busy appointments |
| POST | `/api/v1/booking/appointments` | Find/create patient; create **confirmed** appointment |

Appointments use `booking_idempotency_key` (unique) and `status=confirmed`. The hub holds capacity until email confirm; CoreEngine does not store Draft booking rows for this funnel.

Clinic pack seeds the catalog objects — re-apply with `npm run platform:apply-pack -- clinic` on existing DBs after pull.

## Location ↔ Region

- **Location** = catalog geography patients pick in ScheduleEngine (e.g. Lombardy).
- **Region** = operational site / ACL partition (e.g. Como, Milan).
- Assign on **Region** record: field **Location** (M2O) → Location. Persisted on `app_regions.location` (migration `202612010002_region_location_m2o`).
- Do **not** type the location name as free text — select it from the lookup list (UUID).
