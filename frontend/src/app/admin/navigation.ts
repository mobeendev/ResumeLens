import type { UrlMatcher, UrlSegment } from '@angular/router';

export const sections = [
  { label: '', links: [
    { path: 'dashboard', label: 'Dashboard', icon: 'dashboard' },
  ] },
  { label: 'Recruitment', links: [
    { path: 'jobs', label: 'Jobs', icon: 'jobs' },
    { path: 'candidates', label: 'Candidates', icon: 'people' },
    { path: 'matching', label: 'AI matching', icon: 'spark' },
    { path: 'compare', label: 'Compare', icon: 'compare' },
    { path: 'shortlisted', label: 'Shortlisted', icon: 'star' },
  ] },
  { label: 'Management', links: [
    { path: 'documents', label: 'Documents', icon: 'file' },
    { path: 'categories', label: 'Categories', icon: 'categories' },
    { path: 'activity', label: 'Activity', icon: 'activity' },
    { path: 'settings', label: 'Settings', icon: 'settings' },
  ] },
] as const;

export const pages = sections.flatMap(group => [...group.links]);

export function pageTitle(page: string, id: string | null) {
  if (id && page === 'candidates') return 'Candidate profile';
  if (id && page === 'jobs') return id === 'new' ? 'New job' : 'Job details';
  if (page === 'compare') return 'Compare candidates';
  if (page === 'documents') return 'Document library';
  return pages.find(item => item.path === page)?.label ?? 'Dashboard';
}

// One route instance keeps the upload queue alive while moving between lists and details.
export const adminRoute: UrlMatcher = segments => {
  const [root, page, id] = segments;
  if (root?.path !== 'admin' || !pages.some(item => item.path === page?.path)) return null;
  if (segments.length > 3 || (id && !['jobs', 'candidates'].includes(page.path))) return null;
  if (page.path === 'jobs' && id && !/^(new|[1-9]\d*)$/.test(id.path)) return null;
  const posParams: Record<string, UrlSegment> = { page };
  if (id) posParams['id'] = id;
  return { consumed: segments, posParams };
};
