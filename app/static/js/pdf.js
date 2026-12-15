// Mini-générateur PDF texte (pur JS, aucune dépendance) : produit un PDF 1.4
// valide (table xref) avec texte Helvetica sur plusieurs pages si besoin.

const PAGE_W = 595; // A4 points
const PAGE_H = 842;
const MARGIN = 56;
const LINE_H = 14;
const FONT_SIZE = 10;

function esc(s) {
  return String(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function wrap(text, maxChars) {
  const words = String(text).split(' ');
  const lines = [];
  let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > maxChars && cur) {
      lines.push(cur.trim());
      cur = w;
    } else {
      cur += ' ' + w;
    }
  }
  if (cur.trim()) lines.push(cur.trim());
  return lines.length ? lines : [''];
}

// lines: tableau de {text, bold?} — retourne un Buffer/Uint8Array PDF
export function buildPdf(title, lines) {
  const charsPerLine = Math.floor((PAGE_W - 2 * MARGIN) / (FONT_SIZE * 0.5));
  const perPage = Math.floor((PAGE_H - 2 * MARGIN - 30) / LINE_H);
  const pages = [];
  let cur = [`${title}`.toUpperCase(), ''];
  for (const ln of lines) {
    for (const w of wrap(ln.text ?? ln, charsPerLine)) {
      cur.push(w);
      if (cur.length >= perPage) { pages.push(cur); cur = []; }
    }
  }
  if (cur.length) pages.push(cur);
  if (!pages.length) pages.push([title]);

  const objects = [];
  const addObj = (body) => { objects.push(body); return objects.length; }; // 1-based

  const fontObj = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const pageObjs = [];
  const contentObjs = [];
  for (const pageLines of pages) {
    let y = PAGE_H - MARGIN;
    let stream = 'BT\n';
    stream += `/F1 ${FONT_SIZE + 4} Tf\n${MARGIN} ${y} Td\n(${esc(pageLines[0])}) Tj\n`;
    y -= LINE_H * 1.6;
    stream += `/F1 ${FONT_SIZE} Tf\n`;
    for (const l of pageLines.slice(1)) {
      y -= LINE_H;
      stream += `${MARGIN} ${y} Td\n(${esc(l)}) Tj\n`;
    }
    stream += 'ET';
    const contentObj = addObj(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    contentObjs.push(contentObj);
    const pageObj = addObj(
      `<< /Type /Page /Parent PARENT /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] ` +
      `/Resources << /Font << /F1 ${fontObj} 0 R >> >> /Contents ${contentObj} 0 R >>`
    );
    pageObjs.push(pageObj);
  }
  const kids = pageObjs.map((p) => `${p} 0 R`).join(' ');
  const pagesObj = addObj(`<< /Type /Pages /Kids [${kids}] /Count ${pageObjs.length} >>`);
  for (const p of pageObjs) objects[p - 1] = objects[p - 1].replace('PARENT', `${pagesObj} 0 R`);
  const catalogObj = addObj(`<< /Type /Catalog /Pages ${pagesObj} 0 R >>`);

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefPos = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogObj} 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
  return new TextEncoder().encode(pdf);
}

export function downloadBlob(filename, blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
