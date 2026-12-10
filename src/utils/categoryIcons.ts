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
