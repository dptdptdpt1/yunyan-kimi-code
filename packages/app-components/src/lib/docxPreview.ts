const symbolGlyphs: Record<string, Readonly<Record<string, string>>> = {
  symbol: { '\uf0b7': '•' },
  wingdings: { '\uf0a7': '▪', '\uf076': '❖', '\uf0d8': '➢', '\uf0fc': '✓' },
};

const symbolFont = 'Arial, "PingFang SC", "Microsoft YaHei", sans-serif';

function glyphsForFont(fontFamily: string): Readonly<Record<string, string>> | undefined {
  const primary = fontFamily.split(',')[0]?.trim().replace(/^['"]|['"]$/g, '').toLowerCase();
  return primary ? symbolGlyphs[primary] : undefined;
}

function normalizeNumberingStyle(css: string): string {
  return css.replace(/(p\.docx-num-[\w-]+:{1,2}before\s*)\{([^{}]*)\}/g, (rule: string, selector: string, declarations: string) => {
    const font = declarations.match(/(?:^|;)\s*font-family\s*:\s*([^;]+)/i)?.[1];
    const glyphs = font ? glyphsForFont(font) : undefined;
    if (!glyphs) return rule;
    const content = declarations.match(/(?:^|;)\s*content\s*:\s*(["'])(.*?)\1\s*;/is)?.[2];
    if (content === undefined) return rule;
    const decoded = content.replace(/\\([\da-f]{1,6})(?:\r\n|[\t\n\r\f ])?/gi, (escape: string, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : escape;
    });
    if (!Array.from(decoded).some(char => glyphs[char]) || Array.from(decoded).some(char => !glyphs[char] && !/\s/u.test(char))) return rule;
    const normalized = Array.from(decoded).map(char => glyphs[char] ?? char).join('');
    const escaped = normalized.replace(/\t/g, '\\9 ').replace(/\r/g, '\\d ').replace(/\n/g, '\\a ').replace(/\f/g, '\\c ');
    return `${selector}{${declarations.replace(/(content\s*:\s*)(["']).*?\2\s*;/is, `$1"${escaped}";`).replace(/(font-family\s*:)\s*[^;]+/i, `$1 ${symbolFont}`)}}`;
  });
}

function markBands(items: Element[], first: string | false, last: string | false, odd: string, even: string): void {
  let band = 0;
  items.forEach((item, index) => {
    if (first && index === 0) item.classList.add(first);
    else if (last && index === items.length - 1 && items.length > 1) item.classList.add(last);
    else item.classList.add(band++ % 2 === 0 ? odd : even);
  });
}

function applyTableLook(container: HTMLElement): void {
  for (const table of container.querySelectorAll<HTMLTableElement>('table')) {
    const rows = Array.from(table.rows);
    if (rows.some((row) => row.classList.length > 0)) continue;
    const look = table.classList;
    markBands(rows, look.contains('first-row') && 'first-row', look.contains('last-row') && 'last-row', 'odd-row', 'even-row');
    for (const row of rows) {
      const cells = Array.from(row.cells);
      if (cells.some((cell) => cell.classList.length > 0)) continue;
      markBands(cells, look.contains('first-col') && 'first-col', look.contains('last-col') && 'last-col', 'odd-col', 'even-col');
    }
  }
}

export function createDocxPreviewHtml(container: HTMLElement): string {
  const doc = container.ownerDocument;
  applyTableLook(container);
  for (const style of container.querySelectorAll('style')) style.textContent = normalizeNumberingStyle(style.textContent ?? '').replace(/line-height:\s*1\.00\s*;/g, 'line-height: 1.2;');
  for (const element of container.querySelectorAll<HTMLElement>('[style]')) {
    const glyphs = glyphsForFont(element.style.fontFamily);
    if (!glyphs) continue;
    const walker = doc.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    while (walker.nextNode()) nodes.push(walker.currentNode as Text);
    for (const node of nodes) {
      const closestFont = node.parentElement?.closest<HTMLElement>('[style*="font-family"]');
      if (closestFont !== element || !Array.from(node.data).some(char => glyphs[char])) continue;
      const fragment = doc.createDocumentFragment();
      for (const char of node.data) {
        if (!glyphs[char]) fragment.append(char);
        else {
          const span = doc.createElement('span');
          span.style.fontFamily = symbolFont;
          span.textContent = glyphs[char];
          fragment.append(span);
        }
      }
      node.replaceWith(fragment);
    }
  }
  for (const element of container.querySelectorAll('a')) element.removeAttribute('href');
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'"><style data-docx-preview-defaults>
body{margin:0;background:#f6f7f9;font-family:Arial,"PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif;line-height:1.65}
:where(.docx-wrapper>section.docx){width:820px}
:where(.docx td,.docx th){padding:6px 8px}
</style></head><body>${container.innerHTML}<style data-docx-preview-canvas>
.docx-wrapper{background:#f6f7f9;padding:24px 16px 80px;box-sizing:border-box;width:max-content;min-width:100%;gap:24px}
.docx-wrapper>section.docx{flex-shrink:0;margin-bottom:0;border-radius:8px;outline:1px solid #e5e7eb;box-shadow:0 2px 12px rgb(15 23 42 / 7%)}
</style></body></html>`;
}

const cssLengthUnits: Record<string, number> = { px: 1, pt: 4 / 3, in: 96, cm: 96 / 2.54, mm: 96 / 25.4 };

export const DOCX_DEFAULT_PAGE_WIDTH = 820;

export function docxPageWidth(container: HTMLElement): number {
  let widest = 0;
  for (const section of container.querySelectorAll<HTMLElement>('section.docx')) {
    const match = /^([\d.]+)(px|pt|in|cm|mm)$/.exec(section.style.width.trim());
    const value = match ? Number.parseFloat(match[1]!) * cssLengthUnits[match[2]!]! : DOCX_DEFAULT_PAGE_WIDTH;
    widest = Math.max(widest, value);
  }
  return Math.ceil(widest || DOCX_DEFAULT_PAGE_WIDTH);
}

