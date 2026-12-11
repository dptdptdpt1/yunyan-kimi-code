export function formatSpreadsheetNumber(value: number, numFmt: string | undefined): string {
  const section = (numFmt ?? '').split(';')[0]!.replace(/\[[^\]]*\]/g, '').replace(/"[^"]*"|\\./g, '');
  if (!section || section === 'General' || /[ymdhs]/i.test(section) || !/[0#]/.test(section)) return String(value);
  const percent = section.includes('%');
  const decimals = /\.([0#]+)/.exec(section)?.[1]?.length ?? 0;
  const formatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: /[0#],[0#]/.test(section),
  }).format(percent ? value * 100 : value);
  return percent ? `${formatted}%` : formatted;
}
