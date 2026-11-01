import { useQuery } from '@tanstack/react-query';
import { rpc } from '@/lib/client';

interface Overview {
  customers_total: number;
  customers_pending: number;
  customers_imported_unlinked: number;
  orders_by_status: Record<string, number>;
  charges_pending_count: number;
  charges_pending_cents: number;
  payments_confirmed_count: number;
  payments_confirmed_cents: number;
  subsidy_cents: number;
  prep_overdue: number;
  post_overdue: number;
  address_requests_pending: number;
  cancellations_pending: number;
  payment_reviews_open: number;
  emails_failed: number;
}

export function useOverview() {
  return useQuery({ queryKey: ['overview'], queryFn: () => rpc<Overview>('admin_overview'), refetchInterval: 60_000 });
}
