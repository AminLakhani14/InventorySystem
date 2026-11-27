import { Response } from 'express';
import mongoose from 'mongoose';
import type { AuthRequest } from '../middleware/auth';
import Vendor from '../models/Vendor';
import VendorStock from '../models/VendorStock';
import VendorCommission from '../models/VendorCommission';
import PurchaseOrder from '../models/PurchaseOrder';
import Product from '../models/Product';
import Transaction from '../models/Transaction';
import { buildTenantFilter, getTenantObjectId } from '../utils/tenancy';

const toSheetDate = (value: Date) => {
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, '0');
    const day = String(value.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
};

// The sheet key is a plain YYYY-MM-DD, so the day window is resolved in server-local time
// exactly like the reports screens do.
const resolveSheetDay = (value: unknown) => {
    const raw = String(value || '').trim();
    const parsed = raw ? new Date(`${raw}T00:00:00`) : new Date();
    if (Number.isNaN(parsed.getTime())) throw new Error('Invalid date');
    const start = new Date(parsed);
    start.setHours(0, 0, 0, 0);
    const end = new Date(parsed);
    end.setHours(23, 59, 59, 999);
    return { sheetDate: toSheetDate(start), start, end };
};

interface SheetRow {
    vendorId: string;
    vendorName: string;
    vendorPhone: string;
    productId: string;
    productName: string;
    broughtQuantity: number;
    soldQuantity: number;
    salesValue: number;
    availableQuantity: number;
    // Rate set on the vendor's purchase order for the day. It is charged on the vendor's total,
    // not on this row: one gadi carries one set of costs and one commission for the whole
    // delivery, so a single vegetable off it carries neither on its own.
    commissionPercent: number;
    note: string;
    updatedByName: string;
    isSaved: boolean;
    // Whether the saved snapshot still agrees with the figures worked out above.
    isUpToDate: boolean;
}

// Rent, labour and other costs are booked once per delivery, not per vegetable, so they ride
// alongside the sheet as a vendor-level block and come off the vendor's total in one go.
interface VendorExpenses {
    vendorId: string;
    vehicleRent: number;
    labourCost: number;
    otherExpenses: number;
    totalExpenses: number;
    // Rate carried over from the day's purchase orders — charged on this vendor's sales value.
    commissionPercent: number;
    // Gadi number(s) from the day's purchase orders, comma-separated when there were several.
    vehicleNumber: string;
    // Whether the vendor has been paid for the day: every one of the day's purchase orders
    // paid, none of them, or some ("partial" — e.g. a second gadi arrived after paying).
    paymentStatus: 'paid' | 'unpaid' | 'partial';
    orderCount: number;
    paidOrderCount: number;
    // Each of the day's purchase orders (one per gadi) so the sheet can edit their costs one by one.
    orders: Array<{
        orderId: string;
        orderNumber: string;
        vehicleNumber: string;
        vehicleRent: number;
        labourCost: number;
        otherExpenses: number;
    }>;
}

const roundMoney = (value: number) => Math.round(value * 100) / 100;

// One physical sale of a vendor's vegetable — the detail report breaks the sheet down to these.
interface SaleLine {
    saleId: string;
    time: Date;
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

const rowKey = (vendorId: string, productId: string) => `${vendorId}::${productId}`;

export const getVendorCommissionSheet = async (req: AuthRequest, res: Response) => {
    try {
        const tenant = buildTenantFilter(req.user!);
        const { sheetDate, start, end } = resolveSheetDay(req.query.date);
        const dayRange = { $gte: start, $lte: end };

        const [orders, sales, saved, vendors, stocks] = await Promise.all([
            PurchaseOrder.find({ ...tenant, vendorId: { $ne: null }, createdAt: dayRange }).lean(),
            Transaction.find({ ...tenant, type: 'reduction', vendorId: { $ne: null }, timestamp: dayRange }).lean(),
            VendorCommission.find({ ...tenant, sheetDate }).lean(),
            Vendor.find(tenant).select('name phoneNumber').lean(),
            VendorStock.find(tenant).lean(),
        ]);

        const vendorsById = new Map(vendors.map((vendor) => [vendor._id.toString(), vendor]));
        const rows = new Map<string, SheetRow>();

        const ensureRow = (vendorId: string, productId: string, productName: string) => {
            const key = rowKey(vendorId, productId);
            const existing = rows.get(key);
            if (existing) return existing;
            const vendor = vendorsById.get(vendorId);
            const row: SheetRow = {
                vendorId,
                vendorName: vendor?.name || 'Unknown vendor',
                vendorPhone: vendor?.phoneNumber || '',
                productId,
                productName,
                broughtQuantity: 0,
                soldQuantity: 0,
                salesValue: 0,
                availableQuantity: 0,
                commissionPercent: 0,
                note: '',
                updatedByName: '',
                isSaved: false,
                isUpToDate: false,
            };
            rows.set(key, row);
            return row;
        };

        const expensesByVendor = new Map<string, VendorExpenses>();
        // The rate can change between two deliveries of the same day; the latest order wins.
        const rateSetAt = new Map<string, number>();

        orders.forEach((order) => {
            const vendorId = order.vendorId?.toString();
            if (!vendorId || !vendorsById.has(vendorId)) return;
            order.items.forEach((item) => {
                ensureRow(vendorId, item.productId, item.productName).broughtQuantity += Number(item.quantity) || 0;
            });

            const expenses = expensesByVendor.get(vendorId) || {
                vendorId,
                vehicleRent: 0,
                labourCost: 0,
                otherExpenses: 0,
                totalExpenses: 0,
                commissionPercent: 0,
                vehicleNumber: '',
                paymentStatus: 'unpaid',
                orderCount: 0,
                paidOrderCount: 0,
                orders: [],
            };
            expenses.orders.push({
                orderId: order._id.toString(),
                orderNumber: order.orderNumber,
                vehicleNumber: order.vehicleNumber || '',
                vehicleRent: Number(order.vehicleRent) || 0,
                labourCost: Number(order.labourCost) || 0,
                otherExpenses: Number(order.otherExpenses) || 0,
            });
            expenses.orderCount += 1;
            if (order.paymentStatus === 'paid') expenses.paidOrderCount += 1;
            expenses.paymentStatus = expenses.paidOrderCount === 0
                ? 'unpaid'
                : expenses.paidOrderCount === expenses.orderCount ? 'paid' : 'partial';
            // "Quick Grid" is the placeholder written by stock received from the sales grid, not a real gadi.
            const vehicleNumber = String(order.vehicleNumber || '').trim();
            if (vehicleNumber && vehicleNumber !== 'Quick Grid') {
                const known = expenses.vehicleNumber ? expenses.vehicleNumber.split(', ') : [];
                if (!known.includes(vehicleNumber)) expenses.vehicleNumber = [...known, vehicleNumber].join(', ');
            }
            expenses.vehicleRent += Number(order.vehicleRent) || 0;
            expenses.labourCost += Number(order.labourCost) || 0;
            expenses.otherExpenses += Number(order.otherExpenses) || 0;
            expenses.totalExpenses = expenses.vehicleRent + expenses.labourCost + expenses.otherExpenses;

            const orderedAt = new Date((order as { createdAt?: Date }).createdAt ?? 0).getTime();
            if (orderedAt >= (rateSetAt.get(vendorId) ?? -1)) {
                expenses.commissionPercent = Number(order.commissionPercent) || 0;
                rateSetAt.set(vendorId, orderedAt);
            }
            expensesByVendor.set(vendorId, expenses);
        });

        const saleLines: SaleLine[] = [];

        sales.forEach((sale) => {
            const vendorId = sale.vendorId?.toString();
            if (!vendorId || !vendorsById.has(vendorId)) return;
            const row = ensureRow(vendorId, sale.productId, sale.productName);
            const quantity = Number(sale.amount) || 0;
            const totalPrice = Number(sale.totalPrice) || 0;
            row.soldQuantity += quantity;
            row.salesValue += totalPrice;
            saleLines.push({
                saleId: sale.id,
                time: sale.timestamp,
                vendorId,
                vendorName: vendorsById.get(vendorId)?.name || 'Unknown vendor',
                productId: sale.productId,
                productName: sale.productName,
                quantity,
                // Older rows were written before unitPrice existed, so fall back to the line average.
                unitPrice: Number(sale.unitPrice) || (quantity ? totalPrice / quantity : 0),
                totalPrice,
                customerName: sale.customerName || '',
                paymentMethod: sale.paymentMethod || 'cash',
                soldByName: sale.userName || '',
            });
        });

        saleLines.sort((a, b) => new Date(a.time).getTime() - new Date(b.time).getTime());

        // Every figure on the sheet is worked out from the day's orders and sales, so a saved
        // entry is a snapshot of what those figures were when someone last signed the row off
        // rather than the source of them. It still has to keep its row alive: a row whose order
        // was later edited away would otherwise vanish along with the record of it.
        const snapshots = new Map<string, { totalAmount: number; commissionPercent: number; commission: number }>();

        saved.forEach((entry) => {
            const vendorId = entry.vendorId.toString();
            if (!vendorsById.has(vendorId)) return;
            const row = ensureRow(vendorId, entry.productId, entry.productId);
            row.note = entry.note || '';
            row.updatedByName = entry.updatedByName || '';
            row.isSaved = true;
            snapshots.set(rowKey(vendorId, entry.productId), {
                totalAmount: Number(entry.totalAmount) || 0,
                commissionPercent: Number(entry.commissionPercent) || 0,
                commission: Number(entry.commission) || 0,
            });
        });

        stocks.forEach((stock) => {
            const row = rows.get(rowKey(stock.vendorId.toString(), stock.productId));
            if (row) {
                row.availableQuantity = Number(stock.availableQuantity) || 0;
                if (row.productName === row.productId) row.productName = stock.productName;
            }
        });

        // Rows recovered from a saved entry alone still carry the id as their label.
        const unnamedIds = Array.from(rows.values()).filter((row) => row.productName === row.productId).map((row) => row.productId);
        if (unnamedIds.length) {
            const products = await Product.find({ ...tenant, id: { $in: unnamedIds } }).select('id name').lean();
            const namesById = new Map(products.map((product) => [product.id, product.name]));
            rows.forEach((row) => {
                const name = namesById.get(row.productId);
                if (name && row.productName === row.productId) row.productName = name;
            });
        }

        const sheet = Array.from(rows.values()).sort((a, b) =>
            a.vendorName.localeCompare(b.vendorName) || a.productName.localeCompare(b.productName));

        // The gadi's costs are not split over the vegetables it brought: a row reports what its
        // own vegetable sold for and nothing else, and the delivery's costs and commission are
        // settled once on the vendor's total. All a row needs from here is the vendor's rate and
        // a check of its saved snapshot against the sales it now shows.
        const rowsByVendor = new Map<string, SheetRow[]>();
        sheet.forEach((row) => {
            const bucket = rowsByVendor.get(row.vendorId);
            if (bucket) bucket.push(row);
            else rowsByVendor.set(row.vendorId, [row]);
        });

        rowsByVendor.forEach((vendorRows, vendorId) => {
            const booked = expensesByVendor.get(vendorId);

            vendorRows.forEach((row) => {
                const snapshot = snapshots.get(rowKey(row.vendorId, row.productId));
                // The rate belongs to the purchase order; a row that outlived its order falls
                // back to the rate it was last saved with.
                row.commissionPercent = booked ? booked.commissionPercent : (snapshot?.commissionPercent ?? 0);
                // A row signed off while the costs were still being split carries a share of them
                // in its snapshot, so it reads as out of date until someone signs it off again.
                row.isUpToDate = Boolean(snapshot)
                    && Math.abs(snapshot!.totalAmount - row.salesValue) < 0.01
                    && Math.abs(snapshot!.commissionPercent - row.commissionPercent) < 0.01
                    && Math.abs(snapshot!.commission) < 0.01;
            });
        });

        const totals = sheet.reduce((acc, row) => ({
            broughtQuantity: acc.broughtQuantity + row.broughtQuantity,
            soldQuantity: acc.soldQuantity + row.soldQuantity,
            salesValue: acc.salesValue + row.salesValue,
        }), { broughtQuantity: 0, soldQuantity: 0, salesValue: 0 });

        // Only vendors that made it onto the sheet may bill expenses to it.
        const vendorsOnSheet = new Set(sheet.map((row) => row.vendorId));
        const expenses = Array.from(expensesByVendor.values()).filter((entry) => vendorsOnSheet.has(entry.vendorId));
        const expenseTotals = expenses.reduce((acc, entry) => ({
            vehicleRent: acc.vehicleRent + entry.vehicleRent,
            labourCost: acc.labourCost + entry.labourCost,
            otherExpenses: acc.otherExpenses + entry.otherExpenses,
            totalExpenses: acc.totalExpenses + entry.totalExpenses,
        }), { vehicleRent: 0, labourCost: 0, otherExpenses: 0, totalExpenses: 0 });

        // Every gadi carries its own costs and its own rate, so the day's amount and commission
        // are built up vendor by vendor rather than off the sheet-wide sales figure.
        const salesByVendor = new Map<string, number>();
        sheet.forEach((row) => salesByVendor.set(row.vendorId, (salesByVendor.get(row.vendorId) ?? 0) + row.salesValue));

        const money = Array.from(vendorsOnSheet).reduce((acc, vendorId) => {
            const booked = expensesByVendor.get(vendorId);
            const salesValue = salesByVendor.get(vendorId) ?? 0;
            const totalAmount = roundMoney(salesValue - (booked?.totalExpenses ?? 0));
            return {
                totalAmount: acc.totalAmount + totalAmount,
                // Commission is charged on the full sales value; the gadi's costs come off separately.
                commission: acc.commission + roundMoney((salesValue * (booked?.commissionPercent ?? 0)) / 100),
            };
        }, { totalAmount: 0, commission: 0 });

        return res.json({
            date: sheetDate,
            rows: sheet,
            sales: saleLines,
            expenses,
            totals: { ...totals, ...money, ...expenseTotals, vendors: vendorsOnSheet.size },
        });
    } catch (error: any) {
        return res.status(400).json({ message: error.message || 'Unable to load vendor commission sheet' });
    }
};

// Marks every one of a vendor's purchase orders for the sheet day paid (or back to unpaid).
// Only the status changes; stock is never touched, so it works after the vegetables have sold.
export const setVendorDayPaymentStatus = async (req: AuthRequest, res: Response) => {
    try {
        const tenant = buildTenantFilter(req.user!);
        const { sheetDate, start, end } = resolveSheetDay(req.body?.date);
        const vendorId = String(req.body?.vendorId || '');
        const paymentStatus = req.body?.paymentStatus;
        if (!mongoose.Types.ObjectId.isValid(vendorId)) throw new Error('Select a vendor');
        if (paymentStatus !== 'paid' && paymentStatus !== 'unpaid') throw new Error('Payment status must be paid or unpaid');

        const vendor = await Vendor.findOne({ _id: vendorId, ...tenant }).lean();
        if (!vendor) throw new Error('Vendor not found');

        const result = await PurchaseOrder.updateMany(
            { ...tenant, vendorId: vendor._id, createdAt: { $gte: start, $lte: end } },
            { $set: { paymentStatus } },
        );
        if (!result.matchedCount) throw new Error(`${vendor.name} has no purchase orders on ${sheetDate}`);
        return res.json({ vendorId, date: sheetDate, paymentStatus, updated: result.matchedCount });
    } catch (error: any) {
        return res.status(400).json({ message: error.message || 'Unable to update payment status' });
    }
};

// Edits a vendor's day straight from the sheet: each gadi's rent, labour and other costs, and
// the commission rate for the day. These live on the purchase orders, so that is where they are
// written; only those fields change, so stock and payment status are left exactly as they were.
export const updateVendorDayExpenses = async (req: AuthRequest, res: Response) => {
    const session = await mongoose.startSession();
    try {
        const tenant = buildTenantFilter(req.user!);
        const { start, end } = resolveSheetDay(req.body?.date);
        const vendorId = String(req.body?.vendorId || '');
        const commissionPercent = Number(req.body?.commissionPercent);
        const edits: Array<{ orderId?: unknown; vehicleNumber?: unknown; vehicleRent?: unknown; labourCost?: unknown; otherExpenses?: unknown }> =
            Array.isArray(req.body?.orders) ? req.body.orders : [];

        if (!mongoose.Types.ObjectId.isValid(vendorId)) throw new Error('Select a vendor');
        if (!Number.isFinite(commissionPercent) || commissionPercent < 0 || commissionPercent > 20) throw new Error('Commission must be between 0 and 20 percent');
        const cleaned = edits.map((entry) => {
            const values = {
                orderId: String(entry.orderId || ''),
                vehicleNumber: entry.vehicleNumber === undefined ? undefined : String(entry.vehicleNumber).trim().slice(0, 60),
                vehicleRent: Number(entry.vehicleRent),
                labourCost: Number(entry.labourCost),
                otherExpenses: Number(entry.otherExpenses),
            };
            if ([values.vehicleRent, values.labourCost, values.otherExpenses].some((value) => !Number.isFinite(value) || value < 0)) {
                throw new Error('Gadi rent, labour and other expenses must be zero or more');
            }
            return values;
        });

        let updated = 0;
        await session.withTransaction(async () => {
            updated = 0;
            const dayOrders = await PurchaseOrder.find({ ...tenant, vendorId, createdAt: { $gte: start, $lte: end } }).session(session);
            if (!dayOrders.length) throw new Error('This vendor has no purchase orders on this day');
            const byId = new Map(dayOrders.map((order) => [order._id.toString(), order]));
            if (cleaned.some((entry) => !byId.has(entry.orderId))) throw new Error('A purchase order does not belong to this vendor and day');

            const editsById = new Map(cleaned.map((entry) => [entry.orderId, entry]));
            // Sequential saves only: parallel commands on one session break the transaction.
            for (const order of dayOrders) {
                const change = editsById.get(order._id.toString());
                if (change) {
                    order.vehicleRent = change.vehicleRent;
                    order.labourCost = change.labourCost;
                    order.otherExpenses = change.otherExpenses;
                    if (change.vehicleNumber !== undefined) order.vehicleNumber = change.vehicleNumber;
                    order.grandTotal = order.vehicleRent + order.labourCost + order.otherExpenses;
                }
                // The sheet charges one rate for the vendor's day, so every order carries it.
                order.commissionPercent = commissionPercent;
                await order.save({ session });
                updated += 1;
            }
        });
        return res.json({ vendorId, updated });
    } catch (error: any) {
        return res.status(400).json({ message: error.message || 'Unable to update this vendor' });
    } finally {
        await session.endSession();
    }
};

export const saveVendorCommissionEntry = async (req: AuthRequest, res: Response) => {
    try {
        const tenant = buildTenantFilter(req.user!);
        const { sheetDate } = resolveSheetDay(req.body?.date);
        const vendorId = String(req.body?.vendorId || '');
        const productId = String(req.body?.productId || '');
        const totalAmount = Number(req.body?.totalAmount);
        const commission = Number(req.body?.commission);
        // Both figures are derived from the sheet, but the rate is stored alongside them so an
        // old row still explains itself after the purchase order's rate is changed.
        const commissionPercent = req.body?.commissionPercent === undefined || req.body?.commissionPercent === null
            ? (totalAmount > 0 ? (commission / totalAmount) * 100 : 0)
            : Number(req.body.commissionPercent);

        if (!mongoose.Types.ObjectId.isValid(vendorId)) throw new Error('Select a vendor');
        if (!productId) throw new Error('Select a vegetable');
        // A gadi whose vegetables have not sold yet costs more than it earned, so the amount and
        // the commission worked out from it are both legitimately negative.
        if (!Number.isFinite(totalAmount)) throw new Error('Total amount must be a number');
        if (!Number.isFinite(commission)) throw new Error('Commission must be a number');
        if (!Number.isFinite(commissionPercent) || commissionPercent < 0 || commissionPercent > 100) throw new Error('Commission percentage must be between 0 and 100');

        const vendor = await Vendor.findOne({ _id: vendorId, ...tenant }).lean();
        if (!vendor) throw new Error('Vendor not found');

        const entry = await VendorCommission.findOneAndUpdate(
            { sheetDate, vendorId: vendor._id, productId, ...tenant },
            {
                $set: {
                    totalAmount,
                    commissionPercent,
                    commission,
                    note: String(req.body?.note || '').trim(),
                    updatedByName: req.user!.name,
                },
                $setOnInsert: { sheetDate, vendorId: vendor._id, productId, businessId: getTenantObjectId(req.user!) },
            },
            { new: true, upsert: true, setDefaultsOnInsert: true },
        );
        return res.json(entry);
    } catch (error: any) {
        return res.status(400).json({ message: error.message || 'Unable to save vendor commission' });
    }
};
