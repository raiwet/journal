# Journal

A line or two a day: title, emoji, a rating out of five and an optional place, with On this day, random entries and progress. Saves on the device first, then to its own Google Sheet.

Live at **[raiwet.ca/journal](https://raiwet.ca/journal/)**, served by GitHub Pages from `docs/`.

## Files

| File | What it is |
| --- | --- |
| `docs/index.html` | The page |
| `docs/style.css` | This tool's own styles |
| `docs/entries.js` | Entries as data: Sheet rows, emojis, streaks and imports |
| `docs/app.js` | The page itself |
| `docs/icon.svg`, `docs/icon.png` | Its icon (the PNG is for home screens) |

## Shared files

It also loads a few files shared by all the tools from the main site, by dated release.
This one uses **2026-12**:

- `/assets/tools/2026-12/tool.css` and `scroll.css`: the base look and scroll bars
- `/assets/tools/2026-12/look.js`: the site's look when opened from raiwet.ca
- `/assets/tools/2026-12/sheet-script.gs`: the script its Google Sheet runs

To move it to a newer release, change `2026-12` in `docs/index.html` and check the
tool still looks and works right. Details are in the main site's
`docs/assets/tools/README.md`.

Your data is saved in the browser on raiwet.ca, so it isn't affected by which repo
serves the page.
