import { useState } from "react";
import styles from "../styles/InfoPage.module.css";

// A ready-made message visitors can paste into their AI assistant. The
// assistant reads /llms.txt (written by scripts/prerender.js) for the facts.
const PROMPT =
  "Help me book driving lessons with Best Driving School (https://www.yourbds.com). " +
  "First read https://www.yourbds.com/llms.txt, then ask for my city, whether I'm a teen " +
  "or an adult, and when I'm free. Show me the price, and don't submit a booking or pay " +
  "until I confirm.";

export default function BookWithAI() {
  const [copied, setCopied] = useState(false);

  const copy = () =>
    navigator.clipboard?.writeText(PROMPT).then(() => setCopied(true), () => {});

  return (
    <div className={styles.cta}>
      <h2 className={styles.ctaHeading}>Book with your AI assistant</h2>
      <p className={styles.ctaSub}>
        Using ChatGPT, Claude, Gemini or another assistant? Copy this message and paste it in.
      </p>
      <p className={styles.ctaSub} style={{ userSelect: "all" }}>{PROMPT}</p>
      <button type="button" className={styles.heroBtn} onClick={copy}>
        {copied ? "Copied ✓" : "Copy message"}
      </button>
    </div>
  );
}
