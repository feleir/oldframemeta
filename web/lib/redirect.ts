// Redirects to a path on this site use a relative Location header: behind Fly's proxy the
// request URL a route handler sees can carry the container's own host and port.
export function redirectTo(location: string, status = 308): Response {
  return new Response(null, { status, headers: { Location: location } });
}
