# Kindle to Notion 1.10.3

January 1, 2027 · Chrome, Edge and Firefox

## Safer exports

Before the extension writes to Notion, it checks that page and block
identifiers look like Notion IDs. Oversized export batches stop instead of
sending an unbounded request. The extension interface also ignores
translation labels that are not part of the published language files.

## Privacy

The privacy policy now describes local storage as it works today. Your
Notion sign-in stays in the browser's extension storage, which websites
cannot read, and it is not separately encrypted. Highlights you export
remain in a local review list on your device.

## Running the OAuth proxy

If you host the OAuth proxy yourself, use Node.js 20 or newer. The hosted
proxy continues to run on Node.js 24.

## Maintenance

Development dependencies used to lint and test the extension were updated,
including patched versions of packages used by that toolchain.

[Full changelog](../CHANGELOG.md)
