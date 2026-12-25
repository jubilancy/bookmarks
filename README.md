# bookmarks.glosse.me

A bookmark directory built from one CSV. It uses the [glosse.me](https://glosse.me) theme with a wider layout and greener colors.

## Add links

Edit [`links.csv`](links.csv) and push to `main`. The site rebuilds itself.

Only `url` is needed. Leave any other cell blank, or leave the column out.

| Column | What it does | If blank |
|---|---|---|
| `url` | where the link goes; starts with `http://` or `https://` | the row is skipped |
| `title` | | looked up from the page, else made from the address |
| `description` | the line under the title | looked up from the page |
| `category` | becomes the page: `Digital Collections` is `/digital-collections/`. Separate several with commas, and the link appears on each page | goes to `/unsorted/` |
| `note` | your own comment | left out |
| `tags` | separated by commas; filter buttons on the category page | left out |
| `image` | address of a picture for the card | left out |
| `author` | shown as "by …" | left out |
| `published` | when the original came out. `false` hides the link | left out |
| `date` | when you saved it; orders "recently added" | the bottom rows count as newest |
| `updated` | shown as "updated …" | left out |
| `source` | the page where you found it, shown as "via …" | left out |
| `draft` | `true` hides the link | |

**Your own columns:** add any other column and it shows on the card as "header: value". To rename a column or keep one off the site, edit `_data/columns.yml`.

**Lookups** happen while the site builds, with the code behind glosse.me's link cards. What you type always wins. Some sites block lookups, and those links use a title made from the address until you type one. `lookup` in `_config.yml` can also fill in `image` and `author`, or turn lookups off.

Capital letters and spacing don't matter in a category: `Dev` and `dev` are the same page. Links appear in the order of the CSV. If a link is in the CSV twice, the first row is used and any new categories from the second are added to it. A category name can't contain a comma.

**Long categories** are split into pages by weight: once a page would pass 50 KB, the rest continues on `/library/2/`, `/library/3/` and so on. The filter box and tag buttons still cover the whole category.

## Change things

| I want to… | Edit |
|---|---|
| order categories, or give one a title, blurb or critter | `_data/categories.yml` (optional) |
| change the font, colors or layout | `_sass/links.scss` |
| change the intro text | `index.html` |
| change footer links | `_data/social.yml` |
| rename, add or hide CSV columns | `_data/columns.yml` |
| change how heavy a category page can get before it splits | `page_kb` in `_config.yml` |
| change the title, favicon, lookups or number of recent links | `_config.yml` |

`glosse.scss`, `features.scss` and `atmosphere.scss` come from glosse.me. The only change is that the Luxi Mono font is taken out; this site uses IBM Plex Mono.

Ideas for later are in [`docs/ideas.md`](docs/ideas.md).

## Setup

1. **Settings → Pages → Custom domain**: `bookmarks.glosse.me`.
2. In Cloudflare, add a DNS record: type `CNAME`, name `bookmarks`, target `jubilancy.github.io`.
3. Run the **Build & deploy** workflow again after changing the domain, because the address is built into the links.
