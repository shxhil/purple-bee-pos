# POPSPOT · Stall Catalog & POS

A separate, 100% free-tier web application for **POPSPOT** built to run roadside stalls and multiple offline stores on phones, tablets, or laptops — hosted on **Vercel** with **Supabase**.

---

## Architecture (100% Free Stack)

| Layer | Technology | Free Hosting |
| :--- | :--- | :--- |
| **Frontend & PWA** | React 18, TypeScript, Vite 6, Tailwind CSS 3, TanStack Query | **Vercel** ([`vercel.json`](vercel.json)) |
| **Auth & Store Accounts** | Supabase Auth + Row Level Security (RLS) | **Supabase** |
| **Database & Atomic Sales** | PostgreSQL + `record_sale` / `void_sale` / `adjust_item_stock` RPCs | **Supabase** ([`001_initial_schema.sql`](supabase/migrations/001_initial_schema.sql)) |
| **Product Photos** | Client-side WebP compression (`~50–120 KB`) + Supabase Storage (`purple-bee-catalog`) | **Supabase** |
| **Live Sync** | Supabase Realtime (`postgres_changes` on `items` and `sales`) | **Supabase** |

---

## Key Features

1. **Visual Stall Catalog & Quick Price Lookup (`/app/catalog`)**
   - Large photo cards showing item photo, category, bold selling price, and live stock badge (`In stock`, `Low`, `Sold out`).
   - Quick eye/zoom modal shows full photo and price when a stall keeper doesn't remember an item's name or price.
   - Tap items to build a sale, adjust sold quantity (`-` / `+` capped by available stock), choose **Cash** or **UPI**, and record the sale atomically.
2. **Inventory & Photo Management (`/app/inventory`)**
   - Add or edit items with photo upload/camera capture (compressed automatically in-browser to WebP), price, stock quantity, category, and low-stock alert threshold.
   - Quick `+Restock` presets (`+5`, `+10`, `+20`, `+50`), archive/restore, and **Copy Items from Another Store** (shares image paths without using extra storage).
3. **Sales & Daily Cash/UPI Reconciliation (`/app/sales`)**
   - Today / 7-day / All revenue totals split by **Cash** vs **UPI**, unit counts, item-level receipts, CSV export, stock activity log, and Owner/Manager **Edit Sale** (fix Cash/UPI payment method, apply bargain discounts, adjust mistaken items with automatic stock reconciliation) and **Void & Return** (listed in a separate **Voided** tab).
   - **Top Selling** analytics tab showing most-selling items ranked in decreasing order by quantity sold or sales amount (voided sales excluded).
4. **Multiple Offline Stores & Accounts (`/app/stores`)**
   - Create multiple offline stores under one owner account, rename stores from the header or Store Settings, and switch stores in 1 tap.
   - Share a store's **Join Code (`PB-XXXXXX`)** so separate keeper accounts can sign up and connect to their assigned offline store.
   - Show/hide password toggle on all password fields, self-service **Change Password**, and Owner team password reset (via `update-member-password` Edge Function).

---

## Setup & Deployment Guide (Once Ready to Deploy)

### Step 1: Initialize Supabase Database & Storage
1. Create a dedicated Supabase project (or open your Supabase project's **SQL Editor → New query**).
2. Run the SQL migrations in order:
   - [`supabase/migrations/001_initial_schema.sql`](supabase/migrations/001_initial_schema.sql)
   - [`supabase/migrations/002_store_categories.sql`](supabase/migrations/002_store_categories.sql)
   - [`supabase/migrations/003_product_cost_and_profit.sql`](supabase/migrations/003_product_cost_and_profit.sql)
   - [`supabase/migrations/004_sales_edit_and_discounts.sql`](supabase/migrations/004_sales_edit_and_discounts.sql) (enables editable sales, bargain discounts, and `'SaleEdit'` stock logs)
   - If Supabase prompts about a *"destructive operation"* because of `drop policy if exists`, click **Run this query**.
   - If `storage.objects` policies return `ERROR: 42501: must be owner of table objects`, run the SQL excluding the 4 `storage.objects` policies and create them under **Storage → Policies** on bucket `purple-bee-catalog` (`SELECT` public; `INSERT`/`UPDATE`/`DELETE` for `authenticated` where `(storage.foldername(name))[1]` matches `private.can_edit_catalog(...)`).
3. Deploy the Edge Functions (for registration and Owner password reset for staff accounts):
   - `supabase/functions/register-account`
   - `supabase/functions/update-member-password`

### Step 2: Run & Verify Locally
```bash
npm install
# Copy .env.example to .env and fill in VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY
npm test
npm run build
npm run dev
```

### Step 3: Deploy Once to Vercel
1. Push this folder (`purple-bee-pos`) as its own GitHub repository or deploy from this directory once ready.
2. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in Vercel Project Environment Variables.
3. Deploy cleanly with **Framework Preset: Vite** and **Root Directory: `./`**.