import { Router } from 'express';
import { protect, authorize } from '../middleware/auth';
import { getVendorCommissionSheet, saveVendorCommissionEntry, setVendorDayPaymentStatus, updateVendorDayExpenses } from '../controllers/vendorCommissionController';

const router = Router();
router.get('/', protect, authorize('super_admin', 'admin'), getVendorCommissionSheet);
router.post('/', protect, authorize('super_admin', 'admin'), saveVendorCommissionEntry);
router.patch('/expenses', protect, authorize('super_admin', 'admin'), updateVendorDayExpenses);
router.patch('/payment-status', protect, authorize('super_admin', 'admin'), setVendorDayPaymentStatus);
export default router;
