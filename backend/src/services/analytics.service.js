const mongoose = require('mongoose');
const File = require('../models/file.model');
const Folder = require('../models/folder.model');
const User = require('../models/user.model');
const AiUsageLog = require('../models/aiUsageLog.model');
const { UserAiQuota, SystemAiBudget } = require('../models/userAiQuota.model');
const {
  getBudgetConfig,
  getTodayDateKey,
  getNextDayResetInfo,
  checkMonthlyIndexQuota
} = require('./aiBudget.service');
const { formatFileSize } = require('./file.service');
const planService = require('./plan.service');
const { buildFormattedReportXlsx } = require('../utils/xlsxBuilder');

const LIMIT_BYTES = 10 * 1024 * 1024 * 1024; // 10 GB

const TYPE_NAMES = {
  document: { label: 'Tài liệu (Docs, PDF, Sheets)', color: '#3B82F6' },
  image: { label: 'Hình ảnh (Images)', color: '#10B981' },
  video: { label: 'Video', color: '#8B5CF6' },
  audio: { label: 'Âm thanh (Audio)', color: '#F59E0B' },
  archive: { label: 'Tệp nén (Archive)', color: '#EC4899' },
  other: { label: 'Khác', color: '#6B7280' }
};

const FEATURE_LABELS = {
  rag_chat: 'Hỏi đáp RAG',
  rag_embed_query: 'Embedding câu hỏi',
  rag_index: 'Lập chỉ mục RAG',
  classify: 'Phân loại tự động',
  compare: 'So sánh tài liệu'
};

/**
 * Helper dùng chung: phân bổ dung lượng theo loại tệp (cá nhân hoặc toàn hệ thống)
 */
const buildFileTypeBreakdown = async (matchFilter, baseSize) => {
  const typeAgg = await File.aggregate([
    { $match: matchFilter },
    {
      $project: {
        size: 1,
        extension: 1,
        mimeType: 1,
        typeGroup: {
          $switch: {
            branches: [
              {
                case: {
                  $or: [
                    { $regexMatch: { input: '$mimeType', regex: '^image/', options: 'i' } },
                    { $in: ['$extension', ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'bmp']] }
                  ]
                },
                then: 'image'
              },
              {
                case: {
                  $or: [
                    { $regexMatch: { input: '$mimeType', regex: 'pdf|word|excel|sheet|presentation|text', options: 'i' } },
                    { $in: ['$extension', ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'csv', 'md']] }
                  ]
                },
                then: 'document'
              },
              {
                case: {
                  $or: [
                    { $regexMatch: { input: '$mimeType', regex: '^video/', options: 'i' } },
                    { $in: ['$extension', ['mp4', 'mkv', 'avi', 'mov', 'wmv']] }
                  ]
                },
                then: 'video'
              },
              {
                case: {
                  $or: [
                    { $regexMatch: { input: '$mimeType', regex: '^audio/', options: 'i' } },
                    { $in: ['$extension', ['mp3', 'wav', 'flac', 'aac']] }
                  ]
                },
                then: 'audio'
              },
              {
                case: {
                  $in: ['$extension', ['zip', 'rar', '7z', 'tar', 'gz']]
                },
                then: 'archive'
              }
            ],
            default: 'other'
          }
        }
      }
    },
    {
      $group: {
        _id: '$typeGroup',
        count: { $sum: 1 },
        totalSize: { $sum: '$size' }
      }
    }
  ]);

  return Object.keys(TYPE_NAMES)
    .map((typeKey) => {
      const found = typeAgg.find((item) => item._id === typeKey);
      const size = found ? found.totalSize : 0;
      const count = found ? found.count : 0;
      return {
        type: typeKey,
        label: TYPE_NAMES[typeKey].label,
        color: TYPE_NAMES[typeKey].color,
        count,
        size,
        formattedSize: formatFileSize(size),
        percent: baseSize > 0 ? Math.round((size / baseSize) * 100) : 0
      };
    })
    .filter((item) => item.count > 0 || item.size > 0);
};

/**
 * Helper dùng chung: phân bổ tệp theo Danh mục thông minh AI (cá nhân hoặc toàn hệ thống)
 */
const buildCategoryBreakdown = async (matchFilter, baseFiles, limit = 12) => {
  const categoryAgg = await File.aggregate([
    { $match: matchFilter },
    {
      $group: {
        _id: '$aiCategory',
        count: { $sum: 1 },
        totalSize: { $sum: '$size' }
      }
    },
    { $sort: { count: -1 } },
    { $limit: limit }
  ]);

  return categoryAgg.map((cat) => ({
    name: cat._id || 'Chưa phân loại',
    count: cat.count,
    size: cat.totalSize,
    formattedSize: formatFileSize(cat.totalSize),
    percent: baseFiles > 0 ? Math.round((cat.count / baseFiles) * 100) : 0
  }));
};

/**
 * Thống kê chi tiết tài nguyên của người dùng cá nhân
 */
const getUserAnalytics = async (userId) => {
  const userObjectId = new mongoose.Types.ObjectId(userId);

  // 1. Thống kê tổng quan (Dung lượng, số file, thùng rác, dấu sao, thư mục)
  const [fileStats, totalFolders, totalStarred] = await Promise.all([
    File.aggregate([
      { $match: { user: userObjectId } },
      {
        $group: {
          _id: null,
          totalSize: { $sum: '$size' },
          totalFiles: { $sum: 1 },
          trashSize: {
            $sum: { $cond: [{ $eq: ['$isTrash', true] }, '$size', 0] }
          },
          trashFiles: {
            $sum: { $cond: [{ $eq: ['$isTrash', true] }, 1, 0] }
          },
          activeSize: {
            $sum: { $cond: [{ $eq: ['$isTrash', false] }, '$size', 0] }
          },
          activeFiles: {
            $sum: { $cond: [{ $eq: ['$isTrash', false] }, 1, 0] }
          }
        }
      }
    ]),
    Folder.countDocuments({ user: userObjectId, isTrash: false }),
    File.countDocuments({ user: userObjectId, isTrash: false, isStarred: true })
  ]);

  const fStats = fileStats[0] || {
    totalSize: 0,
    totalFiles: 0,
    trashSize: 0,
    trashFiles: 0,
    activeSize: 0,
    activeFiles: 0
  };

  const effectivePlan = await planService.getEffectiveUserPlan(userId);
  const dynamicLimitBytes = effectivePlan.planConfig.limits.storageBytes || LIMIT_BYTES;
  const usedBytes = fStats.totalSize;
  const percentage = dynamicLimitBytes > 0 ? Math.min(100, Math.round((usedBytes / dynamicLimitBytes) * 10000) / 100) : 0;

  // 2 & 3. Phân bổ theo loại tệp và Danh mục AI (song song)
  const activeMatch = { user: userObjectId, isTrash: false };
  const [fileTypeBreakdown, categoryBreakdown] = await Promise.all([
    buildFileTypeBreakdown(activeMatch, fStats.activeSize),
    buildCategoryBreakdown(activeMatch, fStats.activeFiles, 8)
  ]);

  // 4. Xu hướng tải lên theo thời gian (7 ngày qua)
  const sevenDaysAgo = new Date();
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);
  sevenDaysAgo.setHours(0, 0, 0, 0);

  const trendAgg = await File.aggregate([
    {
      $match: {
        user: userObjectId,
        createdAt: { $gte: sevenDaysAgo }
      }
    },
    {
      $group: {
        _id: {
          $dateToString: { format: '%Y-%m-%d', date: '$createdAt' }
        },
        count: { $sum: 1 },
        size: { $sum: '$size' }
      }
    },
    { $sort: { _id: 1 } }
  ]);

  // Tạo mảng đủ 7 ngày liên tục kể cả ngày có 0 file
  const timelineTrend = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const dateStr = d.toISOString().split('T')[0];
    const dayLabel = `${d.getDate()}/${d.getMonth() + 1}`;
    const found = trendAgg.find((t) => t._id === dateStr);

    timelineTrend.push({
      date: dateStr,
      label: dayLabel,
      count: found ? found.count : 0,
      size: found ? found.size : 0,
      formattedSize: formatFileSize(found ? found.size : 0)
    });
  }

  // 5. Top 5 tệp có dung lượng lớn nhất
  const largestFiles = await File.find({ user: userObjectId, isTrash: false })
    .sort({ size: -1 })
    .limit(5)
    .select('_id name size mimeType extension createdAt')
    .lean();

  return {
    overview: {
      usedBytes,
      usedFormatted: formatFileSize(usedBytes),
      limitBytes: dynamicLimitBytes,
      limitFormatted: planService.formatBytes(dynamicLimitBytes),
      planCode: effectivePlan.planCode,
      planName: effectivePlan.planConfig.name,
      isPro: effectivePlan.isPro,
      percentage,
      totalFiles: fStats.totalFiles,
      activeFiles: fStats.activeFiles,
      activeSize: fStats.activeSize,
      activeFormatted: formatFileSize(fStats.activeSize),
      trashFiles: fStats.trashFiles,
      trashSize: fStats.trashSize,
      trashFormatted: formatFileSize(fStats.trashSize),
      totalFolders,
      totalStarred
    },
    fileTypeBreakdown,
    categoryBreakdown,
    timelineTrend,
    largestFiles: largestFiles.map((f) => ({
      ...f,
      formattedSize: formatFileSize(f.size)
    }))
  };
};

/**
 * Thống kê toàn cảnh hệ thống (Dành riêng cho Quản trị viên)
 */
const getSystemAnalytics = async () => {
  const [totalUsers, activeUsers, systemFiles, totalFolders] = await Promise.all([
    User.countDocuments(),
    User.countDocuments({ isActive: true }),
    File.aggregate([
      {
        $group: {
          _id: null,
          totalSize: { $sum: '$size' },
          totalFiles: { $sum: 1 },
          activeSize: {
            $sum: { $cond: [{ $eq: ['$isTrash', false] }, '$size', 0] }
          },
          activeFiles: {
            $sum: { $cond: [{ $eq: ['$isTrash', false] }, 1, 0] }
          }
        }
      }
    ]),
    Folder.countDocuments({ isTrash: false })
  ]);

  const sysFiles = systemFiles[0] || { totalSize: 0, totalFiles: 0, activeSize: 0, activeFiles: 0 };

  // Chạy song song: Top users + Phân bổ loại tệp toàn hệ thống + Danh mục AI toàn hệ thống
  const [topUsersAgg, fileTypeBreakdown, categoryBreakdown] = await Promise.all([
    File.aggregate([
      {
        $group: {
          _id: '$user',
          totalSize: { $sum: '$size' },
          totalFiles: { $sum: 1 }
        }
      },
      { $sort: { totalSize: -1 } },
      { $limit: 10 },
      {
        $lookup: {
          from: 'users',
          localField: '_id',
          foreignField: '_id',
          as: 'userInfo'
        }
      },
      { $unwind: '$userInfo' },
      {
        $project: {
          _id: 1,
          totalSize: 1,
          totalFiles: 1,
          name: '$userInfo.name',
          email: '$userInfo.email',
          role: '$userInfo.role'
        }
      }
    ]),
    buildFileTypeBreakdown({ isTrash: false }, sysFiles.activeSize),
    buildCategoryBreakdown({ isTrash: false }, sysFiles.activeFiles, 12)
  ]);

  const topUsers = topUsersAgg.map((u) => ({
    _id: u._id,
    name: u.name,
    email: u.email,
    role: u.role,
    totalFiles: u.totalFiles,
    totalSize: u.totalSize,
    formattedSize: formatFileSize(u.totalSize),
    percentOfServer: sysFiles.totalSize > 0 ? Math.round((u.totalSize / sysFiles.totalSize) * 100) : 0
  }));

  return {
    overview: {
      totalUsers,
      activeUsers,
      totalFiles: sysFiles.totalFiles,
      activeFiles: sysFiles.activeFiles,
      activeFormatted: formatFileSize(sysFiles.activeSize),
      totalSize: sysFiles.totalSize,
      totalFormatted: formatFileSize(sysFiles.totalSize),
      totalFolders
    },
    fileTypeBreakdown,
    categoryBreakdown,
    topUsers
  };
};

/**
 * Xuất dữ liệu thống kê danh sách tệp tin dưới dạng CSV chuẩn UTF-8 (BOM)
 */
const exportFilesCsv = async (userId, role = 'user', scope = 'personal') => {
  const isSystem = role === 'admin' && scope === 'system';
  const filter = isSystem ? {} : { user: userId };

  const query = File.find(filter)
    .populate('folder', 'name')
    .sort({ createdAt: -1 });

  if (isSystem) {
    query.populate('user', 'name email');
  }

  const files = await query.lean();

  const escapeCsv = (val) => {
    if (val === null || val === undefined) return '""';
    const str = String(val).replace(/"/g, '""');
    return `"${str}"`;
  };

  const formatDate = (date) => {
    if (!date) return '';
    const d = new Date(date);
    return d.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
  };

  // Tiêu đề các cột
  const headers = [
    'STT',
    'Tên tệp tin',
    'Định dạng',
    'Kích thước',
    'Dung lượng (Bytes)',
    'Thư mục',
    'Phân loại AI',
    'Thẻ nhãn AI',
    'Trạng thái AI',
    'Trạng thái RAG',
    'Đánh dấu sao',
    'Trong thùng rác',
    'Ngày tạo',
    'Cập nhật lần cuối'
  ];

  if (isSystem) {
    headers.push('Chủ sở hữu (Email)', 'Họ tên chủ sở hữu');
  }

  const rows = files.map((file, idx) => {
    const row = [
      idx + 1,
      escapeCsv(file.name),
      escapeCsv(file.extension || ''),
      escapeCsv(formatFileSize(file.size)),
      file.size || 0,
      escapeCsv(file.folder?.name || 'Thư mục gốc'),
      escapeCsv(file.aiCategory || 'Chưa phân loại'),
      escapeCsv(Array.isArray(file.aiTags) ? file.aiTags.join(', ') : ''),
      escapeCsv(file.aiStatus || 'chưa xử lý'),
      escapeCsv(file.ragStatus || 'chưa lập chỉ mục'),
      file.isStarred ? 'Có' : 'Không',
      file.isTrash ? 'Có' : 'Không',
      escapeCsv(formatDate(file.createdAt)),
      escapeCsv(formatDate(file.updatedAt))
    ];

    if (isSystem) {
      row.push(escapeCsv(file.user?.email || ''), escapeCsv(file.user?.name || ''));
    }

    return row.join(',');
  });

  // Ký tự BOM (\uFEFF) và CRLF (\r\n) giúp Excel nhận diện chuẩn UTF-8 tiếng Việt và tách cột chính xác
  const headerLine = headers.map(escapeCsv).join(',');
  const csvContent = '\uFEFF' + [headerLine, ...rows].join('\r\n');
  const filename = isSystem
    ? `Bao_Cao_He_Thong_${Date.now()}.csv`
    : `Bao_Cao_Tai_Lieu_${Date.now()}.csv`;

  return {
    csvContent,
    filename,
    totalCount: files.length
  };
};

const AI_STATUS_LABELS = {
  completed: 'Hoàn tất',
  processing: 'Đang xử lý',
  pending: 'Chờ xử lý',
  failed: 'Thất bại',
  skipped: 'Bỏ qua'
};

const RAG_STATUS_LABELS = {
  indexed: 'Đã lập chỉ mục',
  indexing: 'Đang lập chỉ mục',
  pending: 'Chờ lập chỉ mục',
  failed: 'Thất bại',
  unsupported: 'Không hỗ trợ'
};

/**
 * Xuất báo cáo thống kê dưới dạng tệp Excel (.xlsx) chuẩn,
 * chia cột gọn gàng, có tiêu đề, độ rộng cột tự động, màu nền và 2 sheet (Danh sách tệp tin & Tổng quan)
 */
const exportFilesExcel = async (userId, role = 'user', scope = 'personal') => {
  const isSystem = role === 'admin' && scope === 'system';
  const filter = isSystem ? {} : { user: userId };

  const query = File.find(filter)
    .populate('folder', 'name')
    .sort({ createdAt: -1 });

  if (isSystem) {
    query.populate('user', 'name email');
  }

  const files = await query.lean();

  const formatDate = (date) => {
    if (!date) return '';
    const d = new Date(date);
    return d.toLocaleString('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  };

  const totalBytes = files.reduce((sum, f) => sum + (Number(f.size) || 0), 0);
  const activeCount = files.filter((f) => !f.isTrash).length;
  const trashCount = files.filter((f) => f.isTrash).length;
  const starredCount = files.filter((f) => f.isStarred && !f.isTrash).length;

  const columns = [
    { header: 'STT', width: 7, align: 'center', type: 'number' },
    { header: 'Tên tệp tin', width: 38, align: 'left' },
    { header: 'Định dạng', width: 11, align: 'center' },
    { header: 'Kích thước', width: 13, align: 'right' },
    { header: 'Dung lượng (Bytes)', width: 18, align: 'right', type: 'number' },
    { header: 'Thư mục', width: 18, align: 'left' },
    { header: 'Phân loại AI', width: 18, align: 'left' },
    { header: 'Thẻ nhãn AI', width: 38, align: 'left' },
    { header: 'Trạng thái AI', width: 15, align: 'center' },
    { header: 'Trạng thái RAG', width: 17, align: 'center' },
    { header: 'Gắn sao', width: 10, align: 'center' },
    { header: 'Thùng rác', width: 11, align: 'center' },
    { header: 'Ngày tạo', width: 19, align: 'center' },
    { header: 'Cập nhật lần cuối', width: 19, align: 'center' }
  ];

  if (isSystem) {
    columns.push(
      { header: 'Email chủ sở hữu', width: 26, align: 'left' },
      { header: 'Họ tên chủ sở hữu', width: 22, align: 'left' }
    );
  }

  const rows = files.map((file, idx) => {
    const row = [
      idx + 1,
      file.name || '',
      (file.extension || '').toUpperCase(),
      formatFileSize(file.size || 0),
      Number(file.size) || 0,
      file.folder?.name || 'Thư mục gốc',
      file.aiCategory || 'Chưa phân loại',
      Array.isArray(file.aiTags) ? file.aiTags.join(', ') : '',
      AI_STATUS_LABELS[file.aiStatus] || 'Chưa xử lý',
      RAG_STATUS_LABELS[file.ragStatus] || 'Chưa lập chỉ mục',
      file.isStarred ? 'Có' : 'Không',
      file.isTrash ? 'Có' : 'Không',
      formatDate(file.createdAt),
      formatDate(file.updatedAt)
    ];

    if (isSystem) {
      row.push(file.user?.email || '', file.user?.name || '');
    }

    return row;
  });

  const summaryRow = [
    '',
    `Tổng cộng: ${files.length} tệp tin`,
    '',
    formatFileSize(totalBytes),
    totalBytes,
    '',
    '',
    '',
    '',
    '',
    `${starredCount} sao`,
    `${trashCount} rác`,
    '',
    ''
  ];
  if (isSystem) {
    summaryRow.push('', '');
  }

  // Tổng hợp theo phân loại AI cho Sheet 2 (Tổng quan)
  const categoryMap = new Map();
  for (const f of files) {
    if (f.isTrash) continue;
    const cat = f.aiCategory || 'Chưa phân loại';
    const cur = categoryMap.get(cat) || { count: 0, size: 0 };
    cur.count += 1;
    cur.size += Number(f.size) || 0;
    categoryMap.set(cat, cur);
  }
  const categoryRows = Array.from(categoryMap.entries())
    .sort((a, b) => b[1].count - a[1].count)
    .map(([name, stat], idx) => [
      idx + 1,
      name,
      stat.count,
      formatFileSize(stat.size),
      activeCount > 0 ? `${Math.round((stat.count / activeCount) * 100)}%` : '0%'
    ]);

  const exportedAt = formatDate(new Date());
  const reportTitle = isSystem
    ? 'BÁO CÁO THỐNG KÊ TÀI LIỆU TOÀN HỆ THỐNG - DOCUFLOW'
    : 'BÁO CÁO THỐNG KÊ TÀI LIỆU CÁ NHÂN - DOCUFLOW';
  const reportSubtitle = `Ngày xuất: ${exportedAt}  |  Tổng số tệp: ${files.length} (${activeCount} hoạt động, ${trashCount} thùng rác)  |  Tổng dung lượng: ${formatFileSize(totalBytes)}`;

  const xlsxBuffer = buildFormattedReportXlsx([
    {
      name: 'Danh sách tệp tin',
      title: reportTitle,
      subtitle: reportSubtitle,
      columns,
      rows,
      summaryRow
    },
    {
      name: 'Tổng quan danh mục',
      title: 'TỔNG HỢP PHÂN BỔ THEO DANH MỤC AI',
      subtitle: reportSubtitle,
      columns: [
        { header: 'STT', width: 8, align: 'center', type: 'number' },
        { header: 'Danh mục AI', width: 30, align: 'left' },
        { header: 'Số lượng tệp', width: 16, align: 'right', type: 'number' },
        { header: 'Tổng dung lượng', width: 18, align: 'right' },
        { header: 'Tỷ lệ', width: 12, align: 'center' }
      ],
      rows: categoryRows,
      summaryRow: ['', 'Tổng tài liệu đang hoạt động', activeCount, formatFileSize(totalBytes), '100%']
    }
  ]);

  const filename = isSystem
    ? `Bao_Cao_He_Thong_${Date.now()}.xlsx`
    : `Bao_Cao_Tai_Lieu_${Date.now()}.xlsx`;

  return {
    xlsxBuffer,
    filename,
    totalCount: files.length
  };
};

/**
 * Helper dùng chung: tổng hợp log sử dụng AI từ AiUsageLog trong N ngày (7 hoặc 30 ngày, GMT+7).
 */
const aggregateAiUsageWindow = async (matchFilter, days, includeCost = false) => {
  const [summaryAgg, byFeatureAgg, byModelAgg, byDayAgg] = await Promise.all([
    AiUsageLog.aggregate([
      { $match: matchFilter },
      {
        $group: {
          _id: null,
          totalCalls: { $sum: 1 },
          successCalls: { $sum: { $cond: [{ $eq: ['$status', 'success'] }, 1, 0] } },
          errorCalls: { $sum: { $cond: [{ $eq: ['$status', 'error'] }, 1, 0] } },
          totalTokens: { $sum: '$totalTokens' },
          promptTokens: { $sum: '$promptTokens' },
          completionTokens: { $sum: '$completionTokens' },
          cachedTokens: { $sum: '$cachedTokens' },
          totalCostUsd: { $sum: '$estimatedCostUsd' },
          avgLatencyMs: { $avg: '$latencyMs' },
          cacheHits: { $sum: { $cond: [{ $eq: ['$meta.cacheHit', true] }, 1, 0] } },
          ragChatCalls: { $sum: { $cond: [{ $eq: ['$feature', 'rag_chat'] }, 1, 0] } },
          zeroCitationCount: {
            $sum: {
              $cond: [
                { $and: [{ $eq: ['$feature', 'rag_chat'] }, { $eq: ['$meta.citationCount', 0] }] },
                1,
                0
              ]
            }
          },
          fallbackCount: { $sum: { $cond: [{ $eq: ['$meta.fallbackUsed', true] }, 1, 0] } }
        }
      }
    ]),
    AiUsageLog.aggregate([
      { $match: matchFilter },
      {
        $group: {
          _id: '$feature',
          calls: { $sum: 1 },
          totalTokens: { $sum: '$totalTokens' },
          costUsd: { $sum: '$estimatedCostUsd' },
          avgLatencyMs: { $avg: '$latencyMs' }
        }
      },
      { $sort: { totalTokens: -1 } }
    ]),
    includeCost
      ? AiUsageLog.aggregate([
        { $match: matchFilter },
        {
          $group: {
            _id: '$model',
            calls: { $sum: 1 },
            totalTokens: { $sum: '$totalTokens' },
            costUsd: { $sum: '$estimatedCostUsd' }
          }
        },
        { $sort: { costUsd: -1, totalTokens: -1 } }
      ])
      : Promise.resolve([]),
    AiUsageLog.aggregate([
      { $match: matchFilter },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: '+07:00' } },
          calls: { $sum: 1 },
          totalTokens: { $sum: '$totalTokens' },
          promptTokens: { $sum: '$promptTokens' },
          completionTokens: { $sum: '$completionTokens' },
          costUsd: { $sum: '$estimatedCostUsd' },
          cacheHits: { $sum: { $cond: [{ $eq: ['$meta.cacheHit', true] }, 1, 0] } }
        }
      },
      { $sort: { _id: 1 } }
    ])
  ]);

  const raw = summaryAgg[0] || {
    totalCalls: 0,
    successCalls: 0,
    errorCalls: 0,
    totalTokens: 0,
    promptTokens: 0,
    completionTokens: 0,
    cachedTokens: 0,
    totalCostUsd: 0,
    avgLatencyMs: 0,
    cacheHits: 0,
    ragChatCalls: 0,
    zeroCitationCount: 0,
    fallbackCount: 0
  };

  const dayMap = new Map(byDayAgg.map((d) => [d._id, d]));
  const dailyTrend = [];
  const now = new Date();
  for (let i = days - 1; i >= 0; i -= 1) {
    const d = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
    const dateKey = getTodayDateKey(d);
    const [, mm, dd] = dateKey.split('-');
    const found = dayMap.get(dateKey);
    const item = {
      date: dateKey,
      label: `${Number(dd)}/${Number(mm)}`,
      calls: found ? found.calls : 0,
      totalTokens: found ? found.totalTokens : 0,
      promptTokens: found ? found.promptTokens : 0,
      completionTokens: found ? found.completionTokens : 0,
      cacheHits: found ? found.cacheHits : 0
    };
    if (includeCost) {
      item.costUsd = Number((found ? found.costUsd : 0).toFixed(5));
    }
    dailyTrend.push(item);
  }

  const totalTokensAll = raw.totalTokens || 0;
  const byFeature = byFeatureAgg.map((f) => {
    const row = {
      feature: f._id || 'unknown',
      label: FEATURE_LABELS[f._id] || f._id || 'Khác',
      calls: f.calls,
      totalTokens: f.totalTokens,
      percent: totalTokensAll > 0 ? Math.round((f.totalTokens / totalTokensAll) * 100) : 0,
      avgLatencyMs: Math.round(f.avgLatencyMs || 0)
    };
    if (includeCost) {
      row.costUsd = Number((f.costUsd || 0).toFixed(5));
    }
    return row;
  });

  const summary = {
    totalCalls: raw.totalCalls,
    successCalls: raw.successCalls,
    errorCalls: raw.errorCalls,
    totalTokens: raw.totalTokens,
    promptTokens: raw.promptTokens,
    completionTokens: raw.completionTokens,
    cachedTokens: raw.cachedTokens,
    cacheHits: raw.cacheHits,
    cacheHitRatio: raw.totalCalls > 0 ? Math.round((raw.cacheHits / raw.totalCalls) * 1000) / 10 : 0,
    zeroCitationCount: raw.zeroCitationCount,
    zeroCitationRatio: raw.ragChatCalls > 0 ? Math.round((raw.zeroCitationCount / raw.ragChatCalls) * 1000) / 10 : 0,
    avgLatencyMs: Math.round(raw.avgLatencyMs || 0)
  };

  if (includeCost) {
    summary.totalCostUsd = Number((raw.totalCostUsd || 0).toFixed(5));
    summary.avgCostPerDayUsd = Number(((raw.totalCostUsd || 0) / days).toFixed(5));
    summary.fallbackCount = raw.fallbackCount;
    summary.fallbackRatio = raw.ragChatCalls > 0 ? Math.round((raw.fallbackCount / raw.ragChatCalls) * 1000) / 10 : 0;
  }

  const byModel = includeCost
    ? byModelAgg.map((m) => ({
      model: m._id || 'unknown',
      calls: m.calls,
      totalTokens: m.totalTokens,
      costUsd: Number((m.costUsd || 0).toFixed(5))
    }))
    : [];

  return { summary, byFeature, byModel, dailyTrend };
};

/**
 * Thống kê sử dụng AI & hạn mức token cá nhân (không hiển thị chi phí USD)
 */
const getUserAiUsageAnalytics = async (userId, range = '7d') => {
  const days = range === '30d' ? 30 : 7;
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const userObjectId = new mongoose.Types.ObjectId(userId);
  const todayDate = getTodayDateKey();
  const budgetConfig = getBudgetConfig();
  const resetInfo = getNextDayResetInfo();

  const [agg, todayQuotaDoc, monthlyIndex, effectivePlan] = await Promise.all([
    aggregateAiUsageWindow({ user: userObjectId, createdAt: { $gte: since } }, days, false),
    UserAiQuota.findOne({ user: userObjectId, date: todayDate }).lean(),
    checkMonthlyIndexQuota(userObjectId),
    planService.getEffectiveUserPlan(userId)
  ]);

  const usedToday = todayQuotaDoc?.tokensUsed || 0;
  const reservedToday = todayQuotaDoc?.reservedTokens || 0;
  const questionsUsedToday = todayQuotaDoc?.questionsUsed || 0;
  const questionsLimitToday = effectivePlan.planConfig.limits.dailyAiQuestions || 0;
  const isUnlimited = effectivePlan.isPro || questionsLimitToday === 0;
  const questionsRemainingToday = isUnlimited ? null : Math.max(0, questionsLimitToday - questionsUsedToday);
  const limitToday = isUnlimited ? 0 : budgetConfig.dailyTokenLimitPerUser;
  const remainingToday = limitToday > 0 ? Math.max(0, limitToday - (usedToday + reservedToday)) : null;
  const percentUsed = isUnlimited
    ? 0
    : Math.min(100, Math.round((questionsUsedToday / Math.max(1, questionsLimitToday)) * 1000) / 10);

  return {
    range: days === 30 ? '30d' : '7d',
    days,
    quota: {
      planCode: effectivePlan.planCode,
      planName: effectivePlan.planConfig.name,
      isPro: effectivePlan.isPro,
      unlimited: isUnlimited,
      questionsUsedToday,
      questionsLimitToday,
      questionsRemainingToday,
      usedToday,
      reservedToday,
      limitToday,
      remainingToday,
      percentUsed,
      resetAt: resetInfo.resetAt,
      monthlyIndexUsed: monthlyIndex.used,
      monthlyIndexLimit: monthlyIndex.limit
    },
    summary: agg.summary,
    byFeature: agg.byFeature,
    dailyTrend: agg.dailyTrend
  };
};

/**
 * Thống kê chi phí, token & top user AI toàn hệ thống (Admin only)
 */
const getSystemAiUsageAnalytics = async (range = '7d') => {
  const days = range === '30d' ? 30 : 7;
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const todayDate = getTodayDateKey();
  const budgetConfig = getBudgetConfig();
  const resetInfo = getNextDayResetInfo();

  const [agg, todayBudgetDoc, topUsersAgg] = await Promise.all([
    aggregateAiUsageWindow({ createdAt: { $gte: since } }, days, true),
    SystemAiBudget.findOne({ date: todayDate }).lean(),
    AiUsageLog.aggregate([
      { $match: { createdAt: { $gte: since }, user: { $ne: null } } },
      {
        $group: {
          _id: '$user',
          calls: { $sum: 1 },
          totalTokens: { $sum: '$totalTokens' },
          costUsd: { $sum: '$estimatedCostUsd' }
        }
      },
      { $sort: { costUsd: -1, totalTokens: -1 } },
      { $limit: 10 },
      {
        $lookup: {
          from: 'users',
          localField: '_id',
          foreignField: '_id',
          as: 'userInfo'
        }
      },
      { $unwind: { path: '$userInfo', preserveNullAndEmptyArrays: true } },
      {
        $project: {
          _id: 1,
          calls: 1,
          totalTokens: 1,
          costUsd: 1,
          name: { $ifNull: ['$userInfo.name', 'Người dùng đã xóa'] },
          email: { $ifNull: ['$userInfo.email', ''] },
          role: { $ifNull: ['$userInfo.role', 'user'] }
        }
      }
    ])
  ]);

  const costTodayUsd = Number((todayBudgetDoc?.costUsd || 0).toFixed(5));
  const dailyBudgetUsd = budgetConfig.dailyBudgetUsd;
  const percentUsed = dailyBudgetUsd > 0 ? Math.min(100, Math.round((costTodayUsd / dailyBudgetUsd) * 1000) / 10) : 0;

  return {
    range: days === 30 ? '30d' : '7d',
    days,
    systemBudget: {
      date: todayDate,
      costTodayUsd,
      dailyBudgetUsd,
      percentUsed,
      tokensToday: todayBudgetDoc?.tokensUsed || 0,
      requestsToday: todayBudgetDoc?.requests || 0,
      alertRatio: budgetConfig.alertRatio,
      circuitBreakerTripped: dailyBudgetUsd > 0 && costTodayUsd >= dailyBudgetUsd,
      resetAt: resetInfo.resetAt
    },
    summary: agg.summary,
    byFeature: agg.byFeature,
    byModel: agg.byModel,
    dailyTrend: agg.dailyTrend,
    topUsers: topUsersAgg.map((u) => ({
      _id: u._id,
      name: u.name,
      email: u.email,
      role: u.role,
      calls: u.calls,
      totalTokens: u.totalTokens,
      costUsd: Number((u.costUsd || 0).toFixed(5))
    }))
  };
};

module.exports = {
  getUserAnalytics,
  getUserAiUsageAnalytics,
  getSystemAnalytics,
  getSystemAiUsageAnalytics,
  exportFilesCsv,
  exportFilesExcel
};
