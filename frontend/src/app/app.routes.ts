import { Routes } from '@angular/router';

import { Home } from './home/home';

export const routes: Routes = [
  { path: '', component: Home, title: 'Document Q&A' },
  // Loaded only when /admin is opened, so the main page doesn't download it.
  { path: 'admin', loadComponent: () => import('./admin/admin').then((m) => m.Admin), title: 'Admin · Document Q&A' },
  { path: '**', redirectTo: '' },
];
