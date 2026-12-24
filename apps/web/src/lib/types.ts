import type { DeliveryMethod, OrderStatus } from '@alta/shared';

export type Role = 'admin' | 'operator' | 'customer';

export interface Profile {
  id: string;
  role: Role;
  full_name: string;
  active: boolean;
}

export interface Customer {
  id: string;
  user_id: string | null;
  full_name: string;
  email: string | null;
  phone: string | null;
  cpf_masked: string | null;
  status: string;
  source: string;
  review_note: string | null;
  blocked_reason: string | null;
  email_verified_at: string | null;
  terms_accepted_at: string | null;
  created_at: string;
}

export interface Address {
  id?: string;
  customer_id?: string;
  recipient_name: string;
  cep: string;
  street: string;
  number: string;
  complement: string | null;
  neighborhood: string;
  city: string;
  state: string;
}

export interface StockItem {
  id: string;
  customer_id: string;
  customer_name?: string;
  product_name: string;
  brand_name: string | null;
  volume_ml: number | null;
  quantity: number;
  amount_paid_cents: number;
  payment_status: string;
  production_status: string;
  sale_date: string | null;
  notes: string | null;
  price_per_ml_cents: number | null;
  perfume_type: string | null;
  apc: boolean;
  shipping_cost_cents: number | null;
  cost_per_ml_cents: number | null;
  charged_on: string | null;
  system_managed: boolean;
  is_reserved: boolean;
  selectable: boolean;
  reserved_order_id: string | null;
  reserved_order_number: string | null;
  created_at: string;
}

export interface OrderRow {
  id: string;
  number: string;
  customer_id: string;
  status: OrderStatus;
  address_snapshot: Address;
  address_hold: boolean;
  items_total_cents: number;
  coverage_limit_cents: number;
  coverage_exceeded: boolean;
  coverage_accepted_at: string | null;
  coverage_text_version: string | null;
  requested_at: string;
  payment_published_at: string | null;
  payment_due_at: string | null;
  item_names: string[] | null;
  item_situations: string[] | null;
  paid_at: string | null;
  label_issued_at: string | null;
  posted_at: string | null;
  delivered_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  prep_due_at: string | null;
  post_due_at: string | null;
  operational_notes: string | null;
  items_presented_at: string | null;
  items_confirmed_at: string | null;
  rules_accepted_at: string | null;
  shipping_data_confirmed_at: string | null;
  delivery_method: DeliveryMethod;
  freight_approved_at: string | null;
  customer_name: string;
  customer_email: string | null;
  customer_phone: string | null;
  customer_cpf_masked: string | null;
  items_count: number;
  quote_id: string | null;
  carrier_service: string | null;
  freight_total_cents: number | null;
  company_share_cents: number | null;
  customer_share_cents: number | null;
  charge_id: string | null;
  charge_status: string | null;
  tracking_code: string | null;
  tracking_url: string | null;
  prep_overdue: boolean;
  post_overdue: boolean;
  has_pending_cancellation: boolean;
  review_required: boolean;
  review_approved_at: string | null;
  review_pending: boolean;
}

export interface OrderItem {
  id: string;
  stock_item_id: string;
  product_name: string;
  brand_name: string | null;
  volume_ml: number | null;
  quantity: number;
  amount_paid_cents: number;
}

export interface OrderEvent {
  id: number;
  event_type: string;
  from_status: OrderStatus | null;
  to_status: OrderStatus | null;
  note: string | null;
  actor_role: string;
  actor_id: string | null;
  created_at: string;
}

export interface Product {
  id: string;
  name: string;
  slug: string;
  brand_id: string | null;
  category_id: string | null;
  family_id: string | null;
  short_description: string | null;
  description: string | null;
  notes_top: string[];
  notes_heart: string[];
  notes_base: string[];
  concentration: string | null;
  additional_info: string | null;
  status: 'draft' | 'published' | 'hidden';
  availability: 'available' | 'on_request' | 'unavailable';
  is_featured: boolean;
  sort_order: number;
  code: string | null;
  perfume_type: string | null;
  brand?: { id: string; name: string } | null;
  category?: { id: string; name: string } | null;
  family?: { id: string; name: string } | null;
  images?: { id: string; url: string; alt: string | null; sort_order: number }[];
  volumes?: { id: string; volume_ml: number; price_cents: number | null; available: boolean }[];
}

export type Settings = Record<string, unknown>;
