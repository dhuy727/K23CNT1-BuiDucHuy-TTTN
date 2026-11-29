import React, { useState } from 'react';
import {
  Cpu,
  Zap,
  Activity,
  Clock,
  DollarSign,
  AlertTriangle,
  CheckCircle2,
  Users,
  Layers
} from 'lucide-react';

const formatNumber = (n) => Number(n || 0).toLocaleString('vi-VN');
const formatUsd = (n) => `$${Number(n || 0).toFixed(4)}`;

/**
 * Biểu đồ cột Token AI theo ngày (7 ngày / 30 ngày) tái sử dụng giao diện timeline-bar-chart
 */
const AiTokenTrendChart = ({ data = [], showCost = false }) => {
  const [hoveredIdx, setHoveredIdx] = useState(null);
  const maxTokens = Math.max(...data.map((d) => d.totalTokens || 0), 1);
  const showEveryNth = data.length > 12 ? 4 : 1;

  if (!data.length || data.every((d) => !d.totalTokens && !d.calls)) {
    return (
      <div style={{ textAlign: 'center', padding: '40px 10px', color: 'var(--text-muted)', fontSize: '0.85rem' }}>
        Chưa có lượt gọi AI nào trong khoảng thời gian này
      </div>
    );
  }

  return (
    <div className="timeline-bar-chart" style={{ gap: data.length > 12 ? '4px' : undefined }}>
      {data.map((item, idx) => {
        const heightPercent = item.totalTokens > 0
          ? Math.max(8, Math.round((item.totalTokens / maxTokens) * 100))
          : 4;
        const isHovered = hoveredIdx === idx;
        const tooltip = showCost
          ? `${item.label}: ${formatNumber(item.totalTokens)} token • ${item.calls} lượt • ${formatUsd(item.costUsd)}`
          : `${item.label}: ${formatNumber(item.totalTokens)} token • ${item.calls} lượt (Cache hit: ${item.cacheHits || 0})`;

        return (
          <div
            key={item.date || idx}
            className="timeline-bar-col"
            onMouseEnter={() => setHoveredIdx(idx)}
            onMouseLeave={() => setHoveredIdx(null)}
          >
            <div className="timeline-bar-count" style={{ fontSize: '0.68rem' }}>
              {item.totalTokens > 0 && data.length <= 10
                ? (item.totalTokens >= 1000 ? `${(item.totalTokens / 1000).toFixed(1)}k` : item.totalTokens)
                : ''}
            </div>

            <div className="timeline-bar-fill-wrap" title={tooltip}>
              <div
                className="timeline-bar-fill"
                style={{
                  height: `${heightPercent}%`,
                  background: item.totalTokens > 0 ? 'var(--accent-purple, #8B5CF6)' : 'var(--bg-surface-hover)',
                  filter: isHovered ? 'brightness(1.2)' : 'none'
                }}
              />
            </div>

            <div
              className="timeline-bar-label"
              style={{
                color: isHovered ? 'var(--primary-600)' : 'var(--text-muted)',
                fontWeight: isHovered ? 700 : 500,
                fontSize: data.length > 12 ? '0.65rem' : undefined
              }}
            >
              {idx % showEveryNth === 0 || idx === data.length - 1 ? item.label : ''}
            </div>
          </div>
        );
      })}
    </div>
  );
};

/**
 * Khu vực Dashboard sử dụng AI & Token (Giai đoạn 5)
 * - mode="personal": hiển thị Token, thanh Quota ngày còn lại, Cache Hit, không hiện chi phí USD.
 * - mode="system": hiển thị Ngân sách USD ngày, Chi phí USD, Model breakdown và Top User tốn AI (Admin).
 */
const AiUsageSection = ({ mode = 'personal', data, range = '7d', onRangeChange, loading = false }) => {
  const isSystem = mode === 'system';
  const summary = data?.summary || {};
  const quota = data?.quota || {};
  const systemBudget = data?.systemBudget || {};

  return (
    <div style={{ marginTop: '28px' }}>
      {/* Section header + Bộ chọn 7d / 30d */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '12px',
          marginBottom: '16px'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <div
            className="analytics-kpi-icon"
            style={{
              width: 36,
              height: 36,
              background: 'rgba(139, 92, 246, 0.14)',
              color: '#8B5CF6'
            }}
          >
            <Cpu size={19} />
          </div>
          <div>
            <h2 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700, color: 'var(--text-primary)' }}>
              {isSystem ? 'Giám sát Chi phí & Token AI toàn hệ thống' : 'Thống kê sử dụng AI & Hạn mức Token'}
            </h2>
            <p style={{ margin: 0, fontSize: '0.8rem', color: 'var(--text-muted)' }}>
              {isSystem
                ? 'Theo dõi chi phí ước tính, ngân sách ngày và hiệu quả cache trên toàn bộ người dùng'
                : 'Theo dõi lượng token AI đã tiêu thụ và hạn mức còn lại trong ngày của bạn'}
            </p>
          </div>
        </div>

        <div className="analytics-tab-group">
          <button
            className={`analytics-tab-btn ${range === '7d' ? 'active' : ''}`}
            onClick={() => onRangeChange('7d')}
            disabled={loading}
          >
            <span>7 ngày</span>
          </button>
          <button
            className={`analytics-tab-btn ${range === '30d' ? 'active' : ''}`}
            onClick={() => onRangeChange('30d')}
            disabled={loading}
          >
            <span>30 ngày</span>
          </button>
        </div>
      </div>

      {/* Banner Hạn mức ngày (User) hoặc Ngân sách USD ngày (Admin) */}
      {isSystem ? (
        <div className="analytics-quota-banner" style={{ marginBottom: '20px' }}>
          <div className="analytics-quota-header">
            <div className="analytics-quota-title">
              <DollarSign size={18} style={{ color: '#8B5CF6' }} />
              <span>Ngân sách AI hôm nay ({systemBudget.date || 'Hôm nay'})</span>
              {systemBudget.circuitBreakerTripped ? (
                <span className="badge badge-rose" style={{ marginLeft: '8px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <AlertTriangle size={12} /> Đã ngắt mạch (503)
                </span>
              ) : (
                <span className="badge badge-emerald" style={{ marginLeft: '8px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <CheckCircle2 size={12} /> Hoạt động bình thường
                </span>
              )}
            </div>
            <div className="analytics-quota-value">
              <span style={{ color: '#8B5CF6' }}>{formatUsd(systemBudget.costTodayUsd)}</span>
              {' / '}
              {systemBudget.dailyBudgetUsd > 0 ? `$${Number(systemBudget.dailyBudgetUsd).toFixed(2)}` : 'Không giới hạn'}
              {systemBudget.dailyBudgetUsd > 0 && (
                <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginLeft: '8px' }}>
                  ({systemBudget.percentUsed || 0}%)
                </span>
              )}
            </div>
          </div>

          <div className="storage-progress-bar" style={{ height: '10px' }}>
            <div
              className={`storage-progress-fill ${
                systemBudget.percentUsed >= 100
                  ? 'is-danger'
                  : systemBudget.percentUsed >= (systemBudget.alertRatio || 0.8) * 100
                    ? 'is-warning'
                    : ''
              }`}
              style={{ width: `${Math.min(100, Math.max(systemBudget.costTodayUsd > 0 ? 2 : 0, systemBudget.percentUsed || 0))}%` }}
            />
          </div>

          <div className="analytics-gauge-meter">
            <span>Hôm nay: {formatNumber(systemBudget.tokensToday)} token • {formatNumber(systemBudget.requestsToday)} lượt gọi</span>
            <span>Cảnh báo sớm ở {Math.round((systemBudget.alertRatio || 0.8) * 100)}% • Làm mới lúc 00:00 (GMT+7)</span>
          </div>
        </div>
      ) : (
        <div className="analytics-quota-banner" style={{ marginBottom: '20px' }}>
          <div className="analytics-quota-header">
            <div className="analytics-quota-title">
              <Cpu size={18} style={{ color: '#8B5CF6' }} />
              <span>Hạn mức Token AI hôm nay</span>
            </div>
            <div className="analytics-quota-value">
              <span style={{ color: '#8B5CF6' }}>{formatNumber(quota.usedToday)}</span>
              {' / '}
              {quota.limitToday > 0 ? `${formatNumber(quota.limitToday)} token` : 'Không giới hạn'}
              {quota.limitToday > 0 && (
                <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginLeft: '8px' }}>
                  ({quota.percentUsed || 0}%)
                </span>
              )}
            </div>
          </div>

          <div className="storage-progress-bar" style={{ height: '10px' }}>
            <div
              className={`storage-progress-fill ${
                quota.percentUsed > 90 ? 'is-danger' : quota.percentUsed > 75 ? 'is-warning' : ''
              }`}
              style={{ width: `${Math.min(100, Math.max(quota.usedToday > 0 ? 2 : 0, quota.percentUsed || 0))}%` }}
            />
          </div>

          <div className="analytics-gauge-meter">
            <span>
              Còn lại hôm nay: <strong>{quota.remainingToday !== null && quota.remainingToday !== undefined ? `${formatNumber(quota.remainingToday)} token` : 'Không giới hạn'}</strong>
            </span>
            <span>
              Lập chỉ mục tháng: {formatNumber(quota.monthlyIndexUsed)}
              {quota.monthlyIndexLimit > 0 ? ` / ${formatNumber(quota.monthlyIndexLimit)} token` : ' token'} • Làm mới 00:00
            </span>
          </div>
        </div>
      )}

      {/* 4 KPI Cards */}
      <div className="analytics-kpi-grid" style={{ marginBottom: '20px' }}>
        {isSystem ? (
          <div className="analytics-kpi-card">
            <div className="analytics-kpi-info">
              <span className="analytics-kpi-label">Chi phí AI ({range === '30d' ? '30 ngày' : '7 ngày'})</span>
              <span className="analytics-kpi-value">{formatUsd(summary.totalCostUsd)}</span>
              <span className="analytics-kpi-sub">Trung bình {formatUsd(summary.avgCostPerDayUsd)} / ngày</span>
            </div>
            <div className="analytics-kpi-icon" style={{ background: 'rgba(139, 92, 246, 0.12)', color: '#8B5CF6' }}>
              <DollarSign size={22} />
            </div>
          </div>
        ) : (
          <div className="analytics-kpi-card">
            <div className="analytics-kpi-info">
              <span className="analytics-kpi-label">Lượt gọi AI ({range === '30d' ? '30 ngày' : '7 ngày'})</span>
              <span className="analytics-kpi-value">{formatNumber(summary.totalCalls)}</span>
              <span className="analytics-kpi-sub">{formatNumber(summary.successCalls)} thành công • {formatNumber(summary.errorCalls)} lỗi</span>
            </div>
            <div className="analytics-kpi-icon" style={{ background: 'rgba(59, 130, 246, 0.12)', color: '#3B82F6' }}>
              <Activity size={22} />
            </div>
          </div>
        )}

        <div className="analytics-kpi-card">
          <div className="analytics-kpi-info">
            <span className="analytics-kpi-label">Tổng Token ({range === '30d' ? '30 ngày' : '7 ngày'})</span>
            <span className="analytics-kpi-value">{formatNumber(summary.totalTokens)}</span>
            <span className="analytics-kpi-sub">
              In: {formatNumber(summary.promptTokens)} • Out: {formatNumber(summary.completionTokens)}
            </span>
          </div>
          <div className="analytics-kpi-icon" style={{ background: 'rgba(99, 102, 241, 0.12)', color: '#6366F1' }}>
            <Cpu size={22} />
          </div>
        </div>

        <div className="analytics-kpi-card">
          <div className="analytics-kpi-info">
            <span className="analytics-kpi-label">Tỷ lệ trúng Cache</span>
            <span className="analytics-kpi-value">{summary.cacheHitRatio || 0}%</span>
            <span className="analytics-kpi-sub">{formatNumber(summary.cacheHits)} lượt tiết kiệm 100% LLM</span>
          </div>
          <div className="analytics-kpi-icon" style={{ background: 'rgba(16, 185, 129, 0.12)', color: '#10B981' }}>
            <Zap size={22} />
          </div>
        </div>

        <div className="analytics-kpi-card">
          <div className="analytics-kpi-info">
            <span className="analytics-kpi-label">{isSystem ? 'Độ trễ TB / Fallback' : 'Độ trễ phản hồi TB'}</span>
            <span className="analytics-kpi-value">
              {summary.avgLatencyMs ? `${(summary.avgLatencyMs / 1000).toFixed(1)}s` : '0s'}
            </span>
            <span className="analytics-kpi-sub">
              {isSystem
                ? `Fallback: ${summary.fallbackRatio || 0}% • Lỗi: ${summary.errorCalls || 0}`
                : `Không có ngữ cảnh: ${summary.zeroCitationRatio || 0}%`}
            </span>
          </div>
          <div className="analytics-kpi-icon" style={{ background: 'rgba(245, 158, 11, 0.12)', color: '#F59E0B' }}>
            <Clock size={22} />
          </div>
        </div>
      </div>

      {/* Charts Grid: Token theo ngày + Phân bổ theo tính năng AI */}
      <div className="analytics-charts-grid" style={{ marginBottom: isSystem ? '24px' : 0 }}>
        <div className="analytics-chart-panel">
          <div className="analytics-chart-header">
            <div className="analytics-chart-title">
              <Activity size={17} style={{ color: '#8B5CF6' }} />
              <span>Lượng Token AI theo ngày ({range === '30d' ? '30 ngày' : '7 ngày'} qua)</span>
            </div>
          </div>
          <AiTokenTrendChart data={data?.dailyTrend || []} showCost={isSystem} />
        </div>

        <div className="analytics-chart-panel">
          <div className="analytics-chart-header">
            <div className="analytics-chart-title">
              <Layers size={17} style={{ color: 'var(--accent-blue)' }} />
              <span>Phân bổ Token theo tính năng AI</span>
            </div>
          </div>

          {data?.byFeature && data.byFeature.length > 0 ? (
            <div className="category-progress-list">
              {data.byFeature.map((f, idx) => (
                <div key={f.feature} className="category-row">
                  <div className="category-row-header">
                    <span className="category-row-name">
                      <span>{f.label}</span>
                      <span className="badge badge-slate" style={{ fontSize: '0.7rem' }}>
                        {formatNumber(f.calls)} lượt
                      </span>
                    </span>
                    <span className="category-row-stats">
                      {formatNumber(f.totalTokens)} token
                      {isSystem ? ` (${formatUsd(f.costUsd)})` : ` (${f.percent}%)`}
                    </span>
                  </div>
                  <div className="category-bar-bg">
                    <div
                      className="category-bar-fill"
                      style={{
                        width: `${Math.max(2, f.percent || 0)}%`,
                        background:
                          idx === 0
                            ? '#8B5CF6'
                            : idx === 1
                              ? '#3B82F6'
                              : idx === 2
                                ? '#10B981'
                                : '#F59E0B'
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div style={{ textAlign: 'center', padding: '40px 10px', color: 'var(--text-muted)', fontSize: '0.85rem' }}>
              Chưa có dữ liệu sử dụng theo tính năng
            </div>
          )}
        </div>
      </div>

      {/* Admin only: Bảng Top User tốn AI & Bảng theo Model */}
      {isSystem && (
        <div className="analytics-charts-grid">
          <div className="analytics-chart-panel">
            <div className="analytics-chart-header">
              <div className="analytics-chart-title">
                <Users size={17} style={{ color: '#8B5CF6' }} />
                <span>Top người dùng tiêu thụ AI nhiều nhất</span>
              </div>
            </div>

            {data?.topUsers && data.topUsers.length > 0 ? (
              <div className="file-table-container">
                <table className="file-table">
                  <thead>
                    <tr>
                      <th>Người dùng</th>
                      <th>Lượt gọi</th>
                      <th>Tổng Token</th>
                      <th style={{ textAlign: 'right' }}>Chi phí</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.topUsers.map((u) => (
                      <tr key={u._id}>
                        <td>
                          <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{u.name}</div>
                          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{u.email}</div>
                        </td>
                        <td>{formatNumber(u.calls)}</td>
                        <td style={{ fontWeight: 600 }}>{formatNumber(u.totalTokens)}</td>
                        <td style={{ textAlign: 'right', fontWeight: 700, color: '#8B5CF6' }}>
                          {formatUsd(u.costUsd)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div style={{ textAlign: 'center', padding: '32px 10px', color: 'var(--text-muted)', fontSize: '0.85rem' }}>
                Chưa có dữ liệu tiêu thụ AI theo người dùng
              </div>
            )}
          </div>

          <div className="analytics-chart-panel">
            <div className="analytics-chart-header">
              <div className="analytics-chart-title">
                <Cpu size={17} style={{ color: 'var(--primary-600)' }} />
                <span>Chi phí & Token theo Model AI</span>
              </div>
            </div>

            {data?.byModel && data.byModel.length > 0 ? (
              <div className="file-table-container">
                <table className="file-table">
                  <thead>
                    <tr>
                      <th>Model</th>
                      <th>Lượt gọi</th>
                      <th>Tổng Token</th>
                      <th style={{ textAlign: 'right' }}>Chi phí</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.byModel.map((m) => (
                      <tr key={m.model}>
                        <td style={{ fontWeight: 600, fontFamily: 'monospace', fontSize: '0.82rem' }}>
                          {m.model}
                        </td>
                        <td>{formatNumber(m.calls)}</td>
                        <td style={{ fontWeight: 600 }}>{formatNumber(m.totalTokens)}</td>
                        <td style={{ textAlign: 'right', fontWeight: 700, color: 'var(--text-primary)' }}>
                          {formatUsd(m.costUsd)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div style={{ textAlign: 'center', padding: '32px 10px', color: 'var(--text-muted)', fontSize: '0.85rem' }}>
                Chưa có dữ liệu theo model AI
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default AiUsageSection;
