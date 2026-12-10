import { motion } from 'framer-motion'
import { FaIdCard, FaGraduationCap, FaBriefcase, FaHeart, FaWallet, FaHome } from 'react-icons/fa'
import { Card, CardContent } from '../ui/card'
import { useNavigate, useParams } from 'react-router-dom';
import { useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import useGetUserData from '@/hooks/useGetUserData';
import CustomCategoryCard from './CustomCategoryCard';
import type { CustomCategory } from '@/utils/types';
import { CategoryDrawer } from './CategoryDrawer';

const DEFAULT_CATEGORIES = [
  {
    label: 'Personal',
    icon: <FaIdCard size={40} className="text-white drop-shadow" />,
    route: 'personal',
    gradient: 'bg-gradient-to-br from-blue-300 via-blue-400 to-blue-500',
    textColor: 'text-white',
    fontColor: 'text-white',
  },
  {
    label: 'Educational',
    icon: <FaGraduationCap size={40} className="text-white drop-shadow" />,
    route: 'educational',
    gradient: 'bg-gradient-to-br from-green-300 via-green-400 to-green-500',
    textColor: 'text-white',
    fontColor: 'text-white',
  },
  {
    label: 'Professional',
    icon: <FaBriefcase size={40} className="text-white drop-shadow" />,
    route: 'professional',
    gradient: 'bg-gradient-to-br from-purple-300 via-purple-400 to-purple-500',
    textColor: 'text-white',
    fontColor: 'text-white',
  },
  {
    label: 'Health',
    icon: <FaHeart size={40} className="text-white drop-shadow" />,
    route: 'health',
    gradient: 'bg-gradient-to-br from-pink-300 via-pink-400 to-red-500',
    textColor: 'text-white',
    fontColor: 'text-white',
  },
  {
    label: 'Investments',
    icon: <FaWallet size={40} className="text-white drop-shadow" />,
    route: 'investments',
    gradient: 'bg-gradient-to-br from-yellow-300 via-yellow-400 to-yellow-500',
    textColor: 'text-white',
    fontColor: 'text-white',
  },
  {
    label: 'Home',
    icon: <FaHome size={40} className="text-white drop-shadow" />,
    route: 'home',
    gradient: 'bg-gradient-to-br from-gray-300 via-gray-400 to-gray-500',
    // textColor: 'text-gray-800',
    // fontColor: 'text-gray-800',
    textColor: 'text-white',
    fontColor: 'text-white',
  },
];
const DEFAULT_CATEGORY_COUNT = DEFAULT_CATEGORIES.length;

/** Cards fade up one after another, STAGGER_STEP apart. */
const STAGGER_STEP = 0.2;
/** Cap so a long list of custom categories doesn't take ages to appear (2s max). */
const MAX_STAGGER_POSITION = 10;

const DefaultCategories = () => {
  const { memberid } = useParams<{ memberid: string }>();
  const navigate = useNavigate();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [editing, setEditing] = useState<CustomCategory | null>(null);
  // Custom categories belong to this member only (users/{memberid}.customCategories)
  const { userData, loading } = useGetUserData(memberid);
  // Delays are measured from page load, not from when a card mounts: custom
  // categories arrive from Firestore a moment later, and one created minutes
  // later should appear at once rather than wait its turn in the sequence.
  const pageLoadedAt = useRef(performance.now());
  const staggerDelay = (position: number) =>
    Math.max(
      0,
      Math.min(position, MAX_STAGGER_POSITION) * STAGGER_STEP -
        (performance.now() - pageLoadedAt.current) / 1000
    );
  const customCategories: CustomCategory[] = userData?.customCategories ?? [];
  const cardClass = 'flex flex-col items-center liquid-glass-ui p-4 cursor-pointer h-40 justify-center shadow-md hover:scale-105 transition';

  return (
    <div className="flex justify-center items-center flex-wrap gap-4 m-4">
        {DEFAULT_CATEGORIES.map((cat, index) => (
        <motion.div
            key={cat.route}
            className="flex flex-col gap-4 w-full max-w-[220px] mx-auto"
            onClick={() => navigate(`/categories/${memberid}/${cat.route}`)}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2, delay: staggerDelay(index) }}
        >
            <Card className={`flex flex-col items-center  liquid-glass-ui p-4 cursor-pointer h-40 justify-center shadow-md hover:scale-105 transition`}>
        <CardContent className="flex flex-col items-center p-0">
        {cat.icon}
        <p className={`mt-2 ${cat.fontColor}`}>{cat.label}</p>
        </CardContent>
            </Card>
        </motion.div>
        ))}
        {/* Wait for the member's data so custom cards and the Add button take their
            place in the sequence right after the 6 built-in cards. */}
        {memberid && !loading && customCategories.map((cat, index) => (
        <CustomCategoryCard
            key={cat.id}
            category={cat}
            userId={memberid}
            documentCount={userData?.documents?.[cat.id]?.length ?? 0}
            delay={staggerDelay(DEFAULT_CATEGORY_COUNT + index)}
            className={cardClass}
            onOpen={() => navigate(`/categories/${memberid}/custom/${cat.id}`)}
            onEdit={() => { setEditing(cat); setEditOpen(true); }}
        />
        ))}
        {memberid && !loading && (
        <motion.div
            className="flex flex-col gap-4 w-full max-w-[220px] mx-auto"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2, delay: staggerDelay(DEFAULT_CATEGORY_COUNT + customCategories.length) }}
        >
            <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                aria-label="Add Category"
                className={`${cardClass} rounded-xl border-2 border-dashed border-white/40 bg-transparent text-white`}
            >
                <Plus size={40} className="drop-shadow" />
                <span className="mt-2">Add Category</span>
            </button>
        </motion.div>
        )}
        {memberid && (
        <CategoryDrawer
            open={drawerOpen}
            onClose={() => setDrawerOpen(false)}
            userId={memberid}
            existingCategories={customCategories}
        />
        )}
        {memberid && editing && (
        // keyed by id + last edit so the form always starts from the category's current title/icon
        <CategoryDrawer
            key={`${editing.id}:${editing.updatedAt ?? editing.createdAt}`}
            open={editOpen}
            onClose={() => setEditOpen(false)}
            userId={memberid}
            existingCategories={customCategories}
            category={editing}
        />
        )}
    </div>
  )
}

export default DefaultCategories