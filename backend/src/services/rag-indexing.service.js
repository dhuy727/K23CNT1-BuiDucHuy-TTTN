/**
 * Dịch vụ lập chỉ mục RAG (Ingestion, Chunking & Embedding)
 *
 * Tối ưu Giai đoạn 4:
 * - Bỏ qua reindex khi contentHash và embeddingModel không đổi.
 * - Tái sử dụng chunks + vector khi copy/upload file có cùng contentHash.
 * - Embed theo phần thay đổi (diff theo contentHash của từng chunk).
 * - Gửi taskType=RETRIEVAL_DOCUMENT kèm title=tên file cho Gemini Embedding.
 */

const File = require('../models/file.model');
const DocumentChunk = require('../models/chunk.model');
const { extractDocumentForRag, isSupportedExtractType } = require('./text-extract.service');
const { createChunksFromDocument, computeChunkHash } = require('./chunking.service');
const embeddingProvider = require('./embedding.provider');
const {
  getBudgetConfig,
  checkSystemDailyBudget,
  checkMonthlyIndexQuota
} = require('./aiBudget.service');
const { invalidateRetrievalCache } = require('./ragCache.service');
const ApiError = require('../utils/apiError');

const getCurrentEmbeddingModel = () => {
  const provider = (process.env.AI_PROVIDER || 'gemini').trim().toLowerCase();
  return embeddingProvider.resolveEmbeddingModel(provider);
};

const isFileUpToDateForRag = (file, currentModel) => Boolean(
  file &&
  (file.ragStatus === 'indexed' || file.ragStatus === 'partial') &&
  file.ragChunkCount > 0 &&
  file.contentHash &&
  file.ragContentHash === file.contentHash &&
  file.ragEmbeddingModel === currentModel
);

/**
 * Xóa toàn bộ chunks của một tệp tin
 */
const deleteFileChunks = async (fileId) => {
  if (!fileId) return;
  await DocumentChunk.deleteMany({ file: fileId });
  invalidateRetrievalCache({ fileId });
};

/**
 * Sao chép toàn bộ chunks + vector từ một tệp đã lập chỉ mục sang tệp đích (0 lời gọi embedding).
 */
const cloneChunksFromDonor = async (targetFile, donorFile, currentModel) => {
  const donorChunks = await DocumentChunk.find({
    file: donorFile._id,
    embeddingModel: currentModel
  })
    .sort({ chunkIndex: 1 })
    .lean();

  if (donorChunks.length === 0) return false;

  await deleteFileChunks(targetFile._id);

  const clonedDocs = donorChunks.map((c) => ({
    file: targetFile._id,
    user: targetFile.user,
    folder: targetFile.folder || null,
    chunkIndex: c.chunkIndex,
    content: c.content,
    contentHash: c.contentHash || computeChunkHash(c.content),
    pageNumber: c.pageNumber || 1,
    sectionTitle: c.sectionTitle || '',
    tokenCount: c.tokenCount || 0,
    embedding: c.embedding,
    embeddingModel: c.embeddingModel || currentModel
  }));

  await DocumentChunk.insertMany(clonedDocs);
  invalidateRetrievalCache({ fileId: targetFile._id, userId: targetFile.user });

  targetFile.ragStatus = donorFile.ragStatus === 'partial' ? 'partial' : 'indexed';
  targetFile.ragChunkCount = clonedDocs.length;
  targetFile.ragIndexedAt = new Date();
  targetFile.ragContentHash = targetFile.contentHash || '';
  targetFile.ragEmbeddingModel = currentModel;
  targetFile.ragError = donorFile.ragStatus === 'partial' ? (donorFile.ragError || '') : '';
  await targetFile.save();

  console.log(
    `[RAG Indexer] Tái sử dụng ${clonedDocs.length} chunks từ tệp trùng nội dung cho "${targetFile.name}" (0 API embedding)`
  );
  return true;
};

/**
 * Sao chép chunks ngay khi người dùng nhân bản (copy) tệp tin đã lập chỉ mục.
 */
const copyFileChunks = async (sourceFileId, targetFileId) => {
  if (!sourceFileId || !targetFileId) return false;
  const currentModel = getCurrentEmbeddingModel();
  const [sourceFile, targetFile] = await Promise.all([
    File.findById(sourceFileId).select('_id ragStatus ragError ragChunkCount ragEmbeddingModel').lean(),
    File.findById(targetFileId)
  ]);

  if (!sourceFile || !targetFile || targetFile.isTrash) return false;
  if (!['indexed', 'partial'].includes(sourceFile.ragStatus) || !sourceFile.ragChunkCount) return false;

  return cloneChunksFromDonor(targetFile, sourceFile, sourceFile.ragEmbeddingModel || currentModel);
};

/**
 * Thực hiện toàn bộ quy trình lập chỉ mục RAG cho một file
 */
const indexFileForRag = async (fileId, options = {}) => {
  if (!fileId) return null;

  const file = await File.findById(fileId);
  if (!file || file.isTrash) {
    return null;
  }

  const currentModel = getCurrentEmbeddingModel();

  // 1. Bỏ qua reindex nếu nội dung & model embedding không đổi
  if (!options.force && isFileUpToDateForRag(file, currentModel)) {
    console.log(`[RAG Indexer] Bỏ qua lập chỉ mục cho "${file.name}" vì nội dung và model embedding không đổi.`);
    return file;
  }

  // 2. Kiểm tra định dạng có được hỗ trợ trích xuất văn bản hay không
  if (!isSupportedExtractType(file)) {
    file.ragStatus = 'unsupported';
    file.ragError = 'Định dạng tệp tin chưa được hỗ trợ lập chỉ mục hỏi đáp RAG';
    await file.save();
    return file;
  }

  // 3. Tái sử dụng embedding nếu đã có tệp khác cùng contentHash được lập chỉ mục với cùng model
  if (!options.force && file.contentHash) {
    const donorFile = await File.findOne({
      _id: { $ne: file._id },
      contentHash: file.contentHash,
      ragStatus: { $in: ['indexed', 'partial'] },
      ragEmbeddingModel: currentModel,
      ragChunkCount: { $gt: 0 },
      isTrash: false
    })
      .select('_id ragStatus ragError')
      .lean();

    if (donorFile) {
      const cloned = await cloneChunksFromDonor(file, donorFile, currentModel);
      if (cloned) return file;
    }
  }

  // 4. Kiểm tra ngân sách AI ngày toàn hệ thống và hạn mức lập chỉ mục tháng của người dùng
  const sysBudget = await checkSystemDailyBudget();
  if (sysBudget.exceeded) {
    file.ragStatus = 'failed';
    file.ragError = 'Hệ thống AI đã đạt ngân sách sử dụng trong ngày, tạm dừng lập chỉ mục RAG.';
    await file.save();
    return file;
  }

  const indexQuota = await checkMonthlyIndexQuota(file.user);
  if (!indexQuota.allowed) {
    file.ragStatus = 'failed';
    file.ragError = `Bạn đã vượt hạn mức lập chỉ mục RAG trong tháng (${indexQuota.limit.toLocaleString('vi-VN')} token).`;
    await file.save();
    return file;
  }

  file.ragStatus = 'indexing';
  file.ragError = '';
  await file.save();

  try {
    const budgetConfig = getBudgetConfig();
    console.log(`[RAG Indexer] Đang trích xuất nội dung toàn văn cho: "${file.name}" (${file._id})...`);
    const extractedDoc = await extractDocumentForRag(file, {
      maxChars: budgetConfig.maxIndexCharsPerFile,
      maxPages: budgetConfig.maxIndexPagesPerFile
    });

    if (!extractedDoc.fullText || extractedDoc.fullText.trim().length < 40) {
      file.ragStatus = 'unsupported';
      file.ragError = 'Tệp tin không có nội dung văn bản đủ dài để lập chỉ mục';
      file.ragChunkCount = 0;
      await file.save();
      await deleteFileChunks(file._id);
      return file;
    }

    console.log(`[RAG Indexer] Đang chia nhỏ đoạn (Chunking) cho: "${file.name}" (${extractedDoc.totalPages} trang)...`);
    const chunks = createChunksFromDocument(extractedDoc, {
      chunkSize: 1100,
      overlap: 180
    });

    if (chunks.length === 0) {
      file.ragStatus = 'unsupported';
      file.ragError = 'Không thể chia nhỏ đoạn văn bản';
      await file.save();
      return file;
    }

    // 5. Diff theo contentHash từng chunk: giữ lại vector của các chunk không đổi
    const existingChunks = await DocumentChunk.find({
      file: file._id,
      embeddingModel: currentModel
    })
      .select('contentHash content embedding')
      .lean();

    const existingVectorByHash = new Map();
    for (const oldChunk of existingChunks) {
      if (Array.isArray(oldChunk.embedding) && oldChunk.embedding.length > 0) {
        const hash = oldChunk.contentHash || computeChunkHash(oldChunk.content);
        if (!existingVectorByHash.has(hash)) {
          existingVectorByHash.set(hash, oldChunk.embedding);
        }
      }
    }

    const embeddings = new Array(chunks.length);
    const missingIndices = [];
    const missingTexts = [];
    let reusedCount = 0;

    chunks.forEach((c, idx) => {
      const hash = c.contentHash || computeChunkHash(c.content);
      const cachedVec = existingVectorByHash.get(hash);
      if (cachedVec) {
        embeddings[idx] = cachedVec;
        reusedCount += 1;
      } else {
        missingIndices.push(idx);
        missingTexts.push(c.content);
      }
    });

    if (missingTexts.length > 0) {
      console.log(
        `[RAG Indexer] Đang sinh Vector Embeddings cho ${missingTexts.length}/${chunks.length} chunks mới của "${file.name}" (tái sử dụng ${reusedCount})...`
      );
      const newVectors = await embeddingProvider.getEmbeddings(missingTexts, {
        batchSize: 15,
        userId: file.user,
        fileId: file._id,
        feature: 'rag_index',
        taskType: 'RETRIEVAL_DOCUMENT',
        title: file.name
      });

      if (newVectors.length !== missingTexts.length) {
        throw new Error(`Số lượng embeddings (${newVectors.length}) không khớp với số chunks cần tạo (${missingTexts.length})`);
      }

      missingIndices.forEach((origIdx, i) => {
        embeddings[origIdx] = newVectors[i];
      });
    } else {
      console.log(`[RAG Indexer] Tái sử dụng toàn bộ ${reusedCount} vector chunks cho "${file.name}" (0 API embedding).`);
    }

    // Xóa các chunk cũ của file này và lưu tập chunk mới
    await deleteFileChunks(file._id);

    const chunkDocuments = chunks.map((c, idx) => ({
      file: file._id,
      user: file.user,
      folder: file.folder || null,
      chunkIndex: c.chunkIndex,
      content: c.content,
      contentHash: c.contentHash || computeChunkHash(c.content),
      pageNumber: c.pageNumber || 1,
      sectionTitle: c.sectionTitle || '',
      tokenCount: c.tokenCount || 0,
      embedding: embeddings[idx],
      embeddingModel: currentModel
    }));

    await DocumentChunk.insertMany(chunkDocuments);
    invalidateRetrievalCache({ fileId: file._id, userId: file.user });

    file.ragStatus = extractedDoc.truncated ? 'partial' : 'indexed';
    file.ragChunkCount = chunkDocuments.length;
    file.ragIndexedAt = new Date();
    file.ragContentHash = file.contentHash || '';
    file.ragEmbeddingModel = currentModel;
    file.ragError = extractedDoc.truncated
      ? String(extractedDoc.truncationReason || 'Tệp tin vượt giới hạn dung lượng, chỉ lập chỉ mục phần đầu.').slice(0, 500)
      : '';
    await file.save();

    console.log(
      `[RAG Indexer] Hoàn tất lập chỉ mục RAG (${file.ragStatus}) cho "${file.name}" (${chunkDocuments.length} chunks, tái sử dụng ${reusedCount})`
    );
    return file;
  } catch (err) {
    console.error(`[RAG Indexer] Thất bại khi lập chỉ mục cho "${file.name}":`, err.message);
    file.ragStatus = 'failed';
    file.ragError = String(err.message || 'Lỗi không xác định khi lập chỉ mục RAG').slice(0, 500);
    await file.save();
    return file;
  }
};

/**
 * Đưa vào hàng đợi xử lý bất đồng bộ qua Queue Engine
 */
const enqueueRagIndexing = (fileId) => {
  if (!fileId) return;
  try {
    const { enqueueRagIndex } = require('../queues/queue.engine');
    enqueueRagIndex(fileId);
  } catch (err) {
    console.error(`[RAG Queue] Lỗi đưa file ${fileId} vào hàng đợi:`, err.message);
    setImmediate(() => {
      indexFileForRag(fileId).catch((e) => console.error(`[RAG Fallback] Lỗi lập chỉ mục file ${fileId}:`, e.message));
    });
  }
};

/**
 * Người dùng yêu cầu lập chỉ mục lại thủ công cho một tệp tin
 */
const reindexFile = async (userId, fileId, options = {}) => {
  const file = await File.findOne({ _id: fileId, user: userId, isTrash: false });
  if (!file) {
    throw new ApiError(404, 'Không tìm thấy tệp tin hoặc bạn không có quyền');
  }

  // Bỏ qua nếu file đã lập chỉ mục đầy đủ với cùng contentHash và embeddingModel (0 lời gọi embedding)
  const currentModel = getCurrentEmbeddingModel();
  if (!options.force && isFileUpToDateForRag(file, currentModel)) {
    return file;
  }

  enqueueRagIndexing(file._id);
  file.ragStatus = 'pending';
  file.ragError = '';
  await file.save();

  return file;
};

module.exports = {
  indexFileForRag,
  enqueueRagIndexing,
  reindexFile,
  deleteFileChunks,
  copyFileChunks,
  isFileUpToDateForRag
};
