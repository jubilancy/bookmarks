require "csv"
require "date"
require "uri"

# Turns links.csv into the site. Every distinct value in the category
# column becomes a page: "Digital Collections" -> /digital-collections/.
# Rows that can't be used are skipped with a warning naming the row, so one bad
# line never breaks the build.
#
# Also fills in, for the templates:
#   site.data.shelves         the categories, each with its links
#   site.data.recent          the newest links
#   site.data.terminal_lists  what `ls <category>` prints in the ~ terminal
class LinkShelves < Jekyll::Generator
  safe true
  priority :high

  FILE = "links.csv".freeze
  # Accepted header names, so exports from other apps work without renaming.
  COLUMNS = {
    "title"       => %w[title name],
    "url"         => %w[url link href],
    "category"    => %w[category folder collection],
    "description" => %w[description desc excerpt],
    "note"        => %w[note notes comment],
    "tags"        => %w[tags tag],
    "date"        => %w[date added created],
  }.freeze
  RESERVED = %w[assets].freeze # folders the site already uses

  def generate(site)
    @site = site
    links = read
    shelves = shelve(links)
    site.data["shelves"] = shelves
    site.data["link_total"] = links.size
    site.data["recent"] = recent(links)
    site.data["terminal_lists"] = shelves.to_h { |s| [s["slug"], s["links"].map { |l| l.slice("title", "url") }] }

    shelves.each do |shelf|
      page = Jekyll::PageWithoutAFile.new(site, site.source, shelf["slug"], "index.html")
      page.data.merge!("layout" => "category", "title" => shelf["title"], "shelf" => shelf,
                       "description" => shelf["blurb"] || "links filed under #{shelf["title"]}")
      site.pages << page
    end
    Jekyll.logger.info "links:", "#{links.size} links in #{shelves.size} categories"
  end

  private

  def warn(msg)
    Jekyll.logger.warn "links:", msg
    nil # so `next warn(...)` drops the row
  end

  def read
    path = File.join(@site.source, FILE)
    table = CSV.parse(File.read(path, encoding: "bom|utf-8"), headers: true, liberal_parsing: true)
    headers = table.headers.compact
    cols = COLUMNS.transform_values do |names|
      names.filter_map { |n| headers.find { |h| h.strip.downcase == n } }
    end
    %w[url category].each do |need|
      raise Jekyll::Errors::FatalException, "#{FILE} needs a #{need} column" if cols[need].empty?
    end

    seen = {}
    table.each_with_index.filter_map do |row, i|
      # first filled-in column wins, e.g. description, else excerpt
      link = cols.transform_values { |hs| hs.map { |h| row[h].to_s.strip }.find { |v| !v.empty? } }
      next if link.values.none?

      where = "row #{i + 2} (#{link["title"] || link["url"]})"
      host = host_of(link["url"])
      next warn("#{where} skipped: no usable http(s) url") unless host

      link["category"] ||= "unsorted"
      link["slug"] = slug(link["category"])
      key = [link["slug"], link["url"].sub(%r{/\z}, "")]
      next warn("#{where} skipped: already listed on row #{seen[key]}") if seen[key]

      seen[key] = i + 2
      link["host"] = host.delete_prefix("www.")
      link["title"] ||= link["host"]
      link["tags"] = link["tags"].to_s.split(/[,;]/).map { |t| t.strip.delete_prefix("#").downcase }.reject(&:empty?).uniq
      link["date"] = parse_date(link["date"])
      link
    end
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
    groups = links.group_by { |l| l["slug"] }.sort_by { |s, _| [order.index(s) || order.size, s] }
    groups.map do |slug, items|
      meta = info[slug] || {}
      # Same critter every build, whatever else is in the CSV.
      critter = meta["critter"] || critters[slug.sum % critters.size]
      tags = items.flat_map { |l| l["tags"] }.tally.sort_by { |t, n| [-n, t] }.map(&:first)
      { "slug" => slug, "url" => "/#{slug}/", "title" => meta["title"] || items.first["category"],
        "blurb" => meta["blurb"], "critter" => critter, "links" => items, "tags" => tags }
    end
  end

  # By date when the CSV has dates, otherwise the bottom rows count as newest.
  def recent(links)
    n = @site.config["recent_count"].to_i
    links.each_with_index.sort_by { |l, i| [l["date"]&.jd || 0, i] }.reverse.first(n).map(&:first)
  end
end
