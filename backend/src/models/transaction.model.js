const mongoose = require('mongoose');

/**
 * Lịch sử giao dịch nâng cấp / gia hạn gói dịch vụ (Mock Checkout hoặc Admin cấp thủ công).
 */
const transactionSchema = new mongoose.Schema(
  {
    orderCode: {
      type: String,
      required: true,
      unique: true,
      trim: true
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    planCode: {
      type: String,
      enum: ['free', 'pro'],
      required: true
    },
    billingCycle: {
      type: String,
      enum: ['monthly', 'yearly', 'custom'],
      default: 'monthly'
    },
    durationDays: {
      type: Number,
      default: 30,
      min: 0
    },
    amountVnd: {
      type: Number,
      default: 0,
      min: 0
    },
    provider: {
      type: String,
      enum: ['mock_qr', 'mock_card', 'mock_ewallet', 'admin_grant'],
      default: 'mock_qr'
    },
    status: {
      type: String,
      enum: ['pending', 'completed', 'failed', 'cancelled'],
      default: 'pending',
      index: true
    },
    paidAt: {
      type: Date,
      default: null
    },
    periodStart: {
      type: Date,
      default: null
    },
    periodEnd: {
      type: Date,
      default: null
    },
    note: {
      type: String,
      default: '',
      trim: true,
      maxlength: 300
    },
    grantedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null
    }
  },
  {
    timestamps: true,
    versionKey: false
  }
);

transactionSchema.index({ user: 1, createdAt: -1 });
transactionSchema.index({ status: 1, createdAt: -1 });

const Transaction = mongoose.model('Transaction', transactionSchema);

module.exports = Transaction;
