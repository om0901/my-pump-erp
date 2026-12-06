/**
 * Company-wise Underground Tank Capacities & Normalization Helpers
 */

export const TANK_COMPANY_OPTIONS = ['HPCL', 'BPCL', 'IOCL', 'Nayara', 'Custom'];

export const COMPANY_TANK_SIZES = {
  HPCL: ['9KL', '16KL', '22KL', '35KL', '45KL', '70KL'],
  BPCL: ['10KL', '15KL', '20KL', '45KL', '70KL'],
  IOCL: ['10KL', '15KL', '20KL', '50KL', '70KL'],
  Nayara: ['15KL', '20KL', '25KL', '30KL', '40KL'],
  Custom: []
};

export const TANK_FUEL_PRODUCTS = ['MS (Petrol)', 'HSD (Diesel)', 'XP (Speed)'];

export const DEFAULT_TANK_CONFIGS = [
  {
    id: 'tank-1',
    tankNumber: 1,
    label: 'Tank 1',
    company: 'HPCL',
    size: '16KL',
    capacityKL: 16,
    capacityLitres: 16000,
    fuelProduct: 'MS (Petrol)'
  },
  {
    id: 'tank-2',
    tankNumber: 2,
    label: 'Tank 2',
    company: 'HPCL',
    size: '22KL',
    capacityKL: 22,
    capacityLitres: 22000,
    fuelProduct: 'HSD (Diesel)'
  },
  {
    id: 'tank-3',
    tankNumber: 3,
    label: 'Tank 3',
    company: 'HPCL',
    size: '9KL',
    capacityKL: 9,
    capacityLitres: 9000,
    fuelProduct: 'XP (Speed)'
  }
];

export function parseCapacityKL(sizeOrValue) {
  if (sizeOrValue === undefined || sizeOrValue === null || sizeOrValue === '') return 0;
  const cleaned = String(sizeOrValue).replace(/kl/gi, '').trim();
  const num = parseFloat(cleaned);
  return Number.isNaN(num) ? 0 : Math.max(0, num);
}

export function formatTankCapacityTag(tank) {
  if (!tank) return '';
  const company = tank.company || 'HPCL';
  if (company === 'Custom') {
    const kl = parseCapacityKL(tank.customKL ?? tank.capacityKL ?? tank.size);
    return kl > 0 ? `Custom • ${kl}KL` : 'Custom';
  }
  const sizeLabel = tank.size || (tank.capacityKL ? `${tank.capacityKL}KL` : '');
  return sizeLabel ? `${company} • ${sizeLabel}` : company;
}

export function normalizeTankFuelProduct(val) {
  const s = (val || '').toLowerCase();
  if (s.includes('hsd') || s.includes('diesel')) return 'HSD (Diesel)';
  if (s.includes('xp') || s.includes('speed') || s.includes('smart') || s.includes('power') || s.includes('premium')) return 'XP (Speed)';
  return 'MS (Petrol)';
}

export function toStockPatrakProductKey(fuelProduct) {
  const norm = normalizeTankFuelProduct(fuelProduct);
  if (norm === 'HSD (Diesel)') return 'DIESEL (HSD)';
  if (norm === 'XP (Speed)') return 'SMART FUEL';
  return 'PETROL (MS)';
}

export function normalizeTankConfigs(list) {
  if (!Array.isArray(list)) return [];
  return list.map((t, idx) => {
    const tankNumber = idx + 1;
    const company = TANK_COMPANY_OPTIONS.includes(t?.company) ? t.company : 'HPCL';
    const validSizes = COMPANY_TANK_SIZES[company] || [];
    let size = t?.size || '';
    let customKL = t?.customKL !== undefined ? t.customKL : '';
    let capacityKL = 0;

    if (company === 'Custom') {
      const parsed = parseCapacityKL(customKL !== '' ? customKL : (t?.capacityKL ?? t?.size));
      capacityKL = parsed;
      customKL = parsed > 0 ? String(parsed) : (t?.customKL ?? '');
      size = parsed > 0 ? `${parsed}KL` : '';
    } else {
      if (!validSizes.includes(size)) {
        size = validSizes[0] || '';
      }
      capacityKL = parseCapacityKL(size);
      customKL = '';
    }

    return {
      id: t?.id || `tank-${tankNumber}-${Date.now()}`,
      tankNumber,
      label: `Tank ${tankNumber}`,
      company,
      size,
      customKL,
      capacityKL,
      capacityLitres: Math.round(capacityKL * 1000),
      fuelProduct: normalizeTankFuelProduct(t?.fuelProduct || t?.productType)
    };
  });
}

export function getFuelProductColorScheme(fuelProduct) {
  const s = (fuelProduct || '').toLowerCase();
  if (s.includes('hsd') || s.includes('diesel')) {
    return {
      key: 'diesel',
      productPill: 'bg-sky-50 text-sky-800 border border-sky-300',
      tankBadge: 'bg-[#0284C7] text-white border border-sky-600',
      activeTab: 'bg-[#0284C7] text-white border border-sky-600 font-semibold shadow-sm',
      softTint: 'bg-sky-50 text-sky-800 border border-sky-300',
      iconActive: 'text-white',
      iconInactive: 'text-sky-700',
      subTextActive: 'text-sky-100',
      subTextInactive: 'text-sky-700'
    };
  }
  if (s.includes('xp') || s.includes('speed') || s.includes('smart') || s.includes('power') || s.includes('premium')) {
    return {
      key: 'smartFuel',
      productPill: 'bg-green-100 text-green-950 border border-green-700',
      tankBadge: 'bg-[#14532D] text-white border border-green-900',
      activeTab: 'bg-[#14532D] text-white border border-green-900 font-semibold shadow-sm',
      softTint: 'bg-green-100 text-green-950 border border-green-700',
      iconActive: 'text-white',
      iconInactive: 'text-[#14532D]',
      subTextActive: 'text-green-100',
      subTextInactive: 'text-green-900'
    };
  }
  if (s.includes('cng')) {
    return {
      key: 'cng',
      productPill: 'bg-orange-50 text-orange-800 border border-orange-300',
      tankBadge: 'bg-[#EA580C] text-white border border-orange-600',
      activeTab: 'bg-[#EA580C] text-white border border-orange-600 font-semibold shadow-sm',
      softTint: 'bg-orange-50 text-orange-800 border border-orange-300',
      iconActive: 'text-white',
      iconInactive: 'text-[#EA580C]',
      subTextActive: 'text-orange-100',
      subTextInactive: 'text-orange-800'
    };
  }
  // Petrol (MS) -> Light Green
  return {
    key: 'petrol',
    productPill: 'bg-emerald-50 text-emerald-800 border border-emerald-300',
    tankBadge: 'bg-emerald-400 text-slate-950 border border-emerald-500',
    activeTab: 'bg-emerald-400 text-slate-950 border border-emerald-500 font-semibold shadow-sm',
    softTint: 'bg-emerald-50 text-emerald-800 border border-emerald-300',
    iconActive: 'text-slate-950',
    iconInactive: 'text-emerald-700',
    subTextActive: 'text-slate-900',
    subTextInactive: 'text-emerald-800'
  };
}

export function getTankBadgeStyles(fuelProduct) {
  return getFuelProductColorScheme(fuelProduct);
}
