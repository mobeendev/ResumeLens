import { Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';

/** Shows the page for the address: the main page (/) or the admin page (/admin). */
@Component({
  imports: [RouterOutlet],
  selector: 'app-root',
  template: '<router-outlet />',
})
export class App {}
