// Supabase Edge Function: resolve-username-login
// Resolves a normalized lowercase username to its verified account email using
// SUPABASE_SERVICE_ROLE_KEY strictly server-side, verifying the supplied password
// before returning the email so unauthenticated callers cannot enumerate accounts
// or harvest user email addresses.
//
// Deploy with:
//   supabase functions deploy resolve-username-login --no-verify-jwt

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const USERNAME_PATTERN = /^[a-z0-9_]{3,30}$/;
const GENERIC_ERROR_MESSAGE = 'Invalid email, username, or password.';

const DEFAULT_ALLOWED_ORIGINS = [
  'https://shift-s-nova1.vercel.app',
  'https://ais-dev-elbxprpqcfi5v73cp3xabx-895350689791.asia-northeast1.run.app',
  'https://ais-pre-elbxprpqcfi5v73cp3xabx-895350689791.asia-northeast1.run.app',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
];

function getAllowedOrigins(): Set<string> {
  const configured = (Deno.env.get('ALLOWED_ORIGINS') || '')
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  return new Set([...DEFAULT_ALLOWED_ORIGINS, ...configured]);
}

function buildCorsHeaders(req: Request): Record<string, string> {
  const requestOrigin = (req.headers.get('origin') || '').replace(/\/+$/, '');
  const allowedOrigins = getAllowedOrigins();
  const matchedOrigin =
    requestOrigin && allowedOrigins.has(requestOrigin) ? requestOrigin : '';

  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers':
      'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };

  if (matchedOrigin) {
    headers['Access-Control-Allow-Origin'] = matchedOrigin;
  }

  return headers;
}

function jsonResponse(
  body: Record<string, unknown>,
  status: number,
  corsHeaders: Record<string, string>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

Deno.serve(async (req: Request): Promise<Response> => {
  const corsHeaders = buildCorsHeaders(req);

  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed.' }, 405, corsHeaders);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || '';

  if (!supabaseUrl || !serviceRoleKey || !anonKey) {
    return jsonResponse(
      { error: 'Authentication service is not configured.' },
      500,
      corsHeaders
    );
  }

  let payload: { username?: unknown; password?: unknown };
  try {
    payload = (await req.json()) as { username?: unknown; password?: unknown };
  } catch {
    return jsonResponse({ error: GENERIC_ERROR_MESSAGE }, 401, corsHeaders);
  }

  const rawUsername = typeof payload.username === 'string' ? payload.username : '';
  const password = typeof payload.password === 'string' ? payload.password : '';
  const normalizedUsername = rawUsername.trim().toLowerCase();

  if (
    !USERNAME_PATTERN.test(normalizedUsername) ||
    password.length < 6 ||
    password.length > 256
  ) {
    return jsonResponse({ error: GENERIC_ERROR_MESSAGE }, 401, corsHeaders);
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });

  // 1. Resolve normalized lowercase username securely via service-role lookup
  const { data: profile, error: profileError } = await adminClient
    .from('profiles')
    .select('id, email')
    .eq('username', normalizedUsername)
    .maybeSingle();

  if (profileError || !profile?.id) {
    return jsonResponse({ error: GENERIC_ERROR_MESSAGE }, 401, corsHeaders);
  }

  // 2. Fetch authoritative email from auth.users (fallback to profile.email)
  let resolvedEmail =
    typeof profile.email === 'string' ? profile.email.trim().toLowerCase() : '';
  const { data: authUserResult } = await adminClient.auth.admin.getUserById(
    profile.id
  );
  if (authUserResult?.user?.email) {
    resolvedEmail = authUserResult.user.email.trim().toLowerCase();
  }

  if (!resolvedEmail || !resolvedEmail.includes('@')) {
    return jsonResponse({ error: GENERIC_ERROR_MESSAGE }, 401, corsHeaders);
  }

  // 3. Verify credentials server-side BEFORE returning resolvedEmail so
  //    unauthenticated callers cannot harvest emails or probe valid usernames
  const authVerifier = createClient(supabaseUrl, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });

  const { data: signInData, error: signInError } =
    await authVerifier.auth.signInWithPassword({
      email: resolvedEmail,
      password,
    });

  if (signInError || !signInData.session || !signInData.user) {
    return jsonResponse({ error: GENERIC_ERROR_MESSAGE }, 401, corsHeaders);
  }

  // Revoke the temporary verifier session token cleanly without returning secrets
  await authVerifier.auth.signOut({ scope: 'local' }).catch(() => {});

  return jsonResponse({ email: resolvedEmail }, 200, corsHeaders);
});
