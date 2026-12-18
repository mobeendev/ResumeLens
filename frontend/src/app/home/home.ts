import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatchIcon } from '../matching/match-icon';

import { Api } from '../api';
import { Chat } from '../chat/chat';
import { Preview } from '../preview/preview';
import { Sidebar } from '../sidebar/sidebar';

/** The main page (/): pick a job, ask about its résumés. Nothing here changes documents. */
@Component({
  imports: [Sidebar, Chat, Preview, RouterLink, MatchIcon],
  selector: 'app-home',
  styleUrl: './home.css',
  templateUrl: './home.html',
  host: { '[class.previewing]': 'api.preview()' },
})
export class Home {
  protected api = inject(Api);
}
