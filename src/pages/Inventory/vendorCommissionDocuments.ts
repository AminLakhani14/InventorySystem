// Printable documents for the vendor commission sheet: a per-vendor invoice, a day summary
// report and a full detail report. Each one is produced in three shapes from the same data —
// a PDF blob for download/share, print markup, and a plain-text version for share sheets
// that cannot carry a file.

import { buildDocumentPdfBlob, pdfSafeText, type PdfTable } from '../../utils/documentPdf';
import { escapeHtml } from '../../utils/documentShare';
import { bannerImageHtml } from '../../utils/invoiceBanner';

export interface CommissionRow {
    vendorId: string;
    vendorName: string;
    vendorPhone: string;
    productId: string;
    productName: string;
    broughtQuantity: number;
    soldQuantity: number;
    salesValue: number;
    availableQuantity: number;
    /** The vendor's rate for the day, charged on their total rather than on this vegetable. */
    commissionPercent: number;
    note: string;
    updatedByName: string;
    isSaved: boolean;
    /** Whether the saved snapshot still matches the figures above. */
    isUpToDate: boolean;
}

/**
 * Rent, labour and other costs booked on the vendor's purchase orders for the sheet day. One
 * gadi is charged once for the whole delivery, so these never break down by vegetable.
 */
export interface VendorExpenses {
    vendorId: string;
    vehicleRent: number;
    labourCost: number;
    otherExpenses: number;
    totalExpenses: number;
    commissionPercent: number;
    vehicleNumber?: string;
    paymentStatus?: PaymentStatus;
    orderCount?: number;
    /** The day's purchase orders, one per gadi, with the costs booked on each. */
    orders?: DayOrderExpenses[];
}

export interface DayOrderExpenses {
    orderId: string;
    orderNumber: string;
    vehicleNumber: string;
    vehicleRent: number;
    labourCost: number;
    otherExpenses: number;
}

/** Whether the vendor has been paid for the day's purchase orders — all, none or some of them. */
export type PaymentStatus = 'paid' | 'unpaid' | 'partial';

export const paymentStatusLabel = (status: PaymentStatus) =>
    status === 'paid' ? 'Paid' : status === 'partial' ? 'Partly paid' : 'Unpaid';

export interface SaleLine {
    saleId: string;
    time: string;
    vendorId: string;
    vendorName: string;
    productId: string;
    productName: string;
    quantity: number;
    unitPrice: number;
    totalPrice: number;
    customerName: string;
    paymentMethod: string;
    soldByName: string;
}

/**
 * Every figure on a sheet row is worked out from the day's orders and sales, so a row needs
 * nothing added to it before it can be printed.
 */
export type VendorGroupRow = CommissionRow;

export interface VendorGroup {
    vendorId: string;
    vendorName: string;
    vendorPhone: string;
    rows: VendorGroupRow[];
    sales: SaleLine[];
    broughtQuantity: number;
    soldQuantity: number;
    salesValue: number;
    /** Sales less the gadi's costs. */
    totalAmount: number;
    commission: number;
    // Day expenses carried in from the vendor's purchase orders.
    vehicleRent: number;
    labourCost: number;
    otherExpenses: number;
    totalExpenses: number;
    /** The rate set on the purchase order, charged once on the sales value. */
    commissionPercent: number;
    /** Gadi number(s) from the day's purchase orders. */
    vehicleNumber: string;
    paymentStatus: PaymentStatus;
    /** The day's purchase orders behind this vendor; 0 when only sales are on the sheet. */
    orderCount: number;
}

/**
 * What the vendor is actually paid. The day's expenses have already been taken off on the way
 * to `totalAmount`, so the only thing left to remove is the commission — subtracting them
 * again here would bill the vendor for the gadi twice.
 */
export const netPayableOf = (group: {
    totalAmount: number;
    commission: number;
}) => group.totalAmount - group.commission;

/** Commission as a share of the sales value — a blended rate across several vendors. */
export const percentOfAmount = (commission: number, salesValue: number) =>
    (salesValue > 0 ? Math.round((commission / salesValue) * 10000) / 100 : 0);

export const formatPercent = (value: number) => `${Number(value.toFixed(2))}%`;

export interface DocumentContext {
    sheetDate: string;
    money: (value: number) => string;
    accentHex: string;
    /** The workspace's invoice banner, printed above every one of these documents. */
    banner?: string;
}

export interface DocumentBundle {
    title: string;
    fileName: string;
    html: string;
    shareText: string;
    buildPdf: () => Blob;
}

const ANONYMOUS_CUSTOMER = 'Walk-in customer';

const formatQuantity = (value: number) => Number(value.toFixed(2)).toLocaleString();

const displayDate = (sheetDate: string) =>
    new Date(`${sheetDate}T00:00:00`).toLocaleDateString(undefined, {
        weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
    });

const displayTime = (value: string) =>
    new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

const rateOf = (salesValue: number, quantity: number) => (quantity > 0 ? salesValue / quantity : 0);

const invoiceNumber = (sheetDate: string, vendorId: string) =>
    `VC-${sheetDate.replace(/-/g, '')}-${vendorId.slice(-5).toUpperCase()}`;

const paymentLabel = (value: string) => (value ? value.charAt(0).toUpperCase() + value.slice(1) : 'Cash');

// ── Shared print chrome ────────────────────────────────────────────────────────────────

const printShell = (title: string, heading: string, subheading: string, dateLabel: string, body: string, banner?: string) => `
<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>${escapeHtml(title)}</title>
    <style>
      @page { size: A4; margin: 12mm; }
      * { box-sizing: border-box; }
      body { margin: 0; color: #111827; font-family: Arial, Helvetica, sans-serif; font-size: 12px; }
      .sheet { max-width: 800px; margin: 0 auto; }
      .banner { background: #0ea5a5; color: #fff; padding: 18px 22px; border-radius: 10px; display: flex; justify-content: space-between; align-items: flex-start; gap: 20px; }
      .banner h1 { margin: 4px 0 0; font-size: 22px; }
      .brand { font-size: 13px; font-weight: 800; letter-spacing: .12em; }
      .muted { color: #6b7280; font-size: 10px; text-transform: uppercase; letter-spacing: .05em; }
      .banner .muted { color: rgba(255,255,255,.82); }
      .right { text-align: right; }
      .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px 18px; border: 1px solid #d5f2f0; border-radius: 10px; padding: 14px 16px; margin: 28px 0 16px; }
      .strong { font-weight: 800; font-size: 12px; }
      h2 { font-size: 13px; margin: 22px 0 8px; }
      table { width: 100%; border-collapse: collapse; margin-bottom: 8px; }
      th { background: #e8f8f7; text-align: left; font-size: 10px; text-transform: uppercase; letter-spacing: .03em; }
      th, td { border: 1px solid #e5e7eb; padding: 7px 8px; }
      tbody tr:nth-child(even) { background: #fafafa; }
      tfoot td, .subtotal td { background: #e8f8f7; font-weight: 800; }
      .totals { width: 320px; margin-left: auto; border: 1px solid #d5f2f0; border-radius: 10px; padding: 6px 14px; margin-top: 14px; }
      .total-row { display: flex; justify-content: space-between; padding: 8px 0; border-bottom: 1px solid #eef2f2; }
      .total-row:last-child { border-bottom: 0; }
      .total-row.grand { font-size: 14px; font-weight: 900; color: #0f766e; }
      .foot { margin-top: 26px; padding-top: 10px; border-top: 1px solid #e5e7eb; display: flex; justify-content: space-between; color: #6b7280; font-size: 10px; }
      .empty { padding: 14px; color: #6b7280; font-style: italic; }
      .letterhead { margin-bottom: 12px; }
      .letterhead img { width: 100%; height: auto; display: block; }
      .slip-head { display: flex; justify-content: space-between; align-items: flex-end; gap: 18px;
        border-bottom: 2px solid #0f766e; padding-bottom: 8px; margin: 6px 0 14px; }
      .slip-field { display: flex; align-items: baseline; gap: 8px; font-size: 15px; }
      .slip-field .ur { font-weight: 800; color: #0f766e; }
      .slip-field .val { font-weight: 800; border-bottom: 1px dotted #9ca3af; min-width: 150px; padding: 0 6px 2px; }
      .deductions { width: 340px; margin-left: auto; margin-top: 14px; border: 1px solid #0f766e; border-radius: 8px; overflow: hidden; }
      .deduction { display: flex; justify-content: space-between; align-items: center; gap: 10px;
        padding: 8px 12px; border-bottom: 1px solid #d5f2f0; }
      .deduction:last-child { border-bottom: 0; }
      .deduction .tag { display: inline-flex; align-items: center; gap: 8px; }
      .deduction .ur { font-weight: 800; color: #0f766e; font-size: 14px; }
      .deduction .en { color: #6b7280; font-size: 11px; text-transform: uppercase; letter-spacing: .04em; }
      .deduction.sum { background: #e8f8f7; font-weight: 800; }
      .deduction.net { background: #0f766e; color: #fff; font-size: 15px; }
      .deduction.net .ur, .deduction.net .en { color: #fff; }
      @media print {
        /* Printer dialogs often suppress background graphics. Do not leave the vendor name
           white on a white sheet when that setting is off. */
        .banner { background: #fff !important; color: #111827 !important; border: 2px solid #0f766e; }
        .banner .muted { color: #0f766e !important; }
        .banner h1, .banner .strong { color: #111827 !important; }
      }
    </style>
  </head>
  <body>
    <section class="sheet">
      ${bannerImageHtml(banner, 'width:100%;height:auto;display:block')
        ? `<div class="letterhead">${bannerImageHtml(banner, 'width:100%;height:auto;display:block')}</div>`
        : `<div class="banner"><div><div class="brand">ITEMHIVE</div><div class="muted">${escapeHtml(heading)}</div><h1>${escapeHtml(subheading)}</h1></div><div class="right"><div class="muted">Sheet Date</div><div class="strong">${escapeHtml(dateLabel)}</div></div></div>`}
      ${body}
      <div class="foot"><span>Generated by ItemHive</span><span>${escapeHtml(new Date().toLocaleString())}</span></div>
    </section>
  </body>
</html>`;

const htmlTable = (headers: Array<{ label: string; right?: boolean }>, rows: string[][], footer?: string[]) => {
    const head = headers
        .map((header) => `<th${header.right ? ' class="right"' : ''}>${escapeHtml(header.label)}</th>`)
        .join('');
    const body = rows.length
        ? rows
            .map((row) => `<tr>${row
                .map((cell, index) => `<td${headers[index]?.right ? ' class="right"' : ''}>${escapeHtml(cell)}</td>`)
                .join('')}</tr>`)
            .join('')
        : `<tr><td class="empty" colspan="${headers.length}">Nothing recorded.</td></tr>`;
    const foot = footer
        ? `<tfoot><tr>${footer
            .map((cell, index) => `<td${headers[index]?.right ? ' class="right"' : ''}>${escapeHtml(cell)}</td>`)
            .join('')}</tr></tfoot>`
        : '';
    return `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody>${foot}</table>`;
};

const htmlTotals = (entries: Array<{ label: string; value: string; grand?: boolean }>) =>
    `<div class="totals">${entries
        .map((entry) => `<div class="total-row${entry.grand ? ' grand' : ''}"><span>${escapeHtml(entry.label)}</span><span>${escapeHtml(entry.value)}</span></div>`)
        .join('')}</div>`;

const htmlMeta = (fields: Array<{ label: string; value: string }>) =>
    `<div class="grid">${fields
        .map((field) => `<div><div class="muted">${escapeHtml(field.label)}</div><div class="strong">${escapeHtml(field.value)}</div></div>`)
        .join('')}</div>`;

// ── Invoice (one vendor, one day) ──────────────────────────────────────────────────────

// The gadi's costs and the commission on them belong to the delivery, so the vegetable table
// stops at what each one sold for and the money is settled in the totals block below it.
const INVOICE_COLUMNS = [
    { label: 'Vegetable', width: 150 },
    { label: 'Brought', width: 64, align: 'right' as const },
    { label: 'Sold', width: 60, align: 'right' as const },
    { label: 'Left', width: 60, align: 'right' as const },
    { label: 'Unit Rate', width: 86, align: 'right' as const },
    { label: 'Sales Value', width: 95, align: 'right' as const },
];

/**
 * What comes off a vendor's sales, in the order the mandi's own slip lists it. The commission
 * is charged on the sales value and the gadi's costs come off alongside it, so the slip can show
 * them as one column of deductions against the sales.
 */
export const deductionRows = (group: VendorGroup, money: (value: number) => string) => [
    { urdu: 'کمیشن', english: `Commission (${formatPercent(group.commissionPercent)})`, value: money(group.commission) },
    { urdu: 'کرایہ', english: 'Gadi Rent', value: money(group.vehicleRent) },
    { urdu: 'مزدوری', english: 'Labour', value: money(group.labourCost) },
    { urdu: 'ایم ٹی', english: 'Other (M.T)', value: money(group.otherExpenses) },
]

export const buildVendorInvoice = (group: VendorGroup, context: DocumentContext): DocumentBundle => {
    const { money, sheetDate } = context;
    const net = netPayableOf(group);
    const number = invoiceNumber(sheetDate, group.vendorId);
    const title = `Vendor Commission Invoice ${number} — ${displayDate(sheetDate)}`;

    const cells = group.rows.map((row) => [
        row.productName,
        formatQuantity(row.broughtQuantity),
        formatQuantity(row.soldQuantity),
        formatQuantity(row.broughtQuantity - row.soldQuantity),
        money(rateOf(row.salesValue, row.soldQuantity)),
        money(row.salesValue),
    ]);

    const summaryRow = [
        'Total',
        formatQuantity(group.broughtQuantity),
        formatQuantity(group.soldQuantity),
        formatQuantity(group.broughtQuantity - group.soldQuantity),
        '',
        money(group.salesValue),
    ];

    const meta = [
        { label: 'Vendor', value: group.vendorName },
        { label: 'Phone', value: group.vendorPhone || '-' },
        { label: 'Order Number', value: number },
        { label: 'Date', value: displayDate(sheetDate) },
        { label: 'Gadi Number', value: group.vehicleNumber || '-' },
        { label: 'Payment', value: paymentStatusLabel(group.paymentStatus) },
    ];

    // The slip the mandi actually writes stacks its deductions in one box — commission, gadi
    // rent, labour, M.T — totals them, and pays out what is left of the sales. The figures are
    // the sheet's own: the commission is worked out on the sales value and the gadi's costs come
    // off the delivery once, so listing them side by side lands on the same net.
    const deductions = deductionRows(group, money);
    const deductionTotal = group.commission + group.totalExpenses;

    const html = printShell(
        title,
        'Vendor Commission Invoice',
        group.vendorName,
        displayDate(sheetDate),
        [
            `<div class="slip-head">
              <div class="slip-field"><span class="ur">جناب</span><span class="muted">Mr.</span><span class="val">${escapeHtml(group.vendorName)}</span></div>
              <div class="slip-field"><span class="ur">تاریخ</span><span class="muted">Date</span><span class="val">${escapeHtml(displayDate(sheetDate))}</span></div>
            </div>`,
            htmlMeta(meta),
            htmlTable(
                INVOICE_COLUMNS.map((column) => ({ label: column.label, right: column.align === 'right' })),
                cells,
                summaryRow,
            ),
            `<div class="deductions">
              <div class="deduction sum"><span class="tag"><span class="ur">کل فروخت</span><span class="en">Sales Value</span></span><span>${escapeHtml(money(group.salesValue))}</span></div>
              ${deductions.map((row) => `<div class="deduction"><span class="tag"><span class="ur">${escapeHtml(row.urdu)}</span><span class="en">${escapeHtml(row.english)}</span></span><span>- ${escapeHtml(row.value)}</span></div>`).join('')}
              <div class="deduction sum"><span class="tag"><span class="ur">ٹوٹل</span><span class="en">Total deductions</span></span><span>- ${escapeHtml(money(deductionTotal))}</span></div>
              <div class="deduction net"><span class="tag"><span class="ur">قابل ادائیگی</span><span class="en">Net payable</span></span><span>${escapeHtml(money(net))}</span></div>
            </div>`,
        ].join(''),
        context.banner,
    );

    const shareText = [
        `ItemHive — Vendor Commission Invoice ${number}`,
        `Vendor: ${group.vendorName}${group.vendorPhone ? ` (${group.vendorPhone})` : ''}`,
        `Date: ${displayDate(sheetDate)}`,
        '',
        ...group.rows.map((row) => `- ${row.productName}: sold ${formatQuantity(row.soldQuantity)} of ${formatQuantity(row.broughtQuantity)} @ ${money(rateOf(row.salesValue, row.soldQuantity))} = ${money(row.salesValue)}`),
        '',
        `Total Sales Value: ${money(group.salesValue)}`,
        ...deductions.map((row) => `${row.english}: -${row.value}`),
        `Total Deductions: -${money(deductionTotal)}`,
        `Net Payable: ${money(net)}`,
    ].join('\n');

    return {
        title,
        fileName: `vendor_invoice_${number}.pdf`,
        html,
        shareText,
        buildPdf: () => buildDocumentPdfBlob({
            banner: context.banner,
            title: 'Vendor Commission Invoice',
            subtitle: pdfSafeText(group.vendorName),
            documentNo: number,
            dateLabel: displayDate(sheetDate),
            accentHex: context.accentHex,
            meta,
            tables: [{ columns: INVOICE_COLUMNS, rows: cells, summary: summaryRow }],
            // Helvetica cannot set Urdu, so the printed slip carries the bilingual box and the
            // PDF the English half of the very same rows.
            totals: [
                { label: 'Total Sales Value', value: money(group.salesValue) },
                ...deductions.map((row) => ({ label: row.english, value: `- ${row.value}` })),
                { label: 'Total Deductions', value: `- ${money(deductionTotal)}` },
                { label: 'Net Payable To Vendor', value: money(net), strong: true },
            ],
            note: group.rows.find((row) => row.note)?.note,
        }),
    };
};

// ── Summary report (what sold, at what price) ──────────────────────────────────────────

// A single-vendor report drops the vendor column — the name is already in the banner — and
// gives the width back to the vegetable and money columns.
const SUMMARY_COLUMNS_ALL = [
    { label: 'Vendor', width: 120 },
    { label: 'Vegetable', width: 145 },
    { label: 'Sold Qty', width: 70, align: 'right' as const },
    { label: 'Rate', width: 85, align: 'right' as const },
    { label: 'Sales Value', width: 95, align: 'right' as const },
];

const SUMMARY_COLUMNS_ONE = [
    { label: 'Vegetable', width: 175 },
    { label: 'Sold Qty', width: 90, align: 'right' as const },
    { label: 'Rate', width: 120, align: 'right' as const },
    { label: 'Sales Value', width: 130, align: 'right' as const },
];

const slug = (value: string) =>
    pdfSafeText(value).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'all_vendors';

/** The one vendor a report covers, or null when it spans the whole sheet. */
const soleVendor = (groups: VendorGroup[]) => (groups.length === 1 ? groups[0] : null);

export const buildSummaryReport = (groups: VendorGroup[], context: DocumentContext): DocumentBundle => {
    const { money, sheetDate } = context;
    const single = soleVendor(groups);
    const scopeName = single ? single.vendorName : 'All vendors';
    const title = `Vendor Commission Summary — ${scopeName} — ${displayDate(sheetDate)}`;
    const columns = single ? SUMMARY_COLUMNS_ONE : SUMMARY_COLUMNS_ALL;

    const rows = groups.flatMap((group) => group.rows.map((row) => {
        const cells = [
            row.productName,
            formatQuantity(row.soldQuantity),
            money(rateOf(row.salesValue, row.soldQuantity)),
            money(row.salesValue),
        ];
        return single ? cells : [group.vendorName, ...cells];
    }));

    const totals = groups.reduce((acc, group) => ({
        soldQuantity: acc.soldQuantity + group.soldQuantity,
        salesValue: acc.salesValue + group.salesValue,
    }), { soldQuantity: 0, salesValue: 0 });

    const totalCells = [
        single ? 'Vendor Total' : 'Day Total',
        formatQuantity(totals.soldQuantity),
        '',
        money(totals.salesValue),
    ];
    const summaryRow = single ? totalCells : [totalCells[0], '', ...totalCells.slice(1)];

    const meta = [
        { label: 'Sheet Date', value: displayDate(sheetDate) },
        single
            ? { label: 'Vendor', value: single.vendorName }
            : { label: 'Vendors', value: String(groups.length) },
        { label: 'Vegetable Lines', value: String(rows.length) },
        { label: 'Total Sales Value', value: money(totals.salesValue) },
    ];

    const html = printShell(
        title,
        'Vendor Commission — Summary Report',
        scopeName,
        displayDate(sheetDate),
        [
            htmlMeta(meta),
            '<h2>Vegetables sold and their price</h2>',
            htmlTable(
                columns.map((column) => ({ label: column.label, right: column.align === 'right' })),
                rows,
                summaryRow,
            ),
        ].join(''),
        context.banner,
    );

    const shareText = [
        'ItemHive — Vendor Commission Summary',
        `Vendor: ${scopeName}`,
        `Date: ${displayDate(sheetDate)}`,
        '',
        ...groups.flatMap((group) => group.rows.map((row) =>
            `- ${single ? '' : `${group.vendorName} / `}${row.productName}: ${formatQuantity(row.soldQuantity)} @ ${money(rateOf(row.salesValue, row.soldQuantity))} = ${money(row.salesValue)}`)),
        '',
        `Total Sales Value: ${money(totals.salesValue)}`,
    ].join('\n');

    return {
        title,
        fileName: `vendor_commission_summary_${slug(scopeName)}_${sheetDate}.pdf`,
        html,
        shareText,
        buildPdf: () => buildDocumentPdfBlob({
            banner: context.banner,
            title: 'Vendor Commission - Summary Report',
            subtitle: pdfSafeText(scopeName),
            dateLabel: displayDate(sheetDate),
            accentHex: context.accentHex,
            meta,
            tables: [{ columns, rows, summary: summaryRow }],
        }),
    };
};

// ── Detail report (every sale, every vendor, fully broken down) ────────────────────────

const DETAIL_SALE_COLUMNS = [
    { label: 'Time', width: 55 },
    { label: 'Vegetable', width: 115 },
    { label: 'Qty', width: 45, align: 'right' as const },
    { label: 'Unit Price', width: 70, align: 'right' as const },
    { label: 'Customer', width: 110 },
    { label: 'Payment', width: 55 },
    { label: 'Total', width: 65, align: 'right' as const },
];

const DETAIL_BREAKDOWN_COLUMNS = [
    { label: 'Vegetable', width: 150 },
    { label: 'Brought', width: 64, align: 'right' as const },
    { label: 'Sold', width: 60, align: 'right' as const },
    { label: 'Left', width: 60, align: 'right' as const },
    { label: 'Unit Rate', width: 86, align: 'right' as const },
    { label: 'Sales Value', width: 95, align: 'right' as const },
];

const EXPENSE_COLUMNS = [
    { label: 'Expense', width: 355 },
    { label: 'Amount', width: 160, align: 'right' as const },
];

export const buildDetailReport = (groups: VendorGroup[], context: DocumentContext): DocumentBundle => {
    const { money, sheetDate } = context;
    const single = soleVendor(groups);
    const scopeName = single ? single.vendorName : 'All vendors';
    const title = `Vendor Commission Detail — ${scopeName} — ${displayDate(sheetDate)}`;

    const grand = groups.reduce((acc, group) => ({
        salesValue: acc.salesValue + group.salesValue,
        totalAmount: acc.totalAmount + group.totalAmount,
        commission: acc.commission + group.commission,
        vehicleRent: acc.vehicleRent + group.vehicleRent,
        labourCost: acc.labourCost + group.labourCost,
        otherExpenses: acc.otherExpenses + group.otherExpenses,
        totalExpenses: acc.totalExpenses + group.totalExpenses,
        sales: acc.sales + group.sales.length,
    }), { salesValue: 0, totalAmount: 0, commission: 0, vehicleRent: 0, labourCost: 0, otherExpenses: 0, totalExpenses: 0, sales: 0 });

    const meta = [
        { label: 'Sheet Date', value: displayDate(sheetDate) },
        single
            ? { label: 'Vendor', value: `${single.vendorName}${single.vendorPhone ? ` (${single.vendorPhone})` : ''}` }
            : { label: 'Vendors', value: String(groups.length) },
        { label: 'Sale Entries', value: String(grand.sales) },
        { label: 'Total Sales Value', value: money(grand.salesValue) },
    ];

    const tables: PdfTable[] = [];
    const htmlSections: string[] = [];

    groups.forEach((group) => {
        const saleRows = group.sales.map((sale) => [
            displayTime(sale.time),
            sale.productName,
            formatQuantity(sale.quantity),
            money(sale.unitPrice),
            sale.customerName || ANONYMOUS_CUSTOMER,
            paymentLabel(sale.paymentMethod),
            money(sale.totalPrice),
        ]);
        const saleSummary = ['', 'Sold total', formatQuantity(group.soldQuantity), '', '', '', money(group.salesValue)];

        const breakdownRows = group.rows.map((row) => [
            row.productName,
            formatQuantity(row.broughtQuantity),
            formatQuantity(row.soldQuantity),
            formatQuantity(row.broughtQuantity - row.soldQuantity),
            money(rateOf(row.salesValue, row.soldQuantity)),
            money(row.salesValue),
        ]);
        const breakdownSummary = [
            'Vendor total',
            formatQuantity(group.broughtQuantity),
            formatQuantity(group.soldQuantity),
            formatQuantity(group.broughtQuantity - group.soldQuantity),
            '',
            money(group.salesValue),
        ];

        const expenseRows = [
            ['Gadi rent', money(group.vehicleRent)],
            ['Labour cost', money(group.labourCost)],
            ['Other expenses', money(group.otherExpenses)],
            [`Amount after expenses (${money(group.salesValue)} sales)`, money(group.totalAmount)],
            [`Commission on sales value (${formatPercent(group.commissionPercent)})`, money(group.commission)],
        ];
        const expenseSummary = ['Net payable to vendor', money(netPayableOf(group))];

        // With one vendor the name is already in the banner, so the section headings drop it.
        const prefix = single ? '' : `${pdfSafeText(group.vendorName)} - `;
        const htmlPrefix = single ? '' : `${escapeHtml(group.vendorName)} — `;

        tables.push({
            heading: `${prefix}${single ? 'Sales' : 'sales'} (${group.sales.length})`,
            columns: DETAIL_SALE_COLUMNS,
            rows: saleRows,
            summary: saleSummary,
        });
        tables.push({
            heading: `${prefix}${single ? 'Commission breakdown' : 'commission breakdown'}`,
            columns: DETAIL_BREAKDOWN_COLUMNS,
            rows: breakdownRows,
            summary: breakdownSummary,
        });
        tables.push({
            heading: `${prefix}${single ? 'Expenses' : 'expenses'}`,
            columns: EXPENSE_COLUMNS,
            rows: expenseRows,
            summary: expenseSummary,
        });

        htmlSections.push(
            `<h2>${htmlPrefix}${single ? 'Sales' : 'sales'} (${group.sales.length})</h2>`,
            htmlTable(
                DETAIL_SALE_COLUMNS.map((column) => ({ label: column.label, right: column.align === 'right' })),
                saleRows,
                saleSummary,
            ),
            `<h2>${htmlPrefix}${single ? 'Commission breakdown' : 'commission breakdown'}</h2>`,
            htmlTable(
                DETAIL_BREAKDOWN_COLUMNS.map((column) => ({ label: column.label, right: column.align === 'right' })),
                breakdownRows,
                breakdownSummary,
            ),
            `<h2>${htmlPrefix}${single ? 'Expenses' : 'expenses'}</h2>`,
            htmlTable(
                EXPENSE_COLUMNS.map((column) => ({ label: column.label, right: column.align === 'right' })),
                expenseRows,
                expenseSummary,
            ),
        );
    });

    // Rates differ between vendors once the report spans the sheet, so the headline rate here
    // is the blended one rather than any single purchase order's.
    const totals = [
        { label: 'Total Sales Value', value: money(grand.salesValue) },
        { label: 'Gadi Rent', value: `- ${money(grand.vehicleRent)}` },
        { label: 'Labour Cost', value: `- ${money(grand.labourCost)}` },
        { label: 'Other Expenses', value: `- ${money(grand.otherExpenses)}` },
        { label: 'Total Amount', value: money(grand.totalAmount) },
        { label: `Total Commission (${formatPercent(percentOfAmount(grand.commission, grand.salesValue))})`, value: `- ${money(grand.commission)}` },
        { label: 'Net Payable To Vendors', value: money(netPayableOf(grand)), strong: true },
    ];

    const html = printShell(
        title,
        'Vendor Commission — Detail Report',
        scopeName,
        displayDate(sheetDate),
        [
            htmlMeta(meta),
            ...htmlSections,
            htmlTotals(totals.map((total) => ({ label: total.label, value: total.value, grand: total.strong }))),
        ].join(''),
        context.banner,
    );

    const shareText = [
        'ItemHive — Vendor Commission Detail Report',
        `Vendor: ${scopeName}`,
        `Date: ${displayDate(sheetDate)}`,
        '',
        ...groups.flatMap((group) => [
            `${group.vendorName}:`,
            ...group.sales.map((sale) =>
                `  ${displayTime(sale.time)} ${sale.productName} x${formatQuantity(sale.quantity)} @ ${money(sale.unitPrice)} -> ${sale.customerName || ANONYMOUS_CUSTOMER} = ${money(sale.totalPrice)}`),
            `  Sales ${money(group.salesValue)} | Gadi expenses ${money(group.totalExpenses)} | Amount ${money(group.totalAmount)} | Commission ${formatPercent(group.commissionPercent)} ${money(group.commission)} | Net ${money(netPayableOf(group))}`,
            '',
        ]),
        `Total Sales Value: ${money(grand.salesValue)}`,
        `Expenses (gadi ${money(grand.vehicleRent)} + labour ${money(grand.labourCost)} + other ${money(grand.otherExpenses)}): -${money(grand.totalExpenses)}`,
        `Total Amount: ${money(grand.totalAmount)}`,
        `Total Commission (${formatPercent(percentOfAmount(grand.commission, grand.salesValue))}): -${money(grand.commission)}`,
        `Net Payable To Vendors: ${money(netPayableOf(grand))}`,
    ].join('\n');

    return {
        title,
        fileName: `vendor_commission_detail_${slug(scopeName)}_${sheetDate}.pdf`,
        html,
        shareText,
        buildPdf: () => buildDocumentPdfBlob({
            banner: context.banner,
            title: 'Vendor Commission - Detail Report',
            subtitle: pdfSafeText(scopeName),
            dateLabel: displayDate(sheetDate),
            accentHex: context.accentHex,
            meta,
            tables,
            totals,
        }),
    };
};

export { formatQuantity, displayDate, displayTime, rateOf, invoiceNumber, paymentLabel, ANONYMOUS_CUSTOMER };
