# Design system implementation

Use the [brand guidelines](BRAND_GUIDELINES.md) when choosing colors, type and interaction patterns.

| Surface | Implementation | Reuse |
| --- | --- | --- |
| Public site and guides | React, Vite and Tailwind. Theme in `docs/src/index.css`. | `font-display` for headings and `font-sans` for copy. The theme defines Canvas White `#FFFFFF`, Jet Black `#1A1A1A`, Carbon Gray `#37352F`, Muted Slate `#6B7280` and Kindle Orange `#FF9900`. |
| Extension popup | Packaged HTML, CSS and JavaScript under `source/{chrome,edge,mozilla}/`. | Use existing Export, Review and Settings panels, the popup status region, and the spacing and color variables in `popup.css`. Its spacing scale is 8, 12, 16, 24 and 32 px. |
| Extension onboarding | Five steps in `onboarding.html` with corresponding styles in `onboarding.css`. | Keep the primary button and Back/Skip controls in the existing column. Use the local spacing variables, native labeled fields and locale messages when changing form copy. |

Use `text-jet-black` for button labels on `bg-kindle-orange`. This pairing provides 8.13:1 text contrast on a solid fill.

The popup status strip pairs each dot with a localized text label. Kindle reflects the active tab. Notion reflects saved credentials and a database ID.

Count a book as successfully exported only when the background handler confirms success. Localized status messages provide feedback independently of that count.

Batch export uses the popup status region for scan feedback. Report an empty library only after a successful scan. On scan failure, tell the reader to reload the notebook and retry.

Manual onboarding labels its local storage action “Save Settings.” Show completion after the write succeeds and retain entered values for retry on failure.

## Onboarding width

The centered body has a preferred width of 360 CSS px and a maximum of 100% of its container. The existing breakpoint at 360 px supplies 1 rem container padding and full-width actions. At 320 px the headings wrap and the controls fit inside those gutters. At wider widths the column stays centered at 360 px.

When changing this layout, check the welcome, connection, settings, Kindle and completion steps. Include database selection, long labels, keyboard activation and Back navigation. Edit the four onboarding files in source/chrome and run `node scripts/sync-pages.js` to copy them to Edge and Firefox.
