# Design system implementation

Use the [brand guidelines](BRAND_GUIDELINES.md) when choosing colors, type and interaction patterns.

| Surface | Implementation | Reuse |
| --- | --- | --- |
| Public site and guides | React, Vite and Tailwind. Theme in `docs/src/index.css`. | `font-display` for headings and `font-sans` for copy. The theme defines Canvas White `#FFFFFF`, Jet Black `#1A1A1A`, Carbon Gray `#37352F`, Muted Slate `#6B7280` and Kindle Orange `#FF9900`. |
| Extension popup | Packaged HTML, CSS and JavaScript under `source/{chrome,edge,mozilla}/`. | Use existing Export, Review and Settings panels, the popup status region, and the spacing and color variables in `popup.css`. Its spacing scale is 8, 12, 16, 24 and 32 px. |
| Extension onboarding | Five steps in `onboarding.html` with corresponding styles in `onboarding.css`. | Keep the primary button and Back/Skip controls in the existing column. Use the local spacing variables, native labeled fields and locale messages when changing form copy. |

Use `text-jet-black` for button labels on `bg-kindle-orange`. This pairing provides 8.13:1 text contrast on a solid fill.

The Chrome extension uses a solid dark masthead, orange primary actions, an underlined active navigation button and a status footer. Review excerpts use a serif reading face. Chrome onboarding uses the same masthead and a numbered five-step track. Keep these changes Chrome-only pending review.

Chrome popup sizing uses a preferred width of 380 px and a maximum of 100% of the available width.

The popup status strip pairs each dot with a localized text label. Kindle reflects the active tab. Notion reflects saved credentials and a database ID.

Count a book as successfully exported only when the background handler confirms success. Localized status messages provide feedback independently of that count.

Batch export uses the popup status region for scan feedback. Report an empty library only after a successful scan. On scan failure, tell the reader to reload the notebook and retry.

Manual onboarding labels its local storage action “Save Settings.” Show completion after the write succeeds and retain entered values for retry on failure.

## Onboarding width

Chrome onboarding is centered at up to 420 CSS px and uses 16 px horizontal gutters at widths of 360 px and below. Edge and Firefox currently use a 360 px onboarding column.

When changing this layout, check the welcome, connection, settings, Kindle and completion steps. Include database selection, long labels, keyboard activation and Back navigation. Chrome styles read `aria-pressed` on popup navigation buttons and `aria-current="step"` on the setup indicator. The active panel and visible setup screen use the `active` class. The synchronization script copies Chrome onboarding to both other packages; run it only once that rollout is approved.
