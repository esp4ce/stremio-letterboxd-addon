import { AsyncLocalStorage } from 'node:async_hooks';
import { configure, type Logger } from '@esp4ce/letterboxd-client';
import { catalogConfig } from '../config/index.js';
import { createChildLogger } from './logger.js';

const unlogged = new AsyncLocalStorage<true>();

/**
 * Runs fn with nothing logged by the client library for the upstream calls it makes. The library
 * logs each film it looks up, by id and by name, and the path of a call that failed: fine for a
 * catalog, where a film is nobody's, and not for a run of lookups that spells out what one member
 * watched. Whoever calls this logs what is worth keeping of a failure itself, without the film.
 */
export function withoutClientLogs<T>(fn: () => Promise<T>): Promise<T> {
  return unlogged.run(true, fn);
}

/** Whether what is running now was asked to log no film: a lookup made for it names none either. */
export const filmLogsDropped = (): boolean => unlogged.getStore() === true;

/** Sets the client library up for the process: its credentials, and the backend's logger for what it logs. */
export function configureCatalogClient(): void {
  const log = createChildLogger('catalog-client');
  const line =
    (level: 'info' | 'debug' | 'warn' | 'error') =>
    (first: unknown, msg?: string): void => {
      if (unlogged.getStore() === true) return;
      if (msg === undefined) log[level](first as string);
      else log[level](first as object, msg);
    };
  const logger: Logger = { info: line('info'), debug: line('debug'), warn: line('warn'), error: line('error') };
  configure({ clientId: catalogConfig.clientId, clientSecret: catalogConfig.clientSecret, userAgent: catalogConfig.userAgent, network: catalogConfig.network, logger });
}
