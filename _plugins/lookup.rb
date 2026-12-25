require "json"
require "fileutils"
require_relative "linkmeta"

# Fills in blank cells from the linked page itself, with the same code that
# makes glosse.me's link cards (linkmeta.rb). What you type in the CSV always
# wins. Results are remembered in .jekyll-cache/links/ (the deploy workflow keeps
# that folder between builds), so each link is only fetched about once a month.
class LinkLookup
  KEEP    = 30 * 86_400 # refresh a found page after this long
  RETRY   = 3 * 86_400  # try a page that failed again after this long
  FIELDS  = { "title" => "title", "description" => "description", "image" => "image", "author" => "artist" }.freeze
  # Titles of block pages and errors that sites serve as if they were normal pages.
  JUNK = /\A(just a moment|attention required|access denied|rate limit|too many requests|are you a robot|robot check|security check|verify(ing)? you|please wait|page not found|not found|404|403|error\b)/i

  def initialize(site)
    @site = site
    @want = Array(site.config.dig("lookup", "fill")) & FIELDS.keys
    @seconds = (site.config.dig("lookup", "max_seconds") || 240).to_i
    @file = File.join(site.source, ".jekyll-cache", "links", "lookup.json")
  end

  def fill(links)
    return if @want.empty?

    cache = load
    needy = links.select { |l| @want.any? { |f| l[f].nil? } }
    fetch(needy.map { |l| l["url"] }.uniq.reject { |u| fresh?(cache[u]) }, cache)
    needy.each do |l|
      found = cache.dig(l["url"], "meta") or next
      @want.each { |f| l[f] ||= found[f] }
    end
  end

  private

  def load
    JSON.parse(File.read(@file))
  rescue SystemCallError, JSON::ParserError
    {}
  end

  def fresh?(entry)
    entry && Time.now.to_i - entry["t"] < (entry["meta"] ? KEEP : RETRY)
  end

  def fetch(urls, cache)
    return if urls.empty? || Glosse::Web.offline?

    Jekyll.logger.info "links:", "looking up #{urls.size} pages"
    stop = Process.clock_gettime(Process::CLOCK_MONOTONIC) + @seconds
    found = Glosse::Web.pmap(urls, threads: 12) do |url|
      next :later if Process.clock_gettime(Process::CLOCK_MONOTONIC) > stop
      look(url)
    end
    urls.zip(found) do |url, meta|
      next if meta == :later
      # A page that stops answering keeps what was found last time.
      cache[url] = { "t" => Time.now.to_i, "meta" => meta } if meta || !cache.dig(url, "meta")
    end
    FileUtils.mkdir_p(File.dirname(@file))
    File.write(@file, JSON.generate(cache))
    later = found.count(:later)
    Jekyll.logger.info "links:", "found #{found.count { |m| m.is_a?(Hash) }}, no answer from #{found.count(nil)}" +
                                 (later.positive? ? ", #{later} left for the next build" : "")
  end

  def look(url)
    meta = Glosse::LinkMeta.fetch(@site, url)
    return nil if meta.nil? || meta["title"].to_s.strip.empty? || meta["title"].match?(JUNK)
    FIELDS.transform_values { |k| meta[k] }.compact
  ensure
    FileUtils.rm_f(Glosse::Web.cache_file(@site, url)) # the whole page; only the few fields above are kept
  end
end
