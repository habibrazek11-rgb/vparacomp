import {
  Baby,
  Brush,
  Droplets,
  HeartPulse,
  Leaf,
  type LucideIcon,
  Pill,
  Scale,
  ShieldPlus,
  Smile,
  Sparkles,
  SprayCan,
  Sun,
  User,
  Waves,
  Wind,
  Package,
} from "lucide-react";

const ICONS: Record<string, LucideIcon> = {
  visage: Sparkles,
  solaire: Sun,
  "bebe-maman": Baby,
  "complements-alimentaires": Pill,
  cheveux: Wind,
  maquillage: Brush,
  parfums: SprayCan,
  homme: User,
  "hygiene-dentaire": Smile,
  "hygiene-intime": ShieldPlus,
  minceur: Scale,
  "materiel-medical": HeartPulse,
  corps: Droplets,
  "bio-naturel": Leaf,
  autres: Package,
};

export function CategoryIcon({ slug, className }: { slug: string; className?: string }) {
  const Icon = ICONS[slug] ?? Waves;
  return <Icon className={className} aria-hidden />;
}
