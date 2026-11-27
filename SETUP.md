# Travel Kitty — Setup Guide

## Prerequisites

- Node.js 18+
- A Supabase account (supabase.com) — handles both Auth and Postgres database
- An Anthropic API key (console.anthropic.com)

## 1. Install dependencies

```bash
npm install
```

## 2. Set up environment variables

Copy `.env.local.example` to `.env.local` and fill in all values:

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY` (server-only — never expose to the browser)
- `ANTHROPIC_API_KEY`
- `NEXT_PUBLIC_APP_URL`

## 3. Set up the database

1. Go to your Supabase project → SQL Editor
2. Run `lib/supabase/schema.sql` to create all core tables
3. Run `lib/supabase/invites-schema.sql` to add private invite link support
4. Under Authentication → URL Configuration, add your local and Vercel production `/auth/callback` URLs as allowed Redirect URLs

## 4. Run locally

```bash
npm run dev
```

Open http://localhost:3000

## 5. Deploy to Vercel

1. Connect the repository to Vercel (or run `npx vercel --prod`)
2. Add the 5 environment variables from `.env.local.example` in Vercel → Project Settings → Environment Variables
3. Set `NEXT_PUBLIC_APP_URL` to your deployed `https://<your-app>.vercel.app` URL
