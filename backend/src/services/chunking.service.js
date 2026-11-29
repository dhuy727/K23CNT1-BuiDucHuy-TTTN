/**
 * Dịch vụ băm nhỏ văn bản (Semantic Text Chunking) cho RAG
 */

const crypto = require('crypto');

const DEFAULT_CHUNK_SIZE = 1200; // ~300 tokens
const DEFAULT_CHUNK_OVERLAP = 200; // ~50 tokens
const MIN_CHUNK_SIZE = 100; // bỏ qua các mẩu vụn quá ngắn

const computeChunkHash = (text = '') =>
  crypto.createHash('sha1').update(String(text || '').trim()).digest('hex');

/**
 * Loại bỏ header/footer lặp lại trên >50% số trang (áp dụng khi tài liệu có từ 3 trang trở lên).
 */
const stripRepeatedHeadersFooters = (pages = []) => {
  if (!Array.isArray(pages) || pages.length < 3) return pages;

  const linePageCounts = new Map();
  const pageLinesList = pages.map((page) => {
    const lines = String(page?.text || '').split('\n');
    const seenOnPage = new Set();
    for (const rawLine of lines) {
      const norm = rawLine.trim().replace(/\s+/g, ' ');
      if (!norm || norm.length > 120) continue;
      if (!seenOnPage.has(norm)) {
        seenOnPage.add(norm);
        linePageCounts.set(norm, (linePageCounts.get(norm) || 0) + 1);
      }
    }
    return lines;
  });

  const threshold = pages.length * 0.5;
  const repeatedLines = new Set();
  for (const [line, count] of linePageCounts.entries()) {
    if (count > threshold) {
      repeatedLines.add(line);
    }
  }

  if (repeatedLines.size === 0) return pages;

  return pages
    .map((page, idx) => {
      const cleanedText = pageLinesList[idx]
        .filter((rawLine) => {
          const norm = rawLine.trim().replace(/\s+/g, ' ');
          return !repeatedLines.has(norm);
        })
        .join('\n')
        .trim();
      return { ...page, text: cleanedText };
    })
    .filter((page) => page.text.length > 0);
};

/**
 * Nhận diện chunk ít giá trị (chỉ có số trang, dấu chấm mục lục, ký tự nhiễu) để không tốn tiền embed.
 */
const isLowValueChunk = (text = '') => {
  const trimmed = String(text || '').trim();
  if (trimmed.length < 30) return true;

  // Bỏ qua chunk mục lục nhiều dấu chấm lặp (vd: "Chương 1 ........ 5")
  const dotRuns = (trimmed.match(/\.{4,}/g) || []).length;
  const lines = trimmed.split('\n').filter((l) => l.trim().length > 0);
  if (lines.length >= 3 && dotRuns >= Math.ceil(lines.length * 0.6)) {
    return true;
  }

  const nonSpace = trimmed.replace(/\s+/g, '');
  if (!nonSpace.length) return true;
  const letters = (nonSpace.match(/\p{L}/gu) || []).length;
  return letters / nonSpace.length < 0.25;
};

// Số ký tự trung bình trên 1 token. Hiệu chỉnh bằng: node scripts/calibrate-token-estimate.js
// rồi đặt AI_TOKEN_CHARS_RATIO trong .env (không cần sửa code).
const DEFAULT_CHARS_PER_TOKEN = 3.8;

const getCharsPerToken = () => {
  const ratio = parseFloat(process.env.AI_TOKEN_CHARS_RATIO);
  return Number.isFinite(ratio) && ratio > 0.5 ? ratio : DEFAULT_CHARS_PER_TOKEN;
};

const estimateTokens = (text) => {
  if (!text) return 0;
  // Ước tính số token cho tiếng Việt và tiếng Anh (mặc định ~3.8 ký tự / token)
  return Math.ceil(String(text).length / getCharsPerToken());
};

const extractSectionTitle = (text) => {
  if (!text) return '';
  const lines = text.trim().split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('#') || trimmed.length < 80) {
      return trimmed.replace(/^[#*\s-]+/, '').slice(0, 100);
    }
    break;
  }
  return '';
};

/**
 * Thuật toán tách đoạn Recursive Text Splitter
 */
const splitTextRecursively = (text, targetSize = DEFAULT_CHUNK_SIZE, overlap = DEFAULT_CHUNK_OVERLAP) => {
  if (!text || text.length <= targetSize) {
    return text && text.trim().length >= MIN_CHUNK_SIZE ? [text.trim()] : (text ? [text.trim()] : []);
  }

  const separators = ['\n\n# ', '\n\n', '\n', '. ', '! ', '? ', '; ', ' '];
  const chunks = [];

  const splitRecursive = (str, sepIndex = 0) => {
    if (str.length <= targetSize) {
      if (str.trim().length >= MIN_CHUNK_SIZE) {
        chunks.push(str.trim());
      }
      return;
    }

    if (sepIndex >= separators.length) {
      // Nếu đã thử mọi dấu phân tách mà vẫn dài hơn targetSize -> cắt thô
      for (let i = 0; i < str.length; i += (targetSize - overlap)) {
        const piece = str.slice(i, i + targetSize).trim();
        if (piece.length >= MIN_CHUNK_SIZE) {
          chunks.push(piece);
        }
      }
      return;
    }

    const sep = separators[sepIndex];
    const parts = str.split(sep);

    if (parts.length === 1) {
      // Không tìm thấy separator này trong chuỗi -> thử separator tiếp theo
      splitRecursive(str, sepIndex + 1);
      return;
    }

    let currentChunk = '';
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const partWithSep = i < parts.length - 1 ? part + sep : part;

      if ((currentChunk + partWithSep).length <= targetSize) {
        currentChunk += partWithSep;
      } else {
        if (currentChunk.trim().length >= MIN_CHUNK_SIZE) {
          chunks.push(currentChunk.trim());
          // Tạo overlap bằng cách lấy đuôi của chunk hiện tại
          const overlapText = currentChunk.slice(Math.max(0, currentChunk.length - overlap));
          currentChunk = overlapText + partWithSep;
        } else {
          // Đoạn hiện tại quá dài hoặc chưa có gì -> đệ quy xuống cấp phân tách nhỏ hơn
          if (partWithSep.length > targetSize) {
            splitRecursive(partWithSep, sepIndex + 1);
            currentChunk = '';
          } else {
            currentChunk = partWithSep;
          }
        }
      }
    }

    if (currentChunk.trim().length >= MIN_CHUNK_SIZE) {
      chunks.push(currentChunk.trim());
    }
  };

  splitRecursive(text, 0);

  // Loại bỏ các chunk trùng lặp liên tiếp do overlap
  const uniqueChunks = [];
  for (const c of chunks) {
    if (!uniqueChunks.includes(c)) {
      uniqueChunks.push(c);
    }
  }

  return uniqueChunks;
};

/**
 * Phân tích và tạo danh sách chunks từ tài liệu đã trích xuất
 */
const createChunksFromDocument = ({ pages = [], fullText = '' }, options = {}) => {
  const targetSize = options.chunkSize || DEFAULT_CHUNK_SIZE;
  const overlap = options.overlap || DEFAULT_CHUNK_OVERLAP;
  const filterNoise = options.filterNoise !== false;

  const rawResults = [];
  const cleanedPages = filterNoise ? stripRepeatedHeadersFooters(pages) : pages;

  if (cleanedPages && cleanedPages.length > 0) {
    // Có phân tách theo trang (ví dụ PDF)
    cleanedPages.forEach((page) => {
      const pageChunks = splitTextRecursively(page.text, targetSize, overlap);
      pageChunks.forEach((chunkText) => {
        rawResults.push({
          content: chunkText,
          contentHash: computeChunkHash(chunkText),
          pageNumber: page.pageNumber || 1,
          sectionTitle: extractSectionTitle(chunkText),
          tokenCount: estimateTokens(chunkText)
        });
      });
    });
  } else if (fullText) {
    // Không có trang rõ ràng (DOCX, TXT)
    const textChunks = splitTextRecursively(fullText, targetSize, overlap);
    textChunks.forEach((chunkText) => {
      rawResults.push({
        content: chunkText,
        contentHash: computeChunkHash(chunkText),
        pageNumber: 1,
        sectionTitle: extractSectionTitle(chunkText),
        tokenCount: estimateTokens(chunkText)
      });
    });
  }

  // Lọc bỏ các chunk vô nghĩa; nếu mọi chunk đều bị lọc thì giữ lại bản gốc để không làm rỗng tài liệu ngắn
  const filtered = filterNoise ? rawResults.filter((c) => !isLowValueChunk(c.content)) : rawResults;
  const finalList = filtered.length > 0 ? filtered : rawResults;

  return finalList.map((item, idx) => ({
    ...item,
    chunkIndex: idx
  }));
};

module.exports = {
  DEFAULT_CHUNK_SIZE,
  DEFAULT_CHUNK_OVERLAP,
  DEFAULT_CHARS_PER_TOKEN,
  getCharsPerToken,
  estimateTokens,
  computeChunkHash,
  stripRepeatedHeadersFooters,
  isLowValueChunk,
  splitTextRecursively,
  createChunksFromDocument
};
