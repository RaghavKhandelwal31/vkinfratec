export function csvCell(value: string | number | null | undefined): string {
  let str = String(value ?? '');
  // Prevent CSV formula injection in Excel
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}
