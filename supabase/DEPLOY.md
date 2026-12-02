# Deploy Supabase backend

The frontend no longer uses `VITE_AI_API_URL`. Login and the supported ERP APIs
run through Supabase Edge Functions; document OCR/AI is disabled.

## Configure and deploy

1. Make sure the Vercel production environment has `VITE_SUPABASE_URL` and
   `VITE_SUPABASE_ANON_KEY`. Remove the obsolete `VITE_AI_API_URL` variable.
2. Link the Supabase CLI to the existing project and apply pending migrations:

   ```text
   supabase link --project-ref oxolhlkfezihtvtyjyxf
   supabase db push
   ```

3. In Supabase **Project Settings → Edge Functions → Secrets**, set:
   - `EMPLOYEE_AUTH_SECRET`: a randomly generated secret with at least 32
     characters. Keep it stable; changing it invalidates existing internal
     employee sign-in credentials.
   - `ALLOWED_ORIGINS`: comma-separated frontend origin(s), for example
     `https://ck-cnc-aphaecc.vercel.app,http://127.0.0.1:5173` if testing this
     local preview too. Include each local origin you intend to use.
4. Deploy both functions:

   ```text
   supabase functions deploy employee-login
   supabase functions deploy erp-api
   ```

5. Redeploy the frontend on Vercel.

Supabase supplies its project URL and API keys to Edge Functions. Never put the
service-role key or `EMPLOYEE_AUTH_SECRET` in Vercel frontend variables or source
control.

## Free-tier note

Supabase's free tier has usage limits and may pause projects after inactivity.
It can keep this app off a paid VPS, but it is not an unlimited or uptime-guaranteed
production service. Check the current Supabase quotas before relying on it.
