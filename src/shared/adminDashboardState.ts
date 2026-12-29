import type {
  AdminDashboardStats,
  BusinessSubscriptionRecord,
  PaymentRequest,
} from './types';

export function isPendingPaymentStatus(status: PaymentRequest['status']): boolean {
  return status === 'PENDING' || status === 'PAYMENT_SUBMITTED' || status === 'UNDER_REVIEW';
}

export interface AdminDashboardBusinessState {
  id: string;
  isSuspended: boolean;
  subscription?: BusinessSubscriptionRecord;
}

export interface AdminPaymentReviewState<
  B extends AdminDashboardBusinessState = AdminDashboardBusinessState,
> {
  paymentRequests: PaymentRequest[];
  subscriptions: BusinessSubscriptionRecord[];
  businesses: B[];
  stats: AdminDashboardStats | null;
}

/**
 * Recomputes the subscription totals and pending payment count from the
 * authoritative lists. It uses the same rules as getAdminDashboardStats().
 */
export function computeSubscriptionAndPaymentStats(
  current: AdminDashboardStats,
  subscriptions: BusinessSubscriptionRecord[],
  paymentRequests: PaymentRequest[],
  now = Date.now()
): AdminDashboardStats {
  let activeSubscriptions = 0;
  let expiredSubscriptions = 0;
  let trialingSubscriptions = 0;

  for (const sub of subscriptions) {
    const expiry = new Date(sub.expiresAt).getTime();
    if (sub.status === 'active' && expiry > now) {
      activeSubscriptions += 1;
    } else if (sub.status === 'trialing') {
      trialingSubscriptions += 1;
    } else if (sub.status === 'expired' || expiry <= now) {
      expiredSubscriptions += 1;
    }
  }

  let totalRevenue = 0;
  let pendingPaymentRequests = 0;
  for (const request of paymentRequests) {
    if (request.status === 'APPROVED') {
      totalRevenue += request.amount;
    } else if (isPendingPaymentStatus(request.status)) {
      pendingPaymentRequests += 1;
    }
  }

  return {
    ...current,
    activeSubscriptions,
    expiredSubscriptions,
    trialingSubscriptions,
    pendingPaymentRequests,
    totalRevenue,
  };
}

/**
 * Applies a reviewed payment request to the dashboard state immediately.
 * Pending counts, subscription totals, revenue, and the business subscription
 * are updated from the server response without a reload.
 */
export function applyPaymentReviewToState<
  B extends AdminDashboardBusinessState = AdminDashboardBusinessState,
>(
  state: AdminPaymentReviewState<B>,
  request: PaymentRequest,
  subscription?: BusinessSubscriptionRecord,
  now = Date.now()
): AdminPaymentReviewState<B> {
  const paymentRequests = state.paymentRequests.map((item) =>
    item.id === request.id ? { ...item, ...request } : item
  );

  let subscriptions = state.subscriptions;
  if (subscription) {
    const existingIndex = subscriptions.findIndex(
      (item) => item.businessId === subscription.businessId
    );
    if (existingIndex >= 0) {
      subscriptions = [...subscriptions];
      subscriptions[existingIndex] = subscription;
    } else {
      subscriptions = [subscription, ...subscriptions];
    }
  }

  const businesses = subscription
    ? state.businesses.map((business) =>
        business.id === subscription.businessId
          ? ({ ...business, subscription, isSuspended: false } as B)
          : business
      )
    : state.businesses;

  const stats = state.stats
    ? computeSubscriptionAndPaymentStats(state.stats, subscriptions, paymentRequests, now)
    : null;

  return { paymentRequests, subscriptions, businesses, stats };
}
