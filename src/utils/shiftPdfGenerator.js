import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatDateDDMMYYYY, formatDateDDMMYYYYDash, formatShortShiftLabel } from './dateUtils';

/**
 * Generates and downloads the Excel-style Shift Closing Summary & Settlement PDF
 * for any active or archived shift snapshot.
 */
export function buildShiftReportFileName(dateStr, shiftType) {
  const cleanDate = formatDateDDMMYYYYDash(dateStr || '') || 'UnknownDate';
  const cleanShift = formatShortShiftLabel(shiftType).replace(/\s+/g, '_');
  return `Shift_Report_${cleanDate}_${cleanShift}.pdf`;
}

export function generateShiftSummaryPdf(data, { showToast, stationProfile } = {}) {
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
    doc.setFontSize(9);
    doc.setTextColor(56, 189, 248); // #38BDF8
    doc.text('DAILY SHIFT CLOSING SUMMARY & SETTLEMENT REPORT', 14, 15.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(226, 232, 240);
    doc.text(`Shift Date: ${displayDate}   |   Shift: ${data.shiftType || 'Day Shift'}   |   Generated: ${data.timestamp || new Date().toLocaleTimeString('en-IN')}`, 14, 21);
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

    // 2. TABLE 1: FUEL NOZZLE DISPENSED SUMMARY (SECTION A)
    drawSectionHeader('1. FUEL NOZZLE DISPENSED SUMMARY (SECTION A)');

    const nozzleRows = (data.nozzles || []).map((n, idx) => {
      const mpdLabel = n.mpdId || `MPD-${Math.floor(idx / 4) + 1}`;
      const nozzleLabel = n.nozzleId || `N${idx + 1}`;
      return [
        `${mpdLabel} / ${nozzleLabel}`,
        n.productName || 'Fuel',
        (parseFloat(n.openingReading) || 0).toLocaleString('en-IN'),
        (parseFloat(n.closingReading) || 0).toLocaleString('en-IN'),
        (parseFloat(n.testingLitres) || 0).toString(),
        (parseFloat(n.salesLitres) || 0).toFixed(2),
        formatRs(n.rate || 0),
        formatRs(n.totalAmount || 0)
      ];
    });

    const pLitres = data.nozzleTotals?.petrolLitres || 0;
    const pAmt = data.nozzleTotals?.petrolAmount || 0;
    const dLitres = data.nozzleTotals?.dieselLitres || 0;
    const dAmt = data.nozzleTotals?.dieselAmount || 0;
    const sLitres = data.nozzleTotals?.speedLitres || 0;
    const sAmt = data.nozzleTotals?.speedAmount || 0;
    const cngKg = data.totalCngKgCombined || data.nozzleTotals?.cngKg || 0;
    const cngAmt = data.totalCngAmtCombined || data.nozzleTotals?.cngAmount || 0;
    const fuelTotalAmt = data.totalFuelSalesAmount || (pAmt + dAmt + sAmt + cngAmt);

    nozzleRows.push([
      {
        content: `MS Petrol: ${pLitres.toFixed(2)} L (${formatRs(pAmt)})   |   HSD Diesel: ${dLitres.toFixed(2)} L (${formatRs(dAmt)})   |   Speed: ${sLitres.toFixed(2)} L (${formatRs(sAmt)})   |   CNG: ${cngKg.toFixed(2)} Kg (${formatRs(cngAmt)})`,
        colSpan: 8,
        styles: { fillColor: [248, 250, 252], textColor: [15, 23, 42], fontStyle: 'bold', fontSize: 8, halign: 'left' }
      }
    ]);
    nozzleRows.push([
      {
        content: 'TOTAL FUEL SALES (SECTION A):',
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
      head: [['MPD / Nozzle', 'Product', 'Opening', 'Closing', 'Test (L)', 'Net Sale (L)', 'Rate (Rs.)', 'Total (Rs.)']],
      body: nozzleRows,
      theme: 'grid',
      styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 2.5, overflow: 'linebreak', textColor: [15, 23, 42], lineColor: [226, 232, 240], lineWidth: 0.2 },
      headStyles: { fillColor: [11, 37, 69], textColor: 255, fontSize: 8.5, fontStyle: 'bold', halign: 'center', cellPadding: 2.5 },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      columnStyles: {
        0: { cellWidth: 24 },
        1: { cellWidth: 28 },
        2: { halign: 'right', cellWidth: 26 },
        3: { halign: 'right', cellWidth: 26 },
        4: { halign: 'right', cellWidth: 18 },
        5: { halign: 'right', cellWidth: 22 },
        6: { halign: 'right', cellWidth: 16 },
        7: { halign: 'right', cellWidth: 22 }
      },
      margin: { left: 14, right: 14 }
    });

    currentY = doc.lastAutoTable.finalY + 6;

    // 3. TABLE 2: COLLECTIONS & RECOVERIES (SECTIONS B, C, D)
    drawSectionHeader('2. COLLECTIONS & RECOVERIES (SECTIONS B, C, D)');

    const collectionsRows = [];

    const soldLubes = (data.lubricants || []).filter(l => (parseFloat(l.soldQty ?? l.soldCount ?? 0)) > 0);
    if (soldLubes.length > 0) {
      soldLubes.forEach(l => {
        const qty = parseFloat(l.soldQty ?? l.soldCount ?? 0) || 0;
        const unitPrice = parseFloat(l.unitPrice ?? l.rate ?? 0) || 0;
        const rowAmt = l.rowTotal ?? l.totalAmount ?? (qty * unitPrice);
        collectionsRows.push([
          'Section B: Lubricants',
          `${l.productName} (${parseFloat(l.litreVolume ?? l.volume) || 0}L)`,
          `Qty: ${qty} @ ${formatRs(unitPrice)}`,
          formatRs(rowAmt)
        ]);
      });
    } else {
      collectionsRows.push(['Section B: Lubricants', 'No lubricant items sold', '-', 'Rs. 0.00']);
    }

    const activeJama = (data.jamaEntries || []).filter(j => (parseFloat(j.amount) || 0) > 0);
    if (activeJama.length > 0) {
      activeJama.forEach(j => {
        collectionsRows.push([
          'Section C: Creditor Jama',
          j.customerName || 'Customer Recovery',
          `Mode: ${j.paymentMode || 'Cash'} ${j.notes ? `(${j.notes})` : ''}`,
          formatRs(j.amount || 0)
        ]);
      });
    } else {
      collectionsRows.push(['Section C: Creditor Jama', 'No creditor recovery entries', '-', 'Rs. 0.00']);
    }

    const activeOther = (data.otherIncomeEntries || []).filter(i => (parseFloat(i.amount) || 0) > 0);
    if (activeOther.length > 0) {
      activeOther.forEach(i => {
        collectionsRows.push([
          'Section D: Other Income',
          i.category || 'Other Source',
          i.description || 'Station Income',
          formatRs(i.amount || 0)
        ]);
      });
    } else {
      collectionsRows.push(['Section D: Other Income', 'No other income entries', '-', 'Rs. 0.00']);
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
        content: 'TOTAL COLLECTIONS (SECTIONS B, C, D):',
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
      head: [['Category / Section', 'Source / Party Name', 'Details / Mode / Remarks', 'Amount (Rs.)']],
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

    // 4. TABLE 3: DEDUCTIONS & SETTLEMENTS (SECTIONS E, F, G, H)
    drawSectionHeader('3. DEDUCTIONS & SETTLEMENTS (SECTIONS E, F, G, H)');

    const deductionsRows = [];

    const activeDebits = (data.debitEntries || []).filter(d => (parseFloat(d.amount) || 0) > 0);
    const debitMs = data.sectionETotals?.msDebitLitres || 0;
    const debitHsd = data.sectionETotals?.hsdDebitLitres || 0;
    const debitSpeed = data.sectionETotals?.speedDebitLitres || 0;
    const debitCng = data.sectionETotals?.cngDebitLitres || 0;

    if (activeDebits.length > 0) {
      deductionsRows.push([
        'Section E: Customer Debits',
        `${activeDebits.length} credit slips (MS: ${debitMs.toFixed(1)}L, HSD: ${debitHsd.toFixed(1)}L, Speed: ${debitSpeed.toFixed(1)}L, CNG: ${debitCng.toFixed(1)}Kg)`,
        `Customers: ${activeDebits.slice(0, 3).map(d => d.customerName).join(', ')}${activeDebits.length > 3 ? ` +${activeDebits.length - 3} more` : ''}`,
        `- ${formatRs(data.totalCustomerDebits || 0)}`
      ]);
    } else {
      deductionsRows.push(['Section E: Customer Debits', 'No credit slips issued', '-', 'Rs. 0.00']);
    }

    const upiAmt = (data.digitalPayEntries || []).filter(d => d.method === 'UPI').reduce((s, d) => s + (parseFloat(d.amount) || 0), 0);
    const cardAmt = (data.digitalPayEntries || []).filter(d => d.method === 'CARD').reduce((s, d) => s + (parseFloat(d.amount) || 0), 0);
    const smartAmt = (data.smartMoneyEntries || []).reduce((s, d) => s + (parseFloat(d.amount) || 0), 0);
    const totalDigital = upiAmt + cardAmt + smartAmt;

    deductionsRows.push([
      'Section F: Digital Settlements',
      `UPI/QR: ${formatRs(upiAmt)} | Card/POS: ${formatRs(cardAmt)}`,
      `Smart Fleet Cards: ${formatRs(smartAmt)}`,
      `- ${formatRs(totalDigital)}`
    ]);

    const activeExpenses = (data.expenseEntries || []).filter(e => (parseFloat(e.amount) || 0) > 0);
    if (activeExpenses.length > 0) {
      activeExpenses.forEach(e => {
        deductionsRows.push([
          `Section G: ${e.category || 'Expense'}`,
          e.description || 'Station Expense',
          'Cash Drawer Paid',
          `- ${formatRs(e.amount || 0)}`
        ]);
      });
    } else {
      deductionsRows.push(['Section G: Daily Expenses', 'No station expenses recorded', '-', 'Rs. 0.00']);
    }

    const activeBanks = (data.bankEntries || []).filter(b => (parseFloat(b.amount) || 0) > 0);
    if (activeBanks.length > 0) {
      activeBanks.forEach(b => {
        deductionsRows.push([
          'Section H: Bank Deposit',
          b.bankName || 'Station Bank Account',
          `Slip: ${b.slipNo || 'DEP-AUTO'} (${b.depositedBy || 'Manager'})`,
          `- ${formatRs(b.amount || 0)}`
        ]);
      });
    } else {
      deductionsRows.push(['Section H: Bank Deposit', 'No bank deposits recorded', '-', 'Rs. 0.00']);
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
        content: 'TOTAL DEDUCTIONS & SETTLEMENTS (E, F, G, H):',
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
      head: [['Deduction / Section', 'Description / Breakdown', 'Remarks / Reference', 'Amount (Rs.)']],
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
    drawSectionHeader('4. FINAL SHREE SILAK (DRAWER CASH BALANCE SHEET)');

    const balanceSheetRows = [
      ['1. Opening Shree Silak (Prev. Cash)', `+ ${formatRs(data.openingShreeSilak)}`, '1. Customer Debits (Sec E)', `- ${formatRs(data.totalCustomerDebits)}`],
      ['2. Fuel Sales Revenue (Sec A)', `+ ${formatRs(data.totalFuelSalesAmount)}`, '2. Digital & Smart Money (Sec F)', `- ${formatRs(totalDigital)}`],
      ['3. Lubricants / Oil Sales (Sec B)', `+ ${formatRs(data.totalOilCngAmount)}`, '3. Expenses Kharch (Sec G)', `- ${formatRs(data.totalExpensesKharch)}`],
      ['4. Creditor Jama Recovery (Sec C)', `+ ${formatRs(data.totalJamaRecovered)}`, '4. Bank Deposits (Sec H)', `- ${formatRs(data.totalBankDeposits)}`],
      ['5. Other Station Income (Sec D)', `+ ${formatRs(data.totalOtherIncome)}`, 'TOTAL OPERATIONAL DEDUCTIONS', `- ${formatRs(data.totalOutflowDeductions)}`],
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
      head: [['CASH INFLOW (AAVAJ / JAMME)', 'AMOUNT (Rs.)', 'DEDUCTIONS (UDHAR / NIKAS)', 'AMOUNT (Rs.)']],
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

    // Closing Shree Silak Hero Box
    checkPageBreak(25);
    doc.setFillColor(11, 37, 69); // #0B2545
    doc.roundedRect(14, currentY, 182, 15, 2, 2, 'F');
    doc.setFillColor(2, 132, 199); // #0284C7
    doc.rect(14, currentY, 2.5, 15, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.text('FINAL CLOSING SHREE SILAK (ACTUAL DRAWER CASH IN-HAND)', 19, currentY + 6);

    doc.setFontSize(8);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(186, 230, 253);
    doc.text(`Math: (Gross Inflow ${formatRs(data.totalInflowGrossCashIn)}) - (Total Deductions ${formatRs(data.totalOutflowDeductions)})`, 19, currentY + 11.5);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(52, 211, 153);
    doc.text(formatRs(data.closingShreeSilak), pageWidth - 18, currentY + 9.5, { align: 'right' });

    currentY += 20;

    // Signatures & Footer
    checkPageBreak(15);
    doc.setDrawColor(203, 213, 225);
    doc.line(14, currentY, pageWidth - 14, currentY);

    currentY += 6;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text('Shift Manager Signature: _______________________', 14, currentY);
    doc.text('Cashier Signature: _______________________', pageWidth - 14, currentY, { align: 'right' });

    currentY += 6;
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text('MY PUMP ERP - Automated Shift Closing Register   |   Instructed by Shaileshkumar Raval & OM Raval', 14, currentY);

    doc.save(filename);
    if (showToast) showToast(`Downloaded: ${filename}`, 'success');
    return { filename };
  } catch (err) {
    console.error('Shift Summary PDF Generation Error:', err);
    if (showToast) showToast('Error generating PDF: ' + err.message, 'error');
    return null;
  }
}
