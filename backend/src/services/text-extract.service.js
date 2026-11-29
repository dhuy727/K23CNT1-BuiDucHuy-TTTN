const mammoth = require('mammoth');
const path = require('path');
const storageService = require('./storage.service');
const ocrService = require('./ocr.service');
const { extractSpreadsheetFromBuffer } = require('../utils/xlsxBuilder');

const MAX_EXTRACT_CHARS = 15000;
const UNSUPPORTED_MESSAGE = 'Không trích xuất được nội dung';

class UnsupportedExtractError extends Error {
  constructor(message = UNSUPPORTED_MESSAGE) {
    super(message);
    this.name = 'UnsupportedExtractError';
    this.code = 'UNSUPPORTED';
  }
}

const TEXT_EXTENSIONS = new Set(['txt', 'md', 'markdown']);
const DOCX_EXTENSIONS = new Set(['docx']);
const EXCEL_EXTENSIONS = new Set(['xlsx', 'xls', 'csv']);
const PDF_EXTENSIONS = new Set(['pdf']);

const normalizeExtension = (file) => {
  const fromName = path.extname(file?.name || file?.originalName || file?.storagePath || '')
    .replace('.', '')
    .toLowerCase();
  return (file?.extension || fromName || '').toLowerCase().replace(/^\./, '');
};

const isSupportedExtractType = (file) => {
  const ext = normalizeExtension(file);
  return (
    PDF_EXTENSIONS.has(ext) ||
    DOCX_EXTENSIONS.has(ext) ||
    EXCEL_EXTENSIONS.has(ext) ||
    TEXT_EXTENSIONS.has(ext) ||
    ocrService.isImageFile(ext)
  );
};

const clipText = (text) => {
  const normalized = String(text || '')
    .replace(/\u0000/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (normalized.length <= MAX_EXTRACT_CHARS) {
    return normalized;
  }
  return normalized.slice(0, MAX_EXTRACT_CHARS);
};

const readPdfText = async (buffer) => {
  const pdfParse = require('pdf-parse');
  const result = await pdfParse(buffer);
  return result?.text || '';
};

const readDocxText = async (buffer) => {
  const result = await mammoth.extractRawText({ buffer });
  return result?.value || '';
};

const readPlainText = (buffer) => {
  return buffer.toString('utf8');
};

const extractText = async (file) => {
  if (!file) {
    throw new UnsupportedExtractError(UNSUPPORTED_MESSAGE);
  }

  const ext = normalizeExtension(file);
  if (!isSupportedExtractType(file)) {
    throw new UnsupportedExtractError(UNSUPPORTED_MESSAGE);
  }

  let buffer;
  try {
    buffer = await storageService.getFileBuffer(file);
  } catch (err) {
    throw new Error(`Không thể đọc dữ liệu file để trích xuất nội dung: ${err.message}`);
  }

  let raw = '';
  if (PDF_EXTENSIONS.has(ext)) {
    raw = await readPdfText(buffer);
  } else if (DOCX_EXTENSIONS.has(ext)) {
    raw = await readDocxText(buffer);
  } else if (EXCEL_EXTENSIONS.has(ext)) {
    const parsed = extractSpreadsheetFromBuffer(buffer, ext, '');
    raw = parsed.plainText || '';
  } else if (TEXT_EXTENSIONS.has(ext)) {
    raw = readPlainText(buffer);
  } else if (ocrService.isImageFile(ext)) {
    raw = await ocrService.extractTextFromImageBuffer(buffer);
  } else {
    throw new UnsupportedExtractError(UNSUPPORTED_MESSAGE);
  }

  return clipText(raw);
};

const MAX_RAG_EXTRACT_CHARS = 1000000;
const DEFAULT_RAG_MAX_INDEX_CHARS = 200000;
const DEFAULT_RAG_MAX_INDEX_PAGES = 300;

const sanitizeText = (text) => {
  return String(text || '')
    .replace(/\u0000/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
};

/**
 * Áp dụng giới hạn số trang và số ký tự tối đa cho tài liệu trước khi chunking/embedding.
 */
const applyRagExtractLimits = (pages = [], { maxChars, maxPages } = {}) => {
  const effectiveMaxChars = Math.min(
    MAX_RAG_EXTRACT_CHARS,
    Math.max(1000, Number(maxChars) || parseInt(process.env.RAG_MAX_INDEX_CHARS_PER_FILE, 10) || DEFAULT_RAG_MAX_INDEX_CHARS)
  );
  const effectiveMaxPages = Math.max(
    1,
    Number(maxPages) || parseInt(process.env.RAG_MAX_INDEX_PAGES_PER_FILE, 10) || DEFAULT_RAG_MAX_INDEX_PAGES
  );

  const originalTotalPages = pages.length || 1;
  const originalChars = pages.reduce((sum, p) => sum + String(p.text || '').length, 0);

  const limitedPages = [];
  let accChars = 0;
  let truncatedByPages = false;
  let truncatedByChars = false;

  for (let i = 0; i < pages.length; i += 1) {
    if (i >= effectiveMaxPages) {
      truncatedByPages = true;
      break;
    }

    const p = pages[i];
    const text = String(p.text || '');
    const remaining = effectiveMaxChars - accChars;
    if (remaining <= 0) {
      truncatedByChars = true;
      break;
    }

    if (text.length <= remaining) {
      limitedPages.push({ pageNumber: p.pageNumber, text });
      accChars += text.length;
    } else {
      limitedPages.push({ pageNumber: p.pageNumber, text: text.slice(0, remaining) });
      accChars += remaining;
      truncatedByChars = true;
      break;
    }
  }

  const truncated = truncatedByPages || truncatedByChars;
  let truncationReason = '';
  if (truncated) {
    truncationReason = `Chỉ lập chỉ mục phần đầu (${accChars.toLocaleString('vi-VN')}/${originalChars.toLocaleString('vi-VN')} ký tự, ${limitedPages.length}/${originalTotalPages} trang) do vượt giới hạn ${effectiveMaxChars.toLocaleString('vi-VN')} ký tự hoặc ${effectiveMaxPages} trang/tệp.`;
  }

  return {
    pages: limitedPages,
    fullText: limitedPages.map((p) => p.text).join('\n\n'),
    totalPages: limitedPages.length || 1,
    originalTotalPages,
    originalChars,
    indexedChars: accChars,
    truncated,
    truncationReason
  };
};

/**
 * Trích xuất toàn văn bản kèm thông tin trang phục vụ RAG chunking
 */
const extractDocumentForRag = async (file, options = {}) => {
  if (!file) {
    throw new UnsupportedExtractError(UNSUPPORTED_MESSAGE);
  }

  const ext = normalizeExtension(file);
  if (!isSupportedExtractType(file)) {
    throw new UnsupportedExtractError(UNSUPPORTED_MESSAGE);
  }

  let buffer;
  try {
    buffer = await storageService.getFileBuffer(file);
  } catch (err) {
    throw new Error(`Không thể đọc dữ liệu file để trích xuất nội dung: ${err.message}`);
  }

  const pages = [];
  let fullText = '';

  if (PDF_EXTENSIONS.has(ext)) {
    const pdfParse = require('pdf-parse');
    const result = await pdfParse(buffer);
    const rawPdf = result?.text || '';

    const rawPages = rawPdf.split('\f');
    rawPages.forEach((pText, idx) => {
      const clean = sanitizeText(pText);
      if (clean) {
        pages.push({
          pageNumber: idx + 1,
          text: clean
        });
      }
    });

    fullText = pages.map((p) => p.text).join('\n\n');
  } else if (DOCX_EXTENSIONS.has(ext)) {
    const raw = await readDocxText(buffer);
    fullText = sanitizeText(raw);
    if (fullText) {
      pages.push({ pageNumber: 1, text: fullText });
    }
  } else if (EXCEL_EXTENSIONS.has(ext)) {
    const parsed = extractSpreadsheetFromBuffer(buffer, ext, '');
    fullText = sanitizeText(parsed.plainText || '');
    if (fullText) {
      pages.push({ pageNumber: 1, text: fullText });
    }
  } else if (TEXT_EXTENSIONS.has(ext)) {
    const raw = readPlainText(buffer);
    fullText = sanitizeText(raw);
    if (fullText) {
      pages.push({ pageNumber: 1, text: fullText });
    }
  } else if (ocrService.isImageFile(ext)) {
    const raw = await ocrService.extractTextFromImageBuffer(buffer);
    fullText = sanitizeText(raw);
    if (fullText) {
      pages.push({ pageNumber: 1, text: fullText });
    }
  } else {
    throw new UnsupportedExtractError(UNSUPPORTED_MESSAGE);
  }

  const limited = applyRagExtractLimits(pages, options);

  return {
    ...limited,
    extension: ext
  };
};

module.exports = {
  MAX_EXTRACT_CHARS,
  MAX_RAG_EXTRACT_CHARS,
  DEFAULT_RAG_MAX_INDEX_CHARS,
  DEFAULT_RAG_MAX_INDEX_PAGES,
  UNSUPPORTED_MESSAGE,
  UnsupportedExtractError,
  isSupportedExtractType,
  applyRagExtractLimits,
  extractText,
  extractDocumentForRag
};
