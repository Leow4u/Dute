import { forwardRef, type AnchorHTMLAttributes } from "react";
import { Link, useSearch } from "wouter";
import { ORIGINAL_STOCK_ID, stockFromSearch, stockHref } from "@/lib/wms/stock-scope";

export function useCountStockId(customerCode: string) {
  return stockFromSearch(useSearch(), customerCode) || ORIGINAL_STOCK_ID;
}

/** Preserva o estoque de origem nos atalhos da contagem e nos links que voltam à lista. */
export function countHrefFromSearch(path: string, search: string) {
  const params = new URLSearchParams(search);
  const customer = params.get("customer_code");
  const stock = params.get("stock_id");
  return customer && stock ? stockHref(path, customer, stock) : path;
}

export const CountStockLink = forwardRef<HTMLAnchorElement, AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }>(
  function CountStockLink({ href, ...props }, ref) {
    return <Link {...props} ref={ref} href={countHrefFromSearch(href, useSearch())} />;
  },
);
