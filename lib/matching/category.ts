import { normalizeText } from "../text/normalize";

/**
 * Canonical taxonomy. Merchant categories are inconsistent, so offers are
 * classified into these categories from their raw category and title.
 * Order matters: the first rule that matches wins.
 */
export const CATEGORY_RULES: { slug: string; name: string; patterns: RegExp[] }[] = [
  { slug: "solaire", name: "Solaire", patterns: [/\bsolaire|spf|ecran|apres soleil|autobronzant|sun\b|photoderm|anthelios|bronz/] },
  { slug: "bebe-maman", name: "Bébé & Maman", patterns: [/\bbebe|bebes|maman|grossesse|allaitement|biberon|tetine|sucette|tire lait|couche|change\b|nourrisson|baby|babies|enfant|kids|vergetures/] },
  { slug: "complements-alimentaires", name: "Compléments alimentaires", patterns: [/complement|vitamine|gelules?|comprimes?|capsules|magnesium|omega|fer\b|zinc|probiotique|immunite|sachets?|ampoules buvables|collagene marin|sommeil|fatigue|multivitamin/] },
  { slug: "cheveux", name: "Cheveux", patterns: [/cheveu|capillaire|shampo|apres shampo|chute|masque cheveux|cuir chevelu|coloration|teinture|kerat|anti pelliculaire|demelant/] },
  { slug: "maquillage", name: "Maquillage", patterns: [/maquillage|fond de teint|mascara|rouge a levres|gloss|vernis|poudre|correcteur|anticernes|eyeliner|crayon|bb cream|cc cream|palette|blush/] },
  { slug: "parfums", name: "Parfums", patterns: [/parfum|eau de toilette|eau de parfum|edp\b|edt\b|brume parfumee|fragrance/] },
  { slug: "homme", name: "Homme", patterns: [/\bhomme|men\b|barbe|rasage|after shave|apres rasage/] },
  { slug: "hygiene-dentaire", name: "Hygiène bucco-dentaire", patterns: [/dentaire|dentifrice|brosse a dents|bain de bouche|gencives|fil dentaire|blanchiment/] },
  { slug: "hygiene-intime", name: "Hygiène intime", patterns: [/intime|gynecolog|serviettes hygieniques|tampons|protege slip/] },
  { slug: "minceur", name: "Minceur & Silhouette", patterns: [/minceur|amincissant|cellulite|draineur|brule graisse|silhouette|ventre plat|coupe faim/] },
  { slug: "materiel-medical", name: "Matériel médical & Orthopédie", patterns: [/tensiometre|thermometre|glucometre|bandelettes|orthopedi|genouillere|ceinture|attelle|bas de contention|chevillere|semelle|sabot|nebuliseur|aerosol|pansement|seringue|masque chirurgical|gants/] },
  { slug: "corps", name: "Corps", patterns: [/\bcorps|body|gel douche|savon|deodorant|anti transpirant|lait corporel|huile seche|creme mains|mains\b|pieds|lavant|douche|bain\b|exfoliant corps|gommage corps|epilation|depilatoire/] },
  { slug: "visage", name: "Visage", patterns: [/visage|serum|creme de jour|creme de nuit|anti age|anti rides|antirides|hydratant|contour des yeux|yeux|demaquill|nettoyant|eau micellaire|tonique|lotion|masque|gommage|acne|imperfection|peau grasse|peau seche|peau sensible|taches|pigment|eclat|levres|baume|cicatri/] },
  { slug: "bio-naturel", name: "Bio & Naturel", patterns: [/\bbio\b|naturel|huile essentielle|huile vegetale|aromatherapie|phyto|plantes/] },
];

export const OTHER_CATEGORY = { slug: "autres", name: "Autres" };

export function classifyCategory(rawCategory: string | null | undefined, title: string): { slug: string; name: string } {
  const cat = normalizeText(rawCategory ?? "");
  const t = normalizeText(title);
  // Prefer the merchant's own category, then fall back to the title.
  for (const source of [cat, `${cat} ${t}`]) {
    if (!source.trim()) continue;
    for (const rule of CATEGORY_RULES) if (rule.patterns.some((p) => p.test(source))) return { slug: rule.slug, name: rule.name };
  }
  return OTHER_CATEGORY;
}
