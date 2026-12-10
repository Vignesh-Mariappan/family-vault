import { motion } from 'framer-motion'
import { FaIdCard, FaGraduationCap, FaBriefcase, FaHeart, FaWallet, FaHome } from 'react-icons/fa'
import { Card, CardContent } from '../ui/card'
import { useNavigate, useParams } from 'react-router-dom';
import { useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { Button } from '../ui/button';
import { SearchInput } from '../SearchInput';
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
/** Every card uses the same entrance: fade up together, no per-card delay. */
const CARD_ENTRANCE = {
  initial: { opacity: 0, y: 20 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.2 },
};

/** Case- and accent-insensitive, so "medical" finds "Médical" and "HOME" finds "Home". */
const normalize = (text: string) =>
  text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

const DefaultCategories = () => {
  const { memberid } = useParams<{ memberid: string }>();
  const navigate = useNavigate();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [newCategoryTitle, setNewCategoryTitle] = useState('');
  const [editOpen, setEditOpen] = useState(false);
  const [editing, setEditing] = useState<CustomCategory | null>(null);
  const [search, setSearch] = useState('');
  // Custom categories belong to this member only (users/{memberid}.customCategories)
  const { userData, loading } = useGetUserData(memberid);
  const customCategories: CustomCategory[] = useMemo(
    () => userData?.customCategories ?? [],
    [userData?.customCategories]
  );
  const cardClass = 'flex flex-col items-center liquid-glass-ui p-4 cursor-pointer h-40 justify-center shadow-md hover:scale-105 transition';

  const query = normalize(search);
  const visibleDefaults = useMemo(
    () => (query ? DEFAULT_CATEGORIES.filter((c) => normalize(c.label).includes(query)) : DEFAULT_CATEGORIES),
    [query]
  );
  const visibleCustom = useMemo(
    () => (query ? customCategories.filter((c) => normalize(c.title).includes(query)) : customCategories),
    [query, customCategories]
  );
  const ready = !!memberid && !loading;
  const noMatches = ready && !!query && visibleDefaults.length === 0 && visibleCustom.length === 0;

  const openAddDrawer = (title = '') => {
    setNewCategoryTitle(title);
    setDrawerOpen(true);
  };

  return (
    <div className="m-4">
      {/* Header: search and a second Add Category button, so a long list
          doesn't hide the only way to add one at the very bottom. */}
      {memberid && (
        <motion.div className="flex items-center gap-2 mb-4" {...CARD_ENTRANCE}>
          <div className="flex-1 min-w-0">
            <SearchInput value={search} onChange={setSearch} placeholder="Search categories..." debounce={150} />
          </div>
          <Button
            type="button"
            onClick={() => openAddDrawer()}
            className="shrink-0 flex items-center gap-2 rounded-lg bg-indigo-600 border border-indigo-600 px-4 text-sm font-semibold text-white cursor-pointer transition-all duration-200 hover:bg-indigo-700 hover:border-indigo-700"
          >
            <Plus className="h-4 w-4" />
            <span className="hidden sm:inline">Add Category</span>
            <span className="sm:hidden">Add</span>
          </Button>
        </motion.div>
      )}

      <div className="flex justify-center items-center flex-wrap gap-4">
        {visibleDefaults.map((cat) => (
        <motion.div
            key={cat.route}
            className="flex flex-col gap-4 w-full max-w-[220px] mx-auto"
            onClick={() => navigate(`/categories/${memberid}/${cat.route}`)}
            {...CARD_ENTRANCE}
        >
            <Card className={`flex flex-col items-center  liquid-glass-ui p-4 cursor-pointer h-40 justify-center shadow-md hover:scale-105 transition`}>
        <CardContent className="flex flex-col items-center p-0">
        {cat.icon}
        <p className={`mt-2 ${cat.fontColor}`}>{cat.label}</p>
        </CardContent>
            </Card>
        </motion.div>
        ))}
        {ready && visibleCustom.map((cat) => (
        <CustomCategoryCard
            key={cat.id}
            category={cat}
            userId={memberid}
            documentCount={userData?.documents?.[cat.id]?.length ?? 0}
            className={cardClass}
            onOpen={() => navigate(`/categories/${memberid}/custom/${cat.id}`)}
            onEdit={() => { setEditing(cat); setEditOpen(true); }}
        />
        ))}
        {/* Bottom Add card: hidden while searching, where it would read as a result. */}
        {ready && !query && (
        <motion.div className="flex flex-col gap-4 w-full max-w-[220px] mx-auto" {...CARD_ENTRANCE}>
            <button
                type="button"
                onClick={() => openAddDrawer()}
                aria-label="Add Category"
                className={`${cardClass} rounded-xl border-2 border-dashed border-white/40 bg-transparent text-white`}
            >
                <Plus size={40} className="drop-shadow" />
                <span className="mt-2">Add Category</span>
            </button>
        </motion.div>
        )}
      </div>

      {noMatches && (
        <div className="flex flex-col items-center gap-3 py-8 text-center" role="status">
          <p className="text-sm text-muted-foreground">No categories match “{search.trim()}”.</p>
          <Button type="button" variant="outline" className="cursor-pointer" onClick={() => openAddDrawer(search.trim())}>
            <Plus className="h-4 w-4" />
            Create “{search.trim()}”
          </Button>
        </div>
      )}

        {memberid && (
        <CategoryDrawer
            open={drawerOpen}
            onClose={() => setDrawerOpen(false)}
            userId={memberid}
            existingCategories={customCategories}
            initialTitle={newCategoryTitle}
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
