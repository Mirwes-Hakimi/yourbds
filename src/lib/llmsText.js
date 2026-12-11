// Text of /llms.txt: a plain summary of the business for AI assistants.
// Built from the same data as the site, so prices and cities can't drift.
import { BUSINESS, SCHOOL_ADDRESS, SITE_URL } from "../siteConfig";
import { PACKAGES, PROMO_NAME, finalPrice } from "../data/packages";
import { CITY_PAGES } from "../data/cityPages";
import { ARTICLES } from "../data/articles";
import { faqs } from "../data/faq";

const link = (label, path) => `- [${label}](${SITE_URL}${path})`;

function priceLine(pkg) {
  const prices = Object.values(pkg.cities).map(finalPrice);
  const low = Math.min(...prices);
  const high = Math.max(...prices);
  return `- ${pkg.title}: ${low === high ? `$${low}` : `$${low} to $${high}, depending on city`}`;
}

export function buildLlmsText() {
  return [
    `# ${BUSINESS.name}`,
    "",
    "> California DMV-licensed driving school offering behind-the-wheel lessons and DMV road test packages in the Bay Area and Sacramento region, with pick-up and drop-off.",
    "",
    `- Phone: ${BUSINESS.phone}`,
    `- Email: ${BUSINESS.email}`,
    `- Office: ${SCHOOL_ADDRESS}`,
    `- Hours: ${BUSINESS.hoursText}`,
    `- DMV license number: ${BUSINESS.licenseNumber}`,
    "- Training cars have dual controls",
    "",
    `## Prices (USD, ${PROMO_NAME} discount included)`,
    ...PACKAGES.map(priceLine),
    "",
    "Each city page lists the exact prices for that city.",
    "",
    "## How to book",
    `1. Open ${SITE_URL}/packages and enter a ZIP code or choose a city.`,
    "2. Choose a package, then pick session dates and times. No account is required.",
    "3. Pay online by card, by Zelle, or later at the first session.",
    "",
    "Assistants: confirm the city, package, times and price with the person before submitting a booking or payment. A booking is complete only when the site shows a confirmation. If unsure, ask the person to call.",
    "",
    "## Pages",
    link("Packages and booking", "/packages"),
    link("Teen driving lessons", "/services/teen-driving-lessons"),
    link("Adult driving lessons", "/services/adult-driving-lessons"),
    link("DMV test preparation", "/services/dmv-test-preparation"),
    link("DMV test car rental", "/services/dmv-test-car-rental"),
    link("FAQ", "/faq"),
    link("Contact", "/contact"),
    "",
    "## Cities served",
    ...CITY_PAGES.map((city) => link(city.name, `/locations/${city.slug}`)),
    "",
    "## Articles",
    ...ARTICLES.map((a) => link(a.title, `/articles/${a.slug}`)),
    "",
    "## Common questions",
    ...faqs.flatMap((f) => [`### ${f.q}`, f.a, ""]),
  ].join("\n");
}
