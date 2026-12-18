import { Routes } from '@angular/router';

import { Home } from './home/home';

export const routes: Routes = [
  { path: '', component: Home, title: 'ResumeLens · Recruiter workspace' },
  // Loaded only when /admin is opened, so the main page doesn't download it.
  { path: 'admin', pathMatch: 'full', redirectTo: 'admin/overview' },
  { path: 'admin/:page',
    canMatch: [(_, segments) => ['overview', 'jobs', 'documents', 'matching'].includes(segments[1]?.path)],
    loadComponent: () => import('./admin/admin').then((m) => m.Admin), title: 'Admin · ResumeLens' },
  { path: '**', redirectTo: '' },
];
