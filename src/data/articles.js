// Articles shown at /articles. To post one, add a .md file to
// src/content/articles/ and push — see HOW-TO-POST-ARTICLES.md.
const files = import.meta.glob("../content/articles/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
});

// File format: "title:", "description:", "date:" lines, a blank line, the text.
function parse(path, raw) {
  const text = raw.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").trim();
  const split = text.indexOf("\n\n");
  const fields = Object.fromEntries(
    text.slice(0, split).split("\n").map((line) => {
      const colon = line.indexOf(":");
      return [line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim()];
    })
  );
  const slug = path.split("/").pop().replace(/\.md$/, "");
  // Fail the build loudly instead of publishing a broken page.
  for (const key of ["title", "description", "date"]) {
    if (!fields[key]) throw new Error(`Article "${slug}" is missing the "${key}:" line`);
  }
  const blocks = text.slice(split).trim().split(/\n{2,}/);
  return { ...fields, slug, blocks };
}

export const ARTICLES = Object.entries(files)
  .map(([path, raw]) => parse(path, raw))
  .sort((a, b) => b.date.localeCompare(a.date));
