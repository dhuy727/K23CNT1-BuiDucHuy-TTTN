/**
 * Middleware kiểm soát ngân sách AI toàn hệ thống và hạn mức token ngày của từng người dùng.
 */

const {
  reserveUserTokens,
  releaseReservation,
  checkSystemDailyBudget,
  checkMonthlyIndexQuota,
  getNextDayResetInfo
} = require('../services/aiBudget.service');
const { estimateTokens } = require('../services/chunking.service');

const estimateChatReservationTokens = (message = '') => {
  const contextBudget = parseInt(process.env.RAG_CONTEXT_TOKEN_BUDGET, 10) || 1800;
  const historyBudget = parseInt(process.env.RAG_HISTORY_TOKEN_BUDGET, 10) || 600;
  const maxOutput = parseInt(process.env.RAG_MAX_OUTPUT_TOKENS, 10) || 1024;
  const questionTokens = estimateTokens(String(message || '').slice(0, 2000));
  return questionTokens + contextBudget + historyBudget + maxOutput;
};

/**
 * Guard cho endpoint RAG chat stream:
 * - Chặn 503 nếu hệ thống vượt ngân sách AI ngày (AI_DAILY_BUDGET_USD).
 * - Chặn 429 kèm Retry-After (đến 00:00 hôm sau) nếu user hết quota token ngày.
 * - Đặt chỗ token trước khi gọi LLM và tự động giải phóng khi response kết thúc / bị hủy.
 */
const aiBudgetGuard = async (req, res, next) => {
  try {
    const userId = req.user?._id;
    const estimatedTokens = estimateChatReservationTokens(req.body?.message);

    const check = await reserveUserTokens({ userId, estimatedTokens });

    if (!check.allowed) {
      res.setHeader('Retry-After', String(check.retryAfterSeconds));
      const errorCode =
        check.reason === 'system_budget_exceeded'
          ? 'AI_DAILY_BUDGET_EXCEEDED'
          : check.reason === 'user_question_quota_exceeded'
            ? 'AI_DAILY_QUESTION_LIMIT_EXCEEDED'
            : 'AI_DAILY_QUOTA_EXCEEDED';
      return res.status(check.statusCode).json({
        success: false,
        code: errorCode,
        message: check.message,
        retryAfter: check.retryAfterSeconds,
        resetAt: check.resetAt,
        ...(check.quota ? { quota: check.quota } : {})
      });
    }

    if (check.quota) {
      if (check.quota.limit > 0) {
        res.setHeader('X-AI-Quota-Limit', String(check.quota.limit));
        res.setHeader('X-AI-Quota-Remaining', String(check.quota.remaining));
      }
      if (check.quota.questionsLimit > 0) {
        res.setHeader('X-AI-Questions-Limit', String(check.quota.questionsLimit));
        res.setHeader('X-AI-Questions-Remaining', String(check.quota.questionsRemaining));
      }
      if (check.quota.resetAt) {
        res.setHeader('X-AI-Quota-Reset', check.quota.resetAt);
      }
    }

    if (check.reservation) {
      req.aiBudgetReservation = check.reservation;
      const cleanup = () => {
        releaseReservation(check.reservation);
      };
      res.once('finish', cleanup);
      res.once('close', cleanup);
    }

    return next();
  } catch (err) {
    // Không làm sập hệ thống nếu bộ đếm quota gặp lỗi tạm thời
    console.warn('[AI Budget Middleware] Lỗi kiểm tra quota, tạm thời cho phép đi tiếp:', err.message);
    return next();
  }
};

/**
 * Guard cho endpoint reindex thủ công:
 * - Chặn 503 nếu hệ thống vượt ngân sách ngày.
 * - Chặn 429 nếu user vượt hạn mức token lập chỉ mục trong tháng.
 */
const aiIndexBudgetGuard = async (req, res, next) => {
  try {
    const sysStatus = await checkSystemDailyBudget();
    if (sysStatus.exceeded) {
      const resetInfo = getNextDayResetInfo();
      res.setHeader('Retry-After', String(resetInfo.retryAfterSeconds));
      return res.status(503).json({
        success: false,
        code: 'AI_DAILY_BUDGET_EXCEEDED',
        message: 'Hệ thống AI tạm ngừng lập chỉ mục do đã đạt ngân sách trong ngày. Vui lòng thử lại sau 00:00.',
        retryAfter: resetInfo.retryAfterSeconds,
        resetAt: resetInfo.resetAt
      });
    }

    const indexQuota = await checkMonthlyIndexQuota(req.user?._id);
    if (!indexQuota.allowed) {
      return res.status(429).json({
        success: false,
        code: 'AI_MONTHLY_INDEX_QUOTA_EXCEEDED',
        message: `Bạn đã sử dụng hết hạn mức lập chỉ mục RAG trong tháng (${indexQuota.limit.toLocaleString('vi-VN')} token).`,
        quota: indexQuota
      });
    }

    return next();
  } catch (err) {
    console.warn('[AI Budget Middleware] Lỗi kiểm tra hạn mức lập chỉ mục:', err.message);
    return next();
  }
};

module.exports = {
  aiBudgetGuard,
  aiIndexBudgetGuard,
  estimateChatReservationTokens
};
