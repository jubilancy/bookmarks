# bookmarks

A bookmark directory built from one CSV. It uses the [glosse.me](https://glosse.me) theme with a wider layout and greener colors.

## Add links

Edit [`links.csv`](links.csv) and push to `main`. The site rebuilds itself.

| Column | Needed? | What it does |
|---|---|---|
| `url` | yes | where the link goes; must start with `http://` or `https://` |
| `category` | yes | becomes the page: `Digital Collections` is `/digital-collections/`. Blank goes to `/unsorted/` |
| `title` | no | defaults to the site's domain |
| `description` | no | the line under the title |
| `note` | no | your own comment, shown under the description |
| `tags` | no | separated by commas; they become filter buttons on the category page |
| `date` | no | orders "recently added". Without dates, the bottom rows count as newest |

Capital letters and spacing don't matter in a category: `Dev` and `dev` are the same page. Some other header names work too, such as `folder`, `excerpt` and `created` (the full list is at the top of `_plugins/links.rb`). Links appear in the order of the CSV.

A row with a broken address, or a repeat of the same link in the same category, is skipped. The build log names the row.

## Change things

| I want to… | Edit |
|---|---|
| order categories, or give one a title, blurb or critter | `_data/categories.yml` (optional) |
| change the font, colors or layout | `_sass/links.scss` |
| change the intro text | `index.html` |
| change footer links | `_data/social.yml` |
| change the title, favicon or number of recent links | `_config.yml` |

`glosse.scss`, `features.scss` and `atmosphere.scss` come from glosse.me. The only change is that the Luxi Mono font is taken out; this site uses IBM Plex Mono.

## Setup

1. **Settings → Pages → Source: GitHub Actions**. The site is then at `jubilancy.github.io/bookmarks/`.
2. For your own address, enter it under **Settings → Pages → Custom domain**, point its DNS record at `jubilancy.github.io`, and change `url` in `_config.yml` to match.
