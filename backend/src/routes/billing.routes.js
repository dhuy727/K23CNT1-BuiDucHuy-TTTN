const express = require('express');
const router = express.Router();
const billingController = require('../controllers/billing.controller');
const { verifyAuth, authorize } = require('../middlewares/auth.middleware');
const { validateObjectId } = require('../middlewares/validate.middleware');

router.use(verifyAuth);

// User endpoints
router.get('/plans', billingController.getPlans);
router.get('/me', billingController.getMyBillingSummary);
router.post('/checkout', billingController.createCheckout);
router.post('/checkout/:orderCode/confirm', billingController.confirmCheckout);
router.get('/transactions', billingController.getMyTransactions);

// Admin endpoints
router.put('/admin/plans/:code', authorize('admin'), billingController.adminUpdatePlan);
router.post('/admin/plans/reset', authorize('admin'), billingController.adminResetPlans);
router.put(
  '/admin/users/:userId/subscription',
  authorize('admin'),
  validateObjectId('userId'),
  billingController.adminUpdateUserSubscription
);
router.get('/admin/overview', authorize('admin'), billingController.adminGetBillingOverview);

module.exports = router;
