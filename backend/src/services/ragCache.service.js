/**
 * Dịch vụ Caching 3 lớp cho hệ thống RAG:
 * 1. Query Embedding Cache (LRU RAM + MongoDB TTL, mặc định 7 ngày)
 * 2. Retrieval Cache (LRU RAM, mặc định 10 phút, tự xóa khi file reindex/xóa)
 * 3. Exact Answer Cache (LRU RAM + MongoDB TTL, mặc định 24 giờ, khóa gắn chặt chunkIds đã qua lọc ACL)
 *
 * Nguyên tắc:
 * - Không bao giờ throw làm hỏng luồng chính nếu MongoDB cache gặp lỗi.
 * - Có thể tắt toàn bộ bằng RAG_CACHE_ENABLED=false.
 */

const crypto = require('crypto');
const { EmbeddingCache, RagAnswerCache } = require('../models/ragCache.model');

const isCacheEnabled = () => String(process.env.RAG_CACHE_ENABLED || 'true').toLowerCase() !== 'false';

const getPositiveNumberEnv = (name, fallback) => {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

const sha256 = (value) => crypto.createHash('sha256').update(String(value || '')).digest('hex');

/**
 * Chuẩn hóa câu hỏi: bỏ khoảng trắng thừa, chuyển chữ thường (giữ nguyên dấu tiếng Việt).
 */
const normalizeQuery = (text = '') =>
  String(text || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');

/**
 * Bộ nhớ đệm LRU gọn nhẹ không phụ thuộc thư viện ngoài (O(1) get/set/evict).
 */
class LruCache {
  constructor(maxEntries = 1000) {
    this.maxEntries = maxEntries;
    this.store = new Map();
  }

  get(key) {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (entry.expiresAt && entry.expiresAt <= Date.now()) {
      this.store.delete(key);
      return null;
    }
    // Đẩy lên vị trí mới nhất (LRU)
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key, value, ttlMs) {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) this.store.delete(oldestKey);
    }
    this.store.set(key, {
      value,
      expiresAt: ttlMs > 0 ? Date.now() + ttlMs : 0
    });
  }

  deleteWhere(predicate) {
    let removed = 0;
    for (const [key, entry] of this.store.entries()) {
      if (predicate(key, entry.value)) {
        this.store.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  clear() {
    this.store.clear();
  }

  get size() {
    return this.store.size;
  }
}

const embeddingLru = new LruCache(5000);
const retrievalLru = new LruCache(1000);
const answerLru = new LruCache(1000);

// ============================================================
// 1. QUERY EMBEDDING CACHE
// ============================================================

const buildEmbeddingCacheKey = (model, queryText) => {
  const cleanModel = String(model || '').replace(/^models\//, '').trim();
  return sha256(`${cleanModel}|${normalizeQuery(queryText)}`);
};

const getCachedEmbedding = async (model, queryText) => {
  if (!isCacheEnabled()) return null;
  const key = buildEmbeddingCacheKey(model, queryText);

  const memHit = embeddingLru.get(key);
  if (Array.isArray(memHit) && memHit.length > 0) {
    return { embedding: memHit, source: 'memory' };
  }

  try {
    const doc = await EmbeddingCache.findOne({ key, expiresAt: { $gt: new Date() } })
      .select('embedding expiresAt')
      .lean()
      .exec();
    if (doc && Array.isArray(doc.embedding) && doc.embedding.length > 0) {
      const remainingMs = Math.max(60 * 1000, new Date(doc.expiresAt).getTime() - Date.now());
      embeddingLru.set(key, doc.embedding, remainingMs);
      return { embedding: doc.embedding, source: 'mongo' };
    }
  } catch (err) {
    console.warn('[RAG Cache] Lỗi đọc EmbeddingCache:', err.message);
  }

  return null;
};

const setCachedEmbedding = async (model, queryText, embedding) => {
  if (!isCacheEnabled() || !Array.isArray(embedding) || embedding.length === 0) return;
  const ttlDays = getPositiveNumberEnv('RAG_EMBEDDING_CACHE_TTL_DAYS', 7);
  const ttlMs = ttlDays * 24 * 60 * 60 * 1000;
  const key = buildEmbeddingCacheKey(model, queryText);

  embeddingLru.set(key, embedding, ttlMs);

  try {
    await EmbeddingCache.updateOne(
      { key },
      {
        $set: {
          model: String(model || '').replace(/^models\//, '').trim(),
          embedding,
          expiresAt: new Date(Date.now() + ttlMs)
        }
      },
      { upsert: true }
    ).exec();
  } catch (err) {
    console.warn('[RAG Cache] Lỗi ghi EmbeddingCache:', err.message);
  }
};

// ============================================================
// 2. RETRIEVAL CACHE (In-memory, tự xóa khi file thay đổi)
// ============================================================

const buildRetrievalCacheKey = (userId, queryText, scope = {}, limit = 6) => {
  const uid = String(userId || '');
  const scopeType = scope?.type || 'all';
  const targetId = scope?.targetId ? String(scope.targetId) : '';
  return `${uid}|${scopeType}|${targetId}|${limit}|${sha256(normalizeQuery(queryText))}`;
};

const getCachedRetrieval = (userId, queryText, scope = {}, limit = 6) => {
  if (!isCacheEnabled()) return null;
  const key = buildRetrievalCacheKey(userId, queryText, scope, limit);
  const entry = retrievalLru.get(key);
  if (!entry) return null;
  // Clone nhẹ để caller chỉnh sửa không làm hỏng dữ liệu trong cache
  return entry.results.map((item) => ({ ...item }));
};

const setCachedRetrieval = (userId, queryText, scope = {}, limit = 6, results = []) => {
  if (!isCacheEnabled() || !Array.isArray(results)) return;
  const ttlMinutes = getPositiveNumberEnv('RAG_RETRIEVAL_CACHE_TTL_MINUTES', 10);
  const ttlMs = ttlMinutes * 60 * 1000;
  const key = buildRetrievalCacheKey(userId, queryText, scope, limit);

  const fileIds = new Set(results.map((r) => String(r.fileId || '')).filter(Boolean));
  if (scope?.type === 'file' && scope?.targetId) {
    fileIds.add(String(scope.targetId));
  }

  retrievalLru.set(
    key,
    {
      userId: String(userId || ''),
      scopeType: scope?.type || 'all',
      fileIds,
      results: results.map((item) => ({ ...item }))
    },
    ttlMs
  );
};

/**
 * Xóa các mục Retrieval Cache liên quan khi một file được reindex, cập nhật hoặc xóa.
 */
const invalidateRetrievalCache = ({ fileId = null, userId = null } = {}) => {
  const fId = fileId ? String(fileId) : '';
  const uId = userId ? String(userId) : '';

  if (!fId && !uId) {
    retrievalLru.clear();
    return;
  }

  retrievalLru.deleteWhere((_key, val) => {
    if (!val) return true;
    if (fId && val.fileIds?.has(fId)) return true;
    if (uId && val.userId === uId) return true;
    // File thay đổi có thể ảnh hưởng truy vấn phạm vi rộng (all/folder) của user có quyền xem
    if (fId && val.scopeType !== 'file') return true;
    return false;
  });
};

// ============================================================
// 3. EXACT ANSWER CACHE (An toàn ACL qua tập chunkIds đã lọc quyền)
// ============================================================

const buildAnswerCacheKey = (queryText, chunkIds = []) => {
  const sortedIds = [...new Set(chunkIds.map((id) => String(id || '')).filter(Boolean))].sort();
  if (sortedIds.length === 0) return '';
  return sha256(`${normalizeQuery(queryText)}|${sortedIds.join(',')}`);
};

const getCachedAnswer = async (queryText, chunkIds = []) => {
  if (!isCacheEnabled()) return null;
  const key = buildAnswerCacheKey(queryText, chunkIds);
  if (!key) return null;

  const memHit = answerLru.get(key);
  if (memHit) {
    // Tăng hitCount bất đồng bộ trong MongoDB
    RagAnswerCache.updateOne({ key }, { $inc: { hitCount: 1 } }).exec().catch(() => {});
    return { ...memHit, source: 'memory' };
  }

  try {
    const doc = await RagAnswerCache.findOneAndUpdate(
      { key, expiresAt: { $gt: new Date() } },
      { $inc: { hitCount: 1 } },
      { new: true }
    )
      .select('answer citations model expiresAt')
      .lean()
      .exec();

    if (doc && doc.answer) {
      const payload = {
        answer: doc.answer,
        citations: Array.isArray(doc.citations) ? doc.citations : [],
        model: doc.model || ''
      };
      const remainingMs = Math.max(60 * 1000, new Date(doc.expiresAt).getTime() - Date.now());
      answerLru.set(key, payload, remainingMs);
      return { ...payload, source: 'mongo' };
    }
  } catch (err) {
    console.warn('[RAG Cache] Lỗi đọc RagAnswerCache:', err.message);
  }

  return null;
};

const setCachedAnswer = async (queryText, chunkIds = [], { answer = '', citations = [], model = '' } = {}) => {
  if (!isCacheEnabled() || !answer || !String(answer).trim()) return;
  const sortedIds = [...new Set(chunkIds.map((id) => String(id || '')).filter(Boolean))].sort();
  const key = buildAnswerCacheKey(queryText, sortedIds);
  if (!key) return;

  const ttlHours = getPositiveNumberEnv('RAG_ANSWER_CACHE_TTL_HOURS', 24);
  const ttlMs = ttlHours * 60 * 60 * 1000;

  const cleanCitations = (citations || []).map((c) => ({
    fileId: c.fileId,
    fileName: c.fileName || '',
    pageNumber: c.pageNumber || 1,
    sectionTitle: c.sectionTitle || '',
    snippet: c.snippet || String(c.content || '').slice(0, 300),
    similarityScore: c.similarityScore || 0
  }));

  const payload = { answer, citations: cleanCitations, model: model || '' };
  answerLru.set(key, payload, ttlMs);

  try {
    await RagAnswerCache.updateOne(
      { key },
      {
        $set: {
          answer,
          citations: cleanCitations,
          chunkIds: sortedIds,
          model: model || '',
          expiresAt: new Date(Date.now() + ttlMs)
        },
        $setOnInsert: { hitCount: 0 }
      },
      { upsert: true }
    ).exec();
  } catch (err) {
    console.warn('[RAG Cache] Lỗi ghi RagAnswerCache:', err.message);
  }
};

const clearMemoryCaches = () => {
  embeddingLru.clear();
  retrievalLru.clear();
  answerLru.clear();
};

module.exports = {
  isCacheEnabled,
  normalizeQuery,
  LruCache,
  buildEmbeddingCacheKey,
  getCachedEmbedding,
  setCachedEmbedding,
  buildRetrievalCacheKey,
  getCachedRetrieval,
  setCachedRetrieval,
  invalidateRetrievalCache,
  buildAnswerCacheKey,
  getCachedAnswer,
  setCachedAnswer,
  clearMemoryCaches
};
