import axiosClient from '../api/axiosClient';

const billingService = {
  getPlans: async () => {
    return await axiosClient.get('/billing/plans');
  },

  getMyBillingSummary: async () => {
    return await axiosClient.get('/billing/me');
  },

  createCheckout: async ({ billingCycle = 'monthly', provider = 'mock_qr' }) => {
    return await axiosClient.post('/billing/checkout', { billingCycle, provider });
  },

  confirmCheckout: async (orderCode, outcome = 'success') => {
    return await axiosClient.post(`/billing/checkout/${orderCode}/confirm`, { outcome });
  },

  getMyTransactions: async (params = {}) => {
    return await axiosClient.get('/billing/transactions', { params });
  },

  // Admin endpoints
  adminUpdatePlan: async (code, payload) => {
    return await axiosClient.put(`/billing/admin/plans/${code}`, payload);
  },

  adminResetPlans: async () => {
    return await axiosClient.post('/billing/admin/plans/reset');
  },

  adminUpdateUserSubscription: async (userId, payload) => {
    return await axiosClient.put(`/billing/admin/users/${userId}/subscription`, payload);
  },

  adminGetOverview: async (params = {}) => {
    return await axiosClient.get('/billing/admin/overview', { params });
  }
};

export default billingService;
