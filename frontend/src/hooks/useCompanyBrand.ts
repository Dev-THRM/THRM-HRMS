import { useEffect, useState } from 'react';
import { companyService } from '../services/companyService';
import { getPersistentItem, setPersistentItem } from '../utils/persistentStorage';

const BRAND_KEY = 'thrm_company_brand_name';
const FALLBACK = 'THRM';

export function brandInitials(name: string): string {
  const words = String(name || FALLBACK).trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 'TH';
  if (words.length === 1) return words[0].substring(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

/** Name the portal shows in its header: the registered company's name (cached for an instant first paint). */
export function getCachedBrandName(): string {
  return getPersistentItem(BRAND_KEY) || FALLBACK;
}

/**
 * Loads the signed-in user's company name so the portal header shows "Acme Studios"
 * instead of the product name. Falls back to the last known name, then to "THRM".
 */
export function useCompanyBrand(companyId?: string | null): { name: string; initials: string } {
  const [name, setName] = useState<string>(() => getCachedBrandName());

  useEffect(() => {
    let active = true;
    companyService
      .getCompanyConfig(companyId || 'default')
      .then((res) => {
        const fresh = res.success ? String(res.config?.companyName || '').trim() : '';
        if (active && fresh) {
          setName(fresh);
          setPersistentItem(BRAND_KEY, fresh);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [companyId]);

  return { name, initials: brandInitials(name) };
}

/** Store the company name right after registration / sign-in so the next screen is branded at once. */
export function rememberBrandName(name?: string | null): void {
  const clean = String(name || '').trim();
  if (clean) setPersistentItem(BRAND_KEY, clean);
}
