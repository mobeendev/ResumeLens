import { Component, inject } from '@angular/core';

import { Api } from './api';
import { Chat } from './chat/chat';
import { Preview } from './preview/preview';
import { Sidebar } from './sidebar/sidebar';

@Component({
  imports: [Sidebar, Chat, Preview],
  selector: 'app-root',
  styleUrl: './app.css',
  templateUrl: './app.html',
  host: { '[class.previewing]': 'api.preview()' },
})
export class App {
  protected api = inject(Api);
}
