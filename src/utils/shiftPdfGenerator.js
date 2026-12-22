import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatDateDDMMYYYY, formatDateDDMMYYYYDash, formatShortShiftLabel } from './dateUtils';
import { DEFAULT_TANK_CONFIGS, normalizeTankConfigs, normalizeTankFuelProduct, formatTankCapacityTag } from './tankConfig';

/**
 * Generates and downloads the Excel-style Shift Closing Summary & Settlement PDF
 * for any active or archived shift snapshot.
 */
export function buildShiftReportFileName(dateStr, shiftType) {
  const cleanDate = formatDateDDMMYYYYDash(dateStr || '') || 'UnknownDate';
  const cleanShift = formatShortShiftLabel(shiftType).replace(/\s+/g, '_');
  return `Shift_Report_${cleanDate}_${cleanShift}.pdf`;
}

export function generateShiftSummaryPdf(data, { showToast, stationProfile, tankConfigs: fallbackTankConfigs } = {}) {
  if (!data) return null;
  try {
    const doc = new jsPDF({
      orientation: 'p',
      unit: 'mm',
      format: 'a4'
    });

    const formatRs = (val) => `Rs. ${(parseFloat(val) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const stationName = data.stationName || stationProfile?.fuelStationName || 'SHITAL PETROL PUMP';
    const rawDate = data.date || data.shiftDate || '';
    const displayDate = formatDateDDMMYYYY(rawDate) || rawDate;
    const filename = buildShiftReportFileName(rawDate, data.shiftType);

    // 1. HEADER SECTION (Deep Marine Navy + Vibrant Azure Accent)
    doc.setFillColor(11, 37, 69); // #0B2545
    doc.rect(0, 0, pageWidth, 26, 'F');

    doc.setFillColor(2, 132, 199); // #0284C7
    doc.rect(0, 24.5, pageWidth, 1.5, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.text(stationName.toUpperCase(), 14, 10);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(56, 189, 248); // #38BDF8
    doc.text('ROJMEL HISAB', 14, 15.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(226, 232, 240);
    doc.text(`Date: ${displayDate}   |   Generated: ${data.timestamp || new Date().toLocaleTimeString('en-IN')}`, 14, 21);
    doc.text(`GSTIN: ${data.gstin || stationProfile?.gstin || 'N/A'}   |   ${data.address || stationProfile?.address || ''}`, pageWidth - 14, 21, { align: 'right' });

    let currentY = 31;

    const checkPageBreak = (neededHeight) => {
      if (currentY + neededHeight > pageHeight - 18) {
        doc.addPage();
        currentY = 15;
        return true;
      }
      return false;
    };

    const drawSectionHeader = (title) => {
      checkPageBreak(24);
      doc.setFillColor(11, 37, 69); // #0B2545
      doc.rect(14, currentY, 182, 6.5, 'F');
      doc.setFillColor(2, 132, 199); // #0284C7
      doc.rect(14, currentY, 2, 6.5, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(255, 255, 255);
      doc.text(title, 18.5, currentY + 4.5);
      currentY += 8;
    };

    // 1A. TABLE 1: UNDERGROUND TANKS STATUS
    drawSectionHeader('1. UNDERGROUND TANKS STATUS');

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
        content: remSummaryParts.join('  |  ') || 'Total Remaining Fuel: 0.00 L',
        colSpan: 5,
        styles: { fillColor: [240, 249, 255], textColor: [11, 37, 69], fontStyle: 'bold', fontSize: 8, halign: 'left' }
      }
    ]);

    autoTable(doc, {
      startY: currentY,
      head: [['Tank', 'Fuel Product', 'Capacity', 'Dip Level (cm)', 'Remaining Stock (L)']],
      body: tankStatusRows,
      theme: 'grid',
      styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 2, overflow: 'linebreak', textColor: [15, 23, 42], lineColor: [203, 213, 225], lineWidth: 0.2 },
      headStyles: { fillColor: [11, 37, 69], textColor: 255, fontSize: 8.5, fontStyle: 'bold', cellPadding: 2 },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      columnStyles: {
        0: { cellWidth: 32, fontStyle: 'bold' },
        1: { cellWidth: 52 },
        2: { cellWidth: 34 },
        3: { cellWidth: 32, halign: 'right' },
        4: { cellWidth: 32, halign: 'right', fontStyle: 'bold' }
      },
      margin: { left: 14, right: 14 }
    });

    currentY = doc.lastAutoTable.finalY + 5;

    // 2. TABLE 2: FUEL NOZZLE DISPENSED SUMMARY
    drawSectionHeader('2. FUEL NOZZLE DISPENSED SUMMARY');

    const nozzleRows = (data.nozzles || []).map((n, idx) => {
      const nozzleLabel = n.nozzleId || `N${idx + 1}`;
      return [
        nozzleLabel,
        n.productName || 'Fuel',
        (parseFloat(n.openingReading) || 0).toLocaleString('en-IN'),
        (parseFloat(n.closingReading) || 0).toLocaleString('en-IN'),
        (parseFloat(n.testingLitres) || 0).toString(),
        (parseFloat(n.salesLitres) || 0).toFixed(2),
        formatRs(n.rate || 0),
        formatRs(n.totalAmount || 0)
      ];
    });

    const pLitres = parseFloat(data.nozzleTotals?.petrolLitres) || 0;
    const pAmt = parseFloat(data.nozzleTotals?.petrolAmount) || 0;
    const dLitres = parseFloat(data.nozzleTotals?.dieselLitres) || 0;
    const dAmt = parseFloat(data.nozzleTotals?.dieselAmount) || 0;
    const sLitres = parseFloat(data.nozzleTotals?.speedLitres) || 0;
    const sAmt = parseFloat(data.nozzleTotals?.speedAmount) || 0;
    const cngKg = parseFloat(data.totalCngKgCombined ?? data.nozzleTotals?.cngKg) || 0;
    const cngAmt = parseFloat(data.totalCngAmtCombined ?? data.nozzleTotals?.cngAmount) || 0;
    const fuelTotalAmt = parseFloat(data.totalFuelSalesAmount) || (pAmt + dAmt + sAmt + cngAmt);

    nozzleRows.push([
      {
        content: `MS Petrol: ${pLitres.toFixed(2)} L (${formatRs(pAmt)})   |   HSD Diesel: ${dLitres.toFixed(2)} L (${formatRs(dAmt)})   |   Speed: ${sLitres.toFixed(2)} L (${formatRs(sAmt)})   |   CNG: ${cngKg.toFixed(2)} Kg (${formatRs(cngAmt)})`,
        colSpan: 8,
        styles: { fillColor: [248, 250, 252], textColor: [15, 23, 42], fontStyle: 'bold', fontSize: 8, halign: 'left' }
      }
    ]);
    nozzleRows.push([
      {
        content: 'TOTAL FUEL SALES:',
        colSpan: 6,
        styles: { fillColor: [240, 249, 255], textColor: [11, 37, 69], fontStyle: 'bold', halign: 'right', fontSize: 8.5 }
      },
      {
        content: formatRs(fuelTotalAmt),
        colSpan: 2,
        styles: { fillColor: [224, 242, 254], textColor: [2, 132, 199], fontStyle: 'bold', halign: 'right', fontSize: 8.5 }
      }
    ]);

    autoTable(doc, {
      startY: currentY,
      head: [['Nozzle', 'Product', 'Opening', 'Closing', 'Test (L)', 'Net Sale (L)', 'Rate (Rs.)', 'Total (Rs.)']],
      body: nozzleRows,
      theme: 'grid',
      styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 2.5, overflow: 'linebreak', textColor: [15, 23, 42], lineColor: [226, 232, 240], lineWidth: 0.2 },
      headStyles: { fillColor: [11, 37, 69], textColor: 255, fontSize: 8.5, fontStyle: 'bold', halign: 'center', cellPadding: 2.5 },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      columnStyles: {
        0: { cellWidth: 18, halign: 'center' },
        1: { cellWidth: 32 },
        2: { halign: 'right', cellWidth: 26 },
        3: { halign: 'right', cellWidth: 26 },
        4: { halign: 'right', cellWidth: 18 },
        5: { halign: 'right', cellWidth: 22 },
        6: { halign: 'right', cellWidth: 16 },
        7: { halign: 'right', cellWidth: 24 }
      },
      margin: { left: 14, right: 14 }
    });

    currentY = doc.lastAutoTable.finalY + 6;

    // 3. TABLE 3: COLLECTIONS & RECOVERIES
    drawSectionHeader('3. COLLECTIONS & RECOVERIES');

    const collectionsRows = [];

    const soldLubes = (data.lubricants || []).filter(l => (parseFloat(l.soldQty ?? l.soldCount ?? 0)) > 0);
    if (soldLubes.length > 0) {
      soldLubes.forEach(l => {
        const qty = parseFloat(l.soldQty ?? l.soldCount ?? 0) || 0;
        const unitPrice = parseFloat(l.unitPrice ?? l.rate ?? 0) || 0;
        const rowAmt = l.rowTotal ?? l.totalAmount ?? (qty * unitPrice);
        collectionsRows.push([
          'Lubricants',
          `${l.productName} (${parseFloat(l.litreVolume ?? l.volume) || 0}L)`,
          `Qty: ${qty} @ ${formatRs(unitPrice)}`,
          formatRs(rowAmt)
        ]);
      });
    } else {
      collectionsRows.push(['Lubricants', 'No lubricant items sold', '-', 'Rs. 0.00']);
    }

    const activeJama = (data.jamaEntries || []).filter(j => (parseFloat(j.amount) || 0) > 0);
    if (activeJama.length > 0) {
      activeJama.forEach(j => {
        collectionsRows.push([
          'Creditor Jama',
          j.customerName || 'Customer Recovery',
          `${j.paymentMode || 'Cash'}${j.notes ? ` (${j.notes})` : ''}`,
          formatRs(j.amount || 0)
        ]);
      });
    } else {
      collectionsRows.push(['Creditor Jama', 'No creditor recovery entries', '-', 'Rs. 0.00']);
    }

    const activeOther = (data.otherIncomeEntries || []).filter(i => (parseFloat(i.amount) || 0) > 0);
    if (activeOther.length > 0) {
      activeOther.forEach(i => {
        collectionsRows.push([
          'Other Income',
          i.category || 'Other Source',
          i.description || 'Station Income',
          formatRs(i.amount || 0)
        ]);
      });
    } else {
      collectionsRows.push(['Other Income', 'No other income entries', '-', 'Rs. 0.00']);
    }

    const totalCollections = (parseFloat(data.totalOilCngAmount) || 0) + (parseFloat(data.totalJamaRecovered) || 0) + (parseFloat(data.totalOtherIncome) || 0);
    collectionsRows.push([
      {
        content: `Subtotals -> Lubes: ${formatRs(data.totalOilCngAmount || 0)}   |   Jama Recovery: ${formatRs(data.totalJamaRecovered || 0)}   |   Other Income: ${formatRs(data.totalOtherIncome || 0)}`,
        colSpan: 4,
        styles: { fillColor: [248, 250, 252], textColor: [15, 23, 42], fontStyle: 'bold', fontSize: 8, halign: 'left' }
      }
    ]);
    collectionsRows.push([
      {
        content: 'TOTAL COLLECTIONS:',
        colSpan: 3,
        styles: { fillColor: [240, 249, 255], textColor: [11, 37, 69], fontStyle: 'bold', halign: 'right', fontSize: 8.5 }
      },
      {
        content: formatRs(totalCollections),
        styles: { fillColor: [209, 250, 229], textColor: [4, 120, 87], fontStyle: 'bold', halign: 'right', fontSize: 8.5 }
      }
    ]);

    autoTable(doc, {
      startY: currentY,
      head: [['Category', 'Particulars', 'Details', 'Amount (Rs.)']],
      body: collectionsRows,
      theme: 'grid',
      styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 2.5, overflow: 'linebreak', textColor: [15, 23, 42], lineColor: [226, 232, 240], lineWidth: 0.2 },
      headStyles: { fillColor: [11, 37, 69], textColor: 255, fontSize: 8.5, fontStyle: 'bold', cellPadding: 2.5 },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      columnStyles: {
        0: { cellWidth: 42 },
        1: { cellWidth: 55 },
        2: { cellWidth: 53 },
        3: { halign: 'right', cellWidth: 32 }
      },
      margin: { left: 14, right: 14 }
    });

    currentY = doc.lastAutoTable.finalY + 6;

    // 4. TABLE 4: DEDUCTIONS & SETTLEMENTS (WITH DYNAMIC PARTY-WISE DEBIT GROUPING)
    drawSectionHeader('4. DEDUCTIONS & SETTLEMENTS');

    const deductionsRows = [];

    const activeDebits = (data.debitEntries || []).filter(d => (parseFloat(d.amount) || 0) > 0);
    if (activeDebits.length > 0) {
      const partyDebitMap = new Map();
      activeDebits.forEach(d => {
        const rawName = (d.customerName || 'Unnamed Customer').trim();
        const key = rawName.toLowerCase();
        const amt = parseFloat(d.amount) || 0;
        const ltrs = parseFloat(d.litres ?? d.qty ?? d.volume ?? 0) || 0;
        if (!partyDebitMap.has(key)) {
          partyDebitMap.set(key, {
            displayName: rawName || 'Unnamed Customer',
            totalAmount: 0,
            totalLitres: 0,
            count: 0
          });
        }
        const entry = partyDebitMap.get(key);
        entry.totalAmount += amt;
        entry.totalLitres += ltrs;
        entry.count += 1;
      });

      let groupedTotal = 0;
      Array.from(partyDebitMap.values()).forEach((grp) => {
        groupedTotal += grp.totalAmount;
        const detailsParts = [];
        if (grp.count > 1) detailsParts.push(`${grp.count} slips`);
        if (grp.totalLitres > 0) detailsParts.push(`${grp.totalLitres.toFixed(2)} L`);
        deductionsRows.push([
          'Customer Debit',
          grp.displayName,
          detailsParts.join(' | ') || '-',
          `- ${formatRs(grp.totalAmount)}`
        ]);
      });

      const effectiveDebitsTotal = parseFloat(data.totalCustomerDebits) || groupedTotal;
      deductionsRows.push([
        {
          content: `Total Customer Debits (All Parties):`,
          colSpan: 3,
          styles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold', halign: 'right', fontSize: 8.5 }
        },
        {
          content: formatRs(effectiveDebitsTotal),
          styles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold', halign: 'right', fontSize: 8.5 }
        }
      ]);
    } else {
      deductionsRows.push(['Customer Debit', 'No credit slips issued', '-', 'Rs. 0.00']);
    }

    const upiAmt = (data.digitalPayEntries || []).filter(d => d.method === 'UPI').reduce((s, d) => s + (parseFloat(d.amount) || 0), 0);
    const cardAmt = (data.digitalPayEntries || []).filter(d => d.method === 'CARD').reduce((s, d) => s + (parseFloat(d.amount) || 0), 0);
    const smartAmt = (data.smartMoneyEntries || []).reduce((s, d) => s + (parseFloat(d.amount) || 0), 0);
    const totalDigital = upiAmt + cardAmt + smartAmt;

    deductionsRows.push([
      'Digital Settlements',
      `UPI/QR: ${formatRs(upiAmt)} | Card/POS: ${formatRs(cardAmt)}`,
      `Smart Fleet Cards: ${formatRs(smartAmt)}`,
      `- ${formatRs(totalDigital)}`
    ]);

    const activeExpenses = (data.expenseEntries || []).filter(e => (parseFloat(e.amount) || 0) > 0);
    if (activeExpenses.length > 0) {
      activeExpenses.forEach(e => {
        const rawCat = String(e.category || '').trim();
        const catLower = rawCat.toLowerCase();
        const displayCategory = (catLower === 'ushina khata' || catLower === 'ushina') ? 'Staff Hisab' : (rawCat || 'Expense');
        deductionsRows.push([
          displayCategory,
          e.description || 'Station Expense',
          'Cash Drawer Paid',
          `- ${formatRs(e.amount || 0)}`
        ]);
      });
    } else {
      deductionsRows.push(['Daily Expenses', 'No station expenses recorded', '-', 'Rs. 0.00']);
    }

    const activeBanks = (data.bankEntries || []).filter(b => (parseFloat(b.amount) || 0) > 0);
    if (activeBanks.length > 0) {
      activeBanks.forEach(b => {
        deductionsRows.push([
          'Bank Deposit',
          b.bankName || 'Station Bank Account',
          `Slip: ${b.slipNo || 'DEP-AUTO'} (${b.depositedBy || 'Manager'})`,
          `- ${formatRs(b.amount || 0)}`
        ]);
      });
    } else {
      deductionsRows.push(['Bank Deposit', 'No bank deposits recorded', '-', 'Rs. 0.00']);
    }

    deductionsRows.push([
      {
        content: `Subtotals -> Debits: ${formatRs(data.totalCustomerDebits || 0)}   |   Digital: ${formatRs(totalDigital)}   |   Expenses: ${formatRs(data.totalExpensesKharch || 0)}   |   Bank: ${formatRs(data.totalBankDeposits || 0)}`,
        colSpan: 4,
        styles: { fillColor: [248, 250, 252], textColor: [15, 23, 42], fontStyle: 'bold', fontSize: 8, halign: 'left' }
      }
    ]);
    deductionsRows.push([
      {
        content: 'TOTAL DEDUCTIONS & SETTLEMENTS:',
        colSpan: 3,
        styles: { fillColor: [240, 249, 255], textColor: [11, 37, 69], fontStyle: 'bold', halign: 'right', fontSize: 8.5 }
      },
      {
        content: `- ${formatRs(data.totalOutflowDeductions || 0)}`,
        styles: { fillColor: [255, 228, 230], textColor: [190, 18, 60], fontStyle: 'bold', halign: 'right', fontSize: 8.5 }
      }
    ]);

    autoTable(doc, {
      startY: currentY,
      head: [['Deduction Type', 'Particulars', 'Details', 'Amount (Rs.)']],
      body: deductionsRows,
      theme: 'grid',
      styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 2.5, overflow: 'linebreak', textColor: [15, 23, 42], lineColor: [226, 232, 240], lineWidth: 0.2 },
      headStyles: { fillColor: [11, 37, 69], textColor: 255, fontSize: 8.5, fontStyle: 'bold', cellPadding: 2.5 },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      columnStyles: {
        0: { cellWidth: 42 },
        1: { cellWidth: 55 },
        2: { cellWidth: 53 },
        3: { halign: 'right', cellWidth: 32 }
      },
      margin: { left: 14, right: 14 }
    });

    currentY = doc.lastAutoTable.finalY + 6;

    // 5. FOOTER BALANCE SHEET (FINAL SHREE SILAK SUMMARY)
    drawSectionHeader('5. FINAL SHREE SILAK');

    const balanceSheetRows = [
      ['1. Opening Shree Silak', `+ ${formatRs(data.openingShreeSilak)}`, '1. Customer Debits', `- ${formatRs(data.totalCustomerDebits)}`],
      ['2. Fuel Sales Revenue', `+ ${formatRs(data.totalFuelSalesAmount)}`, '2. Digital & Smart Money', `- ${formatRs(totalDigital)}`],
      ['3. Lubricants Sales', `+ ${formatRs(data.totalOilCngAmount)}`, '3. Expenses Kharch', `- ${formatRs(data.totalExpensesKharch)}`],
      ['4. Creditor Jama Recovery', `+ ${formatRs(data.totalJamaRecovered)}`, '4. Bank Deposits', `- ${formatRs(data.totalBankDeposits)}`],
      ['5. Other Station Income', `+ ${formatRs(data.totalOtherIncome)}`, 'TOTAL OPERATIONAL DEDUCTIONS', `- ${formatRs(data.totalOutflowDeductions)}`],
      [
        {
          content: `TOTAL GROSS INFLOW: ${formatRs(data.totalInflowGrossCashIn)}`,
          colSpan: 2,
          styles: { fillColor: [236, 253, 245], textColor: [4, 120, 87], fontStyle: 'bold', fontSize: 8.5 }
        },
        {
          content: `TOTAL DEDUCTIONS: - ${formatRs(data.totalOutflowDeductions)}`,
          colSpan: 2,
          styles: { fillColor: [255, 241, 242], textColor: [190, 18, 60], fontStyle: 'bold', fontSize: 8.5, halign: 'right' }
        }
      ]
    ];

    autoTable(doc, {
      startY: currentY,
      head: [['CASH INFLOW', 'AMOUNT (Rs.)', 'DEDUCTIONS', 'AMOUNT (Rs.)']],
      body: balanceSheetRows,
      theme: 'grid',
      styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 2.5, overflow: 'linebreak', textColor: [15, 23, 42], lineColor: [226, 232, 240], lineWidth: 0.2 },
      headStyles: { fillColor: [11, 37, 69], textColor: 255, fontSize: 8.5, fontStyle: 'bold', halign: 'center', cellPadding: 2.5 },
      columnStyles: {
        0: { cellWidth: 58 },
        1: { cellWidth: 33, halign: 'right' },
        2: { cellWidth: 58 },
        3: { cellWidth: 33, halign: 'right' }
      },
      margin: { left: 14, right: 14 }
    });

    currentY = doc.lastAutoTable.finalY + 5;

    // Closing Shree Silak High-Contrast Monochrome-Friendly Hero Box
    checkPageBreak(25);
    doc.setFillColor(230, 234, 240);
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.8);
    doc.roundedRect(14, currentY, 182, 17, 1.5, 1.5, 'FD');

    doc.setTextColor(0, 0, 0);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.text('FINAL CLOSING SHREE SILAK', 19, currentY + 7.5);

    doc.setFontSize(8);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(30, 30, 30);
    doc.text(`Actual Drawer Cash In-Hand  |  (Gross Inflow ${formatRs(data.totalInflowGrossCashIn)}) - (Total Deductions ${formatRs(data.totalOutflowDeductions)})`, 19, currentY + 13);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(0, 0, 0);
    doc.text(formatRs(data.closingShreeSilak), pageWidth - 18, currentY + 10.5, { align: 'right' });

    currentY += 22;

    // Signatures Only
    checkPageBreak(15);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.3);
    doc.line(14, currentY, pageWidth - 14, currentY);

    currentY += 6;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text('Shift Manager Signature: _______________________', 14, currentY);
    doc.text('Cashier Signature: _______________________', pageWidth - 14, currentY, { align: 'right' });

    doc.save(filename);
    if (showToast) showToast(`Downloaded: ${filename}`, 'success');
    return { filename };
  } catch (err) {
    console.error('Shift Summary PDF Generation Error:', err);
    if (showToast) showToast('Error generating PDF: ' + err.message, 'error');
    return null;
  }
}
