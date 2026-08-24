import React, { useRef, useState } from 'react';
import {
    Box,
    Card,
    CardContent,
    Typography,
    Grid,
    Avatar,
    Chip,
    Divider,
    TextField,
    Button,
    Stack,
    Alert,
    Snackbar
} from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import { Camera, Image as ImageIcon, Save, Trash2, Upload } from 'lucide-react';
import { useDispatch, useSelector } from 'react-redux';
import type { AppDispatch, RootState } from '../../store';
import { saveSettings } from '../../features/settings/settingsSlice';
import { readInvoiceBanner } from '../../utils/invoiceBanner';

const ProfilePage: React.FC = () => {
    const theme = useTheme();
    const dispatch = useDispatch<AppDispatch>();
    const { user } = useSelector((state: RootState) => state.auth);
    const settings = useSelector((state: RootState) => state.settings);
    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const bannerInputRef = useRef<HTMLInputElement | null>(null);
    const [name, setName] = useState(user?.name || '');
    const [photoUrl, setPhotoUrl] = useState(user?.photoUrl || '');
    const [notice, setNotice] = useState('');
    // The banner belongs to the workspace rather than to whoever is looking at this screen, so
    // the draft here follows the settings the moment they arrive or someone else changes them.
    const [banner, setBanner] = useState(settings.app.invoiceBanner);
    const [bannerError, setBannerError] = useState('');
    const [savingBanner, setSavingBanner] = useState(false);

    React.useEffect(() => {
        setBanner(settings.app.invoiceBanner);
    }, [settings.app.invoiceBanner]);

    const roleLabel = user?.role === 'super_admin'
        ? 'Super Admin'
        : user?.role === 'admin'
            ? 'Administrator'
            : 'Team User';

    if (!user) {
        return null;
    }

    const trimmedName = name.trim();
    const hasNameChanged = trimmedName !== user.name;
    const hasPhotoChanged = (photoUrl || '') !== (user.photoUrl || '');
    const hasChanges = hasNameChanged || hasPhotoChanged;
    const isSaveDisabled = !hasChanges || !trimmedName;

    const handlePickPhoto = () => {
        fileInputRef.current?.click();
    };

    const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        if (!file) return;
        if (!file.type.startsWith('image/')) return;

        const reader = new FileReader();
        reader.onload = () => {
            const result = reader.result;
            if (typeof result === 'string') {
                setPhotoUrl(result);
            }
        };
        reader.readAsDataURL(file);
    };

    const handleSaveProfile = () => {
        if (!trimmedName) return;
        if (!hasChanges) return;
        // Profile updates will go to backend once the User Settings API endpoint is established
        setNotice('Profile updated successfully.');
    };

    // Only a super admin may write the workspace's app settings, so anyone else sees the banner
    // that is in force without the controls to replace it.
    const canEditBanner = user?.role === 'super_admin';
    const hasBannerChanged = banner !== settings.app.invoiceBanner;

    const handlePickBanner = () => {
        bannerInputRef.current?.click();
    };

    const handleBannerFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        // Clearing the input lets the same file be picked again after a failed attempt.
        event.target.value = '';
        if (!file) return;

        setBannerError('');
        try {
            setBanner(await readInvoiceBanner(file));
        } catch (error: unknown) {
            setBannerError(error instanceof Error ? error.message : 'That image could not be used.');
        }
    };

    const handleSaveBanner = async () => {
        setSavingBanner(true);
        setBannerError('');
        try {
            await dispatch(saveSettings({
                country: settings.country,
                currency: settings.currency,
                notifications: settings.notifications,
                app: { ...settings.app, invoiceBanner: banner },
            })).unwrap();
            setNotice(banner ? 'Invoice banner saved.' : 'Invoice banner removed.');
        } catch (error: unknown) {
            setBannerError(typeof error === 'string' ? error : 'The banner could not be saved.');
        } finally {
            setSavingBanner(false);
        }
    };

    return (
        <Box>
            <Snackbar
                open={Boolean(notice)}
                autoHideDuration={2500}
                onClose={() => setNotice('')}
                anchorOrigin={{ vertical: 'top', horizontal: 'right' }}
            >
                <Alert onClose={() => setNotice('')} severity="success" sx={{ width: '100%' }}>
                    {notice}
                </Alert>
            </Snackbar>

            <Grid container spacing={3}>
                <Grid size={{ xs: 12, md: 7 }}>
                    <Card>
                        <CardContent sx={{ p: 3 }}>
                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 2.5, mb: 2 }}>
                                <Avatar
                                    src={photoUrl || user.photoUrl}
                                    sx={{
                                        width: 72,
                                        height: 72,
                                        bgcolor: 'primary.main',
                                        fontSize: '1.8rem',
                                        fontWeight: 700
                                    }}
                                >
                                    {(name || user.name)?.charAt(0).toUpperCase()}
                                </Avatar>
                                <Box>
                                    <Typography variant="h5" fontWeight={800}>{name || user.name}</Typography>
                                    <Chip
                                        label={roleLabel}
                                        size="small"
                                        color={user.role === 'super_admin' || user.role === 'admin' ? 'primary' : 'default'}
                                        sx={{ mt: 0.5, fontWeight: 700 }}
                                    />
                                </Box>
                            </Box>
                            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mb: 2 }}>
                                <Button variant="outlined" startIcon={<Camera size={16} />} onClick={handlePickPhoto}>
                                    Change Photo
                                </Button>
                                <Button
                                    variant="contained"
                                    startIcon={<Save size={16} />}
                                    onClick={handleSaveProfile}
                                    disabled={isSaveDisabled}
                                >
                                    Save Profile
                                </Button>
                            </Stack>
                            <TextField
                                fullWidth
                                label="Display Name"
                                value={name}
                                onChange={(e) => setName(e.target.value)}
                                sx={{
                                    mb: 2,
                                    '& .MuiOutlinedInput-notchedOutline': {
                                        borderColor: alpha(theme.palette.primary.main, 0.25),
                                    },
                                    '& .MuiOutlinedInput-root:hover .MuiOutlinedInput-notchedOutline': {
                                        borderColor: alpha(theme.palette.primary.main, 0.55),
                                    },
                                    '& .MuiOutlinedInput-root.Mui-focused .MuiOutlinedInput-notchedOutline': {
                                        borderColor: theme.palette.primary.main,
                                        borderWidth: 2,
                                    },
                                }}
                            />
                            <input
                                ref={fileInputRef}
                                type="file"
                                accept="image/*"
                                onChange={handleFileChange}
                                style={{ display: 'none' }}
                            />
                            <Divider sx={{ my: 2 }} />
                            <Grid container spacing={2.5}>
                                <Grid size={{ xs: 12, sm: 6 }}>
                                    <Typography variant="caption" color="text.secondary">USER ID</Typography>
                                    <Typography variant="body1" fontWeight={700}>{user.id}</Typography>
                                </Grid>
                                <Grid size={{ xs: 12, sm: 6 }}>
                                    <Typography variant="caption" color="text.secondary">EMAIL</Typography>
                                    <Typography variant="body1" fontWeight={700}>{user.email}</Typography>
                                </Grid>
                                <Grid size={{ xs: 12, sm: 6 }}>
                                    <Typography variant="caption" color="text.secondary">ROLE</Typography>
                                    <Typography variant="body1" fontWeight={700}>{roleLabel}</Typography>
                                </Grid>
                                <Grid size={{ xs: 12, sm: 6 }}>
                                    <Typography variant="caption" color="text.secondary">STATUS</Typography>
                                    <Typography variant="body1" fontWeight={700}>Active</Typography>
                                </Grid>
                            </Grid>
                        </CardContent>
                    </Card>
                </Grid>

                <Grid size={{ xs: 12, md: 5 }}>
                    <Card>
                        <CardContent sx={{ p: 3 }}>
                            <Stack direction="row" alignItems="center" spacing={1.25} sx={{ mb: 0.5 }}>
                                <ImageIcon size={18} />
                                <Typography variant="h6" fontWeight={800}>Invoice Banner</Typography>
                            </Stack>
                            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                                Printed at the top of every invoice, payment slip and report this workspace sends out.
                            </Typography>

                            {bannerError && (
                                <Alert severity="error" sx={{ mb: 2 }} onClose={() => setBannerError('')}>{bannerError}</Alert>
                            )}

                            <Box
                                sx={{
                                    display: 'grid',
                                    placeItems: 'center',
                                    minHeight: 132,
                                    mb: 2,
                                    p: 2,
                                    borderRadius: 2,
                                    border: '1px dashed',
                                    borderColor: alpha(theme.palette.primary.main, 0.35),
                                    bgcolor: alpha(theme.palette.primary.main, 0.04),
                                }}
                            >
                                {banner ? (
                                    <Box
                                        component="img"
                                        src={banner}
                                        alt="Invoice banner"
                                        sx={{ maxWidth: '100%', maxHeight: 160, borderRadius: 1, display: 'block' }}
                                    />
                                ) : (
                                    <Stack alignItems="center" spacing={0.75}>
                                        <ImageIcon size={26} style={{ opacity: 0.45 }} />
                                        <Typography variant="body2" color="text.secondary" textAlign="center">
                                            No banner yet — documents go out with the shop name alone.
                                        </Typography>
                                    </Stack>
                                )}
                            </Box>

                            {canEditBanner ? (
                                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} flexWrap="wrap" useFlexGap>
                                    <Button
                                        variant="outlined"
                                        startIcon={<Upload size={16} />}
                                        onClick={handlePickBanner}
                                        disabled={savingBanner}
                                    >
                                        {banner ? 'Change Banner' : 'Upload Banner'}
                                    </Button>
                                    <Button
                                        variant="contained"
                                        startIcon={<Save size={16} />}
                                        onClick={handleSaveBanner}
                                        disabled={!hasBannerChanged || savingBanner}
                                    >
                                        {savingBanner ? 'Saving...' : 'Save Banner'}
                                    </Button>
                                    {Boolean(banner) && (
                                        <Button
                                            color="error"
                                            startIcon={<Trash2 size={16} />}
                                            onClick={() => setBanner('')}
                                            disabled={savingBanner}
                                        >
                                            Remove
                                        </Button>
                                    )}
                                </Stack>
                            ) : (
                                <Typography variant="body2" color="text.secondary">
                                    Only a super admin can change the banner for this workspace.
                                </Typography>
                            )}

                            <input
                                ref={bannerInputRef}
                                type="file"
                                accept="image/*"
                                onChange={handleBannerFileChange}
                                style={{ display: 'none' }}
                            />

                            <Divider sx={{ my: 2 }} />
                            <Typography variant="caption" color="text.secondary">
                                A wide picture reads best — it is scaled to fit the header of the page. Whatever you pick
                                is saved as a JPEG, so a logo on a transparent background comes out on white.
                            </Typography>
                        </CardContent>
                    </Card>
                </Grid>
            </Grid>
        </Box>
    );
};

export default ProfilePage;
