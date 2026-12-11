// Cut list for the lumber yard: the pieces to cut (CNC-exported layers only: no room, hardware or
// notes), identical sizes merged, and each sheet laid out with straight panel-saw cuts.
// Rendered by cutlist.html (GET /api/cutlist), printed or saved as PDF from the browser.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (v) => String(+(+v).toFixed(2));

export const CUT_TEXT = {
  es: { title: 'Lista de cortes', material: 'Material', sheets: n => `${n} placa${n === 1 ? '' : 's'}`, of: 'de',
        piece: 'Pieza', qty: 'Cant.', length: 'Largo', width: 'Ancho', what: 'Qué es', notes: 'Notas',
        total: (n, m2) => `${n} piezas · ${m2} m²`, sheet: 'Placa', used: 'aprovechada',
        cut: (k, t) => `Medidas finales en mm (largo × ancho). Sierra de ${k} mm y refilado de ${t} mm por lado ya contemplados.`,
        twins: 'Piezas iguales cortadas en el mismo sentido (veta).',
        notRect: (l, w) => `Cortar rectángulo ${l} × ${w}: las muescas las hago yo`,
        holes: n => `${n} agujero${n === 1 ? '' : 's'} (los hago yo)`, pockets: n => `${n} cazoleta${n === 1 ? '' : 's'}/rebaje${n === 1 ? '' : 's'} (los hago yo)`,
        tooBig: 'No entran en la placa', date: 'Fecha',
        print: 'Imprimir / guardar PDF', layout: 'Plano de corte', shapes: 'Piezas con recortes (medidas desde los bordes)',
        drawings: 'Piezas (medidas desde los bordes)' },
  en: { title: 'Cut list', material: 'Material', sheets: n => `${n} sheet${n === 1 ? '' : 's'}`, of: 'of',
        piece: 'Piece', qty: 'Qty', length: 'Length', width: 'Width', what: 'What it is', notes: 'Notes',
        total: (n, m2) => `${n} pieces · ${m2} m²`, sheet: 'Sheet', used: 'used',
        cut: (k, t) => `Finished sizes in mm (length × width). ${k} mm saw kerf and ${t} mm edge trim per side allowed for.`,
        twins: 'Identical pieces cut the same way round (grain).',
        notRect: (l, w) => `Cut a ${l} × ${w} rectangle: I'll make the notches`,
        holes: n => `${n} hole${n === 1 ? '' : 's'} (I'll drill)`, pockets: n => `${n} pocket${n === 1 ? '' : 's'} (I'll make)`,
        tooBig: "Don't fit a sheet", date: 'Date',
        print: 'Print / save PDF', layout: 'Cutting layout', shapes: 'Pieces with cut-outs (sizes from the edges)',
        drawings: 'Pieces (sizes from the edges)' },
};

/** What the printout holds; every field can come from the dialog / the URL. */
export const CUT_DEFAULTS = { lang: 'es', orient: 'landscape', table: true, notes: true, plans: true,
                              draw: 'shaped', per: 'page' };

/** {title, css, body} of the printout for a /api/cutlist result. opts (CUT_DEFAULTS): lang "es" | "en";
 *  orient "landscape" | "portrait"; table, notes (the notes column), plans (one cutting plan per sheet):
 *  booleans; draw: which pieces get a dimensioned drawing, "none" | "shaped" (not plain rectangles) |
 *  "all"; per: "page" (each drawing on its own page) | "compact" (several per page). */
export function renderCutList(data, opts = {}) {
  opts = { ...CUT_DEFAULTS, ...opts };
  const t = CUT_TEXT[opts.lang] || CUT_TEXT.es;
  const n = (v) => fmt(v);
  const m = data.material || {};
  const count = data.rows.reduce((a, r) => a + r.qty, 0);
  const head = `<header><h1>${esc(data.title || '')} — ${t.title}</h1>
    <div class="meta"><b>${t.material}:</b> ${esc(m.name || '')}${m.thickness ? ` · ${n(m.thickness)} mm` : ''} ·
      <b>${t.sheets(data.sheets.length)}</b> ${t.of} ${n(data.sheet[0])} × ${n(data.sheet[1])} · ${t.total(count, n(data.area_m2))} ·
      ${t.date}: ${new Date().toLocaleDateString(opts.lang)}</div></header>`;
  const rows = data.rows.map(r => {
    const notes = [!r.rect && t.notRect(n(r.length), n(r.width)), r.holes && t.holes(r.holes), r.pockets && t.pockets(r.pockets)].filter(Boolean);
    return `<tr class="${data.too_big.includes(r.n) ? 'big' : ''}"><td class="num">${r.n}</td><td class="q">${r.qty}</td>
      <td class="dim">${n(r.length)}</td><td class="dim">${n(r.width)}</td><td>${esc(r.names.join(', '))}</td>${opts.notes ? `<td class="notes">${notes.join(' · ')}</td>` : ''}</tr>`;
  }).join('');
  const table = `<table><thead><tr><th>${t.piece}</th><th>${t.qty}</th><th>${t.length}</th><th>${t.width}</th><th>${t.what}</th>${opts.notes ? `<th>${t.notes}</th>` : ''}</tr></thead>
    <tbody>${rows}</tbody></table>
    <p class="small">${t.cut(n(data.kerf), n(data.trim))} ${t.twins}</p>
    ${data.too_big.length ? `<p class="warn">${t.tooBig}: ${data.too_big.join(', ')}</p>` : ''}`;
  // Pieces that aren't plain rectangles: their shape with chained dimensions along the top (every
  // corner's distance across) and the left side (every corner's distance down), so notches can be
  // marked from the edges.
  const sketch = (r) => {
    const pts = r.outline || [[0, 0], [r.length, 0], [r.length, r.width], [0, r.width]];
    const W = Math.max(...pts.map(p => p[0])), H = Math.max(...pts.map(p => p[1]));
    const uniq = (vs) => [...new Set(vs.map(v => Math.round(v * 10) / 10))].sort((a, b) => a - b);
    const xs = uniq(pts.map(p => p[0])), ys = uniq(pts.map(p => p[1]));
    const fs = Math.max(W, H) / 38, off = fs * 2.2;
    const chain = (vals, horiz) => vals.slice(1).map((v, i) => {
      const a = vals[i], mid = (a + v) / 2, len = fmt(v - a);
      if (horiz) return `<line x1="${a}" y1="${-off}" x2="${v}" y2="${-off}" class="dim"/><line x1="${v}" y1="${-off - fs * 0.6}" x2="${v}" y2="0" class="ext"/>
        <text x="${mid}" y="${-off - fs * 0.35}" font-size="${fs}" text-anchor="middle">${len}</text>`;
      return `<line x1="${-off}" y1="${a}" x2="${-off}" y2="${v}" class="dim"/><line x1="${-off - fs * 0.6}" y1="${v}" x2="0" y2="${v}" class="ext"/>
        <text x="${-off - fs * 0.35}" y="${mid}" font-size="${fs}" text-anchor="middle" transform="rotate(-90 ${-off - fs * 0.35} ${mid})">${len}</text>`;
    }).join('');
    const start = `<line x1="0" y1="${-off - fs * 0.6}" x2="0" y2="0" class="ext"/><line x1="${-off - fs * 0.6}" y1="0" x2="0" y2="0" class="ext"/>`;
    const total = `<text x="${W / 2}" y="${H + fs * 1.6}" font-size="${fs * 1.1}" text-anchor="middle" font-weight="700">${fmt(W)} × ${fmt(H)}</text>`;
    return `<div class="sketch"><h3>${r.n} · ${esc(r.names.join(', '))}</h3>
      <svg viewBox="${-off - fs * 2} ${-off - fs * 2} ${W + off + fs * 4} ${H + off + fs * 4.5}" xmlns="http://www.w3.org/2000/svg">
      <polygon points="${pts.map(p => p.join(',')).join(' ')}" class="piece"/>${start}${chain(xs, true)}${chain(ys, false)}${total}</svg></div>`;
  };
  const drawn = opts.draw === 'all' ? data.rows : opts.draw === 'shaped' ? data.rows.filter(r => !r.rect && r.outline) : [];
  const shapes = drawn.length ? `<section class="shapes ${opts.per}"><h2>${opts.draw === 'all' ? t.drawings : t.shapes}</h2>
    <div class="sketches">${drawn.map(sketch).join('')}</div></section>` : '';
  const [SW, SH] = data.sheet;
  const sheetSvg = (s) => {
    const parts = s.pieces.map(p => {
      const cx = p.x + p.w / 2, cy = p.y + p.h / 2;
      const vertical = p.h > p.w * 1.6 && p.w < 160;       // narrow standing strip: write along it
      const along = vertical ? p.h : p.w, across = vertical ? p.w : p.h;
      const fs = Math.max(14, Math.min(60, across * 0.32, along / 7));
      const dims = `${n(p.rotated ? p.h : p.w)} × ${n(p.rotated ? p.w : p.h)}`;
      const one = across < fs * 2.6;
      const label = one ? `<text font-size="${fs}" text-anchor="middle" dominant-baseline="central"><tspan font-weight="700">${p.n}</tspan>  ${dims}</text>`
        : `<text font-size="${fs * 1.5}" font-weight="700" text-anchor="middle" y="${-fs * 0.35}">${p.n}</text>
           <text font-size="${fs}" text-anchor="middle" y="${fs * 1.0}">${dims}</text>`;
      return `<g><rect x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" class="piece"/>
        <g transform="translate(${cx} ${cy})${vertical ? ' rotate(-90)' : ''}">${label}</g></g>`;
    }).join('');
    return `<svg viewBox="-60 -60 ${SW + 120} ${SH + 140}" xmlns="http://www.w3.org/2000/svg">
      <rect x="0" y="0" width="${SW}" height="${SH}" class="sheet"/>
      ${data.trim ? `<rect x="${data.trim}" y="${data.trim}" width="${SW - 2 * data.trim}" height="${SH - 2 * data.trim}" class="trim"/>` : ''}
      ${parts}
      <text x="${SW / 2}" y="${SH + 55}" font-size="36" text-anchor="middle">${n(SW)}</text>
      <text x="-22" y="${SH / 2}" font-size="36" text-anchor="middle" transform="rotate(-90 -22 ${SH / 2})">${n(SH)}</text></svg>`;
  };
  const sheets = data.sheets.map((s, i) => `<section class="sheetpage"><h2>${t.layout} — ${t.sheet} ${i + 1} ${t.of} ${data.sheets.length}
      <span>(${Math.round(s.used * 100)}% ${t.used})</span></h2>${sheetSvg(s)}</section>`).join('');
  const css = `
    header h1 { font-size: 17pt; margin: 0 0 4px; } .meta { font-size: 10pt; color: #333; margin-bottom: 10px; }
    table { border-collapse: collapse; width: 100%; font-size: 11pt; }
    th, td { border: 1px solid #999; padding: 5px 7px; text-align: left; vertical-align: top; }
    th { background: #eee; } td.num { font-weight: 700; text-align: center; width: 3em; } td.q { text-align: center; width: 3em; font-weight: 700; }
    td.dim { text-align: right; width: 5em; font-variant-numeric: tabular-nums; font-weight: 700; } td.notes { font-size: 9.5pt; color: #333; }
    tr.big td { background: #fde2e2; } .small { font-size: 9pt; color: #444; } .warn { color: #b91c1c; font-weight: 700; }
    @page { size: A4 ${opts.orient === 'portrait' ? 'portrait' : 'landscape'}; margin: 10mm; }
    .sheetpage { break-before: page; height: ${opts.orient === 'portrait' ? 270 : 185}mm; display: flex; flex-direction: column; }
    .sheetpage h2 { font-size: 14pt; margin: 0 0 6px; } .sheetpage h2 span { font-weight: 400; color: #555; font-size: 11pt; }
    .sheetpage svg { flex: 1; width: 100%; min-height: 0; }
    .sheet { fill: #fbf6ec; stroke: #111; stroke-width: 3; } .trim { fill: none; stroke: #999; stroke-width: 2; stroke-dasharray: 12 8; }
    .piece { fill: #e7c995; stroke: #111; stroke-width: 3; }
    .shapes { break-before: page; } .shapes h2 { font-size: 14pt; margin: 0 0 6px; }
    .sketch { break-inside: avoid; margin-bottom: 8mm; } .sketch h3 { font-size: 12pt; margin: 0 0 4px; }
    .sketch svg { width: 100%; max-height: ${opts.orient === 'portrait' ? 230 : 150}mm; } .sketch .piece { stroke-width: 2; }
    .shapes.page .sketch + .sketch { break-before: page; }
    .shapes.compact .sketches { display: grid; grid-template-columns: repeat(${opts.orient === 'portrait' ? 2 : 3}, 1fr); gap: 6mm; }
    .shapes.compact .sketch { margin: 0; } .shapes.compact .sketch h3 { font-size: 10pt; }
    .shapes.compact .sketch svg { max-height: 80mm; }
    .dim { stroke: #b45309; stroke-width: 1.5; } .ext { stroke: #b45309; stroke-width: 1; stroke-dasharray: 4 3; } svg text { font-family: -apple-system, system-ui, sans-serif; fill: #111; }`;
  const body = head + (opts.table ? table : '') + shapes + (opts.plans ? sheets : '');
  return { title: `${data.title || ''} — ${t.title}`, css, body };
}
