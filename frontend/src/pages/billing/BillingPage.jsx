import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Crown,
  HardDrive,
  Sparkles,
  Zap,
  AlertTriangle,
  Receipt,
  Calendar,
  ArrowUpRight
} from 'lucide-react';
import billingService from '../../services/billingService';
import Pagination from '../../components/common/Pagination';
import { useToast } from '../../contexts/ToastContext';

const formatVnd = (n) => `${Number(n || 0).toLocaleString('vi-VN')} đ`;

const PROVIDER_LABELS = {
  mock_qr: 'Chuyển khoản QR (Sandbox)',
  mock_card: 'Thẻ thanh toán (Sandbox)',
  mock_ewallet: 'Ví điện tử (Sandbox)',
  admin_grant: 'Quản trị viên cấp'
};

const BillingPage = () => {
  const navigate = useNavigate();
  const toast = useToast();
  const [summary, setSummary] = useState(null);
  const [transactions, setTransactions] = useState([]);
  const [pagination, setPagination] = useState(null);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);

  const fetchAll = async () => {
    setLoading(true);
    try {
      const [meRes, txRes] = await Promise.all([
        billingService.getMyBillingSummary(),
        billingService.getMyTransactions({ page, limit: 10 })
      ]);
      setSummary(meRes.data || null);
      setTransactions(txRes.data || []);
      setPagination(txRes.metadata || null);
    } catch (err) {
      toast.error('Không thể tải thông tin gói dịch vụ');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAll();
  }, [page]);

  if (loading) {
    return (
      <main className="page-body" style={{ textAlign: 'center', paddingTop: '80px', color: 'var(--text-muted)' }}>
        <span className="spinner" style={{ width: 36, height: 36, margin: '0 auto' }} />
      </main>
    );
  }

  const plan = summary?.plan || {};
  const usage = summary?.usage || {};
  const limits = summary?.limits || {};
  const softLock = summary?.softLock || {};

  const aiPct = usage.ai?.unlimited
    ? 0
    : Math.min(100, Math.round(((usage.ai?.questionsUsed || 0) / Math.max(1, usage.ai?.questionsLimit || 15)) * 100));
  const autoPct = usage.automation?.unlimited
    ? 0
    : Math.min(100, Math.round(((usage.automation?.rulesCount || 0) / Math.max(1, usage.automation?.rulesLimit || 10)) * 100));

  return (
    <main className="page-body">
      <div className="billing-page">
        <div className="drive-action-bar" style={{ marginBottom: '20px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '1.25rem', fontWeight: 800 }}>
            <Crown size={24} style={{ color: plan.isPro ? '#7c3aed' : 'var(--primary-600)' }} />
            <span>Gói dịch vụ & Hạn mức sử dụng</span>
          </div>
          {!plan.isAdminPro && (
            <button type="button" className="btn btn-primary" onClick={() => navigate('/pricing')}>
              <Crown size={15} />
              <span>{plan.isPro ? 'Gia hạn Pro' : 'Nâng cấp lên Pro'}</span>
              <ArrowUpRight size={15} />
            </button>
          )}
        </div>

        {/* Cảnh báo Soft-lock nếu đang vượt hạn mức Free */}
        {softLock.active && (
          <div className="billing-banner is-danger">
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <AlertTriangle size={20} />
              <div>
                <strong>Tài khoản đang ở chế độ Soft-lock (vượt hạn mức gói Free)</strong>
                <div style={{ fontSize: '0.84rem', marginTop: '2px' }}>
                  Dữ liệu và quy tắc cũ vẫn được giữ nguyên. Vui lòng xóa bớt tệp/quy tắc về dưới hạn mức Free hoặc gia hạn Pro để tiếp tục tải lên và tạo mới.
                </div>
              </div>
            </div>
            <button type="button" className="btn btn-primary" onClick={() => navigate('/pricing')}>
              Gia hạn Pro ngay
            </button>
          </div>
        )}

        {/* Cảnh báo sắp hết hạn Pro (trong vòng 2 ngày) */}
        {plan.isPro && plan.isExpiringSoon && !plan.isAdminPro && (
          <div className="billing-banner is-warning">
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <Calendar size={20} />
              <div>
                <strong>Gói Pro của bạn sắp hết hạn (còn {plan.daysRemaining} ngày)</strong>
                <div style={{ fontSize: '0.84rem', marginTop: '2px' }}>
                  Hết hạn vào {new Date(plan.subscription.expiresAt).toLocaleString('vi-VN')}. Hãy gia hạn để không bị gián đoạn.
                </div>
              </div>
            </div>
            <button type="button" className="btn btn-primary" onClick={() => navigate('/pricing')}>
              Gia hạn ngay
            </button>
          </div>
        )}

        {/* Card gói hiện tại */}
        <div
          className="billing-usage-card"
          style={{
            marginBottom: '20px',
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: '12px'
          }}
        >
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
              <span style={{ fontSize: '1.1rem', fontWeight: 800 }}>Gói {plan.name || 'Free'}</span>
              <span className={`plan-pill ${plan.isPro ? 'is-pro' : 'is-free'}`}>
                {plan.isAdminPro ? 'ADMIN PRO' : plan.isPro ? 'PRO' : 'FREE'}
              </span>
            </div>
            <div style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
              {plan.isAdminPro
                ? 'Tài khoản Quản trị viên được cấp quyền Pro vĩnh viễn.'
                : plan.isPro && plan.subscription?.expiresAt
                  ? `Hiệu lực đến: ${new Date(plan.subscription.expiresAt).toLocaleString('vi-VN')} (còn ${plan.daysRemaining} ngày)`
                  : `Giới hạn tải tệp: tối đa ${limits.maxFilesPerUpload || 'không giới hạn'} tệp/lần • ${limits.maxFileSizeFormatted}/tệp`}
            </div>
          </div>
        </div>

        {/* 3 thẻ mức sử dụng */}
        <div className="billing-usage-grid">
          {/* Dung lượng */}
          <div className="billing-usage-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: '7px' }}>
                <HardDrive size={17} style={{ color: 'var(--primary-600)' }} /> Dung lượng lưu trữ
              </span>
              <span style={{ fontSize: '0.82rem', fontWeight: 700 }}>
                {usage.storage?.percentage || 0}%
              </span>
            </div>
            <div style={{ fontSize: '0.9rem', fontWeight: 600 }}>
              {usage.storage?.usedFormatted || '0 B'} / {usage.storage?.limitFormatted || '1 GB'}
            </div>
            <div className="billing-progress-track">
              <div
                className={`billing-progress-fill ${
                  usage.storage?.isOverLimit || usage.storage?.percentage > 90
                    ? 'is-danger'
                    : usage.storage?.percentage > 75
                      ? 'is-warning'
                      : ''
                }`}
                style={{ width: `${Math.min(100, usage.storage?.percentage || 0)}%` }}
              />
            </div>
            <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
              Tải lên: {limits.maxFilesPerUpload > 0 ? `tối đa ${limits.maxFilesPerUpload} tệp/lần` : 'Không giới hạn số tệp'} • {limits.maxFileSizeFormatted}/tệp
            </div>
          </div>

          {/* Hạn mức AI */}
          <div className="billing-usage-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: '7px' }}>
                <Sparkles size={17} style={{ color: '#8b5cf6' }} /> Câu hỏi AI hôm nay
              </span>
              {usage.ai?.unlimited && <span className="plan-pill is-pro">Không giới hạn</span>}
            </div>
            <div style={{ fontSize: '0.9rem', fontWeight: 600 }}>
              {usage.ai?.unlimited
                ? `${usage.ai?.questionsUsed || 0} câu đã hỏi hôm nay (Không giới hạn)`
                : `${usage.ai?.questionsUsed || 0} / ${usage.ai?.questionsLimit || 15} câu hỏi`}
            </div>
            <div className="billing-progress-track">
              <div
                className={`billing-progress-fill ${
                  usage.ai?.unlimited ? 'is-pro' : aiPct >= 90 ? 'is-danger' : aiPct >= 75 ? 'is-warning' : ''
                }`}
                style={{ width: usage.ai?.unlimited ? '100%' : `${aiPct}%` }}
              />
            </div>
            <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
              {usage.ai?.unlimited
                ? 'Hỏi đáp RAG & lập chỉ mục không giới hạn'
                : 'Hạn mức câu hỏi làm mới lúc 00:00 mỗi ngày'}
            </div>
          </div>

          {/* Automation Rules */}
          <div className="billing-usage-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: '7px' }}>
                <Zap size={17} style={{ color: '#f59e0b' }} /> Quy tắc Tự động hóa
              </span>
              {usage.automation?.unlimited && <span className="plan-pill is-pro">Không giới hạn</span>}
            </div>
            <div style={{ fontSize: '0.9rem', fontWeight: 600 }}>
              {usage.automation?.unlimited
                ? `${usage.automation?.rulesCount || 0} quy tắc (Không giới hạn)`
                : `${usage.automation?.rulesCount || 0} / ${usage.automation?.rulesLimit || 10} quy tắc`}
            </div>
            <div className="billing-progress-track">
              <div
                className={`billing-progress-fill ${
                  usage.automation?.unlimited
                    ? 'is-pro'
                    : usage.automation?.isOverLimit || autoPct >= 90
                      ? 'is-danger'
                      : autoPct >= 75
                        ? 'is-warning'
                        : ''
                }`}
                style={{ width: usage.automation?.unlimited ? '100%' : `${autoPct}%` }}
              />
            </div>
            <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
              {usage.automation?.unlimited
                ? 'Tạo quy tắc phân loại & di chuyển tệp không giới hạn'
                : 'Nâng cấp Pro để mở khóa quy tắc không giới hạn'}
            </div>
          </div>
        </div>

        {/* Lịch sử giao dịch */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 700, fontSize: '1.02rem', marginBottom: '12px' }}>
          <Receipt size={18} style={{ color: 'var(--primary-600)' }} />
          <span>Lịch sử giao dịch</span>
        </div>

        {transactions.length === 0 ? (
          <div className="billing-usage-card" style={{ textAlign: 'center', padding: '32px', color: 'var(--text-muted)' }}>
            Chưa có giao dịch nâng cấp nào.
          </div>
        ) : (
          <>
            <div className="file-table-container">
              <table className="file-table">
                <thead>
                  <tr>
                    <th>Mã đơn</th>
                    <th>Gói / Chu kỳ</th>
                    <th>Phương thức</th>
                    <th>Số tiền</th>
                    <th>Trạng thái</th>
                    <th>Thời gian</th>
                  </tr>
                </thead>
                <tbody>
                  {transactions.map((tx) => (
                    <tr key={tx._id}>
                      <td><code>{tx.orderCode}</code></td>
                      <td>
                        <strong>{tx.planCode?.toUpperCase()}</strong> ({tx.durationDays} ngày)
                      </td>
                      <td>{PROVIDER_LABELS[tx.provider] || tx.provider}</td>
                      <td style={{ fontWeight: 600 }}>{formatVnd(tx.amountVnd)}</td>
                      <td>
                        <span
                          className={`badge ${
                            tx.status === 'completed'
                              ? 'badge-emerald'
                              : tx.status === 'pending'
                                ? 'badge-amber'
                                : 'badge-rose'
                          }`}
                        >
                          {tx.status === 'completed'
                            ? 'Thành công'
                            : tx.status === 'pending'
                              ? 'Chờ xử lý'
                              : tx.status === 'failed'
                                ? 'Thất bại'
                                : 'Đã hủy'}
                        </span>
                      </td>
                      <td>{new Date(tx.createdAt).toLocaleString('vi-VN')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination pagination={pagination} onPageChange={(p) => setPage(p)} />
          </>
        )}
      </div>
    </main>
  );
};

export default BillingPage;
