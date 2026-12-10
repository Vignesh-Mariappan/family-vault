import {
  Accessibility, Activity, Ambulance, Apple, Archive, Award, Baby, Bandage, Banknote,
  Bike, BookOpen, Brain, Briefcase, Building, Building2, Bus, Cake, Calculator, Calendar,
  Camera, Car, Cat, ChartLine, Church, ClipboardList, Coffee, Coins, Contact, CreditCard,
  Crown, Dog, Dumbbell, Eye, Factory, FileCheck, FileSignature, FileText, Fingerprint,
  Fish, Folder, FolderLock, Fuel, Gavel, Gem, Gift, Glasses, Globe, GraduationCap,
  Hammer, HandHeart, Handshake, Heart, HeartPulse, Hospital, Hotel, House, IdCard,
  KeyRound, Landmark, Laptop, Leaf, Lock, Luggage, Mail, MapPin, Medal, Mountain, Music,
  Package, Palette, PartyPopper, PawPrint, Phone, PiggyBank, Pill, Plane, Receipt, Scale,
  ShieldCheck, Ship, Shirt, ShoppingBag, ShoppingCart, Smartphone, Stamp, Star,
  Stethoscope, Store, Syringe, Tent, Thermometer, Ticket, TrainFront, Trophy, Truck,
  Umbrella, Users, Utensils, Wallet, Wrench,
  type LucideIcon,
} from "lucide-react";

/**
 * Icons offered when creating a custom category (100), grouped by theme in
 * picker order. The key is what gets stored in Firestore, so never rename or
 * remove an existing key: add new ones only. Reordering is safe.
 * Icons are imported by name so only these end up in the bundle.
 */
export const CATEGORY_ICONS: Record<string, LucideIcon> = {
  // Documents & identity
  Folder, FileText, FileCheck, FileSignature, ClipboardList, Archive, FolderLock, Lock,
  IdCard, Fingerprint, Contact, Stamp, Mail, Phone,
  // Health
  Stethoscope, HeartPulse, Pill, Syringe, Hospital, Ambulance, Bandage, Thermometer,
  Brain, Eye, Glasses, Activity, Accessibility,
  // Money, insurance & legal
  Wallet, CreditCard, Banknote, PiggyBank, Coins, Calculator, ChartLine, Landmark,
  Receipt, ShieldCheck, Umbrella, Scale, Gavel,
  // Work & education
  Briefcase, Handshake, Building2, Factory, Store, GraduationCap, BookOpen, Award,
  Trophy, Medal,
  // Home & property
  House, Building, KeyRound, Wrench, Hammer, Package,
  // Vehicles & travel
  Car, Bike, Bus, TrainFront, Truck, Fuel, Plane, Ship, Luggage, Ticket, Hotel, MapPin,
  Globe, Tent, Mountain,
  // Devices & shopping
  Laptop, Smartphone, Camera, ShoppingCart, ShoppingBag,
  // Family & life events
  Users, Baby, Heart, HandHeart, Cake, PartyPopper, Gift, Gem, Crown, Church, Star,
  Calendar,
  // Pets, food & hobbies
  PawPrint, Dog, Cat, Fish, Leaf, Utensils, Apple, Coffee, Shirt, Dumbbell, Music,
  Palette,
};

export const CATEGORY_ICON_NAMES = Object.keys(CATEGORY_ICONS);

/**
 * Extra search words per icon, so people find icons by what they mean
 * ("doctor", "insurance") and not only by their technical name.
 * The icon's own name is always searchable too ("HeartPulse" → "heart pulse").
 */
const CATEGORY_ICON_KEYWORDS: Record<string, string> = {
  Folder: "general misc other files", FileText: "document paper text letter",
  FileCheck: "approved verified certificate", FileSignature: "contract signed agreement deed",
  ClipboardList: "list checklist forms", Archive: "box storage old records",
  FolderLock: "private secure confidential", Lock: "secure private password",
  IdCard: "identity id aadhaar pan license card", Fingerprint: "biometric identity",
  Contact: "contacts person profile", Stamp: "official seal notary government",
  Mail: "letter post email envelope", Phone: "call mobile telephone",
  Stethoscope: "doctor medical clinic checkup", HeartPulse: "health cardio heartbeat medical",
  Pill: "medicine tablet prescription pharmacy", Syringe: "vaccine injection vaccination",
  Hospital: "medical clinic admission", Ambulance: "emergency medical",
  Bandage: "injury first aid", Thermometer: "fever temperature sick",
  Brain: "mental neuro health", Eye: "vision eye test optical", Glasses: "spectacles vision optical",
  Activity: "fitness pulse vitals", Accessibility: "disability wheelchair",
  Wallet: "money finance cash", CreditCard: "card bank debit credit payment",
  Banknote: "cash money currency salary", PiggyBank: "savings deposit",
  Coins: "money cash investment", Calculator: "tax accounts finance",
  ChartLine: "stocks investment shares growth mutual fund", Landmark: "bank government loan",
  Receipt: "bill invoice purchase tax", ShieldCheck: "insurance warranty protection policy",
  Umbrella: "insurance cover protection", Scale: "legal law court justice",
  Gavel: "legal court law judgement", Briefcase: "work job office career",
  Handshake: "agreement deal partnership business", Building2: "office company corporate",
  Factory: "business industry company", Store: "shop business retail",
  GraduationCap: "education degree college university school",
  BookOpen: "education study books course", Award: "certificate achievement",
  Trophy: "achievement sports prize", Medal: "achievement award sports",
  House: "home property rent", Building: "apartment flat property",
  KeyRound: "keys property rent lease", Wrench: "repair service maintenance",
  Hammer: "repair construction tools", Package: "parcel delivery shipment",
  Car: "vehicle auto rc insurance", Bike: "bicycle cycle vehicle two wheeler",
  Bus: "transport travel commute", TrainFront: "rail travel transport ticket",
  Truck: "vehicle transport moving", Fuel: "petrol diesel gas vehicle",
  Plane: "flight travel airline", Ship: "cruise travel boat",
  Luggage: "travel bag trip suitcase", Ticket: "tickets event booking",
  Hotel: "stay booking travel", MapPin: "location address place",
  Globe: "international travel passport visa world", Tent: "camping trip outdoor",
  Mountain: "trip hiking outdoor", Laptop: "computer device electronics warranty",
  Smartphone: "phone mobile device electronics", Camera: "photos pictures",
  ShoppingCart: "shopping groceries purchase", ShoppingBag: "shopping purchase",
  Users: "family people group members", Baby: "child kids birth",
  Heart: "love favourite marriage", HandHeart: "charity donation care",
  Cake: "birthday celebration", PartyPopper: "celebration event party",
  Gift: "present gifts", Gem: "jewellery gold diamond", Crown: "important vip",
  Church: "religion temple marriage", Star: "favourite important",
  Calendar: "dates events schedule", PawPrint: "pets animal vet",
  Dog: "pet animal vet", Cat: "pet animal vet", Fish: "pet animal",
  Leaf: "nature garden plants", Utensils: "food restaurant dining",
  Apple: "food nutrition diet", Coffee: "cafe drinks", Shirt: "clothes clothing fashion",
  Dumbbell: "gym fitness workout", Music: "music songs hobby", Palette: "art painting hobby",
};

/** Lowercased searchable text per icon, built once when the module loads. */
export const CATEGORY_ICON_SEARCH_TEXT: Record<string, string> = Object.fromEntries(
  CATEGORY_ICON_NAMES.map((name) => [
    name,
    `${name.replace(/([a-z])([A-Z0-9])/g, "$1 $2")} ${CATEGORY_ICON_KEYWORDS[name] ?? ""}`.toLowerCase(),
  ])
);
