import { Router } from 'express';
import { protect, authorize } from '../middleware/auth';
import { assignOpeningVendorStock, createVendor, getAvailableVendorStock, getVendorHistory, listVendors, receiveVendorStock, updateVendor } from '../controllers/vendorController';

const router = Router();
router.get('/', protect, listVendors);
router.post('/', protect, authorize('super_admin', 'admin', 'user'), createVendor);
router.get('/available-stock', protect, getAvailableVendorStock);
router.get('/today-availability', protect, getAvailableVendorStock);
router.put('/:id', protect, authorize('super_admin', 'admin'), updateVendor);
router.get('/:id/history', protect, authorize('super_admin', 'admin'), getVendorHistory);
router.post('/:id/receive', protect, authorize('super_admin', 'admin', 'user'), receiveVendorStock);
router.post('/:id/opening-stock', protect, authorize('super_admin', 'admin'), assignOpeningVendorStock);
export default router;
