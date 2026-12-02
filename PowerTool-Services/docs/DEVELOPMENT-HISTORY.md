# Development checks and final acceptance

Initial harness probes exposed a Vite public-prefix/cookie mismatch and an animated-detail click assumption; the default build prefix was corrected and browser tests use the app's supported reduced-motion preference. An invalid synthetic photo/empty QR fixture was corrected without weakening click checks. The final browser also tests first-page Retry after an injected temporary read failure.

Maximum-image testing found duplicate legacy image fields exceeding the internal result bound and a shared ingress budget that could block the corresponding worker response. An internal deduplication codec and separate browser/result reservations preserve public shapes and existing image limits. Final maximum-payload tests pass.

Date/literal-search/staff-page edge tests corrected Manila conversion, malformed dates, literal wildcard search and staff totals. A repeated-restart test then found that a receipt-only lease marker could be lost on expiry. It now remains reconciliation-only across lease loss and stops at its retry budget. A separate late-handler regression found a released PostgreSQL client could be reused after the internal HTTP deadline. Closing a request context now cancels it before rollback/release, and a real delayed native handler proves no row or receipt appears afterward.

Timed runs started before those final edits are superseded and are not counted as release passes. Accepted normal performance is only the source-bound final-acceptance report with ten separate accounts, at least1800s, zero unexpected errors and matching frozen source hashes. Native process/SQL faults, local restore and mock-SAP/JSON isolation are labelled by method; no production or Docker/Windows/WAN certification was fabricated.
