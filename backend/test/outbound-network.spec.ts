import './test-env.setup';
import { configureOutboundIpFamily } from '@config/outbound-network';

describe('configureOutboundIpFamily', () => {
  it('forces IPv4-first lookup and disables autoSelectFamily', () => {
    const setDefaultResultOrder = jest.fn();
    const setDefaultAutoSelectFamily = jest.fn();

    configureOutboundIpFamily(true, {
      setDefaultResultOrder,
      setDefaultAutoSelectFamily,
    });

    expect(setDefaultResultOrder).toHaveBeenCalledWith('ipv4first');
    expect(setDefaultAutoSelectFamily).toHaveBeenCalledWith(false);
  });

  it('still forces IPv4-first when autoSelectFamily is unavailable', () => {
    const setDefaultResultOrder = jest.fn();

    expect(() => configureOutboundIpFamily(true, { setDefaultResultOrder })).not.toThrow();
    expect(setDefaultResultOrder).toHaveBeenCalledWith('ipv4first');
  });

  it('leaves the default address selection untouched when disabled', () => {
    const setDefaultResultOrder = jest.fn();
    const setDefaultAutoSelectFamily = jest.fn();

    configureOutboundIpFamily(false, {
      setDefaultResultOrder,
      setDefaultAutoSelectFamily,
    });

    expect(setDefaultResultOrder).not.toHaveBeenCalled();
    expect(setDefaultAutoSelectFamily).not.toHaveBeenCalled();
  });
});
