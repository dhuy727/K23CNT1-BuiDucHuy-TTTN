import React, { useState } from 'react';
import { QrCode, CreditCard, Wallet, CheckCircle2, XCircle, ShieldCheck, Crown } from 'lucide-react';
import Modal from '../common/Modal';
import billingService from '../../services/billingService';
import { useToast } from '../../contexts/ToastContext';

const formatVnd = (n) => `${Number(n || 0).toLocaleString('vi-VN')} đ`;

const METHODS = [
  { id: 'mock_qr', label: 'Chuyển khoản QR', icon: QrCode },
  { id: 'mock_card', label: 'Thẻ nội địa / Visa', icon: CreditCard },
  { id: 'mock_ewallet', label: 'Ví điện tử', icon: Wallet }
];

const MockCheckoutModal = ({ isOpen, onClose, billingCycle = 'monthly', proPlan, onSuccess }) => {
  const toast = useToast();
  const [provider, setProvider] = useState('mock_qr');
  const [step, setStep] = useState('select'); // select | confirm | done
  const [checkoutData, setCheckoutData] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  const amountVnd =
    billingCycle === 'yearly'
      ? (proPlan?.priceYearlyVnd ?? 990000)
      : (proPlan?.priceMonthlyVnd ?? 99000);
  const durationLabel = billingCycle === 'yearly' ? '1 năm (365 ngày)' : '1 tháng (30 ngày)';

  const handleClose = () => {
    setStep('select');
    setCheckoutData(null);
    onClose();
  };

  const handleCreateOrder = async () => {
    setSubmitting(true);
    try {
      const res = await billingService.createCheckout({ billingCycle, provider });
      setCheckoutData(res.data);
      setStep('confirm');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Không thể khởi tạo đơn thanh toán');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmOutcome = async (outcome) => {
    if (!checkoutData?.checkoutInfo?.orderCode) return;
    setSubmitting(true);
    try {
      const res = await billingService.confirmCheckout(checkoutData.checkoutInfo.orderCode, outcome);
      if (outcome === 'success') {
        toast.success('Thanh toán thành công! Gói DocuFlow Pro đã được kích hoạt.');
        window.dispatchEvent(new Event('billing:updated'));
        window.dispatchEvent(new Event('file:updated'));
        setStep('done');
        onSuccess && onSuccess(res.data);
      } else if (outcome === 'failed') {
        toast.error('Đã giả lập giao dịch thất bại (trạng thái lưu vào lịch sử giao dịch).');
        handleClose();
      } else {
        toast.info('Đã hủy đơn thanh toán.');
        handleClose();
      }
    } catch (err) {
      toast.error(err.response?.data?.message || 'Xác nhận thanh toán thất bại');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title={step === 'done' ? 'Kích hoạt Pro thành công' : 'Thanh toán giả lập (Sandbox) — DocuFlow Pro'}
      size="sm"
      footer={
        step === 'select' ? (
          <>
            <button type="button" className="btn btn-secondary" onClick={handleClose} disabled={submitting}>
              Hủy
            </button>
            <button type="button" className="btn btn-primary" onClick={handleCreateOrder} disabled={submitting}>
              {submitting ? <span className="spinner" /> : `Tiếp tục • ${formatVnd(amountVnd)}`}
            </button>
          </>
        ) : step === 'confirm' ? (
          <>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => handleConfirmOutcome('failed')}
              disabled={submitting}
              title="Giả lập lỗi thanh toán để kiểm thử"
            >
              <XCircle size={15} />
              <span>Giả lập thất bại</span>
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => handleConfirmOutcome('success')}
              disabled={submitting}
            >
              {submitting ? <span className="spinner" /> : <><CheckCircle2 size={15} /><span>Xác nhận thanh toán thành công</span></>}
            </button>
          </>
        ) : (
          <button type="button" className="btn btn-primary" onClick={handleClose}>
            Hoàn tất
          </button>
        )
      }
    >
      {step === 'select' && (
        <div>
          <div className="checkout-summary-box" style={{ marginBottom: '14px' }}>
            <div className="checkout-summary-row">
              <span style={{ color: 'var(--text-muted)' }}>Gói dịch vụ</span>
              <strong style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                <Crown size={14} style={{ color: '#7c3aed' }} /> DocuFlow Pro
              </strong>
            </div>
            <div className="checkout-summary-row">
              <span style={{ color: 'var(--text-muted)' }}>Chu kỳ</span>
              <strong>{durationLabel}</strong>
            </div>
            <div className="checkout-summary-row" style={{ borderTop: '1px solid var(--border-color)', paddingTop: '8px' }}>
              <span style={{ fontWeight: 700 }}>Tổng thanh toán</span>
              <strong style={{ fontSize: '1.1rem', color: 'var(--primary-600)' }}>{formatVnd(amountVnd)}</strong>
            </div>
          </div>

          <div style={{ fontSize: '0.84rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
            Chọn phương thức thanh toán giả lập:
          </div>
          <div className="checkout-method-grid">
            {METHODS.map((m) => {
              const Icon = m.icon;
              return (
                <button
                  key={m.id}
                  type="button"
                  className={`checkout-method-btn ${provider === m.id ? 'active' : ''}`}
                  onClick={() => setProvider(m.id)}
                >
                  <Icon size={20} />
                  <span>{m.label}</span>
                </button>
              );
            })}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.76rem', color: 'var(--text-muted)' }}>
            <ShieldCheck size={14} style={{ color: '#10b981' }} />
            <span>Môi trường Sandbox mô phỏng đầy đủ giao dịch & biên nhận email, không trừ tiền thật.</span>
          </div>
        </div>
      )}

      {step === 'confirm' && checkoutData && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <div className="checkout-summary-box">
            <div className="checkout-summary-row">
              <span style={{ color: 'var(--text-muted)' }}>Mã đơn hàng</span>
              <code style={{ fontWeight: 700 }}>{checkoutData.checkoutInfo.orderCode}</code>
            </div>
            <div className="checkout-summary-row">
              <span style={{ color: 'var(--text-muted)' }}>Số tiền</span>
              <strong style={{ color: 'var(--primary-600)' }}>{formatVnd(checkoutData.checkoutInfo.amountVnd)}</strong>
            </div>
            <div className="checkout-summary-row">
              <span style={{ color: 'var(--text-muted)' }}>Trạng thái</span>
              <span className="badge badge-amber">Chờ xác nhận</span>
            </div>
          </div>
          <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
            Nhấn <strong>"Xác nhận thanh toán thành công"</strong> để hoàn tất giao dịch và kích hoạt gói Pro ngay lập tức (hoặc thử <strong>"Giả lập thất bại"</strong>).
          </p>
        </div>
      )}

      {step === 'done' && (
        <div style={{ textAlign: 'center', padding: '12px 6px' }}>
          <CheckCircle2 size={46} style={{ color: '#10b981', marginBottom: '10px' }} />
          <h3 style={{ margin: '0 0 6px', fontSize: '1.1rem' }}>Chào mừng bạn đến với DocuFlow Pro!</h3>
          <p style={{ margin: 0, fontSize: '0.86rem', color: 'var(--text-muted)' }}>
            Dung lượng đã được nâng lên 5 GB cùng quyền sử dụng AI, tải tệp và Tự động hóa không giới hạn.
          </p>
        </div>
      )}
    </Modal>
  );
};

export default MockCheckoutModal;
