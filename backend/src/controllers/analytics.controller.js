const analyticsService = require('../services/analytics.service');
const { sendSuccess } = require('../utils/apiResponse');
const ApiError = require('../utils/apiError');

/**
 * Lấy báo cáo thống kê cá nhân của người dùng hiện tại
 * GET /api/analytics/me
 */
const getMyAnalytics = async (req, res, next) => {
  try {
    const data = await analyticsService.getUserAnalytics(req.user._id);
    return sendSuccess(res, {
      message: 'Lấy dữ liệu thống kê cá nhân thành công',
      data
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Lấy báo cáo thống kê toàn hệ thống (Admin only)
 * GET /api/analytics/system
 */
const getSystemAnalytics = async (req, res, next) => {
  try {
    if (req.user.role !== 'admin') {
      throw new ApiError(403, 'Chỉ Quản trị viên mới có quyền xem thống kê toàn hệ thống');
    }

    const data = await analyticsService.getSystemAnalytics();
    return sendSuccess(res, {
      message: 'Lấy dữ liệu thống kê hệ thống thành công',
      data
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Xuất dữ liệu thống kê danh sách tệp tin dưới dạng tệp CSV
 * GET /api/analytics/export/csv?scope=personal|system
 */
const exportCsv = async (req, res, next) => {
  try {
    const scope = req.query.scope === 'system' && req.user.role === 'admin' ? 'system' : 'personal';
    const { csvContent, filename } = await analyticsService.exportFilesCsv(
      req.user._id,
      req.user.role,
      scope
    );

    const csvBuffer = Buffer.from(csvContent, 'utf8');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', csvBuffer.length);
    return res.status(200).send(csvBuffer);
  } catch (error) {
    next(error);
  }
};

/**
 * Xuất dữ liệu thống kê báo cáo dưới dạng tệp Excel (.xlsx) định dạng gọn gàng
 * GET /api/analytics/export/excel?scope=personal|system
 */
const exportExcel = async (req, res, next) => {
  try {
    const scope = req.query.scope === 'system' && req.user.role === 'admin' ? 'system' : 'personal';
    const { xlsxBuffer, filename } = await analyticsService.exportFilesExcel(
      req.user._id,
      req.user.role,
      scope
    );

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', xlsxBuffer.length);
    return res.status(200).send(xlsxBuffer);
  } catch (error) {
    next(error);
  }
};

/**
 * Lấy thống kê sử dụng AI & hạn mức token của người dùng hiện tại
 * GET /api/analytics/ai-usage?range=7d|30d
 */
const getMyAiUsage = async (req, res, next) => {
  try {
    const range = req.query.range === '30d' ? '30d' : '7d';
    const data = await analyticsService.getUserAiUsageAnalytics(req.user._id, range);
    return sendSuccess(res, {
      message: 'Lấy thống kê sử dụng AI cá nhân thành công',
      data
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Lấy thống kê chi phí & token AI toàn hệ thống (Admin only)
 * GET /api/analytics/system/ai-usage?range=7d|30d
 */
const getSystemAiUsage = async (req, res, next) => {
  try {
    if (req.user.role !== 'admin') {
      throw new ApiError(403, 'Chỉ Quản trị viên mới có quyền xem thống kê AI toàn hệ thống');
    }
    const range = req.query.range === '30d' ? '30d' : '7d';
    const data = await analyticsService.getSystemAiUsageAnalytics(range);
    return sendSuccess(res, {
      message: 'Lấy thống kê sử dụng AI toàn hệ thống thành công',
      data
    });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  getMyAnalytics,
  getMyAiUsage,
  getSystemAnalytics,
  getSystemAiUsage,
  exportCsv,
  exportExcel
};
