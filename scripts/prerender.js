// Runs after `vite build`. Writes a real HTML file for every URL in
// public/sitemap.xml, so search engines and AI crawlers that don't run
// JavaScript get the same text, links and structured data visitors see.
//
// Also writes:
//   404.html - served with a real "not found" status for unknown addresses
//   app.html - empty shell for the account/booking pages (see vercel.json)
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
const SITE_URL = "https://www.yourbds.com";

const { render, buildLlmsText, ARTICLES } = await import(pathToFileURL(path.join(root, "dist-ssr", "entry-server.js")));
const template = await readFile(path.join(dist, "index.html"), "utf8");
const sitemap = await readFile(path.join(root, "public", "sitemap.xml"), "utf8");
// Articles add themselves: no need to edit the sitemap by hand.
const articleRoutes = ARTICLES.map((a) => `/articles/${a.slug}`);
const routes = [
  ...[...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname),
  ...articleRoutes,
];

const ROOT_BLOCK = /<!--app-start-->[\s\S]*<!--app-end-->/;
if (!ROOT_BLOCK.test(template)) throw new Error("index.html is missing the app-start/app-end markers");

const esc = (s) =>
  String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// Sets the content/href of a tag already in index.html, or adds the tag.
function setTag(html, pattern, tag) {
  return pattern.test(html) ? html.replace(pattern, () => tag) : html.replace("</head>", () => `  ${tag}\n  </head>`);
}

function applyHead(html, { title, description, path: pagePath, structuredData, noindex }) {
  const meta = (attr, key, content) => {
    html = setTag(html, new RegExp(`<meta\\s+${attr}="${key}"[^>]*>`), `<meta ${attr}="${key}" content="${esc(content)}" />`);
  };
  html = html.replace(/<title>[\s\S]*?<\/title>/, () => `<title>${esc(title)}</title>`);
  meta("name", "description", description);
  meta("name", "robots", noindex ? "noindex, nofollow" : "index, follow");
  meta("property", "og:title", title);
  meta("property", "og:description", description);
  meta("name", "twitter:title", title);
  meta("name", "twitter:description", description);
  if (!noindex) {
    const url = `${SITE_URL}${pagePath}`;
    meta("property", "og:url", url);
    html = setTag(html, /<link\s+rel="canonical"[^>]*>/, `<link rel="canonical" href="${esc(url)}" />`);
  }
  const scripts = [structuredData ?? []].flat()
    .map((s) => `  <script type="application/ld+json" data-seo-jsonld="true">${JSON.stringify(s).replace(/</g, "\\u003c")}</script>\n`)
    .join("");
  return html.replace("</head>", () => `${scripts}  </head>`);
}

// Entrance animations start invisible; without JavaScript they would stay so.
const showAnimated = (html) =>
  html.replace(/ style="([^"]*)"/g, (whole, style) => (/(^|;)opacity:0(;|$)/.test(style) ? "" : whole));

async function write(file, html) {
  const target = path.join(dist, file);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, html);
}

async function page(url) {
  const { html, head } = await render(url);
  if (!head) throw new Error(`${url} rendered without <SEOHead>`);
  const body = showAnimated(html);
  return applyHead(template, head).replace(ROOT_BLOCK, () => body);
}

for (const route of routes) {
  const html = await page(route);
  if (route !== "/" && /<meta name="robots" content="noindex/.test(html)) {
    throw new Error(`${route} is in the sitemap but renders as not indexable (typo in the URL?)`);
  }
  await write(route === "/" ? "index.html" : `${route.slice(1)}.html`, html);
}
await write("404.html", await page("/this-page-does-not-exist"));
await write("app.html", template.replace(/<meta\s+name="robots"[^>]*>/, '<meta name="robots" content="noindex, nofollow" />'));
await write("llms.txt", buildLlmsText());
const articleUrls = ARTICLES.map(
  (a) => `  <url>\n    <loc>${SITE_URL}/articles/${a.slug}</loc>\n    <lastmod>${a.date}</lastmod>\n  </url>\n`
).join("");
await write("sitemap.xml", sitemap.replace("</urlset>", () => `${articleUrls}</urlset>`));
await rm(path.join(root, "dist-ssr"), { recursive: true, force: true });

console.log(`Pre-built ${routes.length} pages, plus 404.html and app.html`);
process.exit(0);
