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

## Month view, moving visits, saved cards
- Month view counts visits per clinic day; a day opens the day view.
- A booked or confirmed visit can be dragged to another time or chair (confirm first), or moved with the Move button on the patient card. Both use the same server checks.
- Each person can hide and reorder the plan, sterilization and recall cards (`/v1/me/layout`). Safety banners are not cards.
- A branch filter appears when the practice has more than one branch.

## Sterilizer steps
A load can be started (one running load per sterilizer), completed by recording its results, or discarded with a reason. The unload is recorded by a named person; the
sterilization policy can require it before packs are made or used (`requireUnload`, off unless the practice's signed policy sets it). Release still comes only from the
recorded results. `Deps.sterilizerDevice` is a read-only status port with no adapter; a signal older than two minutes shows as unknown.

## 3D teeth
The chart can show 28 generic permanent teeth (BodyParts3D, CC BY 4.0, see `apps/dental-web/public/anatomy/NOTICE.md`) in a small WebGL viewer of our own. It is not the
patient's anatomy, has no third molars or primary teeth, and records nothing. It does not use the private Health Twin engine, which this public repository cannot vendor.

## Messages
Plan follow-up uses the hub's recall template (opt-in basis; the hub catalogue lists care-plan follow-up there). Its wording speaks of a check-up. When the hub sends, a
patient with no Kiorly link is refused up front (`NOT_LINKED`). The simulated sender holds recall and follow-up outside opening hours.

## Optional restriction
`restrictChartReads` (off by default): tooth and gum charts need a clinical permission, not just view.

## Not included
A sterilizer device adapter, a 3D model of the patient's own teeth, and follow-up wording of its own.
