import mongoose, { Document, Schema } from 'mongoose';

export interface IVendor extends Document {
    name: string;
    normalizedName: string;
    // The phone number identifies a vendor: several vendors can share a name, never a number.
    phoneNumber?: string;
    businessId?: mongoose.Types.ObjectId;
}

const VendorSchema = new Schema<IVendor>({
    name: { type: String, required: true, trim: true },
    normalizedName: { type: String, required: true, trim: true, index: true },
    phoneNumber: { type: String, default: '', trim: true },
    businessId: { type: Schema.Types.ObjectId, ref: 'Business', default: null, index: true },
}, { timestamps: true });

// Not unique at the database level: older vendors may lack a phone or hold duplicates,
// so uniqueness of the number is enforced in vendorController instead.
VendorSchema.index({ businessId: 1, phoneNumber: 1 });

export default mongoose.model<IVendor>('Vendor', VendorSchema);
