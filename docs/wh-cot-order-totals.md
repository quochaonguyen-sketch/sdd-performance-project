# COT order totals at the area table

The WH/iPhone area report displays a combined order column for each area and a table footer with scoped COT totals and their existing delivery/SLA/rider metrics. The redundant three order cards have been removed at the user's request. Values come from the same handover windows and area selection as the table. The combined order count is a sum of the two disjoint shifts; rider totals continue using each shift's distinct rider IDs.

`scripts/patches/wh-cot-order-totals.patch` is the narrow production-source delta for the newer WH dashboard, CSS and existing render verification. Apply after the previous WH reconciliation source changes. The patch is intentionally scoped to preserve the production API, source mapping and historical repairs.

Validation: existing WH route/component fixture checks pass, including all-area and single-area totals, footer values and distinct COT riders. The Cloudflare build includes TypeScript validation. Desktop and 375px mobile fixture screenshots were inspected; wide tables stay inside their own scroll container and mobile page width stays at 375px.
