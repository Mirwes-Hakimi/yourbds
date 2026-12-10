import { Link } from "react-router-dom";
import styles from "../styles/InfoPage.module.css";
import SEOHead from "../components/SEOHead";

// 404 Not Found page — shown when no route matches
export default function NotFound() {
  return (
    <div className={styles.page}>
      <SEOHead title="Page Not Found | Best Driving School" description="This page does not exist." path="/404" noindex />
      <section className={styles.hero}>
        <p className={styles.heroEyebrow}>Error 404</p>
        <h1 className={styles.heroHeading}>
          Looks Like You <span>Took a Wrong Turn</span>
        </h1>
        <p className={styles.heroSub}>
          The page you're looking for doesn't exist. Head back home and get back
          on track.
        </p>
        <Link to="/" className={styles.heroBtn}>Back to Home</Link>
      </section>
    </div>
  );
}
