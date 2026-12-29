# UI reference

This directory is the on-demand visual baseline catalog for agents changing the Westchase GI
frontend. Generated PNGs are gitignored and not committed into Git; capture them locally before
comparing or changing a public or staff page, and use the source and product docs for the
underlying content and behavior.

All images are current-viewport captures at 1×: desktop is 1440×900 and mobile is 390×844. They
intentionally cover shared chrome and each distinct public or staff UI pattern rather than every
localized content route.

| Surface / state                             | Generated files                                                                                   |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| English home                                | `desktop-en-home.png` · `mobile-en-home.png`                                                      |
| English home, first visit                   | `desktop-en-home-first-visit.png`                                                                 |
| Home, locale-mismatch chooser               | `desktop-en-home-locale-hint.png`                                                                 |
| English mobile navigation open              | `mobile-en-menu.png`                                                                              |
| Services                                    | `desktop-en-services.png`                                                                         |
| Physicians                                  | `desktop-en-physicians.png`                                                                       |
| Procedure preparation                       | `mobile-en-procedure-prep.png`                                                                    |
| Appointment form                            | `desktop-en-appointment.png`                                                                      |
| Contact form and locations                  | `desktop-en-contact.png`                                                                          |
| Arabic / RTL home                           | `desktop-ar-home.png` · `mobile-ar-home.png`                                                      |
| Review hub                                  | `desktop-review.png`                                                                              |
| Staff-login shell                           | `desktop-admin-login.png`                                                                         |
| Staff portal — Home                         | `desktop-portal-home.png` · `mobile-portal-home.png`                                              |
| Staff portal — Schedule                     | `desktop-portal-schedule.png` · `mobile-portal-schedule.png`                                      |
| Staff portal — Schedule week                | `desktop-portal-schedule-week.png`                                                                |
| Staff portal — Schedule day                 | `desktop-portal-schedule-day.png`                                                                 |
| Staff portal — Review flyers                | `desktop-portal-review-flyers.png` · `mobile-portal-review-flyers.png`                            |
| Staff portal — Settings › Providers         | `desktop-portal-settings-providers.png` · `mobile-portal-settings-providers.png`                  |
| Staff portal — Settings › Appointment types | `desktop-portal-settings-appointment-types.png` · `mobile-portal-settings-appointment-types.png`  |
| Staff portal — Settings › Locations         | `desktop-portal-settings-locations.png` · `mobile-portal-settings-locations.png`                  |
| Staff portal — Settings › Staff access      | `desktop-portal-settings-staff.png` · `mobile-portal-settings-staff.png`                          |
| Staff portal — Settings › Notifications     | `desktop-portal-settings-notifications.png` · `mobile-portal-settings-notifications.png`          |
| Staff portal — Settings › Software          | `desktop-portal-settings-software.png` · `mobile-portal-settings-software.png`                    |
| Staff portal — Activity log                 | `desktop-portal-audit.png` · `mobile-portal-audit.png`                                            |
| Staff portal — Help                         | `desktop-portal-help.png` · `mobile-portal-help.png`                                              |
| Staff portal — Find patient                 | `desktop-portal-find-patient.png`                                                                 |
| Staff portal — Home › Request card          | `desktop-portal-request-card.png`                                                                 |
| Staff portal — Home › Full record           | `desktop-portal-full-record.png`                                                                  |
| Staff portal — Home › Booking month         | `desktop-portal-booking-month.png`                                                                |
| Staff portal — Home › Day popover           | `desktop-portal-day-popover.png`                                                                  |
| Staff portal — Home › Add request           | `desktop-portal-add-request.png`                                                                  |
| Staff portal — Home › Print sheet           | `desktop-portal-print-sheet.png`                                                                  |
| Staff portal — Schedule › Appointment card  | `desktop-portal-appointment-card.png`                                                             |
| Staff portal — Schedule › Day hours         | `desktop-portal-day-hours.png`                                                                    |

## Capture on demand

```bash
npm run ui:reference
npm run ui:reference -- http://localhost:3000
npm run ui:reference:portal -- http://localhost:3000
```

The first command captures the canonical live public site. The second captures a running local
origin before a frontend change is merged. The third captures the staff portal of a running `npm run
dev`, signed in as its fictional administrator, and fails when a page breaks its
Content-Security-Policy. Outputs are written into `ui-reference/` locally and ignored by Git
(`local-only-paths.json`). The script uses the existing Playwright Chromium install; the portal run
signs in but never changes portal records. Attach relevant before/after screenshots or clips
directly to the PR rather than committing PNGs.

Portal images cover the top-level staff routes, the Schedule's week and Day views, Settings'
panes, and nine states a press opens: Find patient, the request card, the full record, the booking
month and its day popover, Add request, the print sheet, an appointment card and the Day view's Hours
sheet. Those captures open and read; none of them saves. Every capture replaces patient names,
contact details, messages and staff notes, and redacts account and queue data, in the browser before
the screenshot. The appointment card opens on the day nearest today with a visit, past or coming, so
the demo data must hold one within three months. The portal mode accepts a local origin
only.
