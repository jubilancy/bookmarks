// Search on the home page, filter box + tag chips on category pages.
(function () {
  function words(q) { return q.toLowerCase().split(/\s+/).filter(Boolean); }
  function hasAll(text, ws) { return ws.every(function (w) { return text.indexOf(w) > -1; }); }

  // ----- category page -----
  var filter = document.getElementById('filter');
  if (filter) {
    var cards = [].slice.call(document.querySelectorAll('#cards .link-card')).map(function (el) {
      return { el: el, text: el.textContent.toLowerCase(), tags: el.getAttribute('data-tags').split(',') };
    });
    var chips = [].slice.call(document.querySelectorAll('.chip[data-tag]'));
    var tag = null;
    var apply = function () {
      var ws = words(filter.value), shown = 0;
      cards.forEach(function (c) {
        var ok = hasAll(c.text, ws) && (!tag || c.tags.indexOf(tag) > -1);
        c.el.hidden = !ok;
        if (ok) shown++;
      });
      document.getElementById('empty').hidden = shown > 0;
    };
    filter.addEventListener('input', apply);
    chips.forEach(function (chip) {
      chip.addEventListener('click', function () {
        var t = chip.getAttribute('data-tag');
        tag = tag === t ? null : t;
        chips.forEach(function (c) { c.setAttribute('aria-pressed', String(c.getAttribute('data-tag') === tag)); });
        apply();
      });
    });
    apply(); // the browser may restore typed text on back
  }

  // ----- home page -----
  var search = document.getElementById('search');
  if (!search) return;
  var results = document.getElementById('results');
  var state = document.getElementById('searchState');
  var browse = document.getElementById('browse');
  var loading = null;

  function load() {
    if (!loading) {
      loading = fetch(search.getAttribute('data-src')).then(function (r) {
        if (!r.ok) throw new Error(r.status);
        return r.json();
      }).then(function (all) {
        all.forEach(function (l) {
          l.text = [l.title, l.host, l.description, l.note, l.category, l.tags.join(' '), l.meta.map(function (m) { return m.text; }).join(' ')].join(' ').toLowerCase();
        });
        return all;
      });
      loading.catch(function () { loading = null; }); // try again next time
    }
    return loading;
  }
  // Same markup as _includes/link-card.html.
  function make(tag, cls, text, href) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text) el.textContent = text;
    if (href) { el.href = href; el.rel = 'noopener'; }
    return el;
  }
  function card(l) {
    var li = make('li', 'link-card');
    if (l.image) {
      var img = make('img', 'lc-img');
      img.alt = '';
      img.loading = 'lazy';
      img.referrerPolicy = 'no-referrer';
      img.src = l.image;
      li.appendChild(img);
    }
    li.appendChild(make('a', 'lc-title', l.title, l.url));
    li.appendChild(make('span', 'lc-host', l.host));
    if (l.description) li.appendChild(make('span', 'lc-desc', l.description));
    if (l.note) li.appendChild(make('span', 'lc-note', l.note));
    var foot = make('span', 'lc-foot');
    l.meta.concat([{ text: l.category }]).forEach(function (m) {
      foot.appendChild(m.url ? make('a', '', m.text + ' ↗', m.url) : make('span', '', m.text));
      foot.appendChild(document.createTextNode(' '));
    });
    li.appendChild(foot);
    return li;
  }
  function say(text) { state.textContent = text; state.hidden = !text; }

  function update() {
    var q = search.value, ws = words(q);
    browse.hidden = ws.length > 0;
    results.hidden = !ws.length;
    if (!ws.length) { say(''); return; }
    load().then(function (all) {
      if (search.value !== q) return; // a newer keystroke is on its way
      var hits = all.filter(function (l) { return hasAll(l.text, ws); });
      results.textContent = '';
      hits.forEach(function (l) { results.appendChild(card(l)); });
      say(hits.length ? hits.length + (hits.length === 1 ? ' link' : ' links') : 'nothing matches that.');
    }).catch(function () { say('search could not load. the categories still work.'); browse.hidden = false; });
  }
  search.addEventListener('focus', function () { load().catch(function () {}); });
  search.addEventListener('input', update);
  update();
})();
