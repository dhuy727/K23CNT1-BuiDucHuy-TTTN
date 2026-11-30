const mongoose = require('mongoose');
const PlanConfig = require('../models/planConfig.model');
const User = require('../models/user.model');
const File = require('../models/file.model');
const AutomationRule = require('../models/automation.model');
const { UserAiQuota } = require('../models/userAiQuota.model');
const ApiError = require('../utils/apiError');

const MB = 1024 * 1024;
const GB = 1024 * 1024 * 1024;
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const formatBytes = (bytes) => {
  if (!bytes || bytes <= 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(2))} ${sizes[i]}`;
};

const getTodayDateKey = (now = new Date()) => {
  return new Date(now.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10);
};

const getNextDayResetIso = (now = new Date()) => {
  const shiftedMs = now.getTime() + VN_OFFSET_MS;
  const nextShiftedMidnight = (Math.floor(shiftedMs / DAY_MS) + 1) * DAY_MS;
  return new Date(nextShiftedMidnight - VN_OFFSET_MS).toISOString();
};

const DEFAULT_PLANS = {
  free: {
    code: 'free',
    name: 'Free',
    description: 'Gói miễn phí dành cho cá nhân bắt đầu lưu trữ và trải nghiệm AI.',
    priceMonthlyVnd: 0,
    priceYearlyVnd: 0,
    limits: {
      storageBytes: 1 * GB,        // 1 GB
      maxFileSizeBytes: 100 * MB,  // 100 MB / tệp
      maxFilesPerUpload: 10,       // Tối đa 10 tệp / lần tải lên
      dailyAiQuestions: 15,        // Tối đa 15 câu hỏi AI / ngày
      maxAutomationRules: 10       // Tối đa 10 quy tắc tự động hóa
    },
    features: [
      '1 GB dung lượng lưu trữ đám mây',
      'Tải lên tối đa 10 tệp/lần (tối đa 100 MB/tệp)',
      '15 câu hỏi Trợ lý AI (RAG) mỗi ngày',
      'Tối đa 10 quy tắc Tự động hóa',
      'Chia sẻ tệp & cộng tác trực tuyến cơ bản'
    ]
  },
  pro: {
    code: 'pro',
    name: 'Pro',
    description: 'Mở rộng dung lượng 5 GB, không giới hạn AI, tải lên và tự động hóa.',
    priceMonthlyVnd: 99000,
    priceYearlyVnd: 990000,
    limits: {
      storageBytes: 5 * GB,        // 5 GB
      maxFileSizeBytes: 0,         // 0 = Không giới hạn (theo dung lượng gói)
      maxFilesPerUpload: 0,        // 0 = Không giới hạn
      dailyAiQuestions: 0,         // 0 = Không giới hạn
      maxAutomationRules: 0        // 0 = Không giới hạn
    },
    features: [
      '5 GB dung lượng lưu trữ đám mây',
      'Không giới hạn số tệp & kích thước mỗi lần tải lên',
      'Không giới hạn câu hỏi Trợ lý AI (RAG) & lập chỉ mục',
      'Không giới hạn quy tắc Tự động hóa',
      'Ưu tiên xử lý AI & thông báo nhắc gia hạn trước 2 ngày'
    ]
  }
};

// In-memory cache cho cấu hình gói để tránh query DB liên tục
let planCache = null;
let planCacheAt = 0;
const CACHE_TTL_MS = 5 * 60 * 1000;

const invalidatePlanCache = () => {
  planCache = null;
  planCacheAt = 0;
};

const buildFeatureList = (code, limits) => {
  const storageText = `${formatBytes(limits.storageBytes)} dung lượng lưu trữ đám mây`;
  const uploadText =
    limits.maxFilesPerUpload > 0 || limits.maxFileSizeBytes > 0
      ? `Tải lên tối đa ${limits.maxFilesPerUpload > 0 ? `${limits.maxFilesPerUpload} tệp/lần` : 'không giới hạn số tệp'}${
          limits.maxFileSizeBytes > 0 ? ` (tối đa ${formatBytes(limits.maxFileSizeBytes)}/tệp)` : ''
        }`
      : 'Không giới hạn số tệp & kích thước mỗi lần tải lên';
  const aiText =
    limits.dailyAiQuestions > 0
      ? `${limits.dailyAiQuestions} câu hỏi Trợ lý AI (RAG) mỗi ngày`
      : 'Không giới hạn câu hỏi Trợ lý AI (RAG) & lập chỉ mục';
  const autoText =
    limits.maxAutomationRules > 0
      ? `Tối đa ${limits.maxAutomationRules} quy tắc Tự động hóa`
      : 'Không giới hạn quy tắc Tự động hóa';

  return [
    storageText,
    uploadText,
    aiText,
    autoText,
    code === 'pro'
      ? 'Ưu tiên xử lý AI & cảnh báo gia hạn trước 2 ngày'
      : 'Chia sẻ tệp & cộng tác trực tuyến cơ bản'
  ];
};

/**
 * Tự động tạo 2 gói Free & Pro mặc định nếu chưa có trong DB,
 * đồng thời đồng bộ tất cả tài khoản Admin sang gói Pro mặc định.
 */
const seedDefaultPlans = async () => {
  for (const code of ['free', 'pro']) {
    const existing = await PlanConfig.findOne({ code }).lean();
    if (!existing) {
      await PlanConfig.create(DEFAULT_PLANS[code]);
      console.log(`[PlanService] Đã khởi tạo cấu hình gói mặc định: ${code.toUpperCase()}`);
    }
  }

  // Đảm bảo mọi tài khoản Admin hiện có đều được đặt mặc định là Pro không thời hạn
  await User.updateMany(
    { role: 'admin', 'subscription.plan': { $ne: 'pro' } },
    {
      $set: {
        'subscription.plan': 'pro',
        'subscription.status': 'active',
        'subscription.billingCycle': 'custom',
        'subscription.expiresAt': null
      }
    }
  );

  invalidatePlanCache();
};

/**
 * Lấy toàn bộ cấu hình gói (từ cache hoặc DB).
 */
const getPlansMap = async () => {
  const now = Date.now();
  if (planCache && now - planCacheAt < CACHE_TTL_MS) {
    return planCache;
  }

  let docs = await PlanConfig.find({ code: { $in: ['free', 'pro'] } }).lean();
  if (docs.length < 2) {
    await seedDefaultPlans();
    docs = await PlanConfig.find({ code: { $in: ['free', 'pro'] } }).lean();
  }

  const map = {};
  for (const doc of docs) {
    map[doc.code] = doc;
  }

  planCache = {
    free: map.free || DEFAULT_PLANS.free,
    pro: map.pro || DEFAULT_PLANS.pro
  };
  planCacheAt = now;
  return planCache;
};

const getPlansList = async () => {
  const map = await getPlansMap();
  return [map.free, map.pro];
};

const getPlanByCode = async (code) => {
  const normalized = String(code || 'free').toLowerCase() === 'pro' ? 'pro' : 'free';
  const map = await getPlansMap();
  return map[normalized];
};

/**
 * Admin cập nhật trực tiếp giá & thông số hạn mức của một gói trong DB.
 */
const updatePlanConfig = async (code, payload = {}, adminId = null) => {
  const normalized = String(code || '').toLowerCase();
  if (!['free', 'pro'].includes(normalized)) {
    throw new ApiError(400, 'Mã gói không hợp lệ (chỉ hỗ trợ free hoặc pro)');
  }

  const current = await getPlanByCode(normalized);
  const nextLimits = {
    storageBytes:
      payload.limits?.storageBytes !== undefined
        ? Number(payload.limits.storageBytes)
        : current.limits.storageBytes,
    maxFileSizeBytes:
      payload.limits?.maxFileSizeBytes !== undefined
        ? Number(payload.limits.maxFileSizeBytes)
        : current.limits.maxFileSizeBytes,
    maxFilesPerUpload:
      payload.limits?.maxFilesPerUpload !== undefined
        ? Number(payload.limits.maxFilesPerUpload)
        : current.limits.maxFilesPerUpload,
    dailyAiQuestions:
      payload.limits?.dailyAiQuestions !== undefined
        ? Number(payload.limits.dailyAiQuestions)
        : current.limits.dailyAiQuestions,
    maxAutomationRules:
      payload.limits?.maxAutomationRules !== undefined
        ? Number(payload.limits.maxAutomationRules)
        : current.limits.maxAutomationRules
  };

  for (const [key, val] of Object.entries(nextLimits)) {
    if (!Number.isFinite(val) || val < 0) {
      throw new ApiError(400, `Giá trị hạn mức "${key}" phải là số không âm`);
    }
  }
  if (nextLimits.storageBytes <= 0) {
    throw new ApiError(400, 'Dung lượng lưu trữ phải lớn hơn 0');
  }

  const priceMonthlyVnd =
    payload.priceMonthlyVnd !== undefined ? Number(payload.priceMonthlyVnd) : current.priceMonthlyVnd;
  const priceYearlyVnd =
    payload.priceYearlyVnd !== undefined ? Number(payload.priceYearlyVnd) : current.priceYearlyVnd;

  if (!Number.isFinite(priceMonthlyVnd) || priceMonthlyVnd < 0 || !Number.isFinite(priceYearlyVnd) || priceYearlyVnd < 0) {
    throw new ApiError(400, 'Giá gói phải là số không âm');
  }

  const updateData = {
    name: payload.name ? String(payload.name).trim() : current.name,
    description: payload.description !== undefined ? String(payload.description).trim() : current.description,
    priceMonthlyVnd: normalized === 'free' ? 0 : Math.round(priceMonthlyVnd),
    priceYearlyVnd: normalized === 'free' ? 0 : Math.round(priceYearlyVnd),
    limits: {
      storageBytes: Math.round(nextLimits.storageBytes),
      maxFileSizeBytes: Math.round(nextLimits.maxFileSizeBytes),
      maxFilesPerUpload: Math.round(nextLimits.maxFilesPerUpload),
      dailyAiQuestions: Math.round(nextLimits.dailyAiQuestions),
      maxAutomationRules: Math.round(nextLimits.maxAutomationRules)
    },
    features:
      Array.isArray(payload.features) && payload.features.length > 0
        ? payload.features.map((f) => String(f).trim()).filter(Boolean)
        : buildFeatureList(normalized, nextLimits),
    updatedBy: adminId || null
  };

  const updated = await PlanConfig.findOneAndUpdate(
    { code: normalized },
    { $set: updateData },
    { new: true, upsert: true }
  ).lean();

  invalidatePlanCache();
  return updated;
};

/**
 * Khôi phục cả 2 gói về cấu hình mặc định ban đầu.
 */
const resetDefaultPlans = async (adminId = null) => {
  for (const code of ['free', 'pro']) {
    await PlanConfig.findOneAndUpdate(
      { code },
      { $set: { ...DEFAULT_PLANS[code], updatedBy: adminId || null } },
      { upsert: true, new: true }
    );
  }
  invalidatePlanCache();
  return getPlansList();
};

/**
 * Xác định gói thực tế đang có hiệu lực của một người dùng (Lazy enforcement).
 * - Tài khoản role === 'admin' luôn là Pro mặc định, không hết hạn.
 * - Nếu subscription.plan === 'pro' nhưng expiresAt <= now → coi là 'free' (đã hết hạn).
 */
const getEffectiveUserPlan = async (userOrId, now = new Date()) => {
  let user = userOrId;
  if (!user || typeof user === 'string' || user instanceof mongoose.Types.ObjectId || !user.role) {
    const id = user?._id || user;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      const freePlan = await getPlanByCode('free');
      return {
        planCode: 'free',
        planConfig: freePlan,
        isPro: false,
        isAdminPro: false,
        isExpired: false,
        isExpiringSoon: false,
        daysRemaining: null,
        subscription: { plan: 'free', status: 'active', billingCycle: 'none', startedAt: null, expiresAt: null }
      };
    }
    user = await User.findById(id).select('role subscription email name').lean();
  }

  if (!user) {
    const freePlan = await getPlanByCode('free');
    return {
      planCode: 'free',
      planConfig: freePlan,
      isPro: false,
      isAdminPro: false,
      isExpired: false,
      isExpiringSoon: false,
      daysRemaining: null,
      subscription: { plan: 'free', status: 'active', billingCycle: 'none', startedAt: null, expiresAt: null }
    };
  }

  // Admin luôn mặc định là Pro không giới hạn thời gian
  if (user.role === 'admin') {
    const proPlan = await getPlanByCode('pro');
    return {
      planCode: 'pro',
      planConfig: proPlan,
      isPro: true,
      isAdminPro: true,
      isExpired: false,
      isExpiringSoon: false,
      daysRemaining: null,
      subscription: {
        plan: 'pro',
        status: 'active',
        billingCycle: 'custom',
        startedAt: user.subscription?.startedAt || user.createdAt || null,
        expiresAt: null
      }
    };
  }

  const sub = user.subscription || {};
  const expiresAt = sub.expiresAt ? new Date(sub.expiresAt) : null;
  const hasActivePro = sub.plan === 'pro' && (!expiresAt || expiresAt.getTime() > now.getTime());
  const wasExpired = (sub.plan === 'pro' && expiresAt && expiresAt.getTime() <= now.getTime()) || sub.status === 'expired';

  const planCode = hasActivePro ? 'pro' : 'free';
  const planConfig = await getPlanByCode(planCode);

  let daysRemaining = null;
  let isExpiringSoon = false;
  if (hasActivePro && expiresAt) {
    const diffMs = expiresAt.getTime() - now.getTime();
    daysRemaining = Math.max(0, Math.ceil(diffMs / DAY_MS));
    isExpiringSoon = diffMs <= 2 * DAY_MS; // Trong vòng 48 giờ tới
  }

  return {
    planCode,
    planConfig,
    isPro: hasActivePro,
    isAdminPro: false,
    isExpired: !hasActivePro && Boolean(wasExpired),
    isExpiringSoon,
    daysRemaining,
    subscription: {
      plan: planCode,
      status: hasActivePro ? 'active' : (wasExpired ? 'expired' : 'active'),
      billingCycle: hasActivePro ? (sub.billingCycle || 'monthly') : 'none',
      startedAt: sub.startedAt || null,
      expiresAt: expiresAt ? expiresAt.toISOString() : null
    }
  };
};

/**
 * Tổng hợp toàn bộ mức sử dụng & hạn mức hiện tại của người dùng (cho BillingPage, Sidebar, Drawer).
 */
const getUserQuotaSummary = async (userId, now = new Date()) => {
  const effective = await getEffectiveUserPlan(userId, now);
  const { limits } = effective.planConfig;
  const today = getTodayDateKey(now);
  const userObjectId = new mongoose.Types.ObjectId(userId);

  const [storageAgg, todayQuotaDoc, automationCount] = await Promise.all([
    File.aggregate([
      { $match: { user: userObjectId } },
      { $group: { _id: null, totalSize: { $sum: '$size' }, totalFiles: { $sum: 1 } } }
    ]),
    UserAiQuota.findOne({ user: userObjectId, date: today }).select('questionsUsed tokensUsed requests').lean(),
    AutomationRule.countDocuments({ user: userObjectId })
  ]);

  const storageUsedBytes = storageAgg[0]?.totalSize || 0;
  const totalFiles = storageAgg[0]?.totalFiles || 0;
  const storageLimitBytes = limits.storageBytes;
  const storagePercent =
    storageLimitBytes > 0 ? Math.min(100, Math.round((storageUsedBytes / storageLimitBytes) * 10000) / 100) : 0;

  const aiQuestionsUsed = todayQuotaDoc?.questionsUsed || 0;
  const aiQuestionsLimit = limits.dailyAiQuestions; // 0 = unlimited
  const aiQuestionsRemaining = aiQuestionsLimit > 0 ? Math.max(0, aiQuestionsLimit - aiQuestionsUsed) : null;

  const automationLimit = limits.maxAutomationRules; // 0 = unlimited
  const isOverStorageLimit = storageLimitBytes > 0 && storageUsedBytes > storageLimitBytes;
  const isOverAutomationLimit = automationLimit > 0 && automationCount > automationLimit;

  return {
    plan: {
      code: effective.planCode,
      name: effective.planConfig.name,
      isPro: effective.isPro,
      isAdminPro: effective.isAdminPro,
      isExpired: effective.isExpired,
      isExpiringSoon: effective.isExpiringSoon,
      daysRemaining: effective.daysRemaining,
      subscription: effective.subscription
    },
    limits: {
      storageBytes: storageLimitBytes,
      storageFormatted: formatBytes(storageLimitBytes),
      maxFileSizeBytes: limits.maxFileSizeBytes,
      maxFileSizeFormatted: limits.maxFileSizeBytes > 0 ? formatBytes(limits.maxFileSizeBytes) : 'Không giới hạn',
      maxFilesPerUpload: limits.maxFilesPerUpload,
      dailyAiQuestions: aiQuestionsLimit,
      maxAutomationRules: automationLimit
    },
    usage: {
      storage: {
        usedBytes: storageUsedBytes,
        usedFormatted: formatBytes(storageUsedBytes),
        limitBytes: storageLimitBytes,
        limitFormatted: formatBytes(storageLimitBytes),
        percentage: storagePercent,
        totalFiles,
        isOverLimit: isOverStorageLimit
      },
      ai: {
        date: today,
        questionsUsed: aiQuestionsUsed,
        questionsLimit: aiQuestionsLimit,
        questionsRemaining: aiQuestionsRemaining,
        unlimited: aiQuestionsLimit === 0,
        tokensUsedToday: todayQuotaDoc?.tokensUsed || 0,
        resetAt: getNextDayResetIso(now)
      },
      automation: {
        rulesCount: automationCount,
        rulesLimit: automationLimit,
        unlimited: automationLimit === 0,
        isOverLimit: isOverAutomationLimit
      }
    },
    softLock: {
      active: isOverStorageLimit || isOverAutomationLimit,
      storageLocked: isOverStorageLimit,
      automationLocked: isOverAutomationLimit
    }
  };
};

module.exports = {
  DEFAULT_PLANS,
  formatBytes,
  getTodayDateKey,
  getNextDayResetIso,
  seedDefaultPlans,
  invalidatePlanCache,
  getPlansMap,
  getPlansList,
  getPlanByCode,
  updatePlanConfig,
  resetDefaultPlans,
  getEffectiveUserPlan,
  getUserQuotaSummary
};
