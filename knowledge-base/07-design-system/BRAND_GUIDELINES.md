# Kindle to Notion

Use this guide for brand decisions and [PLAN.md](PLAN.md) for implementation. The [original brand guide](../../assets/BRAND_GUIDELINES.md) records the visual direction that shipped.

## Identity

Kindle readers use the extension to keep a book’s highlights, notes and locations together in their own Notion database. A student collecting quotations, a writer revisiting a passage and a reader doing a daily review all need to recognize the book and find their place again. Lead with those tasks. The product’s distinction is a free, local-first workflow with a direct Notion destination.

Write like a knowledgeable reading companion. Use short verbs and recognizable nouns, such as “Export to Notion” or “Select your database.” Name the result the reader can expect. Distinguish choosing a database, saving settings and verifying access. Describe where data goes precisely, including the transfer to Notion.

## Visual and interaction direction

- Use Canvas White for reading surfaces, Jet Black for headings and primary controls, Carbon Gray for body copy and Muted Slate for secondary text. Use Kindle Orange to draw attention to a specific action or highlight. Check foreground contrast for each pairing.
- Use Space Grotesk for display and Inter for body text with the existing fallbacks. Let a book title, quotation or next action hold the reader’s attention. Preserve comfortable line lengths and allow translated labels to wrap.
- Reuse the existing rounded controls. Group settings by the decision they support. Keep the primary action visible at narrow widths and maintain a visible keyboard focus indicator. Present actionable feedback in words as well as color.
- Use solid surfaces for new work. Avoid gradients, glass effects, glow, decorative badges and continuous ornamental motion. The original guide specifically called for animated ambient shapes, and several shipped surfaces use them. A change to those existing treatments across the product requires a separate visual decision. The previous landing-page dark-mode rollback is recorded in the project audit.

## External references and recommendations

These observations come from the products’ public pages. The suggestions are candidates for future work.

| Reference | Observed pattern | Application to consider |
| --- | --- | --- |
| [Readwise](https://readwise.io/) | A warm, centered hero puts a dark action directly below the reading promise. “Import Highlights,” “Review” and “Remember” divide the workflow into recognizable tasks. | Give export and daily review their own action and outcome. Keep review secondary when a new reader has no highlights. |
| [Clippings.io](https://www.clippings.io/) | The large heading names the source and destinations. A product screenshot follows the short introduction, and the navigation separates features from documentation. | Show a real exported book near setup help so readers can recognize the expected result in Notion. |
| [Zotero](https://www.zotero.org/) | A single prominent Download action sits above the application screenshot. Short headings such as “Collect with a click” and “Organize your way” break up the longer page. | Keep installation distinct from in-extension setup. Use task headings and reserve long explanations for the guide. |

**Open decision.** Should a future visual refresh retire the existing ambient effects across both the site and the extension? Palette, typography and the current reading workflows can be maintained independently of that decision.
