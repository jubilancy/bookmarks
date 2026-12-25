// Search on the home page, filter box + tag chips on category pages.
(function () {
  function words(q) { return q.toLowerCase().split(/\s+/).filter(Boolean); }
  function hasAll(text, ws) { return ws.every(function (w) { return text.indexOf(w) > -1; }); }

  // Every link on the site, fetched once and only when something needs it.
  var loading = null;
  function load(src) {
    if (!loading) {
      loading = fetch(src).then(function (r) {
        if (!r.ok) throw new Error(r.status);
        return r.json();
      }).then(function (all) {
        all.forEach(function (l) {
          l.text = [l.title, l.host, l.description, l.note, l.tags.join(' '), l.meta.map(function (m) { return m.text; }).join(' ')].join(' ').toLowerCase();
        });
        return all;
      });
      loading.catch(function () { loading = null; }); // try again next time
    }
    return loading;
  }
  window.GLOSSE.links = load; // the ~ terminal's ls uses it too

  // Same markup as _includes/link-card.html.
  function make(tag, cls, text, href) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text) el.textContent = text;
    if (href) { el.href = href; el.rel = 'noopener'; }
    return el;
  }
  function card(l, small) { // small: the last bits of small print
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
    l.meta.concat(small).forEach(function (m) {
      foot.appendChild(m.url ? make('a', '', m.text + ' ↗', m.url) : make('span', '', m.text));
      foot.appendChild(document.createTextNode(' '));
    });
    li.appendChild(foot);
    return li;
  }

  // ----- category page -----
  var filter = document.getElementById('filter');
  if (filter) {
    var cards = [].slice.call(document.querySelectorAll('#cards .link-card')).map(function (el) {
      return { el: el, text: el.textContent.toLowerCase(), tags: el.getAttribute('data-tags').split(',') };
    });
    var chips = [].slice.call(document.querySelectorAll('.chip[data-tag]'));
    var tag = null;
    var empty = document.getElementById('empty');
    var pager = document.getElementById('pager'); // only when the category has several pages
    var src = filter.getAttribute('data-src'), shelf = filter.getAttribute('data-shelf');

    var applyHere = function () {
      var ws = words(filter.value), shown = 0;
      cards.forEach(function (c) {
        var ok = hasAll(c.text, ws) && (!tag || c.tags.indexOf(tag) > -1);
        c.el.hidden = !ok;
        if (ok) shown++;
      });
      empty.hidden = shown > 0;
    };
    // The other pages' links aren't in this page, so look through all of them.
    var run = 0;
    var applyAll = function () {
      var ws = words(filter.value), mine = ++run;
      var list = document.getElementById('cards'), found = document.getElementById('found');
      var show = function (filtering) { list.hidden = pager.hidden = filtering; found.hidden = !filtering; };
      if (!ws.length && !tag) { applyHere(); show(false); found.textContent = ''; return; }
      load(src).then(function (all) {
        if (mine !== run) return; // a newer keystroke is on its way
        var hits = all.filter(function (l) {
          return l.in.indexOf(shelf) > -1 && hasAll(l.text, ws) && (!tag || l.tags.indexOf(tag) > -1);
        });
        found.textContent = '';
        hits.forEach(function (l) { found.appendChild(card(l, l.tags.map(function (t) { return { text: '#' + t }; }))); });
        show(true);
        empty.hidden = hits.length > 0;
      }).catch(function () { if (mine === run) { show(false); applyHere(); } }); // at least filter this page
    };
    var apply = pager ? applyAll : applyHere;
    if (pager) filter.addEventListener('focus', function () { load(src).catch(function () {}); });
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

  function say(text) { state.textContent = text; state.hidden = !text; }

  function update() {
    var q = search.value, ws = words(q);
    browse.hidden = ws.length > 0;
    results.hidden = !ws.length;
    if (!ws.length) { say(''); return; }
    load(search.getAttribute('data-src')).then(function (all) {
      if (search.value !== q) return; // a newer keystroke is on its way
      var hits = all.filter(function (l) { return hasAll(l.text + ' ' + l.category.toLowerCase(), ws); });
      results.textContent = '';
      hits.forEach(function (l) { results.appendChild(card(l, [{ text: l.category }])); });
      say(hits.length ? hits.length + (hits.length === 1 ? ' link' : ' links') : 'nothing matches that.');
    }).catch(function () { say('search could not load. the categories still work.'); browse.hidden = false; });
  }
  search.addEventListener('focus', function () { load(search.getAttribute('data-src')).catch(function () {}); });
  search.addEventListener('input', update);
  update();
})();
