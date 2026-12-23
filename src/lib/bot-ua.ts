// Bots and tools that name themselves. Used by the bot score, the collector and the
// door in middleware.ts. In its own file because middleware can't load the database code.
export const BOT_UA = /(bot\b|bot\/|bot;|crawl|spider|slurp|headless|lighthouse|pingdom|uptime|preview|facebookexternalhit|bingpreview|python|curl|wget|httpclient|phantom|selenium|puppeteer|playwright|lightpanda|googleother|google-inspectiontool|amzn-user|bytespider|gptbot|chatgpt|oai-searchbot|claude-|claudebot|anthropic|perplexity|ccbot|petalbot|semrush|ahrefs|mj12|dataforseo|yandex|baiduspider|sogou|duckassist|go-http-client|okhttp|axios|node-fetch|undici|scrapy|java\/|libwww|httpx|aiohttp|apache-http|postman|insomnia|cypress|zgrab|masscan|nuclei|censys|shodan|screaming frog|sitebulb|sitecheck|monitor|checkly|datadog|newrelic|statuscake|gtmetrix|pagespeed|webpagetest)/i;

/** The storefront addresses: the tracking script, the recorder and what they send. */
export const STORE_PATHS = new Set(["/sv/l.js", "/sv/e", "/sv/r.js", "/sv/re", "/p.js", "/rec.js", "/api/collect", "/api/rec"]);

/**
 * True when a storefront request comes from a bot that says it is one, so it is answered with nothing
 * before any work or database write. On 2026-12-23 one such browser ("Lightpanda") opened 380,000 visits
 * in a day, which took the server down 13 times and dropped real shoppers' tracking each time.
 * Requests that came through the store's Cloudflare route (they carry x-sa-country) get the script as
 * usual: the route keeps one copy for everyone, so an empty answer to a bot would reach shoppers.
 */
export function turnAway(path: string, ua: string | null, viaStore: boolean): "script" | "send" | null {
  if (!STORE_PATHS.has(path) || !ua || !BOT_UA.test(ua)) return null;
  if (!path.endsWith(".js")) return "send";
  return viaStore ? null : "script";
}
