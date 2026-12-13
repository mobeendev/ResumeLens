import { Component } from '@angular/core';

import { Chat } from './chat/chat';
import { Sidebar } from './sidebar/sidebar';

@Component({
  imports: [Sidebar, Chat],
  selector: 'app-root',
  styleUrl: './app.css',
  templateUrl: './app.html',
})
export class App {}
