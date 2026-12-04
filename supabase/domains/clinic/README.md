# Clinic domain pack

Minimum Clinic app configuration on top of the CoreEngine platform kernel.

## Includes

| Entity | Purpose |
|--------|---------|
| `patient` | Patients |
| `practitioner` | Clinicians (`profile_id` → documents-pack `profile`) |
| `visit` | Clinical visits (`profile_id` → documents-pack `profile`) |
| `appointment` | Scheduled appointments |
| `schedule_template` | Practitioner work-time templates (intake / block recurrence rule) |
| `schedule` | Generated work-time slots per practitioner |

`profile` (specialty catalog) ships with the always-on **documents** pack as a normal Platform object — not duplicated here.

Scheduler layouts: **Appointments scheduler** (practitioner columns; booking limited to intake slots) and **Work schedule** (slots timeline). Generate slots from Setup → Schedule or the Schedule templates list.

Roles: **Clinician**, **Reception** (full CRUD on pack entities). Administrator comes from the kernel.

Navigation apps bind by role name: Reception → Appointments home; Clinician → Visits home. Compact card layouts ship for patient / visit / appointment; Clinician gets a notes-first visit form.

## Apply

```powershell
npm run platform:provision -- --domain clinic
```

Pack apply / Schema sync also ensures the appointment GiST no-overlap constraint (`appointment_practitioner_no_overlap`) after the typed table exists — kernel migrate alone often skips it on a fresh DB.

## n8n reminders

`appointment.reminder_status` (Queued / Sent / Delivered / Failed) is for receptionist-facing delivery state.

```powershell
npm run registry:seed-n8n-automation-user
npm run registry:seed-n8n-pack-flows -- --pack=clinic
```

Import [`docs/n8n/send-appointment-reminder.workflow.json`](../../../docs/n8n/send-appointment-reminder.workflow.json) (webhook `ce-send_appointment_reminder`). Replace the stub Send node with WhatsApp/Telegram/email. See [`docs/n8n/README.md`](../../../docs/n8n/README.md).
