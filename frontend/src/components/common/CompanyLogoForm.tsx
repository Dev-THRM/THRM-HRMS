import React, { useRef, useState } from 'react';
import { ImageIcon, Upload, Trash2 } from 'lucide-react';
import { companyService } from '../../services/companyService';
import { companyLogoUrl, rememberBrandLogo, useCompanyBrand } from '../../hooks/useCompanyBrand';
import { BrandMark } from './BrandMark';

const MAX_BYTES = 1024 * 1024;
const ACCEPTED = ['image/png', 'image/jpeg', 'image/webp'];

/** Director profile: upload, replace or remove the company logo shown in every portal header. */
export const CompanyLogoForm: React.FC<{ companyId?: string | null }> = ({ companyId }) => {
  const brand = useCompanyBrand(companyId);
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<null | 'upload' | 'remove'>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!ACCEPTED.includes(file.type)) {
      setMessage({ ok: false, text: 'The logo must be a PNG, JPG or WEBP image.' });
      return;
    }
    if (file.size > MAX_BYTES) {
      setMessage({ ok: false, text: 'The logo must be 1 MB or smaller.' });
      return;
    }
    setBusy('upload');
    const res = await companyService.uploadCompanyLogo(file);
    setBusy(null);
    if (res.success && res.logoVersion && companyId) rememberBrandLogo(companyLogoUrl(companyId, res.logoVersion));
    setMessage({ ok: res.success, text: res.message });
  };

  const remove = async () => {
    setBusy('remove');
    const res = await companyService.removeCompanyLogo();
    setBusy(null);
    if (res.success) rememberBrandLogo(null);
    setMessage({ ok: res.success, text: res.message });
  };

  return (
    <div className="space-y-1.5">
      <label className="text-[11px] font-bold text-slate-700 flex items-center gap-1.5">
        <ImageIcon className="w-3.5 h-3.5 text-teal-600" /> Company logo
      </label>
      <div className="flex items-center gap-3 rounded-2xl border border-slate-200 p-3">
        <BrandMark brand={brand} />
        <p className="flex-1 text-[11px] text-slate-500">
          {brand.logoUrl ? 'Shown in the header for you and your employees.' : 'Square PNG, JPG or WEBP, up to 1 MB.'}
        </p>
        <input ref={inputRef} type="file" accept={ACCEPTED.join(',')} className="hidden" onChange={onFile} />
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={busy !== null}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#0D9488] hover:bg-teal-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
        >
          <Upload className="w-3.5 h-3.5" /> {busy === 'upload' ? 'Uploading…' : brand.logoUrl ? 'Replace' : 'Upload'}
        </button>
        {brand.logoUrl && (
          <button
            type="button"
            onClick={remove}
            disabled={busy !== null}
            title="Remove logo"
            aria-label="Remove logo"
            className="p-2 rounded-xl border border-slate-200 text-rose-600 hover:bg-rose-50 cursor-pointer disabled:opacity-60"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
      {message && <p className={`text-[11px] font-medium ${message.ok ? 'text-emerald-700' : 'text-rose-600'}`}>{message.text}</p>}
    </div>
  );
};
