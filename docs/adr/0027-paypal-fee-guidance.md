# 0027. No fixed PayPal fee in the app

Status: Accepted (December 29, 2026)

## Decision

MyARC shows no PayPal fee figure. Where the payment settings screen describes PayPal, it says that PayPal offers a lower rate to US charities it has confirmed as 501(c)(3) organizations, and links to PayPal's own fee page. The maintainer decided this on December 29, 2026, closing open item [#38](https://github.com/hawkaz/MyARC/issues/38).

## Reasons

Sources disagree. In December 2026, several third-party guides gave 1.99% + $0.49 for a confirmed charity, PayPal's undated nonprofit FAQ gave 2.2% + $0.30, and PayPal's Braintree fee schedule (May 7, 2026) gave 2.19% + $0.29 for verified 501(c)(3) organizations. The discount applies only after PayPal confirms the charity by email. A wrong figure in the app is worse than none, and the fee a club actually pays is recorded from each payment ([0007](0007-payments.md)), so the treasurer's numbers don't depend on guidance text.

## Trade-offs

A club comparing providers has to open PayPal's page to see its rate. The same rule can apply to Stripe and Square guidance if their rates prove just as unstable.

## Sources

- PayPal for Nonprofits FAQ: https://www.paypalobjects.com/digitalassets/c/website/marketing/na/us/donations/paypal-for-non-profit-faq.pdf
- PayPal Braintree fees, last updated May 7, 2026: https://www.paypalobjects.com/marketing/ua/pdf/US/us-braintree-fees-07-may-2026.pdf
- Zeffy, PayPal nonprofit fees (2026): https://www.zeffy.com/blog/paypal-donation-fees-for-nonprofits
