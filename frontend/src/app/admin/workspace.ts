import { Service, signal } from '@angular/core';

/** Preferences survive a reload. Private activity and résumé data stay in memory. */
@Service()
export class Workspace {
  readonly collapsed = signal(localStorage.getItem('admin.collapsed') === 'true');
  readonly rowCount = signal(Number(localStorage.getItem('admin.rows')) || 5);
  readonly events = signal<{ at: Date; message: string }[]>([]);
  readonly stars = signal<string[]>(sessionStorage.getItem('admin.stars')?.split(',').filter(Boolean) ?? []);

  setCollapsed(value: boolean) {
    this.collapsed.set(value);
    localStorage.setItem('admin.collapsed', String(value));
  }

  setRowCount(value: number) {
    this.rowCount.set(value);
    localStorage.setItem('admin.rows', String(value));
  }

  setStars(ids: string[]) {
    this.stars.set(ids);
    // Only keep SQLite IDs in sessionStorage. Legacy files without IDs stay in memory.
    const registered = ids.filter(id => /^\d+$/.test(id));
    if (registered.length) sessionStorage.setItem('admin.stars', registered.join(','));
    else sessionStorage.removeItem('admin.stars');
  }

  record(message: string) {
    this.events.update(entries => [{ at: new Date(), message }, ...entries].slice(0, 100));
  }

  clear() {
    this.events.set([]);
    this.setStars([]);
  }
}
