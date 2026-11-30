const planService = require('../services/plan.service');
const subscriptionService = require('../services/subscription.service');
const { sendSuccess } = require('../utils/apiResponse');

const getPlans = async (req, res, next) => {
  try {
    const plans = await planService.getPlansList();
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Lấy danh sách gói dịch vụ thành công',
      data: plans
    });
  } catch (err) {
    return next(err);
  }
};

const getMyBillingSummary = async (req, res, next) => {
  try {
    const summary = await planService.getUserQuotaSummary(req.user._id);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Lấy thông tin gói & hạn mức thành công',
      data: summary
    });
  } catch (err) {
    return next(err);
  }
};

const createCheckout = async (req, res, next) => {
  try {
    const { billingCycle, provider } = req.body || {};
    const data = await subscriptionService.createMockCheckout(req.user._id, { billingCycle, provider });
    return sendSuccess(res, {
      statusCode: 201,
      message: 'Khởi tạo đơn thanh toán giả lập thành công',
      data
    });
  } catch (err) {
    return next(err);
  }
};

const confirmCheckout = async (req, res, next) => {
  try {
    const { orderCode } = req.params;
    const { outcome } = req.body || {};
    const data = await subscriptionService.confirmMockPayment(req.user._id, orderCode, { outcome });
    const msg =
      outcome === 'failed'
        ? 'Giao dịch giả lập thất bại'
        : outcome === 'cancelled'
          ? 'Đã hủy đơn thanh toán'
          : 'Thanh toán thành công! Gói Pro đã được kích hoạt';
    return sendSuccess(res, {
      statusCode: 200,
      message: msg,
      data
    });
  } catch (err) {
    return next(err);
  }
};

const getMyTransactions = async (req, res, next) => {
  try {
    const { page, limit } = req.query;
    const result = await subscriptionService.getUserTransactions(req.user._id, { page, limit });
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Lấy lịch sử giao dịch thành công',
      data: result.items,
      metadata: result.pagination
    });
  } catch (err) {
    return next(err);
  }
};

const adminUpdatePlan = async (req, res, next) => {
  try {
    const { code } = req.params;
    const updated = await planService.updatePlanConfig(code, req.body, req.user._id);
    return sendSuccess(res, {
      statusCode: 200,
      message: `Cập nhật cấu hình gói ${updated.name} thành công`,
      data: updated
    });
  } catch (err) {
    return next(err);
  }
};

const adminResetPlans = async (req, res, next) => {
  try {
    const plans = await planService.resetDefaultPlans(req.user._id);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Đã khôi phục cấu hình gói Free & Pro về mặc định',
      data: plans
    });
  } catch (err) {
    return next(err);
  }
};

const adminUpdateUserSubscription = async (req, res, next) => {
  try {
    const { userId } = req.params;
    const { plan, durationDays, note } = req.body || {};
    const data = await subscriptionService.adminUpdateUserSubscription(req.user._id, userId, {
      plan,
      durationDays,
      note
    });
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Cập nhật gói dịch vụ cho người dùng thành công',
      data
    });
  } catch (err) {
    return next(err);
  }
};

const adminGetBillingOverview = async (req, res, next) => {
  try {
    const { page, limit } = req.query;
    const data = await subscriptionService.getAdminBillingOverview({ page, limit });
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Lấy báo cáo gói dịch vụ thành công',
      data
    });
  } catch (err) {
    return next(err);
  }
};

module.exports = {
  getPlans,
  getMyBillingSummary,
  createCheckout,
  confirmCheckout,
  getMyTransactions,
  adminUpdatePlan,
  adminResetPlans,
  adminUpdateUserSubscription,
  adminGetBillingOverview
};
