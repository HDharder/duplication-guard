import { Injectable } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class ServiceB {
  private items: string[] = [];

  add(item: string): void {
    this.items.push(item);
    console.log('added', item);
  }
}
