// CSV helpers for Search Console exports. The separator (comma or semicolon) is detected from the header line,
// quotes are supported, a BOM is tolerated.

export function parseCsv(text, delim) {
  text = String(text).replace(/^\uFEFF/, '');
  if (!delim) {
    const first = text.split(/\r?\n/, 1)[0] || '';
    delim = (first.match(/;/g) || []).length > (first.match(/,/g) || []).length ? ';' : ',';
  }
  const rows = [];
  let row = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === delim) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      if (row.some((x) => x !== '')) rows.push(row);
      row = [];
    } else cell += c;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

const clean = (v) => String(v).replace(/[\s %]/g, '');
// Counts are integers: every separator is a thousands separator ("1,234", "1.234", "1 234").
export const int = (v) => Number(clean(v).replace(/[.,]/g, '')) || 0;
// Ratios and positions: the LAST separator is the decimal one ("12,3", "1.234,5", "1,234.5", "2.5%").
export const dec = (v) => {
  let s = clean(v);
  const c = s.lastIndexOf(',');
  const d = s.lastIndexOf('.');
  if (c >= 0 && d >= 0) s = c > d ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (c >= 0) s = s.replace(',', '.');
  return Number(s) || 0;
};
