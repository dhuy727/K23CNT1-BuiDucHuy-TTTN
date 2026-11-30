import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Crown, HardDrive, Sparkles, Zap, UploadCloud, ArrowRight } from 'lucide-react';
import Modal from '../common/Modal';

const REASON_MAP = {
  STORAGE_QUOTA_EXCEEDED: {
    icon: HardDrive,
    title: 'Đã đạt giới hạn dung lượng lưu trữ',
    highlight: 'Nâng cấp lên DocuFlow Pro để mở rộng ngay lên 5 GB dung lượng lưu trữ đám mây.'
  },
  FILE_SIZE_LIMIT_EXCEEDED: {
    icon: UploadCloud,
    title: 'Tệp tin vượt quá kích thước gói Free',
    highlight: 'Gói Free giới hạn 100 MB/tệp. Gói Pro cho phép tải tệp không giới hạn kích thước.'
  },
  UPLOAD_BATCH_LIMIT_EXCEEDED: {
    icon: UploadCloud,
    title: 'Vượt quá số tệp mỗi lần tải lên',
    highlight: 'Gói Free giới hạn tối đa 10 tệp/lần. Gói Pro cho phép tải lên không giới hạn số lượng tệp.'
  },
  AI_DAILY_QUESTION_LIMIT_EXCEEDED: {
    icon: Sparkles,
    title: 'Bạn đã dùng hết 15 câu hỏi AI hôm nay',
    highlight: 'Hạn mức sẽ làm mới lúc 00:00 hoặc nâng cấp Pro để hỏi Trợ lý AI không giới hạn mỗi ngày.'
  },
  AUTOMATION_LIMIT_EXCEEDED: {
    icon: Zap,
    title: 'Đã đạt giới hạn quy tắc Tự động hóa',
    highlight: 'Gói Free cho phép tối đa 10 quy tắc. Gói Pro mở khóa tạo quy tắc không giới hạn.'
  }
};

export const QUOTA_ERROR_CODES = Object.keys(REASON_MAP);

const UpgradePromptModal = ({ isOpen, onClose, errorCode, message }) => {
  const navigate = useNavigate();
  const meta = REASON_MAP[errorCode] || {
    icon: Crown,
    title: 'Đã chạm giới hạn gói Free',
    highlight: 'Nâng cấp lên DocuFlow Pro để mở rộng 5 GB dung lượng, không giới hạn AI, tải lên và tự động hóa.'
  };
  const Icon = meta.icon;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={meta.title}
      size="sm"
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Để sau
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              onClose();
              navigate('/pricing');
            }}
          >
            <Crown size={15} />
            <span>Xem gói Pro</span>
            <ArrowRight size={15} />
          </button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '12px',
            padding: '12px 14px',
            borderRadius: '12px',
            background: 'rgba(79, 70, 229, 0.08)',
            border: '1px solid rgba(79, 70, 229, 0.22)'
          }}
        >
          <div
            style={{
              width: 40,
              height: 40,
              borderRadius: '10px',
              background: 'linear-gradient(135deg, #4f46e5, #7c3aed)',
              color: '#fff',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0
            }}
          >
            <Icon size={20} />
          </div>
          <div style={{ fontSize: '0.88rem', color: 'var(--text-primary)', lineHeight: 1.45 }}>
            {message || meta.highlight}
          </div>
        </div>

        <div style={{ fontSize: '0.83rem', color: 'var(--text-secondary)', lineHeight: 1.55 }}>
          <strong style={{ color: 'var(--text-primary)' }}>Quyền lợi DocuFlow Pro:</strong>
          <ul style={{ margin: '6px 0 0 18px', padding: 0 }}>
            <li>5 GB dung lượng lưu trữ (gấp 5 lần Free)</li>
            <li>Không giới hạn số tệp & kích thước tải lên</li>
            <li>Không giới hạn câu hỏi Trợ lý AI mỗi ngày</li>
            <li>Không giới hạn quy tắc Tự động hóa</li>
          </ul>
        </div>
      </div>
    </Modal>
  );
};

export default UpgradePromptModal;
