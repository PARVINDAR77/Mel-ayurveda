import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

/**
 * Next.js Edge Middleware:
 * Applies enterprise HTTP security headers across all edge responses.
 * (Authentication and RBAC panel access are verified via client-side RoleGuard)
 */
export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Initialize response
  const response = NextResponse.next();

  // High-Security Headers applied at the Network Edge
  response.headers.set('X-Frame-Options', 'SAMEORIGIN');
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

  return response;
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     */
    '/((?!_next/static|_next/image|favicon.ico).*)',
  ],
};
