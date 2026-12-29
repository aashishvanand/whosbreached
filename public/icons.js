// Drawn for entries without a logo: an icon for the kind of organisation. The feed's sector tells it, or else the name.
// When neither does, it is the office building.
export const ICONS = {
  health: "M4 4h16v16H4zM12 8v8M8 12h8",
  education: "M2 9l10-5 10 5-10 5zM6 11.5V16c3 3 9 3 12 0v-4.5M22 9v6",
  government: "M3 9l9-6 9 6zM5 9v9M10 9v9M14 9v9M19 9v9M3 21h18M4 18h16",
  finance: "M3 6h18v12H3zM3 10h18M6 15h4",
  transport: "M2 6h12v10H2zM14 10h4l4 3v3h-8M4.5 18a2 2 0 1 0 4 0 2 2 0 1 0-4 0M15.5 18a2 2 0 1 0 4 0 2 2 0 1 0-4 0",
  energy: "M13 2L5 14h6l-1 8 9-12h-7z",
  shop: "M5 8h14l1 13H4zM8.5 10V7a3.5 3.5 0 0 1 7 0v3",
  tech: "M3 4h18v12H3zM8 20h8M12 16v4",
  factory: "M3 21V10l6 4v-4l6 4V4h5v17zM8 17h1M12 17h1M16 17h1",
  building: "M3 21h18M8 21V3M8 3L4 8h16L8 3M17 8v6M15 14h4v3h-4z",
  arts: "M9 18V5l11-2v13M3.5 18a2.75 2.75 0 1 0 5.5 0 2.75 2.75 0 1 0-5.5 0M14.5 16a2.75 2.75 0 1 0 5.5 0 2.75 2.75 0 1 0-5.5 0",
  food: "M7 3v18M4 3v5a3 3 0 0 0 6 0V3M17 21V3c-3 1-4 5-4 9h4",
  home: "M3 11l9-8 9 8M5 9.5V21h14V9.5M10 21v-6h4v6",
  work: "M3 8h18v12H3zM9 8V4h6v4M3 13h18",
  office: "M5 21V3h14v18M3 21h18M9 7h2M13 7h2M9 11h2M13 11h2M10 21v-5h4v5",
};

/** The feed's sectors that say something. "unknown" and "other-services" are left to the name. */
export const SECTORS = {
  healthcare: "health", education: "education", "public-administration": "government", finance: "finance", transportation: "transport",
  utilities: "energy", mining: "energy", retail: "shop", wholesale: "shop", information: "tech", manufacturing: "factory", construction: "building",
  "arts-entertainment": "arts", "accommodation-food": "food", "real-estate": "home", "professional-services": "work", "administrative-services": "work",
};

// Accents are taken off first. The first that fits wins, so "University Hospital" is health and "Blood Bank" isn't a bank.
const KINDS = [
  ["health", /\b(hospitals?|hopital|hospitalier|clinics?|clinique|clinica|medical|medicine|health(care)?|sante|salud|saude|cancer|oncology|radiology|radiation|imaging|dental|dentistry|orthopa?edics?|urology|cardiology|dermatology|pediatrics?|surgery|surgical|physicians?|pharmac(y|ie|ies)|pharma|biopharma|blood|hospice|nursing|chiropractic|vascular|eye care|chu)\b/],
  ["education", /\b(universit(y|ies|e|a|at|eit)|universida(d|de)|college|schools?|ecole|escuela|escola|lycee|academy|academie|education|institute of technology|examinations?)\b/],
  ["finance", /\b(banks?|banque|banco|banka|bancorp|credit union|insurance|assurances?|seguros|mutual|financial|finance|securities|investments?|wealth|bourse|payments?)\b/],
  ["government", /\b(ministry|ministere|ministerio|ministerstwo|government|gobierno|governo|gouvernement|(city|town|county|state|village|municipality|commonwealth) of|county|municipal(ity)?|mairie|ville de|ayuntamiento|prefecture|department of|direction generale|direccion de|police|army|ejercito|navy|armed forces|federal|court|parliament|senate|embassy|communaute de communes|registro civil)\b/],
  ["transport", /\b(airlines?|airways|airports?|aeroport|port of|rail(ways?|road)?|transit|transport(s|ation)?|logistics|logistique|freight|shipping|trucking|metro)\b/],
  ["energy", /\b(energy|energie|energia|electric(ity)?|power|water|gas|petroleum|oil|utilit(y|ies))\b/],
  ["food", /\b(restaurants?|pizza|hotels?|resorts?)\b/],
  ["shop", /\b(stores?|shops?|retail|supermarkets?|foods?|fashion)\b/],
  ["tech", /\b(software|technolog(y|ies)|tech|cloud|digital|cyber|telecom(s|munications)?|internet|computers?|\w+\.(com|io|ai|net|fr))\b/],
];
export function kindOf(org, sector = "") {
  if (Object.hasOwn(SECTORS, sector)) return SECTORS[sector];
  const name = org.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  return KINDS.find(([, words]) => words.test(name))?.[0] || "office";
}
