import { readFileSync, writeFileSync, mkdirSync } from "fs";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");

const routes = [
  "/",
  "/assessment",
  "/solutions",
  "/about",
  "/book",
  "/one-on-one",
  "/team-training",
  "/workshops",
  "/workshops/booked",
  "/workshops/start",
  "/workshops/beyond-chat",
  "/workshops/systems",
  "/quick-wins",
  "/resources",
  "/claude-and-coffee",
  "/reviews",
  "/styles",
  "/privacy",
  "/terms",
];

async function prerender() {
  const rawTemplate = readFileSync(
    resolve(root, "dist/public/index.html"),
    "utf-8"
  );

  // Strip helmet-managed default meta tags from the template so per-page
  // values from react-helmet-async don't end up as duplicates (crawlers
  // typically honor the first occurrence). Preserves charset, viewport,
  // and google-site-verification.
  const template = rawTemplate
    .replace(/[\t ]*<meta\s+name="description"[^>]*\/?>\n?/gi, "")
    .replace(/[\t ]*<meta\s+name="keywords"[^>]*\/?>\n?/gi, "")
    .replace(/[\t ]*<meta\s+name="robots"[^>]*\/?>\n?/gi, "")
    .replace(/[\t ]*<meta\s+name="title"[^>]*\/?>\n?/gi, "")
    .replace(/[\t ]*<meta\s+property="og:[^"]*"[^>]*\/?>\n?/gi, "")
    .replace(/[\t ]*<meta\s+property="twitter:[^"]*"[^>]*\/?>\n?/gi, "")
    .replace(/[\t ]*<meta\s+name="twitter:[^"]*"[^>]*\/?>\n?/gi, "");

  const { render } = await import(
    resolve(root, "dist/server/entry-server.js")
  );

  const indexable = [];
  // Title and meta description per route, for llms.txt (built from what each
  // page already says, so it cannot drift from the site).
  const summaries = new Map();

  // Routes that vercel.json redirects never serve their prerendered page, so
  // they stay out of the sitemap (a redirecting sitemap URL is a Search
  // Console error). Lifting the redirect puts the route back automatically.
  const redirected = new Set(
    JSON.parse(readFileSync(resolve(root, "vercel.json"), "utf-8"))
      .redirects?.map((r) => r.source) ?? []
  );

  for (const route of routes) {
    const { html, helmet } = render(route);
    let page = template;

    // Inject rendered HTML into the root div
    page = page.replace(
      '<div id="root"></div>',
      `<div id="root">${html}</div>`
    );

    // Inject Helmet head tags (per-page title, meta, link, script)
    if (helmet) {
      if (helmet.title) {
        page = page.replace(/<title>[^<]*<\/title>/, helmet.title.toString());
      }

      const metaStr = helmet.meta?.toString() ?? "";
      const canonical = (helmet.link?.toString() ?? "").match(/rel="canonical" href="([^"]+)"/)?.[1] ?? "";
      const selfCanonical = canonical.replace(/\/$/, "") === `https://unpaste.ai${route}`.replace(/\/$/, "");
      if (!/name="robots" content="noindex/.test(metaStr) && selfCanonical && !redirected.has(route)) indexable.push(route);
      summaries.set(route, {
        title: helmet.title?.toString().match(/>([^<]*)</)?.[1] ?? "",
        description: metaStr.match(/name="description" content="([^"]*)"/)?.[1] ?? "",
      });
      if (metaStr) {
        page = page.replace("</head>", `  ${metaStr}\n</head>`);
      }

      const linkStr = helmet.link?.toString() ?? "";
      if (linkStr) {
        page = page.replace("</head>", `  ${linkStr}\n</head>`);
      }

      const scriptStr = helmet.script?.toString() ?? "";
      if (scriptStr) {
        page = page.replace("</head>", `  ${scriptStr}\n</head>`);
      }
    }

    // Write to correct path (e.g., /solutions → dist/public/solutions/index.html)
    const filePath =
      route === "/"
        ? resolve(root, "dist/public/index.html")
        : resolve(root, `dist/public${route}/index.html`);

    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, page);
    console.log(
      `  Prerendered: ${route} → ${filePath.replace(root + "/", "")}`
    );
  }

  // sitemap.xml lists only indexable routes (robots.txt points at it).
  const urls = indexable
    .map((r) => `  <url><loc>https://unpaste.ai${r === "/" ? "/" : r}</loc></url>`)
    .join("\n");
  writeFileSync(
    resolve(root, "dist/public/sitemap.xml"),
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`
  );
  console.log(`  sitemap.xml: ${indexable.length} indexable routes`);

  // llms.txt (llmstxt.org format): the same indexable routes, each with its
  // own title and meta description. Site suffixes are dropped from titles and
  // dashes become plain punctuation.
  const decode = (s) =>
    s.replace(/&amp;/g, "&").replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"');
  const cleanTitle = (t) =>
    decode(t)
      .replace(/^unpaste\.ai \| /i, "")
      .replace(/ \| unpaste\.ai$/i, "")
      .replace(/ [—–] Unpaste$/, "")
      .replace(/ [—–] /g, ": ");
  const cleanDesc = (d) => decode(d).replace(/ [—–] /g, ", ");
  const home = summaries.get("/");
  const lines = indexable.map((r) => {
    const { title, description } = summaries.get(r);
    const url = `https://unpaste.ai${r === "/" ? "/" : r}`;
    return `- [${cleanTitle(title)}](${url})${description ? `: ${cleanDesc(description)}` : ""}`;
  });
  writeFileSync(
    resolve(root, "dist/public/llms.txt"),
    `# Unpaste\n\n> ${cleanDesc(home.description)}\n\n## Pages\n\n${lines.join("\n")}\n`
  );
  console.log(`  llms.txt: ${indexable.length} pages`);

  console.log(`\n✓ Prerendered ${routes.length} routes`);
}

prerender().catch((err) => {
  console.error("Prerender failed:", err);
  process.exit(1);
});
