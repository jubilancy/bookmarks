# Admin (CMS)

`/admin/` is a small git-backed CMS. It's static files only (`admin/index.html`, `admin.js`, `admin.css`, plus `admin/lib/` copies of js-yaml, marked and DOMPurify), so there is no server and no build step. It reads and writes this repo through the GitHub REST API, so every save is a commit and the normal deploy publishes it.

## Sign in

Create a fine-grained personal access token on GitHub limited to this one repository with **Contents: Read and write** (add **Actions: Read** for the "live / deploying" pill). Paste it at `/admin/`. It's kept in that browser's local storage and only sent to `api.github.com`; "settings → Sign out" forgets it. Use the settings dialog to point at another branch if you want to stage changes instead of publishing to `main`.

## What it edits

| Sidebar | Files | Editor |
|---|---|---|
| each section (`thoughts`, `explore`, …) | `<folder>/*.md` | front matter form + markdown editor with preview |
| pages | `content/*` and `index.html` | front matter form + body |
| data files | `_data/*.yml`, `*.json` | raw editor with live YAML/JSON validation; **+ add entry** for one-line list files (feeds, art, sites, greenhouse, toybox, navigation) |
| media | `assets/uploads/` | upload, copy markdown/path, delete |
| site files | `_config.yml`, `README.md`, `ideas.md`, `robots.txt`, `docs/*.md` | raw editor |

New sections appear automatically (any top-level folder with markdown, same rule as `_plugins/sections.rb`). Use **+ new post → new section…** to start one.

## Behaviours worth knowing

- **Drafts and scheduling:** the Draft checkbox writes `draft: true`; a future Date shows a *Schedule* button (the daily rebuild publishes it).
- **Front matter keeps its shape:** known keys are edited in the form, everything else stays in "Other keys (YAML)". Key order is preserved. YAML comments inside a post's front matter are not (data files are edited as raw text, so their comments are kept).
- **Images:** the 🖼 button, pasting, or dropping an image into the editor uploads to `assets/uploads/` and inserts `![](/assets/uploads/…)`.
- **Rename/move:** edit the path at the top of the editor; saving writes the new file and deletes the old one.
- **Safety net:** unsaved edits are stored in the browser every second and offered back after a crash; a conflicting change on GitHub is refused instead of overwritten; the page warns before you leave with unsaved changes. ⌘/Ctrl+S saves.
- **New post** opens a Tumblr-style type picker (text, photo, quote, link, chat, audio, video). Each type starts from a template and tags the post with its type; audio and video put the URL on its own line so the site embeds it.
- `/admin/` is `noindex`, excluded from `sitemap.xml` and disallowed in `robots.txt`. It is not a secret, since the token is what protects the repo.
