const express = require('express');
const router = express.Router();
const analyticsController = require('../controllers/analytics.controller');
const { verifyAuth, authorize } = require('../middlewares/auth.middleware');

// Toàn bộ API thống kê đều yêu cầu đăng nhập
router.use(verifyAuth);

/**
 * @route   GET /api/analytics/me
 * @desc    Lấy thống kê dung lượng & tài liệu của người dùng hiện tại
 * @access  Private
 */
router.get('/me', analyticsController.getMyAnalytics);

/**
 * @route   GET /api/analytics/ai-usage?range=7d|30d
 * @desc    Lấy thống kê sử dụng AI & hạn mức token của người dùng hiện tại
 * @access  Private
 */
router.get('/ai-usage', analyticsController.getMyAiUsage);

/**
 * @route   GET /api/analytics/system
 * @desc    Lấy thống kê toàn cảnh hệ thống (Admin only)
 * @access  Private/Admin
 */
router.get('/system', authorize('admin'), analyticsController.getSystemAnalytics);

/**
 * @route   GET /api/analytics/system/ai-usage?range=7d|30d
 * @desc    Lấy thống kê chi phí, token & top user AI toàn hệ thống (Admin only)
 * @access  Private/Admin
 */
router.get('/system/ai-usage', authorize('admin'), analyticsController.getSystemAiUsage);

/**
 * @route   GET /api/analytics/export/csv
 * @desc    Xuất danh sách tệp tin báo cáo thống kê dưới dạng CSV
 * @access  Private
 */
router.get('/export/csv', analyticsController.exportCsv);

/**
 * @route   GET /api/analytics/export/excel
 * @desc    Xuất báo cáo thống kê định dạng Excel (.xlsx) chuẩn cột & có định dạng bảng
 * @access  Private
 */
router.get('/export/excel', analyticsController.exportExcel);

module.exports = router;
