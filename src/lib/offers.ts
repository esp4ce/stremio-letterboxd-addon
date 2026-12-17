/**
 * Public prices, shown on the site and in its structured data. Billing itself is handled by the
 * checkout provider: changing an amount here does not change what checkout charges.
 * `amount` is the schema.org price (EUR, dot decimal); `price` is how the site writes it.
 */
export const OFFERS = {
  supporter: { amount: "14.99", price: "14,99\u00a0€", period: "/ year", detail: "or 3\u00a0€ / month" },
  founder: { amount: "59", price: "59\u00a0€", period: "once", detail: "Lifetime access, 20 seats in total" },
} as const;
