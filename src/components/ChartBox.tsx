'use client';
// One Chart.js chart on a canvas, rebuilt whenever its config changes.
import { useEffect, useRef } from 'react';
import Chart from 'chart.js/auto';
import type { ChartConfiguration } from 'chart.js';

export default function ChartBox({ config, height = 200, empty }: { config: ChartConfiguration | null; height?: number; empty?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const key = config ? JSON.stringify(config, (_k, v) => (typeof v === 'function' ? String(v) : v)) : '';
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!config) {
      const ctx = el.getContext('2d');
      if (ctx && empty) { ctx.clearRect(0, 0, el.width, el.height); ctx.fillStyle = '#9ca3af'; ctx.font = '12px sans-serif'; ctx.textAlign = 'center'; ctx.fillText(empty, el.width / 2, el.height / 2); }
      return;
    }
    const c = new Chart(el, config);
    return () => c.destroy();
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return <canvas ref={ref} height={height} />;
}
