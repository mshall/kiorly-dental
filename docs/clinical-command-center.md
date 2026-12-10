# Clinical Command Center (the `#/today` screen)

Chair schedule and selected patient, then treatment plans, sterilization and recall. It reads and writes the same records as the rest of Kiorly Dental. It adds no table, migration, event or feature flag, and no third-party code.

## Parts

| Part | File (`apps/dental-web/public/`) | Reads | Writes |
|---|---|---|---|
| Page, roles, refresh, selection | `js/views/today.js` | `GET /v1/dashboard` | none |
| Chair schedule | `js/widgets/schedule-card.js` | `GET /v1/calendar?date=&days=` | none |
| Patient | `js/widgets/patient-card.js` | patient summary, plans, latest exam | appointment events |
| Treatment plans | `js/widgets/plans-card.js` | `GET /v1/dashboard/plans` | `POST /v1/plans/:id/follow-up` |
| Sterilization | `js/widgets/steril-card.js` | cycles, packs | none |
| Recall | `js/widgets/recall-card.js` | `GET /v1/recalls` | remind one, `POST /v1/recall-reminders` |

## Reusable pieces
- `js/widgets/timeline-layout.js` and `timeline.js`: a resource timeline (rows, items, blocked periods, now line). The caller supplies every word, so any resource schedule can use it. `test/timeline-layout.test.ts` drives it with a meeting-room fixture.
- `js/widgets/card.js`: widget shell with loading, error and retry states; a slow older load never overwrites a newer one.
- `js/time.js`: clinic-zone days and wall-clock times (never the browser's zone).

## Rules the screen follows
- Nothing is selected for you, except the single patient in a chair on first load. A refresh never changes the selection.
- Selected and in-chair are shown differently. Switching patient cannot show the previous patient's data.
- No record is not "healthy": the chart says "No findings recorded".
- Sterilization shows recorded cycles only. There is no countdown, live phase or release by time.
- A reminder is "queued", never "delivered". Opt-in and a cooldown (`followUpCooldownDays`, default 7, 1 to 90) are enforced by the server.
- Accepted plan value is not invoiced or paid money.
- Which cards appear follows permissions. Safety banners are not part of any card.

## Release and rollback
No migration and no new flag: `dental.enabled` and every other `dental.*` flag behave as before. To roll back, revert the commit. The new config key `followUpCooldownDays` has a default, so stored config without it stays valid; the validator does not reject keys it does not know, so a stored value does not block a revert.

## Not included
3D tooth view, sterilizer device integration, saved personal widget layouts, a month view, and an approved messaging-hub template for plan follow-up (in hub-primary mode follow-up is refused with `FOLLOW_UP_NOT_APPROVED`).
