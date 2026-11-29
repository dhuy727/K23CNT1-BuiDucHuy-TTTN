/**
 * Model lưu trữ cache bền vững trong MongoDB (có TTL index tự động xóa):
 * - EmbeddingCache: cache vector embedding của câu hỏi (mặc định 7 ngày).
 * - RagAnswerCache: cache câu trả lời RAG chính xác gắn với tập chunkIds đã lọc quyền ACL (mặc định 24 giờ).
 */

const mongoose = require('mongoose');

const embeddingCacheSchema = new mongoose.Schema(
  {
    // sha256(model + '|' + normalizedQuery)
    key: {
      type: String,
      required: true,
      unique: true
    },
    model: {
      type: String,
      required: true
    },
    embedding: {
      type: [Number],
      required: true
    },
    expiresAt: {
      type: Date,
      required: true
    }
  },
  {
    timestamps: true,
    versionKey: false
  }
);

embeddingCacheSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const cachedCitationSchema = new mongoose.Schema(
  {
    fileId: { type: mongoose.Schema.Types.ObjectId, ref: 'File' },
    fileName: { type: String, default: '' },
    pageNumber: { type: Number, default: 1 },
    sectionTitle: { type: String, default: '' },
    snippet: { type: String, default: '' },
    similarityScore: { type: Number, default: 0 }
  },
  { _id: false }
);

const ragAnswerCacheSchema = new mongoose.Schema(
  {
    // sha256(normalizedQuery + '|' + sortedChunkIds.join(',')) — an toàn phân quyền ACL
    key: {
      type: String,
      required: true,
      unique: true
    },
    answer: {
      type: String,
      required: true
    },
    citations: {
      type: [cachedCitationSchema],
      default: []
    },
    chunkIds: {
      type: [String],
      default: []
    },
    model: {
      type: String,
      default: ''
    },
    hitCount: {
      type: Number,
      default: 0
    },
    expiresAt: {
      type: Date,
      required: true
    }
  },
  {
    timestamps: true,
    versionKey: false
  }
);

ragAnswerCacheSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const EmbeddingCache = mongoose.model('EmbeddingCache', embeddingCacheSchema);
const RagAnswerCache = mongoose.model('RagAnswerCache', ragAnswerCacheSchema);

module.exports = {
  EmbeddingCache,
  RagAnswerCache
};
