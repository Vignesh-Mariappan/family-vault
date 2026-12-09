import { Categories } from '@/utils/types';
import React from 'react';
import CategoryUI from './CategoryUI';

const Medical: React.FC = () => {
  return <CategoryUI category={Categories.MEDICAL} title="Medical Documents" />;
};

export default Medical;
