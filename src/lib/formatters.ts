import { jsPDF } from 'jspdf';
import type {
  Invoice,
  InvoiceItem,
  Quotation,
  QuotationItem,
  RecurrenceFrequency,
  TaskStatus,
} from '../types/workdesk';

export function formatLKR(amount: number | string | null | undefined): string {
  const num = Number(amount ?? 0);
  if (Number.isNaN(num)) return 'LKR 0.00';
  return `LKR ${num.toLocaleString('en-LK', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatCompactLKR(amount: number | string | null | undefined): string {
  const num = Number(amount ?? 0);
  if (Number.isNaN(num)) return 'LKR 0';
  return `LKR ${num.toLocaleString('en-LK', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })}`;
}

export function todayISO(): string {
  const d = new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function addDaysISO(baseISO: string, days: number): string {
  const [y, m, d] = baseISO.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  dt.setDate(dt.getDate() + days);
  const year = dt.getFullYear();
  const month = String(dt.getMonth() + 1).padStart(2, '0');
  const day = String(dt.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function computeDaysBetweenISO(fromISO: string, toISO: string): number {
  const [fy, fm, fd] = fromISO.split('-').map(Number);
  const [ty, tm, td] = toISO.split('-').map(Number);
  const fromUtc = Date.UTC(fy || 2026, (fm || 1) - 1, fd || 1);
  const toUtc = Date.UTC(ty || 2026, (tm || 1) - 1, td || 1);
  return Math.round((toUtc - fromUtc) / 86400000);
}

export function formatDateShort(dateStr: string | null | undefined): string {
  if (!dateStr) return 'No date';
  const parsed = new Date(dateStr.includes('T') ? dateStr : `${dateStr}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return parsed.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatDateTime(dateStr: string | null | undefined): string {
  if (!dateStr) return '';
  const parsed = new Date(dateStr);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return parsed.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDurationHMS(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return [hrs, mins, secs].map((n) => String(n).padStart(2, '0')).join(':');
}

export function formatDurationHours(totalSeconds: number): string {
  const hours = Math.max(0, totalSeconds) / 3600;
  return `${hours.toFixed(2)} hrs`;
}

export function isTaskOverdue(dueDate: string | null, status: TaskStatus): boolean {
  if (!dueDate || status === 'completed') return false;
  return dueDate < todayISO();
}

export function isTaskDueSoon(dueDate: string | null, status: TaskStatus, days = 7): boolean {
  if (!dueDate || status === 'completed') return false;
  const today = todayISO();
  const limit = addDaysISO(today, days);
  return dueDate >= today && dueDate <= limit;
}

export function computeNextOccurrenceDate(
  baseDate: string | null,
  frequency: RecurrenceFrequency
): string | null {
  if (frequency === 'none') return null;
  const anchor = baseDate || todayISO();
  const [y, m, d] = anchor.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);

  if (frequency === 'daily') {
    dt.setDate(dt.getDate() + 1);
  } else if (frequency === 'weekly') {
    dt.setDate(dt.getDate() + 7);
  } else if (frequency === 'monthly') {
    const targetMonth = dt.getMonth() + 1;
    dt.setMonth(targetMonth);
  }

  const year = dt.getFullYear();
  const month = String(dt.getMonth() + 1).padStart(2, '0');
  const day = String(dt.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function generateInvoiceNumber(existingCount: number): string {
  const year = new Date().getFullYear();
  const seq = String(existingCount + 1).padStart(3, '0');
  return `INV-${year}-${seq}`;
}

export function generateQuotationNumber(existingCount: number): string {
  const year = new Date().getFullYear();
  const seq = String(existingCount + 1).padStart(3, '0');
  return `QT-${year}-${seq}`;
}

export function buildOverdueReminderMessage(params: {
  invoice: Invoice;
  balanceDue: number;
  daysOverdue: number;
  projectName?: string | null;
}): string {
  const { invoice, balanceDue, daysOverdue, projectName } = params;
  const projLine = projectName ? ` for ${projectName}` : '';
  return (
    `Hello ${invoice.client_name || 'Client'},\n\n` +
    `This is a polite payment reminder regarding invoice ${invoice.invoice_number}${projLine}.\n` +
    `Due Date: ${formatDateShort(invoice.due_date)} (${daysOverdue} day${daysOverdue === 1 ? '' : 's'} overdue)\n` +
    `Outstanding Balance: ${formatLKR(balanceDue)}\n\n` +
    `Please let us know once the payment has been processed or if you need a copy of the invoice. Thank you!`
  );
}

/**
 * Cross-platform file export helper that works on Desktop browsers, Electron,
 * PWA, and Android WebView (offering native Share sheet when <a download> is limited).
 */
export async function saveOrShareBlob(
  blob: Blob,
  filename: string,
  mimeType: string
): Promise<void> {
  const isTouchMobile =
    typeof navigator !== 'undefined' && /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);

  if (isTouchMobile && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      const file = new File([blob], filename, { type: mimeType });
      if (typeof navigator.canShare !== 'function' || navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: filename,
        });
        return;
      }
    } catch (err) {
      // User canceled share sheet or WebView unsupported — fall back to anchor download
      if (err instanceof Error && err.name === 'AbortError') return;
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function exportInvoicePDF(params: {
  invoice: Invoice;
  items: InvoiceItem[];
  paidAmount: number;
  projectName?: string;
}): void {
  const { invoice, items, paidAmount, projectName } = params;
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });

  doc.setFillColor(11, 17, 32);
  doc.rect(0, 0, 210, 38, 'F');

  doc.setTextColor(248, 250, 252);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(20);
  doc.text('DRAGON DEVDESK', 16, 18);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(203, 213, 225);
  doc.text('Personal Work & Financial Ledger', 16, 25);

  doc.setTextColor(245, 158, 11);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text('INVOICE', 194, 18, { align: 'right' });

  doc.setTextColor(248, 250, 252);
  doc.setFontSize(10);
  doc.text(invoice.invoice_number, 194, 25, { align: 'right' });

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('Bill To', 16, 52);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10.5);
  doc.text(invoice.client_name || 'Client', 16, 58);
  if (invoice.client_email) {
    doc.setFontSize(9.5);
    doc.setTextColor(71, 85, 105);
    doc.text(invoice.client_email, 16, 63);
  }
  if (projectName) {
    doc.setFontSize(9.5);
    doc.setTextColor(71, 85, 105);
    doc.text(`Project: ${projectName}`, 16, 69);
  }

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(`Issue Date: ${formatDateShort(invoice.issue_date)}`, 194, 52, { align: 'right' });
  doc.text(`Due Date: ${formatDateShort(invoice.due_date)}`, 194, 58, { align: 'right' });
  doc.text(`Status: ${invoice.status.replace('_', ' ').toUpperCase()}`, 194, 64, { align: 'right' });

  let y = 82;
  doc.setFillColor(241, 245, 249);
  doc.rect(16, y, 178, 9, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(30, 41, 59);
  doc.text('Description', 19, y + 6);
  doc.text('Qty', 124, y + 6, { align: 'right' });
  doc.text('Unit Price', 156, y + 6, { align: 'right' });
  doc.text('Amount', 191, y + 6, { align: 'right' });

  y += 14;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);

  items.forEach((item) => {
    if (y > 245) {
      doc.addPage();
      y = 20;
    }
    const lines = doc.splitTextToSize(item.description || 'Work item', 92);
    doc.setTextColor(15, 23, 42);
    doc.text(lines, 19, y);
    doc.text(String(item.quantity), 124, y, { align: 'right' });
    doc.text(formatLKR(item.unit_price), 156, y, { align: 'right' });
    doc.text(formatLKR(item.line_total), 191, y, { align: 'right' });

    const rowHeight = Math.max(8, lines.length * 5 + 3);
    doc.setDrawColor(226, 232, 240);
    doc.line(16, y + rowHeight - 3, 194, y + rowHeight - 3);
    y += rowHeight;
  });

  y += 8;
  const summaryXLabel = 138;
  const summaryXVal = 191;

  doc.setFontSize(9.5);
  doc.setTextColor(71, 85, 105);
  doc.text('Subtotal', summaryXLabel, y);
  doc.setTextColor(15, 23, 42);
  doc.text(formatLKR(invoice.subtotal), summaryXVal, y, { align: 'right' });

  y += 6;
  doc.setTextColor(71, 85, 105);
  doc.text('Discount', summaryXLabel, y);
  doc.setTextColor(15, 23, 42);
  doc.text(`- ${formatLKR(invoice.discount_amount)}`, summaryXVal, y, { align: 'right' });

  y += 6;
  doc.setTextColor(71, 85, 105);
  doc.text('Tax', summaryXLabel, y);
  doc.setTextColor(15, 23, 42);
  doc.text(formatLKR(invoice.tax_amount), summaryXVal, y, { align: 'right' });

  y += 8;
  doc.setDrawColor(15, 23, 42);
  doc.line(summaryXLabel, y - 4, 194, y - 4);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('Total', summaryXLabel, y + 1);
  doc.text(formatLKR(invoice.total_amount), summaryXVal, y + 1, { align: 'right' });

  y += 8;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(22, 163, 74);
  doc.text('Paid / Allocated', summaryXLabel, y);
  doc.text(formatLKR(paidAmount), summaryXVal, y, { align: 'right' });

  y += 6;
  const balance = Math.max(0, Number(invoice.total_amount) - paidAmount);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(balance > 0 ? 217 : 22, balance > 0 ? 119 : 163, balance > 0 ? 6 : 74);
  doc.text('Balance Due', summaryXLabel, y);
  doc.text(formatLKR(balance), summaryXVal, y, { align: 'right' });

  if (invoice.notes) {
    y += 16;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.text('Notes', 16, y);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(71, 85, 105);
    const noteLines = doc.splitTextToSize(invoice.notes, 178);
    doc.text(noteLines, 16, y + 5);
  }

  doc.setFontSize(8.5);
  doc.setTextColor(148, 163, 184);
  doc.text('Generated by Dragon DevDesk v1.0.0 · Currency: LKR', 16, 286);

  const pdfBlob = doc.output('blob');
  void saveOrShareBlob(pdfBlob, `${invoice.invoice_number}.pdf`, 'application/pdf');
}

export function exportQuotationPDF(params: {
  quotation: Quotation;
  items: QuotationItem[];
  projectName?: string;
}): void {
  const { quotation, items, projectName } = params;
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });

  doc.setFillColor(11, 17, 32);
  doc.rect(0, 0, 210, 38, 'F');

  doc.setTextColor(248, 250, 252);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(20);
  doc.text('DRAGON DEVDESK', 16, 18);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(203, 213, 225);
  doc.text('Formal Project Estimate & Proposal', 16, 25);

  doc.setTextColor(56, 189, 248);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text('QUOTATION', 194, 18, { align: 'right' });

  doc.setTextColor(248, 250, 252);
  doc.setFontSize(10);
  doc.text(quotation.quote_number, 194, 25, { align: 'right' });

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('Prepared For', 16, 52);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10.5);
  doc.text(quotation.client_name || 'Client', 16, 58);
  if (quotation.client_email) {
    doc.setFontSize(9.5);
    doc.setTextColor(71, 85, 105);
    doc.text(quotation.client_email, 16, 63);
  }
  if (projectName) {
    doc.setFontSize(9.5);
    doc.setTextColor(71, 85, 105);
    doc.text(`Project: ${projectName}`, 16, 69);
  }

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(`Issue Date: ${formatDateShort(quotation.issue_date)}`, 194, 52, { align: 'right' });
  doc.text(`Valid Until: ${formatDateShort(quotation.valid_until)}`, 194, 58, { align: 'right' });
  doc.text(`Status: ${quotation.status.toUpperCase()}`, 194, 64, { align: 'right' });

  let y = 82;
  doc.setFillColor(241, 245, 249);
  doc.rect(16, y, 178, 9, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(30, 41, 59);
  doc.text('Scope / Line Item', 19, y + 6);
  doc.text('Qty / Hrs', 124, y + 6, { align: 'right' });
  doc.text('Rate', 156, y + 6, { align: 'right' });
  doc.text('Estimate', 191, y + 6, { align: 'right' });

  y += 14;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);

  items.forEach((item) => {
    if (y > 245) {
      doc.addPage();
      y = 20;
    }
    const lines = doc.splitTextToSize(item.description || 'Deliverable item', 92);
    doc.setTextColor(15, 23, 42);
    doc.text(lines, 19, y);
    doc.text(String(item.quantity), 124, y, { align: 'right' });
    doc.text(formatLKR(item.unit_price), 156, y, { align: 'right' });
    doc.text(formatLKR(item.line_total), 191, y, { align: 'right' });

    const rowHeight = Math.max(8, lines.length * 5 + 3);
    doc.setDrawColor(226, 232, 240);
    doc.line(16, y + rowHeight - 3, 194, y + rowHeight - 3);
    y += rowHeight;
  });

  y += 8;
  const summaryXLabel = 138;
  const summaryXVal = 191;

  doc.setFontSize(9.5);
  doc.setTextColor(71, 85, 105);
  doc.text('Subtotal', summaryXLabel, y);
  doc.setTextColor(15, 23, 42);
  doc.text(formatLKR(quotation.subtotal), summaryXVal, y, { align: 'right' });

  y += 6;
  doc.setTextColor(71, 85, 105);
  doc.text('Discount', summaryXLabel, y);
  doc.setTextColor(15, 23, 42);
  doc.text(`- ${formatLKR(quotation.discount_amount)}`, summaryXVal, y, { align: 'right' });

  y += 6;
  doc.setTextColor(71, 85, 105);
  doc.text('Tax', summaryXLabel, y);
  doc.setTextColor(15, 23, 42);
  doc.text(formatLKR(quotation.tax_amount), summaryXVal, y, { align: 'right' });

  y += 8;
  doc.setDrawColor(15, 23, 42);
  doc.line(summaryXLabel, y - 4, 194, y - 4);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('Estimated Total', summaryXLabel, y + 1);
  doc.text(formatLKR(quotation.total_amount), summaryXVal, y + 1, { align: 'right' });

  if (quotation.notes) {
    y += 16;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.text('Terms & Notes', 16, y);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(71, 85, 105);
    const noteLines = doc.splitTextToSize(quotation.notes, 178);
    doc.text(noteLines, 16, y + 5);
  }

  doc.setFontSize(8.5);
  doc.setTextColor(148, 163, 184);
  doc.text('Generated by Dragon DevDesk v1.0.0 · Currency: LKR', 16, 286);

  const pdfBlob = doc.output('blob');
  void saveOrShareBlob(pdfBlob, `${quotation.quote_number}.pdf`, 'application/pdf');
}
