import React, { useEffect, useState } from 'react';
import { Crown, RotateCcw, Save, Users, DollarSign, Receipt, Settings2 } from 'lucide-react';
import billingService from '../../services/billingService';
import Pagination from '../../components/common/Pagination';
import ConfirmDialog from '../../components/common/ConfirmDialog';
import { useToast } from '../../contexts/ToastContext';

const MB = 1024 * 1024;
const GB = 1024 * 1024 * 1024;
const formatVnd = (n) => `${Number(n || 0).toLocaleString('vi-VN')} đ`;

const toFormState = (plan) => ({
  name: plan.name || '',
  description: plan.description || '',
  priceMonthlyVnd: plan.priceMonthlyVnd ?? 0,
  priceYearlyVnd: plan.priceYearlyVnd ?? 0,
  storageGb: Number(((plan.limits?.storageBytes || 0) / GB).toFixed(2)),
  maxFileSizeMb: Number(((plan.limits?.maxFileSizeBytes || 0) / MB).toFixed(0)),
  maxFilesPerUpload: plan.limits?.maxFilesPerUpload ?? 0,
  dailyAiQuestions: plan.limits?.dailyAiQuestions ?? 0,
  maxAutomationRules: plan.limits?.maxAutomationRules ?? 0
});

const AdminPlansPage = () => {
  const toast = useToast();
  const [forms, setForms] = useState({ free: null, pro: null });
  const [overview, setOverview] = useState(null);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [savingCode, setSavingCode] = useState(null);
  const [confirmReset, setConfirmReset] = useState(false);

  const fetchAll = async () => {
    setLoading(true);
    try {
      const [plansRes, ovRes] = await Promise.all([
        billingService.getPlans(),
        billingService.adminGetOverview({ page, limit: 10 })
      ]);
      const list = plansRes.data || [];
      const freeDoc = list.find((p) => p.code === 'free');
      const proDoc = list.find((p) => p.code === 'pro');
      setForms({
        free: freeDoc ? toFormState(freeDoc) : null,
        pro: proDoc ? toFormState(proDoc) : null
      });
      setOverview(ovRes.data || null);
    } catch (err) {
      toast.error('Không thể tải cấu hình gói dịch vụ');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAll();
  }, [page]);

  const updateField = (code, field, value) => {
    setForms((prev) => ({
      ...prev,
      [code]: {
        ...prev[code],
        [field]: value
      }
    }));
  };

  const handleSavePlan = async (code) => {
    const f = forms[code];
    if (!f) return;
    setSavingCode(code);
    try {
      await billingService.adminUpdatePlan(code, {
        name: f.name,
        description: f.description,
        priceMonthlyVnd: Number(f.priceMonthlyVnd) || 0,
        priceYearlyVnd: Number(f.priceYearlyVnd) || 0,
        limits: {
          storageBytes: Math.round((Number(f.storageGb) || 1) * GB),
          maxFileSizeBytes: Math.round((Number(f.maxFileSizeMb) || 0) * MB),
          maxFilesPerUpload: Math.max(0, parseInt(f.maxFilesPerUpload, 10) || 0),
          dailyAiQuestions: Math.max(0, parseInt(f.dailyAiQuestions, 10) || 0),
          maxAutomationRules: Math.max(0, parseInt(f.maxAutomationRules, 10) || 0)
        }
      });
      toast.success(`Đã lưu cấu hình gói ${code.toUpperCase()} — áp dụng ngay lập tức!`);
      window.dispatchEvent(new Event('billing:updated'));
      fetchAll();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Cập nhật cấu hình gói thất bại');
    } finally {
      setSavingCode(null);
    }
  };

  const handleResetDefaults = async () => {
    try {
      await billingService.adminResetPlans();
      toast.success('Đã khôi phục cấu hình Free & Pro về mặc định');
      setConfirmReset(false);
      fetchAll();
    } catch (err) {
      toast.error('Không thể khôi phục mặc định');
    }
  };

  const renderPlanEditor = (code) => {
    const f = forms[code];
    if (!f) return null;
    const isPro = code === 'pro';

    return (
      <div className="admin-plan-card" key={code}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 800, fontSize: '1.05rem' }}>
            <Crown size={18} style={{ color: isPro ? '#7c3aed' : 'var(--text-muted)' }} />
            <span>Cấu hình gói {isPro ? 'PRO' : 'FREE'}</span>
          </div>
          <span className={`plan-pill ${isPro ? 'is-pro' : 'is-free'}`}>{code.toUpperCase()}</span>
        </div>

        <div className="form-group">
          <label className="form-label">Tên hiển thị</label>
          <input
            type="text"
            className="form-input"
            value={f.name}
            onChange={(e) => updateField(code, 'name', e.target.value)}
          />
        </div>

        <div className="form-group">
          <label className="form-label">Mô tả ngắn</label>
          <input
            type="text"
            className="form-input"
            value={f.description}
            onChange={(e) => updateField(code, 'description', e.target.value)}
          />
        </div>

        {isPro && (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginBottom: '14px' }}>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label">Giá Tháng (VND)</label>
              <input
                type="number"
                min="0"
                step="1000"
                className="form-input"
                value={f.priceMonthlyVnd}
                onChange={(e) => updateField(code, 'priceMonthlyVnd', e.target.value)}
              />
            </div>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label">Giá Năm (VND)</label>
              <input
                type="number"
                min="0"
                step="1000"
                className="form-input"
                value={f.priceYearlyVnd}
                onChange={(e) => updateField(code, 'priceYearlyVnd', e.target.value)}
              />
            </div>
          </div>
        )}

        <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginBottom: '10px' }}>
          Nhập <strong>0</strong> cho các giới hạn bên dưới nếu muốn đặt là <strong>Không giới hạn</strong>.
        </div>

        <div className="admin-limit-row">
          <label>Dung lượng lưu trữ (GB)</label>
          <input
            type="number"
            min="0.1"
            step="0.5"
            className="form-input"
            style={{ width: '120px' }}
            value={f.storageGb}
            onChange={(e) => updateField(code, 'storageGb', e.target.value)}
          />
        </div>

        <div className="admin-limit-row">
          <label>Tối đa / tệp tải lên (MB, 0 = KGH)</label>
          <input
            type="number"
            min="0"
            className="form-input"
            style={{ width: '120px' }}
            value={f.maxFileSizeMb}
            onChange={(e) => updateField(code, 'maxFileSizeMb', e.target.value)}
          />
        </div>

        <div className="admin-limit-row">
          <label>Số tệp tối đa / lần tải (0 = KGH)</label>
          <input
            type="number"
            min="0"
            className="form-input"
            style={{ width: '120px' }}
            value={f.maxFilesPerUpload}
            onChange={(e) => updateField(code, 'maxFilesPerUpload', e.target.value)}
          />
        </div>

        <div className="admin-limit-row">
          <label>Câu hỏi AI / ngày (0 = KGH)</label>
          <input
            type="number"
            min="0"
            className="form-input"
            style={{ width: '120px' }}
            value={f.dailyAiQuestions}
            onChange={(e) => updateField(code, 'dailyAiQuestions', e.target.value)}
          />
        </div>

        <div className="admin-limit-row">
          <label>Quy tắc Tự động hóa tối đa (0 = KGH)</label>
          <input
            type="number"
            min="0"
            className="form-input"
            style={{ width: '120px' }}
            value={f.maxAutomationRules}
            onChange={(e) => updateField(code, 'maxAutomationRules', e.target.value)}
          />
        </div>

        <button
          type="button"
          className="btn btn-primary"
          style={{ width: '100%', justifyContent: 'center', marginTop: '10px' }}
          disabled={savingCode === code}
          onClick={() => handleSavePlan(code)}
        >
          {savingCode === code ? <span className="spinner" /> : <><Save size={15} /><span>Lưu cấu hình gói {code.toUpperCase()}</span></>}
        </button>
      </div>
    );
  };

  const stats = overview?.stats || {};

  return (
    <main className="page-body">
      <div className="billing-page">
        <div className="drive-action-bar" style={{ marginBottom: '20px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '1.25rem', fontWeight: 800 }}>
            <Settings2 size={24} style={{ color: 'var(--primary-600)' }} />
            <span>Quản lý Gói dịch vụ & Doanh thu</span>
          </div>
          <button type="button" className="btn btn-secondary" onClick={() => setConfirmReset(true)}>
            <RotateCcw size={15} />
            <span>Khôi phục mặc định</span>
          </button>
        </div>

        {loading ? (
          <div style={{ textAlign: 'center', padding: '70px 20px', color: 'var(--text-muted)' }}>
            <span className="spinner" style={{ width: 34, height: 34, margin: '0 auto' }} />
          </div>
        ) : (
          <>
            {/* KPI Tổng quan */}
            <div className="billing-usage-grid">
              <div className="billing-usage-card">
                <span style={{ fontSize: '0.82rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Crown size={15} style={{ color: '#7c3aed' }} /> Người dùng Pro (gồm Admin)
                </span>
                <div style={{ fontSize: '1.5rem', fontWeight: 800 }}>
                  {stats.activeProUsers || 0} <span style={{ fontSize: '0.85rem', fontWeight: 500, color: 'var(--text-muted)' }}>/ {stats.totalUsers || 0}</span>
                </div>
              </div>
              <div className="billing-usage-card">
                <span style={{ fontSize: '0.82rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Users size={15} style={{ color: 'var(--primary-600)' }} /> Người dùng Free
                </span>
                <div style={{ fontSize: '1.5rem', fontWeight: 800 }}>{stats.freeUsers || 0}</div>
              </div>
              <div className="billing-usage-card">
                <span style={{ fontSize: '0.82rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <DollarSign size={15} style={{ color: '#10b981' }} /> Doanh thu giả lập (Sandbox)
                </span>
                <div style={{ fontSize: '1.5rem', fontWeight: 800, color: '#10b981' }}>
                  {formatVnd(stats.totalRevenueVnd || 0)}
                </div>
              </div>
            </div>

            {/* Editor 2 gói Free & Pro */}
            <div className="admin-plan-grid">
              {renderPlanEditor('free')}
              {renderPlanEditor('pro')}
            </div>

            {/* Lịch sử giao dịch toàn hệ thống */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 700, fontSize: '1.02rem', marginBottom: '12px' }}>
              <Receipt size={18} style={{ color: 'var(--primary-600)' }} />
              <span>Giao dịch toàn hệ thống</span>
            </div>

            <div className="file-table-container">
              <table className="file-table">
                <thead>
                  <tr>
                    <th>Mã đơn</th>
                    <th>Người dùng</th>
                    <th>Gói / Thời hạn</th>
                    <th>Số tiền</th>
                    <th>Trạng thái</th>
                    <th>Thời gian</th>
                  </tr>
                </thead>
                <tbody>
                  {(overview?.transactions || []).length === 0 ? (
                    <tr>
                      <td colSpan={6} style={{ textAlign: 'center', padding: '24px', color: 'var(--text-muted)' }}>
                        Chưa có giao dịch nào
                      </td>
                    </tr>
                  ) : (
                    overview.transactions.map((tx) => (
                      <tr key={tx._id}>
                        <td><code>{tx.orderCode}</code></td>
                        <td>
                          <div style={{ fontWeight: 600 }}>{tx.user?.name || '-'}</div>
                          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{tx.user?.email || ''}</div>
                        </td>
                        <td>{tx.planCode?.toUpperCase()} ({tx.durationDays} ngày)</td>
                        <td style={{ fontWeight: 600 }}>{formatVnd(tx.amountVnd)}</td>
                        <td>
                          <span className={`badge ${tx.status === 'completed' ? 'badge-emerald' : tx.status === 'pending' ? 'badge-amber' : 'badge-rose'}`}>
                            {tx.status}
                          </span>
                        </td>
                        <td>{new Date(tx.createdAt).toLocaleString('vi-VN')}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <Pagination pagination={overview?.pagination} onPageChange={(p) => setPage(p)} />
          </>
        )}

        <ConfirmDialog
          isOpen={confirmReset}
          onClose={() => setConfirmReset(false)}
          onConfirm={handleResetDefaults}
          title="Khôi phục cấu hình gói mặc định?"
          message="Mọi giá gói và thông số hạn mức của Free & Pro sẽ quay về mặc định ban đầu (Free: 1GB / 10 tệp / 100MB / 15 câu AI / 10 rules; Pro: 5GB / Không giới hạn)."
          confirmText="Khôi phục"
        />
      </div>
    </main>
  );
};

export default AdminPlansPage;
