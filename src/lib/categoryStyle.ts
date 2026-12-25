import {
  Baby, Banknote, Book, Briefcase, Car, CircleHelp, Coffee, Dumbbell, Fuel, Gift, HeartPulse, Home, Landmark, Laptop, Music, PawPrint, PiggyBank,
  Plane, Shield, Shirt, ShoppingBag, ShoppingBasket, Star, Tag, Ticket, TrainFront, Utensils, Wrench, type LucideIcon,
} from "lucide-react";

/** Nur diese Symbole landen in der App. Alles aus lucide zu laden, kostet ein halbes Megabyte. */
const ICONS: Record<string, LucideIcon> = {
  home: Home,
  baby: Baby,
  "shopping-basket": ShoppingBasket,
  "heart-pulse": HeartPulse,
  banknote: Banknote,
  shield: Shield,
  ticket: Ticket,
  car: Car,
  "piggy-bank": PiggyBank,
  "shopping-bag": ShoppingBag,
  plane: Plane,
  landmark: Landmark,
  star: Star,
  gift: Gift,
  briefcase: Briefcase,
  book: Book,
  utensils: Utensils,
  coffee: Coffee,
  fuel: Fuel,
  "train-front": TrainFront,
  dumbbell: Dumbbell,
  music: Music,
  shirt: Shirt,
  laptop: Laptop,
  "paw-print": PawPrint,
  wrench: Wrench,
  "circle-help": CircleHelp,
};

export const ICON_CHOICES = Object.keys(ICONS).filter((name) => name !== "circle-help");

export function categoryIcon(name: string | null | undefined): LucideIcon {
  return (name && ICONS[name]) || Tag;
}

/** Farben zur Auswahl für Kategorien, Tags und Sparziele. */
export const COLOR_SWATCHES = [
  "#3b74b8",
  "#2a97b3",
  "#2b8a8a",
  "#4faa88",
  "#7ca05a",
  "#3f7f5c",
  "#c4932c",
  "#bd6c34",
  "#b54636",
  "#c06a88",
  "#8a5296",
  "#6468b4",
  "#7c8a8e",
];

/** Farbe für einen neuen Eintrag: der Reihe nach, damit nebeneinander stehende Einträge verschieden aussehen. */
export function nextSwatch(count: number): string {
  return COLOR_SWATCHES[(count * 3) % COLOR_SWATCHES.length];
}
