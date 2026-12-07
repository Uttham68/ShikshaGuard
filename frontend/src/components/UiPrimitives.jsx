import React, { useEffect } from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

export const PageHeader = ({ eyebrow, title, subtitle, actions }) => (
  <header className="page-header">
    <div className="page-header-copy">
      {eyebrow && <div className="page-eyebrow">{eyebrow}</div>}
      <h1>{title}</h1>
      {subtitle && <p className="page-subtitle">{subtitle}</p>}
    </div>
    {actions && <div className="page-header-actions">{actions}</div>}
  </header>
);

export const KpiCard = ({ label, value, meta, icon, tone = 'default', badge }) => {
  const toneClass =
    tone === 'success'
      ? 'tone-success'
      : tone === 'warning'
        ? 'tone-warning'
        : tone === 'danger'
          ? 'tone-danger'
          : '';

  return (
    <div className="kpi-card">
      <div className="kpi-card-top">
        <span className="kpi-label">{label}</span>
        {icon && <div className={`kpi-icon-box ${toneClass}`}>{icon}</div>}
      </div>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '0.5rem' }}>
        <div className="kpi-value">{value}</div>
        {badge}
      </div>
      {meta && <div className="kpi-meta">{meta}</div>}
    </div>
  );
};

export const StatusBanner = ({ type = 'info', title, message, onDismiss }) => {
  if (!message && !title) return null;

  const variant =
    type === 'error'
      ? 'banner-error'
      : type === 'warning'
        ? 'banner-warning'
        : type === 'success'
          ? 'banner-success'
          : 'banner-info';

  const Icon =
    type === 'error'
      ? AlertCircle
      : type === 'warning'
        ? AlertTriangle
        : type === 'success'
          ? CheckCircle2
          : Info;

  return (
    <div className={`status-banner ${variant}`} role={type === 'error' ? 'alert' : 'status'}>
      <div className="status-banner-body">
        <Icon size={18} style={{ flexShrink: 0, marginTop: '2px' }} />
        <div>
          {title && <span className="status-banner-title">{title}</span>}
          {message && <span>{message}</span>}
        </div>
      </div>
      {onDismiss && (
        <button
          type="button"
          className="icon-button"
          style={{ width: '28px', height: '28px', borderRadius: '6px' }}
          onClick={onDismiss}
          aria-label="Dismiss message"
        >
          <X size={14} />
        </button>
      )}
    </div>
  );
};

export const EmptyState = ({ icon, title, description, action }) => (
  <div className="empty-state">
    {icon && <div className="empty-state-icon">{icon}</div>}
    <h3>{title}</h3>
    {description && <p>{description}</p>}
    {action && <div className="empty-state-action">{action}</div>}
  </div>
);

export const SkeletonKpiGrid = ({ count = 4 }) => {
  const gridClass = count === 3 ? 'kpi-grid kpi-grid-3' : count === 2 ? 'kpi-grid kpi-grid-2' : 'kpi-grid kpi-grid-4';
  return (
    <div className={gridClass} aria-busy="true" aria-label="Loading summary metrics">
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className="skeleton-card">
          <div className="skeleton-shimmer skeleton-line" style={{ width: '48%', marginBottom: '1rem' }} />
          <div className="skeleton-shimmer skeleton-line-lg" style={{ width: '36%', marginBottom: '0.85rem' }} />
          <div className="skeleton-shimmer skeleton-line" style={{ width: '68%' }} />
        </div>
      ))}
    </div>
  );
};

export const SkeletonTable = ({ rows = 5, cols = 5 }) => (
  <div className="data-table-wrap" style={{ padding: '1rem 1.25rem' }} aria-busy="true" aria-label="Loading table">
    <div style={{ display: 'grid', gap: '0.9rem' }}>
      {Array.from({ length: rows }).map((_, r) => (
        <div
          key={r}
          style={{
            display: 'grid',
            gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
            gap: '1rem',
            paddingBottom: r === rows - 1 ? 0 : '0.9rem',
            borderBottom: r === rows - 1 ? 'none' : '1px solid var(--border-subtle)',
          }}
        >
          {Array.from({ length: cols }).map((__, c) => (
            <div
              key={c}
              className="skeleton-shimmer skeleton-line"
              style={{ width: c === 0 ? '60%' : c === cols - 1 ? '50%' : '82%' }}
            />
          ))}
        </div>
      ))}
    </div>
  </div>
);

export const SkeletonCards = ({ count = 3 }) => (
  <div style={{ display: 'grid', gap: '1rem' }} aria-busy="true" aria-label="Loading cards">
    {Array.from({ length: count }).map((_, idx) => (
      <div key={idx} className="skeleton-card" style={{ display: 'grid', gap: '0.85rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem' }}>
          <div className="skeleton-shimmer" style={{ width: '40px', height: '40px', borderRadius: '8px' }} />
          <div style={{ flex: 1, display: 'grid', gap: '0.45rem' }}>
            <div className="skeleton-shimmer skeleton-line" style={{ width: '34%' }} />
            <div className="skeleton-shimmer skeleton-line" style={{ width: '20%' }} />
          </div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '0.85rem' }}>
          <div className="skeleton-shimmer skeleton-line" style={{ width: '70%' }} />
          <div className="skeleton-shimmer skeleton-line" style={{ width: '55%' }} />
          <div className="skeleton-shimmer skeleton-line" style={{ width: '65%' }} />
        </div>
      </div>
    ))}
  </div>
);

export const SkeletonPanel = ({ height = 220 }) => (
  <div className="section-card" aria-busy="true" aria-label="Loading content">
    <div className="skeleton-shimmer skeleton-line" style={{ width: '32%', marginBottom: '1rem' }} />
    <div className="skeleton-shimmer" style={{ width: '100%', height: `${height}px`, borderRadius: '10px' }} />
  </div>
);

export const ConfirmDialog = ({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'danger',
  loading = false,
  onConfirm,
  onCancel,
}) => {
  useEffect(() => {
    if (!open) return undefined;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && !loading) {
        onCancel?.();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, loading, onCancel]);

  if (!open) return null;

  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      onClick={() => {
        if (!loading) onCancel?.();
      }}
    >
      <div className="modal-dialog confirm-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <div
              className={`kpi-icon-box ${tone === 'danger' ? 'tone-danger' : 'tone-warning'}`}
              style={{ width: '36px', height: '36px' }}
            >
              <AlertTriangle size={18} />
            </div>
            <h3 id="confirm-dialog-title">{title}</h3>
          </div>
          <button
            type="button"
            className="icon-button"
            style={{ width: '32px', height: '32px' }}
            onClick={onCancel}
            disabled={loading}
            aria-label="Close confirmation dialog"
          >
            <X size={16} />
          </button>
        </div>

        <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.9rem', lineHeight: 1.6 }}>
          {description}
        </p>

        <div className="modal-footer">
          <button type="button" className="btn" onClick={onCancel} disabled={loading}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`btn ${tone === 'danger' ? 'btn-danger' : 'btn-primary'}`}
            onClick={onConfirm}
            disabled={loading}
          >
            {loading ? 'Processing...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
