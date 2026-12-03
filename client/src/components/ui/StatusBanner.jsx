import React from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

const VARIANT_CONFIG = {
  info: {
    container: 'bg-[var(--rf-accent-soft)] text-[var(--rf-accent-deep)] border-[#BFDBFE]',
    iconColor: 'text-[var(--rf-accent)]',
    Icon: Info,
    role: 'status',
  },
  success: {
    container: 'bg-[var(--rf-success-soft)] text-[var(--rf-success)] border-[var(--rf-success-border)]',
    iconColor: 'text-[var(--rf-success)]',
    Icon: CheckCircle2,
    role: 'status',
  },
  warning: {
    container: 'bg-[var(--rf-amber-soft)] text-[var(--rf-amber-text)] border-[var(--rf-amber-border)]',
    iconColor: 'text-[var(--rf-amber)]',
    Icon: AlertTriangle,
    role: 'status',
  },
  error: {
    container: 'bg-[var(--rf-danger-soft)] text-[var(--rf-danger)] border-[var(--rf-danger-border)]',
    iconColor: 'text-[var(--rf-danger)]',
    Icon: AlertCircle,
    role: 'alert',
  },
};

/**
 * Accessible status/error banner with clear problem framing and recovery actions.
 */
export default function StatusBanner({
  variant = 'info',
  title,
  message,
  action,
  onDismiss,
  className = '',
  children,
}) {
  const cfg = VARIANT_CONFIG[variant] || VARIANT_CONFIG.info;
  const Icon = cfg.Icon;

  return (
    <div
      role={cfg.role}
      className={`p-3.5 rounded-[var(--rf-radius-card)] border text-xs flex items-start justify-between gap-3 ${cfg.container} ${className}`.trim()}
    >
      <div className="flex items-start gap-2.5 min-w-0">
        <Icon className={`h-4 w-4 shrink-0 mt-0.5 ${cfg.iconColor}`} aria-hidden="true" />
        <div className="space-y-0.5 min-w-0 leading-relaxed">
          {title && <p className="font-semibold">{title}</p>}
          {message && <p>{message}</p>}
          {children}
        </div>
      </div>

      {(action || onDismiss) && (
        <div className="flex items-center gap-2 shrink-0">
          {action}
          {onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Dismiss notification"
              className="p-1 rounded-[var(--rf-radius-control)] opacity-75 hover:opacity-100 hover:bg-black/5 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rf-accent)]"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
