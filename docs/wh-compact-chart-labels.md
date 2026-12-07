# Compact WH volume charts

Display the exact total above every daily/hourly bar, including zero totals. Reduce plot height from a desktop maximum of 256px to 180px (140px on small screens). Round the volume interval at its decimal magnitude to avoid the excessive empty space introduced by the previous 1/2/5 scale; a peak of 277 now uses a 280 maximum instead of 400. Bar height and left-axis labels continue sharing the same scale. Give each date/hour at least 48px in the scrolling timeline to keep totals legible across long ranges.

`scripts/patches/wh-compact-chart-labels.patch` contains the narrow production delta for both chart source files and the existing route/component verification script. Apply after the COT totals and COT1 wording patches. Source data, report-day assignment and delivery percentages are unchanged.

Validation: existing WH checks and the Cloudflare production build (including TypeScript) passed. Component fixtures verify combined/filtered totals, the 277/280 volume scale and visible zero labels. Desktop and 375px mobile previews were inspected; the mobile page stays 375px wide while the chart scrolls internally.
