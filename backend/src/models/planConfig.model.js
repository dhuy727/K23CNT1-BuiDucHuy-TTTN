const mongoose = require('mongoose');

/**
 * Cấu hình động cho các gói dịch vụ (Free / Pro) lưu trong MongoDB.
 * Giá trị 0 ở các trường hạn mức có nghĩa là KHÔNG GIỚI HẠN (Unlimited).
 */
const planConfigSchema = new mongoose.Schema(
  {
    code: {
      type: String,
      enum: ['free', 'pro'],
      required: true,
      unique: true,
      lowercase: true,
      trim: true
    },
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 60
    },
    description: {
      type: String,
      default: '',
      trim: true,
      maxlength: 300
    },
    priceMonthlyVnd: {
      type: Number,
      default: 0,
      min: 0
    },
    priceYearlyVnd: {
      type: Number,
      default: 0,
      min: 0
    },
    limits: {
      // Tổng dung lượng lưu trữ tối đa (bytes)
      storageBytes: {
        type: Number,
        required: true,
        min: 0
      },
      // Kích thước tối đa mỗi tệp tải lên (bytes), 0 = không giới hạn (giới hạn bởi dung lượng gói)
      maxFileSizeBytes: {
        type: Number,
        default: 0,
        min: 0
      },
      // Số lượng tệp tối đa mỗi lần tải lên (batch), 0 = không giới hạn
      maxFilesPerUpload: {
        type: Number,
        default: 0,
        min: 0
      },
      // Số câu hỏi AI chat tối đa mỗi ngày (GMT+7), 0 = không giới hạn
      dailyAiQuestions: {
        type: Number,
        default: 0,
        min: 0
      },
      // Số quy tắc tự động hóa tối đa, 0 = không giới hạn
      maxAutomationRules: {
        type: Number,
        default: 0,
        min: 0
      }
    },
    features: {
      type: [String],
      default: []
    },
    updatedBy: {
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

const PlanConfig = mongoose.model('PlanConfig', planConfigSchema);

module.exports = PlanConfig;
