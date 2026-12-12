export interface Product {
  id: string;
  name: string;
  location_id: string;
  qu_id_stock: string;
  qu_id_purchase: string;
  qu_id_consume: string;
  picture_file_name?: string;
  parent_product_id?: string | null;
  no_own_stock?: number | string;
  due_type?: string | number | null;
}
export interface Unit {
  id: string;
  name: string;
  name_plural?: string;
}
export interface Location {
  id: string;
  name: string;
}
export interface Barcode {
  product_id: string;
  barcode: string;
  qu_id: string;
  amount: string | number;
}
export interface Conversion {
  product_id?: string | null;
  from_qu_id: string;
  to_qu_id: string;
  factor: string | number;
}
export interface Entry {
  id: string;
  product_id?: string;
  amount: number | string;
  best_before_date: string | null;
  location_id: string;
  due_type?: string | number | null;
}
export interface Stock {
  product_id: string;
  amount: number;
  best_before_date?: string | null;
  product: Product;
}
export interface Details {
  product: Product;
  stock_amount: number;
  qu_conversion_factor_purchase_to_stock?: number;
}
export interface Suggestion {
  name?: string;
  location_id?: string;
  qu_id_purchase?: string;
  qu_id_stock?: string;
  __image_url?: string;
  __package_quantity?: string;
  __qu_factor_purchase_to_stock?: number;
}
