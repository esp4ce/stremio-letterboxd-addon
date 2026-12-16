import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

const UNSEEN_HOST = 'unseen.stremboxd.com';
const MAIN_SITE = 'https://stremboxd.com';
/** Unseen's pages on its own address, by their short path. */
const UNSEEN_PAGES: Record<string, string> = { '/': '/unseen/setup', '/setup': '/unseen/setup' };

/** A path to a file (robots.txt, an image…) rather than a page. */
const isFile = (path: string) => /\.[a-z0-9]+$/i.test(path);

/** `/unseen/setup` → `/setup`, `/unseen` → `/`. */
const shortUnseenPath = (path: string) => path.replace(/^\/unseen/, '') || '/';

export function proxy(request: NextRequest) {
  const hostname = request.headers.get('host') || '';
  const path = request.nextUrl.pathname;

  // Unseen lives at unseen.stremboxd.com: its pages under short paths, Stremboxd's pages on stremboxd.com.
  if (hostname === UNSEEN_HOST) {
    if (path === '/unseen' || path.startsWith('/unseen/')) {
      return NextResponse.redirect(new URL(`https://${UNSEEN_HOST}${shortUnseenPath(path)}${request.nextUrl.search}`), 308);
    }
    const page = UNSEEN_PAGES[path];
    if (page) return NextResponse.rewrite(new URL(`${page}${request.nextUrl.search}`, request.url));
    if (!isFile(path)) return NextResponse.redirect(new URL(`${MAIN_SITE}${path}${request.nextUrl.search}`), 308);
    return NextResponse.next();
  }

  if ((hostname === 'stremboxd.com' || hostname === 'www.stremboxd.com') && (path === '/unseen' || path.startsWith('/unseen/'))) {
    return NextResponse.redirect(new URL(`https://${UNSEEN_HOST}${shortUnseenPath(path)}${request.nextUrl.search}`), 308);
  }

  // Redirect dashboard.stremboxd.com to /dashboard routes
  if (hostname === 'dashboard.stremboxd.com') {
    // Root → /dashboard
    if (path === '/') {
      return NextResponse.redirect(new URL('/dashboard', request.url));
    }

    // /login → /dashboard/login
    if (path === '/login') {
      return NextResponse.redirect(new URL('/dashboard/login', request.url));
    }

    // Block access to non-dashboard routes on dashboard subdomain
    if (!path.startsWith('/dashboard')) {
      return NextResponse.redirect(new URL('/dashboard', request.url));
    }
  }

  // Block access to /dashboard on main domain (optional security)
  if (hostname === 'stremboxd.com' || hostname === 'www.stremboxd.com') {
    if (request.nextUrl.pathname.startsWith('/dashboard')) {
      return NextResponse.redirect(new URL('/', request.url));
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    /*
     * Match all paths except:
     * - _next/static (static files)
     * - _next/image (image optimization)
     * - favicon.ico (favicon)
     * - public files (images, etc)
     */
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
};
