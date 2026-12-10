import { Suspense } from 'react';
import { Outlet, useLocation, useParams } from 'react-router-dom';
import ShowCategories from '../components/categories/ShowCategories';
import CategoryUISkeleton from '../components/categories/CategoryUISkeleton';
import { useFamily } from '@/context/FamilyContext';
import { getUserName } from '@/utils/utils';

const CategoriesWrapper = () => {
  const { memberid } = useParams<{ memberid: string }>();
  const location = useLocation();
  const { users } = useFamily();
  // Route state is lost on refresh / deep link, so fall back to the family members list.
  const userDisplayName: string = location.state?.userDisplayName || getUserName(memberid, users);

  // Accept the member root with or without a trailing slash.
  const isBaseRoute = location.pathname.replace(/\/+$/, '') === `/categories/${memberid}`;

  return (
    <section className="flex flex-col gap-4 items-center">
      
      {isBaseRoute ? (
        // ✅ Show category cards only on base member route
        <ShowCategories userDisplayName={userDisplayName} />
      ) : (
        // ✅ Show Outlet only on category routes
        <div className="w-full">
            <Suspense fallback={<CategoryUISkeleton />}>
                <Outlet />
            </Suspense>
        </div>
      )}
    </section>
  )
}

export default CategoriesWrapper