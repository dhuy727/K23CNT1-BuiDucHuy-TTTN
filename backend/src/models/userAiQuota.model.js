/**
 * Model theo dõi hạn mức token/chi phí AI theo ngày cho từng người dùng
 * và ngân sách tổng toàn hệ thống (dùng cho ngắt mạch & cảnh báo).
 */

const mongoose = require('mongoose');

const QUOTA_TTL_SECONDS = 90 * 24 * 60 * 60; // Tự động dọn bản ghi cũ sau 90 ngày

const userAiQuotaSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    // Khóa ngày theo múi giờ Việt Nam (GMT+7), định dạng YYYY-MM-DD
    date: {
      type: String,
      required: true,
      match: /^\d{4}-\d{2}-\d{2}$/
    },
    tokensUsed: {
      type: Number,
      default: 0,
      min: 0
    },
    // Token tạm giữ trước khi gọi LLM để chặn gửi song song lách quota
    reservedTokens: {
      type: Number,
      default: 0,
      min: 0
    },
    requests: {
      type: Number,
      default: 0,
      min: 0
    },
    // Số câu hỏi AI chat đã dùng trong ngày (phục vụ hạn mức gói Free: 15 câu/ngày)
    questionsUsed: {
      type: Number,
      default: 0,
      min: 0
    },
    costUsd: {
      type: Number,
      default: 0,
      min: 0
    },
    // Theo dõi riêng token & chunk dùng cho lập chỉ mục RAG (phục vụ hạn mức tháng)
    indexTokensUsed: {
      type: Number,
      default: 0,
      min: 0
    },
    indexChunksCount: {
      type: Number,
      default: 0,
      min: 0
    }
  },
  {
    timestamps: true,
    versionKey: false
  }
);

userAiQuotaSchema.index({ user: 1, date: 1 }, { unique: true });
userAiQuotaSchema.index({ createdAt: 1 }, { expireAfterSeconds: QUOTA_TTL_SECONDS });

const systemAiBudgetSchema = new mongoose.Schema(
  {
    // Khóa ngày theo múi giờ Việt Nam (GMT+7), định dạng YYYY-MM-DD
    date: {
      type: String,
      required: true,
      unique: true,
      match: /^\d{4}-\d{2}-\d{2}$/
    },
    costUsd: {
      type: Number,
      default: 0,
      min: 0
    },
    tokensUsed: {
      type: Number,
      default: 0,
      min: 0
    },
    requests: {
      type: Number,
      default: 0,
      min: 0
    },
    // Số câu hỏi AI chat đã dùng trong ngày (phục vụ hạn mức gói Free: 15 câu/ngày)
    questionsUsed: {
      type: Number,
      default: 0,
      min: 0
    },
    // Dấu thời gian đã gửi email cảnh báo để tránh gửi lặp nhiều lần trong ngày
    alert80SentAt: {
      type: Date,
      default: null
    },
    alert100SentAt: {
      type: Date,
      default: null
    }
  },
  {
    timestamps: true,
    versionKey: false
  }
);

systemAiBudgetSchema.index({ createdAt: 1 }, { expireAfterSeconds: QUOTA_TTL_SECONDS });

const UserAiQuota = mongoose.model('UserAiQuota', userAiQuotaSchema);
const SystemAiBudget = mongoose.model('SystemAiBudget', systemAiBudgetSchema);

module.exports = {
  UserAiQuota,
  SystemAiBudget
};
