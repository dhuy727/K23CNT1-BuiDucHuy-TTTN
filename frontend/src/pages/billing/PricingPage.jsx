import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, Crown, Sparkles, Receipt, Shield } from 'lucide-react';
import billingService from '../../services/billingService';
import MockCheckoutModal from '../../components/billing/MockCheckoutModal';
import { useToast } from '../../contexts/ToastContext';

const formatVnd = (n) => `${Number(n || 0).toLocaleString('vi-VN')} đ`;

const PricingPage = () => {
  const navigate = useNavigate();
  const toast = useToast();
  const [plans, setPlans] = useState([]);
  const [summary, setSummary] = useState(null);
  const [cycle, setCycle] = useState('monthly'); // monthly | yearly
  const [loading, setLoading] = useState(true);
  const [checkoutOpen, setCheckoutOpen] = useState(false);

  const fetchData = async () => {
    setLoading(true);
    try {
      const [plansRes, meRes] = await Promise.all([
        billingService.getPlans(),
        billingService.getMyBillingSummary()
      ]);
      setPlans(plansRes.data || []);
      setSummary(meRes.data || null);
    } catch (err) {
      toast.error('Không thể tải thông tin bảng giá');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  const freePlan = plans.find((p) => p.code === 'free');
  const proPlan = plans.find((p) => p.code === 'pro');
  const isPro = Boolean(summary?.plan?.isPro);
  const isAdminPro = Boolean(summary?.plan?.isAdminPro);

  const yearlyDiscountPct =
    proPlan && proPlan.priceMonthlyVnd > 0
      ? Math.max(0, Math.round((1 - proPlan.priceYearlyVnd / (proPlan.priceMonthlyVnd * 12)) * 100))
      : 17;

  return (
    <main className="page-body">
      <div className="billing-page">
        <div className="pricing-hero">
          <div className="pricing-hero-badge">
            <Sparkles size={13} />
            <span>Nâng cấp trải nghiệm DocuFlow</span>
          </div>
          <h1>Chọn gói phù hợp với nhu cầu của bạn</h1>
          <p>
            Bắt đầu miễn phí với 1 GB và Trợ lý AI, hoặc mở khóa toàn bộ sức mạnh với gói Pro không giới hạn.
          </p>

          <div className="billing-cycle-toggle">
            <button
              type="button"
              className={`billing-cycle-btn ${cycle === 'monthly' ? 'active' : ''}`}
              onClick={() => setCycle('monthly')}
            >
              Thanh toán theo tháng
            </button>
            <button
              type="button"
              className={`billing-cycle-btn ${cycle === 'yearly' ? 'active' : ''}`}
              onClick={() => setCycle('yearly')}
            >
              <span>Thanh toán theo năm</span>
              {yearlyDiscountPct > 0 && (
                <span className="billing-save-pill">Tiết kiệm {yearlyDiscountPct}%</span>
              )}
            </button>
          </div>
        </div>

        {loading ? (
          <div style={{ textAlign: 'center', padding: '70px 20px', color: 'var(--text-muted)' }}>
            <span className="spinner" style={{ width: 34, height: 34, margin: '0 auto' }} />
          </div>
        ) : (
          <div className="pricing-grid">
            {/* FREE CARD */}
            {freePlan && (
              <div className="pricing-card">
                <div className="pricing-card-header">
                  <div className="pricing-card-name">
                    <span>{freePlan.name}</span>
                  </div>
                  {!isPro && <span className="plan-pill is-free">Gói hiện tại</span>}
                </div>
                <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--text-muted)' }}>
                  {freePlan.description}
                </p>

                <div className="pricing-price-block">
                  <span className="pricing-price-amount">0 đ</span>
                  <span className="pricing-price-period">/ mãi mãi</span>
                </div>

                <ul className="pricing-features">
                  {(freePlan.features || []).map((feat, idx) => (
                    <li key={idx}>
                      <Check size={16} />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>

                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={!isPro}
                  onClick={() => navigate('/settings/billing')}
                  style={{ width: '100%', justifyContent: 'center' }}
                >
                  {!isPro ? 'Đang sử dụng gói Free' : 'Xem thông tin gói hiện tại'}
                </button>
              </div>
            )}

            {/* PRO CARD */}
            {proPlan && (
              <div className="pricing-card is-pro">
                <div className="pricing-card-ribbon">Phổ biến nhất</div>
                <div className="pricing-card-header">
                  <div className="pricing-card-name">
                    <Crown size={20} style={{ color: '#7c3aed' }} />
                    <span>{proPlan.name}</span>
                  </div>
                  {isPro && (
                    <span className="plan-pill is-pro">
                      {isAdminPro ? 'Admin Pro' : 'Đang sử dụng'}
                    </span>
                  )}
                </div>
                <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--text-muted)' }}>
                  {proPlan.description}
                </p>

                <div className="pricing-price-block">
                  <span className="pricing-price-amount">
                    {formatVnd(cycle === 'yearly' ? proPlan.priceYearlyVnd : proPlan.priceMonthlyVnd)}
                  </span>
                  <span className="pricing-price-period">
                    / {cycle === 'yearly' ? 'năm (365 ngày)' : 'tháng (30 ngày)'}
                  </span>
                </div>

                <ul className="pricing-features">
                  {(proPlan.features || []).map((feat, idx) => (
                    <li key={idx}>
                      <Check size={16} />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>

                {isAdminPro ? (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled
                    style={{ width: '100%', justifyContent: 'center' }}
                  >
                    <Shield size={15} />
                    <span>Tài khoản Admin mặc định Pro vĩnh viễn</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => setCheckoutOpen(true)}
                    style={{ width: '100%', justifyContent: 'center' }}
                  >
                    <Crown size={16} />
                    <span>{isPro ? 'Gia hạn thêm gói Pro' : 'Nâng cấp lên Pro ngay'}</span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        <div style={{ textAlign: 'center' }}>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => navigate('/settings/billing')}
          >
            <Receipt size={15} />
            <span>Xem mức sử dụng & Lịch sử giao dịch của tôi</span>
          </button>
        </div>

        <MockCheckoutModal
          isOpen={checkoutOpen}
          onClose={() => setCheckoutOpen(false)}
          billingCycle={cycle}
          proPlan={proPlan}
          onSuccess={() => fetchData()}
        />
      </div>
    </main>
  );
};

export default PricingPage;
