import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatDateDDMMYYYY, formatDateDDMMYYYYDash, formatShortShiftLabel } from './dateUtils';
import { DEFAULT_TANK_CONFIGS, normalizeTankConfigs, normalizeTankFuelProduct, formatTankCapacityTag } from './tankConfig';

/**
 * Generates and downloads the strict 2-Page Rojmel Hisab PDF report
 * for any active or archived shift snapshot.
 * Page 1: Header, Underground Tanks Status, Fuel Nozzle Dispensed Summary, Collections & Recoveries.
 * Page 2: 2-Column Vertical Split (Customer Debits | Expenses, Digital & Bank) + Final Shree Silak + Signatures.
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

    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const stationName = String(data.stationName || stationProfile?.fuelStationName || 'SHITAL PETROL PUMP').trim();
    const rawDate = data.date || data.shiftDate || '';
    const displayDate = formatDateDDMMYYYY(rawDate) || rawDate || '-';
    const generatedTime = formatGeneratedClock(data.timestamp);
    const gstin = data.gstin || stationProfile?.gstin || 'N/A';
    const address = String(data.address || stationProfile?.address || '').trim();
    const filename = buildShiftReportFileName(rawDate, data.shiftType);

    const drawBarHeader = (title, yPos) => {
      doc.setFillColor(11, 37, 69); // #0B2545 (prints dark slate/black in B&W)
      doc.rect(14, yPos, 182, 6, 'F');
      doc.setFillColor(2, 132, 199); // #0284C7 accent
      doc.rect(14, yPos, 2, 6, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      doc.setTextColor(255, 255, 255);
      doc.text(title, 18, yPos + 4.2);
      return yPos + 7.2;
    };

    // =========================================================================
    // PAGE 1: HEADER, UNDERGROUND TANKS, FUEL NOZZLES & COLLECTIONS (JAMA SIDE)
    // =========================================================================
    doc.setFillColor(11, 37, 69);
    doc.rect(0, 0, pageWidth, 23, 'F');
    doc.setFillColor(2, 132, 199);
    doc.rect(0, 21.8, pageWidth, 1.2, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13.5);
    doc.text(stationName.toUpperCase(), 14, 8.8);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(186, 230, 253);
    doc.text('ROJMEL HISAB', 14, 14.2);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(226, 232, 240);
    doc.text(
      `Date: ${displayDate}${generatedTime ? `   |   Generated: ${generatedTime}` : ''}`,
      14,
      19.2
    );
    doc.text(
      `GSTIN: ${gstin}${address ? `   |   ${address}` : ''}`,
      pageWidth - 14,
      19.2,
      { align: 'right' }
    );

    // Precompute Page 1 tables to dynamically keep Page 1 compact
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

      return [
        tank.label || `Tank ${idx + 1}`,
        normProd,
        capText,
        dipText,
        remText
      ];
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
        styles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold', fontSize: 7.5, halign: 'left' }
      }
    ]);

    const safeNozzles = Array.isArray(data.nozzles) ? data.nozzles : [];
    const nozzleRows = safeNozzles.map((n, idx) => {
      const cleanId = String(n?.nozzleId || `N${idx + 1}`)
        .replace(/\s*\((MS|HSD|XP|CNG|Petrol|Diesel|Speed)\)\s*/gi, '')
        .trim() || `N${idx + 1}`;
      return [
        cleanId,
        n?.productName || 'Fuel',
        (Number(n?.openingReading) || 0).toLocaleString('en-IN'),
        (Number(n?.closingReading) || 0).toLocaleString('en-IN'),
        (Number(n?.salesLitres) || 0).toFixed(2),
        formatRs(n?.rate || 0),
        formatRs(n?.totalAmount || 0)
      ];
    });

    const pLitres = Number(data.nozzleTotals?.petrolLitres) || 0;
    const pAmt = Number(data.nozzleTotals?.petrolAmount) || 0;
    const dLitres = Number(data.nozzleTotals?.dieselLitres) || 0;
    const dAmt = Number(data.nozzleTotals?.dieselAmount) || 0;
    const sLitres = Number(data.nozzleTotals?.speedLitres) || 0;
    const sAmt = Number(data.nozzleTotals?.speedAmount) || 0;
    const cngKg = Number(data.totalCngKgCombined ?? data.nozzleTotals?.cngKg) || 0;
    const cngAmt = Number(data.totalCngAmtCombined ?? data.nozzleTotals?.cngAmount) || 0;
    const fuelTotalAmt = Number(data.totalFuelSalesAmount) || (pAmt + dAmt + sAmt + cngAmt);

    nozzleRows.push([
      {
        content: `MS Petrol: ${pLitres.toFixed(2)} L (${formatRs(pAmt)})   |   HSD Diesel: ${dLitres.toFixed(2)} L (${formatRs(dAmt)})   |   Speed: ${sLitres.toFixed(2)} L (${formatRs(sAmt)})   |   CNG: ${cngKg.toFixed(2)} Kg (${formatRs(cngAmt)})`,
        colSpan: 7,
        styles: { fillColor: [248, 250, 252], textColor: [15, 23, 42], fontStyle: 'bold', fontSize: 7.5, halign: 'left' }
      }
    ]);
    nozzleRows.push([
      {
        content: 'TOTAL FUEL SALES:',
        colSpan: 5,
        styles: { fillColor: [241, 245, 249], textColor: [11, 37, 69], fontStyle: 'bold', halign: 'right', fontSize: 8 }
      },
      {
        content: formatRs(fuelTotalAmt),
        colSpan: 2,
        styles: { fillColor: [224, 242, 254], textColor: [11, 37, 69], fontStyle: 'bold', halign: 'right', fontSize: 8 }
      }
    ]);

    const collectionsRows = [];
    const soldLubes = (Array.isArray(data.lubricants) ? data.lubricants : []).filter(
      l => (Number(l?.soldQty ?? l?.soldCount ?? 0)) > 0
    );
    if (soldLubes.length > 0) {
      soldLubes.forEach(l => {
        const qty = Number(l?.soldQty ?? l?.soldCount ?? 0) || 0;
        const unitPrice = Number(l?.unitPrice ?? l?.rate ?? 0) || 0;
        const rowAmt = l?.rowTotal ?? l?.totalAmount ?? (qty * unitPrice);
        collectionsRows.push([
          'Lubricants',
          `${l?.productName || 'Lubricant'} (${Number(l?.litreVolume ?? l?.volume) || 0}L)`,
          `Qty: ${qty} @ ${formatRs(unitPrice)}`,
          formatRs(rowAmt)
        ]);
      });
    } else {
      collectionsRows.push(['Lubricants', 'No lubricant items sold', '-', 'Rs. 0.00']);
    }

    const activeJama = (Array.isArray(data.jamaEntries) ? data.jamaEntries : []).filter(j => (Number(j?.amount) || 0) > 0);
    if (activeJama.length > 0) {
      activeJama.forEach(j => {
        collectionsRows.push([
          'Creditor Jama',
          j?.customerName || 'Customer Recovery',
          `${j?.paymentMode || 'Cash'}${j?.notes ? ` (${j.notes})` : ''}`,
          formatRs(j?.amount || 0)
        ]);
      });
    } else {
      collectionsRows.push(['Creditor Jama', 'No creditor recovery entries', '-', 'Rs. 0.00']);
    }

    const activeOther = (Array.isArray(data.otherIncomeEntries) ? data.otherIncomeEntries : []).filter(i => (Number(i?.amount) || 0) > 0);
    if (activeOther.length > 0) {
      activeOther.forEach(i => {
        collectionsRows.push([
          'Other Income',
          i?.category || i?.source || 'Other Source',
          i?.description || i?.remarks || 'Station Income',
          formatRs(i?.amount || 0)
        ]);
      });
    } else {
      collectionsRows.push(['Other Income', 'No other income entries', '-', 'Rs. 0.00']);
    }

    const totalCollections =
      (Number(data.totalOilCngAmount) || 0) +
      (Number(data.totalJamaRecovered) || 0) +
      (Number(data.totalOtherIncome) || 0);

    collectionsRows.push([
      {
        content: `Subtotals -> Lubes: ${formatRs(data.totalOilCngAmount || 0)}   |   Jama Recovery: ${formatRs(data.totalJamaRecovered || 0)}   |   Other Income: ${formatRs(data.totalOtherIncome || 0)}`,
        colSpan: 4,
        styles: { fillColor: [248, 250, 252], textColor: [15, 23, 42], fontStyle: 'bold', fontSize: 7.5, halign: 'left' }
      }
    ]);
    collectionsRows.push([
      {
        content: 'TOTAL COLLECTIONS:',
        colSpan: 3,
        styles: { fillColor: [241, 245, 249], textColor: [11, 37, 69], fontStyle: 'bold', halign: 'right', fontSize: 8 }
      },
      {
        content: formatRs(totalCollections),
        styles: { fillColor: [220, 252, 231], textColor: [6, 78, 59], fontStyle: 'bold', halign: 'right', fontSize: 8 }
      }
    ]);

    // Adaptive density on Page 1 so Tanks + Nozzles + Collections fit comfortably on Page 1
    const page1RowBudget = tankStatusRows.length + nozzleRows.length + collectionsRows.length;
    const p1FontSize = page1RowBudget > 32 ? 6.8 : page1RowBudget > 24 ? 7.4 : 8.0;
    const p1CellPad = page1RowBudget > 32 ? 1.2 : page1RowBudget > 24 ? 1.5 : 1.9;

    let currentY = 26.5;

    // 1. UNDERGROUND TANKS STATUS
    currentY = drawBarHeader('1. UNDERGROUND TANKS STATUS', currentY);
    autoTable(doc, {
      startY: currentY,
      head: [['Tank', 'Fuel Product', 'Capacity', 'Dip Level (cm)', 'Remaining Stock (L)']],
      body: tankStatusRows,
      theme: 'grid',
      pageBreak: 'avoid',
      styles: {
        font: 'helvetica',
        fontSize: p1FontSize,
        cellPadding: p1CellPad,
        overflow: 'linebreak',
        textColor: [15, 23, 42],
        lineColor: [148, 163, 184],
        lineWidth: 0.2
      },
      headStyles: { fillColor: [11, 37, 69], textColor: 255, fontSize: p1FontSize, fontStyle: 'bold', cellPadding: p1CellPad },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      columnStyles: {
        0: { cellWidth: 26, fontStyle: 'bold' },
        1: { cellWidth: 44 },
        2: { cellWidth: 44 },
        3: { cellWidth: 32, halign: 'right' },
        4: { cellWidth: 36, halign: 'right', fontStyle: 'bold' }
      },
      margin: { left: 14, right: 14 }
    });

    currentY = doc.lastAutoTable.finalY + 3.5;

    // 2. FUEL NOZZLE DISPENSED SUMMARY
    currentY = drawBarHeader('2. FUEL NOZZLE DISPENSED SUMMARY', currentY);
    autoTable(doc, {
      startY: currentY,
      head: [['Nozzle', 'Product', 'Opening', 'Closing', 'Net Sale (L)', 'Rate (Rs.)', 'Total (Rs.)']],
      body: nozzleRows,
      theme: 'grid',
      pageBreak: 'avoid',
      styles: {
        font: 'helvetica',
        fontSize: p1FontSize,
        cellPadding: p1CellPad,
        overflow: 'linebreak',
        textColor: [15, 23, 42],
        lineColor: [148, 163, 184],
        lineWidth: 0.2
      },
      headStyles: { fillColor: [11, 37, 69], textColor: 255, fontSize: p1FontSize, fontStyle: 'bold', halign: 'center', cellPadding: p1CellPad },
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
      margin: { left: 14, right: 14 }
    });

    currentY = doc.lastAutoTable.finalY + 3.5;

    // 3. COLLECTIONS & RECOVERIES (JAMA SIDE)
    currentY = drawBarHeader('3. COLLECTIONS & RECOVERIES', currentY);
    autoTable(doc, {
      startY: currentY,
      head: [['Category', 'Particulars', 'Details', 'Amount (Rs.)']],
      body: collectionsRows,
      theme: 'grid',
      styles: {
        font: 'helvetica',
        fontSize: p1FontSize,
        cellPadding: p1CellPad,
        overflow: 'linebreak',
        textColor: [15, 23, 42],
        lineColor: [148, 163, 184],
        lineWidth: 0.2
      },
      headStyles: { fillColor: [11, 37, 69], textColor: 255, fontSize: p1FontSize, fontStyle: 'bold', cellPadding: p1CellPad },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      columnStyles: {
        0: { cellWidth: 36, fontStyle: 'bold' },
        1: { cellWidth: 56 },
        2: { cellWidth: 58 },
        3: { halign: 'right', cellWidth: 32, fontStyle: 'bold' }
      },
      margin: { left: 14, right: 14 }
    });

    // =========================================================================
    // PAGE 2: 2-COLUMN SPLIT (DEBITS | EXPENSES & SETTLEMENTS) + FINAL SILAK
    // =========================================================================
    doc.addPage();

    // Compact Page 2 Header Repeat
    doc.setFillColor(11, 37, 69);
    doc.rect(0, 0, pageWidth, 13, 'F');
    doc.setFillColor(2, 132, 199);
    doc.rect(0, 12.2, pageWidth, 0.8, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(255, 255, 255);
    doc.text(`${stationName.toUpperCase()} — ROJMEL HISAB`, 14, 8.2);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(226, 232, 240);
    doc.text(`Date: ${displayDate}   |   Page 2 of 2`, pageWidth - 14, 8.2, { align: 'right' });

    const splitTopY = 16.5;

    // LEFT COLUMN DATA: Customer Debits (Udhar Parties) grouped dynamically
    const activeDebits = (Array.isArray(data.debitEntries) ? data.debitEntries : []).filter(
      d => (Number(d?.amount) || 0) > 0
    );
    const leftDebitRows = [];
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
        leftDebitRows.push([
          grp.name,
          qtyParts.join(' / ') || '1 slip',
          formatRs(grp.totalAmount)
        ]);
      });
    } else {
      leftDebitRows.push(['No credit slips issued', '-', 'Rs. 0.00']);
    }

    const totalCustomerDebits = Number(data.totalCustomerDebits) || groupedDebitTotal;
    leftDebitRows.push([
      {
        content: 'Total Customer Debits:',
        colSpan: 2,
        styles: { fillColor: [241, 245, 249], textColor: [11, 37, 69], fontStyle: 'bold', halign: 'right' }
      },
      {
        content: `- ${formatRs(totalCustomerDebits)}`,
        styles: { fillColor: [255, 228, 230], textColor: [159, 18, 57], fontStyle: 'bold', halign: 'right' }
      }
    ]);

    // RIGHT COLUMN DATA: Expenses, Digital & Bank
    const upiAmt = (Array.isArray(data.digitalPayEntries) ? data.digitalPayEntries : [])
      .filter(d => d?.method === 'UPI' || !d?.method)
      .reduce((s, d) => s + (Number(d?.amount) || 0), 0);
    const cardAmt = (Array.isArray(data.digitalPayEntries) ? data.digitalPayEntries : [])
      .filter(d => d?.method === 'CARD')
      .reduce((s, d) => s + (Number(d?.amount) || 0), 0);
    const smartAmt = (Array.isArray(data.smartMoneyEntries) ? data.smartMoneyEntries : [])
      .reduce((s, d) => s + (Number(d?.amount) || 0), 0);
    const totalDigital = upiAmt + cardAmt + smartAmt;

    const rightDeductionRows = [];

    if (upiAmt > 0) rightDeductionRows.push(['Digital (UPI/QR)', 'UPI Settlements', formatRs(upiAmt)]);
    if (cardAmt > 0) rightDeductionRows.push(['Digital (Card/POS)', 'Card Swipes', formatRs(cardAmt)]);
    if (smartAmt > 0) rightDeductionRows.push(['Digital (Fleet)', 'Smart Fleet Cards', formatRs(smartAmt)]);
    if (upiAmt === 0 && cardAmt === 0 && smartAmt === 0) {
      rightDeductionRows.push(['Digital Settlements', 'None recorded', 'Rs. 0.00']);
    }

    const activeExpenses = (Array.isArray(data.expenseEntries) ? data.expenseEntries : []).filter(
      e => (Number(e?.amount) || 0) > 0
    );
    if (activeExpenses.length > 0) {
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
        rightDeductionRows.push([
          headLabel,
          e?.description || 'Station Expense',
          formatRs(e?.amount || 0)
        ]);
      });
    } else {
      rightDeductionRows.push(['Pump / Staff Exp', 'No expenses recorded', 'Rs. 0.00']);
    }

    const activeBanks = (Array.isArray(data.bankEntries) ? data.bankEntries : []).filter(
      b => (Number(b?.amount) || 0) > 0
    );
    if (activeBanks.length > 0) {
      activeBanks.forEach(b => {
        rightDeductionRows.push([
          'Bank Deposit',
          `${b?.bankName || 'Bank'}${b?.slipNo ? ` (${b.slipNo})` : ''}`,
          formatRs(b?.amount || 0)
        ]);
      });
    } else {
      rightDeductionRows.push(['Bank Deposit', 'No deposits recorded', 'Rs. 0.00']);
    }

    const totalExpensesKharch = Number(data.totalExpensesKharch) || activeExpenses.reduce((s, e) => s + (Number(e?.amount) || 0), 0);
    const totalBankDeposits = Number(data.totalBankDeposits) || activeBanks.reduce((s, b) => s + (Number(b?.amount) || 0), 0);
    const totalOtherDeductions = totalDigital + totalExpensesKharch + totalBankDeposits;

    rightDeductionRows.push([
      {
        content: 'Total Other Deductions:',
        colSpan: 2,
        styles: { fillColor: [241, 245, 249], textColor: [11, 37, 69], fontStyle: 'bold', halign: 'right' }
      },
      {
        content: `- ${formatRs(totalOtherDeductions)}`,
        styles: { fillColor: [255, 228, 230], textColor: [159, 18, 57], fontStyle: 'bold', halign: 'right' }
      }
    ]);

    // Dynamic scaling for 2-column split so even 20-25+ parties never overflow to Page 3
    const maxSplitRows = Math.max(leftDebitRows.length, rightDeductionRows.length);
    let splitFontSize = 7.6;
    let splitCellPadding = 1.6;
    if (maxSplitRows > 24) {
      splitFontSize = 5.8;
      splitCellPadding = 0.75;
    } else if (maxSplitRows > 18) {
      splitFontSize = 6.4;
      splitCellPadding = 0.95;
    } else if (maxSplitRows > 13) {
      splitFontSize = 7.0;
      splitCellPadding = 1.25;
    }

    const leftX = 14;
    const colBoxWidth = 88.5;
    const rightX = 107.5;
    const centerDividerX = 105;

    // Column Header Bars
    doc.setFillColor(11, 37, 69);
    doc.rect(leftX, splitTopY, colBoxWidth, 5.8, 'F');
    doc.rect(rightX, splitTopY, colBoxWidth, 5.8, 'F');
    doc.setFillColor(2, 132, 199);
    doc.rect(leftX, splitTopY, 1.8, 5.8, 'F');
    doc.rect(rightX, splitTopY, 1.8, 5.8, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(255, 255, 255);
    doc.text('Customer Debits (Udhar Parties)', leftX + 3.5, splitTopY + 4);
    doc.text('Expenses, Digital & Bank', rightX + 3.5, splitTopY + 4);

    const splitTableStartY = splitTopY + 6.8;

    autoTable(doc, {
      startY: splitTableStartY,
      head: [['Party Name', 'Qty / Slips', 'Amount (Rs.)']],
      body: leftDebitRows,
      theme: 'grid',
      pageBreak: 'avoid',
      tableWidth: colBoxWidth,
      margin: { left: leftX, right: pageWidth - (leftX + colBoxWidth) },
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
      body: rightDeductionRows,
      theme: 'grid',
      pageBreak: 'avoid',
      tableWidth: colBoxWidth,
      margin: { left: rightX, right: 14 },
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

    // Reserve footer space cleanly on Page 2 (~78mm for Summary Box + Hero Banner + Signatures)
    const remainingHeight = pageHeight - splitBottomY - 10;
    const compactFooter = remainingHeight < 80;
    let p2Y = splitBottomY + (compactFooter ? 3 : 5);

    const totalOutflow = Number(data.totalOutflowDeductions) || (totalCustomerDebits + totalOtherDeductions);
    const totalGrossInflow = Number(data.totalInflowGrossCashIn) || (
      (Number(data.openingShreeSilak) || 0) +
      (Number(data.totalFuelSalesAmount) || 0) +
      (Number(data.totalOilCngAmount) || 0) +
      (Number(data.totalJamaRecovered) || 0) +
      (Number(data.totalOtherIncome) || 0)
    );
    const closingSilak =
      data.closingShreeSilak !== undefined && data.closingShreeSilak !== null
        ? Number(data.closingShreeSilak) || 0
        : totalGrossInflow - totalOutflow;

    // FINAL SHREE SILAK FULL-WIDTH SUMMARY BOX
    p2Y = drawBarHeader('FINAL SHREE SILAK', p2Y);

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
          styles: { fillColor: [236, 253, 245], textColor: [6, 78, 59], fontStyle: 'bold', fontSize: compactFooter ? 7.5 : 8 }
        },
        {
          content: `TOTAL DEDUCTIONS: - ${formatRs(totalOutflow)}`,
          colSpan: 2,
          styles: { fillColor: [255, 241, 242], textColor: [159, 18, 57], fontStyle: 'bold', fontSize: compactFooter ? 7.5 : 8, halign: 'right' }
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
        fontSize: compactFooter ? 7.3 : 8.0,
        cellPadding: compactFooter ? 1.3 : 1.8,
        overflow: 'linebreak',
        textColor: [15, 23, 42],
        lineColor: [148, 163, 184],
        lineWidth: 0.2
      },
      headStyles: { fillColor: [11, 37, 69], textColor: 255, fontSize: compactFooter ? 7.5 : 8.0, fontStyle: 'bold', halign: 'center', cellPadding: compactFooter ? 1.3 : 1.8 },
      columnStyles: {
        0: { cellWidth: 58 },
        1: { cellWidth: 33, halign: 'right' },
        2: { cellWidth: 58 },
        3: { cellWidth: 33, halign: 'right' }
      },
      margin: { left: 14, right: 14 }
    });

    p2Y = doc.lastAutoTable.finalY + (compactFooter ? 3.5 : 5);

    // HIGHLIGHTED FINAL CLOSING SHREE SILAK BANNER (B&W Print Friendly)
    const bannerH = compactFooter ? 14.5 : 16.5;
    doc.setFillColor(230, 234, 240);
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.9);
    doc.roundedRect(14, p2Y, 182, bannerH, 1.5, 1.5, 'FD');

    doc.setTextColor(0, 0, 0);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11.5);
    doc.text('FINAL CLOSING SHREE SILAK:', 19, p2Y + 6.8);

    doc.setFontSize(7.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(30, 30, 30);
    doc.text('Actual Drawer Cash In-Hand = (Gross Inflow) - (Total Deductions)', 19, p2Y + bannerH - 3.2);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(0, 0, 0);
    doc.text(formatRs(closingSilak), pageWidth - 18, p2Y + (bannerH / 2) + 1.5, { align: 'right' });

    // SIGNATURES FOOTER (Anchored cleanly at bottom of Page 2)
    const sigLineY = Math.max(p2Y + bannerH + 4, pageHeight - 16);
    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.3);
    doc.line(14, sigLineY, pageWidth - 14, sigLineY);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(51, 65, 85);
    doc.text('Shift Manager Signature: _______________________', 14, sigLineY + 6);
    doc.text('Cashier Signature: _______________________', pageWidth - 14, sigLineY + 6, { align: 'right' });

    doc.save(filename);
    if (showToast) showToast(`Downloaded: ${filename}`, 'success');
    return { filename, pageCount: doc.internal.getNumberOfPages() };
  } catch (err) {
    console.error('Shift Summary PDF Generation Error:', err);
    if (showToast) showToast('Error generating PDF: ' + err.message, 'error');
    return null;
  }
}
