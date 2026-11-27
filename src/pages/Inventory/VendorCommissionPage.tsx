import React from 'react';
import {
    Alert,
    Badge,
    Box,
    Button,
    Card,
    CardContent,
    Chip,
    CircularProgress,
    Dialog,
    DialogActions,
    DialogContent,
    DialogTitle,
    Divider,
    Grid,
    IconButton,
    InputAdornment,
    ListItemIcon,
    ListItemText,
    Menu,
    MenuItem,
    Paper,
    Snackbar,
    Stack,
    Tab,
    Table,
    TableBody,
    TableCell,
    TableContainer,
    TableHead,
    TableRow,
    Tabs,
    TextField,
    Tooltip,
    Typography,
    useTheme,
} from '@mui/material';
import {
    BadgeCheck,
    ChevronLeft,
    ChevronRight,
    Download,
    FileText,
    MoreVertical,
    Pencil,
    Percent,
    Printer,
    ReceiptText,
    RefreshCw,
    Save,
    Search,
    Share2,
    Store,
    Truck,
    WalletCards,
    X,
} from 'lucide-react';
import { useSelector } from 'react-redux';
import api from '../../api/axios';
import type { RootState } from '../../store';
import { useAppCurrency } from '../../hooks/useAppCurrency';
import { downloadBlob } from '../../utils/documentPdf';
import { printHtmlDocument, shareDocument } from '../../utils/documentShare';
import {
    ANONYMOUS_CUSTOMER,
    buildDetailReport,
    buildSummaryReport,
    buildVendorInvoice,
    deductionRows,
    displayTime,
    formatPercent,
    invoiceNumber,
    netPayableOf,
    paymentLabel,
    paymentStatusLabel,
    percentOfAmount,
    rateOf,
    type CommissionRow,
    type DayOrderExpenses,
    type DocumentBundle,
    type PaymentStatus,
    type SaleLine,
    type VendorExpenses,
    type VendorGroup,
} from './vendorCommissionDocuments';

interface CommissionSheet {
    date: string;
    rows: CommissionRow[];
    sales: SaleLine[];
    expenses: VendorExpenses[];
    totals: {
        broughtQuantity: number;
        soldQuantity: number;
        salesValue: number;
        totalAmount: number;
        commission: number;
        vehicleRent: number;
        labourCost: number;
        otherExpenses: number;
        totalExpenses: number;
        vendors: number;
    };
}

const toInputDate = (value: Date) => {
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, '0');
    const day = String(value.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
};

const shiftDate = (value: string, days: number) => {
    const date = new Date(`${value}T00:00:00`);
    date.setDate(date.getDate() + days);
    return toInputDate(date);
};

const rowKey = (row: CommissionRow) => `${row.vendorId}::${row.productId}`;
const roundMoney = (value: number) => Math.round(value * 100) / 100;
const formatQuantity = (value: number) => Number(value.toFixed(2)).toLocaleString();
// Form values are kept as typed text so a field can be cleared while editing.
interface ExpenseDraft {
    orderId: string;
    orderNumber: string;
    vehicleNumber: string;
    vehicleRent: string;
    labourCost: string;
    otherExpenses: string;
}
const toDraft = (order: DayOrderExpenses): ExpenseDraft => ({
    orderId: order.orderId,
    orderNumber: order.orderNumber,
    vehicleNumber: order.vehicleNumber === 'Quick Grid' ? '' : order.vehicleNumber,
    vehicleRent: String(order.vehicleRent || 0),
    labourCost: String(order.labourCost || 0),
    otherExpenses: String(order.otherExpenses || 0),
});
const draftNumber = (value: string) => Number(value) || 0;

const paymentChipColor = (status: PaymentStatus) => (status === 'paid' ? 'success' : status === 'partial' ? 'info' : 'warning');

const VendorCommissionPage: React.FC = () => {
    const { formatCurrency } = useAppCurrency();
    const invoiceBanner = useSelector((state: RootState) => state.settings.app.invoiceBanner);
    const [date, setDate] = React.useState(() => toInputDate(new Date()));
    const [sheet, setSheet] = React.useState<CommissionSheet | null>(null);
    const [loading, setLoading] = React.useState(true);
    const [error, setError] = React.useState('');
    const [searchQuery, setSearchQuery] = React.useState('');
    const [savingKey, setSavingKey] = React.useState('');
    const [payingKey, setPayingKey] = React.useState('');
    // The vendor whose day is open in the editor, and the values being typed into it.
    const [editVendorId, setEditVendorId] = React.useState('');
    const [editOrders, setEditOrders] = React.useState<ExpenseDraft[]>([]);
    const [editCommission, setEditCommission] = React.useState('');
    const [editSaving, setEditSaving] = React.useState(false);
    const [editError, setEditError] = React.useState('');
    const [toast, setToast] = React.useState('');
    const [invoiceVendorId, setInvoiceVendorId] = React.useState('');
    const [reportTab, setReportTab] = React.useState<'' | 'summary' | 'detail'>('');
    // Which vendor the open report covers; '' means the whole sheet.
    const [reportVendorId, setReportVendorId] = React.useState('');
    // The row's ⋮ menu: which vendor it was opened for and where to anchor it.
    const [actionMenu, setActionMenu] = React.useState<{ anchor: HTMLElement; vendorId: string } | null>(null);
    const [sharingKey, setSharingKey] = React.useState('');
    const theme = useTheme();

    // The cost and rate cells open the editor, but only when there is a purchase order behind them.
    const editableCellSx = (group: VendorGroup) => (group.orderCount
        ? { cursor: 'pointer', '&:hover': { bgcolor: 'action.selected' } }
        : undefined);

    // Expenses come off the vendor's amount, so they read as deductions on the sheet.
    const expenseText = (value: number) => (value ? `- ${formatCurrency(value)}` : formatCurrency(0));

    const loadSheet = React.useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const response = await api.get<CommissionSheet>('/vendor-commissions', { params: { date } });
            setSheet(response.data);
        } catch (requestError: unknown) {
            const message = (requestError as { response?: { data?: { message?: string } } })?.response?.data?.message;
            setError(message || 'Unable to load the vendor commission sheet right now.');
            setSheet(null);
        } finally {
            setLoading(false);
        }
    }, [date]);

    React.useEffect(() => {
        loadSheet();
    }, [loadSheet]);

    // Re-reads the sheet without swapping the table for a spinner, for after an edit.
    const refreshSheet = React.useCallback(async () => {
        const response = await api.get<CommissionSheet>('/vendor-commissions', { params: { date } });
        setSheet(response.data);
    }, [date]);

    const rows = React.useMemo(() => sheet?.rows ?? [], [sheet]);
    const filteredRows = React.useMemo(() => {
        const query = searchQuery.trim().toLocaleLowerCase();
        if (!query) return rows;
        return rows.filter((row) =>
            row.vendorName.toLocaleLowerCase().includes(query)
            || row.productName.toLocaleLowerCase().includes(query)
            || row.vendorPhone.toLocaleLowerCase().includes(query));
    }, [rows, searchQuery]);

    const expensesByVendor = React.useMemo(
        () => new Map((sheet?.expenses ?? []).map((entry) => [entry.vendorId, entry])),
        [sheet],
    );

    // Every vegetable of a vendor sells at its own price, so the vendor's sales figure is the
    // sum of their lines — but the gadi's costs are not: they are booked once for the delivery
    // and come off that sum in one go, while the commission is charged on the full sales. Taking them
    // from the vendor's purchase orders rather than off the rows keeps a searched sheet honest
    // too: hiding half the vegetables does not make the gadi any cheaper.
    const vendorGroups = React.useMemo<VendorGroup[]>(() => {
        const salesByVendor = new Map<string, SaleLine[]>();
        (sheet?.sales ?? []).forEach((sale) => {
            const bucket = salesByVendor.get(sale.vendorId);
            if (bucket) bucket.push(sale);
            else salesByVendor.set(sale.vendorId, [sale]);
        });

        const groups = new Map<string, VendorGroup>();
        filteredRows.forEach((row) => {
            const booked = expensesByVendor.get(row.vendorId);
            const group = groups.get(row.vendorId) || {
                vendorId: row.vendorId,
                vendorName: row.vendorName,
                vendorPhone: row.vendorPhone,
                rows: [],
                sales: [],
                broughtQuantity: 0,
                soldQuantity: 0,
                salesValue: 0,
                totalAmount: 0,
                commission: 0,
                // What the gadi cost, whole and undivided.
                vehicleRent: booked?.vehicleRent ?? 0,
                labourCost: booked?.labourCost ?? 0,
                otherExpenses: booked?.otherExpenses ?? 0,
                totalExpenses: booked?.totalExpenses ?? 0,
                // The rate the vendor's purchase order set for the day.
                commissionPercent: booked?.commissionPercent ?? row.commissionPercent,
                vehicleNumber: booked?.vehicleNumber ?? '',
                paymentStatus: booked?.paymentStatus ?? 'unpaid',
                orderCount: booked?.orderCount ?? 0,
            };
            group.rows.push(row);
            group.broughtQuantity += row.broughtQuantity;
            group.soldQuantity += row.soldQuantity;
            group.salesValue += row.salesValue;
            groups.set(row.vendorId, group);
        });

        // Sales follow the same search filter as the rows, so a filtered sheet and its
        // documents always describe the same set of vegetables.
        groups.forEach((group) => {
            const visibleProducts = new Set(group.rows.map((row) => row.productId));
            group.sales = (salesByVendor.get(group.vendorId) ?? []).filter((sale) => visibleProducts.has(sale.productId));
            group.totalAmount = roundMoney(group.salesValue - group.totalExpenses);
            // Commission is worked out on the sales value, before the gadi's costs come off.
            group.commission = roundMoney((group.salesValue * group.commissionPercent) / 100);
        });

        return Array.from(groups.values());
    }, [expensesByVendor, filteredRows, sheet]);

    const vendorTotals = React.useMemo(
        () => new Map(vendorGroups.map((group) => [group.vendorId, group])),
        [vendorGroups],
    );

    // Totals follow what is on screen, so a search narrows them to the rows it left behind.
    const liveTotals = React.useMemo(() => vendorGroups.reduce((acc, group) => ({
        salesValue: acc.salesValue + group.salesValue,
        totalAmount: acc.totalAmount + group.totalAmount,
        commission: acc.commission + group.commission,
        vehicleRent: acc.vehicleRent + group.vehicleRent,
        labourCost: acc.labourCost + group.labourCost,
        otherExpenses: acc.otherExpenses + group.otherExpenses,
        totalExpenses: acc.totalExpenses + group.totalExpenses,
    }), { salesValue: 0, totalAmount: 0, commission: 0, vehicleRent: 0, labourCost: 0, otherExpenses: 0, totalExpenses: 0 }), [vendorGroups]);

    // A vendor picked for a document can disappear when the sheet date or the search changes;
    // drop the selection instead of leaving an empty report behind.
    React.useEffect(() => {
        if (invoiceVendorId && !vendorTotals.has(invoiceVendorId)) setInvoiceVendorId('');
        if (reportVendorId && !vendorTotals.has(reportVendorId)) setReportVendorId('');
    }, [invoiceVendorId, reportVendorId, vendorTotals]);

    // The figures are worked out from the day's orders and sales rather than typed, so saving
    // signs the gadi off: it records what each vegetable on it sold for at that moment, and the
    // vendor goes back to needing a save as soon as a later sale moves any of those numbers.
    // The record stays per vegetable because that is the shape the reports read it back in.
    const saveVendor = async (group: VendorGroup) => {
        setSavingKey(group.vendorId);
        setError('');
        try {
            const saved = await Promise.all(group.rows.map((row) => api.post<{ updatedByName?: string }>('/vendor-commissions', {
                date,
                vendorId: row.vendorId,
                productId: row.productId,
                // A vegetable line is worth what it sold for; the gadi's expenses and the
                // commission on them are settled once against the vendor's total instead.
                totalAmount: row.salesValue,
                commissionPercent: row.commissionPercent,
                commission: 0,
            })));
            const updatedByName = saved.find((response) => response.data?.updatedByName)?.data.updatedByName || '';
            const signedOff = new Set(group.rows.map((row) => rowKey(row)));
            setSheet((current) => current && {
                ...current,
                rows: current.rows.map((entry) => (signedOff.has(rowKey(entry))
                    ? {
                        ...entry,
                        isSaved: true,
                        isUpToDate: true,
                        updatedByName: updatedByName || entry.updatedByName,
                    }
                    : entry)),
            });
            setToast(`Saved ${group.vendorName} — ${group.rows.length} ${group.rows.length === 1 ? 'vegetable' : 'vegetables'}`);
        } catch (requestError: unknown) {
            const message = (requestError as { response?: { data?: { message?: string } } })?.response?.data?.message;
            setError(message || 'Unable to save this vendor commission.');
        } finally {
            setSavingKey('');
        }
    };

    const openEditor = (group: VendorGroup) => {
        const booked = sheet?.expenses.find((entry) => entry.vendorId === group.vendorId);
        if (!booked?.orders?.length) return;
        setEditOrders(booked.orders.map(toDraft));
        setEditCommission(String(group.commissionPercent || 0));
        setEditError('');
        setEditVendorId(group.vendorId);
    };

    const updateEditOrder = (orderId: string, changes: Partial<ExpenseDraft>) =>
        setEditOrders((current) => current.map((order) => (order.orderId === orderId ? { ...order, ...changes } : order)));

    const saveEditor = async () => {
        const rate = Number(editCommission);
        if (!Number.isFinite(rate) || rate < 0 || rate > 20) { setEditError('Commission must be between 0 and 20 percent.'); return; }
        if (editOrders.some((order) => [order.vehicleRent, order.labourCost, order.otherExpenses].some((value) => draftNumber(value) < 0))) {
            setEditError('Gadi rent, labour and other expenses cannot be negative.');
            return;
        }
        setEditSaving(true);
        setEditError('');
        try {
            await api.patch('/vendor-commissions/expenses', {
                date: sheet?.date || date,
                vendorId: editVendorId,
                commissionPercent: rate,
                orders: editOrders.map((order) => ({
                    orderId: order.orderId,
                    vehicleNumber: order.vehicleNumber,
                    vehicleRent: draftNumber(order.vehicleRent),
                    labourCost: draftNumber(order.labourCost),
                    otherExpenses: draftNumber(order.otherExpenses),
                })),
            });
            await refreshSheet();
            setToast(`${editGroup?.vendorName || 'Vendor'} updated`);
            setEditVendorId('');
        } catch (requestError: unknown) {
            const message = (requestError as { response?: { data?: { message?: string } } })?.response?.data?.message;
            setEditError(message || 'Unable to save these changes.');
        } finally {
            setEditSaving(false);
        }
    };

    // Paying the vendor settles the day's purchase orders; only their status changes, never stock.
    const setVendorPayment = async (group: VendorGroup, paymentStatus: 'paid' | 'unpaid') => {
        const day = new Date(`${sheet?.date || date}T00:00:00`).toLocaleDateString();
        const question = paymentStatus === 'paid'
            ? `Mark ${group.vendorName} as paid ${formatCurrency(netPayableOf(group))} for ${day}?`
            : `Mark ${group.vendorName} as unpaid again for ${day}?`;
        if (!window.confirm(question)) return;

        setPayingKey(group.vendorId);
        setError('');
        try {
            await api.patch('/vendor-commissions/payment-status', { date: sheet?.date || date, vendorId: group.vendorId, paymentStatus });
            setSheet((current) => current && {
                ...current,
                expenses: current.expenses.map((entry) => (entry.vendorId === group.vendorId ? { ...entry, paymentStatus } : entry)),
            });
            setToast(`${group.vendorName} marked ${paymentStatus === 'paid' ? 'paid' : 'unpaid'}`);
        } catch (requestError: unknown) {
            const message = (requestError as { response?: { data?: { message?: string } } })?.response?.data?.message;
            setError(message || 'Unable to update the payment status.');
        } finally {
            setPayingKey('');
        }
    };

    const documentContext = {
        sheetDate: sheet?.date || date,
        money: formatCurrency,
        accentHex: theme.palette.primary.main,
        banner: invoiceBanner,
    };

    const invoiceGroup = vendorGroups.find((group) => group.vendorId === invoiceVendorId) || null;

    const menuGroup = actionMenu ? vendorGroups.find((group) => group.vendorId === actionMenu.vendorId) || null : null;
    const menuSaved = Boolean(menuGroup?.rows.every((row) => row.isSaved));
    const menuUpToDate = Boolean(menuGroup?.rows.every((row) => row.isUpToDate));

    // Live preview for the editor: the same sum the sheet does, run on the typed values.
    const editGroup = vendorGroups.find((group) => group.vendorId === editVendorId) || null;
    const editPreview = React.useMemo(() => {
        const salesValue = editGroup?.salesValue ?? 0;
        const expenses = editOrders.reduce((sum, order) => sum + draftNumber(order.vehicleRent) + draftNumber(order.labourCost) + draftNumber(order.otherExpenses), 0);
        const commission = roundMoney((salesValue * draftNumber(editCommission)) / 100);
        return { salesValue, expenses, commission, net: roundMoney(salesValue - expenses - commission) };
    }, [editCommission, editGroup, editOrders]);
    const invoiceBundle = invoiceGroup ? buildVendorInvoice(invoiceGroup, documentContext) : null;

    // A report is scoped to one vendor unless the selector is switched back to the whole sheet.
    const reportGroups = reportVendorId
        ? vendorGroups.filter((group) => group.vendorId === reportVendorId)
        : vendorGroups;
    const reportScopeName = reportVendorId
        ? reportGroups[0]?.vendorName || 'Vendor'
        : 'All vendors';
    const reportTotals = reportGroups.reduce((acc, group) => ({
        soldQuantity: acc.soldQuantity + group.soldQuantity,
        salesValue: acc.salesValue + group.salesValue,
        totalAmount: acc.totalAmount + group.totalAmount,
        commission: acc.commission + group.commission,
        totalExpenses: acc.totalExpenses + group.totalExpenses,
    }), { soldQuantity: 0, salesValue: 0, totalAmount: 0, commission: 0, totalExpenses: 0 });

    const reportBundle: DocumentBundle | null = !reportTab
        ? null
        : reportTab === 'summary'
            ? buildSummaryReport(reportGroups, documentContext)
            : buildDetailReport(reportGroups, documentContext);

    const openReport = (vendorId: string, tab: 'summary' | 'detail') => {
        setReportVendorId(vendorId);
        setReportTab(tab);
        setActionMenu(null);
    };

    const handleDownloadPdf = (bundle: DocumentBundle) => {
        downloadBlob(bundle.buildPdf(), bundle.fileName);
        setToast(`Saved ${bundle.fileName}`);
    };

    const handlePrint = (bundle: DocumentBundle) => {
        if (!printHtmlDocument(bundle.html)) {
            setError('Allow pop-ups for this site to print the document.');
        }
    };

    const handleShare = async (bundle: DocumentBundle) => {
        setSharingKey(bundle.fileName);
        const outcome = await shareDocument({
            title: bundle.title,
            text: bundle.shareText,
            file: { blob: bundle.buildPdf(), name: bundle.fileName },
        });
        setSharingKey('');
        if (outcome === 'shared') setToast('Shared as PDF.');
        else if (outcome === 'copied') setToast('Sharing is unavailable here — details copied to the clipboard.');
        else if (outcome === 'failed') setError('Could not share this document.');
    };

    const documentActions = (bundle: DocumentBundle) => (
        <>
            <Button
                variant="contained"
                startIcon={<Download size={16} />}
                onClick={() => handleDownloadPdf(bundle)}
            >
                Download PDF
            </Button>
            <Button
                variant="outlined"
                startIcon={<Printer size={16} />}
                onClick={() => handlePrint(bundle)}
            >
                Print
            </Button>
            <Button
                variant="outlined"
                disabled={sharingKey === bundle.fileName}
                startIcon={sharingKey === bundle.fileName ? <CircularProgress size={14} /> : <Share2 size={16} />}
                onClick={() => handleShare(bundle)}
            >
                Share
            </Button>
        </>
    );

    return (
        <Box>
            <Box sx={{ mb: 3 }}>
                <Typography variant="h4" fontWeight={800}>Vendor Commission</Typography>
                <Typography variant="body2" color="text.secondary">
                    Day-wise sheet of every vendor, the vegetables they brought, what sold and what is left — with your own total and commission.
                </Typography>
            </Box>

            {error && (
                <Alert severity="error" sx={{ mb: 3, borderRadius: 2 }} onClose={() => setError('')} action={<Button color="inherit" onClick={loadSheet}>Retry</Button>}>
                    {error}
                </Alert>
            )}

            <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ mb: 3 }}>
                <Card sx={{ flex: 1, borderRadius: 3 }}>
                    <CardContent>
                        <Stack direction="row" alignItems="center" spacing={1.5}>
                            <Store color="#0ea5a5" />
                            <Box><Typography variant="body2" color="text.secondary">Vendors On Sheet</Typography><Typography variant="h5" fontWeight={900}>{sheet?.totals.vendors ?? 0}</Typography></Box>
                        </Stack>
                    </CardContent>
                </Card>
                <Card sx={{ flex: 1, borderRadius: 3 }}>
                    <CardContent>
                        <Stack direction="row" alignItems="center" spacing={1.5}>
                            <WalletCards color="#0ea5a5" />
                            <Box>
                                <Typography variant="body2" color="text.secondary">Total Amount</Typography>
                                <Typography variant="h5" fontWeight={900}>{formatCurrency(liveTotals.totalAmount)}</Typography>
                                <Typography variant="caption" color="text.secondary">{formatCurrency(liveTotals.salesValue)} sales less expenses</Typography>
                            </Box>
                        </Stack>
                    </CardContent>
                </Card>
                <Card sx={{ flex: 1, borderRadius: 3 }}>
                    <CardContent>
                        <Stack direction="row" alignItems="center" spacing={1.5}>
                            <Percent color="#0ea5a5" />
                            <Box>
                                <Typography variant="body2" color="text.secondary">Total Commission</Typography>
                                <Typography variant="h5" fontWeight={900}>{formatCurrency(liveTotals.commission)}</Typography>
                                <Typography variant="caption" color="text.secondary">{formatPercent(percentOfAmount(liveTotals.commission, liveTotals.salesValue))} of sales value</Typography>
                            </Box>
                        </Stack>
                    </CardContent>
                </Card>
                <Card sx={{ flex: 1, borderRadius: 3 }}>
                    <CardContent>
                        <Stack direction="row" alignItems="center" spacing={1.5}>
                            <Truck color="#0ea5a5" />
                            <Box>
                                <Typography variant="body2" color="text.secondary">Expenses</Typography>
                                <Typography variant="h5" fontWeight={900}>{formatCurrency(liveTotals.totalExpenses)}</Typography>
                                <Typography variant="caption" color="text.secondary">
                                    Gadi {formatCurrency(liveTotals.vehicleRent)} · Labour {formatCurrency(liveTotals.labourCost)} · Other {formatCurrency(liveTotals.otherExpenses)}
                                </Typography>
                            </Box>
                        </Stack>
                    </CardContent>
                </Card>
                <Card sx={{ flex: 1, borderRadius: 3 }}>
                    <CardContent>
                        <Stack direction="row" alignItems="center" spacing={1.5}>
                            <WalletCards color="#0ea5a5" />
                            <Box>
                                <Typography variant="body2" color="text.secondary">Net Payable To Vendors</Typography>
                                <Typography variant="h5" fontWeight={900}>{formatCurrency(netPayableOf(liveTotals))}</Typography>
                                <Typography variant="caption" color="text.secondary">After expenses and commission</Typography>
                            </Box>
                        </Stack>
                    </CardContent>
                </Card>
            </Stack>

            <Stack direction={{ xs: 'column', lg: 'row' }} justifyContent="space-between" alignItems={{ xs: 'stretch', lg: 'center' }} spacing={2} sx={{ mb: 2 }}>
                <Stack direction="row" spacing={1} alignItems="center">
                    <Tooltip title="Previous day"><IconButton onClick={() => setDate((current) => shiftDate(current, -1))}><ChevronLeft size={18} /></IconButton></Tooltip>
                    <TextField
                        type="date"
                        size="small"
                        label="Sheet date"
                        value={date}
                        onChange={(event) => setDate(event.target.value || toInputDate(new Date()))}
                        slotProps={{ inputLabel: { shrink: true } }}
                        sx={{ width: 190 }}
                    />
                    <Tooltip title="Next day"><IconButton onClick={() => setDate((current) => shiftDate(current, 1))}><ChevronRight size={18} /></IconButton></Tooltip>
                    <Button size="small" onClick={() => setDate(toInputDate(new Date()))}>Today</Button>
                    <Tooltip title="Refresh"><IconButton onClick={loadSheet}><RefreshCw size={18} /></IconButton></Tooltip>
                </Stack>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ xs: 'stretch', sm: 'center' }}>
                    <TextField
                        size="small"
                        placeholder="Search vendor or vegetable..."
                        value={searchQuery}
                        onChange={(event) => setSearchQuery(event.target.value)}
                        slotProps={{ input: { startAdornment: <Search size={18} style={{ marginRight: 8 }} /> } }}
                        sx={{ width: { xs: '100%', lg: 300 } }}
                    />
                    <Tooltip title="Report covering every vendor on this sheet">
                        <span>
                            <Button
                                size="small"
                                variant="outlined"
                                disabled={!filteredRows.length}
                                startIcon={<FileText size={16} />}
                                onClick={() => openReport('', 'summary')}
                            >
                                All Vendors
                            </Button>
                        </span>
                    </Tooltip>
                </Stack>
            </Stack>

            {loading ? (
                <Box sx={{ minHeight: 220, display: 'grid', placeItems: 'center' }}><CircularProgress /></Box>
            ) : !rows.length ? (
                <Card sx={{ borderRadius: 3 }}>
                    <CardContent sx={{ textAlign: 'center', py: 6 }}>
                        <Percent size={40} style={{ opacity: 0.4 }} />
                        <Typography fontWeight={800} sx={{ mt: 1 }}>Nothing on this date</Typography>
                        <Typography variant="body2" color="text.secondary">No vendor brought or sold vegetables on {new Date(`${date}T00:00:00`).toLocaleDateString()}.</Typography>
                    </CardContent>
                </Card>
            ) : (
                <TableContainer component={Paper} sx={{ borderRadius: 3 }}>
                    <Table sx={{ minWidth: 1100 }}>
                        <TableHead>
                            <TableRow sx={{ bgcolor: 'action.hover' }}>
                                <TableCell>Vendor</TableCell>
                                <TableCell>Vegetable</TableCell>
                                <TableCell align="right">Brought</TableCell>
                                <TableCell align="right">Sold</TableCell>
                                <TableCell align="right">Remaining</TableCell>
                                <TableCell align="right">Sales Value</TableCell>
                                <TableCell align="right">Gadi Rent</TableCell>
                                <TableCell align="right">Labour</TableCell>
                                <TableCell align="right">Other Expense</TableCell>
                                <TableCell align="right">Commission %</TableCell>
                                <TableCell align="right">Net</TableCell>
                                <TableCell align="center">Actions</TableCell>
                            </TableRow>
                        </TableHead>
                        <TableBody>
                            {/* A gadi is one delivery: its costs, its rate and its commission belong to the
                                whole load, so the sheet gives each vendor a single line and leaves the
                                vegetable-by-vegetable breakdown to the invoice and the reports. */}
                            {vendorGroups.map((group) => {
                                const remaining = group.broughtQuantity - group.soldQuantity;
                                // The gadi is signed off as a whole, so it only reads as settled once
                                // every vegetable that came on it has been recorded.
                                const isSaved = group.rows.every((row) => row.isSaved);
                                const isUpToDate = group.rows.every((row) => row.isUpToDate);
                                const signedBy = group.rows.find((row) => row.updatedByName)?.updatedByName || '';
                                return (
                                    <TableRow key={group.vendorId} hover>
                                        <TableCell>
                                            <Typography fontWeight={800}>{group.vendorName}</Typography>
                                            {group.vendorPhone && <Typography variant="caption" color="text.secondary" display="block">{group.vendorPhone}</Typography>}
                                            {group.orderCount > 0 && (
                                                <Chip size="small" sx={{ mt: 0.5, fontWeight: 700 }} color={paymentChipColor(group.paymentStatus)} label={paymentStatusLabel(group.paymentStatus)} />
                                            )}
                                        </TableCell>
                                        <TableCell>
                                            <Typography variant="body2" fontWeight={700}>
                                                {group.rows.length} {group.rows.length === 1 ? 'vegetable' : 'vegetables'}
                                            </Typography>
                                            <Typography variant="caption" color="text.secondary">
                                                {group.rows.map((row) => row.productName).join(' · ')}
                                            </Typography>
                                        </TableCell>
                                        <TableCell align="right">{formatQuantity(group.broughtQuantity)}</TableCell>
                                        <TableCell align="right">{formatQuantity(group.soldQuantity)}</TableCell>
                                        <TableCell align="right">
                                            <Chip
                                                size="small"
                                                variant="outlined"
                                                color={remaining > 0 ? 'primary' : remaining < 0 ? 'warning' : 'default'}
                                                label={formatQuantity(remaining)}
                                            />
                                        </TableCell>
                                        <TableCell align="right"><Typography fontWeight={800}>{formatCurrency(group.salesValue)}</Typography></TableCell>
                                        <TableCell align="right" sx={editableCellSx(group)} onClick={() => openEditor(group)}>{expenseText(group.vehicleRent)}</TableCell>
                                        <TableCell align="right" sx={editableCellSx(group)} onClick={() => openEditor(group)}>{expenseText(group.labourCost)}</TableCell>
                                        <TableCell align="right" sx={editableCellSx(group)} onClick={() => openEditor(group)}>{expenseText(group.otherExpenses)}</TableCell>
                                        <TableCell align="right" sx={editableCellSx(group)} onClick={() => openEditor(group)}>
                                            <Typography fontWeight={800}>{formatPercent(group.commissionPercent)}</Typography>
                                            <Typography variant="caption" color="text.secondary" display="block">{formatCurrency(group.commission)} commission</Typography>
                                        </TableCell>
                                        <TableCell align="right">
                                            <Typography fontWeight={900} color="primary.main">{formatCurrency(netPayableOf(group))}</Typography>
                                            {isSaved && signedBy && (
                                                <Typography variant="caption" color="text.secondary">by {signedBy}</Typography>
                                            )}
                                        </TableCell>
                                        <TableCell align="center">
                                            {/* A dot means the gadi still needs saving (or re-saving after the day moved). */}
                                            <Tooltip title={isUpToDate ? 'Actions' : 'Actions — not saved yet'}>
                                                <IconButton
                                                    aria-label={`Actions for ${group.vendorName}`}
                                                    onClick={(event) => setActionMenu({ anchor: event.currentTarget, vendorId: group.vendorId })}
                                                >
                                                    {savingKey === group.vendorId || payingKey === group.vendorId
                                                        ? <CircularProgress size={18} />
                                                        : <Badge color="warning" variant="dot" invisible={isUpToDate}><MoreVertical size={20} /></Badge>}
                                                </IconButton>
                                            </Tooltip>
                                        </TableCell>
                                    </TableRow>
                                );
                            })}
                            {!filteredRows.length && (
                                <TableRow><TableCell colSpan={12} align="center" sx={{ py: 6 }}><Typography color="text.secondary">No vendor matches “{searchQuery.trim()}”.</Typography></TableCell></TableRow>
                            )}
                            {Boolean(filteredRows.length) && (
                                <>
                                    <TableRow sx={{ bgcolor: 'action.hover' }}>
                                        <TableCell colSpan={5}><Typography fontWeight={900}>Day Total</Typography></TableCell>
                                        <TableCell align="right"><Typography fontWeight={900}>{formatCurrency(liveTotals.salesValue)}</Typography></TableCell>
                                        <TableCell align="right"><Typography fontWeight={900}>{expenseText(liveTotals.vehicleRent)}</Typography></TableCell>
                                        <TableCell align="right"><Typography fontWeight={900}>{expenseText(liveTotals.labourCost)}</Typography></TableCell>
                                        <TableCell align="right"><Typography fontWeight={900}>{expenseText(liveTotals.otherExpenses)}</Typography></TableCell>
                                        <TableCell align="right">
                                            <Typography fontWeight={900}>{formatPercent(percentOfAmount(liveTotals.commission, liveTotals.salesValue))}</Typography>
                                            <Typography variant="caption" color="text.secondary" display="block">{formatCurrency(liveTotals.commission)} commission</Typography>
                                        </TableCell>
                                        <TableCell align="right"><Typography fontWeight={900}>{formatCurrency(netPayableOf(liveTotals))}</Typography></TableCell>
                                        <TableCell />
                                    </TableRow>
                                    <TableRow sx={{ bgcolor: 'action.hover' }}>
                                        <TableCell colSpan={10}>
                                            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                                                <Typography fontWeight={900}>Day Expenses</Typography>
                                                <Chip size="small" variant="outlined" icon={<Truck size={14} />} label={`Gadi Rent ${formatCurrency(liveTotals.vehicleRent)}`} />
                                                <Chip size="small" variant="outlined" label={`Labour ${formatCurrency(liveTotals.labourCost)}`} />
                                                <Chip size="small" variant="outlined" label={`Other ${formatCurrency(liveTotals.otherExpenses)}`} />
                                                <Typography variant="caption" color="text.secondary">total {formatCurrency(liveTotals.totalExpenses)} · each gadi charged once, then taken off its own vendor's amount</Typography>
                                            </Stack>
                                        </TableCell>
                                        <TableCell align="right">
                                            <Typography variant="caption" color="text.secondary" display="block">Net payable</Typography>
                                            <Typography fontWeight={900} color="primary.main">{formatCurrency(netPayableOf(liveTotals))}</Typography>
                                        </TableCell>
                                        <TableCell />
                                    </TableRow>
                                </>
                            )}
                        </TableBody>
                    </Table>
                </TableContainer>
            )}

            <Menu
                open={Boolean(actionMenu)}
                anchorEl={actionMenu?.anchor}
                onClose={() => setActionMenu(null)}
                anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
                transformOrigin={{ vertical: 'top', horizontal: 'right' }}
            >
                {menuGroup && [
                    <MenuItem key="save" disabled={savingKey === menuGroup.vendorId} onClick={() => { setActionMenu(null); saveVendor(menuGroup); }}>
                        <ListItemIcon><Save size={18} /></ListItemIcon>
                        <ListItemText
                            primary={menuUpToDate ? 'Saved' : menuSaved ? 'Update save' : 'Save'}
                            secondary={menuUpToDate ? 'Save again' : menuSaved ? 'The day moved since it was saved' : 'Sign this gadi off'}
                        />
                    </MenuItem>,
                    <MenuItem key="pay" disabled={!menuGroup.orderCount || payingKey === menuGroup.vendorId} onClick={() => { setActionMenu(null); setVendorPayment(menuGroup, menuGroup.paymentStatus === 'paid' ? 'unpaid' : 'paid'); }}>
                        <ListItemIcon><BadgeCheck size={18} color={theme.palette.success.main} /></ListItemIcon>
                        <ListItemText
                            primary={menuGroup.paymentStatus === 'paid' ? 'Mark Unpaid' : 'Mark Paid'}
                            secondary={menuGroup.orderCount ? paymentStatusLabel(menuGroup.paymentStatus) : 'No purchase order this day'}
                        />
                    </MenuItem>,
                    <MenuItem key="edit" disabled={!menuGroup.orderCount} onClick={() => { setActionMenu(null); openEditor(menuGroup); }}>
                        <ListItemIcon><Pencil size={18} /></ListItemIcon>
                        <ListItemText primary="Edit" secondary="Gadi rent, labour, other, commission" />
                    </MenuItem>,
                    <Divider key="divider" />,
                    <MenuItem key="invoice" onClick={() => { setActionMenu(null); setInvoiceVendorId(menuGroup.vendorId); }}>
                        <ListItemIcon><ReceiptText size={18} /></ListItemIcon>
                        <ListItemText primary="Invoice" />
                    </MenuItem>,
                    <MenuItem key="summary" onClick={() => openReport(menuGroup.vendorId, 'summary')}>
                        <ListItemIcon><FileText size={18} /></ListItemIcon>
                        <ListItemText primary="Summary report" />
                    </MenuItem>,
                    <MenuItem key="detail" onClick={() => openReport(menuGroup.vendorId, 'detail')}>
                        <ListItemIcon><FileText size={18} /></ListItemIcon>
                        <ListItemText primary="Detail report" />
                    </MenuItem>,
                ]}
            </Menu>

            <Dialog open={Boolean(editGroup)} onClose={() => !editSaving && setEditVendorId('')} maxWidth="sm" fullWidth>
                <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                    <Pencil size={20} />
                    <Box sx={{ flex: 1 }}>
                        <Typography fontWeight={900}>Edit {editGroup?.vendorName}</Typography>
                        <Typography variant="caption" color="text.secondary">
                            {editGroup?.vendorPhone ? `${editGroup.vendorPhone} · ` : ''}{new Date(`${documentContext.sheetDate}T00:00:00`).toLocaleDateString()}
                        </Typography>
                    </Box>
                    <IconButton onClick={() => setEditVendorId('')} disabled={editSaving}><X size={18} /></IconButton>
                </DialogTitle>
                <DialogContent dividers>
                    {editError && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setEditError('')}>{editError}</Alert>}
                    {editGroup?.paymentStatus === 'paid' && (
                        <Alert severity="info" sx={{ mb: 2 }}>This vendor is already marked paid. Changing these figures changes their net payable.</Alert>
                    )}
                    <Stack spacing={2.5}>
                        {editOrders.map((order, index) => (
                            <Box key={order.orderId}>
                                {/* With two gadis in a day, each keeps its own costs. */}
                                {editOrders.length > 1 && (
                                    <Typography variant="subtitle2" fontWeight={800} sx={{ mb: 1 }}>
                                        <Truck size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
                                        Gadi {index + 1} <Typography component="span" variant="caption" color="text.secondary">· {order.orderNumber}</Typography>
                                    </Typography>
                                )}
                                <Grid container spacing={1.5}>
                                    <Grid size={{ xs: 12, sm: 6 }}>
                                        <TextField fullWidth size="small" label="Gadi Number" value={order.vehicleNumber} onChange={(event) => updateEditOrder(order.orderId, { vehicleNumber: event.target.value })} />
                                    </Grid>
                                    <Grid size={{ xs: 12, sm: 6 }}>
                                        <TextField fullWidth size="small" type="number" label="Gadi Rent" value={order.vehicleRent} onChange={(event) => updateEditOrder(order.orderId, { vehicleRent: event.target.value })} slotProps={{ htmlInput: { min: 0, step: 'any' } }} />
                                    </Grid>
                                    <Grid size={{ xs: 12, sm: 6 }}>
                                        <TextField fullWidth size="small" type="number" label="Labour" value={order.labourCost} onChange={(event) => updateEditOrder(order.orderId, { labourCost: event.target.value })} slotProps={{ htmlInput: { min: 0, step: 'any' } }} />
                                    </Grid>
                                    <Grid size={{ xs: 12, sm: 6 }}>
                                        <TextField fullWidth size="small" type="number" label="Other Expense" value={order.otherExpenses} onChange={(event) => updateEditOrder(order.orderId, { otherExpenses: event.target.value })} slotProps={{ htmlInput: { min: 0, step: 'any' } }} />
                                    </Grid>
                                </Grid>
                            </Box>
                        ))}
                        <TextField
                            fullWidth
                            size="small"
                            type="number"
                            label="Commission %"
                            value={editCommission}
                            onChange={(event) => setEditCommission(event.target.value)}
                            error={draftNumber(editCommission) < 0 || draftNumber(editCommission) > 20}
                            helperText="Charged on the sales value (max 20%)"
                            slotProps={{
                                input: { endAdornment: <InputAdornment position="end">%</InputAdornment> },
                                htmlInput: { min: 0, max: 20, step: 'any' },
                            }}
                        />
                    </Stack>
                    <Box sx={{ mt: 2.5, p: 2, borderRadius: 2, bgcolor: 'action.hover' }}>
                        <Stack direction="row" justifyContent="space-between"><Typography color="text.secondary">Sales value</Typography><Typography fontWeight={700}>{formatCurrency(editPreview.salesValue)}</Typography></Stack>
                        <Stack direction="row" justifyContent="space-between" sx={{ mt: 0.75 }}><Typography color="text.secondary">Commission ({formatPercent(draftNumber(editCommission))})</Typography><Typography fontWeight={700}>- {formatCurrency(editPreview.commission)}</Typography></Stack>
                        <Stack direction="row" justifyContent="space-between" sx={{ mt: 0.75 }}><Typography color="text.secondary">Gadi rent, labour &amp; other</Typography><Typography fontWeight={700}>- {formatCurrency(editPreview.expenses)}</Typography></Stack>
                        <Divider sx={{ my: 1 }} />
                        <Stack direction="row" justifyContent="space-between"><Typography fontWeight={900}>Net payable</Typography><Typography fontWeight={900} color="primary.main">{formatCurrency(editPreview.net)}</Typography></Stack>
                    </Box>
                </DialogContent>
                <DialogActions sx={{ px: 3, py: 2 }}>
                    <Button onClick={() => setEditVendorId('')} disabled={editSaving}>Cancel</Button>
                    <Button variant="contained" onClick={saveEditor} disabled={editSaving} startIcon={editSaving ? <CircularProgress size={14} color="inherit" /> : <Save size={16} />}>
                        {editSaving ? 'Saving...' : 'Save Changes'}
                    </Button>
                </DialogActions>
            </Dialog>

            <Dialog open={Boolean(invoiceGroup)} onClose={() => setInvoiceVendorId('')} maxWidth="lg" fullWidth>
                <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                    <ReceiptText size={22} />
                    <Box sx={{ flex: 1 }}>
                        <Typography fontWeight={900}>Vendor Commission Invoice</Typography>
                        <Typography variant="caption" color="text.secondary">
                            {invoiceGroup ? `${invoiceGroup.vendorName} · ${invoiceNumber(documentContext.sheetDate, invoiceGroup.vendorId)}` : ''}
                        </Typography>
                    </Box>
                    <IconButton onClick={() => setInvoiceVendorId('')}><X size={18} /></IconButton>
                </DialogTitle>
                <DialogContent dividers>
                    {invoiceGroup && (
                        <>
                            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={3} sx={{ mb: 2 }}>
                                <Box><Typography variant="caption" color="text.secondary">VENDOR</Typography><Typography fontWeight={800}>{invoiceGroup.vendorName}</Typography></Box>
                                <Box><Typography variant="caption" color="text.secondary">PHONE</Typography><Typography fontWeight={800}>{invoiceGroup.vendorPhone || '—'}</Typography></Box>
                                <Box><Typography variant="caption" color="text.secondary">SHEET DATE</Typography><Typography fontWeight={800}>{new Date(`${documentContext.sheetDate}T00:00:00`).toLocaleDateString()}</Typography></Box>
                                <Box><Typography variant="caption" color="text.secondary">VEGETABLES</Typography><Typography fontWeight={800}>{invoiceGroup.rows.length}</Typography></Box>
                                <Box><Typography variant="caption" color="text.secondary">GADI NUMBER</Typography><Typography fontWeight={800}>{invoiceGroup.vehicleNumber || '—'}</Typography></Box>
                                <Box><Typography variant="caption" color="text.secondary" display="block">PAYMENT</Typography><Chip size="small" sx={{ fontWeight: 800 }} color={paymentChipColor(invoiceGroup.paymentStatus)} label={paymentStatusLabel(invoiceGroup.paymentStatus)} /></Box>
                            </Stack>
                            <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: 2 }}>
                                <Table size="small">
                                    <TableHead>
                                        <TableRow sx={{ bgcolor: 'action.hover' }}>
                                            <TableCell>Vegetable</TableCell>
                                            <TableCell align="right">Brought</TableCell>
                                            <TableCell align="right">Sold</TableCell>
                                            <TableCell align="right">Left</TableCell>
                                            <TableCell align="right">Unit Rate</TableCell>
                                            <TableCell align="right">Sales Value</TableCell>
                                        </TableRow>
                                    </TableHead>
                                    <TableBody>
                                        {invoiceGroup.rows.map((row) => (
                                            <TableRow key={row.productId}>
                                                <TableCell>{row.productName}</TableCell>
                                                <TableCell align="right">{formatQuantity(row.broughtQuantity)}</TableCell>
                                                <TableCell align="right">{formatQuantity(row.soldQuantity)}</TableCell>
                                                <TableCell align="right">{formatQuantity(row.broughtQuantity - row.soldQuantity)}</TableCell>
                                                <TableCell align="right">{formatCurrency(rateOf(row.salesValue, row.soldQuantity))}</TableCell>
                                                <TableCell align="right">{formatCurrency(row.salesValue)}</TableCell>
                                            </TableRow>
                                        ))}
                                        <TableRow sx={{ bgcolor: 'action.selected' }}>
                                            <TableCell><Typography fontWeight={900}>Total</Typography></TableCell>
                                            <TableCell align="right"><Typography fontWeight={900}>{formatQuantity(invoiceGroup.broughtQuantity)}</Typography></TableCell>
                                            <TableCell align="right"><Typography fontWeight={900}>{formatQuantity(invoiceGroup.soldQuantity)}</Typography></TableCell>
                                            <TableCell align="right"><Typography fontWeight={900}>{formatQuantity(invoiceGroup.broughtQuantity - invoiceGroup.soldQuantity)}</Typography></TableCell>
                                            <TableCell />
                                            <TableCell align="right"><Typography fontWeight={900}>{formatCurrency(invoiceGroup.salesValue)}</Typography></TableCell>
                                        </TableRow>
                                    </TableBody>
                                </Table>
                            </TableContainer>
                            {/* The mandi's own slip keeps one boxed column of deductions —
                                کمیشن, کرایہ, مزدوری, M.T — under the day's sales, totals them and
                                pays out the rest. The preview follows it so the paper and the
                                screen read the same way. */}
                            <Stack alignItems="flex-end" sx={{ mt: 2 }}>
                                <Box sx={{ width: 360, borderRadius: 2, overflow: 'hidden', border: '1px solid', borderColor: 'primary.main' }}>
                                    <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ px: 1.5, py: 1, bgcolor: 'action.hover' }}>
                                        <Box>
                                            <Typography fontWeight={800} color="primary.main">کل فروخت</Typography>
                                            <Typography variant="caption" color="text.secondary">Sales value</Typography>
                                        </Box>
                                        <Typography fontWeight={800}>{formatCurrency(invoiceGroup.salesValue)}</Typography>
                                    </Stack>
                                    {deductionRows(invoiceGroup, formatCurrency).map((row) => (
                                        <Stack key={row.english} direction="row" justifyContent="space-between" alignItems="center"
                                            sx={{ px: 1.5, py: 1, borderTop: '1px solid', borderColor: 'divider' }}>
                                            <Box>
                                                <Typography fontWeight={800} color="primary.main">{row.urdu}</Typography>
                                                <Typography variant="caption" color="text.secondary">{row.english}</Typography>
                                            </Box>
                                            <Typography fontWeight={700}>- {row.value}</Typography>
                                        </Stack>
                                    ))}
                                    <Stack direction="row" justifyContent="space-between" alignItems="center"
                                        sx={{ px: 1.5, py: 1, borderTop: '1px solid', borderColor: 'divider', bgcolor: 'action.hover' }}>
                                        <Box>
                                            <Typography fontWeight={800} color="primary.main">ٹوٹل</Typography>
                                            <Typography variant="caption" color="text.secondary">Total deductions</Typography>
                                        </Box>
                                        <Typography fontWeight={800}>- {formatCurrency(invoiceGroup.commission + invoiceGroup.totalExpenses)}</Typography>
                                    </Stack>
                                    <Stack direction="row" justifyContent="space-between" alignItems="center"
                                        sx={{ px: 1.5, py: 1.25, bgcolor: 'primary.main', color: 'primary.contrastText' }}>
                                        <Box>
                                            <Typography fontWeight={900}>قابل ادائیگی</Typography>
                                            <Typography variant="caption" sx={{ opacity: .85 }}>Net payable to vendor</Typography>
                                        </Box>
                                        <Typography fontWeight={900}>{formatCurrency(netPayableOf(invoiceGroup))}</Typography>
                                    </Stack>
                                </Box>
                            </Stack>
                        </>
                    )}
                </DialogContent>
                <DialogActions sx={{ px: 3, py: 2, flexWrap: 'wrap', gap: 1 }}>
                    {invoiceBundle && documentActions(invoiceBundle)}
                    <Button color="inherit" onClick={() => setInvoiceVendorId('')}>Close</Button>
                </DialogActions>
            </Dialog>

            <Dialog open={Boolean(reportTab)} onClose={() => setReportTab('')} maxWidth="xl" fullWidth>
                <DialogTitle sx={{ pb: 0 }}>
                    <Stack direction="row" alignItems="center" gap={1.5}>
                        <FileText size={22} />
                        <Box sx={{ flex: 1 }}>
                            <Typography fontWeight={900}>Vendor Commission Report</Typography>
                            <Typography variant="caption" color="text.secondary">
                                {reportScopeName} · {new Date(`${documentContext.sheetDate}T00:00:00`).toLocaleDateString()}
                            </Typography>
                        </Box>
                        <TextField
                            select
                            size="small"
                            label="Vendor"
                            value={reportVendorId}
                            onChange={(event) => setReportVendorId(event.target.value)}
                            sx={{ minWidth: 220 }}
                        >
                            <MenuItem value="">All vendors ({vendorGroups.length})</MenuItem>
                            {vendorGroups.map((group) => (
                                <MenuItem key={group.vendorId} value={group.vendorId}>{group.vendorName}</MenuItem>
                            ))}
                        </TextField>
                        <IconButton onClick={() => setReportTab('')}><X size={18} /></IconButton>
                    </Stack>
                    <Tabs value={reportTab || 'summary'} onChange={(_, value) => setReportTab(value)} sx={{ mt: 1 }}>
                        <Tab value="summary" label="Summary" />
                        <Tab value="detail" label="Detail" />
                    </Tabs>
                </DialogTitle>
                <DialogContent dividers>
                    {reportTab === 'summary' && (
                        <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: 2 }}>
                            <Table size="small">
                                <TableHead>
                                    <TableRow sx={{ bgcolor: 'action.hover' }}>
                                        {!reportVendorId && <TableCell>Vendor</TableCell>}
                                        <TableCell>Vegetable</TableCell>
                                        <TableCell align="right">Sold Qty</TableCell>
                                        <TableCell align="right">Rate</TableCell>
                                        <TableCell align="right">Sales Value</TableCell>
                                    </TableRow>
                                </TableHead>
                                <TableBody>
                                    {reportGroups.flatMap((group) => group.rows.map((row) => (
                                        <TableRow key={`${group.vendorId}::${row.productId}`} hover>
                                            {!reportVendorId && <TableCell>{group.vendorName}</TableCell>}
                                            <TableCell>{row.productName}</TableCell>
                                            <TableCell align="right">{formatQuantity(row.soldQuantity)}</TableCell>
                                            <TableCell align="right">{formatCurrency(rateOf(row.salesValue, row.soldQuantity))}</TableCell>
                                            <TableCell align="right">{formatCurrency(row.salesValue)}</TableCell>
                                        </TableRow>
                                    )))}
                                    <TableRow sx={{ bgcolor: 'action.selected' }}>
                                        <TableCell colSpan={reportVendorId ? 1 : 2}>
                                            <Typography fontWeight={900}>{reportVendorId ? 'Vendor Total' : 'Day Total'}</Typography>
                                        </TableCell>
                                        <TableCell align="right"><Typography fontWeight={900}>{formatQuantity(reportTotals.soldQuantity)}</Typography></TableCell>
                                        <TableCell />
                                        <TableCell align="right"><Typography fontWeight={900}>{formatCurrency(reportTotals.salesValue)}</Typography></TableCell>
                                    </TableRow>
                                </TableBody>
                            </Table>
                        </TableContainer>
                    )}

                    {reportTab === 'detail' && reportGroups.map((group) => (
                        <Box key={group.vendorId} sx={{ mb: 4 }}>
                            <Typography fontWeight={900} sx={{ mb: 1 }}>
                                {group.vendorName}
                                {group.vendorPhone && <Typography component="span" variant="caption" color="text.secondary"> · {group.vendorPhone}</Typography>}
                            </Typography>

                            <Typography variant="caption" color="text.secondary">Sales ({group.sales.length})</Typography>
                            <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: 2, mb: 2, mt: 0.5 }}>
                                <Table size="small">
                                    <TableHead>
                                        <TableRow sx={{ bgcolor: 'action.hover' }}>
                                            <TableCell>Time</TableCell>
                                            <TableCell>Vegetable</TableCell>
                                            <TableCell align="right">Qty</TableCell>
                                            <TableCell align="right">Unit Price</TableCell>
                                            <TableCell>Customer</TableCell>
                                            <TableCell>Payment</TableCell>
                                            <TableCell>Sold By</TableCell>
                                            <TableCell align="right">Total</TableCell>
                                        </TableRow>
                                    </TableHead>
                                    <TableBody>
                                        {group.sales.map((sale) => (
                                            <TableRow key={sale.saleId} hover>
                                                <TableCell>{displayTime(sale.time)}</TableCell>
                                                <TableCell>{sale.productName}</TableCell>
                                                <TableCell align="right">{formatQuantity(sale.quantity)}</TableCell>
                                                <TableCell align="right">{formatCurrency(sale.unitPrice)}</TableCell>
                                                <TableCell>{sale.customerName || ANONYMOUS_CUSTOMER}</TableCell>
                                                <TableCell>{paymentLabel(sale.paymentMethod)}</TableCell>
                                                <TableCell>{sale.soldByName || '—'}</TableCell>
                                                <TableCell align="right">{formatCurrency(sale.totalPrice)}</TableCell>
                                            </TableRow>
                                        ))}
                                        {!group.sales.length && (
                                            <TableRow><TableCell colSpan={8} align="center" sx={{ py: 3 }}><Typography variant="body2" color="text.secondary">No sale recorded for this vendor on this day.</Typography></TableCell></TableRow>
                                        )}
                                    </TableBody>
                                </Table>
                            </TableContainer>

                            <Typography variant="caption" color="text.secondary">Commission breakdown</Typography>
                            <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: 2, mt: 0.5 }}>
                                <Table size="small">
                                    <TableHead>
                                        <TableRow sx={{ bgcolor: 'action.hover' }}>
                                            <TableCell>Vegetable</TableCell>
                                            <TableCell align="right">Brought</TableCell>
                                            <TableCell align="right">Sold</TableCell>
                                            <TableCell align="right">Left</TableCell>
                                            <TableCell align="right">Unit Rate</TableCell>
                                            <TableCell align="right">Sales Value</TableCell>
                                        </TableRow>
                                    </TableHead>
                                    <TableBody>
                                        {group.rows.map((row) => (
                                            <TableRow key={row.productId} hover>
                                                <TableCell>{row.productName}</TableCell>
                                                <TableCell align="right">{formatQuantity(row.broughtQuantity)}</TableCell>
                                                <TableCell align="right">{formatQuantity(row.soldQuantity)}</TableCell>
                                                <TableCell align="right">{formatQuantity(row.broughtQuantity - row.soldQuantity)}</TableCell>
                                                <TableCell align="right">{formatCurrency(rateOf(row.salesValue, row.soldQuantity))}</TableCell>
                                                <TableCell align="right">{formatCurrency(row.salesValue)}</TableCell>
                                            </TableRow>
                                        ))}
                                        <TableRow sx={{ bgcolor: 'action.selected' }}>
                                            <TableCell><Typography fontWeight={900}>Vendor Total</Typography></TableCell>
                                            <TableCell align="right"><Typography fontWeight={900}>{formatQuantity(group.broughtQuantity)}</Typography></TableCell>
                                            <TableCell align="right"><Typography fontWeight={900}>{formatQuantity(group.soldQuantity)}</Typography></TableCell>
                                            <TableCell align="right"><Typography fontWeight={900}>{formatQuantity(group.broughtQuantity - group.soldQuantity)}</Typography></TableCell>
                                            <TableCell />
                                            <TableCell align="right"><Typography fontWeight={900}>{formatCurrency(group.salesValue)}</Typography></TableCell>
                                        </TableRow>
                                    </TableBody>
                                </Table>
                            </TableContainer>

                            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2 }}>Gadi expenses and commission (from purchase orders)</Typography>
                            <TableContainer component={Paper} variant="outlined" sx={{ borderRadius: 2, mt: 0.5 }}>
                                <Table size="small">
                                    <TableBody>
                                        <TableRow><TableCell>Total sales value</TableCell><TableCell align="right">{formatCurrency(group.salesValue)}</TableCell></TableRow>
                                        <TableRow><TableCell>Gadi rent</TableCell><TableCell align="right">- {formatCurrency(group.vehicleRent)}</TableCell></TableRow>
                                        <TableRow><TableCell>Labour cost</TableCell><TableCell align="right">- {formatCurrency(group.labourCost)}</TableCell></TableRow>
                                        <TableRow><TableCell>Other expenses</TableCell><TableCell align="right">- {formatCurrency(group.otherExpenses)}</TableCell></TableRow>
                                        <TableRow>
                                            <TableCell><Typography fontWeight={800}>Total amount</Typography><Typography variant="caption" color="text.secondary">one gadi, one set of expenses</Typography></TableCell>
                                            <TableCell align="right"><Typography fontWeight={800}>{formatCurrency(group.totalAmount)}</Typography></TableCell>
                                        </TableRow>
                                        <TableRow><TableCell>Commission ({formatPercent(group.commissionPercent)})</TableCell><TableCell align="right">- {formatCurrency(group.commission)}</TableCell></TableRow>
                                        <TableRow sx={{ bgcolor: 'action.selected' }}>
                                            <TableCell><Typography fontWeight={900}>Net payable to vendor</Typography></TableCell>
                                            <TableCell align="right"><Typography fontWeight={900} color="primary.main">{formatCurrency(netPayableOf(group))}</Typography></TableCell>
                                        </TableRow>
                                    </TableBody>
                                </Table>
                            </TableContainer>
                        </Box>
                    ))}
                </DialogContent>
                <DialogActions sx={{ px: 3, py: 2, flexWrap: 'wrap', gap: 1 }}>
                    <Box sx={{ flex: 1, minWidth: 200 }}>
                        <Typography variant="caption" color="text.secondary">
                            Net payable after expenses and commission · {reportScopeName}
                        </Typography>
                        <Typography fontWeight={900}>{formatCurrency(netPayableOf(reportTotals))}</Typography>
                    </Box>
                    {reportBundle && documentActions(reportBundle)}
                    <Button color="inherit" onClick={() => setReportTab('')}>Close</Button>
                </DialogActions>
            </Dialog>

            <Snackbar open={Boolean(toast)} autoHideDuration={2500} onClose={() => setToast('')} message={toast} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} />
        </Box>
    );
};

export default VendorCommissionPage;
