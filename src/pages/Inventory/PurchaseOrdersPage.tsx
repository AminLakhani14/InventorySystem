import React from 'react';
import {
    Alert,
    Autocomplete,
    Box,
    Button,
    Card,
    CardContent,
    Chip,
    CircularProgress,
    Divider,
    Grid,
    IconButton,
    InputAdornment,
    MenuItem,
    Paper,
    Snackbar,
    Stack,
    Table,
    TableBody,
    TableCell,
    TableContainer,
    TableHead,
    TableRow,
    TextField,
    Tooltip,
    Typography,
    createFilterOptions,
} from '@mui/material';
import { ClipboardCheck, PackagePlus, Pencil, Plus, Search, Trash2, Truck, X } from 'lucide-react';
import { useSelector } from 'react-redux';
import api from '../../api/axios';
import { useAppCurrency } from '../../hooks/useAppCurrency';
import type { Product } from '../../features/inventory/inventorySlice';
import type { RootState } from '../../store';

interface PurchaseOrderItem {
    productId: string;
    productName: string;
    quantity: number;
}

interface Vendor {
    _id: string;
    name: string;
    phoneNumber?: string;
}

interface PurchaseOrder {
    _id: string;
    vendorId?: string;
    orderNumber: string;
    vendorName: string;
    vendorPhone?: string;
    vehicleNumber: string;
    vehicleRent: number;
    labourRate?: number;
    labourCost: number;
    otherExpenses?: number;
    commissionPercent?: number;
    paymentStatus: 'paid' | 'unpaid';
    items: PurchaseOrderItem[];
    grandTotal: number;
    receivedByName: string;
    createdAt: string;
}

interface DraftItem {
    product: Product | null;
    quantity: string;
}

interface StoredPurchaseOrderDraft {
    vendorId?: string | null;
    vendorName: string;
    vendorPhone: string;
    vehicleNumber: string;
    vehicleRent: string;
    labourCost: string;
    otherExpenses: string;
    commissionPercent: string;
    paymentStatus: 'paid' | 'unpaid';
    items: Array<{ productId: string | null; quantity: string }>;
    editingId: string | null;
}

const emptyItem = (): DraftItem => ({ product: null, quantity: '' });
const toNumber = (value: string) => Number(value) || 0;
// Mirrors the backend: formatting characters do not make a phone number different.
const normalizePhone = (value: string) => value.trim().replace(/[\s\-().]/g, '');
const vendorOptionFilter = createFilterOptions<Vendor>({ stringify: (vendor) => `${vendor.name} ${vendor.phoneNumber || ''} ${normalizePhone(vendor.phoneNumber || '')}` });

const readDraft = (key: string): StoredPurchaseOrderDraft | null => {
    try {
        const value = localStorage.getItem(key);
        return value ? JSON.parse(value) as StoredPurchaseOrderDraft : null;
    } catch {
        localStorage.removeItem(key);
        return null;
    }
};

const PurchaseOrdersPage: React.FC = () => {
    const { formatCurrency } = useAppCurrency();
    const userId = useSelector((state: RootState) => state.auth.user?.id || 'anonymous');
    const draftKey = `purchase-order-draft:${userId}`;
    const storedDraft = React.useMemo(() => readDraft(draftKey), [draftKey]);
    const draftReady = React.useRef(false);
    const [products, setProducts] = React.useState<Product[]>([]);
    const [orders, setOrders] = React.useState<PurchaseOrder[]>([]);
    const [vendors, setVendors] = React.useState<Vendor[]>([]);
    const [vendorId, setVendorId] = React.useState<string | null>(storedDraft?.vendorId || null);
    const [vendorName, setVendorName] = React.useState(storedDraft?.vendorName || '');
    const [vendorPhone, setVendorPhone] = React.useState(storedDraft?.vendorPhone || '');
    const [vehicleNumber, setVehicleNumber] = React.useState(storedDraft?.vehicleNumber || '');
    const [vehicleRent, setVehicleRent] = React.useState(storedDraft?.vehicleRent || '');
    const [labourCost, setLabourCost] = React.useState(storedDraft?.labourCost || '');
    const [otherExpenses, setOtherExpenses] = React.useState(storedDraft?.otherExpenses || '');
    const [commissionPercent, setCommissionPercent] = React.useState(storedDraft?.commissionPercent || '');
    const [paymentStatus, setPaymentStatus] = React.useState<'paid' | 'unpaid'>(storedDraft?.paymentStatus || 'unpaid');
    const [items, setItems] = React.useState<DraftItem[]>([emptyItem()]);
    const [editingId, setEditingId] = React.useState<string | null>(storedDraft?.editingId || null);
    const [loading, setLoading] = React.useState(true);
    const [saving, setSaving] = React.useState(false);
    const [error, setError] = React.useState('');
    const [snack, setSnack] = React.useState('');
    const [searchQuery, setSearchQuery] = React.useState('');

    const loadData = React.useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const [productsResponse, ordersResponse, vendorsResponse] = await Promise.all([
                api.get<Product[]>('/products'),
                api.get<PurchaseOrder[]>('/purchase-orders'),
                api.get<Vendor[]>('/vendors'),
            ]);
            setProducts(productsResponse.data);
            setOrders(ordersResponse.data);
            setVendors(vendorsResponse.data);
        } catch (requestError: any) {
            setError(requestError?.response?.data?.message || 'Unable to load purchase orders right now.');
        } finally {
            setLoading(false);
        }
    }, []);

    React.useEffect(() => { loadData(); }, [loadData]);

    React.useEffect(() => {
        if (loading || draftReady.current) return;

        if (storedDraft?.items?.length) {
            setItems(storedDraft.items.map((item) => ({
                product: products.find((product) => product.id === item.productId) || null,
                quantity: item.quantity,
            })));
        }
        draftReady.current = true;
    }, [loading, products, storedDraft]);

    React.useEffect(() => {
        if (!draftReady.current) return;

        const draft: StoredPurchaseOrderDraft = {
            vendorId,
            vendorName,
            vendorPhone,
            vehicleNumber,
            vehicleRent,
            labourCost,
            otherExpenses,
            commissionPercent,
            paymentStatus,
            items: items.map((item) => ({
                productId: item.product?.id || null,
                quantity: item.quantity,
            })),
            editingId,
        };
        localStorage.setItem(draftKey, JSON.stringify(draft));
    }, [commissionPercent, draftKey, editingId, items, labourCost, otherExpenses, paymentStatus, vehicleNumber, vehicleRent, vendorId, vendorName, vendorPhone]);

    const resetForm = () => {
        localStorage.removeItem(draftKey);
        setVendorId(null);
        setVendorName('');
        setVendorPhone('');
        setVehicleNumber('');
        setVehicleRent('');
        setLabourCost('');
        setOtherExpenses('');
        setCommissionPercent('');
        setPaymentStatus('unpaid');
        setItems([emptyItem()]);
        setEditingId(null);
    };

    const updateItem = (index: number, changes: Partial<DraftItem>) => {
        setItems((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, ...changes } : item));
    };

    const selectedVendor = React.useMemo(() => vendors.find((vendor) => vendor._id === vendorId) || null, [vendorId, vendors]);
    // A selected vendor's saved number is fixed; only a new vendor (or an old one with no number) takes input.
    const phoneLocked = Boolean(selectedVendor?.phoneNumber);
    const phoneOwner = React.useMemo(() => {
        const phone = normalizePhone(vendorPhone);
        if (!phone || phoneLocked) return null;
        return vendors.find((vendor) => vendor._id !== vendorId && normalizePhone(vendor.phoneNumber || '') === phone) || null;
    }, [phoneLocked, vendorId, vendorPhone, vendors]);

    const selectVendor = (vendor: Vendor | null) => {
        setVendorId(vendor?._id || null);
        setVendorName(vendor?.name || '');
        setVendorPhone(vendor?.phoneNumber || '');
    };

    // The labour field is a per bori/piece rate; the order pays it on every unit received.
    const totalQuantity = items.reduce((sum, item) => sum + toNumber(item.quantity), 0);
    const labourTotal = Math.round(toNumber(labourCost) * totalQuantity * 100) / 100;
    const grandTotal = toNumber(vehicleRent) + labourTotal + toNumber(otherExpenses);
    const filteredOrders = React.useMemo(() => {
        const query = searchQuery.trim().toLocaleLowerCase();
        if (!query) return orders;

        return orders.filter((order) => [
            order.orderNumber,
            order.vendorName,
            order.vendorPhone,
            order.vehicleNumber,
            order.paymentStatus,
            ...order.items.map((item) => item.productName),
        ].some((value) => String(value || '').toLocaleLowerCase().includes(query)));
    }, [orders, searchQuery]);

    const handleSave = async () => {
        if (!vendorName.trim()) {
            setError('Select a vendor or type a new vendor name.');
            return;
        }
        if (!vendorId && !normalizePhone(vendorPhone)) {
            setError('Phone number is required for a new vendor — it is what tells vendors with the same name apart.');
            return;
        }
        if (phoneOwner) {
            setError(`Phone ${vendorPhone.trim()} already belongs to ${phoneOwner.name}. Select them from the vendor list.`);
            return;
        }
        if (items.some((item) => !item.product || toNumber(item.quantity) <= 0)) {
            setError('Select an inventory product and enter a valid quantity for every row.');
            return;
        }
        if (toNumber(commissionPercent) < 0 || toNumber(commissionPercent) > 20) {
            setError('Commission must be between 0 and 20 percent.');
            return;
        }

        setSaving(true);
        setError('');
        const payload = {
            vendorId: vendorId || '',
            vendorName: vendorName.trim(),
            vendorPhone: vendorPhone.trim(),
            vehicleNumber: vehicleNumber.trim(),
            vehicleRent: toNumber(vehicleRent),
            labourRate: toNumber(labourCost),
            otherExpenses: toNumber(otherExpenses),
            commissionPercent: toNumber(commissionPercent),
            paymentStatus,
            items: items.map((item) => ({ productId: item.product!.id, quantity: toNumber(item.quantity) })),
        };
        try {
            if (editingId) {
                await api.put(`/purchase-orders/${editingId}`, payload);
            } else {
                await api.post('/purchase-orders', payload);
            }
            const message = editingId ? 'Purchase order updated and inventory quantities adjusted.' : 'Purchase order saved and inventory quantities updated.';
            resetForm();
            await loadData();
            setSnack(message);
        } catch (requestError: any) {
            setError(requestError?.response?.data?.message || 'Unable to save this purchase order.');
        } finally {
            setSaving(false);
        }
    };

    const startEdit = (order: PurchaseOrder) => {
        setVendorId(order.vendorId && vendors.some((vendor) => vendor._id === order.vendorId) ? order.vendorId : null);
        setVendorName(order.vendorName);
        setVendorPhone(order.vendorPhone || '');
        setVehicleNumber(order.vehicleNumber);
        setVehicleRent(String(order.vehicleRent));
        // Orders saved before per-unit labour only stored the total; derive the rate so the total stays the same.
        const orderQuantity = order.items.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
        const orderLabourRate = order.labourRate || (orderQuantity ? Math.round(((order.labourCost || 0) / orderQuantity) * 100) / 100 : 0);
        setLabourCost(String(orderLabourRate));
        setOtherExpenses(String(order.otherExpenses || 0));
        setCommissionPercent(String(order.commissionPercent || 0));
        setPaymentStatus(order.paymentStatus || 'unpaid');
        setItems(order.items.map((item) => ({ product: products.find((product) => product.id === item.productId) || null, quantity: String(item.quantity) })));
        setEditingId(order._id);
        setError('');
        window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    // Only the status changes, so this still works after the order's stock has been sold.
    const togglePayment = async (order: PurchaseOrder) => {
        const paymentStatus = order.paymentStatus === 'paid' ? 'unpaid' : 'paid';
        if (!window.confirm(`Mark ${order.vendorName}'s order ${order.orderNumber} as ${paymentStatus}?`)) return;
        try {
            await api.patch(`/purchase-orders/${order._id}/payment-status`, { paymentStatus });
            setOrders((current) => current.map((entry) => (entry._id === order._id ? { ...entry, paymentStatus } : entry)));
            if (editingId === order._id) setPaymentStatus(paymentStatus);
            setSnack(`Order ${order.orderNumber} marked ${paymentStatus}.`);
        } catch (requestError: any) {
            setError(requestError?.response?.data?.message || 'Unable to update the payment status.');
        }
    };

    const handleDelete = async (order: PurchaseOrder) => {
        if (!window.confirm(`Delete purchase order ${order.orderNumber}? Its received quantities will be removed from inventory.`)) return;
        try {
            await api.delete(`/purchase-orders/${order._id}`);
            if (editingId === order._id) resetForm();
            await loadData();
            setSnack('Purchase order deleted and inventory quantities adjusted.');
        } catch (requestError: any) {
            setError(requestError?.response?.data?.message || 'Unable to delete this purchase order.');
        }
    };

    return (
        <Box>
            <Snackbar open={Boolean(snack)} autoHideDuration={3000} onClose={() => setSnack('')} anchorOrigin={{ vertical: 'top', horizontal: 'right' }}>
                <Alert onClose={() => setSnack('')} severity="success" sx={{ width: '100%' }}>{snack}</Alert>
            </Snackbar>

            <Box sx={{ mb: 4 }}>
                <Typography variant="h4" fontWeight={800}>Purchase Orders</Typography>
                <Typography variant="body2" color="text.secondary">Record vendor deliveries and add received quantities to inventory.</Typography>
            </Box>

            {error && <Alert severity="error" sx={{ mb: 3, borderRadius: 2 }} onClose={() => setError('')}>{error}</Alert>}

            <Card sx={{ borderRadius: 4, mb: 4 }}>
                <CardContent sx={{ p: { xs: 2, md: 3 } }}>
                    <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 3 }}>
                        <Truck size={22} />
                        <Typography variant="h6" fontWeight={800}>{editingId ? 'Edit Purchase Order' : 'Add Purchase Order'}</Typography>
                    </Stack>
                    <Grid container spacing={2}>
                        <Grid size={{ xs: 12, md: 4 }}>
                            <Autocomplete<Vendor, false, false, true>
                                freeSolo
                                options={vendors}
                                value={selectedVendor}
                                inputValue={vendorName}
                                filterOptions={vendorOptionFilter}
                                getOptionLabel={(option) => typeof option === 'string' ? option : option.name}
                                getOptionKey={(option) => typeof option === 'string' ? option : option._id}
                                isOptionEqualToValue={(option, value) => option._id === value._id}
                                onChange={(_, value) => {
                                    if (value && typeof value !== 'string') selectVendor(value);
                                    else if (!value) selectVendor(null);
                                }}
                                onInputChange={(_, value, reason) => {
                                    // Picking an option is handled by onChange.
                                    if (reason === 'reset' || reason === 'selectOption') return;
                                    setVendorName(value);
                                    // Typing over a picked vendor means a different (new) vendor.
                                    if (selectedVendor && value !== selectedVendor.name) {
                                        setVendorId(null);
                                        setVendorPhone('');
                                    }
                                }}
                                renderOption={({ key, ...optionProps }, option) => (
                                    <Box component="li" key={key} {...optionProps}>
                                        <Stack sx={{ minWidth: 0 }}>
                                            <Typography fontWeight={700} noWrap>{option.name}</Typography>
                                            <Typography variant="caption" color="text.secondary">{option.phoneNumber || 'No phone saved'}</Typography>
                                        </Stack>
                                    </Box>
                                )}
                                renderInput={(params) => (
                                    <TextField
                                        {...params}
                                        required
                                        label="Vendor Name"
                                        helperText={selectedVendor ? 'Existing vendor' : vendorName.trim() ? 'New vendor — enter their phone number' : 'Search by name or phone'}
                                    />
                                )}
                            />
                        </Grid>
                        <Grid size={{ xs: 12, md: 3 }}>
                            <TextField
                                fullWidth
                                required={!vendorId}
                                label="Vendor Phone"
                                value={vendorPhone}
                                onChange={(event) => setVendorPhone(event.target.value)}
                                disabled={phoneLocked}
                                error={Boolean(phoneOwner)}
                                helperText={phoneOwner ? `Already belongs to ${phoneOwner.name}` : phoneLocked ? 'Saved number of the selected vendor' : selectedVendor ? 'No number saved yet — add one' : 'Unique for each vendor'}
                            />
                        </Grid>
                        <Grid size={{ xs: 12, md: 3 }}><TextField fullWidth label="Gadi Number" value={vehicleNumber} onChange={(event) => setVehicleNumber(event.target.value)} /></Grid>
                        <Grid size={{ xs: 12, md: 2 }}><TextField select fullWidth label="Payment Status" value={paymentStatus} onChange={(event) => setPaymentStatus(event.target.value as 'paid' | 'unpaid')}><MenuItem value="paid">Paid</MenuItem><MenuItem value="unpaid">Unpaid</MenuItem></TextField></Grid>
                        <Grid size={{ xs: 6, md: 3 }}><TextField fullWidth label="Gadi Rent" type="number" slotProps={{ htmlInput: { min: 0, step: 'any' } }} value={vehicleRent} onChange={(event) => setVehicleRent(event.target.value)} /></Grid>
                        <Grid size={{ xs: 6, md: 3 }}><TextField fullWidth label="Labour Cost" type="number" slotProps={{ htmlInput: { min: 0, step: 'any' } }} value={labourCost} onChange={(event) => setLabourCost(event.target.value)} /></Grid>
                        <Grid size={{ xs: 6, md: 3 }}><TextField fullWidth label="Other Expenses" type="number" slotProps={{ htmlInput: { min: 0, step: 'any' } }} value={otherExpenses} onChange={(event) => setOtherExpenses(event.target.value)} /></Grid>
                        <Grid size={{ xs: 6, md: 3 }}>
                            <TextField
                                fullWidth
                                label="Commission %"
                                type="number"
                                helperText="Used as the vendor's rate on the commission sheet (max 20%)"
                                value={commissionPercent}
                                onChange={(event) => setCommissionPercent(event.target.value)}
                                error={toNumber(commissionPercent) < 0 || toNumber(commissionPercent) > 20}
                                slotProps={{
                                    input: { endAdornment: <InputAdornment position="end">%</InputAdornment> },
                                    htmlInput: { min: 0, max: 20, step: 'any' },
                                }}
                            />
                        </Grid>
                    </Grid>

                    <Divider sx={{ my: 3 }} />
                    <Stack spacing={2}>
                        {items.map((item, index) => (
                            <Grid container spacing={2} key={index} alignItems="center">
                                <Grid size={{ xs: 12, md: 7 }}><Autocomplete options={products} value={item.product} onChange={(_, product) => updateItem(index, { product })} getOptionLabel={(product) => `${product.name} (${product.sku})`} isOptionEqualToValue={(option, value) => option.id === value.id} renderInput={(params) => <TextField {...params} required label="Product Name" />} /></Grid>
                                <Grid size={{ xs: 10, md: 4 }}><TextField fullWidth required label="Qty" type="number" slotProps={{ htmlInput: { min: 0.0001, step: 'any' } }} value={item.quantity} onChange={(event) => updateItem(index, { quantity: event.target.value })} /></Grid>
                                <Grid size={{ xs: 2, md: 1 }} sx={{ textAlign: 'right' }}><IconButton color="error" aria-label="Remove product" onClick={() => setItems((current) => current.length === 1 ? current : current.filter((_, itemIndex) => itemIndex !== index))} disabled={items.length === 1}><Trash2 size={18} /></IconButton></Grid>
                            </Grid>
                        ))}
                    </Stack>

                    <Button sx={{ mt: 2 }} startIcon={<Plus size={18} />} onClick={() => setItems((current) => [...current, emptyItem()])}>Add Another Product</Button>
                    <Box sx={{ mt: 3, ml: 'auto', maxWidth: 360, p: 2, borderRadius: 3, bgcolor: 'action.hover' }}>
                        <Stack direction="row" justifyContent="space-between"><Typography color="text.secondary">Gadi Rent</Typography><Typography fontWeight={700}>{formatCurrency(toNumber(vehicleRent))}</Typography></Stack>
                        <Stack direction="row" justifyContent="space-between" sx={{ mt: 1 }}><Typography color="text.secondary">Labour Cost</Typography><Typography fontWeight={700}>{formatCurrency(labourTotal)}</Typography></Stack>
                        <Stack direction="row" justifyContent="space-between" sx={{ mt: 1 }}><Typography color="text.secondary">Other Expenses</Typography><Typography fontWeight={700}>{formatCurrency(toNumber(otherExpenses))}</Typography></Stack>
                        <Divider sx={{ my: 1.25 }} />
                        <Stack direction="row" justifyContent="space-between"><Typography fontWeight={800}>Grand Total</Typography><Typography fontWeight={900}>{formatCurrency(grandTotal)}</Typography></Stack>
                        <Stack direction="row" justifyContent="space-between" sx={{ mt: 1 }}><Typography color="text.secondary">Commission Rate</Typography><Typography fontWeight={700}>{toNumber(commissionPercent)}%</Typography></Stack>
                    </Box>
                    <Stack direction="row" spacing={1.5} sx={{ mt: 3 }}>
                        <Button variant="contained" size="large" sx={{ borderRadius: 2, fontWeight: 800 }} startIcon={<PackagePlus size={18} />} onClick={handleSave} disabled={saving || loading}>{saving ? 'Saving Purchase Order...' : editingId ? 'Update Purchase Order' : 'Save Purchase Order'}</Button>
                        {editingId && <Button size="large" startIcon={<X size={18} />} onClick={resetForm}>Cancel Edit</Button>}
                    </Stack>
                </CardContent>
            </Card>

            <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ xs: 'stretch', sm: 'center' }} spacing={2} sx={{ mb: 2 }}>
                <Typography variant="h6" fontWeight={800}>Recent Purchase Orders</Typography>
                <TextField
                    size="small"
                    placeholder="Search purchase orders..."
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                    slotProps={{ input: { startAdornment: <Search size={18} style={{ marginRight: 8 }} /> } }}
                    sx={{ width: { xs: '100%', sm: 340 } }}
                />
            </Stack>
            {loading ? <Box sx={{ minHeight: 160, display: 'grid', placeItems: 'center' }}><CircularProgress /></Box> : !orders.length ? <Card sx={{ borderRadius: 3 }}><CardContent sx={{ textAlign: 'center', py: 5 }}><ClipboardCheck size={36} style={{ opacity: 0.45 }} /><Typography fontWeight={800} sx={{ mt: 1 }}>No purchase orders yet</Typography><Typography variant="body2" color="text.secondary">Your vendor deliveries will appear here.</Typography></CardContent></Card> : (
                <TableContainer component={Paper} sx={{ borderRadius: 3 }}>
                    <Table size="small" sx={{ minWidth: 1000 }}>
                        <TableHead><TableRow sx={{ bgcolor: 'action.hover' }}><TableCell>Order / Vendor</TableCell><TableCell>Products</TableCell><TableCell>Gadi Rent</TableCell><TableCell>Labour</TableCell><TableCell>Other</TableCell><TableCell>Total Amount</TableCell><TableCell align="right">Commission</TableCell><TableCell>Payment</TableCell><TableCell align="right">Action</TableCell></TableRow></TableHead>
                        <TableBody>{filteredOrders.map((order) => <TableRow key={order._id} hover>
                            <TableCell><Typography fontWeight={800}>{order.vendorName}</Typography>{order.vendorPhone && <Typography variant="caption" color="text.secondary" display="block">{order.vendorPhone}</Typography>}<Typography variant="caption" color="text.secondary">{order.orderNumber} · Gadi: {order.vehicleNumber}</Typography></TableCell>
                            <TableCell><Typography variant="body2">{order.items.map((item) => `${item.productName} × ${item.quantity}`).join(', ')}</Typography><Typography variant="caption" color="text.secondary">{new Date(order.createdAt).toLocaleString()}</Typography></TableCell>
                            <TableCell>{formatCurrency(order.vehicleRent)}</TableCell>
                            <TableCell>{formatCurrency(order.labourCost || 0)}</TableCell>
                            <TableCell>{formatCurrency(order.otherExpenses || 0)}</TableCell>
                            <TableCell><Typography fontWeight={800}>{formatCurrency(order.grandTotal)}</Typography></TableCell>
                            <TableCell align="right"><Chip size="small" variant="outlined" color={order.commissionPercent ? 'primary' : 'default'} label={`${order.commissionPercent || 0}%`} /></TableCell>
                            <TableCell><Tooltip title={order.paymentStatus === 'paid' ? 'Click to mark unpaid' : 'Click to mark paid'}><Chip size="small" clickable onClick={() => togglePayment(order)} label={order.paymentStatus === 'paid' ? 'Paid' : 'Unpaid'} color={order.paymentStatus === 'paid' ? 'success' : 'warning'} /></Tooltip></TableCell>
                            <TableCell align="right"><IconButton aria-label="Edit purchase order" color="primary" onClick={() => startEdit(order)}><Pencil size={18} /></IconButton><IconButton aria-label="Delete purchase order" color="error" onClick={() => handleDelete(order)}><Trash2 size={18} /></IconButton></TableCell>
                        </TableRow>)}
                        {!filteredOrders.length && <TableRow><TableCell colSpan={9} align="center" sx={{ py: 5 }}><Typography color="text.secondary">No purchase orders match "{searchQuery.trim()}".</Typography></TableCell></TableRow>}
                        </TableBody>
                    </Table>
                </TableContainer>
            )}
        </Box>
    );
};

export default PurchaseOrdersPage;

