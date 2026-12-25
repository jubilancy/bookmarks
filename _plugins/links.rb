require "csv"
require "date"
require "uri"
require_relative "lookup"

# Turns links.csv into the site. Every distinct name in the category column
# becomes a page: "Digital Collections" -> /digital-collections/. A cell can hold
# several, separated by commas; the link then appears on each of those pages.
# Only the url column is needed. Blank cells are filled in from the linked page
# where possible (lookup.rb) and otherwise left out. Rows without a usable url are
# skipped with a warning naming the row, so one bad line never breaks the build.
# Column names live in _data/columns.yml.
#
# Also fills in, for the templates:
#   site.data.shelves         the categories, each with its links
#   site.data.links           every link once, in CSV order
#   site.data.recent          the newest links
#
# A category too heavy for one page (page_kb in _config.yml) continues on
# /digital-collections/2/, /3/ and so on.
class LinkShelves < Jekyll::Generator
  safe true
  priority :high

  FILE = "links.csv".freeze
  FIELDS = %w[url title category description note tags image author published date updated source draft].freeze
  RESERVED = %w[assets].freeze # folders the site already uses

  def generate(site)
    @site = site
    links = read
    LinkLookup.new(site).fill(links)
    links.each { |l| finish(l) }
    shelves = shelve(links)
    titles = shelves.to_h { |s| [s["slug"], s["title"]] }
    links.each { |l| l["categories"] = titles.values_at(*(l["in"] = l.delete("shelves").keys)) }
    site.data["shelves"] = shelves
    site.data["links"] = links
    site.data["link_total"] = links.size
    site.data["recent"] = recent(links)

    pages = shelves.flat_map { |shelf| paginate(shelf) }
    site.pages.concat(pages)
    Jekyll.logger.info "links:", "#{links.size} links in #{shelves.size} categories on #{pages.size} pages"
  end

  private

  def warn(msg)
    Jekyll.logger.warn "links:", msg
    nil # so `next warn(...)` drops the row
  end

  # ---------- splitting a category into pages by weight ----------

  MIN_CARDS_KB = 5  # links a page always has room for, however low page_kb is
  PAGER_LINK = 80   # bytes one page number adds, besides its address

  def paginate(shelf)
    parts = split_by_weight(shelf)
    parts.each_with_index.map { |links, i| category_page(shelf, links, i + 1, parts.size) }
  end

  def category_page(shelf, links, number, total)
    dir = number == 1 ? shelf["slug"] : File.join(shelf["slug"], number.to_s)
    page = Jekyll::PageWithoutAFile.new(@site, @site.source, dir, "index.html")
    title = number == 1 ? shelf["title"] : "#{shelf["title"]}, page #{number}"
    page.data.merge!("layout" => "category", "title" => title, "shelf" => shelf, "links" => links,
                     "page_number" => number, "page_total" => total,
                     "description" => shelf["blurb"] || "links filed under #{shelf["title"]}")
    page
  end

  # Fills each page with cards, in order, until the next one would pass page_kb.
  # Sizes are real: the cards and the page around them are rendered and measured.
  def split_by_weight(shelf)
    limit = @site.config["page_kb"].to_f * 1024
    links = shelf["links"]
    return [links] unless limit.positive?

    sizes = links.map { |l| card_size(l) }
    empty = category_page(shelf, [], 1, 1)
    empty.render(@site.layouts, @site.site_payload)
    room = limit - empty.output.bytesize
    return [links] if sizes.sum <= room

    room -= (sizes.sum / [room, MIN_CARDS_KB * 1024].max + 3).ceil * (PAGER_LINK + shelf["url"].bytesize)
    room = [room, MIN_CARDS_KB * 1024].max
    parts = [[]]
    used = 0
    links.zip(sizes) do |link, size|
      if used + size > room && parts.last.any?
        parts << []
        used = 0
      end
      parts.last << link
      used += size
    end
    parts
  end

  def card_size(link)
    @card ||= Liquid::Template.parse("{% include link-card.html link=l %}")
    @card_sizes ||= {}.compare_by_identity
    @card_sizes[link] ||= @card.render!({ "l" => link }, registers: { site: @site, page: {} }).bytesize
  end

  def split(cell)
    cell.to_s.split(/[,;]/).map(&:strip).reject(&:empty?)
  end

  def norm(header)
    header.to_s.strip.downcase.gsub(/[\s_-]+/, " ")
  end

  # -> { "title" => [headers that feed it], ... }, [headers of the owner's own columns]
  def columns(headers)
    conf = @site.data["columns"] || {}
    names = conf["names"] || {}
    cols = FIELDS.to_h do |field|
      accepted = [field, *names[field]].map { |n| norm(n) }
      [field, accepted.filter_map { |n| headers.find { |h| norm(h) == n } }]
    end
    hidden = Array(conf["hide"]).map { |h| norm(h) }
    own = headers.uniq - cols.values.flatten
    [cols, own.reject { |h| norm(h).empty? || hidden.include?(norm(h)) }]
  end

  def read
    path = File.join(@site.source, FILE)
    table = CSV.parse(File.read(path, encoding: "bom|utf-8"), headers: true, liberal_parsing: true)
    cols, own = columns(table.headers.compact)
    raise Jekyll::Errors::FatalException, "#{FILE} needs a url column" if cols["url"].empty?

    seen = {}
    table.each_with_index.filter_map do |row, i|
      next if row.fields.all? { |v| v.to_s.strip.empty? }

      # first filled-in column wins, e.g. description, else excerpt
      link = cols.transform_values { |hs| hs.map { |h| row[h].to_s.strip }.find { |v| !v.empty? } }
      next if link["draft"].to_s.match?(/\A(true|yes|x|1)\z/i) || link["published"].to_s.match?(/\A(false|no)\z/i)

      where = "row #{i + 2} (#{link["title"] || link["url"] || "no url"})"
      host = host_of(link["url"])
      next warn("#{where} skipped: no usable http(s) url") unless host

      # { "digital-collections" => "Digital Collections", ... }
      names = split(link.delete("category"))
      names = ["unsorted"] if names.empty?
      shelves = names.uniq { |n| slug(n) }.to_h { |n| [slug(n), n] }

      key = link["url"].sub(%r{/\z}, "")
      if (first = seen[key])
        extra = shelves.keys - first["shelves"].keys - ["unsorted"]
        first["shelves"].merge!(shelves.slice(*extra))
        next warn("#{where} is a repeat of \"#{first["title"] || first["url"]}\"" +
                  (extra.any? ? "; its categories were added to that one" : ", skipped"))
      end

      link["shelves"] = shelves
      seen[key] = link
      link["host"] = host.delete_prefix("www.")
      link["tags"] = split(link["tags"]).map { |t| t.delete_prefix("#").downcase }.uniq
      link["own"] = own.map { |h| [h.strip, row[h].to_s.strip] }.reject { |_, v| v.empty? }
      link["date"] = parse_date(link["date"])
      link
    end
  end

  # Runs after the lookup, once every value that can be known is known.
  def finish(link)
    link["title"] ||= title_from(link["url"], link["host"])
    link["description"] = nil if link["description"] == link["title"] # some pages repeat it
    link["image"] = nil unless link["image"] && host_of(link["image"])

    # The small print on a card: [{ "text" => ..., "url" => ... or nil }]
    meta = []
    meta << { "text" => "by #{link["author"]}" } if link["author"]
    meta << { "text" => "originally #{pretty_date(link["published"])}" } if link["published"]
    meta << { "text" => "updated #{pretty_date(link["updated"])}" } if link["updated"]
    if link["source"]
      host = host_of(link["source"])
      meta << { "text" => "via #{host ? host.delete_prefix("www.") : link["source"]}", "url" => host && link["source"] }
    end
    link.delete("own").each do |name, value|
      host = host_of(value)
      meta << { "text" => "#{name.downcase}: #{host ? host.delete_prefix("www.") : value}", "url" => host && value }
    end
    link["meta"] = meta
  end

  # "https://x.com/posts/a-good-read.html" -> "a good read"; otherwise the domain.
  def title_from(url, host)
    last = URI.decode_www_form_component(url[%r{\Ahttps?://[^/?#]+([^?#]*)}i, 1].to_s).split("/").last.to_s
    words = last.sub(/\.\w{2,5}\z/, "").tr("-_+", " ").squeeze(" ").strip
    words.match?(/\p{L}{2,} \p{L}{2,}/) ? words : host
  rescue ArgumentError
    host
  end

  def pretty_date(text)
    return text if text.match?(/\A\D*\d{4}\D*\z/) # just a year, "c. 1890"
    parse_date(text)&.strftime("%b %-d, %Y") || text
  end

  def host_of(url)
    uri = URI.parse(url.to_s.gsub(/[^[:ascii:]]/) { |c| URI.encode_www_form_component(c) })
    uri.host if uri.is_a?(URI::HTTP)
  rescue URI::Error
    nil
  end

  def parse_date(text)
    text && Date.parse(text)
  rescue Date::Error
    nil
  end

  def slug(category)
    s = Jekyll::Utils.slugify(category, mode: "latin").to_s
    s = Jekyll::Utils.slugify(category).to_s if s.empty? # non-Latin names keep their letters
    s = "unsorted" if s.empty?
    RESERVED.include?(s) ? "#{s}-links" : s
  end

  # Categories listed in categories.yml first, in that order; the rest A to Z.
  def shelve(links)
    info = @site.data["categories"] || {}
    critters = Dir.children(File.join(@site.source, "assets/critters/gif")).map { |f| File.basename(f, ".gif") }.sort
    order = info.keys
    groups = Hash.new { |h, k| h[k] = [] }
    links.each { |l| l["shelves"].each_key { |s| groups[s] << l } }
    groups.sort_by { |s, _| [order.index(s) || order.size, s] }.map do |slug, items|
      meta = info[slug] || {}
      # Same critter every build, whatever else is in the CSV.
      critter = meta["critter"] || critters[slug.sum % critters.size]
      tags = items.flat_map { |l| l["tags"] }.tally.sort_by { |t, n| [-n, t] }.map(&:first)
      { "slug" => slug, "url" => "/#{slug}/", "title" => meta["title"] || items.first["shelves"][slug],
        "blurb" => meta["blurb"], "critter" => critter, "links" => items, "tags" => tags }
    end
  end

  # By date when the CSV has dates, otherwise the bottom rows count as newest.
  def recent(links)
    n = @site.config["recent_count"].to_i
    links.each_with_index.sort_by { |l, i| [l["date"]&.jd || 0, i] }.reverse.first(n).map(&:first)
  end
end
