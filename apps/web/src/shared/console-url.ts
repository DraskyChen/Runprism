export function withProjectContext(href: string): string {
  const projectId = new URLSearchParams(window.location.search).get(
    "projectId",
  );
  if (projectId === null) {
    return href;
  }
  const url = new URL(href, window.location.origin);
  url.searchParams.set("projectId", projectId);
  return `${url.pathname}${url.search}${url.hash}`;
}
