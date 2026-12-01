'use client';
// Dispo map on the Territory tab: a pin per Dispo deal (colored by status), the map key, status chips, a side list
// (list / by zip / by city) and "Find missing pins", which looks addresses up with the free OpenStreetMap service.
// Same look and rules as the old app's map.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useMemo, useRef, useState } from 'react';
import type * as Leaflet from 'leaflet';
import 'leaflet/dist/leaflet.css';
import * as X from '@/lib/dispo';
import { STAGES, usDate, type Deal } from '@/lib/dealModel';
import { safeUrl } from './ui';
import type { UpdateDeal } from './DealTools';

type D = Deal & Record<string, any>;
const ORDER = ['active', 'pending'] as const; // closed / dead deals are not in Dispo
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
export const dspHasPin = (d: D) => X.dspNum(d.geo_lat) !== 0 && X.dspNum(d.geo_lng) !== 0;
function stageBadge(stage?: string) {
  const st = (STAGES as Record<string, any>)[String(stage || '')];
  if (!st) return `<span class="sbadge" style="background:var(--border);color:var(--text-muted);border:1px solid var(--border)">${esc(stage || '—')}</span>`;
  return `<span class="sbadge" style="background:${st.bg};color:${st.color};border:1px solid ${st.border}">${st.icon} ${esc(stage)}</span>`;
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

type Geo = { lat: number; lng: number; county: string; city: string; state: string; zip: string; approx?: boolean };
async function lookup(q: string): Promise<Geo | null> {
  const r = await fetch('https://nominatim.openstreetmap.org/search?format=json&limit=1&addressdetails=1&countrycodes=us&q=' + encodeURIComponent(q), { headers: { Accept: 'application/json' } });
  if (!r.ok) throw new Error('lookup failed');
  const j = await r.json(); if (!Array.isArray(j) || !j.length) return null;
  const h = j[0], a = h.address || {};
  const lat = parseFloat(h.lat), lng = parseFloat(h.lon);
  if (!isFinite(lat) || !isFinite(lng)) return null;
  return {
    lat, lng,
    county: String(a.county || '').replace(/\s*(County|Parish)$/i, ''),
    city: a.city || a.town || a.village || a.hamlet || '',
    state: String(a['ISO3166-2-lvl4'] || '').split('-')[1] || '',
    zip: a.postcode || '',
  };
}
// Exact street address first; if that misses, the city/state/zip so the deal still lands in the right area.
async function geocodeOne(d: D): Promise<Geo> {
  const addr = String(d.address || '').trim();
  let hit = await lookup(addr + ', USA');
  if (hit) return { ...hit, approx: false };
  const p = X.dspParseAddr(addr);
  const fallback = [p.city, p.state, p.zip].filter(Boolean).join(', ');
  if (fallback) {
    await sleep(1100);
    hit = await lookup(fallback + ', USA');
    if (hit) return { ...hit, approx: true };
  }
  throw new Error('no match');
}

export default function DispoMap({ all, q, money, update, onOpen, onMk, onDrill, say }: {
  all: D[]; q: string; money: boolean; update: UpdateDeal; onOpen: (id: string) => void; onMk: (id: string) => void;
  onDrill: (key: string) => void; say: (m: string) => void;
}) {
  const el = useRef<HTMLDivElement>(null);
  const L = useRef<typeof Leaflet | null>(null);
  const map = useRef<Leaflet.Map | null>(null);
  const layer = useRef<Leaflet.LayerGroup | null>(null);
  const markers = useRef<Record<string, Leaflet.Marker>>({});
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [status, setStatus] = useState<'all' | 'active' | 'pending'>('all');
  const [side, setSide] = useState<'list' | 'zip' | 'city'>('list');
  const [busy, setBusy] = useState('');
  const [fitKey, setFitKey] = useState(0);
  const cb = useRef({ onOpen, onMk }); cb.current = { onOpen, onMk };

  const list = useMemo(() => all.filter(d => (status === 'all' || X.dspStatus(d) === status) && X.dspMatch(d, q)), [all, status, q]);
  const pinned = useMemo(() => list.filter(dspHasPin), [list]);
  const missingAll = all.filter(d => !dspHasPin(d)).length;
  const cnt = (arr: D[]) => { const c: Record<string, number> = { all: arr.length, active: 0, pending: 0, sold: 0, dead: 0 }; arr.forEach(d => { c[X.dspStatus(d)]++; }); return c; };
  const allCnt = cnt(all), visCnt = cnt(list);

  // Load Leaflet in the browser only and build the map once.
  useEffect(() => {
    let dead = false;
    import('leaflet').then(mod => {
      if (dead || !el.current || map.current) return;
      const Lf = (mod as any).default || mod; L.current = Lf;
      const m = Lf.map(el.current, { zoomControl: false, maxBounds: [[14, -170], [84, -40]], maxBoundsViscosity: 1.0, minZoom: 3 }).setView([39.5, -98.35], 4);
      Lf.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', { attribution: '&copy; OpenStreetMap &copy; CARTO', maxZoom: 19 }).addTo(m);
      Lf.control.zoom({ position: 'topright' }).addTo(m); // top-left is under the status chips
      layer.current = Lf.layerGroup().addTo(m);
      map.current = m;
      // Popup buttons: one listener for "Open deal" and "Sheet".
      el.current.addEventListener('click', e => {
        const b = (e.target as HTMLElement).closest('[data-act]') as HTMLElement | null; if (!b) return;
        const id = b.dataset.id || '';
        if (b.dataset.act === 'open') cb.current.onOpen(id);
        if (b.dataset.act === 'mk') cb.current.onMk(id);
      });
      setTimeout(() => { m.invalidateSize(); setReady(true); }, 120);
    }).catch(() => setFailed(true));
    return () => { dead = true; map.current?.remove(); map.current = null; layer.current = null; };
  }, []);

  // Draw the pins whenever the deals or filters change.
  useEffect(() => {
    const Lf = L.current, m = map.current, lg = layer.current;
    if (!ready || !Lf || !m || !lg) return;
    lg.clearLayers(); markers.current = {};
    pinned.forEach(d => {
      const st = X.dspStatus(d), cc = X.dspCalc(d, money);
      const icon = Lf.divIcon({ className: '', html: `<div class="dsp-pin p-${st}"><span>${st[0].toUpperCase()}</span></div>`, iconSize: [24, 24], iconAnchor: [12, 24], popupAnchor: [0, -24] });
      const enc = encodeURIComponent(d.address || '');
      const drive = d.google_drive ? safeUrl(d.google_drive) : '';
      const html = `
        <div class="dsp-pop-a">${esc(d.address || '—')}</div>
        <div class="dsp-pop-l">${esc(X.dspAreaLine(d))}</div>
        ${d.geo_approx ? '<div style="font-size:10.5px;color:#b45309;font-weight:700;margin-bottom:5px">≈ Approximate — city level, exact address not found</div>' : ''}
        ${stageBadge(d.stage)}
        <div style="height:7px"></div>
        ${cc.contract ? `<div class="dsp-pop-r"><span>Contract</span><b>${X.dspMoney(cc.contract)}</b></div>` : ''}
        ${cc.asking ? `<div class="dsp-pop-r"><span>Buyer price</span><b>${X.dspMoney(cc.asking)}</b></div>` : ''}
        ${d.closing_date ? `<div class="dsp-pop-r"><span>Close by</span><b>${esc(usDate(d.closing_date))}</b></div>` : ''}
        <div class="dsp-pop-acts">
          ${drive ? `<a class="btn btn-sm btn-secondary" href="${esc(drive)}" target="_blank" rel="noopener noreferrer">📁 Drive</a>` : ''}
          <button class="btn btn-sm btn-secondary" data-act="mk" data-id="${esc(d.id)}">📋 Sheet</button>
          <button class="btn btn-sm btn-primary" data-act="open" data-id="${esc(d.id)}">Open deal</button>
        </div>
        <div class="dsp-pop-acts" style="margin-top:5px">
          <a class="btn btn-sm btn-secondary" href="https://www.zillow.com/homes/${enc}_rb/" target="_blank" rel="noopener noreferrer">🏠 Zillow</a>
          <a class="btn btn-sm btn-secondary" href="https://www.google.com/maps/search/?api=1&query=${enc}" target="_blank" rel="noopener noreferrer">📍 Google Maps</a>
        </div>`;
      const mk = Lf.marker([X.dspNum(d.geo_lat), X.dspNum(d.geo_lng)], { icon, title: d.address || '', riseOnHover: true }).bindPopup(html, { minWidth: 236 });
      mk.addTo(lg); markers.current[d.id] = mk;
    });
  }, [ready, pinned, money]);

  // Zoom to the visible pins on first load, when the filters change, and after finding pins.
  const pinKey = pinned.map(d => d.id).join(',');
  useEffect(() => {
    const m = map.current; if (!ready || !m) return;
    const b = pinned.map(d => [X.dspNum(d.geo_lat), X.dspNum(d.geo_lng)] as [number, number]);
    if (b.length) m.fitBounds(b, { padding: [55, 55], maxZoom: 13 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, status, q, fitKey]);
  const firstPins = useRef(false);
  useEffect(() => { if (ready && pinKey && !firstPins.current) { firstPins.current = true; setFitKey(k => k + 1); } }, [ready, pinKey]);

  function focus(d: D) {
    const m = map.current; if (!m) return;
    if (!dspHasPin(d)) return say('No map pin yet — use "Find missing pins"');
    m.flyTo([X.dspNum(d.geo_lat), X.dspNum(d.geo_lng)], 15, { duration: 0.7 });
    const mk = markers.current[d.id]; if (mk) setTimeout(() => mk.openPopup(), 700);
  }

  async function findMissing() {
    const todo = all.filter(d => !dspHasPin(d));
    if (!todo.length) return say('Every deal already has a pin');
    let ok = 0, fail = 0;
    for (let i = 0; i < todo.length; i++) {
      const d = todo[i];
      setBusy(`📍 Locating ${i + 1}/${todo.length}…`);
      try {
        const g = await geocodeOne(d);
        const err = await update(d.id, x => ({
          ...x, geo_lat: g.lat, geo_lng: g.lng, geo_approx: !!g.approx,
          ...(g.county ? { geo_county: g.county } : {}), ...(g.city ? { geo_city: g.city } : {}),
          ...(g.state ? { geo_state: g.state } : {}), ...(g.zip ? { geo_zip: g.zip } : {}),
        }));
        if (err) fail++; else ok++;
      } catch { fail++; }
      await sleep(1100); // be polite to the free lookup service
    }
    setBusy('');
    setFitKey(k => k + 1);
    say(`Pinned ${ok} deal${ok === 1 ? '' : 's'}${fail ? ` · ${fail} couldn't be found` : ''}`);
  }

  const S = X.DSP_ST;
  const row = (d: D) => {
    const st = X.dspStatus(d), cc = X.dspCalc(d, money), area = X.dspAreaLine(d);
    return (
      <div key={d.id} className={`dsp-mi s-${st}`} onClick={() => focus(d)}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="dsp-mi-a">{d.address || '—'}</div>
          <div className="dsp-mi-m" style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
            <span style={{ display: 'inline-block', width: 7, height: 7, borderRadius: '50%', background: S[st].color, flexShrink: 0 }} />
            {S[st].label}{side === 'list' && area ? ' · ' + area : ''}
          </div>
          {side === 'list' && !dspHasPin(d) ? <div className="dsp-mi-m" style={{ color: '#dc2626', fontWeight: 700 }}>⚠ Not pinned</div>
            : side === 'list' && d.geo_approx ? <div className="dsp-mi-m" style={{ color: '#b45309', fontWeight: 700 }}>≈ Approximate pin</div> : null}
        </div>
        {cc.asking ? <div className="dsp-mi-p">{X.dspShort(cc.asking)}</div> : null}
      </div>
    );
  };
  const byOrder = (a: D, b: D) => ORDER.indexOf(X.dspStatus(a) as any) - ORDER.indexOf(X.dspStatus(b) as any);
  let sideBody: React.ReactNode;
  if (!list.length) sideBody = <div className="dsp-empty">No deals match.</div>;
  else if (side === 'list') sideBody = [...list].sort(byOrder).map(row);
  else {
    const groups = new Map<string, D[]>(); const none: D[] = [];
    list.forEach(d => { const k = (X.dspGeo(d)[side] || '').trim(); if (!k) { none.push(d); return; } if (!groups.has(k)) groups.set(k, []); groups.get(k)!.push(d); });
    sideBody = <>
      {[...groups.entries()].sort((a, b) => b[1].length - a[1].length).map(([k, ds]) => (
        <div key={k}>
          <div className="dsp-group-hdr" onClick={() => onDrill(k)}>{side === 'zip' ? '📮' : '🏙'} {k}<span className="dsp-group-cnt">{ds.length}</span></div>
          {[...ds].sort(byOrder).map(row)}
        </div>
      ))}
      {none.length > 0 && <div><div className="dsp-group-hdr" style={{ cursor: 'default', opacity: 0.6 }}>No {side}<span className="dsp-group-cnt">{none.length}</span></div>{[...none].sort(byOrder).map(row)}</div>}
    </>;
  }

  return (
    <div style={{ marginBottom: 16 }}>
      {missingAll > 0 && (
        <div className="dsp-geo-bar">
          <span>⚠ {missingAll} deal{missingAll === 1 ? '' : 's'} not on the map yet.</span>
          <button className="btn btn-sm btn-secondary" disabled={!!busy} onClick={findMissing}>{busy || '📍 Find missing pins'}</button>
        </div>
      )}
      <div className="dsp-map-wrap" style={{ isolation: 'isolate' }}>{/* keeps the map under the deal panel and dialogs */}
        <div style={{ position: 'relative', minHeight: 0 }}>
          <div id="dspMap" ref={el} />
          {failed && <div className="dsp-empty" style={{ position: 'absolute', inset: 0 }}>Map library did not load — check your internet connection.</div>}
          <div className="dsp-map-filters">
            {([['all', 'All'], ...ORDER.map(s => [s, S[s].label])] as [string, string][]).map(([v, l]) => (
              <button key={v} className={`dsp-chip c-${v}${status === v ? ' on' : ''}`} onClick={() => setStatus(v as any)}>
                {v !== 'all' && <span className="dot" style={{ background: S[v].color }} />}{l} <span style={{ opacity: 0.7 }}>{allCnt[v]}</span>
              </button>
            ))}
          </div>
          <div className="dsp-legend">
            <h4>Map key</h4>
            {ORDER.map(s => <div key={s} className="dsp-lg-row"><span className="dsp-lg-dot" style={{ background: S[s].color }} />{S[s].label}<span className="n">{visCnt[s]}</span></div>)}
            {list.length - pinned.length > 0 && <div className="dsp-lg-row" style={{ marginTop: 5, paddingTop: 6, borderTop: '1px solid var(--border)', color: '#dc2626', fontSize: 10.5, fontWeight: 700 }}>{list.length - pinned.length} not pinned yet</div>}
          </div>
        </div>
        <div className="dsp-map-side">
          <div className="dsp-map-side-h" style={{ fontWeight: 800, fontSize: 12 }}>Deals <span style={{ color: 'var(--text-muted)' }}>({list.length})</span></div>
          <div className="dsp-side-views">
            {([['list', '☰ List'], ['zip', '📮 Zip'], ['city', '🏙 City']] as const).map(([k, l]) => <button key={k} className={`dsp-sview-btn${side === k ? ' on' : ''}`} onClick={() => setSide(k)}>{l}</button>)}
          </div>
          <div className="dsp-map-list">{sideBody}</div>
        </div>
      </div>
    </div>
  );
}
