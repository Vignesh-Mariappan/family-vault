import React from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ChevronLeft, FolderX } from "lucide-react";
import useGetUserData from "@/hooks/useGetUserData";
import type { CustomCategory } from "@/utils/types";
import { Button } from "../ui/button";
import CategoryUI from "./CategoryUI";
import CategoryUISkeleton from "./CategoryUISkeleton";

const CustomCategoryPage: React.FC = () => {
  const { memberid, categoryId } = useParams<{ memberid: string; categoryId: string }>();
  const navigate = useNavigate();
  const { userData, loading } = useGetUserData(memberid);

  if (loading) return <CategoryUISkeleton />;

  const category = (userData?.customCategories as CustomCategory[] | undefined)?.find(
    (c) => c.id === categoryId
  );

  if (!category) {
    return (
      <div className="px-4 flex flex-col items-center gap-4 py-8">
        <FolderX className="h-10 w-10 text-muted-foreground" />
        <p className="text-muted-foreground">This category doesn't exist.</p>
        <Button className="cursor-pointer" onClick={() => navigate(`/categories/${memberid}/`)}>
          <ChevronLeft className="h-4 w-4 mr-1" />
          Back to categories
        </Button>
      </div>
    );
  }

  return (
    <CategoryUI
      key={category.id}
      category={category.id}
      title={`${category.title} Documents`}
      emptyStateLabel={category.title}
    />
  );
};

export default CustomCategoryPage;
