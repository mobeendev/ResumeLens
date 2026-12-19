import { Routes } from '@angular/router';

import type { Admin } from './admin/admin';
import { adminRoute, pageTitle } from './admin/navigation';
import { Home } from './home/home';

export const routes: Routes = [
  { path: '', component: Home, title: 'ResumeLens · Recruiter workspace' },
  { path: 'admin', pathMatch: 'full', redirectTo: 'admin/dashboard' },
  { path: 'admin/overview', pathMatch: 'full', redirectTo: 'admin/dashboard' },
  {
    matcher: adminRoute,
    loadComponent: () => import('./admin/admin').then(m => m.Admin),
    canDeactivate: [(component: Admin, _route, _current, next) => component.canLeave(!next.url.startsWith('/admin/'))],
    title: route => pageTitle(route.paramMap.get('page')!, route.paramMap.get('id')) + ' · ResumeLens Admin',
  },
  { path: 'admin/**', redirectTo: 'admin/dashboard' },
  { path: '**', redirectTo: '' },
];
