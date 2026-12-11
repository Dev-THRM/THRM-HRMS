import React from 'react';
import {
  Building2,
  Clapperboard,
  Coffee,
  UtensilsCrossed,
  Home,
  MapPin,
  Briefcase,
  Car,
  Hourglass,
  XCircle,
  CheckCircle2,
  Sparkles,
  AlertTriangle,
  Crown,
  Bell,
  BarChart3,
  CalendarDays,
  PartyPopper,
  Lock,
  Check,
  X,
} from 'lucide-react';

/**
 * Inline SVG icons used in place of emojis so status labels render the same on every
 * device / OS (emoji glyphs differ between Android, iOS and Windows).
 */
const ICONS = {
  office: Building2,
  shoot: Clapperboard,
  tea: Coffee,
  lunch: UtensilsCrossed,
  wfh: Home,
  pin: MapPin,
  meeting: Briefcase,
  field: Car,
  pending: Hourglass,
  rejected: XCircle,
  approved: CheckCircle2,
  flexible: Sparkles,
  warning: AlertTriangle,
  crown: Crown,
  bell: Bell,
  chart: BarChart3,
  calendar: CalendarDays,
  holiday: PartyPopper,
  lock: Lock,
  check: Check,
  cross: X,
} as const;

export type StatusIconName = keyof typeof ICONS;

export const StatusIcon: React.FC<{ name: StatusIconName; className?: string }> = ({ name, className }) => {
  const Icon = ICONS[name];
  return <Icon aria-hidden="true" className={`inline-block align-[-0.15em] shrink-0 ${className || 'w-3.5 h-3.5'}`} />;
};
