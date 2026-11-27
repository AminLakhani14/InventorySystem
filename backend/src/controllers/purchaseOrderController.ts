import { Response } from 'express';
import mongoose from 'mongoose';
import PurchaseOrder from '../models/PurchaseOrder';
import Product from '../models/Product';
import VendorStock from '../models/VendorStock';
import type { AuthRequest } from '../middleware/auth';
import { buildTenantFilter, getTenantObjectId } from '../utils/tenancy';
import { resolveVendor } from './vendorController';

const buildOrderNumber = () => `PO-${Date.now()}-${Math.floor(Math.random() * 1000).toString().padStart(3, '0')}`;

interface ReceivedItem {
    productId: string;
    productName: string;
    quantity: number;
}

const buildReceivedItems = async (
    rawItems: { productId: string; quantity: number }[],
    tenantFilter: Record<string, unknown>,
    session: mongoose.ClientSession
) => {
    const items = rawItems.map((item) => ({ ...item, quantity: Number(item.quantity) }));
    const productIds = items.map((item) => item.productId);
    if (new Set(productIds).size !== productIds.length) throw new Error('Each product can only be added once to a purchase order');

    const products = await Product.find({ id: { $in: productIds }, ...tenantFilter }).session(session);
    if (products.length !== items.length) throw new Error('One or more selected products no longer exist');

    const productsById = new Map(products.map((product) => [product.id, product]));
    return items.map((item) => {
        const product = productsById.get(item.productId)!;
        return { productId: product.id, productName: product.name, quantity: item.quantity };
    }) as ReceivedItem[];
};

// Labour is paid per bori/piece, so the order's labour cost scales with the total quantity received.
const calculateLabourCost = (labourRate: number, items: ReceivedItem[]) => {
    const totalQuantity = items.reduce((sum, item) => sum + item.quantity, 0);
    return Math.round(labourRate * totalQuantity * 100) / 100;
};

const applyStockChanges =async (items: ReceivedItem[], multiplier: number, tenantFilter: Record<string, unknown>, session: mongoose.ClientSession) => {
    for (const item of items) {
        await Product.updateOne({ id: item.productId, ...tenantFilter }, { $inc: { stock: item.quantity * multiplier }, $set: { lastUpdated: new Date() } }, { session });
    }
};

const applyVendorStockChanges = async (vendorId: mongoose.Types.ObjectId, items: ReceivedItem[], multiplier: number, tenantFilter: Record<string, unknown>, businessId: mongoose.Types.ObjectId | null, session: mongoose.ClientSession) => {
    for (const item of items) {
        if (multiplier < 0) {
            const stock = await VendorStock.findOneAndUpdate(
                { vendorId, productId: item.productId, ...tenantFilter, availableQuantity: { $gte: item.quantity } },
                { $inc: { availableQuantity: -item.quantity } },
                { new: true, session },
            );
            if (!stock) throw new Error(`Cannot reduce ${item.productName}; some of this vendor stock has already been sold`);
        } else {
            await VendorStock.findOneAndUpdate(
                { vendorId, productId: item.productId, ...tenantFilter },
                { $inc: { availableQuantity: item.quantity }, $set: { productName: item.productName }, $setOnInsert: { businessId } },
                { new: true, upsert: true, session, setDefaultsOnInsert: true },
            );
        }
    }
};

export const getPurchaseOrders = async (req: AuthRequest, res: Response) => {
    try {
        const orders = await PurchaseOrder.find(buildTenantFilter(req.user!)).sort({ createdAt: -1 }).lean();
        return res.json(orders);
    } catch (error: any) {
        return res.status(500).json({ message: error.message || 'Failed to fetch purchase orders' });
    }
};

export const createPurchaseOrder = async (req: AuthRequest, res: Response) => {
    const session = await mongoose.startSession();

    try {
        session.startTransaction();
        const tenantFilter = buildTenantFilter(req.user!);
        const vendor = await resolveVendor({ vendorId: req.body.vendorId, name: req.body.vendorName, phoneNumber: req.body.vendorPhone }, req, session);
        const receivedItems = await buildReceivedItems(req.body.items, tenantFilter, session);
        const vehicleRent = Number(req.body.vehicleRent);
        const labourRate = Number(req.body.labourRate) || 0;
        const labourCost = calculateLabourCost(labourRate, receivedItems);
        const otherExpenses = Number(req.body.otherExpenses) || 0;
        const commissionPercent = Number(req.body.commissionPercent) || 0;

        const order = new PurchaseOrder({
            orderNumber: buildOrderNumber(),
            vendorId: vendor._id,
            vendorName: vendor.name,
            vendorPhone: vendor.phoneNumber || '',
            vehicleNumber: req.body.vehicleNumber || '',
            vehicleRent,
            labourRate,
            labourCost,
            otherExpenses,
            commissionPercent,
            paymentStatus: req.body.paymentStatus,
            items: receivedItems,
            grandTotal: vehicleRent + labourCost + otherExpenses,
            receivedBy: req.user!.id,
            receivedByName: req.user!.name,
            businessId: getTenantObjectId(req.user!),
        });

        await applyStockChanges(receivedItems, 1, tenantFilter, session);
        await applyVendorStockChanges(vendor._id, receivedItems, 1, tenantFilter, getTenantObjectId(req.user!), session);

        await order.save({ session });
        await session.commitTransaction();
        return res.status(201).json(order);
    } catch (error: any) {
        await session.abortTransaction();
        return res.status(400).json({ message: error.message || 'Failed to save purchase order' });
    } finally {
        session.endSession();
    }
};

export const updatePurchaseOrder = async (req: AuthRequest, res: Response) => {
    const session = await mongoose.startSession();
    try {
        session.startTransaction();
        const tenantFilter = buildTenantFilter(req.user!);
        const order = await PurchaseOrder.findOne({ _id: req.params.id, ...tenantFilter }).session(session);
        if (!order) throw new Error('Purchase order not found');

        const vendor = await resolveVendor({ vendorId: req.body.vendorId, name: req.body.vendorName, phoneNumber: req.body.vendorPhone }, req, session);

        const receivedItems = await buildReceivedItems(req.body.items, tenantFilter, session);
        await applyStockChanges(order.items, -1, tenantFilter, session);
        if (order.vendorId) await applyVendorStockChanges(order.vendorId, order.items, -1, tenantFilter, getTenantObjectId(req.user!), session);
        await applyStockChanges(receivedItems, 1, tenantFilter, session);
        await applyVendorStockChanges(vendor._id, receivedItems, 1, tenantFilter, getTenantObjectId(req.user!), session);

        order.vendorId = vendor._id;
        order.vendorName = vendor.name;
        order.vendorPhone = vendor.phoneNumber || '';
        order.vehicleNumber = req.body.vehicleNumber || '';
        order.vehicleRent = Number(req.body.vehicleRent);
        order.labourRate = Number(req.body.labourRate) || 0;
        order.labourCost = calculateLabourCost(order.labourRate, receivedItems);
        order.otherExpenses = Number(req.body.otherExpenses) || 0;
        order.commissionPercent = Number(req.body.commissionPercent) || 0;
        order.paymentStatus = req.body.paymentStatus;
        order.items = receivedItems;
        order.grandTotal = order.vehicleRent + order.labourCost + order.otherExpenses;
        await order.save({ session });
        await session.commitTransaction();
        return res.json(order);
    } catch (error: any) {
        await session.abortTransaction();
        return res.status(error.message === 'Purchase order not found' ? 404 : 400).json({ message: error.message || 'Failed to update purchase order' });
    } finally {
        session.endSession();
    }
};

// Paying a vendor changes nothing about what was delivered, so this only flips the status and
// never re-applies stock — which also means it still works after the vendor's stock has sold.
export const updatePurchaseOrderPaymentStatus = async (req: AuthRequest, res: Response) => {
    try {
        const paymentStatus = req.body?.paymentStatus;
        if (paymentStatus !== 'paid' && paymentStatus !== 'unpaid') throw new Error('Payment status must be paid or unpaid');
        const order = await PurchaseOrder.findOneAndUpdate(
            { _id: req.params.id, ...buildTenantFilter(req.user!) },
            { $set: { paymentStatus } },
            { new: true },
        );
        if (!order) return res.status(404).json({ message: 'Purchase order not found' });
        return res.json(order);
    } catch (error: any) {
        return res.status(400).json({ message: error.message || 'Unable to update payment status' });
    }
};

export const deletePurchaseOrder = async (req: AuthRequest, res: Response) => {
    const session = await mongoose.startSession();
    try {
        session.startTransaction();
        const tenantFilter = buildTenantFilter(req.user!);
        const order = await PurchaseOrder.findOne({ _id: req.params.id, ...tenantFilter }).session(session);
        if (!order) throw new Error('Purchase order not found');
        await applyStockChanges(order.items, -1, tenantFilter, session);
        if (order.vendorId) await applyVendorStockChanges(order.vendorId, order.items, -1, tenantFilter, getTenantObjectId(req.user!), session);
        await order.deleteOne({ session });
        await session.commitTransaction();
        return res.status(204).send();
    } catch (error: any) {
        await session.abortTransaction();
        return res.status(error.message === 'Purchase order not found' ? 404 : 400).json({ message: error.message || 'Failed to delete purchase order' });
    } finally {
        session.endSession();
    }
};
