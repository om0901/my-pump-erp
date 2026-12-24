/**
 * Shared Date & Shift formatting utilities for MY PUMP ERP.
 * Internal date storage stays strictly ISO YYYY-MM-DD while UI & PDFs present DD/MM/YYYY.
 */

export function getTodayDateStr() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getYesterdayISO() {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function formatDateDDMMYYYY(dateStr) {
  if (!dateStr || typeof dateStr !== 'string') return '';
  const clean = dateStr.trim().slice(0, 10);
  const parts = clean.split('-');
  if (parts.length !== 3) return dateStr;
  const [y, m, d] = parts;
  if (!y || !m || !d) return dateStr;
  return `${d.padStart(2, '0')}/${m.padStart(2, '0')}/${y}`;
}

export function formatDateDDMMYYYYDash(dateStr) {
  const formatted = formatDateDDMMYYYY(dateStr);
  return formatted ? formatted.replace(/\//g, '-') : '';
}

export function normalizeShiftTag(shiftType) {
  const s = (shiftType || '').toLowerCase();
  if (s.includes('night')) return 'NIGHT';
  return 'DAY';
}

export function getShiftRecordKey(shiftType) {
  return normalizeShiftTag(shiftType) === 'NIGHT' ? 'nightShift' : 'dayShift';
}

export function formatShortShiftLabel(shiftType) {
  return normalizeShiftTag(shiftType) === 'NIGHT' ? 'Night Shift' : 'Day Shift';
}
