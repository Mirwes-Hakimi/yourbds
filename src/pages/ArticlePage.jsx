import { Link, useParams } from "react-router-dom";
import styles from "../styles/InfoPage.module.css";
import SEOHead from "../components/SEOHead";
import { buildLocalBusinessSchema, buildBreadcrumbSchema } from "../lib/structuredData";
import { ARTICLES } from "../data/articles";
import { BUSINESS, SITE_URL } from "../siteConfig";
import NotFound from "./NotFound";

// Turns [text](address) into links; everything else stays plain text.
function withLinks(text) {
  return text.split(/(\[[^\]]+\]\([^)\s]+\))/).map((part, i) => {
    const link = part.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
    if (!link) return part;
    const [, label, to] = link;
    return to.startsWith("/") ? (
      <Link key={i} to={to}>{label}</Link>
    ) : (
      <a key={i} href={to} target="_blank" rel="noopener noreferrer">{label}</a>
    );
  });
}

// "## " is a heading, lines starting "- " are a list, anything else a paragraph.
function Block({ text }) {
  if (text.startsWith("## ")) {
    return <h2 className={styles.sectionHeading}>{text.slice(3)}</h2>;
  }
  if (text.startsWith("- ")) {
    return (
      <ul className={styles.cardText} style={{ marginBottom: "1rem", paddingLeft: "1.25rem" }}>
        {text.split("\n").map((line) => (
          <li key={line}>{withLinks(line.replace(/^- /, ""))}</li>
        ))}
      </ul>
    );
  }
  return <p className={styles.cardText} style={{ marginBottom: "1rem" }}>{withLinks(text)}</p>;
}

// One article — shown at /articles/:slug.
export default function ArticlePage() {
  const { slug } = useParams();
  const article = ARTICLES.find((a) => a.slug === slug);
  if (!article) return <NotFound />;

  const path = `/articles/${article.slug}`;
  const publisher = { "@type": "Organization", name: BUSINESS.name, url: SITE_URL };

  return (
    <div className={styles.page}>
      <SEOHead
        title={`${article.title} | Best Driving School`}
        description={article.description}
        path={path}
        structuredData={[
          buildLocalBusinessSchema(),
          {
            "@context": "https://schema.org",
            "@type": "Article",
            headline: article.title,
            description: article.description,
            datePublished: article.date,
            mainEntityOfPage: `${SITE_URL}${path}`,
            author: publisher,
            publisher,
          },
          buildBreadcrumbSchema([
            { name: "Home", path: "/" },
            { name: "Articles", path: "/articles" },
            { name: article.title, path },
          ]),
        ]}
      />
      <section className={styles.hero}>
        <p className={styles.heroEyebrow}>{article.date}</p>
        <h1 className={styles.heroHeading}>{article.title}</h1>
      </section>
      <div className={styles.content}>
        {article.blocks.map((text) => (
          <Block key={text} text={text} />
        ))}
        <div className={styles.cta}>
          <p className={styles.ctaHeading}>Ready to start driving?</p>
          <Link to="/packages" className={styles.heroBtn}>View Packages &amp; Pricing</Link>
        </div>
      </div>
    </div>
  );
}
