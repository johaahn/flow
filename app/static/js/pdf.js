// Mini-générateur PDF texte (pur JS, aucune dépendance) : produit un PDF 1.4
// valide (table xref) avec texte sur plusieurs pages si besoin.
// EF-64 : options { couleur (#RRGGBB), police (helvetica|times|courier) }.
// EF-65 : option logo { data (Uint8Array), type (image/png|image/jpeg), width, height }
//         embarqué en XObject (PNG via FlateDecode+Predictor 15, JPEG via DCTDecode).
// Notes de frais : option annexes [{ data, type, label }] — chaque annexe est une
// page dédiée avec son libellé (ex. « Annexe 1 — Péage 23/05") et l'image à l'échelle.

const PAGE_W = 595; // A4 points
const PAGE_H = 842;
const MARGIN = 56;
const LINE_H = 14;
const FONT_SIZE = 10;

const FONTS = {
  helvetica: ['Helvetica', 'Helvetica-Bold'],
  times: ['Times-Roman', 'Times-Bold'],
  courier: ['Courier', 'Courier-Bold'],
};

function esc(s) {
  return String(s).replace(/\\\\/g, '\\\\\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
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

function hexToRgb01(hex) {
  const n = parseInt(String(hex).slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

// --- Décodage léger du logo ---
// PNG : on embarque les données IDAT telles quelles (FlateDecode + Predictor 15).
function parsePng(bytes) {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) if (bytes[i] !== sig[i]) throw new Error('PNG invalide');
  let pos = 8;
  let width = 0, height = 0, bitDepth = 0, colorType = 0;
  const idat = [];
  while (pos + 8 <= bytes.length) {
    const len = (bytes[pos] << 24 | bytes[pos + 1] << 16 | bytes[pos + 2] << 8 | bytes[pos + 3]) >>> 0;
    const type = String.fromCharCode(bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]);
    if (type === 'IHDR') {
      width = (bytes[pos + 8] << 24 | bytes[pos + 9] << 16 | bytes[pos + 10] << 8 | bytes[pos + 11]) >>> 0;
      height = (bytes[pos + 12] << 24 | bytes[pos + 13] << 16 | bytes[pos + 14] << 8 | bytes[pos + 15]) >>> 0;
      bitDepth = bytes[pos + 16];
      colorType = bytes[pos + 17];
    } else if (type === 'IDAT') {
      idat.push(bytes.subarray(pos + 8, pos + 8 + len));
    } else if (type === 'IEND') break;
    pos += 12 + len;
  }
  if (!width || !height || bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) {
    throw new Error('PNG non supporté (8 bits, RGB ou RGBA uniquement)');
  }
  const colors = colorType === 6 ? 4 : 3;
  const total = idat.reduce((s, c) => s + c.length, 0);
  const raw = new Uint8Array(total);
  let off = 0;
  for (const c of idat) { raw.set(c, off); off += c.length; }
  return { data: raw, width, height, colors };
}

// lines: tableau de {text, bold?} — retourne un Uint8Array PDF
export function buildPdf(title, lines, opts = {}) {
  const couleur = opts.couleur || '#1f2937';
  const police = FONTS[opts.police] ? opts.police : 'helvetica';
  const [baseFont, boldFont] = FONTS[police];
  const [cr, cg, cb] = hexToRgb01(couleur);
  const charsPerLine = Math.floor((PAGE_W - 2 * MARGIN) / (FONT_SIZE * 0.5));
  const perPage = Math.floor((PAGE_H - 2 * MARGIN - 30) / LINE_H);
  const pages = [];
  let cur = [{ text: `${title}`.toUpperCase(), bold: true }, { text: '' }];
  for (const ln of lines) {
    for (const w of wrap(ln.text ?? ln, charsPerLine)) {
      cur.push({ text: w, bold: !!ln.bold });
      if (cur.length >= perPage) { pages.push(cur); cur = []; }
    }
  }
  if (cur.length) pages.push(cur);
  if (!pages.length) pages.push([{ text: title, bold: true }]);

  const objects = [];
  const addObj = (body) => { objects.push(body); return objects.length; }; // 1-based

  const fontObj = addObj(`<< /Type /Font /Subtype /Type1 /BaseFont /${baseFont} >>`);
  const fontBoldObj = addObj(`<< /Type /Font /Subtype /Type1 /BaseFont /${boldFont} >>`);

  // --- images embarquées en XObject (logo EF-65 + annexes notes de frais) ---
  const images = []; // { name, num, w, h }
  const registerImage = (bytes, type, w, h) => {
    let img;
    if (type === 'image/jpeg') {
      img = { filter: '/DCTDecode', colorspace: '/DeviceRGB', data: bytes, w, h };
    } else {
      const p = parsePng(bytes);
      img = {
        filter: '/FlateDecode', colorspace: '/DeviceRGB',
        data: p.data, w: p.width, h: p.height,
        decodeParms: `<< /Predictor 15 /Colors ${p.colors} /BitsPerComponent 8 /Columns ${p.width} >>`,
      };
    }
    const extra = img.filter === '/DCTDecode'
      ? `/Filter /DCTDecode /ColorSpace ${img.colorspace} /BitsPerComponent 8 /Width ${img.w} /Height ${img.h}`
      : `/Filter /FlateDecode /DecodeParms ${img.decodeParms} /ColorSpace ${img.colorspace} /BitsPerComponent 8 /Width ${img.w} /Height ${img.h}`;
    const name = `Im${images.length + 1}`;
    const num = addObj({ binary: true, dict: `<< /Type /XObject /Subtype /Image ${extra} >>`, data: img.data });
    images.push({ name, num, w: img.w, h: img.h });
    return images[images.length - 1];
  };
  if (opts.logo && opts.logo.data) {
    registerImage(opts.logo.data, opts.logo.type, opts.logo.width || 100, opts.logo.height || 100);
  }
  const annexImages = [];
  for (const a of (opts.annexes || [])) {
    if (!a.data || (a.type !== 'image/png' && a.type !== 'image/jpeg')) continue;
    annexImages.push({ ...registerImage(a.data, a.type, a.width || 800, a.height || 600), label: a.label || '' });
  }
  const logoImg = (opts.logo && opts.logo.data) ? images[0] : null;

  const pageObjs = [];
  const contentObjs = [];
  const xobjectRes = images.length
    ? ` /XObject << ${images.map((im) => `/${im.name} ${im.num} 0 R`).join(' ')} >>`
    : '';
  for (const pageLines of pages) {
    let y = PAGE_H - MARGIN;
    let stream = `BT\n${cr.toFixed(4)} ${cg.toFixed(4)} ${cb.toFixed(4)} rg\n`;
    stream += `/F2 ${FONT_SIZE + 4} Tf\n${MARGIN} ${y} Td\n(${esc(pageLines[0].text)}) Tj\n`;
    y -= LINE_H * 1.6;
    stream += `/F1 ${FONT_SIZE} Tf\n`;
    for (const l of pageLines.slice(1)) {
      y -= LINE_H;
      stream += `${MARGIN} ${y} Td\n(${esc(l.text)}) Tj\n`;
    }
    stream += 'ET';
    // logo en en-tête (à droite), dessiné hors du bloc texte
    if (logoImg) {
      const h = 48, w = logoImg.w * (h / logoImg.h);
      stream += `\nq ${w.toFixed(2)} 0 0 ${h} ${(PAGE_W - MARGIN - w).toFixed(2)} ${(PAGE_H - MARGIN - h + 8).toFixed(2)} cm /${logoImg.name} Do Q`;
    }
    const contentObj = addObj(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    contentObjs.push(contentObj);
    const resources = `/Resources << /Font << /F1 ${fontObj} 0 R /F2 ${fontBoldObj} 0 R >>${xobjectRes} >>`;
    const pageObj = addObj(
      `<< /Type /Page /Parent PARENT /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] ` +
      `${resources} /Contents ${contentObj} 0 R >>`
    );
    pageObjs.push(pageObj);
  }
  // --- pages annexes : une page par image, libellé en tête, image à l'échelle ---
  for (const a of annexImages) {
    const maxW = PAGE_W - 2 * MARGIN;
    const maxH = PAGE_H - 2 * MARGIN - 60;
    const scale = Math.min(maxW / a.w, maxH / a.h, 2);
    const w = a.w * scale, h = a.h * scale;
    const x = MARGIN + (maxW - w) / 2;
    const y = MARGIN;
    let stream = `BT\n${cr.toFixed(4)} ${cg.toFixed(4)} ${cb.toFixed(4)} rg\n/F2 ${FONT_SIZE + 2} Tf\n${MARGIN} ${PAGE_H - MARGIN} Td\n(${esc(a.label)}) Tj\nET\n`;
    stream += `q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)} cm /${a.name} Do Q`;
    const contentObj = addObj(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    const pageObj = addObj(
      `<< /Type /Page /Parent PARENT /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] ` +
      `/Resources << /Font << /F1 ${fontObj} 0 R /F2 ${fontBoldObj} 0 R >>${xobjectRes} >> /Contents ${contentObj} 0 R >>`
    );
    pageObjs.push(pageObj);
  }
  const kids = pageObjs.map((p) => `${p} 0 R`).join(' ');
  const pagesObj = addObj(`<< /Type /Pages /Kids [${kids}] /Count ${pageObjs.length} >>`);
  for (const p of pageObjs) objects[p - 1] = objects[p - 1].replace('PARENT', `${pagesObj} 0 R`);
  const catalogObj = addObj(`<< /Type /Catalog /Pages ${pagesObj} 0 R >>`);

  // assemblage binaire (offsets en octets, requis si logo embarqué)
  const enc = new TextEncoder();
  const parts = [enc.encode('%PDF-1.4\n')];
  const offsets = [0];
  let len = parts[0].length;
  for (let i = 0; i < objects.length; i++) {
    offsets.push(len);
    const o = objects[i];
    if (typeof o === 'object' && o.binary) {
      const head = enc.encode(`${i + 1} 0 obj\n${o.dict}\nstream\n`);
      const tail = enc.encode(`\nendstream\nendobj\n`);
      parts.push(head, o.data, tail);
      len += head.length + o.data.length + tail.length;
    } else {
      const chunk = enc.encode(`${i + 1} 0 obj\n${o}\nendobj\n`);
      parts.push(chunk);
      len += chunk.length;
    }
  }
  const xrefPos = len;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogObj} 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
  parts.push(enc.encode(xref));
  const out = new Uint8Array(len + enc.encode(xref).length);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}

export function downloadBlob(filename, blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
