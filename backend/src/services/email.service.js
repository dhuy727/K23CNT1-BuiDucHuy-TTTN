const nodemailer = require("nodemailer");

/**
 * Kiểm tra cấu hình Gmail REST API (Google Cloud OAuth2 qua HTTPS port 443 - hoạt động tốt trên Render Free)
 */
const isGmailApiConfigured = () => Boolean(
  process.env.GOOGLE_CLIENT_ID &&
  process.env.GOOGLE_CLIENT_SECRET &&
  process.env.GOOGLE_REFRESH_TOKEN &&
  process.env.EMAIL_USER
);

/**
 * Kiểm tra cấu hình SMTP cổ điển (port 465/587 - dùng được ở local, bị Render Free chặn)
 */
const isSmtpConfigured = () => Boolean(
  process.env.EMAIL_HOST &&
  process.env.EMAIL_PORT &&
  process.env.EMAIL_USER &&
  process.env.EMAIL_APP_PASSWORD
);

/**
 * Lấy access_token mới từ refresh_token qua Google OAuth2 token endpoint
 */
const getGoogleAccessToken = async () => {
  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID,
    client_secret: process.env.GOOGLE_CLIENT_SECRET,
    refresh_token: process.env.GOOGLE_REFRESH_TOKEN,
    grant_type: 'refresh_token'
  });

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000);

  try {
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
      signal: controller.signal
    });
    clearTimeout(timeoutId);

    const data = await res.json();
    if (!res.ok || !data.access_token) {
      throw new Error(`Google OAuth2 lỗi: ${data.error_description || data.error || 'Không nhận được access_token'}`);
    }
    return data.access_token;
  } catch (err) {
    clearTimeout(timeoutId);
    if (err.name === 'AbortError') {
      throw new Error('Kết nối tới Google OAuth2 bị quá thời gian chờ (10s timeout).');
    }
    throw err;
  }
};

/**
 * Gửi email bằng Gmail REST API qua HTTPS (cổng 443)
 */
const sendMailViaGmailApi = async (message) => {
  // 1. Biên dịch email thành RFC 2822 raw buffer hoàn chỉnh (hỗ trợ đầy đủ tiếng Việt UTF-8)
  const compiler = nodemailer.createTransport({ streamTransport: true, buffer: true });
  const compiled = await compiler.sendMail(message);

  // 2. Chuyển sang Base64URL theo chuẩn của Gmail REST API
  const rawBase64Url = compiled.message.toString('base64url');

  // 3. Lấy access token mới từ refresh token
  const accessToken = await getGoogleAccessToken();

  // 4. Gửi email qua HTTPS API (Port 443 không bao giờ bị Render chặn)
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000);

  try {
    const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ raw: rawBase64Url }),
      signal: controller.signal
    });
    clearTimeout(timeoutId);

    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(`Gmail API từ chối gửi (${res.status}): ${errData.error?.message || res.statusText}`);
    }
    return await res.json();
  } catch (err) {
    clearTimeout(timeoutId);
    if (err.name === 'AbortError') {
      throw new Error('Gửi email qua Gmail API bị quá thời gian chờ (10s timeout).');
    }
    throw err;
  }
};

/**
 * Gửi email qua SMTP cổ điển với timeout 10s (chỉ hoạt động khi chạy localhost)
 */
const sendMailViaSmtp = async (message) => {
  const transporter = nodemailer.createTransport({
    host: process.env.EMAIL_HOST,
    port: Number(process.env.EMAIL_PORT),
    secure: process.env.EMAIL_SECURE === 'true',
    auth: { user: process.env.EMAIL_USER, pass: process.env.EMAIL_APP_PASSWORD },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 10000
  });
  await transporter.sendMail(message);
};

const sendMail = async (message) => {
  if (process.env.NODE_ENV === 'test') return;

  if (isGmailApiConfigured()) {
    try {
      return await sendMailViaGmailApi(message);
    } catch (gmailErr) {
      if (isSmtpConfigured()) {
        console.warn(`[EmailService] Gmail API lỗi (${gmailErr.message}), tự động chuyển sang SMTP dự phòng...`);
        return await sendMailViaSmtp(message);
      }
      throw gmailErr;
    }
  }

  if (isSmtpConfigured()) {
    return await sendMailViaSmtp(message);
  }

  throw new Error(
    'Dịch vụ email chưa được cấu hình. Trên Render, vui lòng cấu hình GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN và EMAIL_USER để gửi mail qua Gmail REST API.'
  );
};

const sendVerificationEmail = async (
  email,
  name,
  code
) => {
  await sendMail({
    from: `"DocuFlow - Quản lý tài liệu" <${process.env.EMAIL_USER}>`,
    to: email,
    subject: "Xác thực tài khoản DocuFlow",

    html: `
      <h2>Xin chào ${name}</h2>

      <p>
        Cảm ơn bạn đã đăng ký tài khoản DocuFlow.
      </p>

      <p>
        Mã xác thực tài khoản của bạn là:
      </p>

      <p style="font-size: 28px; font-weight: bold; letter-spacing: 6px; color: #4f46e5;">
        ${code}
      </p>

      <p>
        Mã có hiệu lực trong 15 phút. Không chia sẻ mã này với bất kỳ ai.
      </p>
    `,
  });
};

const sendPasswordResetEmail = async (
  email,
  name,
  token
) => {
  const resetUrl =
    `${process.env.CLIENT_URL}/reset-password?token=${token}`;

  await sendMail({
    from: `"DocuFlow - Quản lý tài liệu" <${process.env.EMAIL_USER}>`,
    to: email,
    subject: "Đặt lại mật khẩu DocuFlow",

    html: `
      <h2>Xin chào ${name}</h2>

      <p>
        Bạn vừa yêu cầu đặt lại mật khẩu.
      </p>

      <p>
        Click vào link bên dưới:
      </p>

      <a href="${resetUrl}" style="display:inline-block;padding:10px 20px;background-color:#4f46e5;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:bold;">
        Đặt lại mật khẩu
      </a>

      <p>
        Link có hiệu lực trong 15 phút.
      </p>
    `,
  });
};

const sendAiBudgetAlertEmail = async (
  email,
  {
    level = 'warning',
    date = '',
    costUsd = 0,
    budgetUsd = 0,
    ratio = 0,
    tokensUsed = 0,
    requests = 0
  } = {}
) => {
  const isExceeded = level === 'exceeded';
  const pct = Math.round((ratio || 0) * 100);
  const subject = isExceeded
    ? `[DocuFlow] KHẨN: Đã vượt ngân sách AI ngày ${date} (${pct}%)`
    : `[DocuFlow] Cảnh báo: Ngân sách AI ngày ${date} đã đạt ${pct}%`;

  await sendMail({
    from: `"DocuFlow - Cảnh báo AI" <${process.env.EMAIL_USER}>`,
    to: email,
    subject,
    html: `
      <h2 style="color: ${isExceeded ? '#dc2626' : '#d97706'};">
        ${isExceeded ? 'Đã kích hoạt ngắt mạch AI toàn hệ thống' : 'Cảnh báo sớm ngân sách AI'}
      </h2>
      <p>
        Hệ thống DocuFlow ghi nhận chi phí AI trong ngày <strong>${date}</strong> (GMT+7) đã đạt
        <strong>$${Number(costUsd).toFixed(4)} / $${Number(budgetUsd).toFixed(2)}</strong> (${pct}%).
      </p>
      <ul>
        <li>Tổng token trong ngày: <strong>${Number(tokensUsed).toLocaleString('vi-VN')}</strong></li>
        <li>Tổng lượt gọi AI: <strong>${Number(requests).toLocaleString('vi-VN')}</strong></li>
        <li>Trạng thái: <strong>${isExceeded ? 'Đang tạm ngắt RAG Chat (HTTP 503) đến 00:00 hôm sau' : 'Đang hoạt động bình thường'}</strong></li>
      </ul>
      <p>
        Bạn có thể điều chỉnh biến môi trường <code>AI_DAILY_BUDGET_USD</code> hoặc kiểm tra chi tiết bằng
        <code>node scripts/ai-usage-report.js --days=1</code>.
      </p>
    `,
  });
};

const formatDateVn = (date) => {
  if (!date) return 'Không giới hạn';
  return new Date(date).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
};

const formatVnd = (amount) => `${Number(amount || 0).toLocaleString('vi-VN')} đ`;

const sendSubscriptionActivatedEmail = async (
  email,
  { name = 'bạn', orderCode = '', billingCycle = 'monthly', amountVnd = 0, expiresAt = null } = {}
) => {
  const cycleLabel = billingCycle === 'yearly' ? 'Gói Pro Năm (365 ngày)' : billingCycle === 'monthly' ? 'Gói Pro Tháng (30 ngày)' : 'Gói Pro';
  const appUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
  await sendMail({
    from: `"DocuFlow - Gói dịch vụ" <${process.env.EMAIL_USER}>`,
    to: email,
    subject: `[DocuFlow] Kích hoạt thành công ${cycleLabel} (${orderCode})`,
    html: `
      <h2 style="color: #4f46e5;">Chúc mừng ${name}! Gói DocuFlow Pro đã được kích hoạt</h2>
      <p>Cảm ơn bạn đã nâng cấp tài khoản. Dưới đây là thông tin chi tiết gói dịch vụ của bạn:</p>
      <ul>
        <li>Mã giao dịch: <strong>${orderCode}</strong></li>
        <li>Gói dịch vụ: <strong>${cycleLabel}</strong></li>
        <li>Số tiền: <strong>${formatVnd(amountVnd)}</strong></li>
        <li>Hiệu lực đến: <strong>${formatDateVn(expiresAt)}</strong></li>
      </ul>
      <p>Bạn hiện đã có <strong>5 GB dung lượng lưu trữ</strong>, tải tệp, Trợ lý AI và Quy tắc Tự động hóa <strong>không giới hạn</strong>.</p>
      <p><a href="${appUrl}/settings/billing" style="color: #4f46e5;">Xem chi tiết gói & lịch sử giao dịch →</a></p>
    `
  });
};

const sendSubscriptionExpiringEmail = async (
  email,
  { name = 'bạn', expiresAt = null, daysLeft = 2 } = {}
) => {
  const appUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
  await sendMail({
    from: `"DocuFlow - Nhắc gia hạn" <${process.env.EMAIL_USER}>`,
    to: email,
    subject: `[DocuFlow] Gói Pro của bạn sắp hết hạn trong ${daysLeft} ngày`,
    html: `
      <h2 style="color: #d97706;">Gói DocuFlow Pro của bạn chuẩn bị hết hạn</h2>
      <p>Xin chào <strong>${name}</strong>,</p>
      <p>Gói <strong>DocuFlow Pro</strong> của bạn sẽ hết hạn vào lúc <strong>${formatDateVn(expiresAt)}</strong> (còn khoảng ${daysLeft} ngày).</p>
      <p>Nếu không gia hạn kịp thời, tài khoản sẽ tự động chuyển về gói <strong>Free</strong>:</p>
      <ul>
        <li>Toàn bộ tệp tin và quy tắc tự động hóa cũ của bạn vẫn được <strong>giữ nguyên an toàn</strong>.</li>
        <li>Nếu dung lượng đang dùng vượt quá giới hạn gói Free (1 GB) hoặc vượt số quy tắc cho phép (10 rules), bạn sẽ tạm thời không thể tải tệp mới hoặc tạo thêm quy tắc cho tới khi giải phóng bớt hoặc gia hạn lại Pro.</li>
      </ul>
      <p><a href="${appUrl}/pricing" style="display:inline-block;padding:10px 18px;background:#4f46e5;color:#fff;text-decoration:none;border-radius:6px;font-weight:600;">Gia hạn DocuFlow Pro ngay</a></p>
    `
  });
};

const sendSubscriptionExpiredEmail = async (email, { name = 'bạn', expiredAt = null } = {}) => {
  const appUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
  await sendMail({
    from: `"DocuFlow - Gói dịch vụ" <${process.env.EMAIL_USER}>`,
    to: email,
    subject: `[DocuFlow] Gói Pro của bạn đã hết hạn và chuyển về gói Free`,
    html: `
      <h2 style="color: #dc2626;">Gói DocuFlow Pro đã hết hạn</h2>
      <p>Xin chào <strong>${name}</strong>,</p>
      <p>Gói <strong>DocuFlow Pro</strong> của bạn đã hết hạn vào lúc <strong>${formatDateVn(expiredAt)}</strong>. Tài khoản đã được chuyển về gói <strong>Free</strong>.</p>
      <p>Mọi tệp tin và quy tắc tự động hóa trước đó của bạn vẫn được giữ nguyên. Nếu bạn đang dùng vượt hạn mức gói Free, vui lòng giải phóng dung lượng hoặc gia hạn lại Pro để tiếp tục tải lên không giới hạn.</p>
      <p><a href="${appUrl}/pricing" style="display:inline-block;padding:10px 18px;background:#4f46e5;color:#fff;text-decoration:none;border-radius:6px;font-weight:600;">Nâng cấp lại Pro</a></p>
    `
  });
};

module.exports = {
  sendVerificationEmail,
  sendPasswordResetEmail,
  sendAiBudgetAlertEmail,
  sendSubscriptionActivatedEmail,
  sendSubscriptionExpiringEmail,
  sendSubscriptionExpiredEmail
};
