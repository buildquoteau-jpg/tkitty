import { createServerClient, type CookieOptions } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

const PUBLIC_PATHS = ['/sign-in', '/sign-up', '/auth/callback', '/invite']

export async function middleware(req: NextRequest) {
  let response = NextResponse.next({
    request: {
      headers: req.headers,
    },
  })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return req.cookies.getAll()
        },
        setAll(cookiesToSet: Array<{ name: string; value: string; options?: CookieOptions }>) {
          cookiesToSet.forEach(({ name, value }) => req.cookies.set(name, value))
          response = NextResponse.next({
            request: {
              headers: req.headers,
            },
          })
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  const {
    data: { user },
  } = await supabase.auth.getUser()

  const path = req.nextUrl.pathname

  // Let API routes handle their own auth and return JSON status codes
  if (path.startsWith('/api/')) {
    return response
  }

  const isPublic = PUBLIC_PATHS.some((p) => path.startsWith(p)) || path === '/'

  if (!user && !isPublic) {
    const signInUrl = new URL('/sign-in', req.url)
    signInUrl.searchParams.set('redirect', path)
    return NextResponse.redirect(signInUrl)
  }

  if (user && (path === '/sign-in' || path === '/sign-up')) {
    const redirectParam = req.nextUrl.searchParams.get('redirect')
    const target =
      redirectParam && redirectParam.startsWith('/') && !redirectParam.startsWith('//')
        ? redirectParam
        : '/groups'
    return NextResponse.redirect(new URL(target, req.url))
  }

  return response
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)'],
}
