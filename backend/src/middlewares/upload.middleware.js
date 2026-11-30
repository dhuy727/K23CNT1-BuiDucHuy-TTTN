const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const ApiError = require('../utils/apiError');
const planService = require('../services/plan.service');

// Thư mục lưu trữ file tải lên
const UPLOAD_DIR = path.resolve(__dirname, '../../uploads');

// Tự động khởi tạo thư mục lưu trữ nếu chưa tồn tại
if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

// Cấu hình lưu trữ file trên đĩa (Disk Storage)
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    // Đảm bảo thư mục luôn tồn tại
    if (!fs.existsSync(UPLOAD_DIR)) {
      fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    }
    cb(null, UPLOAD_DIR);
  },
  filename: (req, file, cb) => {
    // Tạo tên file ngẫu nhiên duy nhất tránh trùng lặp: timestamp-randomHex.ext
    const ext = path.extname(file.originalname).toLowerCase();
    const uniqueSuffix = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}`;
    cb(null, `${uniqueSuffix}${ext}`);
  }
});

// Giới hạn kỹ thuật tối đa ở tầng Multer (5GB/tệp, tối đa 200 tệp/request cho Pro; hạn mức gói Free được kiểm tra động bên dưới)
const MAX_TECHNICAL_FILE_SIZE = 5 * 1024 * 1024 * 1024; // 5GB
const MAX_TECHNICAL_BATCH_FILES = 200;

const upload = multer({
  storage,
  limits: {
    fileSize: MAX_TECHNICAL_FILE_SIZE
  }
});

/**
 * Xóa các tệp tạm đã lưu trên đĩa khi request bị từ chối vì vượt hạn mức gói
 */
const cleanupTempFiles = async (files = []) => {
  const list = Array.isArray(files) ? files : [files];
  await Promise.allSettled(
    list
      .filter((f) => f && f.path && fs.existsSync(f.path))
      .map((f) => fs.promises.unlink(f.path))
  );
};

/**
 * Kiểm tra hạn mức số tệp/lần và kích thước mỗi tệp theo gói dịch vụ của user
 */
const enforceUploadPlanLimits = async (req, files = []) => {
  if (!req.user?._id || !files.length) return;

  const effective = await planService.getEffectiveUserPlan(req.user._id);
  const { limits } = effective.planConfig;

  // 1. Kiểm tra số lượng tệp tối đa mỗi lần tải lên (Free: 10 tệp, Pro: 0 = không giới hạn)
  if (limits.maxFilesPerUpload > 0 && files.length > limits.maxFilesPerUpload) {
    await cleanupTempFiles(files);
    throw new ApiError(
      403,
      `Gói ${effective.planConfig.name} chỉ cho phép tải tối đa ${limits.maxFilesPerUpload} tệp mỗi lần (bạn đang chọn ${files.length} tệp). Nâng cấp Pro để tải lên không giới hạn.`,
      {
        code: 'UPLOAD_BATCH_LIMIT_EXCEEDED',
        details: {
          planCode: effective.planCode,
          limit: limits.maxFilesPerUpload,
          attempted: files.length
        }
      }
    );
  }

  // 2. Kiểm tra kích thước tối đa mỗi tệp (Free: 100MB, Pro: 0 = không giới hạn)
  if (limits.maxFileSizeBytes > 0) {
    const oversized = files.find((f) => f.size > limits.maxFileSizeBytes);
    if (oversized) {
      await cleanupTempFiles(files);
      const limitStr = planService.formatBytes(limits.maxFileSizeBytes);
      const fileStr = planService.formatBytes(oversized.size);
      throw new ApiError(
        403,
        `Tệp "${oversized.originalname}" (${fileStr}) vượt quá giới hạn ${limitStr}/tệp của gói ${effective.planConfig.name}. Nâng cấp Pro để tải tệp không giới hạn kích thước.`,
        {
          code: 'FILE_SIZE_LIMIT_EXCEEDED',
          details: {
            planCode: effective.planCode,
            fileName: oversized.originalname,
            fileSize: oversized.size,
            limitBytes: limits.maxFileSizeBytes,
            limitFormatted: limitStr
          }
        }
      );
    }
  }
};

/**
 * Khôi phục tên tệp tiếng Việt chuẩn UTF-8 khi bị Busboy/Multer giải mã nhầm theo latin1
 */
const fixUtf8Filename = (filename) => {
  if (!filename || typeof filename !== 'string') return '';
  try {
    // Nếu filename chứa chuỗi byte UTF-8 bị đọc nhầm theo latin1 (chứa Ã, áº, vv), chuyển đổi về UTF-8 chuẩn
    const converted = Buffer.from(filename, 'latin1').toString('utf8');
    // Kiểm tra xem chuỗi converted có hợp lệ không (không chứa ký tự thay thế lỗi \ufffd)
    if (!converted.includes('\ufffd')) {
      return converted;
    }
  } catch (err) {
    // Nếu có lỗi, giữ nguyên
  }
  return filename;
};

/**
 * Middleware bọc upload 1 file đơn lẻ (field: 'file') kèm xử lý lỗi Multer
 */
const uploadSingle = (req, res, next) => {
  const handler = upload.single('file');

  handler(req, res, async (err) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return next(new ApiError(400, 'Kích thước tệp tin vượt quá giới hạn tối đa hệ thống (5GB)', { code: 'FILE_SIZE_LIMIT_EXCEEDED' }));
      }
      return next(new ApiError(400, `Lỗi tải tệp: ${err.message}`));
    } else if (err) {
      return next(new ApiError(400, `Lỗi không xác định khi tải tệp: ${err.message}`));
    }
    if (req.file) {
      req.file.originalname = fixUtf8Filename(req.file.originalname);
      try {
        await enforceUploadPlanLimits(req, [req.file]);
      } catch (limitErr) {
        return next(limitErr);
      }
    }
    next();
  });
};

/**
 * Middleware bọc upload nhiều file cùng lúc (field: 'files', kiểm tra động theo gói Free/Pro)
 */
const uploadMultiple = (req, res, next) => {
  const handler = upload.array('files', MAX_TECHNICAL_BATCH_FILES);

  handler(req, res, async (err) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return next(new ApiError(400, 'Một trong các tệp tin vượt quá giới hạn tối đa hệ thống (5GB)', { code: 'FILE_SIZE_LIMIT_EXCEEDED' }));
      }
      if (err.code === 'LIMIT_UNEXPECTED_FILE') {
        return next(new ApiError(400, `Số lượng tệp tin tải lên vượt quá giới hạn kỹ thuật (${MAX_TECHNICAL_BATCH_FILES} tệp/lần)`, { code: 'UPLOAD_BATCH_LIMIT_EXCEEDED' }));
      }
      return next(new ApiError(400, `Lỗi tải tệp: ${err.message}`));
    } else if (err) {
      return next(new ApiError(400, `Lỗi không xác định khi tải tệp: ${err.message}`));
    }
    if (req.files && Array.isArray(req.files)) {
      req.files.forEach((file) => {
        file.originalname = fixUtf8Filename(file.originalname);
      });
      try {
        await enforceUploadPlanLimits(req, req.files);
      } catch (limitErr) {
        return next(limitErr);
      }
    }
    next();
  });
};

module.exports = {
  UPLOAD_DIR,
  fixUtf8Filename,
  cleanupTempFiles,
  uploadSingle,
  uploadMultiple
};
