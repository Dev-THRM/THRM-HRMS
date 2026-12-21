import { useEffect, useState } from 'react';
import { companyService } from '../services/companyService';
import { API_BASE } from '../config/api';
import { getPersistentItem, setPersistentItem, removePersistentItem } from '../utils/persistentStorage';

const BRAND_KEY = 'thrm_company_brand_name';
const LOGO_KEY = 'thrm_company_brand_logo';
const FALLBACK = 'THRM';
/** Fired after a director uploads or removes the logo, so every mounted header updates at once. */
export const BRAND_CHANGED_EVENT = 'thrm-brand-changed';

export interface CompanyBrand {
  name: string;
  initials: string;
  /** URL of the company logo, or null to show the initials. */
  logoUrl: string | null;
}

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

export function companyLogoUrl(companyId: string, version: number): string {
  return `${API_BASE}/company/logo/${encodeURIComponent(companyId)}?v=${version}`;
}

/** Remember (or forget) the logo URL and tell every header. */
export function rememberBrandLogo(logoUrl: string | null): void {
  if (logoUrl) setPersistentItem(LOGO_KEY, logoUrl);
  else removePersistentItem(LOGO_KEY);
  window.dispatchEvent(new CustomEvent(BRAND_CHANGED_EVENT, { detail: { logoUrl } }));
}

/**
 * Loads the signed-in user's company name and logo so the portal header shows "Acme Studios"
 * and its logo instead of the product name. Falls back to the last known values, then to "THRM".
 */
export function useCompanyBrand(companyId?: string | null): CompanyBrand {
  const [name, setName] = useState<string>(() => getCachedBrandName());
  const [logoUrl, setLogoUrl] = useState<string | null>(() => getPersistentItem(LOGO_KEY) || null);

  useEffect(() => {
    let active = true;
    companyService
      .getCompanyConfig(companyId || 'default')
      .then((res) => {
        if (!active || !res.success || !res.config) return;
        const fresh = String(res.config.companyName || '').trim();
        if (fresh) {
          setName(fresh);
          setPersistentItem(BRAND_KEY, fresh);
        }
        const version = res.config.logoVersion;
        // The signed-in user's company (the config may be the shared 'default' row)
        const ownerId = companyId || res.config.companyId;
        const url = version && ownerId ? companyLogoUrl(ownerId, version) : null;
        setLogoUrl(url);
        if (url) setPersistentItem(LOGO_KEY, url);
        else removePersistentItem(LOGO_KEY);
      })
      .catch(() => {});
    const onChange = (e: Event) => setLogoUrl((e as CustomEvent<{ logoUrl: string | null }>).detail?.logoUrl ?? null);
    window.addEventListener(BRAND_CHANGED_EVENT, onChange);
    return () => {
      active = false;
      window.removeEventListener(BRAND_CHANGED_EVENT, onChange);
    };
  }, [companyId]);

  return { name, initials: brandInitials(name), logoUrl };
}

/** Store the company name right after registration / sign-in so the next screen is branded at once. */
export function rememberBrandName(name?: string | null): void {
  const clean = String(name || '').trim();
  if (clean) setPersistentItem(BRAND_KEY, clean);
}
