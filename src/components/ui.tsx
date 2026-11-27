'use client';
// Small shared pieces: a modal window like the old tracker's, and a delete confirmation.
import { useEffect, type ReactNode } from 'react';

export function Modal({ title, onClose, children, footer, size = 'sm', sub }: {
  title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; size?: 'sm' | 'md' | 'lg'; sub?: ReactNode;
}) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="mo" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`mo-card ${size}`} role="dialog" aria-modal="true">
        <div className="mo-h">
          <div><div className="mo-t">{title}</div>{sub && <div className="mo-sub">{sub}</div>}</div>
          <button className="mo-x" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="mo-b">{children}</div>
        {footer && <div className="mo-f">{footer}</div>}
      </div>
    </div>
  );
}

export function ConfirmDelete({ what, onCancel, onConfirm }: { what: ReactNode; onCancel: () => void; onConfirm: () => void }) {
  return (
    <Modal title="Confirm Delete" onClose={onCancel}
      footer={<><button className="btn" onClick={onCancel}>Cancel</button><button className="btn danger-solid" onClick={onConfirm}>Delete</button></>}>
      <p style={{ margin: 0, lineHeight: 1.6 }}>Delete {what}?</p>
    </Modal>
  );
}

/** Only http(s) links are opened. Bare www. links get https://. */
export function safeUrl(u: unknown): string {
  const s = String(u || '').trim();
  if (/^https?:\/\//i.test(s)) return s;
  if (/^www\./i.test(s)) return 'https://' + s;
  return '';
}

export const money = (n: unknown) => {
  const v = typeof n === 'number' ? n : parseFloat(String(n ?? '').replace(/[^0-9.\-]/g, ''));
  return isFinite(v) && v ? '$' + Math.round(v).toLocaleString() : '$0';
};
export const num = (v: unknown) => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(/[^0-9.\-]/g, ''));
  return isFinite(n) ? n : 0;
};
