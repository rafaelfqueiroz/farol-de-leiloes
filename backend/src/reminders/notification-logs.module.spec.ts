// AR-09: other modules write the delivery log through its service; the repository stays inside.
import { describe, expect, it } from 'vitest';
import { NotificationLogService } from './notification-log.service.js';
import { NotificationLogsModule } from './notification-logs.module.js';

describe('NotificationLogsModule', () => {
  it('exports its service and nothing else (AR-09)', () => {
    expect(Reflect.getMetadata('exports', NotificationLogsModule)).toEqual([
      NotificationLogService,
    ]);
  });
});
