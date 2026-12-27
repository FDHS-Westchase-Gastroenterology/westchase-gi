# UI reference

This directory is the on-demand visual baseline catalog for agents changing the Westchase GI
frontend. Generated PNGs are gitignored and not committed into Git; capture them locally before
comparing or changing a page, and use the source and product docs for the
underlying content and behavior.

All images are current-viewport captures at 1×: desktop is 1440×900 and mobile is 390×844. They
intentionally cover shared chrome and each distinct UI pattern rather than every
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
| Appointment page                            | `desktop-en-appointment.png`                                                                      |
| Contact page and locations                  | `desktop-en-contact.png`                                                                          |
| Arabic / RTL home                           | `desktop-ar-home.png` · `mobile-ar-home.png`                                                      |
| Review hub                                  | `desktop-review.png`                                                                              |

## Capture on demand

```bash
npm run ui:reference
npm run ui:reference -- http://localhost:3000
```

The first command captures the canonical live public site. The second captures a running local or
Preview origin before a frontend change is merged. Outputs are written into `ui-reference/` locally
and ignored by Git (`local-only-paths.json`). The script uses the existing Playwright Chromium
install, or the browser named in `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`. Attach relevant before/after
screenshots or clips directly to the PR rather than committing PNGs.
