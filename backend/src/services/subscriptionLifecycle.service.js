const User = require('../models/user.model');
const notificationService = require('./notification.service');
const emailService = require('./email.service');

const DAY_MS = 24 * 60 * 60 * 1000;
const WARNING_WINDOW_MS = 2 * DAY_MS; // Thông báo trước 2 ngày (48 giờ)
const CHECK_INTERVAL_MS = 60 * 60 * 1000; // Quét định kỳ mỗi 60 phút

let schedulerTimer = null;

/**
 * Quét vòng đời gói Pro:
 * 1. Gửi email + thông báo in-app nhắc gia hạn cho user Pro còn <= 2 ngày (chưa gửi trong chu kỳ này).
 * 2. Tự động hạ về gói Free khi quá expiresAt (áp dụng Soft-lock giữ nguyên dữ liệu cũ), gửi email + thông báo.
 * Lưu ý: Tài khoản role === 'admin' luôn mặc định là Pro vĩnh viễn và không bao giờ bị hạ cấp.
 */
const processExpiringSubscriptions = async (now = new Date()) => {
  const result = { warnedCount: 0, expiredCount: 0 };

  try {
    const warningCutoff = new Date(now.getTime() + WARNING_WINDOW_MS);

    // 1. Nhắc gia hạn trước 2 ngày
    const expiringUsers = await User.find({
      role: { $ne: 'admin' },
      'subscription.plan': 'pro',
      'subscription.expiresAt': { $gt: now, $lte: warningCutoff },
      'subscription.expiringSoonNotifiedAt': null
    })
      .select('_id name email subscription')
      .lean();

    for (const user of expiringUsers) {
      // Đánh dấu atomic tránh gửi trùng nếu nhiều instance chạy song song
      const claimed = await User.findOneAndUpdate(
        {
          _id: user._id,
          'subscription.expiringSoonNotifiedAt': null
        },
        {
          $set: { 'subscription.expiringSoonNotifiedAt': now }
        },
        { new: true }
      ).lean();

      if (!claimed) continue;

      const expiresAt = new Date(user.subscription.expiresAt);
      const daysLeft = Math.max(1, Math.ceil((expiresAt.getTime() - now.getTime()) / DAY_MS));

      await Promise.allSettled([
        notificationService.createNotification({
          user: user._id,
          title: `Gói Pro sắp hết hạn (còn ${daysLeft} ngày)`,
          message: `Gói DocuFlow Pro của bạn sẽ hết hạn vào ${expiresAt.toLocaleDateString('vi-VN')}. Hãy gia hạn để tránh bị giới hạn tải lên và AI.`,
          type: 'warning'
        }),
        emailService.sendSubscriptionExpiringEmail(user.email, {
          name: user.name,
          expiresAt,
          daysLeft
        })
      ]);

      result.warnedCount += 1;
    }

    // 2. Tự động hạ gói Pro đã hết hạn về Free (Soft-lock)
    const expiredUsers = await User.find({
      role: { $ne: 'admin' },
      'subscription.plan': 'pro',
      'subscription.expiresAt': { $ne: null, $lte: now }
    })
      .select('_id name email subscription')
      .lean();

    for (const user of expiredUsers) {
      const expiredAt = user.subscription?.expiresAt || now;

      const updated = await User.findOneAndUpdate(
        {
          _id: user._id,
          'subscription.plan': 'pro',
          'subscription.expiresAt': { $ne: null, $lte: now }
        },
        {
          $set: {
            'subscription.plan': 'free',
            'subscription.status': 'expired',
            'subscription.billingCycle': 'none',
            'subscription.expiredNotifiedAt': now
          }
        },
        { new: true }
      ).lean();

      if (!updated) continue;

      await Promise.allSettled([
        notificationService.createNotification({
          user: user._id,
          title: 'Gói Pro đã hết hạn',
          message: 'Tài khoản của bạn đã chuyển về gói Free. Dữ liệu và quy tắc cũ vẫn được giữ nguyên; nếu vượt hạn mức Free, vui lòng giải phóng bớt hoặc gia hạn Pro.',
          type: 'warning'
        }),
        emailService.sendSubscriptionExpiredEmail(user.email, {
          name: user.name,
          expiredAt
        })
      ]);

      result.expiredCount += 1;
    }
  } catch (err) {
    console.error('[SubscriptionLifecycle] Lỗi khi kiểm tra vòng đời gói Pro:', err.message);
  }

  return result;
};

/**
 * Khởi chạy scheduler nền (chạy ngay 1 lần khi server lên và lặp lại mỗi 60 phút).
 */
const startSubscriptionScheduler = () => {
  if (schedulerTimer) return;

  processExpiringSubscriptions().then((res) => {
    if (res.warnedCount > 0 || res.expiredCount > 0) {
      console.log(
        `[SubscriptionLifecycle] Khởi động: đã nhắc ${res.warnedCount} user sắp hết hạn, hạ cấp ${res.expiredCount} user hết hạn.`
      );
    }
  });

  schedulerTimer = setInterval(() => {
    processExpiringSubscriptions();
  }, CHECK_INTERVAL_MS);

  if (typeof schedulerTimer.unref === 'function') {
    schedulerTimer.unref();
  }
};

const stopSubscriptionScheduler = () => {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
};

module.exports = {
  processExpiringSubscriptions,
  startSubscriptionScheduler,
  stopSubscriptionScheduler
};
