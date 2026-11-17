import React from 'react';
import { CalendarDays, Clock, Sliders } from 'lucide-react';

export type NavView = 'dashboard' | 'punch' | 'config';

interface NavigationTabsProps {
  currentView: NavView;
  onNavigate: (view: NavView) => void;
  showConfig?: boolean;
}

/**
 * Consistent Desktop Navigation Tabs (Dashboard • Punch Clock • Config)
 * Embedded in the top sticky header on desktop screens (>= 768px).
 */
export const DesktopNavTabs: React.FC<NavigationTabsProps> = ({
  currentView,
  onNavigate,
  showConfig = false,
}) => {
  return (
    <div className="hidden md:inline-flex items-center gap-1 bg-slate-100 p-1 rounded-full text-xs font-semibold shrink-0">
      <button
        type="button"
        onClick={() => onNavigate('dashboard')}
        className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full transition-all cursor-pointer ${
          currentView === 'dashboard'
            ? 'bg-white text-teal-900 shadow-xs font-bold'
            : 'text-slate-500 hover:text-slate-900 font-medium'
        }`}
      >
        <CalendarDays className={`w-3.5 h-3.5 ${currentView === 'dashboard' ? 'text-teal-600' : 'text-slate-400'}`} />
        <span>Dashboard</span>
      </button>

      <button
        type="button"
        onClick={() => onNavigate('punch')}
        className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full transition-all cursor-pointer ${
          currentView === 'punch'
            ? 'bg-white text-teal-900 shadow-xs font-bold'
            : 'text-slate-500 hover:text-slate-900 font-medium'
        }`}
      >
        <Clock className={`w-3.5 h-3.5 ${currentView === 'punch' ? 'text-teal-600' : 'text-slate-400'}`} />
        <span>Punch Clock</span>
      </button>

      {showConfig && (
        <button
          type="button"
          onClick={() => onNavigate('config')}
          className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full transition-all cursor-pointer ${
            currentView === 'config'
              ? 'bg-white text-teal-900 shadow-xs font-bold'
              : 'text-slate-500 hover:text-slate-900 font-medium'
          }`}
        >
          <Sliders className={`w-3.5 h-3.5 ${currentView === 'config' ? 'text-teal-600' : 'text-slate-400'}`} />
          <span>Config</span>
        </button>
      )}
    </div>
  );
};

/**
 * Consistent Mobile Bottom Navigation Bar (Dashboard • Punch Clock • Config)
 * Fixed to the bottom of the screen on mobile devices (< 768px).
 */
export const MobileBottomNav: React.FC<NavigationTabsProps> = ({
  currentView,
  onNavigate,
  showConfig = false,
}) => {
  return (
    <nav className="md:hidden fixed bottom-0 left-0 right-0 bg-white/95 backdrop-blur-md border-t border-slate-200/90 py-2.5 px-6 flex items-center justify-around z-40 shadow-lg">
      <button
        type="button"
        onClick={() => onNavigate('dashboard')}
        className={`flex flex-col items-center gap-1 text-[11px] font-semibold cursor-pointer transition-colors ${
          currentView === 'dashboard' ? 'text-teal-700 font-bold' : 'text-slate-400 hover:text-slate-600'
        }`}
      >
        <CalendarDays className={`w-4 h-4 ${currentView === 'dashboard' ? 'text-teal-600' : 'text-slate-400'}`} />
        <span>Dashboard</span>
      </button>

      <button
        type="button"
        onClick={() => onNavigate('punch')}
        className={`flex flex-col items-center gap-1 text-[11px] font-semibold cursor-pointer transition-colors ${
          currentView === 'punch' ? 'text-teal-700 font-bold' : 'text-slate-400 hover:text-slate-600'
        }`}
      >
        <Clock className={`w-4 h-4 ${currentView === 'punch' ? 'text-teal-600' : 'text-slate-400'}`} />
        <span>Punch Clock</span>
      </button>

      {showConfig && (
        <button
          type="button"
          onClick={() => onNavigate('config')}
          className={`flex flex-col items-center gap-1 text-[11px] font-semibold cursor-pointer transition-colors ${
            currentView === 'config' ? 'text-teal-700 font-bold' : 'text-slate-400 hover:text-slate-600'
          }`}
        >
          <Sliders className={`w-4 h-4 ${currentView === 'config' ? 'text-teal-600' : 'text-slate-400'}`} />
          <span>Config</span>
        </button>
      )}
    </nav>
  );
};
