import React from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';

// Layout
import MainLayout from '../components/layout/MainLayout';
import ProtectedRoute from './ProtectedRoute';

// Auth Pages
import LoginPage from '../pages/auth/LoginPage';
import RegisterPage from '../pages/auth/RegisterPage';
import VerifyEmailPage from '../pages/auth/VerifyEmailPage';
import ForgotPasswordPage from '../pages/auth/ForgotPasswordPage';
import ResetPasswordPage from '../pages/auth/ResetPasswordPage';

// Drive Pages
import HomePage from '../pages/drive/HomePage';
import MyDrivePage from '../pages/drive/MyDrivePage';
import StarredPage from '../pages/drive/StarredPage';
import TrashPage from '../pages/drive/TrashPage';
import SearchPage from '../pages/drive/SearchPage';
import AutomationPage from '../pages/automation/AutomationPage';
import CleanupPage from '../pages/drive/CleanupPage';
import AnalyticsPage from '../pages/analytics/AnalyticsPage';

// Share Pages
import SharedWithMePage from '../pages/shares/SharedWithMePage';
import SharedByMePage from '../pages/shares/SharedByMePage';
import PublicSharePage from '../pages/shares/PublicSharePage';

// Settings & Admin
import ProfilePage from '../pages/settings/ProfilePage';
import ChangePasswordPage from '../pages/settings/ChangePasswordPage';
import ActivityLogPage from '../pages/settings/ActivityLogPage';
import UsersPage from '../pages/admin/UsersPage';
import AuditLogsPage from '../pages/admin/AuditLogsPage';
import PricingPage from '../pages/billing/PricingPage';
import BillingPage from '../pages/billing/BillingPage';
import AdminPlansPage from '../pages/admin/AdminPlansPage';

const AppRoutes = () => {
  return (
    <Routes>
      {/* Public Auth Routes */}
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/verify-email" element={<VerifyEmailPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />

      {/* Public Share Route (Không bắt buộc login) */}
      <Route path="/shares/public/:shareToken" element={<PublicSharePage />} />

      {/* Protected Routes inside MainLayout */}
      <Route
        path="/"
        element={
          <ProtectedRoute>
            <MainLayout />
          </ProtectedRoute>
        }
      >
        <Route index element={<Navigate to="/home" replace />} />
        <Route path="home" element={<HomePage />} />
        <Route path="drive" element={<MyDrivePage />} />
        <Route path="drive/folder/:folderId" element={<MyDrivePage />} />
        <Route path="starred" element={<StarredPage />} />
        <Route path="trash" element={<TrashPage />} />
        <Route path="search" element={<SearchPage />} />
        <Route path="automation" element={<AutomationPage />} />
        <Route path="drive/cleanup" element={<CleanupPage />} />
        <Route path="analytics" element={<AnalyticsPage />} />
        <Route path="shares/shared-with-me" element={<SharedWithMePage />} />
        <Route path="shares/shared-by-me" element={<SharedByMePage />} />
        <Route path="settings/profile" element={<ProfilePage />} />
        <Route path="settings/change-password" element={<ChangePasswordPage />} />
        <Route path="settings/activities" element={<ActivityLogPage />} />
        <Route path="settings/cleanup" element={<CleanupPage />} />
        <Route path="pricing" element={<PricingPage />} />
        <Route path="settings/billing" element={<BillingPage />} />

        {/* Admin only route */}
        <Route
          path="admin/users"
          element={
            <ProtectedRoute requireAdmin={true}>
              <UsersPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="admin/plans"
          element={
            <ProtectedRoute requireAdmin={true}>
              <AdminPlansPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="admin/logs"
          element={
            <ProtectedRoute requireAdmin={true}>
              <AuditLogsPage />
            </ProtectedRoute>
          }
        />
      </Route>

      {/* Fallback */}
      <Route path="*" element={<Navigate to="/home" replace />} />
    </Routes>
  );
};

export default AppRoutes;
