import {
  Award, Baby, Bike, BookOpen, Briefcase, Building2, Calendar, Camera, Car,
  CreditCard, Dumbbell, FileText, Folder, Gem, Gift, Globe, GraduationCap,
  Heart, HeartPulse, House, KeyRound, Landmark, Laptop, Leaf, Music, PawPrint,
  Pill, Plane, Receipt, Scale, ShieldCheck, Ship, Smartphone, Star, Stethoscope,
  Syringe, Trophy, Umbrella, Users, Utensils, Wallet, Wrench,
  type LucideIcon,
} from "lucide-react";

/**
 * Icons offered when creating a custom category. The key is what gets stored
 * in Firestore, so never rename or remove an existing key — add new ones only.
 * Icons are imported by name so only these end up in the bundle.
 */
export const CATEGORY_ICONS: Record<string, LucideIcon> = {
  Folder, FileText, Stethoscope, HeartPulse, Pill, Syringe, ShieldCheck, Umbrella,
  Wallet, CreditCard, Landmark, Receipt, Scale, Briefcase, GraduationCap, BookOpen,
  Award, Trophy, House, Building2, KeyRound, Wrench, Car, Bike, Plane, Ship, Globe,
  Laptop, Smartphone, Camera, Music, Gift, Gem, Heart, Star, Calendar, Users, Baby,
  PawPrint, Leaf, Utensils, Dumbbell,
};

export const CATEGORY_ICON_NAMES = Object.keys(CATEGORY_ICONS);
