/**
 * Dịch vụ kiểm soát hạn mức (quota) theo người dùng và ngân sách AI toàn hệ thống.
 *
 * Chức năng chính:
 * - Pre-reserve (đặt chỗ token trước khi gọi LLM) theo kiểu atomic để chặn gửi song song lách quota.
 * - Giải phóng token đặt chỗ khi request kết thúc / lỗi / hủy.
 * - Cộng dồn mức tiêu thụ thực tế vào UserAiQuota và SystemAiBudget.
 * - Ngắt mạch (circuit breaker) khi chi phí toàn hệ thống vượt AI_DAILY_BUDGET_USD.
 * - Gửi email cảnh báo admin 1 lần/ngày tại ngưỡng 80% và 100%.
 * - Kiểm tra hạn mức lập chỉ mục RAG theo tháng cho mỗi user.
 */

const { UserAiQuota, SystemAiBudget } = require('../models/userAiQuota.model');
const User = require('../models/user.model');
const emailService = require('./email.service');
const planService = require('./plan.service');

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const parseNonNegativeNumber = (raw, fallback) => {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

const getBudgetConfig = () => ({
  // 0 = không giới hạn
  dailyTokenLimitPerUser: parseNonNegativeNumber(process.env.AI_DAILY_TOKEN_LIMIT_PER_USER, 100000),
  dailyBudgetUsd: parseNonNegativeNumber(process.env.AI_DAILY_BUDGET_USD, 2),
  alertRatio: Math.min(1, Math.max(0.1, parseNonNegativeNumber(process.env.AI_BUDGET_ALERT_RATIO, 0.8))),
  monthlyIndexTokenLimitPerUser: parseNonNegativeNumber(process.env.AI_MONTHLY_INDEX_TOKEN_LIMIT_PER_USER, 500000),
  maxIndexCharsPerFile: Math.max(1000, parseNonNegativeNumber(process.env.RAG_MAX_INDEX_CHARS_PER_FILE, 200000)),
  maxIndexPagesPerFile: Math.max(1, parseNonNegativeNumber(process.env.RAG_MAX_INDEX_PAGES_PER_FILE, 300))
});

/**
 * Lấy chuỗi ngày YYYY-MM-DD theo múi giờ Việt Nam (GMT+7).
 */
const getTodayDateKey = (now = new Date()) => {
  return new Date(now.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10);
};

/**
 * Tính thời điểm 00:00 hôm sau (GMT+7) và số giây còn lại cho header Retry-After.
 */
const getNextDayResetInfo = (now = new Date()) => {
  const shiftedMs = now.getTime() + VN_OFFSET_MS;
  const nextShiftedMidnight = (Math.floor(shiftedMs / DAY_MS) + 1) * DAY_MS;
  const resetEpochMs = nextShiftedMidnight - VN_OFFSET_MS;
  const retryAfterSeconds = Math.max(1, Math.ceil((resetEpochMs - now.getTime()) / 1000));
  return {
    retryAfterSeconds,
    resetAt: new Date(resetEpochMs).toISOString()
  };
};

/**
 * Kiểm tra ngắt mạch toàn hệ thống (chi phí ngày >= AI_DAILY_BUDGET_USD).
 */
const checkSystemDailyBudget = async (now = new Date()) => {
  const { dailyBudgetUsd } = getBudgetConfig();
  const date = getTodayDateKey(now);

  if (dailyBudgetUsd <= 0) {
    return { exceeded: false, costUsd: 0, budgetUsd: 0, date };
  }

  const doc = await SystemAiBudget.findOne({ date }).lean();
  const costUsd = doc?.costUsd || 0;
  return {
    exceeded: costUsd >= dailyBudgetUsd,
    costUsd,
    budgetUsd: dailyBudgetUsd,
    date
  };
};

/**
 * Đặt chỗ token trước khi gọi LLM (atomic) để tránh người dùng gửi song song lách quota.
 */
const reserveUserTokens = async ({ userId, estimatedTokens = 0, now = new Date() }) => {
  const config = getBudgetConfig();
  const date = getTodayDateKey(now);
  const resetInfo = getNextDayResetInfo(now);

  // 1. Kiểm tra ngắt mạch toàn hệ thống trước
  const sysStatus = await checkSystemDailyBudget(now);
  if (sysStatus.exceeded) {
    return {
      allowed: false,
      reason: 'system_budget_exceeded',
      statusCode: 503,
      message: 'Hệ thống AI tạm ngừng hoạt động do đã đạt ngân sách sử dụng trong ngày. Vui lòng thử lại sau 00:00.',
      retryAfterSeconds: resetInfo.retryAfterSeconds,
      resetAt: resetInfo.resetAt,
      systemBudget: sysStatus
    };
  }

  const reserveAmount = Math.max(0, Math.round(Number(estimatedTokens) || 0));

  // Lấy hạn mức AI theo gói Free / Pro của người dùng
  const effective = userId ? await planService.getEffectiveUserPlan(userId, now) : null;
  const dailyQuestionLimit = effective ? (effective.planConfig.limits.dailyAiQuestions || 0) : 0;
  const isUnlimitedPlan = Boolean(effective?.isPro) || dailyQuestionLimit === 0;
  const limit = isUnlimitedPlan ? 0 : config.dailyTokenLimitPerUser;

  if (!userId) {
    return {
      allowed: true,
      reservation: null,
      quota: { used: 0, reserved: 0, limit: 0, remaining: null, questionsUsed: 0, questionsLimit: 0, questionsRemaining: null, resetAt: resetInfo.resetAt }
    };
  }

  // Đảm bảo bản ghi quota hôm nay đã tồn tại (xử lý an toàn nếu 2 request upsert cùng lúc)
  try {
    await UserAiQuota.updateOne(
      { user: userId, date },
      {
        $setOnInsert: {
          user: userId,
          date,
          tokensUsed: 0,
          reservedTokens: 0,
          requests: 0,
          questionsUsed: 0,
          costUsd: 0,
          indexTokensUsed: 0,
          indexChunksCount: 0
        }
      },
      { upsert: true }
    );
  } catch (err) {
    if (err?.code !== 11000) throw err;
  }

  // Gói Pro (hoặc dailyQuestionLimit === 0): Không giới hạn câu hỏi & token cá nhân, chỉ cộng đếm để thống kê
  if (isUnlimitedPlan) {
    const updatedPro = await UserAiQuota.findOneAndUpdate(
      { user: userId, date },
      {
        $inc: {
          requests: 1,
          questionsUsed: 1
        }
      },
      { new: true }
    ).lean();

    return {
      allowed: true,
      reservation: null,
      quota: {
        planCode: effective?.planCode || 'pro',
        unlimited: true,
        used: updatedPro?.tokensUsed || 0,
        reserved: 0,
        limit: 0,
        remaining: null,
        questionsUsed: updatedPro?.questionsUsed || 1,
        questionsLimit: 0,
        questionsRemaining: null,
        resetAt: resetInfo.resetAt
      }
    };
  }

  // Gói Free: Kiểm tra atomic số câu hỏi/ngày (mặc định 15 câu/ngày)
  const filter = {
    user: userId,
    date,
    questionsUsed: { $lt: dailyQuestionLimit }
  };

  const updated = await UserAiQuota.findOneAndUpdate(
    filter,
    {
      $inc: {
        reservedTokens: reserveAmount,
        requests: 1,
        questionsUsed: 1
      }
    },
    { new: true }
  ).lean();

  if (!updated) {
    const current = await UserAiQuota.findOne({ user: userId, date }).lean();
    const questionsUsed = current?.questionsUsed || dailyQuestionLimit;
    return {
      allowed: false,
      reason: 'user_question_quota_exceeded',
      statusCode: 429,
      message: `Bạn đã sử dụng hết hạn mức ${dailyQuestionLimit} câu hỏi AI trong ngày của gói Free. Hạn mức sẽ làm mới lúc 00:00 hoặc nâng cấp Pro để hỏi không giới hạn.`,
      retryAfterSeconds: resetInfo.retryAfterSeconds,
      resetAt: resetInfo.resetAt,
      quota: {
        planCode: effective?.planCode || 'free',
        unlimited: false,
        used: (current?.tokensUsed || 0) + (current?.reservedTokens || 0),
        limit,
        remaining: 0,
        questionsUsed,
        questionsLimit: dailyQuestionLimit,
        questionsRemaining: 0,
        resetAt: resetInfo.resetAt
      }
    };
  }

  const remaining = limit > 0 ? Math.max(0, limit - (updated.tokensUsed + updated.reservedTokens)) : null;
  const questionsRemaining = Math.max(0, dailyQuestionLimit - (updated.questionsUsed || 0));
  return {
    allowed: true,
    reservation: {
      userId,
      date,
      reservedTokens: reserveAmount,
      released: false
    },
    quota: {
      planCode: effective?.planCode || 'free',
      unlimited: false,
      used: updated.tokensUsed,
      reserved: updated.reservedTokens,
      limit,
      remaining,
      questionsUsed: updated.questionsUsed || 1,
      questionsLimit: dailyQuestionLimit,
      questionsRemaining,
      resetAt: resetInfo.resetAt
    }
  };
};

/**
 * Giải phóng phần token đã đặt chỗ sau khi request kết thúc (idempotent, không throw).
 */
const releaseReservation = async (reservation) => {
  if (!reservation || reservation.released || !reservation.reservedTokens) return;
  reservation.released = true;

  try {
    await UserAiQuota.updateOne(
      { user: reservation.userId, date: reservation.date },
      [
        {
          $set: {
            reservedTokens: {
              $max: [0, { $subtract: ['$reservedTokens', reservation.reservedTokens] }]
            }
          }
        }
      ]
    );
  } catch (err) {
    console.warn('[AI Budget] Không thể giải phóng token đặt chỗ:', err.message);
  }
};

/**
 * Lấy danh sách email admin để gửi cảnh báo ngân sách AI.
 */
const getAdminAlertRecipients = async () => {
  const envRecipients = String(process.env.AI_BUDGET_ALERT_EMAIL || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (envRecipients.length > 0) return envRecipients;

  try {
    const admins = await User.find({ role: 'admin', isActive: true }).select('email').lean();
    const emails = admins.map((a) => a.email).filter(Boolean);
    if (emails.length > 0) return emails;
  } catch (err) {
    console.warn('[AI Budget] Không thể lấy danh sách email admin:', err.message);
  }

  return process.env.EMAIL_USER ? [process.env.EMAIL_USER] : [];
};

/**
 * Gửi email cảnh báo 1 lần/ngày khi đạt ngưỡng 80% hoặc 100% ngân sách AI.
 */
const maybeSendBudgetAlert = async (systemBudgetDoc) => {
  const { dailyBudgetUsd, alertRatio } = getBudgetConfig();
  if (!systemBudgetDoc || dailyBudgetUsd <= 0) return;

  const { date, costUsd = 0, tokensUsed = 0, requests = 0 } = systemBudgetDoc;
  const ratio = costUsd / dailyBudgetUsd;

  let level = null;
  let field = null;
  if (costUsd >= dailyBudgetUsd) {
    level = 'exceeded';
    field = 'alert100SentAt';
  } else if (ratio >= alertRatio) {
    level = 'warning';
    field = 'alert80SentAt';
  } else {
    return;
  }

  // Đánh dấu atomic để đảm bảo mỗi mức chỉ gửi tối đa 1 email/ngày
  const claimed = await SystemAiBudget.findOneAndUpdate(
    { date, [field]: null },
    { $set: { [field]: new Date() } },
    { new: true }
  ).lean();

  if (!claimed) return;

  const recipients = await getAdminAlertRecipients();
  if (recipients.length === 0) {
    console.warn(`[AI Budget] Cảnh báo ngân sách (${level}: $${costUsd.toFixed(4)}/$${dailyBudgetUsd}) nhưng chưa có email admin để gửi.`);
    return;
  }

  await Promise.allSettled(
    recipients.map((email) =>
      emailService
        .sendAiBudgetAlertEmail(email, {
          level,
          date,
          costUsd,
          budgetUsd: dailyBudgetUsd,
          ratio,
          tokensUsed,
          requests
        })
        .catch((err) => {
          console.warn(`[AI Budget] Gửi email cảnh báo tới ${email} thất bại:`, err.message);
        })
    )
  );
};

/**
 * Cộng dồn mức tiêu thụ AI thực tế vào UserAiQuota và SystemAiBudget.
 * Được gọi từ aiUsage.service.recordUsage, không bao giờ throw.
 */
const recordBudgetConsumption = async ({
  userId = null,
  feature = '',
  totalTokens = 0,
  costUsd = 0,
  itemCount = 1,
  now = new Date()
} = {}) => {
  try {
    const tokens = Math.max(0, Math.round(Number(totalTokens) || 0));
    const cost = Math.max(0, Number(costUsd) || 0);
    if (tokens === 0 && cost === 0) return;

    const date = getTodayDateKey(now);

    let userOp = Promise.resolve();
    if (userId) {
      const userInc = {
        tokensUsed: tokens,
        costUsd: cost
      };
      if (feature === 'rag_index') {
        userInc.indexTokensUsed = tokens;
        userInc.indexChunksCount = Math.max(1, Math.round(Number(itemCount) || 1));
      }
      userOp = UserAiQuota.updateOne(
        { user: userId, date },
        { $inc: userInc },
        { upsert: true }
      ).exec();
    }

    const sysOp = SystemAiBudget.findOneAndUpdate(
      { date },
      {
        $inc: {
          costUsd: cost,
          tokensUsed: tokens,
          requests: 1
        }
      },
      { upsert: true, new: true }
    )
      .lean()
      .exec();

    const [, sysDoc] = await Promise.all([userOp, sysOp]);
    await maybeSendBudgetAlert(sysDoc);
  } catch (err) {
    console.warn('[AI Budget] Không thể cập nhật bộ đếm ngân sách:', err.message);
  }
};

/**
 * Kiểm tra hạn mức token lập chỉ mục RAG trong tháng của người dùng.
 */
const checkMonthlyIndexQuota = async (userId, now = new Date()) => {
  if (userId) {
    const effective = await planService.getEffectiveUserPlan(userId, now);
    if (effective.isPro || effective.planConfig.limits.dailyAiQuestions === 0) {
      return { allowed: true, used: 0, limit: 0, remaining: null, unlimited: true };
    }
  }

  const { monthlyIndexTokenLimitPerUser } = getBudgetConfig();
  if (!userId || monthlyIndexTokenLimitPerUser <= 0) {
    return { allowed: true, used: 0, limit: 0, remaining: null };
  }

  const monthPrefix = getTodayDateKey(now).slice(0, 7); // YYYY-MM
  const rows = await UserAiQuota.find({
    user: userId,
    date: { $regex: `^${monthPrefix}-` }
  })
    .select('indexTokensUsed')
    .lean();

  const used = rows.reduce((sum, r) => sum + (r.indexTokensUsed || 0), 0);
  const remaining = Math.max(0, monthlyIndexTokenLimitPerUser - used);

  return {
    allowed: used < monthlyIndexTokenLimitPerUser,
    used,
    limit: monthlyIndexTokenLimitPerUser,
    remaining,
    month: monthPrefix
  };
};

module.exports = {
  getBudgetConfig,
  getTodayDateKey,
  getNextDayResetInfo,
  checkSystemDailyBudget,
  reserveUserTokens,
  releaseReservation,
  recordBudgetConsumption,
  checkMonthlyIndexQuota
};
