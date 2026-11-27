import React from 'react';
import {
    Alert,
    Autocomplete,
    Box,
    Button,
    CircularProgress,
    Dialog,
    DialogContent,
    DialogTitle,
    Divider,
    Grid,
    IconButton,
    Paper,
    Stack,
    TextField,
    Typography,
} from '@mui/material';
import { Plus, Save, Trash2, Truck, X } from 'lucide-react';
import api from '../../api/axios';
import { useAppCurrency } from '../../hooks/useAppCurrency';
import type { Product } from '../../features/inventory/inventorySlice';

export interface EditableOrder {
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
    items: Array<{ productId: string; productName: string; quantity: number }>;
    createdAt: string;
}

export interface EditableVendor {
    key: string;
    id?: string;
    name: string;
    phone: string;
    orders: EditableOrder[];
}

interface DraftItem {
    product: Product | null;
    quantity: string;
}

interface EditVendorDialogProps {
    vendor: EditableVendor | null;
    onClose: () => void;
    onSaved: (message: string) => Promise<void> | void;
}

const toNumber = (value: string) => Number(value) || 0;
const normalizePhone = (value: string) => value.trim().replace(/[\s\-().]/g, '');
const errorMessage = (error: unknown, fallback: string) =>
    (error as { response?: { data?: { message?: string } } })?.response?.data?.message || fallback;

const orderQuantity = (order: EditableOrder) => order.items.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
// Orders saved before per-unit labour only stored the total; derive the rate so the total is unchanged.
const labourRateOf = (order: EditableOrder) => {
    if (order.labourRate) return order.labourRate;
    const quantity = orderQuantity(order);
    return quantity ? (order.labourCost || 0) / quantity : 0;
};

const EditVendorDialog: React.FC<EditVendorDialogProps> = ({ vendor, onClose, onSaved }) => {
    const { formatCurrency } = useAppCurrency();
    const [products, setProducts] = React.useState<Product[]>([]);
    const [productsLoading, setProductsLoading] = React.useState(false);
    const [name, setName] = React.useState('');
    const [phone, setPhone] = React.useState('');
    const [drafts, setDrafts] = React.useState<Record<string, DraftItem[]>>({});
    const [savingKey, setSavingKey] = React.useState<string | null>(null);
    const [error, setError] = React.useState('');

    const vendorKey = vendor?.key;
    // Reset the form only when a different vendor is opened, not when the open vendor's data reloads.
    React.useEffect(() => {
        if (!vendor) return;
        setName(vendor.name);
        setPhone(vendor.phone);
        setDrafts({});
        setError('');
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [vendorKey]);

    React.useEffect(() => {
        if (!vendorKey || products.length) return;
        let active = true;
        setProductsLoading(true);
        api.get<Product[]>('/products')
            .then((response) => { if (active) setProducts(response.data); })
            .catch((requestError) => { if (active) setError(errorMessage(requestError, 'Unable to load products.')); })
            .finally(() => { if (active) setProductsLoading(false); });
        return () => { active = false; };
    }, [vendorKey, products.length]);

    const orderToDraft = React.useCallback((order: EditableOrder): DraftItem[] => order.items.map((item) => ({
        product: products.find((product) => product.id === item.productId) || null,
        quantity: String(item.quantity),
    })), [products]);

    if (!vendor) return null;

    const draftFor = (order: EditableOrder) => drafts[order._id] || orderToDraft(order);
    const setDraft = (orderId: string, items: DraftItem[]) => setDrafts((current) => ({ ...current, [orderId]: items }));
    const updateDraftItem = (order: EditableOrder, index: number, changes: Partial<DraftItem>) =>
        setDraft(order._id, draftFor(order).map((item, itemIndex) => itemIndex === index ? { ...item, ...changes } : item));

    const infoChanged = name.trim().replace(/\s+/g, ' ') !== vendor.name || normalizePhone(phone) !== normalizePhone(vendor.phone);

    const saveVendorInfo = async () => {
        if (!vendor.id) return;
        if (name.trim().length < 2) { setError('Vendor name must be at least 2 characters.'); return; }
        if (!normalizePhone(phone)) { setError('Phone number is required.'); return; }
        setSavingKey('vendor');
        setError('');
        try {
            await api.put(`/vendors/${vendor.id}`, { name: name.trim(), phoneNumber: phone.trim() });
            await onSaved('Vendor information updated.');
        } catch (requestError) {
            setError(errorMessage(requestError, 'Unable to update vendor information.'));
        } finally {
            setSavingKey(null);
        }
    };

    const saveOrder = async (order: EditableOrder) => {
        const items = draftFor(order);
        if (items.some((item) => !item.product || toNumber(item.quantity) <= 0)) {
            setError(`Select a product and enter a valid quantity for every row in ${order.orderNumber}.`);
            return;
        }
        setSavingKey(order._id);
        setError('');
        try {
            await api.put(`/purchase-orders/${order._id}`, {
                vendorId: order.vendorId || '',
                vendorName: order.vendorName,
                vendorPhone: order.vendorPhone || '',
                vehicleNumber: order.vehicleNumber || '',
                vehicleRent: Number(order.vehicleRent) || 0,
                labourRate: Math.round(labourRateOf(order) * 10000) / 10000,
                otherExpenses: Number(order.otherExpenses) || 0,
                commissionPercent: Number(order.commissionPercent) || 0,
                paymentStatus: order.paymentStatus || 'unpaid',
                items: items.map((item) => ({ productId: item.product!.id, quantity: toNumber(item.quantity) })),
            });
            setDrafts((current) => {
                const next = { ...current };
                delete next[order._id];
                return next;
            });
            await onSaved(`${order.orderNumber} updated and inventory quantities adjusted.`);
        } catch (requestError) {
            setError(errorMessage(requestError, `Unable to update ${order.orderNumber}.`));
        } finally {
            setSavingKey(null);
        }
    };

    return (
        <Dialog open onClose={onClose} fullWidth maxWidth="md">
            <DialogTitle sx={{ pr: 7 }}>
                <Typography variant="h5" fontWeight={900}>Edit Vendor</Typography>
                <Typography variant="body2" color="text.secondary">{vendor.name}</Typography>
                <IconButton onClick={onClose} aria-label="Close edit vendor" sx={{ position: 'absolute', right: 16, top: 16 }}><X size={20} /></IconButton>
            </DialogTitle>
            <DialogContent>
                {error && <Alert severity="error" sx={{ mb: 2, borderRadius: 2 }} onClose={() => setError('')}>{error}</Alert>}

                <Typography fontWeight={800} sx={{ mb: 1.5 }}>Vendor Information</Typography>
                {!vendor.id && <Alert severity="info" sx={{ mb: 2, borderRadius: 2 }}>This vendor was recorded before vendor profiles existed, so the name and phone can only be changed from Purchase Orders.</Alert>}
                <Grid container spacing={2} alignItems="flex-start">
                    <Grid size={{ xs: 12, sm: 5 }}><TextField fullWidth required label="Vendor Name" value={name} onChange={(event) => setName(event.target.value)} disabled={!vendor.id} /></Grid>
                    <Grid size={{ xs: 12, sm: 4 }}><TextField fullWidth required label="Vendor Phone" value={phone} onChange={(event) => setPhone(event.target.value)} disabled={!vendor.id} /></Grid>
                    <Grid size={{ xs: 12, sm: 3 }}>
                        <Button fullWidth variant="contained" size="large" startIcon={<Save size={18} />} onClick={saveVendorInfo} disabled={!vendor.id || !infoChanged || savingKey !== null} sx={{ height: 56, fontWeight: 800 }}>
                            {savingKey === 'vendor' ? 'Saving...' : 'Save'}
                        </Button>
                    </Grid>
                </Grid>

                <Divider sx={{ my: 3 }} />
                <Typography fontWeight={800} sx={{ mb: 1.5 }}>Purchase Orders</Typography>
                {productsLoading ? (
                    <Box sx={{ py: 4, display: 'grid', placeItems: 'center' }}><CircularProgress size={28} /></Box>
                ) : (
                    <Stack spacing={2}>
                        {vendor.orders.map((order) => {
                            const items = draftFor(order);
                            const dirty = Boolean(drafts[order._id]);
                            const quantity = items.reduce((sum, item) => sum + toNumber(item.quantity), 0);
                            const labourTotal = Math.round(labourRateOf(order) * quantity * 100) / 100;
                            const total = (Number(order.vehicleRent) || 0) + labourTotal + (Number(order.otherExpenses) || 0);
                            const chosenIds = new Set(items.map((item) => item.product?.id).filter(Boolean));

                            return (
                                <Paper key={order._id} variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
                                    <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={1} sx={{ mb: 2 }}>
                                        <Box>
                                            <Typography fontWeight={800}>{order.orderNumber}</Typography>
                                            <Typography variant="caption" color="text.secondary">{new Date(order.createdAt).toLocaleString()}</Typography>
                                        </Box>
                                        <Stack direction="row" spacing={0.75} alignItems="center" color="text.secondary"><Truck size={15} /><Typography variant="body2">{order.vehicleNumber || '—'}</Typography></Stack>
                                    </Stack>
                                    <Stack spacing={1.5}>
                                        {items.map((item, index) => (
                                            <Grid container spacing={1.5} key={index} alignItems="center">
                                                <Grid size={{ xs: 12, sm: 7 }}>
                                                    <Autocomplete
                                                        size="small"
                                                        options={products}
                                                        value={item.product}
                                                        onChange={(_, product) => updateDraftItem(order, index, { product })}
                                                        getOptionLabel={(product) => `${product.name} (${product.sku})`}
                                                        getOptionDisabled={(product) => chosenIds.has(product.id) && product.id !== item.product?.id}
                                                        isOptionEqualToValue={(option, value) => option.id === value.id}
                                                        renderInput={(params) => <TextField {...params} required label="Product Name" />}
                                                    />
                                                </Grid>
                                                <Grid size={{ xs: 10, sm: 4 }}>
                                                    <TextField size="small" fullWidth required label="Qty" type="number" slotProps={{ htmlInput: { min: 0.0001, step: 'any' } }} value={item.quantity} onChange={(event) => updateDraftItem(order, index, { quantity: event.target.value })} />
                                                </Grid>
                                                <Grid size={{ xs: 2, sm: 1 }} sx={{ textAlign: 'right' }}>
                                                    <IconButton color="error" aria-label="Remove product" disabled={items.length === 1} onClick={() => setDraft(order._id, items.filter((_, itemIndex) => itemIndex !== index))}><Trash2 size={18} /></IconButton>
                                                </Grid>
                                            </Grid>
                                        ))}
                                    </Stack>
                                    <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ xs: 'stretch', sm: 'center' }} spacing={1.5} sx={{ mt: 1.5 }}>
                                        <Button size="small" startIcon={<Plus size={16} />} onClick={() => setDraft(order._id, [...items, { product: null, quantity: '' }])} sx={{ alignSelf: 'flex-start' }}>Add Product</Button>
                                        <Stack direction="row" spacing={2} alignItems="center" justifyContent="flex-end">
                                            <Typography variant="body2" color="text.secondary">Labour {formatCurrency(labourTotal)} · Total <b>{formatCurrency(total)}</b></Typography>
                                            {dirty && <Button size="small" onClick={() => setDrafts((current) => { const next = { ...current }; delete next[order._id]; return next; })} disabled={savingKey !== null}>Reset</Button>}
                                            <Button size="small" variant="contained" startIcon={<Save size={16} />} onClick={() => saveOrder(order)} disabled={!dirty || savingKey !== null}>
                                                {savingKey === order._id ? 'Saving...' : 'Save Order'}
                                            </Button>
                                        </Stack>
                                    </Stack>
                                </Paper>
                            );
                        })}
                    </Stack>
                )}
            </DialogContent>
        </Dialog>
    );
};

export default EditVendorDialog;
