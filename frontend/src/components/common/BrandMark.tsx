import React, { useEffect, useState } from 'react';
import type { CompanyBrand } from '../../hooks/useCompanyBrand';

/** Square in the portal header: the company logo when one is uploaded, otherwise the company's initials. */
export const BrandMark: React.FC<{ brand: CompanyBrand }> = ({ brand }) => {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [brand.logoUrl]);

  if (brand.logoUrl && !failed) {
    return (
      <div className="w-9 h-9 rounded-xl bg-white border border-slate-200 flex items-center justify-center overflow-hidden shadow-sm shrink-0">
        <img src={brand.logoUrl} alt={`${brand.name} logo`} className="w-full h-full object-contain" onError={() => setFailed(true)} />
      </div>
    );
  }
  return (
    <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-[#0D9488] via-teal-600 to-teal-400 flex items-center justify-center text-white font-black text-sm shadow-sm shrink-0">
      {brand.initials}
    </div>
  );
};
