# Imported recipes and costing review

Historical workbook data is kept in private tenant-scoped import batches and rows. A file SHA-256 prevents duplicate ingestion; rows group same-name source variants rather than creating duplicate sale products. Original ingredient labels, quantity columns, price references and source coordinates remain available for review. This is reference costing, not a supplier purchase or stock balance.

Management opens Production → Fichas da planilha. Choose a source variant, compare original quantities and reference prices, correct units and ingredients, enter confirmed final yield, labor and other costs, and save the review. Unknown costs stay unavailable; known zero costs remain numeric. The review estimate is distinct from actual purchase-weighted costs. Review confirmation and a resolution note are required before registering the operational recipe.

Promotion creates materials as needed and a new inactive product with price zero, or links an explicitly selected existing product of the same unit without changing its price. Existing recipes cannot be overwritten through this flow. No purchase lots, movements, sales or payments are created. Actual production continues to require valid purchase lots, costs and expiry information through the production module.

Security: all three import tables use RLS and deny direct authenticated/anonymous access. RPC implementation is private, checks tenant/management authorization, and exposes an invoker wrapper. Revisions protect against stale edits and request IDs prevent duplicate writes. Reviews and promotions are audited. Operator-entered text and imported names are rendered as text, not executable formulas or HTML.

Validation: 107 local operation tests passed, including grouped/idempotent import, role/tenant isolation, mandatory review, inactive product promotion with no inventory/payment, confirmed gram quantities and missing versus zero costs. Hosted synthetic test passed and was fully rolled back. Critical security/performance/health checks completed without findings. User workbook content is stored only in the authorized private import data, not in repository assets.
