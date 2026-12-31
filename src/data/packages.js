// ─────────────────────────────────────────────────────────────
// packages.js — the single source of truth for package prices.
// Used by src/pages/Packages.jsx (the full pricing page) and
// src/components/QuickBookCard.jsx (the landing-page quick-book widget),
// so a price change here shows up in both. Prices are the BASE price per
// city; the DISCOUNT below comes off at display and checkout time.
// ─────────────────────────────────────────────────────────────

// Cities we serve — used to build a flat (same price everywhere) pricing
// table for packages that don't have per-city pricing data yet.
// PRICING RULE for "standard" cities (everywhere except San Francisco, Daly
// City, the Sacramento region, and Brentwood, which have their own pricing).
// San Francisco and Sacramento County use the same rule from a $199 2-hour
// price: $199 x session count, so base prices $219 / $418 / $617.
// For standard cities:
// after the $20 promo below, the training packages must come out to an
// exact multiple of the 2-hour price — $160 × session count ($160/$320/$480
// for 2/4/6 hours) — so a 4- or 6-hour booking costs exactly what that many
// separate 2-hour sessions would. That means the BASE prices here (before
// the discount) are $180 / $340 / $500. If the $20 promo amount ever
// changes, re-derive these three numbers from $160 × session count again —
// don't leave the old base prices in place.
export const SERVED_CITIES = [
  "San Francisco", "Daly City", "Livermore", "Pleasanton", "Dublin",
  "San Ramon", "Danville", "Alamo", "Walnut Creek", "Pleasant Hill",
  "Concord", "Pittsburg", "Antioch", "Brentwood", "Oakland",
  "Hayward", "Fremont",
  "San Leandro", "Castro Valley", "Union City", "Newark", "Alameda", "Berkeley", "Emeryville", "Richmond",
  "El Cerrito", "Martinez", "Lafayette", "Orinda", "Oakley", "Corte Madera", "Vallejo", "Fairfield",
  "Sacramento", "Folsom", "Elk Grove", "Roseville", "Rancho Cordova",
  "Citrus Heights", "Rocklin",
];

const flatCities = (price) =>
  Object.fromEntries(SERVED_CITIES.map((city) => [city, price]));

// Current promo — $20 off every package, applied at checkout too (not just display)
export const DISCOUNT = 20;

// HOW THE PROMO MATH WORKS (keep these three together):
// - The numbers in the `cities` tables below are "final price + $20".
// - What the customer PAYS is always  stored price − DISCOUNT  (finalPrice).
//   This is what gets charged and saved with the booking. Do not change it
//   without meaning to change what customers pay.
// - The "Save $X" amount grows with the length of the package: $20 for each
//   2-hour session (`sessions` on the package), so 2h = $20, 4h = $40,
//   6h = $60, 8h = $80. Only the crossed-out "original" price changes to
//   match (originalPrice = final price + that saving), never the final price.
export const discountFor = (pkg) => DISCOUNT * (pkg.sessions || 1);
export const finalPrice = (storedPrice) => storedPrice - DISCOUNT;
export const originalPrice = (pkg, storedPrice) =>
  finalPrice(storedPrice) + discountFor(pkg);
// Name shown next to the discount across the site. Change it (or set it to
// "" to go back to a plain "$20 off") when the promo changes. Prices are NOT
// affected by this label, only the wording.
export const PROMO_NAME = "Winter Deals";

export const PACKAGES = [
  {
    title: "Behind The Wheel Training Package: 2 Hours",
    type: "TRAINING",
    sessions: 1,
    popular: false,
    cities: {
      "San Francisco": 219,
      "Daly City": 200,
      "Livermore": 210,
      "Pleasanton": 180,
      "Dublin": 180,
      "San Ramon": 180,
      "Danville": 180,
      "Alamo": 180,
      "Walnut Creek": 180,
      "Pleasant Hill": 180,
      "Concord": 180,
      "Pittsburg": 180,
      "Antioch": 180,
      "Brentwood": 185,
      "Oakland": 180,
      "Hayward": 180,
      "Fremont": 210,
      "San Leandro": 180,
      "Castro Valley": 180,
      "Union City": 210,
      "Newark": 210,
      "Alameda": 180,
      "Berkeley": 180,
      "Emeryville": 180,
      "Richmond": 180,
      "El Cerrito": 180,
      "Martinez": 180,
      "Lafayette": 180,
      "Orinda": 180,
      "Oakley": 180,
      "Corte Madera": 210,
      "Vallejo": 180,
      "Fairfield": 210,
      "Sacramento": 219,
      "Folsom": 219,
      "Elk Grove": 219,
      "Roseville": 210,
      "Rancho Cordova": 219,
      "Citrus Heights": 219,
      "Rocklin": 210,
    },
    features: [
      "✔️ Pick-up and drop-off included",
      "✔️ Start driving from a parking lot or quiet residential area",
      "✔️ Comprehensive explanation of primary driving rules",
    ],
  },
  {
    title: "Behind The Wheel Training Package: 4 Hours",
    type: "TRAINING",
    sessions: 2,
    popular: false,
    cities: {
      "San Francisco": 418,
      "Daly City": 380,
      "Livermore": 390,
      "Pleasanton": 340,
      "Dublin": 340,
      "San Ramon": 340,
      "Danville": 340,
      "Alamo": 340,
      "Walnut Creek": 340,
      "Pleasant Hill": 340,
      "Concord": 340,
      "Pittsburg": 340,
      "Antioch": 340,
      "Brentwood": 365,
      "Oakland": 340,
      "Hayward": 340,
      "Fremont": 390,
      "San Leandro": 340,
      "Castro Valley": 340,
      "Union City": 400,
      "Newark": 400,
      "Alameda": 340,
      "Berkeley": 340,
      "Emeryville": 340,
      "Richmond": 340,
      "El Cerrito": 340,
      "Martinez": 340,
      "Lafayette": 340,
      "Orinda": 340,
      "Oakley": 340,
      "Corte Madera": 390,
      "Vallejo": 340,
      "Fairfield": 390,
      "Sacramento": 418,
      "Folsom": 418,
      "Elk Grove": 418,
      "Roseville": 390,
      "Rancho Cordova": 418,
      "Citrus Heights": 418,
      "Rocklin": 390,
    },
    features: [
      "✔️ Split into two sessions on different days",
      "✔️ Pick-up and drop-off included",
      "✔️ Start driving from a parking lot or quiet residential area",
      "✔️ Comprehensive explanation of primary driving rules",
      "✔️ Practice stop signs, lane changing, traffic lights, and more",
    ],
  },
  {
    title: "Behind The Wheel Training Package: 6 Hours",
    type: "TRAINING",
    sessions: 3,
    popular: true,
    cities: {
      "San Francisco": 617,
      "Daly City": 550,
      "Livermore": 590,
      "Pleasanton": 500,
      "Dublin": 500,
      "San Ramon": 500,
      "Danville": 500,
      "Alamo": 500,
      "Walnut Creek": 500,
      "Pleasant Hill": 500,
      "Concord": 500,
      "Pittsburg": 500,
      "Antioch": 500,
      "Brentwood": 545,
      "Oakland": 500,
      "Hayward": 500,
      "Fremont": 590,
      "San Leandro": 500,
      "Castro Valley": 500,
      "Union City": 590,
      "Newark": 590,
      "Alameda": 500,
      "Berkeley": 500,
      "Emeryville": 500,
      "Richmond": 500,
      "El Cerrito": 500,
      "Martinez": 500,
      "Lafayette": 500,
      "Orinda": 500,
      "Oakley": 500,
      "Corte Madera": 590,
      "Vallejo": 500,
      "Fairfield": 590,
      "Sacramento": 617,
      "Folsom": 617,
      "Elk Grove": 617,
      "Roseville": 590,
      "Rancho Cordova": 617,
      "Citrus Heights": 617,
      "Rocklin": 590,
    },
    features: [
      "✔️ Split into three sessions on different days",
      "✔️ Pick-up and drop-off included",
      "✔️ Comprehensive explanation of primary driving rules",
      "✔️ Start driving from a parking lot or quiet residential area",
      "✔️ Practice stop signs, lane changing, traffic lights, and more",
      "✔️ 15-minute freeway practice",
      "✔️ DMV-required certificate for teens",
    ],
  },
  {
    title: "DMV Behind-The-Wheel Road Test (2 Hours)",
    type: "DMV",
    sessions: 1,
    popular: false,
    cities: {
      "San Francisco": 300,
      "Daly City": 300,
      "Livermore": 300,
      "Pleasanton": 250,
      "Dublin": 250,
      "San Ramon": 250,
      "Danville": 250,
      "Alamo": 250,
      "Walnut Creek": 250,
      "Pleasant Hill": 250,
      "Concord": 250,
      "Pittsburg": 250,
      "Antioch": 250,
      "Brentwood": 250,
      "Oakland": 250,
      "Hayward": 250,
      "Fremont": 300,
      "San Leandro": 250,
      "Castro Valley": 250,
      "Union City": 250,
      "Newark": 250,
      "Alameda": 250,
      "Berkeley": 250,
      "Emeryville": 250,
      "Richmond": 250,
      "El Cerrito": 250,
      "Martinez": 250,
      "Lafayette": 250,
      "Orinda": 250,
      "Oakley": 250,
      "Corte Madera": 300,
      "Vallejo": 250,
      "Fairfield": 300,
      "Sacramento": 300,
      "Folsom": 300,
      "Elk Grove": 300,
      "Roseville": 300,
      "Rancho Cordova": 300,
      "Citrus Heights": 300,
      "Rocklin": 300,
    },
    features: [
      "✔️ 50-minute warm-up practice before DMV test",
      "✔️ DMV road test included",
      "✔️ Certified instructor guidance",
      "✔️ DMV-approved vehicle provided",
      "✔️ Pick-up and drop-off included",
    ],
  },
  {
    title: "Mock Test (2 Hours)",
    type: "MOCK TEST",
    sessions: 1,
    popular: false,
    cities: flatCities(210),
    features: [
      "✔️ Simulated DMV road test conditions",
      "✔️ Detailed feedback after your mock test",
      "✔️ Certified instructor guidance",
      "✔️ Pick-up and drop-off included",
    ],
  },
  {
    title: "Behind The Wheel Training Package: 8 Hours",
    type: "TRAINING",
    sessions: 4,
    popular: false,
    // Filled in below: 4x that city's 2-hour price after the promo.
    cities: {},
    features: [
      "✔️ Split into four sessions on different days",
      "✔️ Pick-up and drop-off included",
      "✔️ Comprehensive explanation of primary driving rules",
      "✔️ Practice stop signs, lane changing, traffic lights, and more",
      "✔️ Extended freeway and highway practice",
      "✔️ DMV-required certificate for teens",
    ],
  },
  {
    title: "3-Hour Combo Package",
    type: "COMBO",
    sessions: 1,
    popular: false,
    sessionDurationMinutes: 180,
    // Filled in below from that city's DMV package.
    cities: {},
    features: [
      "✔️ 2 hours of warm-up practice before your test",
      "✔️ DMV road test included",
      "✔️ Certified instructor guidance",
      "✔️ DMV-approved vehicle provided",
      "✔️ Pick-up and drop-off included",
    ],
  },
];

// 8-hour: same hourly rate as the city's 2-hour package, so a far-away city
// like Sacramento ($95/hr) is never sold at the cheaper standard-city rate.
const twoHourCities = PACKAGES.find((p) => p.sessions === 1 && p.type === "TRAINING").cities;
PACKAGES.find((p) => p.sessions === 4).cities = Object.fromEntries(
  SERVED_CITIES.map((city) => [city, finalPrice(twoHourCities[city]) * 4 + DISCOUNT])
);

// Combo = DMV package + one extra hour: $80, or $99 (half the $199 2-hour
// price) in San Francisco and Sacramento County.
const HIGHER_HOUR_CITIES = [
  "San Francisco", "Sacramento", "Folsom", "Elk Grove", "Rancho Cordova", "Citrus Heights",
];
const dmvCities = PACKAGES.find((p) => p.type === "DMV").cities;
PACKAGES.find((p) => p.type === "COMBO").cities = Object.fromEntries(
  SERVED_CITIES.map((city) => [
    city,
    dmvCities[city] + (HIGHER_HOUR_CITIES.includes(city) ? 99 : 80),
  ])
);
