import { Logger } from '@nestjs/common';
import * as dns from 'node:dns';
import * as net from 'node:net';

const logger = new Logger('OutboundNetwork');

type ResultOrder = 'ipv4first' | 'verbatim' | 'ipv6first';

export interface OutboundNetworkDeps {
  setDefaultResultOrder: (order: ResultOrder) => void;
  setDefaultAutoSelectFamily?: (value: boolean) => void;
}

const defaultDeps: OutboundNetworkDeps = {
  setDefaultResultOrder: (order) => dns.setDefaultResultOrder(order),
  ...(typeof net.setDefaultAutoSelectFamily === 'function'
    ? {
        setDefaultAutoSelectFamily: (value: boolean) =>
          net.setDefaultAutoSelectFamily(value),
      }
    : {}),
};

/**
 * The EvPay sandbox (api-uat.evpay.co.tz) is fronted by Cloudflare, which
 * rejects IPv6 connections with HTTP 403 while IPv4 succeeds. Node prefers
 * IPv6 and its Happy-Eyeballs autoselection keeps picking it, so forcing IPv4
 * requires both an IPv4-first lookup order and disabling autoSelectFamily.
 *
 * This preference is process-wide. When EVPAY_FORCE_IPV4 is false (e.g. in
 * production once IPv6 is confirmed to work) Node's default address selection
 * is left untouched so IPv6 can be used.
 */
export function configureOutboundIpFamily(
  forceIpv4: boolean,
  deps: OutboundNetworkDeps = defaultDeps,
): void {
  if (!forceIpv4) {
    logger.log('Outbound network: default address-family selection (IPv6 allowed).');
    return;
  }

  deps.setDefaultResultOrder('ipv4first');
  deps.setDefaultAutoSelectFamily?.(false);
  logger.log('Outbound network: forcing IPv4 (ipv4first, autoSelectFamily disabled).');
}
