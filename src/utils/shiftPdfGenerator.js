import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatDateDDMMYYYY, formatDateDDMMYYYYDash, formatShortShiftLabel } from './dateUtils';
import { DEFAULT_TANK_CONFIGS, normalizeTankConfigs, normalizeTankFuelProduct, formatTankCapacityTag } from './tankConfig';

/**
 * Generates and downloads the strict 2-Page Rojmel Hisab PDF report
 * for any active or archived shift snapshot.
 * Hard-locked to strictly 2 pages even under 40+ nozzles / high-volume shifts:
 * - Smart grouping of repeated Lubricants, Creditor Jama, Other Income, Debits, Expenses & Banks
 * - 2-column side-by-side Nozzle Summary when nozzles.length > 10
 * - Dynamic font & padding scaling + exact-total folding fallback
 * - Page 2 2-column vertical split + Final Shree Silak + Signatures
 */
export function buildShiftReportFileName(dateStr, shiftType) {
  const cleanDate = formatDateDDMMYYYYDash(dateStr || '') || 'UnknownDate';
  const cleanShift = formatShortShiftLabel(shiftType).replace(/\s+/g, '_');
  return `Shift_Report_${cleanDate}_${cleanShift}.pdf`;
}

function formatGeneratedClock(rawTs) {
  if (rawTs && typeof rawTs === 'string' && rawTs.trim()) {
    return rawTs.trim();
  }
  try {
    return new Date().toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    });
  } catch {
    return '';
  }
}

function shortFuelLabel(productName) {
  const norm = normalizeTankFuelProduct(productName);
  if (norm === 'HSD (Diesel)' || String(productName || '').toLowerCase().includes('diesel')) return 'HSD';
  if (norm === 'XP (Speed)' || String(productName || '').toLowerCase().includes('speed')) return 'XP';
  if (String(productName || '').toLowerCase().includes('cng')) return 'CNG';
  return 'MS';
}

function estimateRowHeightMm(fontSize, cellPadding, extraLineSafety = 0.5) {
  const textH = fontSize * 0.3528 * 1.18;
  return textH + cellPadding * 2 + extraLineSafety;
}

/**
 * Folds overflow rows into a single "+ X more entries (Subtotal: ...)" row
 * whenever a table exceeds its allotted vertical budget, guaranteeing zero page spill
 * while keeping grand totals 100% exact.
 */
function foldRowsToFitHeight(dataRows, availableHeightMm, fontSize, cellPadding, headerRowsCount, footerRowsCount, buildFoldRow) {
  if (!Array.isArray(dataRows) || dataRows.length === 0) return dataRows;
  const rowH = estimateRowHeightMm(fontSize, cellPadding, 0.7);
  const fixedH = (headerRowsCount + footerRowsCount) * (rowH + 0.4);
  const bodyBudget = Math.max(rowH * 2, availableHeightMm - fixedH);
  const maxFit = Math.max(1, Math.floor(bodyBudget / rowH));

  if (dataRows.length <= maxFit) {
    return dataRows;
  }
  const keepCount = Math.max(1, maxFit - 1);
  const kept = dataRows.slice(0, keepCount);
  const overflow = dataRows.slice(keepCount);
  kept.push(buildFoldRow(overflow));
  return kept;
}

export function generateShiftSummaryPdf(data, { showToast, stationProfile, tankConfigs: fallbackTankConfigs } = {}) {
  if (!data) return null;
  try {
    const doc = new jsPDF({
      orientation: 'p',
      unit: 'mm',
      format: 'a4'
    });

    const formatRs = (val) =>
      `Rs. ${(Number(val) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

    const pageWidth = doc.internal.pageSize.getWidth(); // 210mm
    const pageHeight = doc.internal.pageSize.getHeight(); // 297mm
    const stationName = String(data.stationName || stationProfile?.fuelStationName || 'SHITAL PETROL PUMP').trim();
    const rawDate = data.date || data.shiftDate || '';
    const displayDate = formatDateDDMMYYYY(rawDate) || rawDate || '-';
    const generatedTime = formatGeneratedClock(data.timestamp);
    const gstin = data.gstin || stationProfile?.gstin || 'N/A';
    const address = String(data.address || stationProfile?.address || '').trim();
    const filename = buildShiftReportFileName(rawDate, data.shiftType);

    const drawBarHeader = (title, yPos, barHeight = 5.6) => {
      doc.setFillColor(11, 37, 69); // #0B2545
      doc.rect(14, yPos, 182, barHeight, 'F');
      doc.setFillColor(2, 132, 199); // #0284C7
      doc.rect(14, yPos, 2, barHeight, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(255, 255, 255);
      doc.text(title, 18, yPos + barHeight - 1.6);
      return yPos + barHeight + 1.0;
    };

    // =========================================================================
    // PAGE 1: HEADER, UNDERGROUND TANKS, FUEL NOZZLES & COLLECTIONS (JAMA SIDE)
    // =========================================================================
    doc.setFillColor(11, 37, 69);
    doc.rect(0, 0, pageWidth, 21.5, 'F');
    doc.setFillColor(2, 132, 199);
    doc.rect(0, 20.4, pageWidth, 1.1, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.text(stationName.toUpperCase(), 14, 8.2);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(186, 230, 253);
    doc.text('ROJMEL HISAB', 14, 13.4);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.4);
    doc.setTextColor(226, 232, 240);
    doc.text(
      `Date: ${displayDate}${generatedTime ? `   |   Generated: ${generatedTime}` : ''}`,
      14,
      18.2
    );
    doc.text(
      `GSTIN: ${gstin}${address ? `   |   ${address}` : ''}`,
      pageWidth - 14,
      18.2,
      { align: 'right' }
    );

    // --- 1. PREPARE UNDERGROUND TANKS STATUS ---
    const rawTankSource =
      (Array.isArray(data.tankStatuses) && data.tankStatuses.length > 0 ? data.tankStatuses : null) ||
      (Array.isArray(data.tankConfigs) && data.tankConfigs.length > 0 ? data.tankConfigs : null) ||
      (Array.isArray(fallbackTankConfigs) && fallbackTankConfigs.length > 0 ? fallbackTankConfigs : null) ||
      DEFAULT_TANK_CONFIGS;

    const normalizedTanks = normalizeTankConfigs(rawTankSource);
    const pdfTankList = normalizedTanks.map((normTank, idx) => {
      const src = rawTankSource[idx] || {};
      return {
        ...normTank,
        id: src.id || normTank.id,
        label: src.label || normTank.label || `Tank ${idx + 1}`,
        dipCm: src.dipCm,
        dipLiters: src.dipLiters
      };
    });

    const dipsObj = data.dips || {};
    const resolveTankDipField = (tank, idx, field) => {
      if (tank[field] !== undefined && tank[field] !== null && tank[field] !== '') {
        return tank[field];
      }
      const byTank = dipsObj.byTankId?.[tank.id];
      if (byTank && byTank[field] !== undefined && byTank[field] !== null && byTank[field] !== '') {
        return byTank[field];
      }
      const norm = normalizeTankFuelProduct(tank.fuelProduct);
      const firstIdx = pdfTankList.findIndex(t => normalizeTankFuelProduct(t.fuelProduct) === norm);
      if (firstIdx === idx) {
        const legacyKey =
          norm === 'MS (Petrol)'
            ? (field === 'dipCm' ? 'msDipCm' : 'msDipLiters')
            : norm === 'HSD (Diesel)'
            ? (field === 'dipCm' ? 'hsdDipCm' : 'hsdDipLiters')
            : (field === 'dipCm' ? 'speedDipCm' : 'speedDipLiters');
        if (dipsObj[legacyKey] !== undefined && dipsObj[legacyKey] !== null && dipsObj[legacyKey] !== '') {
          return dipsObj[legacyKey];
        }
      }
      return '';
    };

    let remMsTotal = 0;
    let remHsdTotal = 0;
    let remXpTotal = 0;
    let hasMsTank = false;
    let hasHsdTank = false;
    let hasXpTank = false;

    const tankStatusRows = pdfTankList.map((tank, idx) => {
      const normProd = normalizeTankFuelProduct(tank.fuelProduct);
      if (normProd === 'MS (Petrol)') hasMsTank = true;
      else if (normProd === 'HSD (Diesel)') hasHsdTank = true;
      else if (normProd === 'XP (Speed)') hasXpTank = true;

      const rawCm = resolveTankDipField(tank, idx, 'dipCm');
      const rawLit = resolveTankDipField(tank, idx, 'dipLiters');

      const cmNum = parseFloat(rawCm);
      const hasCm = rawCm !== '' && rawCm !== null && rawCm !== undefined && !Number.isNaN(cmNum);
      const dipText = hasCm ? `${cmNum} cm` : '-';

      const litNum = parseFloat(rawLit);
      const hasLit = rawLit !== '' && rawLit !== null && rawLit !== undefined && !Number.isNaN(litNum);
      const remText = hasLit ? `${litNum.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} L` : '-';

      if (hasLit) {
        if (normProd === 'MS (Petrol)') remMsTotal += litNum;
        else if (normProd === 'HSD (Diesel)') remHsdTotal += litNum;
        else if (normProd === 'XP (Speed)') remXpTotal += litNum;
      }

      const cleanCapTag = formatTankCapacityTag(tank).replace(/\s*•\s*/g, ' - ');
      const capLit = parseFloat(tank.capacityLitres) || 0;
      const capText = cleanCapTag
        ? (capLit > 0 ? `${cleanCapTag} (${capLit.toLocaleString('en-IN')} L)` : cleanCapTag)
        : (capLit > 0 ? `${capLit.toLocaleString('en-IN')} L` : '-');

      return [tank.label || `Tank ${idx + 1}`, normProd, capText, dipText, remText];
    });

    const remSummaryParts = [];
    if (hasMsTank || remMsTotal > 0) {
      remSummaryParts.push(`Total Remaining MS: ${remMsTotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} L`);
    }
    if (hasHsdTank || remHsdTotal > 0) {
      remSummaryParts.push(`Total Remaining HSD: ${remHsdTotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} L`);
    }
    if (hasXpTank || remXpTotal > 0) {
      remSummaryParts.push(`Total Remaining XP Speed: ${remXpTotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} L`);
    }

    tankStatusRows.push([
      {
        content: remSummaryParts.join('   |   ') || 'Total Remaining Fuel: 0.00 L',
        colSpan: 5,
        styles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold', halign: 'left' }
      }
    ]);

    // --- 2. PREPARE FUEL NOZZLE DISPENSED SUMMARY ---
    const safeNozzles = Array.isArray(data.nozzles) ? data.nozzles : [];
    const useTwoColNozzles = safeNozzles.length > 10;

    const preparedNozzles = safeNozzles.map((n, idx) => {
      const cleanId =
        String(n?.nozzleId || `N${idx + 1}`)
          .replace(/\s*\((MS|HSD|XP|CNG|Petrol|Diesel|Speed)\)\s*/gi, '')
          .trim() || `N${idx + 1}`;
      const opening = Number(n?.openingReading) || 0;
      const closing = Number(n?.closingReading) || 0;
      const litres = Number(n?.salesLitres) || 0;
      const rate = Number(n?.rate) || 0;
      const total = Number(n?.totalAmount) || 0;
      return {
        cleanId,
        productFull: n?.productName || 'Fuel',
        productShort: shortFuelLabel(n?.productName),
        opening,
        closing,
        litres,
        rate,
        total
      };
    });

    const pLitres = Number(data.nozzleTotals?.petrolLitres) || 0;
    const pAmt = Number(data.nozzleTotals?.petrolAmount) || 0;
    const dLitres = Number(data.nozzleTotals?.dieselLitres) || 0;
    const dAmt = Number(data.nozzleTotals?.dieselAmount) || 0;
    const sLitres = Number(data.nozzleTotals?.speedLitres) || 0;
    const sAmt = Number(data.nozzleTotals?.speedAmount) || 0;
    const cngKg = Number(data.totalCngKgCombined ?? data.nozzleTotals?.cngKg) || 0;
    const cngAmt = Number(data.totalCngAmtCombined ?? data.nozzleTotals?.cngAmount) || 0;
    const computedFuelTotal = preparedNozzles.reduce((s, nz) => s + nz.total, 0);
    const fuelTotalAmt = Number(data.totalFuelSalesAmount) || (pAmt + dAmt + sAmt + cngAmt) || computedFuelTotal;

    // --- 3. PREPARE GROUPED COLLECTIONS & RECOVERIES (JAMA SIDE) ---
    const collectionsDataRows = [];

    // 3a. Group Lubricants by product name
    const soldLubes = (Array.isArray(data.lubricants) ? data.lubricants : []).filter(
      l => (Number(l?.soldQty ?? l?.soldCount ?? 0)) > 0
    );
    if (soldLubes.length > 0) {
      const lubeMap = new Map();
      soldLubes.forEach(l => {
        const rawName = String(l?.productName || 'Lubricant').trim() || 'Lubricant';
        const vol = Number(l?.litreVolume ?? l?.volume) || 0;
        const key = `${rawName.toLowerCase()}|${vol}`;
        const qty = Number(l?.soldQty ?? l?.soldCount ?? 0) || 0;
        const unitPrice = Number(l?.unitPrice ?? l?.rate ?? 0) || 0;
        const rowAmt = Number(l?.rowTotal ?? l?.totalAmount ?? (qty * unitPrice)) || 0;
        if (!lubeMap.has(key)) {
          lubeMap.set(key, { name: rawName, vol, qty: 0, total: 0 });
        }
        const rec = lubeMap.get(key);
        rec.qty += qty;
        rec.total += rowAmt;
      });
      lubeMap.forEach(rec => {
        collectionsDataRows.push({
          amount: rec.total,
          cells: [
            'Lubricants',
            `${rec.name}${rec.vol > 0 ? ` (${rec.vol}L)` : ''}`,
            `Total Qty: ${rec.qty}`,
            formatRs(rec.total)
          ]
        });
      });
    } else {
      collectionsDataRows.push({ amount: 0, cells: ['Lubricants', 'No lubricant items sold', '-', 'Rs. 0.00'] });
    }

    // 3b. Group Creditor Jama by partyName
    const activeJama = (Array.isArray(data.jamaEntries) ? data.jamaEntries : []).filter(
      j => (Number(j?.amount) || 0) > 0
    );
    if (activeJama.length > 0) {
      const jamaMap = new Map();
      activeJama.forEach(j => {
        const rawParty = String(j?.customerName || j?.partyName || 'Customer Recovery').trim() || 'Customer Recovery';
        const key = rawParty.toLowerCase();
        const amt = Number(j?.amount) || 0;
        const mode = String(j?.paymentMode || 'Cash').trim();
        if (!jamaMap.has(key)) {
          jamaMap.set(key, { party: rawParty, count: 0, total: 0, modes: new Set() });
        }
        const rec = jamaMap.get(key);
        rec.count += 1;
        rec.total += amt;
        if (mode) rec.modes.add(mode);
      });
      jamaMap.forEach(rec => {
        const modesStr = Array.from(rec.modes).join('/') || 'Cash';
        const det = rec.count > 1 ? `${rec.count} receipts (${modesStr})` : modesStr;
        collectionsDataRows.push({
          amount: rec.total,
          cells: ['Creditor Jama', rec.party, det, formatRs(rec.total)]
        });
      });
    } else {
      collectionsDataRows.push({ amount: 0, cells: ['Creditor Jama', 'No creditor recovery entries', '-', 'Rs. 0.00'] });
    }

    // 3c. Group Other Income by category + description
    const activeOther = (Array.isArray(data.otherIncomeEntries) ? data.otherIncomeEntries : []).filter(
      i => (Number(i?.amount) || 0) > 0
    );
    if (activeOther.length > 0) {
      const otherMap = new Map();
      activeOther.forEach(i => {
        const cat = String(i?.category || i?.source || 'Other Source').trim() || 'Other Source';
        const desc = String(i?.description || i?.remarks || 'Station Income').trim() || 'Station Income';
        const key = `${cat.toLowerCase()}|${desc.toLowerCase()}`;
        const amt = Number(i?.amount) || 0;
        if (!otherMap.has(key)) {
          otherMap.set(key, { cat, desc, count: 0, total: 0 });
        }
        const rec = otherMap.get(key);
        rec.count += 1;
        rec.total += amt;
      });
      otherMap.forEach(rec => {
        const det = rec.count > 1 ? `${rec.desc} (${rec.count} entries)` : rec.desc;
        collectionsDataRows.push({
          amount: rec.total,
          cells: ['Other Income', rec.cat, det, formatRs(rec.total)]
        });
      });
    } else {
      collectionsDataRows.push({ amount: 0, cells: ['Other Income', 'No other income entries', '-', 'Rs. 0.00'] });
    }

    const totalCollections =
      (Number(data.totalOilCngAmount) || 0) +
      (Number(data.totalJamaRecovered) || 0) +
      (Number(data.totalOtherIncome) || 0);

    const collectionsFooterRows = [
      [
        {
          content: `Subtotals -> Lubes: ${formatRs(data.totalOilCngAmount || 0)}   |   Jama Recovery: ${formatRs(data.totalJamaRecovered || 0)}   |   Other Income: ${formatRs(data.totalOtherIncome || 0)}`,
          colSpan: 4,
          styles: { fillColor: [248, 250, 252], textColor: [15, 23, 42], fontStyle: 'bold', halign: 'left' }
        }
      ],
      [
        {
          content: 'TOTAL COLLECTIONS:',
          colSpan: 3,
          styles: { fillColor: [241, 245, 249], textColor: [11, 37, 69], fontStyle: 'bold', halign: 'right' }
        },
        {
          content: formatRs(totalCollections),
          styles: { fillColor: [220, 252, 231], textColor: [6, 78, 59], fontStyle: 'bold', halign: 'right' }
        }
      ]
    ];

    // --- PAGE 1 ADAPTIVE SCALE SOLVER ---
    const nozzleLineRows = useTwoColNozzles ? Math.ceil(preparedNozzles.length / 2) : preparedNozzles.length;
    const scalePresetsP1 = [
      { font: 7.8, pad: 1.7 },
      { font: 7.1, pad: 1.35 },
      { font: 6.4, pad: 1.0 },
      { font: 5.7, pad: 0.78 },
      { font: 5.1, pad: 0.62 },
      { font: 4.5, pad: 0.5 }
    ];

    const p1StartY = 24.0;
    const p1MaxBottom = pageHeight - 5.5; // 291.5mm
    const fixedBarsP1 = 28; // 3 section headers + gaps + nozzle footer strip

    let chosenP1 = scalePresetsP1[scalePresetsP1.length - 1];
    for (const preset of scalePresetsP1) {
      const rH = estimateRowHeightMm(preset.font, preset.pad, 0.75);
      const tanksH = (1 + tankStatusRows.length) * rH;
      const nozzlesH = (1 + nozzleLineRows + (useTwoColNozzles ? 0 : 2)) * rH;
      const colH = (1 + collectionsDataRows.length + collectionsFooterRows.length) * rH;
      if (p1StartY + fixedBarsP1 + tanksH + nozzlesH + colH <= p1MaxBottom) {
        chosenP1 = preset;
        break;
      }
    }

    const p1Font = chosenP1.font;
    const p1Pad = chosenP1.pad;
    let currentY = p1StartY;

    // Draw Section 1: Underground Tanks Status
    currentY = drawBarHeader('1. UNDERGROUND TANKS STATUS', currentY);
    autoTable(doc, {
      startY: currentY,
      head: [['Tank', 'Fuel Product', 'Capacity', 'Dip Level (cm)', 'Remaining Stock (L)']],
      body: tankStatusRows,
      theme: 'grid',
      pageBreak: 'avoid',
      styles: {
        font: 'helvetica',
        fontSize: p1Font,
        cellPadding: p1Pad,
        overflow: 'linebreak',
        textColor: [15, 23, 42],
        lineColor: [148, 163, 184],
        lineWidth: 0.2
      },
      headStyles: { fillColor: [11, 37, 69], textColor: 255, fontSize: p1Font, fontStyle: 'bold', cellPadding: p1Pad },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      columnStyles: {
        0: { cellWidth: 26, fontStyle: 'bold' },
        1: { cellWidth: 44 },
        2: { cellWidth: 44 },
        3: { cellWidth: 32, halign: 'right' },
        4: { cellWidth: 36, halign: 'right', fontStyle: 'bold' }
      },
      margin: { left: 14, right: 14, bottom: 5 }
    });

    currentY = doc.lastAutoTable.finalY + 2.8;

    // Draw Section 2: Fuel Nozzle Dispensed Summary (1-col if <= 10, 2-col split if > 10)
    currentY = drawBarHeader('2. FUEL NOZZLE DISPENSED SUMMARY', currentY);

    // Reserve minimum height for Section 3 header + at least 5 collection rows (~38mm)
    const minReserveForCollections = Math.min(82, Math.max(40, (3 + Math.min(collectionsDataRows.length, 6)) * estimateRowHeightMm(p1Font, p1Pad, 0.7) + 9));
    const maxAllowedNozzleBottom = p1MaxBottom - minReserveForCollections - (useTwoColNozzles ? 10 : 0);
    const availableNozzleHeight = Math.max(30, maxAllowedNozzleBottom - currentY);

    if (!useTwoColNozzles) {
      const nozzleBodyItems = preparedNozzles.map(nz => ({
        litres: nz.litres,
        total: nz.total,
        cells: [
          nz.cleanId,
          nz.productFull,
          nz.opening.toLocaleString('en-IN'),
          nz.closing.toLocaleString('en-IN'),
          nz.litres.toFixed(2),
          formatRs(nz.rate),
          formatRs(nz.total)
        ]
      }));

      const fittedNozzleObjects = foldRowsToFitHeight(
        nozzleBodyItems,
        availableNozzleHeight,
        p1Font,
        p1Pad,
        1,
        2,
        (overflow) => {
          const sumL = overflow.reduce((s, r) => s + r.litres, 0);
          const sumAmt = overflow.reduce((s, r) => s + r.total, 0);
          return {
            litres: sumL,
            total: sumAmt,
            cells: [
              `+${overflow.length}`,
              `+ ${overflow.length} more nozzles`,
              '-',
              '-',
              sumL.toFixed(2),
              '-',
              formatRs(sumAmt)
            ]
          };
        }
      );

      const nozzleTableBody = fittedNozzleObjects.map(o => o.cells);
      nozzleTableBody.push([
        {
          content: `MS Petrol: ${pLitres.toFixed(2)} L (${formatRs(pAmt)})   |   HSD Diesel: ${dLitres.toFixed(2)} L (${formatRs(dAmt)})   |   Speed: ${sLitres.toFixed(2)} L (${formatRs(sAmt)})   |   CNG: ${cngKg.toFixed(2)} Kg (${formatRs(cngAmt)})`,
          colSpan: 7,
          styles: { fillColor: [248, 250, 252], textColor: [15, 23, 42], fontStyle: 'bold', halign: 'left' }
        }
      ]);
      nozzleTableBody.push([
        {
          content: 'TOTAL FUEL SALES:',
          colSpan: 5,
          styles: { fillColor: [241, 245, 249], textColor: [11, 37, 69], fontStyle: 'bold', halign: 'right' }
        },
        {
          content: formatRs(fuelTotalAmt),
          colSpan: 2,
          styles: { fillColor: [224, 242, 254], textColor: [11, 37, 69], fontStyle: 'bold', halign: 'right' }
        }
      ]);

      autoTable(doc, {
        startY: currentY,
        head: [['Nozzle', 'Product', 'Opening', 'Closing', 'Net Sale (L)', 'Rate (Rs.)', 'Total (Rs.)']],
        body: nozzleTableBody,
        theme: 'grid',
        pageBreak: 'avoid',
        styles: {
          font: 'helvetica',
          fontSize: p1Font,
          cellPadding: p1Pad,
          overflow: 'linebreak',
          textColor: [15, 23, 42],
          lineColor: [148, 163, 184],
          lineWidth: 0.2
        },
        headStyles: { fillColor: [11, 37, 69], textColor: 255, fontSize: p1Font, fontStyle: 'bold', halign: 'center', cellPadding: p1Pad },
        alternateRowStyles: { fillColor: [248, 250, 252] },
        columnStyles: {
          0: { cellWidth: 20, halign: 'center', fontStyle: 'bold' },
          1: { cellWidth: 40 },
          2: { halign: 'right', cellWidth: 27 },
          3: { halign: 'right', cellWidth: 27 },
          4: { halign: 'right', cellWidth: 24, fontStyle: 'bold' },
          5: { halign: 'right', cellWidth: 18 },
          6: { halign: 'right', cellWidth: 26, fontStyle: 'bold' }
        },
        margin: { left: 14, right: 14, bottom: 5 }
      });

      currentY = doc.lastAutoTable.finalY + 2.8;
    } else {
      // > 10 nozzles -> 2-Column Side-by-Side Compact Nozzle Tables
      const midIdx = Math.ceil(preparedNozzles.length / 2);
      const mapCompactNozzle = (nz) => ({
        litres: nz.litres,
        total: nz.total,
        cells: [
          nz.cleanId,
          nz.productShort,
          nz.opening.toLocaleString('en-IN'),
          nz.closing.toLocaleString('en-IN'),
          nz.litres.toFixed(1),
          nz.rate.toFixed(2),
          (nz.total || 0).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 0 })
        ]
      });

      const leftHalfObjs = foldRowsToFitHeight(
        preparedNozzles.slice(0, midIdx).map(mapCompactNozzle),
        availableNozzleHeight,
        p1Font,
        p1Pad,
        1,
        0,
        (overflow) => ({
          litres: overflow.reduce((s, r) => s + r.litres, 0),
          total: overflow.reduce((s, r) => s + r.total, 0),
          cells: [
            `+${overflow.length}`,
            'SUM',
            '-',
            '-',
            overflow.reduce((s, r) => s + r.litres, 0).toFixed(1),
            '-',
            overflow.reduce((s, r) => s + r.total, 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })
          ]
        })
      );

      const rightHalfObjs = foldRowsToFitHeight(
        preparedNozzles.slice(midIdx).map(mapCompactNozzle),
        availableNozzleHeight,
        p1Font,
        p1Pad,
        1,
        0,
        (overflow) => ({
          litres: overflow.reduce((s, r) => s + r.litres, 0),
          total: overflow.reduce((s, r) => s + r.total, 0),
          cells: [
            `+${overflow.length}`,
            'SUM',
            '-',
            '-',
            overflow.reduce((s, r) => s + r.litres, 0).toFixed(1),
            '-',
            overflow.reduce((s, r) => s + r.total, 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })
          ]
        })
      );

      const halfWidth = 89.5;
      const nozzleColStyles = {
        0: { cellWidth: 9.5, halign: 'center', fontStyle: 'bold' },
        1: { cellWidth: 10.5, halign: 'center' },
        2: { cellWidth: 16, halign: 'right' },
        3: { cellWidth: 16, halign: 'right' },
        4: { cellWidth: 12.5, halign: 'right', fontStyle: 'bold' },
        5: { cellWidth: 10.5, halign: 'right' },
        6: { cellWidth: 14.5, halign: 'right', fontStyle: 'bold' }
      };

      const compactFont = Math.min(p1Font, 6.6);
      const compactPad = Math.min(p1Pad, 1.0);

      autoTable(doc, {
        startY: currentY,
        head: [['Noz', 'Fuel', 'Open', 'Close', 'Sale(L)', 'Rate', 'Total']],
        body: leftHalfObjs.map(o => o.cells),
        theme: 'grid',
        pageBreak: 'avoid',
        tableWidth: halfWidth,
        margin: { left: 14, right: pageWidth - (14 + halfWidth), bottom: 5 },
        styles: {
          font: 'helvetica',
          fontSize: compactFont,
          cellPadding: compactPad,
          overflow: 'linebreak',
          textColor: [15, 23, 42],
          lineColor: [148, 163, 184],
          lineWidth: 0.18
        },
        headStyles: { fillColor: [11, 37, 69], textColor: 255, fontSize: compactFont, fontStyle: 'bold', halign: 'center', cellPadding: compactPad },
        alternateRowStyles: { fillColor: [248, 250, 252] },
        columnStyles: nozzleColStyles
      });
      const leftNozEnd = doc.lastAutoTable.finalY;

      autoTable(doc, {
        startY: currentY,
        head: [['Noz', 'Fuel', 'Open', 'Close', 'Sale(L)', 'Rate', 'Total']],
        body: rightHalfObjs.map(o => o.cells),
        theme: 'grid',
        pageBreak: 'avoid',
        tableWidth: halfWidth,
        margin: { left: 106.5, right: 14, bottom: 5 },
        styles: {
          font: 'helvetica',
          fontSize: compactFont,
          cellPadding: compactPad,
          overflow: 'linebreak',
          textColor: [15, 23, 42],
          lineColor: [148, 163, 184],
          lineWidth: 0.18
        },
        headStyles: { fillColor: [11, 37, 69], textColor: 255, fontSize: compactFont, fontStyle: 'bold', halign: 'center', cellPadding: compactPad },
        alternateRowStyles: { fillColor: [248, 250, 252] },
        columnStyles: nozzleColStyles
      });
      const rightNozEnd = doc.lastAutoTable.finalY;

      currentY = Math.max(leftNozEnd, rightNozEnd) + 1.5;

      // Combined Fuel Summary Strip below the 2 side-by-side nozzle tables
      autoTable(doc, {
        startY: currentY,
        body: [
          [
            {
              content: `MS: ${pLitres.toFixed(1)} L (${formatRs(pAmt)})  |  HSD: ${dLitres.toFixed(1)} L (${formatRs(dAmt)})  |  Speed: ${sLitres.toFixed(1)} L (${formatRs(sAmt)})  |  CNG: ${cngKg.toFixed(1)} Kg (${formatRs(cngAmt)})`,
              styles: { fillColor: [248, 250, 252], textColor: [15, 23, 42], fontStyle: 'bold', halign: 'left' }
            },
            {
              content: `TOTAL FUEL SALES: ${formatRs(fuelTotalAmt)}`,
              styles: { fillColor: [224, 242, 254], textColor: [11, 37, 69], fontStyle: 'bold', halign: 'right' }
            }
          ]
        ],
        theme: 'grid',
        pageBreak: 'avoid',
        styles: { font: 'helvetica', fontSize: 7.0, cellPadding: 1.3, lineColor: [148, 163, 184], lineWidth: 0.2 },
        columnStyles: {
          0: { cellWidth: 126 },
          1: { cellWidth: 56 }
        },
        margin: { left: 14, right: 14, bottom: 5 }
      });

      currentY = doc.lastAutoTable.finalY + 2.8;
    }

    // Draw Section 3: Collections & Recoveries strictly within remaining Page 1 height
    currentY = drawBarHeader('3. COLLECTIONS & RECOVERIES', currentY);
    const remainingP1H = Math.max(22, p1MaxBottom - currentY);

    // Refine font/pad specifically for Section 3 if remaining space is tight
    let cFont = p1Font;
    let cPad = p1Pad;
    const cPresets = [
      { font: p1Font, pad: p1Pad },
      { font: 6.4, pad: 1.0 },
      { font: 5.6, pad: 0.75 },
      { font: 5.0, pad: 0.6 },
      { font: 4.5, pad: 0.5 }
    ];
    for (const preset of cPresets) {
      const h = (1 + collectionsDataRows.length + collectionsFooterRows.length) * estimateRowHeightMm(preset.font, preset.pad, 0.7);
      if (h <= remainingP1H) {
        cFont = preset.font;
        cPad = preset.pad;
        break;
      }
      cFont = preset.font;
      cPad = preset.pad;
    }

    const fittedCollectionObjects = foldRowsToFitHeight(
      collectionsDataRows,
      remainingP1H,
      cFont,
      cPad,
      1,
      collectionsFooterRows.length,
      (overflow) => {
        const sumAmt = overflow.reduce((s, r) => s + (Number(r.amount) || 0), 0);
        return {
          amount: sumAmt,
          cells: [
            'More Items',
            `+ ${overflow.length} more collection entries`,
            'Folded to fit Page 1 (exact total preserved)',
            formatRs(sumAmt)
          ]
        };
      }
    );

    const collectionsTableBody = [...fittedCollectionObjects.map(o => o.cells), ...collectionsFooterRows];

    autoTable(doc, {
      startY: currentY,
      head: [['Category', 'Particulars', 'Details', 'Amount (Rs.)']],
      body: collectionsTableBody,
      theme: 'grid',
      pageBreak: 'avoid',
      styles: {
        font: 'helvetica',
        fontSize: cFont,
        cellPadding: cPad,
        overflow: 'linebreak',
        textColor: [15, 23, 42],
        lineColor: [148, 163, 184],
        lineWidth: 0.2
      },
      headStyles: { fillColor: [11, 37, 69], textColor: 255, fontSize: cFont, fontStyle: 'bold', cellPadding: cPad },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      columnStyles: {
        0: { cellWidth: 34, fontStyle: 'bold' },
        1: { cellWidth: 58 },
        2: { cellWidth: 58 },
        3: { halign: 'right', cellWidth: 32, fontStyle: 'bold' }
      },
      margin: { left: 14, right: 14, bottom: 4 }
    });

    // =========================================================================
    // PAGE 2: 2-COLUMN SPLIT (DEBITS | EXPENSES & SETTLEMENTS) + FINAL SILAK
    // =========================================================================
    doc.addPage(); // Called strictly ONCE

    // Compact Page 2 Header Repeat
    doc.setFillColor(11, 37, 69);
    doc.rect(0, 0, pageWidth, 12.5, 'F');
    doc.setFillColor(2, 132, 199);
    doc.rect(0, 11.7, pageWidth, 0.8, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(255, 255, 255);
    doc.text(`${stationName.toUpperCase()} — ROJMEL HISAB`, 14, 7.9);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(226, 232, 240);
    doc.text(`Date: ${displayDate}   |   Page 2 of 2`, pageWidth - 14, 7.9, { align: 'right' });

    const splitTopY = 15.5;

    // LEFT COLUMN DATA: Customer Debits (Udhar Parties) grouped dynamically by party
    const activeDebits = (Array.isArray(data.debitEntries) ? data.debitEntries : []).filter(
      d => (Number(d?.amount) || 0) > 0
    );
    const leftDataObjects = [];
    let groupedDebitTotal = 0;

    if (activeDebits.length > 0) {
      const partyMap = new Map();
      activeDebits.forEach(d => {
        const rawName = String(d?.customerName || d?.partyName || 'Unnamed Party').trim() || 'Unnamed Party';
        const key = rawName.toLowerCase();
        const amt = Number(d?.amount) || 0;
        const ltrs = Number(d?.litres ?? d?.qty ?? d?.volume ?? 0) || 0;
        if (!partyMap.has(key)) {
          partyMap.set(key, { name: rawName, totalAmount: 0, totalLitres: 0, count: 0 });
        }
        const rec = partyMap.get(key);
        rec.totalAmount += amt;
        rec.totalLitres += ltrs;
        rec.count += 1;
      });

      Array.from(partyMap.values()).forEach(grp => {
        groupedDebitTotal += grp.totalAmount;
        const qtyParts = [];
        if (grp.count > 1) qtyParts.push(`${grp.count} slips`);
        if (grp.totalLitres > 0) qtyParts.push(`${grp.totalLitres.toFixed(1)}L`);
        leftDataObjects.push({
          amount: grp.totalAmount,
          litres: grp.totalLitres,
          count: grp.count,
          cells: [grp.name, qtyParts.join(' / ') || '1 slip', formatRs(grp.totalAmount)]
        });
      });
    } else {
      leftDataObjects.push({ amount: 0, litres: 0, count: 0, cells: ['No credit slips issued', '-', 'Rs. 0.00'] });
    }

    const totalCustomerDebits = Number(data.totalCustomerDebits) || groupedDebitTotal;
    const leftFooterRows = [
      [
        {
          content: 'Total Customer Debits:',
          colSpan: 2,
          styles: { fillColor: [241, 245, 249], textColor: [11, 37, 69], fontStyle: 'bold', halign: 'right' }
        },
        {
          content: `- ${formatRs(totalCustomerDebits)}`,
          styles: { fillColor: [255, 228, 230], textColor: [159, 18, 57], fontStyle: 'bold', halign: 'right' }
        }
      ]
    ];

    // RIGHT COLUMN DATA: Expenses, Digital & Bank (Grouped cleanly)
    const upiAmt = (Array.isArray(data.digitalPayEntries) ? data.digitalPayEntries : [])
      .filter(d => d?.method === 'UPI' || !d?.method)
      .reduce((s, d) => s + (Number(d?.amount) || 0), 0);
    const cardAmt = (Array.isArray(data.digitalPayEntries) ? data.digitalPayEntries : [])
      .filter(d => d?.method === 'CARD')
      .reduce((s, d) => s + (Number(d?.amount) || 0), 0);
    const smartAmt = (Array.isArray(data.smartMoneyEntries) ? data.smartMoneyEntries : [])
      .reduce((s, d) => s + (Number(d?.amount) || 0), 0);
    const totalDigital = upiAmt + cardAmt + smartAmt;

    const rightDataObjects = [];

    if (upiAmt > 0) rightDataObjects.push({ amount: upiAmt, cells: ['Digital (UPI/QR)', 'UPI Settlements', formatRs(upiAmt)] });
    if (cardAmt > 0) rightDataObjects.push({ amount: cardAmt, cells: ['Digital (Card/POS)', 'Card Swipes', formatRs(cardAmt)] });
    if (smartAmt > 0) rightDataObjects.push({ amount: smartAmt, cells: ['Digital (Fleet)', 'Smart Fleet Cards', formatRs(smartAmt)] });
    if (upiAmt === 0 && cardAmt === 0 && smartAmt === 0) {
      rightDataObjects.push({ amount: 0, cells: ['Digital Settlements', 'None recorded', 'Rs. 0.00'] });
    }

    const activeExpenses = (Array.isArray(data.expenseEntries) ? data.expenseEntries : []).filter(
      e => (Number(e?.amount) || 0) > 0
    );
    if (activeExpenses.length > 0) {
      const expMap = new Map();
      activeExpenses.forEach(e => {
        const rawCat = String(e?.category || '').trim();
        const catLower = rawCat.toLowerCase();
        const headLabel =
          catLower === 'ushina khata' || catLower === 'ushina' || catLower === 'staff hisab'
            ? 'Staff Hisab'
            : catLower === 'daily pump expenses'
            ? 'Daily Pump Exp'
            : catLower === 'other expenses' || catLower === 'other expense'
            ? 'Other Expense'
            : rawCat || 'Expense';
        const desc = String(e?.description || 'Station Expense').trim() || 'Station Expense';
        const key = `${headLabel.toLowerCase()}|${desc.toLowerCase()}`;
        const amt = Number(e?.amount) || 0;
        if (!expMap.has(key)) {
          expMap.set(key, { headLabel, desc, count: 0, total: 0 });
        }
        const rec = expMap.get(key);
        rec.count += 1;
        rec.total += amt;
      });
      expMap.forEach(rec => {
        const labelDesc = rec.count > 1 ? `${rec.desc} (${rec.count}x)` : rec.desc;
        rightDataObjects.push({ amount: rec.total, cells: [rec.headLabel, labelDesc, formatRs(rec.total)] });
      });
    } else {
      rightDataObjects.push({ amount: 0, cells: ['Pump / Staff Exp', 'No expenses recorded', 'Rs. 0.00'] });
    }

    const activeBanks = (Array.isArray(data.bankEntries) ? data.bankEntries : []).filter(
      b => (Number(b?.amount) || 0) > 0
    );
    if (activeBanks.length > 0) {
      const bankMap = new Map();
      activeBanks.forEach(b => {
        const bName = String(b?.bankName || 'Bank').trim() || 'Bank';
        const slip = String(b?.slipNo || '').trim();
        const key = `${bName.toLowerCase()}|${slip.toLowerCase()}`;
        const amt = Number(b?.amount) || 0;
        if (!bankMap.has(key)) {
          bankMap.set(key, { bName, slip, count: 0, total: 0 });
        }
        const rec = bankMap.get(key);
        rec.count += 1;
        rec.total += amt;
      });
      bankMap.forEach(rec => {
        const part = `${rec.bName}${rec.slip ? ` (${rec.slip})` : ''}${rec.count > 1 ? ` ×${rec.count}` : ''}`;
        rightDataObjects.push({ amount: rec.total, cells: ['Bank Deposit', part, formatRs(rec.total)] });
      });
    } else {
      rightDataObjects.push({ amount: 0, cells: ['Bank Deposit', 'No deposits recorded', 'Rs. 0.00'] });
    }

    const totalExpensesKharch =
      Number(data.totalExpensesKharch) || activeExpenses.reduce((s, e) => s + (Number(e?.amount) || 0), 0);
    const totalBankDeposits =
      Number(data.totalBankDeposits) || activeBanks.reduce((s, b) => s + (Number(b?.amount) || 0), 0);
    const totalOtherDeductions = totalDigital + totalExpensesKharch + totalBankDeposits;

    const rightFooterRows = [
      [
        {
          content: 'Total Other Deductions:',
          colSpan: 2,
          styles: { fillColor: [241, 245, 249], textColor: [11, 37, 69], fontStyle: 'bold', halign: 'right' }
        },
        {
          content: `- ${formatRs(totalOtherDeductions)}`,
          styles: { fillColor: [255, 228, 230], textColor: [159, 18, 57], fontStyle: 'bold', halign: 'right' }
        }
      ]
    ];

    // Reserve exact height at bottom of Page 2 (~76mm) for Final Shree Silak + Banner + Signatures
    const reserveFooterH = 76;
    const splitTableStartY = splitTopY + 6.5;
    const splitAvailableHeight = Math.max(40, pageHeight - 6 - reserveFooterH - splitTableStartY);

    const maxSplitRows = Math.max(leftDataObjects.length + leftFooterRows.length, rightDataObjects.length + rightFooterRows.length);
    const scalePresetsP2 = [
      { font: 7.6, pad: 1.6 },
      { font: 7.0, pad: 1.25 },
      { font: 6.4, pad: 0.95 },
      { font: 5.8, pad: 0.72 },
      { font: 5.1, pad: 0.58 },
      { font: 4.5, pad: 0.48 }
    ];

    let chosenP2 = scalePresetsP2[scalePresetsP2.length - 1];
    for (const preset of scalePresetsP2) {
      const estH = (1 + maxSplitRows) * estimateRowHeightMm(preset.font, preset.pad, 0.7);
      if (estH <= splitAvailableHeight) {
        chosenP2 = preset;
        break;
      }
    }

    const splitFontSize = chosenP2.font;
    const splitCellPadding = chosenP2.pad;

    const fittedLeftObjects = foldRowsToFitHeight(
      leftDataObjects,
      splitAvailableHeight,
      splitFontSize,
      splitCellPadding,
      1,
      leftFooterRows.length,
      (overflow) => {
        const sumAmt = overflow.reduce((s, r) => s + (Number(r.amount) || 0), 0);
        const sumL = overflow.reduce((s, r) => s + (Number(r.litres) || 0), 0);
        return {
          amount: sumAmt,
          litres: sumL,
          cells: [
            `+ ${overflow.length} more parties`,
            sumL > 0 ? `${sumL.toFixed(1)}L` : 'Combined',
            formatRs(sumAmt)
          ]
        };
      }
    );

    const fittedRightObjects = foldRowsToFitHeight(
      rightDataObjects,
      splitAvailableHeight,
      splitFontSize,
      splitCellPadding,
      1,
      rightFooterRows.length,
      (overflow) => {
        const sumAmt = overflow.reduce((s, r) => s + (Number(r.amount) || 0), 0);
        return {
          amount: sumAmt,
          cells: ['More Deductions', `+ ${overflow.length} more entries`, formatRs(sumAmt)]
        };
      }
    );

    const leftX = 14;
    const colBoxWidth = 88.5;
    const rightX = 107.5;
    const centerDividerX = 105;

    // Column Header Bars
    doc.setFillColor(11, 37, 69);
    doc.rect(leftX, splitTopY, colBoxWidth, 5.6, 'F');
    doc.rect(rightX, splitTopY, colBoxWidth, 5.6, 'F');
    doc.setFillColor(2, 132, 199);
    doc.rect(leftX, splitTopY, 1.8, 5.6, 'F');
    doc.rect(rightX, splitTopY, 1.8, 5.6, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.0);
    doc.setTextColor(255, 255, 255);
    doc.text('Customer Debits (Udhar Parties)', leftX + 3.5, splitTopY + 3.9);
    doc.text('Expenses, Digital & Bank', rightX + 3.5, splitTopY + 3.9);

    autoTable(doc, {
      startY: splitTableStartY,
      head: [['Party Name', 'Qty / Slips', 'Amount (Rs.)']],
      body: [...fittedLeftObjects.map(o => o.cells), ...leftFooterRows],
      theme: 'grid',
      pageBreak: 'avoid',
      tableWidth: colBoxWidth,
      margin: { left: leftX, right: pageWidth - (leftX + colBoxWidth), bottom: 4 },
      styles: {
        font: 'helvetica',
        fontSize: splitFontSize,
        cellPadding: splitCellPadding,
        overflow: 'linebreak',
        textColor: [15, 23, 42],
        lineColor: [148, 163, 184],
        lineWidth: 0.2
      },
      headStyles: { fillColor: [30, 41, 59], textColor: 255, fontSize: splitFontSize, fontStyle: 'bold', cellPadding: splitCellPadding },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      columnStyles: {
        0: { cellWidth: 41.5 },
        1: { cellWidth: 21, halign: 'right' },
        2: { cellWidth: 26, halign: 'right', fontStyle: 'bold' }
      }
    });
    const leftEndY = doc.lastAutoTable.finalY;

    autoTable(doc, {
      startY: splitTableStartY,
      head: [['Head', 'Particulars', 'Amount (Rs.)']],
      body: [...fittedRightObjects.map(o => o.cells), ...rightFooterRows],
      theme: 'grid',
      pageBreak: 'avoid',
      tableWidth: colBoxWidth,
      margin: { left: rightX, right: 14, bottom: 4 },
      styles: {
        font: 'helvetica',
        fontSize: splitFontSize,
        cellPadding: splitCellPadding,
        overflow: 'linebreak',
        textColor: [15, 23, 42],
        lineColor: [148, 163, 184],
        lineWidth: 0.2
      },
      headStyles: { fillColor: [30, 41, 59], textColor: 255, fontSize: splitFontSize, fontStyle: 'bold', cellPadding: splitCellPadding },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      columnStyles: {
        0: { cellWidth: 26.5, fontStyle: 'bold' },
        1: { cellWidth: 36 },
        2: { cellWidth: 26, halign: 'right', fontStyle: 'bold' }
      }
    });
    const rightEndY = doc.lastAutoTable.finalY;

    const splitBottomY = Math.max(leftEndY, rightEndY);

    // Crisp Vertical Center Divider Line between Left & Right columns
    doc.setDrawColor(100, 116, 139);
    doc.setLineWidth(0.45);
    doc.line(centerDividerX, splitTopY, centerDividerX, splitBottomY);

    // Bottom section sizing clamped cleanly inside Page 2
    const remainingHeight = pageHeight - splitBottomY - 10;
    const compactFooter = remainingHeight < 76;
    let p2Y = splitBottomY + (compactFooter ? 2.5 : 4.5);

    const totalOutflow = Number(data.totalOutflowDeductions) || (totalCustomerDebits + totalOtherDeductions);
    const totalGrossInflow =
      Number(data.totalInflowGrossCashIn) ||
      (Number(data.openingShreeSilak) || 0) +
        (Number(data.totalFuelSalesAmount) || 0) +
        (Number(data.totalOilCngAmount) || 0) +
        (Number(data.totalJamaRecovered) || 0) +
        (Number(data.totalOtherIncome) || 0);
    const closingSilak =
      data.closingShreeSilak !== undefined && data.closingShreeSilak !== null
        ? Number(data.closingShreeSilak) || 0
        : totalGrossInflow - totalOutflow;

    // FINAL SHREE SILAK FULL-WIDTH SUMMARY BOX
    p2Y = drawBarHeader('FINAL SHREE SILAK', p2Y, compactFooter ? 5.2 : 5.6);

    const balanceSheetRows = [
      ['1. Opening Shree Silak', `+ ${formatRs(data.openingShreeSilak)}`, '1. Customer Debits', `- ${formatRs(totalCustomerDebits)}`],
      ['2. Fuel Sales Revenue', `+ ${formatRs(data.totalFuelSalesAmount)}`, '2. Digital & Smart Money', `- ${formatRs(totalDigital)}`],
      ['3. Lubricants Sales', `+ ${formatRs(data.totalOilCngAmount)}`, '3. Expenses Kharch', `- ${formatRs(totalExpensesKharch)}`],
      ['4. Creditor Jama Recovery', `+ ${formatRs(data.totalJamaRecovered)}`, '4. Bank Deposits', `- ${formatRs(totalBankDeposits)}`],
      ['5. Other Station Income', `+ ${formatRs(data.totalOtherIncome)}`, 'TOTAL OPERATIONAL DEDUCTIONS', `- ${formatRs(totalOutflow)}`],
      [
        {
          content: `TOTAL GROSS INFLOW: ${formatRs(totalGrossInflow)}`,
          colSpan: 2,
          styles: { fillColor: [236, 253, 245], textColor: [6, 78, 59], fontStyle: 'bold', fontSize: compactFooter ? 7.2 : 7.8 }
        },
        {
          content: `TOTAL DEDUCTIONS: - ${formatRs(totalOutflow)}`,
          colSpan: 2,
          styles: { fillColor: [255, 241, 242], textColor: [159, 18, 57], fontStyle: 'bold', fontSize: compactFooter ? 7.2 : 7.8, halign: 'right' }
        }
      ]
    ];

    autoTable(doc, {
      startY: p2Y,
      head: [['CASH INFLOW', 'AMOUNT (Rs.)', 'DEDUCTIONS', 'AMOUNT (Rs.)']],
      body: balanceSheetRows,
      theme: 'grid',
      pageBreak: 'avoid',
      styles: {
        font: 'helvetica',
        fontSize: compactFooter ? 7.0 : 7.8,
        cellPadding: compactFooter ? 1.15 : 1.65,
        overflow: 'linebreak',
        textColor: [15, 23, 42],
        lineColor: [148, 163, 184],
        lineWidth: 0.2
      },
      headStyles: { fillColor: [11, 37, 69], textColor: 255, fontSize: compactFooter ? 7.2 : 7.8, fontStyle: 'bold', halign: 'center', cellPadding: compactFooter ? 1.15 : 1.65 },
      columnStyles: {
        0: { cellWidth: 58 },
        1: { cellWidth: 33, halign: 'right' },
        2: { cellWidth: 58 },
        3: { cellWidth: 33, halign: 'right' }
      },
      margin: { left: 14, right: 14, bottom: 4 }
    });

    p2Y = doc.lastAutoTable.finalY + (compactFooter ? 2.8 : 4.2);

    // HIGHLIGHTED FINAL CLOSING SHREE SILAK BANNER (B&W Print Friendly)
    const bannerH = compactFooter ? 13.5 : 15.5;
    doc.setFillColor(230, 234, 240);
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.9);
    doc.roundedRect(14, p2Y, 182, bannerH, 1.5, 1.5, 'FD');

    doc.setTextColor(0, 0, 0);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text('FINAL CLOSING SHREE SILAK:', 19, p2Y + 6.2);

    doc.setFontSize(7.2);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(30, 30, 30);
    doc.text('Actual Drawer Cash In-Hand = (Gross Inflow) - (Total Deductions)', 19, p2Y + bannerH - 2.8);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12.5);
    doc.setTextColor(0, 0, 0);
    doc.text(formatRs(closingSilak), pageWidth - 18, p2Y + bannerH / 2 + 1.4, { align: 'right' });

    // SIGNATURES FOOTER (Anchored strictly inside Page 2)
    const sigLineY = Math.min(pageHeight - 10, Math.max(p2Y + bannerH + 3, pageHeight - 14));
    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.3);
    doc.line(14, sigLineY, pageWidth - 14, sigLineY);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(51, 65, 85);
    doc.text('Shift Manager Signature: _______________________', 14, sigLineY + 5.5);
    doc.text('Cashier Signature: _______________________', pageWidth - 14, sigLineY + 5.5, { align: 'right' });

    const finalPageCount = doc.internal.getNumberOfPages();
    doc.save(filename);
    if (showToast) showToast(`Downloaded: ${filename}`, 'success');
    return { filename, pageCount: finalPageCount };
  } catch (err) {
    console.error('Shift Summary PDF Generation Error:', err);
    if (showToast) showToast('Error generating PDF: ' + err.message, 'error');
    return null;
  }
}
