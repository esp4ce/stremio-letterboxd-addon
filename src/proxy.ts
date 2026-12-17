import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { STREMBOXD_SITE_URL, UNSEEN_SITE_URL, unseenPagePath, unseenPublicPath } from './lib/sites';

const UNSEEN_HOST = new URL(UNSEEN_SITE_URL).host;
/** Hosts that serve Stremboxd: production, and the address set for local work. */
const STREMBOXD_HOSTS = new Set(['stremboxd.com', 'www.stremboxd.com', new URL(STREMBOXD_SITE_URL).host]);

/** A path to a file (robots.txt, an image…) rather than a page. */
const isFile = (path: string) => /\.[a-z0-9]+$/i.test(path);

/** Next.js and Vercel internals (dev reload, analytics): never moved between sites. */
const isInternal = (path: string) => path.startsWith('/_next/') || path.startsWith('/__nextjs') || path.startsWith('/_vercel/');

const isUnseenAppPath = (path: string) => path === '/unseen' || path.startsWith('/unseen/');

export function proxy(request: NextRequest) {
  const hostname = request.headers.get('host') || '';
  const path = request.nextUrl.pathname;
  const search = request.nextUrl.search;

  // Unseen has its own address: its pages under short paths, Stremboxd's pages on Stremboxd's address.
  if (hostname === UNSEEN_HOST) {
    if (isInternal(path)) return NextResponse.next();
    const shortPath = unseenPublicPath(path);
    if (shortPath) return NextResponse.redirect(new URL(`${shortPath}${search}`, UNSEEN_SITE_URL), 308);
    const page = unseenPagePath(path);
    if (page) return NextResponse.rewrite(new URL(`${page}${search}`, request.url));
    if (!isFile(path)) return NextResponse.redirect(new URL(`${path}${search}`, STREMBOXD_SITE_URL), 308);
    return NextResponse.next();
  }

  // Unseen's old addresses on Stremboxd (/unseen, /unseen/setup) move to Unseen's own.
  const unseenPath = isUnseenAppPath(path) ? unseenPublicPath(path) : null;
  if (STREMBOXD_HOSTS.has(hostname) && unseenPath) {
    return NextResponse.redirect(new URL(`${unseenPath}${search}`, UNSEEN_SITE_URL), 308);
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
