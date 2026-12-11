import { Link } from "react-router-dom";
import styles from "../styles/InfoPage.module.css";
import SEOHead from "../components/SEOHead";
import { buildLocalBusinessSchema, buildBreadcrumbSchema } from "../lib/structuredData";
import { ARTICLES } from "../data/articles";

// List of all articles — shown at /articles.
export default function ArticlesPage() {
  return (
    <div className={styles.page}>
      <SEOHead
        title="Driving Articles & Tips | Best Driving School"
        description="Articles about California permits, driving lessons and the DMV road test from Best Driving School."
        path="/articles"
        structuredData={[
          buildLocalBusinessSchema(),
          buildBreadcrumbSchema([
            { name: "Home", path: "/" },
            { name: "Articles", path: "/articles" },
          ]),
        ]}
      />
      <section className={styles.hero}>
        <p className={styles.heroEyebrow}>Articles</p>
        <h1 className={styles.heroHeading}>
          Driving <span>Tips &amp; Guides</span>
        </h1>
      </section>
      <div className={styles.content}>
        <div className={styles.grid}>
          {ARTICLES.map((article) => (
            <Link key={article.slug} to={`/articles/${article.slug}`} className={styles.card}>
              <p className={styles.cardTitle}>{article.title}</p>
              <p className={styles.cardText}>{article.description}</p>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}
