const crypto = require('crypto');
const mongoose = require('mongoose');
const User = require('../models/user.model');
const Transaction = require('../models/transaction.model');
const planService = require('./plan.service');
const notificationService = require('./notification.service');
const emailService = require('./email.service');
const activityService = require('./activity.service');
const ApiError = require('../utils/apiError');

const DAY_MS = 24 * 60 * 60 * 1000;

const generateOrderCode = (prefix = 'DF') => {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const randPart = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `${prefix}-${datePart}-${randPart}`;
};

/**
 * Khởi tạo đơn thanh toán giả lập (Mock Checkout) cho gói Pro.
 */
const createMockCheckout = async (userId, { billingCycle = 'monthly', provider = 'mock_qr' } = {}) => {
  const cycle = billingCycle === 'yearly' ? 'yearly' : 'monthly';
  const validProviders = ['mock_qr', 'mock_card', 'mock_ewallet'];
  const selectedProvider = validProviders.includes(provider) ? provider : 'mock_qr';

  const user = await User.findById(userId).select('role email name subscription').lean();
  if (!user) {
    throw new ApiError(404, 'Không tìm thấy người dùng');
  }

  if (user.role === 'admin') {
    throw new ApiError(400, 'Tài khoản Quản trị viên đã mặc định sử dụng gói Pro không giới hạn thời gian');
  }

  const proPlan = await planService.getPlanByCode('pro');
  const durationDays = cycle === 'yearly' ? 365 : 30;
  const amountVnd = cycle === 'yearly' ? proPlan.priceYearlyVnd : proPlan.priceMonthlyVnd;

  const orderCode = generateOrderCode('DF');
  const tx = await Transaction.create({
    orderCode,
    user: userId,
    planCode: 'pro',
    billingCycle: cycle,
    durationDays,
    amountVnd,
    provider: selectedProvider,
    status: 'pending',
    note: `Nâng cấp gói Pro (${cycle === 'yearly' ? '365 ngày' : '30 ngày'}) qua Mock Checkout`
  });

  return {
    transaction: tx,
    checkoutInfo: {
      orderCode: tx.orderCode,
      planCode: 'pro',
      planName: proPlan.name,
      billingCycle: cycle,
      durationDays,
      amountVnd,
      provider: selectedProvider,
      sandboxMode: true
    }
  };
};

/**
 * Xác nhận kết quả thanh toán giả lập (success / failed / cancelled).
 */
const confirmMockPayment = async (userId, orderCode, { outcome = 'success' } = {}) => {
  const tx = await Transaction.findOne({ orderCode, user: userId });
  if (!tx) {
    throw new ApiError(404, 'Không tìm thấy đơn thanh toán');
  }

  if (tx.status === 'completed') {
    const summary = await planService.getUserQuotaSummary(userId);
    return { transaction: tx, summary };
  }

  if (tx.status !== 'pending') {
    throw new ApiError(400, `Đơn thanh toán đã ở trạng thái "${tx.status}", không thể xác nhận lại`);
  }

  if (outcome === 'failed' || outcome === 'cancelled') {
    tx.status = outcome;
    await tx.save();
    const summary = await planService.getUserQuotaSummary(userId);
    return { transaction: tx, summary };
  }

  // Thanh toán thành công -> kích hoạt hoặc cộng dồn thời hạn Pro
  const user = await User.findById(userId);
  if (!user) {
    throw new ApiError(404, 'Không tìm thấy người dùng');
  }

  const now = new Date();
  const currentExpires = user.subscription?.expiresAt ? new Date(user.subscription.expiresAt) : null;
  const isCurrentlyActivePro =
    user.subscription?.plan === 'pro' && currentExpires && currentExpires.getTime() > now.getTime();

  const periodStart = isCurrentlyActivePro ? currentExpires : now;
  const periodEnd = new Date(periodStart.getTime() + tx.durationDays * DAY_MS);

  user.subscription = {
    plan: 'pro',
    status: 'active',
    billingCycle: tx.billingCycle,
    startedAt: isCurrentlyActivePro ? (user.subscription?.startedAt || now) : now,
    expiresAt: periodEnd,
    expiringSoonNotifiedAt: null,
    expiredNotifiedAt: null
  };
  await user.save();

  tx.status = 'completed';
  tx.paidAt = now;
  tx.periodStart = periodStart;
  tx.periodEnd = periodEnd;
  await tx.save();

  // Ghi nhận thông báo in-app, activity log và gửi email biên nhận (không chặn response nếu mail lỗi)
  notificationService
    .createNotification({
      user: userId,
      title: 'Nâng cấp DocuFlow Pro thành công!',
      message: `Gói Pro (${tx.durationDays} ngày) đã được kích hoạt. Hạn sử dụng đến ${periodEnd.toLocaleDateString('vi-VN')}.`,
      type: 'info'
    })
    .catch(() => {});

  activityService
    .logActivity({
      user: userId,
      action: 'SUBSCRIPTION_UPGRADED',
      resourceType: 'user',
      resourceId: userId,
      resourceName: `Pro (${tx.billingCycle})`,
      details: { orderCode: tx.orderCode, amountVnd: tx.amountVnd, expiresAt: periodEnd }
    })
    .catch(() => {});

  emailService
    .sendSubscriptionActivatedEmail(user.email, {
      name: user.name,
      orderCode: tx.orderCode,
      billingCycle: tx.billingCycle,
      amountVnd: tx.amountVnd,
      expiresAt: periodEnd
    })
    .catch((err) => {
      console.warn('[Subscription] Không thể gửi email biên nhận:', err.message);
    });

  const summary = await planService.getUserQuotaSummary(userId);
  return { transaction: tx, summary };
};

/**
 * Admin cấp / gia hạn / hạ cấp gói dịch vụ cho một người dùng thủ công.
 */
const adminUpdateUserSubscription = async (
  adminId,
  targetUserId,
  { plan = 'pro', durationDays = 30, note = '' } = {}
) => {
  if (!mongoose.Types.ObjectId.isValid(targetUserId)) {
    throw new ApiError(400, 'ID người dùng không hợp lệ');
  }

  const targetUser = await User.findById(targetUserId);
  if (!targetUser) {
    throw new ApiError(404, 'Không tìm thấy người dùng');
  }

  if (targetUser.role === 'admin' && plan === 'free') {
    throw new ApiError(400, 'Tài khoản Quản trị viên luôn mặc định ở gói Pro');
  }

  const normalizedPlan = plan === 'pro' ? 'pro' : 'free';
  const now = new Date();
  let tx = null;

  if (normalizedPlan === 'pro') {
    const days = Math.max(1, Math.min(3650, parseInt(durationDays, 10) || 30));
    const currentExpires = targetUser.subscription?.expiresAt
      ? new Date(targetUser.subscription.expiresAt)
      : null;
    const isCurrentlyActivePro =
      targetUser.subscription?.plan === 'pro' && currentExpires && currentExpires.getTime() > now.getTime();

    const periodStart = isCurrentlyActivePro ? currentExpires : now;
    const periodEnd = new Date(periodStart.getTime() + days * DAY_MS);

    targetUser.subscription = {
      plan: 'pro',
      status: 'active',
      billingCycle: 'custom',
      startedAt: isCurrentlyActivePro ? (targetUser.subscription?.startedAt || now) : now,
      expiresAt: periodEnd,
      expiringSoonNotifiedAt: null,
      expiredNotifiedAt: null
    };
    await targetUser.save();

    tx = await Transaction.create({
      orderCode: generateOrderCode('ADM'),
      user: targetUser._id,
      planCode: 'pro',
      billingCycle: 'custom',
      durationDays: days,
      amountVnd: 0,
      provider: 'admin_grant',
      status: 'completed',
      paidAt: now,
      periodStart,
      periodEnd,
      note: note || `Admin cấp gói Pro ${days} ngày`,
      grantedBy: adminId
    });

    notificationService
      .createNotification({
        user: targetUser._id,
        title: 'Tài khoản được nâng cấp lên Pro',
        message: `Quản trị viên đã kích hoạt gói Pro (${days} ngày) cho tài khoản của bạn. Hiệu lực đến ${periodEnd.toLocaleDateString('vi-VN')}.`,
        type: 'info'
      })
      .catch(() => {});
  } else {
    // Hạ về Free (Soft-lock nếu đang vượt hạn mức Free)
    targetUser.subscription = {
      plan: 'free',
      status: 'cancelled',
      billingCycle: 'none',
      startedAt: targetUser.subscription?.startedAt || null,
      expiresAt: now,
      expiringSoonNotifiedAt: null,
      expiredNotifiedAt: now
    };
    await targetUser.save();

    notificationService
      .createNotification({
        user: targetUser._id,
        title: 'Tài khoản đã chuyển về gói Free',
        message: note || 'Quản trị viên đã chuyển gói dịch vụ của bạn về Free. Các tệp và quy tắc hiện có vẫn được giữ nguyên.',
        type: 'warning'
      })
      .catch(() => {});
  }

  activityService
    .logActivity({
      user: adminId,
      action: 'ADMIN_UPDATE_SUBSCRIPTION',
      resourceType: 'user',
      resourceId: targetUser._id,
      resourceName: targetUser.email,
      details: { plan: normalizedPlan, durationDays, note }
    })
    .catch(() => {});

  return {
    user: targetUser.toJSON(),
    transaction: tx
  };
};

/**
 * Lấy lịch sử giao dịch của người dùng hiện tại.
 */
const getUserTransactions = async (userId, { page = 1, limit = 15 } = {}) => {
  const safePage = Math.max(1, parseInt(page, 10) || 1);
  const safeLimit = Math.min(50, Math.max(1, parseInt(limit, 10) || 15));
  const skip = (safePage - 1) * safeLimit;

  const [items, total] = await Promise.all([
    Transaction.find({ user: userId })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(safeLimit)
      .populate('grantedBy', 'name email')
      .lean(),
    Transaction.countDocuments({ user: userId })
  ]);

  return {
    items,
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages: Math.ceil(total / safeLimit)
    }
  };
};

/**
 * Báo cáo tổng quan gói dịch vụ & doanh thu giả lập cho Admin.
 */
const getAdminBillingOverview = async ({ page = 1, limit = 15 } = {}) => {
  const safePage = Math.max(1, parseInt(page, 10) || 1);
  const safeLimit = Math.min(50, Math.max(1, parseInt(limit, 10) || 15));
  const skip = (safePage - 1) * safeLimit;
  const now = new Date();

  const [
    totalUsers,
    activeProUsers,
    revenueAgg,
    recentTransactions,
    totalTransactions
  ] = await Promise.all([
    User.countDocuments({}),
    User.countDocuments({
      $or: [
        { role: 'admin' },
        {
          'subscription.plan': 'pro',
          $or: [
            { 'subscription.expiresAt': null },
            { 'subscription.expiresAt': { $gt: now } }
          ]
        }
      ]
    }),
    Transaction.aggregate([
      { $match: { status: 'completed' } },
      {
        $group: {
          _id: null,
          totalRevenueVnd: { $sum: '$amountVnd' },
          completedCount: { $sum: 1 }
        }
      }
    ]),
    Transaction.find({})
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(safeLimit)
      .populate('user', 'name email role')
      .populate('grantedBy', 'name email')
      .lean(),
    Transaction.countDocuments({})
  ]);

  return {
    stats: {
      totalUsers,
      activeProUsers,
      freeUsers: Math.max(0, totalUsers - activeProUsers),
      totalRevenueVnd: revenueAgg[0]?.totalRevenueVnd || 0,
      completedTransactions: revenueAgg[0]?.completedCount || 0
    },
    transactions: recentTransactions,
    pagination: {
      page: safePage,
      limit: safeLimit,
      total: totalTransactions,
      totalPages: Math.ceil(totalTransactions / safeLimit)
    }
  };
};

module.exports = {
  createMockCheckout,
  confirmMockPayment,
  adminUpdateUserSubscription,
  getUserTransactions,
  getAdminBillingOverview
};
