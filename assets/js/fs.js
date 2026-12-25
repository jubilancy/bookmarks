---
---
// The site's "filesystem" for the ~ terminal, generated from links.csv at build time.
window.GLOSSE_FS = {
  "pages": [{% for s in site.data.shelves %}{ "name": {{ s.slug | jsonify }}, "url": {{ s.url | relative_url | jsonify }} }{% unless forloop.last %}, {% endunless %}{% endfor %}],
  "sites": [{ "name": "glosse.me", "url": {{ site.home_site | jsonify }} }],
  "links": {{ '/links.json' | relative_url | jsonify }}
};
