# v0.1.0

Only three workflows: stock list across locations (image, name, total stock quantity/unit, earliest real expiry, expandable batches, search, alphabetical order); green plus opens scanner, known product opens add dialog, unknown product uses Grocy external lookup then manual fallback and product/barcode creation; red minus above plus scans and consumes one barcode quantity immediately if sufficient stock. Add dialog supports amount, unit, optional expiry including DDMMYY, location. Refresh stock after writes. No shopping list, editing, opening, OCR or extra navigation. German UI, light/dark, mobile and desktop.

## v0.2.0-rc.1 extension

See [RC implementation, verification, deployment and acceptance](v0.2.0-rc.1.md) for issues #8, #9 and #10. Existing v0.1.0 booking and security requirements continue to apply. This is a draft test candidate; household acceptance remains pending.

## v0.3.0 RC scope extension

The accepted v0.3 issues #11–#15 extend the earlier scope with package-focused purchase, native virtual product types/minimums and shared native shopping demand. See [implemented behavior and reliability limits](v0.3.0.md) and the [exclusive-writer ADR](adr-exclusive-grocy-backend.md). Earlier release scope descriptions remain historical. Productive acceptance and issue closure are separate operator steps.
