# Ideas for later

## Show a picture from each link

Each card could show the linked page's own preview picture above the title. Decided on 2026-12-25: maybe later.

**To turn it on:** in `_config.yml`, add `image` to the lookup list, then push.

```yaml
lookup:
  fill: [title, description, image]
```

**Good to know**
- An address typed in the `image` column of `links.csv` already shows a picture, and it is used instead of the looked-up one.
- Pages without a preview picture get a plain card, so rows will mix cards with and without pictures.
- The pictures load from the other websites, so one can disappear if its site changes or blocks it.
- Links that were already looked up keep their saved results for up to 30 days, but those results include the picture, so it shows up on the next build.
